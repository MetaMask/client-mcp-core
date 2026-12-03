import type { BrowserContext } from '@playwright/test';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionEventSource } from './session-events.js';
import {
  getActiveSessionEvents,
  getSessionEvents,
  SESSION_EVENTS_START_WAIT_MS,
  SessionEvents,
} from './session-events.js';
import { getCdpManager } from '../platform/cdp-manager.js';
import type { IPlatformDriver } from '../platform/types.js';
import type { ISessionManager } from '../server/session-manager.js';

vi.mock('../platform/cdp-manager.js', () => ({
  getCdpManager: vi.fn(),
}));

const getCdpManagerMock = vi.mocked(getCdpManager);

/**
 * Returns the CDP manager of a fake browser context.
 *
 * @returns The manager.
 */
function connect(): ReturnType<typeof getCdpManager> {
  return getCdpManager({} as BrowserContext);
}

/**
 * Creates a source whose start resolves with a fake subscription.
 *
 * @returns The source and its unsubscribe mock.
 */
function createSource(): {
  source: SessionEventSource & { start: ReturnType<typeof vi.fn> };
  unsubscribe: ReturnType<typeof vi.fn>;
} {
  const unsubscribe = vi.fn().mockResolvedValue(undefined);
  const source = {
    start: vi.fn().mockResolvedValue({ unsubscribe }),
  };
  return { source, unsubscribe };
}

describe('SessionEvents', () => {
  beforeEach(() => {
    getCdpManagerMock.mockReset();
  });

  it('starts every source once per CDP manager', async () => {
    const manager = { id: 1 };
    getCdpManagerMock.mockReturnValue(manager as never);
    const { source } = createSource();
    const events = new SessionEvents(connect, [source]);

    await Promise.all([events.ensureStarted(), events.ensureStarted()]);
    await events.ensureStarted();

    expect(source.start).toHaveBeenCalledTimes(1);
    expect(source.start).toHaveBeenCalledWith(manager, events);
  });

  it('restarts the sources on a new CDP manager, ending the old subscriptions', async () => {
    getCdpManagerMock.mockReturnValueOnce({ id: 1 } as never);
    const { source, unsubscribe } = createSource();
    const events = new SessionEvents(connect, [source]);
    await events.ensureStarted();

    const second = { id: 2 };
    getCdpManagerMock.mockReturnValue(second as never);
    await events.ensureStarted();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(source.start).toHaveBeenCalledTimes(2);
    expect(source.start).toHaveBeenLastCalledWith(second, events);
  });

  it('unsubscribes subscriptions that finish after their manager was replaced', async () => {
    const unsubscribeFirst = vi.fn().mockResolvedValue(undefined);
    const unsubscribeSecond = vi.fn().mockResolvedValue(undefined);
    let resolveFirstStart: (subscription: {
      unsubscribe: () => Promise<void>;
    }) => void = () => undefined;
    const source = {
      start: vi
        .fn()
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              resolveFirstStart = resolve;
            }),
        )
        .mockResolvedValue({ unsubscribe: unsubscribeSecond }),
    };
    const events = new SessionEvents(connect, [source]);

    getCdpManagerMock.mockReturnValue({ id: 1 } as never);
    const firstRun = events.ensureStarted();

    // The manager is replaced before the first source finishes starting.
    getCdpManagerMock.mockReturnValue({ id: 2 } as never);
    await events.ensureStarted();
    expect(source.start).toHaveBeenCalledTimes(2);

    resolveFirstStart({ unsubscribe: unsubscribeFirst });
    await firstRun;

    expect(unsubscribeFirst).toHaveBeenCalledTimes(1);
    expect(unsubscribeSecond).not.toHaveBeenCalled();

    // The manager-2 subscription is the one kept: no restart.
    await events.ensureStarted();
    expect(source.start).toHaveBeenCalledTimes(2);
  });

  it('starts a failed source again on the next call, without restarting the others', async () => {
    getCdpManagerMock.mockReturnValue({ id: 1 } as never);
    const failing = {
      start: vi
        .fn()
        .mockRejectedValueOnce(new Error('not yet'))
        .mockResolvedValue({ unsubscribe: vi.fn() }),
    };
    const { source, unsubscribe } = createSource();
    const events = new SessionEvents(connect, [failing, source]);

    await events.ensureStarted();
    await events.ensureStarted();
    await events.ensureStarted();

    expect(failing.start).toHaveBeenCalledTimes(2);
    expect(source.start).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it('lets concurrent calls wait for the same retry of a failed source', async () => {
    getCdpManagerMock.mockReturnValue({ id: 1 } as never);
    let finishRetry: (value: {
      unsubscribe: () => Promise<void>;
    }) => void = () => undefined;
    const failing = {
      start: vi
        .fn()
        .mockRejectedValueOnce(new Error('not yet'))
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              finishRetry = resolve;
            }),
        ),
    };
    const events = new SessionEvents(connect, [failing]);
    await events.ensureStarted();

    const first = events.ensureStarted();
    const second = events.ensureStarted();
    await vi.waitFor(() => expect(failing.start).toHaveBeenCalledTimes(2));
    finishRetry({ unsubscribe: vi.fn() });
    await Promise.all([first, second]);

    expect(failing.start).toHaveBeenCalledTimes(2);
  });

  it('records a connection that cannot be made, and tries again later', async () => {
    const { source } = createSource();
    const failingConnect = vi
      .fn()
      .mockRejectedValueOnce(new Error('no client'))
      .mockResolvedValue({ id: 1 });
    const events = new SessionEvents(failingConnect, [source]);

    await events.ensureStarted();
    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 1,
      lastCaptureError: 'no client',
    });
    expect(source.start).not.toHaveBeenCalled();

    await events.ensureStarted();
    expect(source.start).toHaveBeenCalledTimes(1);
  });

  it('keeps the other sources when one fails to start', async () => {
    getCdpManagerMock.mockReturnValueOnce({ id: 1 } as never);
    const failing = { start: vi.fn().mockRejectedValue(new Error('boom')) };
    const { source, unsubscribe } = createSource();
    const events = new SessionEvents(connect, [failing, source]);

    expect(await events.ensureStarted()).toBeUndefined();

    getCdpManagerMock.mockReturnValue({ id: 2 } as never);
    await events.ensureStarted();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(failing.start).toHaveBeenCalledTimes(2);
  });
});

