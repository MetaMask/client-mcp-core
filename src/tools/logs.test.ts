import type { BrowserContext } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';

import { logsTool } from './logs.js';
import { createMockSessionManager } from './test-utils/mock-factories.js';
import { ErrorCodes } from './types/errors.js';
import type { ConsoleRecord } from './types/events.js';
import { getSessionEvents } from '../events/session-events.js';
import type { IPlatformDriver } from '../platform/types.js';
import type { ToolContext } from '../types/http.js';

vi.mock('../platform/cdp-manager.js', () => ({
  getCdpManager: vi.fn().mockReturnValue({
    subscribe: vi.fn().mockResolvedValue({ unsubscribe: vi.fn() }),
  }),
}));

const TARGET = {
  kind: 'sw' as const,
  id: 'W',
  url: 'chrome-extension://x/bg.js',
};

/**
 * Builds a tool context around a fake browser context.
 *
 * @param hasActive - Whether a session is active.
 * @returns The context and its browser context.
 */
function createContext(hasActive = true): {
  context: ToolContext;
  browserContext: BrowserContext;
} {
  const browserContext = {} as BrowserContext;
  const sessionManager = createMockSessionManager({ hasActive });
  sessionManager.getContext.mockReturnValue(browserContext);
  return {
    context: { sessionManager } as unknown as ToolContext,
    browserContext,
  };
}

describe('logsTool', () => {
  it('fails without a session', async () => {
    const { context } = createContext(false);
    expect(await logsTool({}, context)).toMatchObject({
      ok: false,
      error: { code: ErrorCodes.MM_NO_ACTIVE_SESSION },
    });
  });

  it('reads console records with cursor, since, limit and grep', async () => {
    const { context, browserContext } = createContext();
    const { buffer } = getSessionEvents(browserContext);
    buffer.append<ConsoleRecord>('console', {
      t: 100,
      target: TARGET,
      level: 'error',
      text: 'alpha failed',
    });
    buffer.append('network', { t: 150, target: TARGET });
    buffer.append<ConsoleRecord>('console', {
      t: 200,
      target: TARGET,
      level: 'error',
      text: 'beta failed',
    });
    buffer.append<ConsoleRecord>('console', {
      t: 300,
      target: TARGET,
      level: 'error',
      text: 'alpha again',
    });

    const all = await logsTool({}, context);
    expect(all).toMatchObject({
      ok: true,
      result: {
        cursor: 4,
        hasMore: false,
        gap: false,
        summary: { seq: 4, counts: { console: 3, network: 1 } },
      },
    });

    const grep = await logsTool({ grep: '^alpha', limit: 1 }, context);
    expect(grep).toMatchObject({
      ok: true,
      result: {
        records: [{ seq: 1, text: 'alpha failed' }],
        cursor: 1,
        hasMore: true,
      },
    });

    const since = await logsTool({ since: '200', cursor: 3 }, context);
    expect(since).toMatchObject({
      ok: true,
      result: { records: [{ seq: 4 }], cursor: 4, hasMore: false },
    });

    const iso = await logsTool(
      { since: new Date(250).toISOString(), action: 'read' },
      context,
    );
    expect(iso.ok && iso.result).toMatchObject({ records: [{ seq: 4 }] });
  });

  it('rejects an invalid grep', async () => {
    const { context } = createContext();
    expect(await logsTool({ grep: '(' }, context)).toMatchObject({
      ok: false,
      error: { code: ErrorCodes.MM_INVALID_INPUT },
    });
  });

  it('accepts a pattern that is only valid without the u flag', async () => {
    const { context, browserContext } = createContext();
    const { buffer } = getSessionEvents(browserContext);
    buffer.append<ConsoleRecord>('console', {
      t: 100,
      target: TARGET,
      level: 'error',
      text: 'foo-bar failed',
    });
    const result = await logsTool({ grep: 'foo\\-bar' }, context);
    expect(result).toMatchObject({
      ok: true,
      result: { records: [{ text: 'foo-bar failed' }] },
    });
  });

  it('rejects a grep pattern longer than 256 characters', async () => {
    const { context } = createContext();
    expect(await logsTool({ grep: 'x'.repeat(257) }, context)).toMatchObject({
      ok: false,
      error: { code: ErrorCodes.MM_INVALID_INPUT },
    });
  });

  it('configure changes the recorded levels', async () => {
    const { context, browserContext } = createContext();
    const events = getSessionEvents(browserContext);
    expect(events.config.consoleLevels).toStrictEqual(['error']);

    const result = await logsTool(
      { action: 'configure', levels: ['error', 'warning', 'error'] },
      context,
    );

    expect(result).toMatchObject({
      ok: true,
      result: { action: 'configure', config: { levels: ['error', 'warning'] } },
    });
    expect(events.config.consoleLevels).toStrictEqual(['error', 'warning']);
  });
});

describe('logsTool on mobile', () => {
  it('reads the Hermes console records of the mobile session', async () => {
    const client = {
      connect: vi.fn().mockResolvedValue({
        ok: true,
        target: { id: 'H1', logicalDeviceId: 'D', title: 'MetaMask' },
      }),
      send: vi.fn().mockResolvedValue({
        ok: true,
        result: { result: { value: 'installed' } },
      }),
      on: vi.fn(),
      off: vi.fn(),
    };
    const sessionManager = createMockSessionManager({ hasActive: true });
    const driver = {
      getPlatform: () => 'ios',
      getHermesEventClient: async () => client,
    } as unknown as IPlatformDriver;
    sessionManager.getPlatformDriver = (): IPlatformDriver => driver;
    const context = { sessionManager } as unknown as ToolContext;

    const marked = await logsTool({}, context);
    const onConsole = client.on.mock.calls.find(
      ([name]) => name === 'Runtime.consoleAPICalled',
    )?.[1] as (event: { params: unknown }) => void;
    onConsole({
      params: {
        type: 'error',
        args: [{ type: 'string', value: 'mm-p2-29 probe' }],
      },
    });
    const mark =
      marked.ok && 'cursor' in marked.result ? marked.result.cursor : -1;
    const result = await logsTool({ cursor: mark, grep: 'p2-29' }, context);

    expect(result).toMatchObject({
      ok: true,
      result: {
        records: [
          {
            target: { kind: 'hermes', id: 'H1', url: '' },
            level: 'error',
            text: 'mm-p2-29 probe',
          },
        ],
        gap: false,
        hasMore: false,
        summary: { captureErrors: 0 },
      },
    });
    expect(sessionManager.getContext).not.toHaveBeenCalled();
  });
});
