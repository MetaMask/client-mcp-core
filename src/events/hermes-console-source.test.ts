import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hookScript, HermesConsoleSource } from './hermes-console-source.js';
import { SessionEvents } from './session-events.js';
import type { HermesEventClient } from '../platform/types.js';
import type { ConsoleRecord } from '../tools/types/events.js';

const INFURA_KEY = '0123456789abcdef0123456789abcdef';

type SendResult =
  | { ok: true; result: unknown }
  | {
      ok: false;
      code: string;
      message: string;
    };

type FakeClient = HermesEventClient & {
  emit: (name: string, payload: unknown) => void;
  listenerCount: () => number;
  send: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  /** Answers of `Runtime.evaluate`, in order; the last one repeats. */
  evaluations: SendResult[];
  /** Called while `Runtime.enable` waits for its response. */
  onEnable?: () => void;
};

/**
 * Creates a fake persistent Hermes client.
 *
 * @returns The client.
 */
function createClient(): FakeClient {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const client = {
    evaluations: [
      { ok: true, result: { result: { value: 'installed' } } },
    ] as SendResult[],
    connect: vi.fn().mockResolvedValue({
      ok: true,
      target: { id: 'T1', logicalDeviceId: 'D1', title: 'MetaMask' },
    }),
    send: vi.fn(async (method: string): Promise<SendResult> => {
      if (method === 'Runtime.enable') {
        client.onEnable?.();
      }
      if (method === 'Runtime.evaluate') {
        return client.evaluations.length > 1
          ? (client.evaluations.shift() as SendResult)
          : client.evaluations[0];
      }
      return { ok: true, result: {} };
    }),
    on: vi.fn((name: string, listener: (payload: unknown) => void) => {
      let set = listeners.get(name);
      if (!set) {
        set = new Set();
        listeners.set(name, set);
      }
      set.add(listener);
    }),
    off: vi.fn((name: string, listener: (payload: unknown) => void) => {
      listeners.get(name)?.delete(listener);
    }),
    emit: (name: string, payload: unknown): void => {
      for (const listener of listeners.get(name) ?? []) {
        listener(payload);
      }
    },
    listenerCount: (): number =>
      [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
  return client as unknown as FakeClient;
}

/**
 * Starts a Hermes console source on a fake client.
 *
 * @returns The client, session events and the binding name of the source.
 */
async function startSource(): Promise<{
  client: FakeClient;
  events: SessionEvents<HermesEventClient>;
  source: HermesConsoleSource;
  binding: string;
  unsubscribe: () => Promise<void>;
}> {
  const client = createClient();
  const events = new SessionEvents<HermesEventClient>(() => client, []);
  const source = new HermesConsoleSource();
  const { unsubscribe } = await source.start(client, events);
  const binding = (
    client.send.mock.calls.find(
      ([method]) => method === 'Runtime.addBinding',
    )?.[1] as { name: string }
  ).name;
  return { client, events, source, binding, unsubscribe };
}

/**
 * Builds the parameters of a Hermes `Runtime.consoleAPICalled` event.
 *
 * @param type - The console call type.
 * @param text - The string argument.
 * @param extra - More parameters.
 * @returns The event.
 */
function consoleEvent(
  type: string,
  text: string,
  extra: Record<string, unknown> = {},
): { method: string; params: unknown } {
  return {
    method: 'Runtime.consoleAPICalled',
    params: {
      type,
      args: [{ type: 'string', value: text }],
      executionContextId: 1,
      timestamp: 1,
      stackTrace: {
        callFrames: [
          {
            url: `http://localhost:8085/index.bundle?platform=ios&token=${INFURA_KEY}`,
            lineNumber: 9,
            columnNumber: 4,
          },
        ],
      },
      ...extra,
    },
  };
}

/**
 * Builds a `Runtime.bindingCalled` event of the hook.
 *
 * @param name - The binding name.
 * @param report - The hook report.
 * @returns The event.
 */
function bindingEvent(
  name: string,
  report: unknown,
): { method: string; params: unknown } {
  return {
    method: 'Runtime.bindingCalled',
    params: { name, payload: JSON.stringify(report), executionContextId: 1 },
  };
}

/**
 * Reads every console record.
 *
 * @param events - The session events.
 * @returns The records.
 */
function readAll(events: SessionEvents<HermesEventClient>): ConsoleRecord[] {
  return events.buffer.read<ConsoleRecord>({ kind: 'console', limit: 100 })
    .records;
}

/**
 * Lets pending promise callbacks run.
 */
async function flush(): Promise<void> {
  for (let index = 0; index < 5; index++) {
    await Promise.resolve();
  }
}

describe('hookScript', () => {
  /**
   * Builds a fake React Native global with `ErrorUtils` and a binding.
   *
   * @param bindings - Binding names to define.
   * @returns The global, the original handler and the binding calls.
   */
  function createGlobal(bindings: string[]): {
    sandbox: Record<string, unknown>;
    original: ReturnType<typeof vi.fn>;
    calls: Record<string, string[]>;
  } {
    const original = vi.fn().mockReturnValue('handled');
    let handler: unknown = original;
    const calls: Record<string, string[]> = {};
    const sandbox: Record<string, unknown> = {
      ErrorUtils: {
        getGlobalHandler: (): unknown => handler,
        setGlobalHandler: (next: unknown): void => {
          handler = next;
        },
      },
    };
    for (const name of bindings) {
      calls[name] = [];
      sandbox[name] = (payload: string): void => {
        calls[name]?.push(payload);
      };
    }
    sandbox.__r = (): undefined => undefined;
    sandbox.globalThis = sandbox;
    return { sandbox, original, calls };
  }

  /**
   * Calls the current global handler of a fake global.
   *
   * @param sandbox - The fake global.
   * @param args - The handler arguments.
   * @returns What the handler returned.
   */
  function callHandler(
    sandbox: Record<string, unknown>,
    ...args: unknown[]
  ): unknown {
    const utils = sandbox.ErrorUtils as { getGlobalHandler: () => unknown };
    return (utils.getGlobalHandler() as (...rest: unknown[]) => unknown)(
      ...args,
    );
  }

  it('is not ready before the bundle ran', () => {
    expect(runInNewContext(hookScript('__b'), {})).toBe('not-ready');
    const { sandbox } = createGlobal([]);
    delete sandbox.__r;
    expect(runInNewContext(hookScript('__b'), sandbox)).toBe('not-ready');
  });

  it('installs once, reports the error, then calls the previous handler unchanged', () => {
    const { sandbox, original, calls } = createGlobal(['__b']);

    expect(runInNewContext(hookScript('__b'), sandbox)).toBe('installed');
    expect(runInNewContext(hookScript('__b'), sandbox)).toBe('present');

    const error = new Error('boom');
    error.stack = 'Error: boom\n    at x (index.bundle:1:2)';
    const thisValue = { me: true };
    const utils = sandbox.ErrorUtils as { getGlobalHandler: () => unknown };
    const handler = utils.getGlobalHandler() as (
      this: unknown,
      ...rest: unknown[]
    ) => unknown;
    expect(handler.call(thisValue, error, true)).toBe('handled');

    expect(calls.__b).toStrictEqual([
      JSON.stringify({
        fatal: true,
        text: 'Error: boom\n    at x (index.bundle:1:2)',
      }),
    ]);
    expect(original).toHaveBeenCalledTimes(1);
    expect(original.mock.calls[0]).toStrictEqual([error, true]);
    expect(original.mock.instances[0]).toBe(thisValue);
  });

  it('reports to every session binding, once per error', () => {
    const { sandbox, calls } = createGlobal(['__a', '__b']);
    runInNewContext(hookScript('__a'), sandbox);
    expect(runInNewContext(hookScript('__b'), sandbox)).toBe('present');

    const error = new Error('once');
    callHandler(sandbox, error, false);
    callHandler(sandbox, error, false);
    callHandler(sandbox, 'plain', false);

    expect(calls.__a).toHaveLength(2);
    expect(calls.__b).toHaveLength(2);
    expect(JSON.parse(calls.__a?.[1])).toStrictEqual({
      fatal: false,
      text: 'plain',
    });
  });

  it('wraps a handler the app set after the hook, and keeps the chain', () => {
    const { sandbox, original, calls } = createGlobal(['__b']);
    runInNewContext(hookScript('__b'), sandbox);
    const appHandler = vi.fn();
    (
      sandbox.ErrorUtils as { setGlobalHandler: (next: unknown) => void }
    ).setGlobalHandler(appHandler);

    expect(runInNewContext(hookScript('__b'), sandbox)).toBe('installed');
    callHandler(sandbox, new Error('later'), false);

    expect(calls.__b).toHaveLength(1);
    expect(appHandler).toHaveBeenCalledTimes(1);
    expect(original).not.toHaveBeenCalled();
  });

  it('calls the previous handler when reporting fails', () => {
    const { sandbox, original } = createGlobal([]);
    sandbox.__b = (): never => {
      throw new Error('binding broken');
    };
    runInNewContext(hookScript('__b'), sandbox);

    callHandler(sandbox, new Error('x'), true);

    expect(original).toHaveBeenCalledTimes(1);
  });
});

describe('HermesConsoleSource', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects, adds a session binding, enables Runtime and installs the hook', async () => {
    const { client, binding } = await startSource();

    expect(binding).toMatch(/^__mmLogs_[0-9a-f]{12}$/u);
    expect(client.send.mock.calls.map(([method]) => method)).toStrictEqual([
      'Runtime.addBinding',
      'Runtime.enable',
      'Runtime.evaluate',
    ]);
    const [, params] = client.send.mock.calls[2] as [
      string,
      { expression: string; returnByValue: boolean },
    ];
    expect(params).toStrictEqual({
      expression: hookScript(binding),
      returnByValue: true,
    });
  });

  it('uses another binding name in another session', async () => {
    const first = await startSource();
    const second = await startSource();
    expect(first.binding).not.toBe(second.binding);
  });

  it('records console messages with target.kind hermes, redacted', async () => {
    const { client, events } = await startSource();

    client.emit(
      'Runtime.consoleAPICalled',
      consoleEvent(
        'error',
        `mm-p2-29 probe https://mainnet.infura.io/v3/${INFURA_KEY}`,
      ),
    );

    expect(readAll(events)).toStrictEqual([
      {
        seq: 1,
        t: expect.any(Number),
        target: { kind: 'hermes', id: 'T1', url: '' },
        level: 'error',
        text: 'mm-p2-29 probe https://mainnet.infura.io/v3/[REDACTED]',
        location:
          'http://localhost:8085/index.bundle?platform=ios&token=[REDACTED]:10:5',
      },
    ]);
  });

  it('applies the session levels', async () => {
    const { client, events } = await startSource();

    client.emit('Runtime.consoleAPICalled', consoleEvent('warning', 'w1'));
    events.config = { consoleLevels: ['error', 'warning'], rpcErrors: false };
    client.emit('Runtime.consoleAPICalled', consoleEvent('warning', 'w2'));
    client.emit('Runtime.consoleAPICalled', consoleEvent('log', 'l1'));

    expect(readAll(events).map((record) => record.text)).toStrictEqual(['w2']);
  });

  it('drops the replay that arrives before the Runtime.enable response, and synthetic messages', async () => {
    const client = createClient();
    client.onEnable = (): void => {
      client.emit(
        'Runtime.consoleAPICalled',
        consoleEvent('error', 'replayed'),
      );
    };
    const events = new SessionEvents<HermesEventClient>(() => client, []);
    await new HermesConsoleSource().start(client, events);

    client.emit(
      'Runtime.consoleAPICalled',
      consoleEvent('error', 'note', { context: 'main#InstanceAgent' }),
    );
    client.emit('Runtime.consoleAPICalled', consoleEvent('error', 'fresh'));

    expect(readAll(events).map((record) => record.text)).toStrictEqual([
      'fresh',
    ]);
  });

  it('marks the console error of an uncaught error that the hook reports after it', async () => {
    const { client, events, binding } = await startSource();

    client.emit(
      'Runtime.consoleAPICalled',
      consoleEvent(
        'error',
        'Error: mm-p2-29 uncaught\n    at anonymous (:1:35)',
      ),
    );
    client.emit(
      'Runtime.bindingCalled',
      bindingEvent(binding, {
        fatal: true,
        text: 'Error: mm-p2-29 uncaught\n    at anonymous (:1:35)',
      }),
    );

    expect(readAll(events)).toStrictEqual([
      expect.objectContaining({
        seq: 1,
        text: 'Error: mm-p2-29 uncaught\n    at anonymous (:1:35)',
        uncaught: true,
        fatal: true,
      }),
    ]);
  });

  it('marks the newest console error when two share a first line', async () => {
    const { client, events, binding } = await startSource();

    client.emit(
      'Runtime.consoleAPICalled',
      consoleEvent('error', 'Error: same\n    at caught (:1:1)'),
    );
    client.emit(
      'Runtime.consoleAPICalled',
      consoleEvent('error', 'Error: same\n    at uncaught (:2:2)'),
    );
    client.emit(
      'Runtime.bindingCalled',
      bindingEvent(binding, {
        fatal: true,
        text: 'Error: same\n    at uncaught (:2:2)',
      }),
    );

    const [caught, uncaught] = readAll(events);
    expect(caught?.uncaught).toBeUndefined();
    expect(caught?.fatal).toBeUndefined();
    expect(uncaught).toMatchObject({
      seq: 2,
      text: 'Error: same\n    at uncaught (:2:2)',
      uncaught: true,
      fatal: true,
    });
  });

  it('records the hook report first and drops the console error that follows', async () => {
    const { client, events, binding } = await startSource();

    client.emit(
      'Runtime.bindingCalled',
      bindingEvent(binding, {
        fatal: false,
        text: `Error: key https://mainnet.infura.io/v3/${INFURA_KEY}\n    at f (:1:1)`,
      }),
    );
    client.emit(
      'Runtime.consoleAPICalled',
      consoleEvent(
        'error',
        `Error: key https://mainnet.infura.io/v3/${INFURA_KEY}\n    at f (:1:1)`,
      ),
    );
    client.emit(
      'Runtime.consoleAPICalled',
      consoleEvent('error', 'another error'),
    );

    expect(readAll(events)).toStrictEqual([
      {
        seq: 1,
        t: expect.any(Number),
        target: { kind: 'hermes', id: 'T1', url: '' },
        level: 'error',
        text: 'Error: key https://mainnet.infura.io/v3/[REDACTED]\n    at f (:1:1)',
        uncaught: true,
      },
      expect.objectContaining({ seq: 2, text: 'another error' }),
    ]);
  });

  it('ignores other bindings and payloads that are not reports', async () => {
    const { client, events, binding } = await startSource();

    client.emit(
      'Runtime.bindingCalled',
      bindingEvent('__other', { fatal: true, text: 'x' }),
    );
    client.emit('Runtime.bindingCalled', {
      method: 'Runtime.bindingCalled',
      params: { name: binding, payload: 'not json' },
    });
    client.emit('Runtime.bindingCalled', bindingEvent(binding, { text: 1 }));
    client.emit('Runtime.bindingCalled', {
      method: 'Runtime.bindingCalled',
      params: { name: binding, payload: 7 },
    });

    expect(readAll(events)).toStrictEqual([]);
  });

  it('reinstalls the hook after a reload (a new execution context)', async () => {
    const { client, binding } = await startSource();
    client.send.mockClear();

    client.emit('Runtime.executionContextCreated', {
      method: 'Runtime.executionContextCreated',
      params: { context: { id: 2, name: 'main', origin: '' } },
    });
    await flush();

    expect(client.send).toHaveBeenCalledWith(
      'Runtime.evaluate',
      { expression: hookScript(binding), returnByValue: true },
      expect.anything(),
    );
    expect(client.send).not.toHaveBeenCalledWith(
      'Runtime.enable',
      undefined,
      expect.anything(),
    );
  });

  it('retries the hook until the bundle has run', async () => {
    vi.useFakeTimers();
    const client = createClient();
    client.evaluations = [
      { ok: true, result: { result: { value: 'not-ready' } } },
      {
        ok: true,
        result: { exceptionDetails: { text: "Property '__r' doesn't exist" } },
      },
      { ok: true, result: { result: { value: 'installed' } } },
    ];
    const events = new SessionEvents<HermesEventClient>(() => client, []);
    await new HermesConsoleSource().start(client, events);

    await vi.advanceTimersByTimeAsync(1_000);

    const evaluations = client.send.mock.calls.filter(
      ([method]) => method === 'Runtime.evaluate',
    );
    expect(evaluations).toHaveLength(3);
    expect(events.buffer.summary().captureErrors).toBe(0);
  });

  it('counts a hook that cannot be installed in time as a capture error', async () => {
    vi.useFakeTimers();
    const client = createClient();
    client.evaluations = [
      { ok: false, code: 'HERMES_TIMEOUT', message: 'timed out' },
    ];
    const events = new SessionEvents<HermesEventClient>(() => client, []);
    await new HermesConsoleSource().start(client, events);

    await vi.advanceTimersByTimeAsync(61_000);

    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 1,
      lastCaptureError:
        'uncaught-error hook not installed: [HERMES_TIMEOUT] timed out',
    });
  });

  it('stops a pending hook install when a reload starts a new one', async () => {
    vi.useFakeTimers();
    const client = createClient();
    client.evaluations = [
      { ok: true, result: { result: { value: 'not-ready' } } },
    ];
    const events = new SessionEvents<HermesEventClient>(() => client, []);
    await new HermesConsoleSource().start(client, events);
    client.emit('Runtime.executionContextCreated', {
      method: 'Runtime.executionContextCreated',
      params: {},
    });
    await vi.advanceTimersByTimeAsync(61_000);

    // Only the newest install reports.
    expect(events.buffer.summary().captureErrors).toBe(1);
  });

  it('enables again on a new socket and counts the lost connection', async () => {
    const { client, events, binding } = await startSource();
    client.send.mockClear();

    client.emit('disconnected', { reason: '[CONNECTION_LOST]' });
    client.emit('contextCreated', {
      reason: 'reconnect',
      reconnected: true,
      target: { id: 'T2', logicalDeviceId: 'D1', title: 'MetaMask' },
    });
    await flush();
    client.emit('Runtime.consoleAPICalled', consoleEvent('error', 'after'));

    expect(client.send.mock.calls.map(([method]) => method)).toStrictEqual([
      'Runtime.addBinding',
      'Runtime.enable',
      'Runtime.evaluate',
    ]);
    expect(client.send.mock.calls[0]?.[1]).toStrictEqual({ name: binding });
    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 1,
      lastCaptureError: 'Hermes connection lost: [CONNECTION_LOST]',
    });
    expect(readAll(events)).toStrictEqual([
      expect.objectContaining({
        text: 'after',
        target: { kind: 'hermes', id: 'T2', url: '' },
      }),
    ]);
  });

  it('ignores contextCreated of the first connect and of a reload', async () => {
    const { client } = await startSource();
    client.send.mockClear();

    client.emit('contextCreated', {
      reason: 'reload',
      reconnected: false,
      target: { id: 'T1' },
    });
    await flush();

    expect(client.send).not.toHaveBeenCalled();
  });

  it('counts a failed re-enable and a failed reconnect loop', async () => {
    const { client, events } = await startSource();
    client.send.mockResolvedValue({
      ok: false,
      code: 'HERMES_CDP_FAILED',
      message: 'nope',
    });

    client.emit('contextCreated', {
      reason: 'reconnect',
      reconnected: true,
      target: {},
    });
    await flush();
    client.emit('reconnectFailed', {
      attempts: 6,
      code: 'HERMES_TARGET_NOT_FOUND',
      message: 'gone',
    });

    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 2,
      lastCaptureError:
        'Hermes reconnect failed: [HERMES_TARGET_NOT_FOUND] gone',
    });
  });

  it('does not enable twice when start connect emits contextCreated', async () => {
    const client = createClient();
    client.connect.mockImplementationOnce(async () => {
      const target = { id: 'T1', logicalDeviceId: 'D1', title: 'MetaMask' };
      client.emit('contextCreated', {
        reason: 'connect',
        reconnected: false,
        target,
      });
      return { ok: true, target };
    });
    const events = new SessionEvents<HermesEventClient>(() => client, []);
    await new HermesConsoleSource().start(client, events);
    await flush();

    expect(
      client.send.mock.calls.filter(([method]) => method === 'Runtime.enable'),
    ).toHaveLength(1);
  });

  it('enables once a client that failed to connect on start connects later', async () => {
    const client = createClient();
    client.connect.mockResolvedValueOnce({
      ok: false,
      code: 'HERMES_TARGET_NOT_FOUND',
      message: 'not ready',
    });
    const events = new SessionEvents<HermesEventClient>(() => client, []);
    await new HermesConsoleSource().start(client, events);

    expect(events.buffer.summary()).toMatchObject({
      captureErrors: 1,
      lastCaptureError:
        'Hermes connect failed: [HERMES_TARGET_NOT_FOUND] not ready',
    });
    expect(client.send).not.toHaveBeenCalled();

    client.emit('contextCreated', {
      reason: 'connect',
      reconnected: false,
      target: { id: 'T2', logicalDeviceId: 'D1', title: 'MetaMask' },
    });
    await flush();
    client.emit('Runtime.consoleAPICalled', consoleEvent('error', 'ready'));

    expect(client.send.mock.calls.map(([method]) => method)).toStrictEqual([
      'Runtime.addBinding',
      'Runtime.enable',
      'Runtime.evaluate',
    ]);
    expect(readAll(events)).toStrictEqual([
      expect.objectContaining({
        text: 'ready',
        target: { kind: 'hermes', id: 'T2', url: '' },
      }),
    ]);
  });

  it.each([
    {
      label: 'connect',
      setup: (client: FakeClient): void => {
        client.connect.mockResolvedValueOnce({
          ok: false,
          code: 'HERMES_TARGET_NOT_FOUND',
          message: 'no target',
        });
      },
      expected: 'Hermes connect failed: [HERMES_TARGET_NOT_FOUND] no target',
    },
    {
      label: 'Runtime.enable',
      setup: (client: FakeClient): void => {
        client.send.mockImplementation(async (method: string) =>
          method === 'Runtime.enable'
            ? { ok: false, code: 'HERMES_CDP_FAILED', message: 'enable' }
            : { ok: true, result: {} },
        );
      },
      expected: 'Runtime.enable failed: [HERMES_CDP_FAILED] enable',
    },
    {
      label: 'Runtime.addBinding',
      setup: (client: FakeClient): void => {
        client.send.mockResolvedValue({
          ok: false,
          code: 'HERMES_CDP_FAILED',
          message: 'binding',
        });
      },
      expected: 'Runtime.addBinding failed: [HERMES_CDP_FAILED] binding',
    },
  ])(
    'records a $label failure on start without throwing and keeps listening',
    async ({ setup, expected }) => {
      const client = createClient();
      setup(client);
      const events = new SessionEvents<HermesEventClient>(() => client, []);

      await new HermesConsoleSource().start(client, events);

      expect(events.buffer.summary()).toMatchObject({
        captureErrors: 1,
        lastCaptureError: expected,
      });
      expect(client.listenerCount()).toBeGreaterThan(0);
    },
  );

  it('stops recording after unsubscribe', async () => {
    const { client, events, unsubscribe } = await startSource();

    await unsubscribe();
    client.emit('Runtime.consoleAPICalled', consoleEvent('error', 'late'));

    expect(client.listenerCount()).toBe(0);
    expect(readAll(events)).toStrictEqual([]);
  });

  it('releases the console object group from time to time', async () => {
    const { client } = await startSource();

    for (let index = 0; index < 200; index++) {
      client.emit('Runtime.consoleAPICalled', consoleEvent('log', 'x'));
    }

    expect(client.send).toHaveBeenCalledWith(
      'Runtime.releaseObjectGroup',
      { objectGroup: 'ConsoleObjectGroup' },
      expect.anything(),
    );
  });

  it('shares the cursor and gap of the session buffer', async () => {
    const client = createClient();
    const events = new SessionEvents<HermesEventClient>(() => client, []);
    await new HermesConsoleSource().start(client, events);
    const mark = events.buffer.seq;

    for (let index = 0; index < 1001; index++) {
      client.emit(
        'Runtime.consoleAPICalled',
        consoleEvent('error', `e${index}`),
      );
    }

    const page = events.buffer.read<ConsoleRecord>({
      kind: 'console',
      cursor: mark,
      limit: 2,
    });
    expect(page).toMatchObject({ hasMore: true, gap: true, cursor: 3 });
    expect(page.records.map((record) => record.text)).toStrictEqual([
      'e1',
      'e2',
    ]);
    expect(page.summary.dropped.console).toBe(1);
  });
});