describe('SessionEvents start bound and errors', () => {
  beforeEach(() => {
    getCdpManagerMock.mockReset();
  });

  /**
   * Tracks whether a promise settled.
   *
   * @param promise - The promise.
   * @returns Read `settled` later.
   */
  function track(promise: Promise<unknown>): { settled: boolean } {
    const state = { settled: false };
    promise
      .finally(() => {
        state.settled = true;
      })
      .catch(() => undefined);
    return state;
  }

  it('does not hang later calls on a start that never finishes', async () => {
    vi.useFakeTimers();
    try {
      getCdpManagerMock.mockReturnValue({ id: 1 } as never);
      const source = {
        start: vi.fn(async () => new Promise<never>(() => undefined)),
      };
      const events = new SessionEvents(connect, [source]);

      const first = track(events.ensureStarted());
      await vi.advanceTimersByTimeAsync(SESSION_EVENTS_START_WAIT_MS);
      expect(first.settled).toBe(true);

      // The start is still running: a later call waits one bound, not
      // forever, and does not start the sources again.
      const later = track(events.ensureStarted());
      await vi.advanceTimersByTimeAsync(SESSION_EVENTS_START_WAIT_MS - 1);
      expect(later.settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(later.settled).toBe(true);
      expect(source.start).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns as soon as the sources started', async () => {
    getCdpManagerMock.mockReturnValue({ id: 1 } as never);
    const { source } = createSource();
    const events = new SessionEvents(connect, [source]);

    expect(await events.ensureStarted()).toBeUndefined();
    expect(source.start).toHaveBeenCalledTimes(1);
  });

  it('records a source that fails to start as a capture error', async () => {
    getCdpManagerMock.mockReturnValue({ id: 1 } as never);
    const failing = {
      start: vi
        .fn()
        .mockRejectedValue(
          new Error(
            'boom at https://mainnet.infura.io/v3/0123456789abcdef0123456789abcdef',
          ),
        ),
    };
    const events = new SessionEvents(connect, [failing]);

    await events.ensureStarted();

    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 1,
      lastCaptureError: 'boom at https://mainnet.infura.io/v3/[REDACTED]',
    });
  });

  it('reportError counts, redacts and cuts an error, and never throws', () => {
    const events = new SessionEvents(connect, []);

    events.reportError(new Error('x'.repeat(400)));
    expect(events.buffer.summary().lastCaptureError).toBe(
      `${'x'.repeat(300)}…`,
    );
    events.reportError('plain text');
    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 2,
      lastCaptureError: 'plain text',
    });

    vi.spyOn(events.buffer, 'noteCaptureError').mockImplementation(() => {
      throw new Error('buffer broken');
    });
    expect(() => events.reportError(new Error('y'))).not.toThrowError();
  });
});

describe('getSessionEvents', () => {
  it('returns one instance per browser context, with its own buffer', () => {
    const first = {} as BrowserContext;
    const second = {} as BrowserContext;
    const events = getSessionEvents(first);

    expect(getSessionEvents(first)).toBe(events);
    const other = getSessionEvents(second);
    expect(other).not.toBe(events);
    expect(other.buffer.startedAt).toBeGreaterThan(events.buffer.startedAt);
  });
});

describe('getActiveSessionEvents', () => {
  /**
   * Builds a session manager with a platform driver.
   *
   * @param driver - The platform driver.
   * @param context - The browser context.
   * @returns The session manager.
   */
  function createManager(
    driver: Partial<IPlatformDriver> | undefined,
    context: BrowserContext = {} as BrowserContext,
  ): ISessionManager {
    return {
      getPlatformDriver: () => driver as IPlatformDriver | undefined,
      getContext: () => context,
    } as unknown as ISessionManager;
  }

  it('returns the browser context events without a mobile driver', () => {
    const context = {} as BrowserContext;

    expect(getActiveSessionEvents(createManager(undefined, context))).toBe(
      getSessionEvents(context),
    );
    expect(
      getActiveSessionEvents(
        createManager({ getPlatform: () => 'browser' }, context),
      ),
    ).toBe(getSessionEvents(context));
  });

  it('returns one instance per mobile driver, started on its Hermes client', async () => {
    const client = {
      connect: vi
        .fn()
        .mockResolvedValue({ ok: false, code: 'X', message: 'down' }),
      send: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    };
    const driver = {
      getPlatform: (): 'ios' => 'ios',
      getHermesEventClient: vi.fn().mockResolvedValue(client),
    };
    const manager = createManager(driver);

    const events = getActiveSessionEvents(manager);
    expect(getActiveSessionEvents(manager)).toBe(events);
    expect(getActiveSessionEvents(createManager({ ...driver }))).not.toBe(
      events,
    );

    await events.ensureStarted();
    expect(driver.getHermesEventClient).toHaveBeenCalledTimes(1);
    expect(client.on).toHaveBeenCalledWith(
      'Runtime.consoleAPICalled',
      expect.any(Function),
    );
    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 1,
      lastCaptureError: 'Hermes connect failed: [X] down',
    });
  });

  it('records a mobile driver without a Hermes client as a capture error', async () => {
    const events = getActiveSessionEvents(
      createManager({ getPlatform: () => 'android' }),
    );

    await events.ensureStarted();

    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 1,
      lastCaptureError: 'No Hermes client for the session target',
    });
  });
});
