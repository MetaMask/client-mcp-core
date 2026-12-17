/* eslint-disable n/no-unsupported-features/node-builtins */
/* eslint-disable n/no-process-env */
/* eslint-disable n/no-sync */
/* eslint-disable require-atomic-updates */
import { cosmiconfig } from 'cosmiconfig';
import * as fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MockInstance } from 'vitest';

import {
  applyObserveLevel,
  extractObserveFlag,
  extractPrettyFlag,
  extractProjectFlag,
  fail,
  failUsage,
  formatJsonOutput,
  getNetworkErrorCode,
  resolvePretty,
  setObserveLevel,
  setPrettyOutput,
  resolveTargetFromArgs,
  resolveFrameFromArgs,
  resolveWithinFromArgs,
  getPositionalTarget,
  getPositionalArgs,
  isConnectionError,
  isTransientError,
  parseIntFlag,
  parseStringFlag,
  parseLaunchArgs,
  validateLaunchArgs,
  readSelfOnboardingInput,
  printHelp,
  resolveRuntime,
  sendRequest,
  routeCommand,
  routeMockNetworkCommand,
  parseJsonArgument,
  normalizeMockNetworkAddPayload,
  resolveWorktreeRoot,
  readDaemonConfig,
  shutdownDaemon,
  waitForDaemon,
  discoverDaemon,
  autoStartDaemon,
  handleServe,
  handleStop,
  sleep,
  main,
} from './mm.js';
import type { RoutedCommand } from './mm.js';
import {
  DEFAULT_CDP_TIMEOUT_MS,
  DEFAULT_INTERACTION_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
} from '../tools/utils/constants.js';
import type { DaemonEndpoint } from '../types/http.js';
import {
  computeTimeoutBudget,
  fallbackHttpTimeoutMs,
} from '../utils/timeout-budget.js';

vi.mock('node:child_process', () => ({
  execSync: vi.fn(() => Buffer.from('/mock/worktree\n')),
  spawn: vi.fn(() => {
    const child = {
      unref: vi.fn(),
      on: vi.fn(
        (event: string, handler: (code: number | null) => void) =>
          event === 'exit' && setTimeout(() => handler(0), 10),
      ),
    };
    return child;
  }),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    realpath: vi.fn(async (p: string) => p),
    stat: vi.fn(async () => ({ isDirectory: () => true })),
    readFile: vi.fn(),
  };
});

vi.mock('node:module', () => ({
  createRequire: vi.fn(),
}));

vi.mock('../server/daemon-state.js', () => ({
  readDaemonState: vi.fn(async () => null),
  isDaemonAlive: vi.fn(async () => false),
  isDaemonVersionMatch: vi.fn(() => true),
  removeDaemonState: vi.fn(async () => {}),
  acquireStartupLock: vi.fn(async () => true),
  releaseStartupLock: vi.fn(async () => {}),
}));

const mockSearch = vi.fn();

vi.mock('cosmiconfig', () => ({
  cosmiconfig: vi.fn(() => ({
    search: mockSearch,
  })),
}));

let exitSpy: MockInstance;
let stderrSpy: MockInstance;
let stdoutSpy: MockInstance;

type FailureLine = {
  ok: false;
  error: { code: string; message: string; hint?: string; retryable: boolean };
  meta?: unknown;
};

/**
 * Returns the JSON failure lines the CLI printed on stdout.
 *
 * @returns The parsed `{"ok":false,...}` lines, in order.
 */
function failureLines(): FailureLine[] {
  return stdoutSpy.mock.calls
    .map((call) => String(call[0]))
    .filter((line) => line.startsWith('{"ok":false'))
    .map((line) => JSON.parse(line) as FailureLine);
}

/**
 * Asserts that the CLI failed with one JSON line on stdout and exited with
 * the given code.
 *
 * @param message - The expected message, or an asymmetric matcher.
 * @param exitCode - The expected process exit code.
 * @returns The failure line.
 */
function expectFailure(message: unknown, exitCode: number): FailureLine {
  const lines = failureLines();
  expect(lines.length).toBeGreaterThan(0);
  const line = lines[0];
  expect(line.ok).toBe(false);
  expect(line.error.message).toStrictEqual(message);
  expect(typeof line.error.code).toBe('string');
  expect(typeof line.error.retryable).toBe('boolean');
  expect(exitSpy).toHaveBeenCalledWith(exitCode);
  return line;
}
const mockCreateRequire = vi.mocked(createRequire);
const mockResolveRuntime = vi.fn();

// eslint-disable-next-line vitest/require-top-level-describe
beforeEach(() => {
  vi.clearAllMocks();
  // A developer's own MM_PRETTY must not change the output format in tests.
  vi.stubEnv('MM_PRETTY', undefined);
  mockSearch.mockResolvedValue({
    config: { daemon: './daemon.ts', runtime: 'tsx' },
    filepath: '/mock/worktree/mm-client-cli.config.ts',
    isEmpty: false,
  });
  exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
    throw new Error('process.exit');
  }) as never);
  stderrSpy = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  stdoutSpy = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  mockResolveRuntime.mockReturnValue('/mock/worktree/node_modules/tsx/cli.mjs');
  mockCreateRequire.mockReturnValue({
    resolve: mockResolveRuntime,
  } as never);
});

// eslint-disable-next-line vitest/require-top-level-describe
afterEach(() => {
  exitSpy.mockRestore();
  stderrSpy.mockRestore();
  stdoutSpy.mockRestore();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setPrettyOutput(false);
});

describe('extractProjectFlag', () => {
  it('returns args unchanged when no --project flag', () => {
    const result = extractProjectFlag(['launch', '--force']);
    expect(result).toStrictEqual({
      args: ['launch', '--force'],
      projectPath: undefined,
    });
  });

  it('extracts project path and removes flag from args', () => {
    const result = extractProjectFlag([
      '--project',
      '/path/to/project',
      'launch',
    ]);
    expect(result).toStrictEqual({
      args: ['launch'],
      projectPath: '/path/to/project',
    });
  });

  it('handles --project in the middle of args', () => {
    const result = extractProjectFlag([
      'launch',
      '--project',
      '/my/path',
      '--force',
    ]);
    expect(result).toStrictEqual({
      args: ['launch', '--force'],
      projectPath: '/my/path',
    });
  });

  it('exits when --project has no value', () => {
    expect(() => extractProjectFlag(['--project'])).toThrowError(
      'process.exit',
    );
    expectFailure('--project requires a path value', 2);
  });

  it('exits when --project value starts with --', () => {
    expect(() => extractProjectFlag(['--project', '--force'])).toThrowError(
      'process.exit',
    );
    expectFailure('--project requires a path value', 2);
  });
});

describe('extractObserveFlag', () => {
  it('returns args unchanged when no --observe flag', () => {
    expect(extractObserveFlag(['click', 'e1'])).toStrictEqual({
      args: ['click', 'e1'],
      observe: undefined,
    });
  });

  it.each(['none', 'diff', 'full'])(
    'extracts --observe %s from anywhere in argv',
    (level) => {
      expect(
        extractObserveFlag(['click', '--observe', level, 'e1']),
      ).toStrictEqual({ args: ['click', 'e1'], observe: level });
      expect(
        extractObserveFlag(['--observe', level, 'get-state']),
      ).toStrictEqual({ args: ['get-state'], observe: level });
    },
  );

  it.each([
    [['--observe']],
    [['--observe', 'all']],
    [['--observe', '--force']],
  ])('exits on a missing or invalid value: %j', (argv) => {
    expect(() => extractObserveFlag(argv)).toThrowError('process.exit');
    expectFailure('--observe requires one of: none, diff, full', 2);
  });
});

describe('extractPrettyFlag', () => {
  it('returns args unchanged when no --pretty flag', () => {
    expect(extractPrettyFlag(['click', 'e1'])).toStrictEqual({
      args: ['click', 'e1'],
      pretty: false,
    });
  });

  it('extracts --pretty from anywhere in argv', () => {
    expect(extractPrettyFlag(['--pretty', 'describe-screen'])).toStrictEqual({
      args: ['describe-screen'],
      pretty: true,
    });
    expect(extractPrettyFlag(['click', 'e1', '--pretty'])).toStrictEqual({
      args: ['click', 'e1'],
      pretty: true,
    });
  });

  it('removes every --pretty', () => {
    expect(
      extractPrettyFlag(['--pretty', 'click', '--pretty', 'e1']),
    ).toStrictEqual({ args: ['click', 'e1'], pretty: true });
  });
});

describe('resolvePretty', () => {
  it('is compact when stdout is not a terminal and nothing is set', () => {
    expect(resolvePretty(false, undefined, false)).toBe(false);
    expect(resolvePretty(false, undefined, undefined)).toBe(false);
    expect(resolvePretty(false, '', false)).toBe(false);
  });

  it('is pretty on a terminal by default', () => {
    expect(resolvePretty(false, undefined, true)).toBe(true);
  });

  it('--pretty wins over MM_PRETTY and the terminal check', () => {
    expect(resolvePretty(true, '0', false)).toBe(true);
    expect(resolvePretty(true, undefined, false)).toBe(true);
  });

  it.each(['1', 'true', 'TRUE', ' true '])(
    'turns pretty on without a terminal for MM_PRETTY=%j',
    (value) => {
      expect(resolvePretty(false, value, false)).toBe(true);
    },
  );

  it.each(['0', 'false', 'False'])(
    'turns pretty off on a terminal for MM_PRETTY=%j',
    (value) => {
      expect(resolvePretty(false, value, true)).toBe(false);
    },
  );

  it('ignores other MM_PRETTY values', () => {
    expect(resolvePretty(false, 'yes', false)).toBe(false);
    expect(resolvePretty(false, 'yes', true)).toBe(true);
  });
});

describe('formatJsonOutput', () => {
  const value = { a: 1, nested: { b: [1, 2] } };

  it('prints one line by default', () => {
    expect(formatJsonOutput(value)).toBe('{"a":1,"nested":{"b":[1,2]}}');
  });

  it('indents with 2 spaces when pretty output is on', () => {
    setPrettyOutput(true);
    expect(formatJsonOutput(value)).toBe(JSON.stringify(value, null, 2));
  });
});

describe('applyObserveLevel', () => {
  afterEach(() => {
    setObserveLevel(undefined);
  });

  it('returns the body unchanged when no level is set', () => {
    const body = { a11yRef: 'e1' };
    expect(applyObserveLevel('POST', '/tool/click', body)).toBe(body);
  });

  it.each(['/tool/click', '/tool/run_steps', '/launch', '/cleanup'])(
    'adds observe to POST %s bodies',
    (requestPath) => {
      setObserveLevel('none');
      expect(applyObserveLevel('POST', requestPath, { x: 1 })).toStrictEqual({
        observe: 'none',
        x: 1,
      });
    },
  );

  it('keeps an observe already in the body', () => {
    setObserveLevel('none');
    expect(
      applyObserveLevel('POST', '/tool/run_steps', { observe: 'full' }),
    ).toStrictEqual({ observe: 'full' });
  });

  it('leaves GET, other paths and non-object bodies alone', () => {
    setObserveLevel('full');
    expect(applyObserveLevel('GET', '/status', null)).toBeNull();
    expect(applyObserveLevel('POST', '/status', { x: 1 })).toStrictEqual({
      x: 1,
    });
    expect(applyObserveLevel('POST', '/tool/click', null)).toBeNull();
    const list = [1];
    expect(applyObserveLevel('POST', '/tool/click', list)).toBe(list);
  });
});

describe('resolveTargetFromArgs', () => {
  it('returns selector for --selector flag', () => {
    expect(resolveTargetFromArgs(['--selector', '.my-button'])).toStrictEqual({
      selector: '.my-button',
    });
  });

  it('returns testId for --testid flag', () => {
    expect(resolveTargetFromArgs(['--testid', 'my-btn'])).toStrictEqual({
      testId: 'my-btn',
    });
  });

  it('returns a11yRef for e-number patterns', () => {
    expect(resolveTargetFromArgs(['e3'])).toStrictEqual({ a11yRef: 'e3' });
    expect(resolveTargetFromArgs(['e123'])).toStrictEqual({ a11yRef: 'e123' });
  });

  it('returns testId for non-e-number strings', () => {
    expect(resolveTargetFromArgs(['submit-button'])).toStrictEqual({
      testId: 'submit-button',
    });
    expect(resolveTargetFromArgs(['eabc'])).toStrictEqual({
      testId: 'eabc',
    });
  });

  it('exits when --selector has no value', () => {
    expect(() => resolveTargetFromArgs(['--selector'])).toThrowError(
      'process.exit',
    );
    expectFailure('--selector requires a value', 2);
  });

  it('exits when --selector value starts with --', () => {
    expect(() => resolveTargetFromArgs(['--selector', '--other'])).toThrowError(
      'process.exit',
    );
  });

  it('exits when --testid has no value', () => {
    expect(() => resolveTargetFromArgs(['--testid'])).toThrowError(
      'process.exit',
    );
    expectFailure('--testid requires a value', 2);
  });

  it('exits when no target provided', () => {
    expect(() => resolveTargetFromArgs([])).toThrowError('process.exit');
    expectFailure('element target is required', 2);
  });

  it('skips flag-value pairs and finds positional target', () => {
    expect(resolveTargetFromArgs(['--timeout', '5000', 'e1'])).toStrictEqual({
      a11yRef: 'e1',
    });
  });

  it('skips --within flag-value pair and finds positional target', () => {
    expect(resolveTargetFromArgs(['--within', 'e1', 'e3'])).toStrictEqual({
      a11yRef: 'e3',
    });
  });
});

describe('resolveWithinFromArgs', () => {
  it('returns undefined when --within is not present', () => {
    expect(resolveWithinFromArgs(['e1', '--timeout', '5000'])).toBeUndefined();
    expect(resolveWithinFromArgs([])).toBeUndefined();
  });

  it('returns testId when value starts with "testid:"', () => {
    expect(resolveWithinFromArgs(['--within', 'testid:parent'])).toStrictEqual({
      testId: 'parent',
    });
  });

  it('returns selector when value starts with "selector:"', () => {
    expect(
      resolveWithinFromArgs(['--within', 'selector:.container']),
    ).toStrictEqual({
      selector: '.container',
    });
  });

  it('returns a11yRef when value matches /^e\\d+$/', () => {
    expect(resolveWithinFromArgs(['--within', 'e1'])).toStrictEqual({
      a11yRef: 'e1',
    });
    expect(resolveWithinFromArgs(['--within', 'e123'])).toStrictEqual({
      a11yRef: 'e123',
    });
  });

  it('returns testId for bare non-ref value', () => {
    expect(resolveWithinFromArgs(['--within', 'parent-id'])).toStrictEqual({
      testId: 'parent-id',
    });
    expect(resolveWithinFromArgs(['--within', 'eabc'])).toStrictEqual({
      testId: 'eabc',
    });
  });

  it('exits when --within has no value', () => {
    expect(() => resolveWithinFromArgs(['--within'])).toThrowError(
      'process.exit',
    );
    expectFailure('--within requires a value', 2);
  });

  it('exits when --within value starts with --', () => {
    expect(() => resolveWithinFromArgs(['--within', '--other'])).toThrowError(
      'process.exit',
    );
  });

  it('returns a11yRef for a ref inside an iframe', () => {
    expect(resolveWithinFromArgs(['--within', 'f1e3'])).toStrictEqual({
      a11yRef: 'f1e3',
    });
  });
});

describe('resolveFrameFromArgs', () => {
  it('reads --frame like --within', () => {
    expect(resolveFrameFromArgs(['e1'])).toBeUndefined();
    expect(
      resolveFrameFromArgs(['--frame', 'advanced-chart-iframe']),
    ).toStrictEqual({ testId: 'advanced-chart-iframe' });
    expect(
      resolveFrameFromArgs(['--frame', 'selector:iframe.chart']),
    ).toStrictEqual({ selector: 'iframe.chart' });
    expect(resolveFrameFromArgs(['--frame', 'e12'])).toStrictEqual({
      a11yRef: 'e12',
    });
  });

  it('exits when --frame has no value', () => {
    expect(() => resolveFrameFromArgs(['--frame'])).toThrowError(
      'process.exit',
    );
    expectFailure('--frame requires a value', 2);
  });
});

describe('getPositionalTarget', () => {
  it('returns first non-flag argument', () => {
    expect(getPositionalTarget(['e1', '--timeout', '5000'])).toBe('e1');
  });

  it('skips flag-value pairs', () => {
    expect(getPositionalTarget(['--timeout', '5000', 'e1'])).toBe('e1');
  });

  it('returns undefined for empty args', () => {
    expect(getPositionalTarget([])).toBeUndefined();
  });

  it('returns undefined when only flags present', () => {
    expect(getPositionalTarget(['--timeout', '5000'])).toBeUndefined();
  });

  it('treats unknown --tokens as positional arguments', () => {
    expect(getPositionalTarget(['--seed'])).toBe('--seed');
  });
});

describe('getPositionalArgs', () => {
  it('returns all non-flag arguments in order', () => {
    expect(getPositionalArgs(['e1', 'hello'])).toStrictEqual(['e1', 'hello']);
  });

  it('skips known flag-value pairs', () => {
    expect(
      getPositionalArgs(['e1', '--timeout', '5000', 'hello']),
    ).toStrictEqual(['e1', 'hello']);
  });

  it('treats unknown --tokens as positional arguments', () => {
    expect(getPositionalArgs(['e1', '--seed'])).toStrictEqual(['e1', '--seed']);
  });

  it('returns empty array when only known flags present', () => {
    expect(getPositionalArgs(['--timeout', '5000'])).toStrictEqual([]);
  });
});

describe('getNetworkErrorCode', () => {
  it('reads the code from error.cause (Node fetch)', () => {
    expect(
      getNetworkErrorCode(
        new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }),
      ),
    ).toBe('ECONNREFUSED');
  });

  it('reads the code from error.code', () => {
    expect(
      getNetworkErrorCode(Object.assign(new Error('x'), { code: 'EPIPE' })),
    ).toBe('EPIPE');
  });

  it('falls back to the code in the message', () => {
    expect(getNetworkErrorCode(new Error('connect ECONNRESET 1.2.3.4'))).toBe(
      'ECONNRESET',
    );
  });

  it('returns undefined when there is no code', () => {
    expect(getNetworkErrorCode(new TypeError('fetch failed'))).toBeUndefined();
    expect(getNetworkErrorCode(undefined)).toBeUndefined();
  });
});

describe('isTransientError', () => {
  const fetchError = (cause: unknown): TypeError =>
    new TypeError('fetch failed', { cause });

  it('returns true for a refused connection (Node fetch cause.code)', () => {
    expect(isTransientError(fetchError({ code: 'ECONNREFUSED' }))).toBe(true);
  });

  it('returns true when every address of an AggregateError refused', () => {
    expect(
      isTransientError(
        fetchError({
          errors: [{ code: 'ECONNREFUSED' }, { code: 'ECONNREFUSED' }],
        }),
      ),
    ).toBe(true);
  });

  it('returns false when one address of an AggregateError did not refuse', () => {
    expect(
      isTransientError(
        fetchError({
          errors: [{ code: 'ECONNREFUSED' }, { code: 'ECONNRESET' }],
        }),
      ),
    ).toBe(false);
  });

  it.each([['ECONNRESET'], ['EPIPE'], ['UND_ERR_SOCKET']])(
    'returns false for %s (the daemon may have got the request)',
    (code) => {
      expect(isTransientError(fetchError({ code }))).toBe(false);
      expect(isTransientError(new Error(code))).toBe(false);
    },
  );

  it('returns false for a bare fetch failed and other errors', () => {
    expect(isTransientError(new TypeError('fetch failed'))).toBe(false);
    expect(isTransientError(new Error('timeout'))).toBe(false);
    expect(isTransientError(new Error('404 not found'))).toBe(false);
  });
});

describe('isConnectionError', () => {
  it('returns true for network failures', () => {
    expect(
      isConnectionError(
        new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
      ),
    ).toBe(true);
    expect(isConnectionError(new TypeError('fetch failed'))).toBe(true);
    expect(isConnectionError(new TypeError('terminated'))).toBe(true);
  });

  it('returns false for other errors', () => {
    expect(isConnectionError(new SyntaxError('Unexpected token'))).toBe(false);
  });
});

describe('parseIntFlag', () => {
  it('returns parsed integer value', () => {
    expect(parseIntFlag(['--timeout', '5000'], '--timeout')).toBe(5000);
  });

  it('returns undefined when flag is absent', () => {
    expect(parseIntFlag(['--other', '5000'], '--timeout')).toBeUndefined();
  });

  it('keeps 0 and negative integers valid', () => {
    expect(parseIntFlag(['--timeout', '0'], '--timeout')).toBe(0);
    expect(parseIntFlag(['--x', '-10'], '--x')).toBe(-10);
  });

  it.each(['abc', '12abc', '1.5', '', '1e3'])(
    'exits for non-integer value %j',
    (value) => {
      expect(() =>
        parseIntFlag(['--timeout', value], '--timeout'),
      ).toThrowError('process.exit');
      expectFailure(`--timeout expects an integer, got "${value}"`, 2);
    },
  );

  it('exits when no value follows flag', () => {
    expect(() => parseIntFlag(['--timeout'], '--timeout')).toThrowError(
      'process.exit',
    );
    expectFailure('--timeout expects an integer, got ""', 2);
  });

  it('exits when the next token is another flag', () => {
    expect(() =>
      parseIntFlag(['--timeout', '--limit', '5'], '--timeout'),
    ).toThrowError('process.exit');
    expectFailure('--timeout expects an integer, got "--limit"', 2);
  });
});

describe('parseStringFlag', () => {
  it('returns string value', () => {
    expect(parseStringFlag(['--role', 'extension'], '--role')).toBe(
      'extension',
    );
  });

  it('returns undefined when flag is absent', () => {
    expect(parseStringFlag(['--other', 'val'], '--role')).toBeUndefined();
  });

  it('returns undefined when value starts with --', () => {
    expect(parseStringFlag(['--role', '--other'], '--role')).toBeUndefined();
  });

  it('returns undefined when no value follows', () => {
    expect(parseStringFlag(['--role'], '--role')).toBeUndefined();
  });
});

describe('parseJsonArgument', () => {
  it('parses valid JSON', () => {
    expect(parseJsonArgument('{"a":1}', 'test')).toStrictEqual({ a: 1 });
  });

  it('exits for invalid JSON', () => {
    expect(() => parseJsonArgument('{bad}', 'test')).toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('invalid JSON for test'), 2);
  });
});

describe('normalizeMockNetworkAddPayload', () => {
  it('returns routes for config objects', () => {
    expect(normalizeMockNetworkAddPayload({ routes: [1] })).toStrictEqual({
      routes: [1],
    });
  });

  it('returns routes for arrays', () => {
    expect(normalizeMockNetworkAddPayload([1])).toStrictEqual({ routes: [1] });
  });

  it('returns rule for single rule objects', () => {
    const rule = { id: 'rule' };
    expect(normalizeMockNetworkAddPayload(rule)).toStrictEqual({ rule });
  });
});

const RECOVERY_PHRASE = Array.from({ length: 12 }, () => 'abandon').join(' ');

const VAULT_PASSWORD = 'cGFzc3dvcmQtZ2VuZXJhdGVkLXZhbHVl';

describe('readSelfOnboardingInput', () => {
  it('returns a normalized 12 word phrase from stdin', async () => {
    expect(
      await readSelfOnboardingInput(Readable.from([`${RECOVERY_PHRASE}\n`])),
    ).toStrictEqual({ srp: RECOVERY_PHRASE });
  });

  it('normalizes extra spaces within the phrase line', async () => {
    expect(
      await readSelfOnboardingInput(
        Readable.from([`  ${RECOVERY_PHRASE.replace(/ /gu, '   ')}  \n`]),
      ),
    ).toStrictEqual({ srp: RECOVERY_PHRASE });
  });

  it('reads the phrase from Buffer chunks', async () => {
    expect(
      await readSelfOnboardingInput(
        Readable.from([Buffer.from(`${RECOVERY_PHRASE}\n`)]),
      ),
    ).toStrictEqual({ srp: RECOVERY_PHRASE });
  });

  it('reads the vault password from the second line verbatim', async () => {
    expect(
      await readSelfOnboardingInput(
        Readable.from([`${RECOVERY_PHRASE}\n`, ` ${VAULT_PASSWORD} \n`]),
      ),
    ).toStrictEqual({ srp: RECOVERY_PHRASE, password: ` ${VAULT_PASSWORD} ` });
  });

  it('accepts CRLF line endings', async () => {
    expect(
      await readSelfOnboardingInput(
        Readable.from([`${RECOVERY_PHRASE}\r\n${VAULT_PASSWORD}\r\n`]),
      ),
    ).toStrictEqual({ srp: RECOVERY_PHRASE, password: VAULT_PASSWORD });
  });

  it('treats an empty second line as no password', async () => {
    expect(
      await readSelfOnboardingInput(Readable.from([`${RECOVERY_PHRASE}\n\n`])),
    ).toStrictEqual({ srp: RECOVERY_PHRASE });
  });

  it('refuses a terminal and does not echo the phrase', async () => {
    const source = Readable.from([RECOVERY_PHRASE]);
    Object.defineProperty(source, 'isTTY', { value: true });

    await expect(readSelfOnboardingInput(source)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(
      '--self-onboarding requires the secret recovery phrase on stdin',
      2,
    );
    const written = stderrSpy.mock.calls
      .map((call) => String(call[0]))
      .join('');
    expect(written).not.toContain(RECOVERY_PHRASE);
  });

  it('refuses a phrase that is not 12 or 24 words without echoing it', async () => {
    await expect(
      readSelfOnboardingInput(Readable.from(['one two three\n'])),
    ).rejects.toThrowError('process.exit');
    expectFailure(
      'self-onboarding requires a 12 or 24 word secret recovery phrase',
      2,
    );
  });

  it('refuses a password shorter than 8 characters without echoing it', async () => {
    await expect(
      readSelfOnboardingInput(Readable.from([`${RECOVERY_PHRASE}\nshort\n`])),
    ).rejects.toThrowError('process.exit');
    expectFailure('self-onboarding password must be at least 8 characters', 2);
    const written = stderrSpy.mock.calls
      .map((call) => String(call[0]))
      .join('');
    expect(written).not.toContain('short\n');
    expect(written).not.toContain(RECOVERY_PHRASE);
  });

  it('refuses input beyond the password line without echoing it', async () => {
    await expect(
      readSelfOnboardingInput(
        Readable.from([`${RECOVERY_PHRASE}\n${VAULT_PASSWORD}\nextra\n`]),
      ),
    ).rejects.toThrowError('process.exit');
    expectFailure(
      'self-onboarding stdin takes the phrase and an optional password line only',
      2,
    );
    const written = stderrSpy.mock.calls
      .map((call) => String(call[0]))
      .join('');
    expect(written).not.toContain(VAULT_PASSWORD);
    expect(written).not.toContain(RECOVERY_PHRASE);
  });
});

describe('parseLaunchArgs', () => {
  it('returns empty object for no args', () => {
    expect(parseLaunchArgs([])).toStrictEqual({});
  });

  it('parses --force flag', () => {
    expect(parseLaunchArgs(['--force'])).toStrictEqual({ force: true });
  });

  it('parses --self-onboarding without reading a phrase from argv', () => {
    expect(
      parseLaunchArgs(['--self-onboarding', '--context', 'prod']),
    ).toStrictEqual({
      selfOnboarding: true,
      context: 'prod',
    });
  });

  it('parses --state value', () => {
    expect(parseLaunchArgs(['--state', 'onboarding'])).toStrictEqual({
      stateMode: 'onboarding',
    });
  });

  it('parses --extension-path value', () => {
    expect(parseLaunchArgs(['--extension-path', '/ext'])).toStrictEqual({
      extensionPath: '/ext',
    });
  });

  it('parses multiple flags together', () => {
    expect(
      parseLaunchArgs([
        '--state',
        'default',
        '--force',
        '--extension-path',
        '/ext',
      ]),
    ).toStrictEqual({
      stateMode: 'default',
      force: true,
      extensionPath: '/ext',
    });
  });

  it('exits for --state without value', () => {
    expect(() => parseLaunchArgs(['--state'])).toThrowError('process.exit');
    expectFailure('--state requires a value (default|onboarding|custom)', 2);
  });

  it('exits for --state with flag as value', () => {
    expect(() => parseLaunchArgs(['--state', '--force'])).toThrowError(
      'process.exit',
    );
  });

  it('exits for --extension-path without value', () => {
    expect(() => parseLaunchArgs(['--extension-path'])).toThrowError(
      'process.exit',
    );
    expectFailure('--extension-path requires a value', 2);
  });

  it('parses --context value', () => {
    expect(parseLaunchArgs(['--context', 'prod'])).toStrictEqual({
      context: 'prod',
    });
  });

  it('parses --context with other flags', () => {
    expect(
      parseLaunchArgs(['--context', 'prod', '--state', 'onboarding']),
    ).toStrictEqual({
      context: 'prod',
      stateMode: 'onboarding',
    });
  });

  it('exits for --context without value', () => {
    expect(() => parseLaunchArgs(['--context'])).toThrowError('process.exit');
    expectFailure('--context requires a value (e2e|prod)', 2);
  });

  it('exits for --context with flag as value', () => {
    expect(() => parseLaunchArgs(['--context', '--force'])).toThrowError(
      'process.exit',
    );
  });

  it('parses --platform value', () => {
    expect(parseLaunchArgs(['--platform', 'ios'])).toStrictEqual({
      platform: 'ios',
    });
  });

  it('parses --device-id value', () => {
    expect(
      parseLaunchArgs(['--device-id', '4A3B2C1D-E5F6-7890-ABCD-EF1234567890']),
    ).toStrictEqual({
      deviceId: '4A3B2C1D-E5F6-7890-ABCD-EF1234567890',
    });
  });

  it('parses --platform and --device-id together', () => {
    expect(
      parseLaunchArgs([
        '--platform',
        'android',
        '--device-id',
        'emulator-5554',
      ]),
    ).toStrictEqual({
      platform: 'android',
      deviceId: 'emulator-5554',
    });
  });

  it('exits for --platform without value', () => {
    expect(() => parseLaunchArgs(['--platform'])).toThrowError('process.exit');
    expectFailure('--platform requires a value (browser|ios|android)', 2);
  });

  it('exits for --platform with flag as value', () => {
    expect(() => parseLaunchArgs(['--platform', '--force'])).toThrowError(
      'process.exit',
    );
  });

  it('exits for --device-id without value', () => {
    expect(() => parseLaunchArgs(['--device-id'])).toThrowError('process.exit');
    expectFailure('--device-id requires a value', 2);
  });

  it('parses mobile-specific launch flags', () => {
    expect(
      parseLaunchArgs([
        '--platform',
        'ios',
        '--device-id',
        'UDID-1',
        '--app-bundle',
        '/tmp/MetaMask.app',
        '--metro-port',
        '8082',
        '--reinstall',
        '--reset-app-data',
        '--allow-fox-code-mismatch',
      ]),
    ).toStrictEqual({
      platform: 'ios',
      deviceId: 'UDID-1',
      appBundlePath: '/tmp/MetaMask.app',
      metroPort: 8082,
      reinstall: true,
      resetAppData: true,
      allowFoxCodeMismatch: true,
    });
  });

  it('does not warn about mobile launch flags', () => {
    parseLaunchArgs([
      '--app-bundle',
      '/tmp/MetaMask.app',
      '--metro-port',
      '8081',
      '--reinstall',
      '--reset-app-data',
      '--allow-fox-code-mismatch',
    ]);

    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it('exits for --app-bundle without value', () => {
    expect(() => parseLaunchArgs(['--app-bundle'])).toThrowError(
      'process.exit',
    );
    expectFailure('--app-bundle requires a path', 2);
  });

  it('exits for --app-bundle with flag as value', () => {
    expect(() => parseLaunchArgs(['--app-bundle', '--force'])).toThrowError(
      'process.exit',
    );
  });

  it.each(['70000', '0', 'abc'])(
    'exits for invalid --metro-port %s',
    (port) => {
      expect(() => parseLaunchArgs(['--metro-port', port])).toThrowError(
        'process.exit',
      );
      expectFailure('--metro-port requires a valid port (1-65535)', 2);
    },
  );

  it('exits for --metro-port without value', () => {
    expect(() => parseLaunchArgs(['--metro-port'])).toThrowError(
      'process.exit',
    );
  });

  it('writes warning for unknown flags', () => {
    parseLaunchArgs(['--unknown']);
    expect(stderrSpy).toHaveBeenCalledWith(
      "Warning: unknown launch flag '--unknown'\n",
    );
  });

  it.each(['--goal', '--flow-tags'])(
    'treats removed %s flag as unknown',
    (flag) => {
      const result = parseLaunchArgs([flag, 'x']);
      expect(stderrSpy).toHaveBeenCalledWith(
        `Warning: unknown launch flag '${flag}'\n`,
      );
      expect(result).not.toHaveProperty('goal');
      expect(result).not.toHaveProperty('flowTags');
    },
  );
});

describe('validateLaunchArgs', () => {
  it('accepts every allowed value', () => {
    expect(() =>
      validateLaunchArgs({
        context: 'e2e',
        stateMode: 'onboarding',
        platform: 'android',
      }),
    ).not.toThrowError();
  });

  it('accepts absent values (schema defaults apply)', () => {
    expect(() => validateLaunchArgs({})).not.toThrowError();
  });

  it.each(['nope', 'E2E', ''])('exits for invalid --context %j', (value) => {
    expect(() => validateLaunchArgs({ context: value })).toThrowError(
      'process.exit',
    );
    expectFailure(`--context expects one of: e2e, prod, got "${value}"`, 2);
  });

  it.each(['nope', 'Default', ''])('exits for invalid --state %j', (value) => {
    expect(() => validateLaunchArgs({ stateMode: value })).toThrowError(
      'process.exit',
    );
    expectFailure(
      `--state expects one of: default, onboarding, custom, got "${value}"`,
      2,
    );
  });

  it.each(['nope', 'Chrome', ''])(
    'exits for invalid --platform %j',
    (value) => {
      expect(() => validateLaunchArgs({ platform: value })).toThrowError(
        'process.exit',
      );
      expectFailure(
        `--platform expects one of: browser, ios, android, got "${value}"`,
        2,
      );
    },
  );
});

describe('printHelp', () => {
  it('writes help text to stdout', () => {
    printHelp();
    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    const output = (stdoutSpy.mock.calls[0] as string[])[0];
    expect(output).toContain('mm — MetaMask CLI');
    expect(output).toContain('Usage:');
    expect(output).toContain('mm launch');
    expect(output).toContain('--observe <level>');
    expect(output).toContain('--pretty');
    expect(output).toContain('MM_PRETTY');
    expect(output).toContain('mm events mark');
    expect(output).toContain('mm logs configure --levels');
    expect(output).toContain('mm network configure --rpc-errors');
  });
});

describe('resolveRuntime', () => {
  it('returns node for node runtime', () => {
    const result = resolveRuntime('/root', 'node');
    expect(result).toStrictEqual({
      command: 'node',
      getArgs: expect.any(Function),
    });
    expect(result.getArgs('./daemon.ts')).toStrictEqual(['./daemon.ts']);
  });

  it('runs tsx through Node using the project-local CLI module', () => {
    const result = resolveRuntime('/root', 'tsx');
    expect(result).toStrictEqual({
      command: process.execPath,
      getArgs: expect.any(Function),
    });
    expect(mockCreateRequire).toHaveBeenCalledWith(
      path.join('/root', 'package.json'),
    );
    expect(mockResolveRuntime).toHaveBeenCalledWith('tsx/cli');
    expect(result.getArgs('./daemon.ts')).toStrictEqual([
      '/mock/worktree/node_modules/tsx/cli.mjs',
      './daemon.ts',
    ]);
  });

  it('runs tsx without a shell for Windows project paths containing spaces', () => {
    mockResolveRuntime.mockReturnValue(
      'C:\\Users\\Jane Doe\\project\\node_modules\\tsx\\dist\\cli.mjs',
    );

    const runtime = resolveRuntime('C:\\Users\\Jane Doe\\project', 'tsx');

    expect(runtime).toStrictEqual({
      command: process.execPath,
      getArgs: expect.any(Function),
    });
    expect(runtime.getArgs('test/e2e/daemon.ts')).toStrictEqual([
      'C:\\Users\\Jane Doe\\project\\node_modules\\tsx\\dist\\cli.mjs',
      'test/e2e/daemon.ts',
    ]);
  });

  it('exits when tsx is not installed in the project', () => {
    mockResolveRuntime.mockImplementation(() => {
      throw new Error('Cannot find module');
    });

    expect(() => resolveRuntime('/root', 'tsx')).toThrowError('process.exit');
    expectFailure(
      expect.stringContaining("Runtime 'tsx' is not installed in /root"),
      6,
    );
  });

  it('throws for an invalid runtime value', () => {
    expect(() => resolveRuntime('/root', 'invalid' as never)).toThrowError(
      'Unsupported runtime',
    );
  });
});

describe('sleep', () => {
  it('resolves after delay', async () => {
    vi.useFakeTimers();
    const promise = sleep(100);
    vi.advanceTimersByTime(100);
    expect(await promise).toBeUndefined();
    vi.useRealTimers();
  });
});

describe('shutdownDaemon', () => {
  it('sends SIGTERM and removes state', async () => {
    const { removeDaemonState } = await import('../server/daemon-state.js');
    const killSpy = vi
      .spyOn(process, 'kill')
      .mockImplementation(vi.fn() as unknown as typeof process.kill);

    await shutdownDaemon('/root', {
      port: 3000,
      pid: 12345,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    });

    expect(killSpy).toHaveBeenCalledWith(12345, 'SIGTERM');
    expect(removeDaemonState).toHaveBeenCalledWith('/root');
    killSpy.mockRestore();
  });

  it('ignores kill errors for dead processes', async () => {
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((() => {
      throw new Error('ESRCH');
    }) as unknown as typeof process.kill);

    await shutdownDaemon('/root', {
      port: 3000,
      pid: 12345,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    });

    expect(killSpy).toHaveBeenCalled();
    killSpy.mockRestore();
  });

  it('skips kill when pid is falsy', async () => {
    const killSpy = vi
      .spyOn(process, 'kill')
      .mockImplementation(vi.fn() as unknown as typeof process.kill);

    await shutdownDaemon('/root', {
      port: 3000,
      pid: 0,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    });

    expect(killSpy).not.toHaveBeenCalled();
    killSpy.mockRestore();
  });
});

describe('readDaemonConfig', () => {
  it('reads and parses config from cosmiconfig', async () => {
    mockSearch.mockResolvedValueOnce({
      config: { daemon: './my-daemon.ts', runtime: 'tsx' },
      filepath: '/project/mm-client-cli.config.ts',
      isEmpty: false,
    });

    const result = await readDaemonConfig('/project');

    expect(result).toStrictEqual({
      daemonPath: './my-daemon.ts',
      runtime: 'tsx',
    });
    expect(cosmiconfig).toHaveBeenCalledWith('mm-client-cli', {
      searchPlaces: [
        'mm-client-cli.config.ts',
        'mm-client-cli.config.js',
        'mm-client-cli.config.cjs',
        'mm-client-cli.config.mjs',
        '.mm-client-clirc',
        '.mm-client-clirc.json',
        '.mm-client-clirc.yaml',
        '.mm-client-clirc.yml',
        '.mm-client-clirc.js',
        '.mm-client-clirc.ts',
        '.mm-client-clirc.cjs',
      ],
      stopDir: '/project',
    });
    expect(mockSearch).toHaveBeenCalledWith('/project');
  });

  it('defaults runtime to tsx when not specified', async () => {
    mockSearch.mockResolvedValueOnce({
      config: { daemon: './d.ts' },
      filepath: '/project/mm-client-cli.config.ts',
      isEmpty: false,
    });

    const result = await readDaemonConfig('/project');

    expect(result.runtime).toBe('tsx');
  });

  it('exits when the configured runtime is unsupported', async () => {
    mockSearch.mockResolvedValue({
      config: { daemon: './daemon.ts', runtime: 'swc-node' },
      filepath: '/mock/worktree/mm-client-cli.config.ts',
      isEmpty: false,
    });

    await expect(readDaemonConfig('/mock/worktree')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(
      "Unsupported runtime 'swc-node'. Supported runtimes are 'node' and 'tsx'.",
      2,
    );
  });

  it('exits when no config file is found', async () => {
    mockSearch.mockResolvedValueOnce(null);

    await expect(readDaemonConfig('/project')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('No mm-client-cli config found'), 2);
  });

  it('exits when config file is empty', async () => {
    mockSearch.mockResolvedValueOnce({
      config: undefined,
      filepath: '/project/mm-client-cli.config.ts',
      isEmpty: true,
    });

    await expect(readDaemonConfig('/project')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('No mm-client-cli config found'), 2);
  });

  it('exits when daemon is not configured', async () => {
    mockSearch.mockResolvedValueOnce({
      config: { runtime: 'tsx' },
      filepath: '/project/mm-client-cli.config.ts',
      isEmpty: false,
    });

    await expect(readDaemonConfig('/project')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(
      expect.stringContaining('No daemon entry point configured'),
      2,
    );
  });
});

describe('resolveWorktreeRoot', () => {
  it('resolves path from --project flag', async () => {
    vi.mocked(fs.realpath).mockResolvedValueOnce('/resolved/path');
    vi.mocked(fs.stat).mockResolvedValueOnce({
      isDirectory: () => true,
    } as any);

    const result = await resolveWorktreeRoot('/some/path');
    expect(result).toBe('/resolved/path');
  });

  it('resolves path from MM_PROJECT env when no flag', async () => {
    const origEnv = process.env.MM_PROJECT;
    process.env.MM_PROJECT = '/env/path';

    vi.mocked(fs.realpath).mockResolvedValueOnce('/env/path');
    vi.mocked(fs.stat).mockResolvedValueOnce({
      isDirectory: () => true,
    } as any);

    const result = await resolveWorktreeRoot(undefined);
    expect(result).toBe('/env/path');

    process.env.MM_PROJECT = origEnv;
  });

  it('exits when path does not exist', async () => {
    vi.mocked(fs.realpath).mockRejectedValueOnce(new Error('ENOENT'));

    await expect(resolveWorktreeRoot('/bad/path')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('project path does not exist'), 2);
  });

  it('exits when path is not a directory', async () => {
    vi.mocked(fs.realpath).mockResolvedValueOnce('/some/file.txt');
    vi.mocked(fs.stat).mockResolvedValueOnce({
      isDirectory: () => false,
    } as any);

    await expect(resolveWorktreeRoot('/some/file.txt')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(
      expect.stringContaining('project path is not a directory'),
      2,
    );
  });

  it('exits when stat fails', async () => {
    vi.mocked(fs.realpath).mockResolvedValueOnce('/some/path');
    vi.mocked(fs.stat).mockRejectedValueOnce(new Error('EACCES'));

    await expect(resolveWorktreeRoot('/some/path')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('cannot access project path'), 2);
  });

  it('finds the nearest .git entry above the cwd without running git', async () => {
    const origEnv = process.env.MM_PROJECT;
    delete process.env.MM_PROJECT;
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue('/repo/a/b');
    vi.mocked(fs.stat).mockImplementation(async (p) => {
      if (p === path.join('/repo', '.git')) {
        return { isDirectory: () => false } as any;
      }
      throw new Error('ENOENT');
    });
    const { execSync } = await import('node:child_process');
    vi.mocked(execSync).mockClear();

    const result = await resolveWorktreeRoot(undefined);

    expect(result).toBe('/repo');
    expect(execSync).not.toHaveBeenCalled();
    cwdSpy.mockRestore();
    process.env.MM_PROJECT = origEnv;
  });

  it('falls back to git rev-parse when no .git entry is found', async () => {
    const origEnv = process.env.MM_PROJECT;
    delete process.env.MM_PROJECT;
    vi.mocked(fs.stat).mockRejectedValue(new Error('ENOENT'));

    const { execSync } = await import('node:child_process');
    vi.mocked(execSync).mockReturnValueOnce(Buffer.from('/git/root\n'));

    const result = await resolveWorktreeRoot(undefined);
    expect(result).toBe('/git/root');

    process.env.MM_PROJECT = origEnv;
  });

  it('falls back to git rev-parse when the cwd cannot be resolved', async () => {
    const origEnv = process.env.MM_PROJECT;
    delete process.env.MM_PROJECT;
    vi.mocked(fs.realpath).mockRejectedValueOnce(new Error('ENOENT'));

    const { execSync } = await import('node:child_process');
    vi.mocked(execSync).mockReturnValueOnce(Buffer.from('/git/root\n'));

    const result = await resolveWorktreeRoot(undefined);
    expect(result).toBe('/git/root');

    process.env.MM_PROJECT = origEnv;
  });

  it.each(['GIT_DIR', 'GIT_WORK_TREE'])(
    'lets git resolve the root when %s is set',
    async (name) => {
      const origEnv = process.env.MM_PROJECT;
      delete process.env.MM_PROJECT;
      process.env[name] = '/custom';

      const { execSync } = await import('node:child_process');
      vi.mocked(execSync).mockReturnValueOnce(Buffer.from('/git/root\n'));

      const result = await resolveWorktreeRoot(undefined);
      expect(result).toBe('/git/root');
      expect(fs.stat).not.toHaveBeenCalledWith(
        expect.stringMatching(/\.git$/u),
      );

      delete process.env[name];
      process.env.MM_PROJECT = origEnv;
    },
  );

  it('exits when not in a git repository', async () => {
    const origEnv = process.env.MM_PROJECT;
    delete process.env.MM_PROJECT;
    vi.mocked(fs.stat).mockRejectedValue(new Error('ENOENT'));

    const { execSync } = await import('node:child_process');
    vi.mocked(execSync).mockImplementation(() => {
      throw new Error('not a git repo');
    });

    await expect(resolveWorktreeRoot(undefined)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('not in a git repository'), 2);

    process.env.MM_PROJECT = origEnv;
  });
});

describe('sendRequest', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends GET request and prints JSON result', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: { status: 'running' } }),
    } as Response);

    await sendRequest(3000, 'GET', '/status', null);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/status',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(stdoutSpy).toHaveBeenCalled();
  });

  it('adds the global --observe level to POST tool bodies', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: { clicked: true } }),
    } as Response);
    setObserveLevel('none');

    try {
      await sendRequest(3000, 'POST', '/tool/click', { a11yRef: 'e1' });
      await sendRequest(3000, 'GET', '/status', null);
    } finally {
      setObserveLevel(undefined);
    }

    expect(globalThis.fetch).toHaveBeenNthCalledWith(
      1,
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: '{"observe":"none","a11yRef":"e1"}',
      }),
    );
    expect(globalThis.fetch).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:3000/status',
      expect.not.objectContaining({ body: expect.anything() }),
    );
  });

  it('sends POST request with JSON body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: 'launched' }),
    } as Response);

    await sendRequest(3000, 'POST', '/launch', { state: 'default' });

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/launch',
      expect.objectContaining({
        method: 'POST',
        body: '{"state":"default"}',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });

  it('prints string results directly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: 'simple string' }),
    } as Response);

    await sendRequest(3000, 'GET', '/status', null);

    expect(stdoutSpy).toHaveBeenCalledWith('simple string\n');
  });

  it('prints object results as one line of JSON by default', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: { clicked: true },
        observations: { nodes: [{ ref: 'e1' }] },
      }),
    } as Response);

    await sendRequest(3000, 'POST', '/tool/click', { a11yRef: 'e1' });

    expect(stdoutSpy).toHaveBeenCalledWith(
      '{"clicked":true,"observations":{"nodes":[{"ref":"e1"}]}}\n',
    );
  });

  it('prints indented JSON when pretty output is on', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: { clicked: true } }),
    } as Response);
    setPrettyOutput(true);

    await sendRequest(3000, 'POST', '/tool/click', { a11yRef: 'e1' });

    expect(stdoutSpy).toHaveBeenCalledWith('{\n  "clicked": true\n}\n');
  });

  it('exits on error response', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      json: async () => ({
        ok: false,
        error: { message: 'No session' },
      }),
    } as Response);

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}),
    ).rejects.toThrowError('process.exit');
    expectFailure('No session', 1);
  });

  it('exits on ok:false in response body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: false,
        error: { message: 'Tool failed' },
      }),
    } as Response);

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}),
    ).rejects.toThrowError('process.exit');
    expectFailure('Tool failed', 1);
  });

  it('retries a refused connection', async () => {
    let attempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      attempts += 1;
      if (attempts <= 2) {
        throw new TypeError('fetch failed', {
          cause: { code: 'ECONNREFUSED' },
        });
      }
      return {
        ok: true,
        json: async () => ({ ok: true, result: 'ok' }),
      } as Response;
    });

    await sendRequest(3000, 'GET', '/health', null);

    expect(attempts).toBe(3);
  });

  it('reports a refused connection as MM_DAEMON_NOT_RUNNING, exit 3', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }),
    );

    await expect(
      sendRequest(3000, 'GET', '/health', null),
    ).rejects.toThrowError('process.exit');

    const line = expectFailure(
      'daemon refused the connection on port 3000 (ECONNREFUSED) after 4 attempts',
      3,
    );
    expect(line.error.code).toBe('MM_DAEMON_NOT_RUNNING');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('reports a reset connection as MM_DAEMON_CONNECTION_LOST, exit 3', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
    );

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}),
    ).rejects.toThrowError('process.exit');

    const line = expectFailure(
      'connection to the daemon failed (ECONNRESET): fetch failed; the action may have run, check state',
      3,
    );
    expect(line.error.code).toBe('MM_DAEMON_CONNECTION_LOST');
    expect(line.error.hint).toContain('may have run');
    expect(line.error.retryable).toBe(false);
    // Never resent: the daemon may already have tapped.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not resend a bare fetch failed without a code', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('fetch failed'),
    );

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}),
    ).rejects.toThrowError('process.exit');

    expect(
      expectFailure(
        'connection to the daemon failed: fetch failed; the action may have run, check state',
        3,
      ).error.code,
    ).toBe('MM_DAEMON_CONNECTION_LOST');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('waits longer before each resend of a refused request', async () => {
    const sleeps: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms?: number,
    ) => {
      if (ms !== undefined && ms < 1000) {
        sleeps.push(ms);
        fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn, ms);
    }) as typeof setTimeout);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }),
    );

    await expect(
      sendRequest(3000, 'GET', '/health', null),
    ).rejects.toThrowError('process.exit');

    expect(sleeps).toStrictEqual([200, 400, 600]);
  });

  it('retries a refused connection against a closed port, then fails clearly', async () => {
    const { createServer } = await import('node:net');
    const server = createServer();
    const port = await new Promise<number>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve((server.address() as { port: number }).port);
      });
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await expect(
      sendRequest(port, 'GET', '/health', null),
    ).rejects.toThrowError('process.exit');

    expect(fetchSpy).toHaveBeenCalledTimes(4);
    const line = expectFailure(
      `daemon refused the connection on port ${port} (ECONNREFUSED) after 4 attempts`,
      3,
    );
    expect(line.error.code).toBe('MM_DAEMON_NOT_RUNNING');
  });

  it('exits immediately for non-transient errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new Error('some other error'),
    );

    await expect(
      sendRequest(3000, 'GET', '/health', null),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('some other error'), 1);
  });

  it('prints the daemon error code, hint and meta as one JSON line on stdout', async () => {
    const meta = { totalMs: 12, queueMs: 0, toolMs: 11, observationMs: 0 };
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({
        ok: false,
        error: {
          code: 'MM_TARGET_NOT_FOUND',
          message: 'Element not found',
        },
        meta,
      }),
    } as Response);

    await expect(
      sendRequest(3000, 'POST', '/tool/click', { testId: 'btn' }),
    ).rejects.toThrowError('process.exit');

    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(stdoutSpy.mock.calls[0][0]))).toStrictEqual({
      ok: false,
      error: {
        code: 'MM_TARGET_NOT_FOUND',
        message: 'Element not found',
        hint: 'Run `mm describe-screen` to get fresh refs.',
        retryable: false,
      },
      meta,
    });
    expect(exitSpy).toHaveBeenCalledWith(4);
    expect(stderrSpy).not.toHaveBeenCalled();
  });

  it('keeps a hint sent by the daemon', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: false,
        error: { code: 'MM_CLICK_FAILED', message: 'x', hint: 'daemon hint' },
      }),
    } as Response);

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}),
    ).rejects.toThrowError('process.exit');

    expect(expectFailure('x', 4).error.hint).toBe('daemon hint');
  });

  it.each([
    ['VALIDATION_ERROR', 2],
    ['TOOL_NOT_FOUND', 2],
    ['SERVER_NOT_STARTED', 3],
    ['MM_NO_ACTIVE_SESSION', 3],
    ['MM_TARGET_OBSCURED', 4],
    ['MM_CLICK_TIMEOUT', 5],
    ['MM_QUEUE_TIMEOUT', 5],
    ['MM_DEVICE_ACTION_FAILED', 6],
    ['TOOL_EXECUTION_FAILED', 1],
    ['MM_CONSUMER_SPECIFIC_CODE', 1],
  ])('maps daemon code %s to exit %i', async (code, exitCode) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ ok: false, error: { code, message: 'm' } }),
    } as Response);

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}),
    ).rejects.toThrowError('process.exit');

    expect(expectFailure('m', exitCode).error.code).toBe(code);
  });

  it('uses MM_INTERNAL_ERROR when the daemon sends no code', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      json: async () => ({ ok: false, error: { message: 'm' } }),
    } as Response);

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}),
    ).rejects.toThrowError('process.exit');

    expect(expectFailure('m', 1).error.code).toBe('MM_INTERNAL_ERROR');
  });

  it('marks a request timeout as state unknown, not retryable, exit 5', async () => {
    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError);

    await expect(
      sendRequest(3000, 'POST', '/tool/click', {}, { requestTimeoutMs: 500 }),
    ).rejects.toThrowError('process.exit');

    const line = expectFailure(
      'request timed out after 500ms; state unknown',
      5,
    );
    expect(line.error.code).toBe('MM_REQUEST_TIMEOUT');
    expect(line.error.retryable).toBe(false);
    expect(line.error.hint).toContain('describe-screen');
  });

  it('also writes the message to stderr when stderr is a terminal', async () => {
    const isTTY = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', {
      value: true,
      configurable: true,
    });
    try {
      expect(() => fail('MM_INVALID_INPUT', 'bad flag')).toThrowError(
        'process.exit',
      );
      expect(stderrSpy).toHaveBeenCalledWith('Error: bad flag\n');
      expectFailure('bad flag', 2);
    } finally {
      if (isTTY) {
        Object.defineProperty(process.stderr, 'isTTY', isTTY);
      } else {
        delete (process.stderr as { isTTY?: boolean }).isTTY;
      }
    }
  });

  it('indents the failure line with pretty output', () => {
    setPrettyOutput(true);

    expect(() => failUsage('bad')).toThrowError('process.exit');

    expect(String(stdoutSpy.mock.calls[0][0])).toContain('\n  "error"');
  });

  it('falls back to data when no result key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, status: 'running' }),
    } as Response);

    await sendRequest(3000, 'GET', '/status', null);

    expect(stdoutSpy).toHaveBeenCalled();
    const output = (stdoutSpy.mock.calls[0] as string[])[0];
    expect(output).toContain('running');
  });

  it('falls back to "Request failed" when error has no message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      json: async () => ({ ok: false }),
    } as Response);

    await expect(sendRequest(3000, 'POST', '/tool/x', {})).rejects.toThrowError(
      'process.exit',
    );
    expectFailure('Request failed', 1);
  });

  it('merges observations into object result', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: { action: 'clicked' },
        observations: { state: 'home' },
      }),
    } as Response);

    await sendRequest(3000, 'POST', '/tool/click', { a11yRef: 'e1' });

    const output = (stdoutSpy.mock.calls[0] as string[])[0];
    const parsed = JSON.parse(output);
    expect(parsed).toStrictEqual({
      action: 'clicked',
      observations: { state: 'home' },
    });
  });

  it('wraps non-object result when observations are present', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        result: 'simple string',
        observations: { state: 'home' },
      }),
    } as Response);

    await sendRequest(3000, 'POST', '/tool/click', { a11yRef: 'e1' });

    const output = (stdoutSpy.mock.calls[0] as string[])[0];
    const parsed = JSON.parse(output);
    expect(parsed).toStrictEqual({
      result: 'simple string',
      observations: { state: 'home' },
    });
  });

  describe('meta', () => {
    const meta = {
      timing: { queueMs: 0, toolMs: 12, observationMs: 30, totalMs: 45 },
    };

    const printed = (): Record<string, unknown> =>
      JSON.parse((stdoutSpy.mock.calls[0] as string[])[0]) as Record<
        string,
        unknown
      >;

    it('prints meta after the result fields', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, result: { count: 2 }, meta }),
      } as Response);

      await sendRequest(3000, 'POST', '/tool/get_state', {});

      const output = printed();
      expect(output).toStrictEqual({ count: 2, meta });
      expect(Object.keys(output)).toStrictEqual(['count', 'meta']);
    });

    it('prints meta after observations', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          result: { clicked: true },
          observations: { state: 'home' },
          meta,
        }),
      } as Response);

      await sendRequest(3000, 'POST', '/tool/click', { a11yRef: 'e1' });

      expect(Object.keys(printed())).toStrictEqual([
        'clicked',
        'observations',
        'meta',
      ]);
    });

    it('does not print meta for string results', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, result: 'simple string', meta }),
      } as Response);

      await sendRequest(3000, 'GET', '/status', null);

      expect(stdoutSpy).toHaveBeenCalledWith('simple string\n');
    });

    it('wraps array results so meta can be printed', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, result: [1, 2], meta }),
      } as Response);

      await sendRequest(3000, 'POST', '/tool/get_state', {});

      expect(printed()).toStrictEqual({ result: [1, 2], meta });
    });

    it('prints meta once when the body has no result key', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, status: 'running', meta }),
      } as Response);

      await sendRequest(3000, 'GET', '/status', null);

      const output = printed();
      expect(output).toStrictEqual({ ok: true, status: 'running', meta });
      expect(Object.keys(output).at(-1)).toBe('meta');
    });
  });
});

describe('routeCommand', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: {} }),
    } as Response);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('routes status to GET /status', async () => {
    await routeCommand('status', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/status',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('routes click with a11y ref', async () => {
    await routeCommand('click', ['e3'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e3' }),
      }),
    );
  });

  it('routes click with --dismiss-keyboard', async () => {
    await routeCommand(
      'click',
      ['--testid', 'log-in-button', '--dismiss-keyboard'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({
          testId: 'log-in-button',
          dismissKeyboard: true,
        }),
      }),
    );
  });

  it('does not read --dismiss-keyboard as the click target', async () => {
    await routeCommand('click', ['--dismiss-keyboard', 'e3'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e3', dismissKeyboard: true }),
      }),
    );
  });

  it('routes click with --selector', async () => {
    await routeCommand('click', ['--selector', '.btn'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({ selector: '.btn' }),
      }),
    );
  });

  it('routes click with --timeout', async () => {
    await routeCommand('click', ['e1', '--timeout', '5000'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1', timeoutMs: 5000 }),
      }),
    );
  });

  it('routes click with --timeout and uses buffered request timeout', async () => {
    await routeCommand('click', ['e1', '--timeout', '60000'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1', timeoutMs: 60000 }),
      }),
    );
  });

  describe('derived request timeout', () => {
    /**
     * Rejects like `fetch` when its abort signal fires.
     */
    function abortingFetch(): void {
      vi.mocked(globalThis.fetch).mockImplementation(
        async (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }),
      );
    }

    /**
     * Runs a command with fake timers and asserts the CLI aborts the request
     * (exit 5) after exactly `expectedMs`.
     *
     * @param command - The command to route.
     * @param args - Its arguments.
     * @param expectedMs - The expected HTTP abort timeout.
     * @param daemon - The daemon endpoint to route to.
     * @returns The error the command exited with.
     */
    async function expectAbortAfter(
      command: string,
      args: string[],
      expectedMs: number,
      daemon: DaemonEndpoint = 3000,
    ): Promise<string> {
      vi.useFakeTimers();
      try {
        abortingFetch();
        const pending = routeCommand(command, args, daemon).catch(
          (error: unknown) => error,
        );

        await vi.advanceTimersByTimeAsync(expectedMs - 1);
        expect(exitSpy).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        const error = await pending;
        expectFailure(
          `request timed out after ${expectedMs}ms; state unknown`,
          5,
        );
        return (error as Error).message;
      } finally {
        vi.useRealTimers();
      }
    }

    it('uses the derived budget for click without --timeout', async () => {
      expect(
        await expectAbortAfter(
          'click',
          ['e3'],
          computeTimeoutBudget(DEFAULT_INTERACTION_TIMEOUT_MS).http,
        ),
      ).toBe('process.exit');
    });

    it('uses the derived budget for click with --timeout 2000', async () => {
      expect(
        await expectAbortAfter('click', ['e3', '--timeout', '2000'], 19000),
      ).toBe('process.exit');
    });

    it('uses the derived budget for cdp', async () => {
      expect(
        await expectAbortAfter(
          'cdp',
          ['Runtime.evaluate'],
          computeTimeoutBudget(DEFAULT_CDP_TIMEOUT_MS).http,
        ),
      ).toBe('process.exit');
    });

    it('uses the derived budget for run-steps with batchTimeoutMs', async () => {
      expect(
        await expectAbortAfter(
          'run-steps',
          [
            JSON.stringify({
              steps: [{ tool: 'get_state' }],
              batchTimeoutMs: 20000,
            }),
          ],
          computeTimeoutBudget(20000 + DEFAULT_INTERACTION_TIMEOUT_MS).http,
        ),
      ).toBe('process.exit');
    });

    it('nests above the queue default for run-steps without batchTimeoutMs', async () => {
      expect(
        await expectAbortAfter(
          'run-steps',
          [JSON.stringify({ steps: [{ tool: 'get_state' }] })],
          fallbackHttpTimeoutMs(DEFAULT_REQUEST_TIMEOUT_MS),
        ),
      ).toBe('process.exit');
    });

    it('nests above the queue default for tools without an action budget', async () => {
      expect(
        await expectAbortAfter(
          'navigate',
          ['https://example.com'],
          fallbackHttpTimeoutMs(DEFAULT_REQUEST_TIMEOUT_MS),
        ),
      ).toBe('process.exit');
    });

    it('reads the queue default from the daemon state', async () => {
      expect(
        await expectAbortAfter(
          'navigate',
          ['https://example.com'],
          fallbackHttpTimeoutMs(180_000),
          { port: 3000, requestTimeoutMs: 180_000 },
        ),
      ).toBe('process.exit');
    });

    it('keeps the default queue for a state without requestTimeoutMs', async () => {
      expect(
        await expectAbortAfter(
          'navigate',
          ['https://example.com'],
          fallbackHttpTimeoutMs(DEFAULT_REQUEST_TIMEOUT_MS),
          { port: 3000 },
        ),
      ).toBe('process.exit');
    });

    it('takes the larger budget for a platform-dependent tool', async () => {
      // The browser scroll has a 15 s action budget (32 s), the mobile one the
      // queue default (37 s): the CLI must not abort before the daemon.
      expect(
        await expectAbortAfter(
          'scroll-to-element',
          ['e1'],
          fallbackHttpTimeoutMs(DEFAULT_REQUEST_TIMEOUT_MS),
        ),
      ).toBe('process.exit');
    });
  });

  it('exits when click has no target', async () => {
    await expect(routeCommand('click', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm click'), 2);
  });

  it('routes type with ref and text', async () => {
    await routeCommand('type', ['e1', 'hello'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/type',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1', text: 'hello' }),
      }),
    );
  });

  it('routes type with --testid', async () => {
    await routeCommand('type', ['--testid', 'input', 'text'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/type',
      expect.objectContaining({
        body: JSON.stringify({ testId: 'input', text: 'text' }),
      }),
    );
  });

  it('routes type with --timeout', async () => {
    await routeCommand('type', ['e1', 'hello', '--timeout', '5000'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/type',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1', text: 'hello', timeoutMs: 5000 }),
      }),
    );
  });

  it('routes type with --timeout before text', async () => {
    await routeCommand('type', ['e1', '--timeout', '5000', 'hello'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/type',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1', text: 'hello', timeoutMs: 5000 }),
      }),
    );
  });

  it('routes type with text that starts with --', async () => {
    await routeCommand('type', ['e1', '--seed'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/type',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1', text: '--seed' }),
      }),
    );
  });

  it('exits when type has no target', async () => {
    await expect(routeCommand('type', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('exits when type has no text', async () => {
    await expect(routeCommand('type', ['e1'], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure('Usage: mm type <ref> <text>', 2);
  });

  it('routes describe-screen', async () => {
    await routeCommand('describe-screen', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/describe_screen',
      expect.anything(),
    );
  });

  it('routes screenshot', async () => {
    await routeCommand('screenshot', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/screenshot',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes screenshot with --name', async () => {
    await routeCommand('screenshot', ['--name', 'my-shot'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/screenshot',
      expect.objectContaining({
        body: JSON.stringify({ name: 'my-shot' }),
      }),
    );
  });

  it('routes screenshot with --selector and --frame', async () => {
    await routeCommand(
      'screenshot',
      ['--frame', 'chart-iframe', '--selector', '.legend'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/screenshot',
      expect.objectContaining({
        body: JSON.stringify({
          selector: '.legend',
          frame: { testId: 'chart-iframe' },
        }),
      }),
    );
  });

  it('routes screenshot with --timeout', async () => {
    await routeCommand(
      'screenshot',
      ['--selector', '.legend', '--timeout', '2000'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/screenshot',
      expect.objectContaining({
        body: JSON.stringify({ selector: '.legend', timeoutMs: 2000 }),
      }),
    );
  });

  it('routes describe-screen with --frame', async () => {
    await routeCommand(
      'describe-screen',
      ['--frame', 'testid:advanced-chart-iframe'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/describe_screen',
      expect.objectContaining({
        body: JSON.stringify({ frame: { testId: 'advanced-chart-iframe' } }),
      }),
    );
  });

  it('routes click on a ref inside an iframe', async () => {
    await routeCommand('click', ['f1e3'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'f1e3' }),
      }),
    );
  });

  it('routes click with --frame', async () => {
    await routeCommand(
      'click',
      ['--testid', 'zoom-in', '--frame', 'advanced-chart-iframe'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/click',
      expect.objectContaining({
        body: JSON.stringify({
          testId: 'zoom-in',
          frame: { testId: 'advanced-chart-iframe' },
        }),
      }),
    );
  });

  it('routes wait-for with ref', async () => {
    await routeCommand('wait-for', ['e5'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/wait_for',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e5' }),
      }),
    );
  });

  it('routes wait-for with --timeout', async () => {
    await routeCommand('wait-for', ['e5', '--timeout', '10000'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/wait_for',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e5', timeoutMs: 10000 }),
      }),
    );
  });

  it('routes wait-for with --timeout and uses buffered request timeout', async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    expect(
      await routeCommand('wait-for', ['e5', '--timeout', '60000'], 3000),
    ).toBeUndefined();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/wait_for',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e5', timeoutMs: 60000 }),
      }),
    );
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 77000);

    setTimeoutSpy.mockRestore();
  });

  it.each([
    [['--gone', 'e5'], { a11yRef: 'e5', gone: true }],
    [
      ['--testid', 'toast', '--gone', '--timeout', '5000'],
      { testId: 'toast', gone: true, timeoutMs: 5000 },
    ],
    [
      ['--testid', 'toast', '--gone', '--min-wait', '2000'],
      { testId: 'toast', gone: true, minWaitMs: 2000 },
    ],
    [
      ['--min-wait', '2000', '--gone', 'e5'],
      { a11yRef: 'e5', gone: true, minWaitMs: 2000 },
    ],
  ])('routes wait-for %j with gone', async (args, body) => {
    await routeCommand('wait-for', args, 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/wait_for',
      expect.objectContaining({ body: JSON.stringify(body) }),
    );
  });

  it('exits when wait-for has no target', async () => {
    await expect(routeCommand('wait-for', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('routes navigate with url', async () => {
    await routeCommand('navigate', ['http://example.com'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/navigate',
      expect.objectContaining({
        body: JSON.stringify({ screen: 'url', url: 'http://example.com' }),
      }),
    );
  });

  it.each(['/settings', 'settings'])(
    'routes navigate --route %s',
    async (route) => {
      await routeCommand('navigate', ['--route', route], 3000);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://127.0.0.1:3000/tool/navigate',
        expect.objectContaining({
          body: JSON.stringify({ screen: 'route', route }),
        }),
      );
    },
  );

  it('exits when navigate has no url', async () => {
    await expect(routeCommand('navigate', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('exits when navigate --route has no value', async () => {
    await expect(
      routeCommand('navigate', ['--route'], 3000),
    ).rejects.toThrowError('process.exit');
  });

  it('exits when navigate has both a url and --route', async () => {
    await expect(
      routeCommand(
        'navigate',
        ['http://example.com', '--route', '/settings'],
        3000,
      ),
    ).rejects.toThrowError('process.exit');
  });

  it('routes navigate-home', async () => {
    await routeCommand('navigate-home', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/navigate',
      expect.objectContaining({
        body: JSON.stringify({ screen: 'home' }),
      }),
    );
  });

  it('routes reload', async () => {
    await routeCommand('reload', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/reload',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes navigate-settings', async () => {
    await routeCommand('navigate-settings', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/navigate',
      expect.objectContaining({
        body: JSON.stringify({ screen: 'settings' }),
      }),
    );
  });

  it('routes get-state', async () => {
    await routeCommand('get-state', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_state',
      expect.anything(),
    );
  });

  it('routes get-context', async () => {
    await routeCommand('get-context', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_context',
      expect.anything(),
    );
  });

  it('routes set-context with e2e', async () => {
    await routeCommand('set-context', ['e2e'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/set_context',
      expect.objectContaining({
        body: JSON.stringify({ context: 'e2e' }),
      }),
    );
  });

  it('routes set-context with prod', async () => {
    await routeCommand('set-context', ['prod'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/set_context',
      expect.objectContaining({
        body: JSON.stringify({ context: 'prod' }),
      }),
    );
  });

  it('exits when set-context has invalid value', async () => {
    await expect(
      routeCommand('set-context', ['other'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure('Usage: mm set-context <e2e|prod>', 2);
  });

  it('exits when set-context has no value', async () => {
    await expect(routeCommand('set-context', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('routes build', async () => {
    await routeCommand('build', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/build',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes build with --force', async () => {
    await routeCommand('build', ['--force'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/build',
      expect.objectContaining({
        body: JSON.stringify({ force: true }),
      }),
    );
  });

  it('routes wait-for-notification', async () => {
    await routeCommand('wait-for-notification', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/wait_for_notification',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes wait-for-notification with --timeout', async () => {
    await routeCommand('wait-for-notification', ['--timeout', '5000'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/wait_for_notification',
      expect.objectContaining({
        body: JSON.stringify({ timeoutMs: 5000 }),
      }),
    );
  });

  it('routes switch-to-tab with --role', async () => {
    await routeCommand('switch-to-tab', ['--role', 'extension'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/switch_to_tab',
      expect.objectContaining({
        body: JSON.stringify({ role: 'extension' }),
      }),
    );
  });

  it('routes switch-to-tab with --url', async () => {
    await routeCommand('switch-to-tab', ['--url', 'http://dapp.io'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/switch_to_tab',
      expect.objectContaining({
        body: JSON.stringify({ url: 'http://dapp.io' }),
      }),
    );
  });

  it('routes switch-to-tab with positional role', async () => {
    await routeCommand('switch-to-tab', ['dapp'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/switch_to_tab',
      expect.objectContaining({
        body: JSON.stringify({ role: 'dapp' }),
      }),
    );
  });

  it('exits when switch-to-tab has no flags', async () => {
    await expect(routeCommand('switch-to-tab', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('routes get-text with positional ref', async () => {
    await routeCommand('get-text', ['e1'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_text',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1' }),
      }),
    );
  });

  it('routes get-text with --timeout', async () => {
    await routeCommand('get-text', ['e5', '--timeout', '3000'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_text',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e5', timeoutMs: 3000 }),
      }),
    );
  });

  it('routes get-text with --testid', async () => {
    await routeCommand('get-text', ['--testid', 'result-box'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_text',
      expect.objectContaining({
        body: JSON.stringify({ testId: 'result-box' }),
      }),
    );
  });

  it('routes get-text with --selector', async () => {
    await routeCommand('get-text', ['--selector', '#output'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_text',
      expect.objectContaining({
        body: JSON.stringify({ selector: '#output' }),
      }),
    );
  });

  it('routes get-text with --within scoping', async () => {
    await routeCommand(
      'get-text',
      ['--testid', 'amount', '--within', 'testid:tx-row'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_text',
      expect.objectContaining({
        body: JSON.stringify({
          testId: 'amount',
          within: { testId: 'tx-row' },
        }),
      }),
    );
  });

  it('exits when get-text has no target', async () => {
    await expect(routeCommand('get-text', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('routes inspect with positional ref', async () => {
    await routeCommand('inspect', ['e3'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/inspect',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e3' }),
      }),
    );
  });

  it('routes inspect with --styles before the target', async () => {
    await routeCommand('inspect', ['--styles', 'color, opacity,', 'e3'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/inspect',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e3', styles: ['color', 'opacity'] }),
      }),
    );
  });

  it('routes inspect with --testid, --styles, --timeout and --within', async () => {
    await routeCommand(
      'inspect',
      [
        '--testid',
        'nickname',
        '--styles',
        'color',
        '--timeout',
        '3000',
        '--within',
        'testid:form',
      ],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/inspect',
      expect.objectContaining({
        body: JSON.stringify({
          testId: 'nickname',
          styles: ['color'],
          timeoutMs: 3000,
          within: { testId: 'form' },
        }),
      }),
    );
  });

  it('exits when inspect has no target', async () => {
    await expect(routeCommand('inspect', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm inspect'), 2);
  });

  it('exits when inspect --styles has no property names', async () => {
    await expect(
      routeCommand('inspect', ['e3', '--styles', ','], 3000),
    ).rejects.toThrowError('process.exit');
    await expect(
      routeCommand('inspect', ['e3', '--styles'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure('--styles requires comma-separated CSS property names', 2);
  });

  it('routes hover with positional ref', async () => {
    await routeCommand('hover', ['e3'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/hover',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e3' }),
      }),
    );
  });

  it('routes hover with --testid, --timeout and --within', async () => {
    await routeCommand(
      'hover',
      [
        '--testid',
        'account-menu',
        '--timeout',
        '3000',
        '--within',
        'testid:header',
      ],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/hover',
      expect.objectContaining({
        body: JSON.stringify({
          testId: 'account-menu',
          timeoutMs: 3000,
          within: { testId: 'header' },
        }),
      }),
    );
  });

  it('exits when hover has no target', async () => {
    await expect(routeCommand('hover', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm hover'), 2);
  });

  it('routes unhover', async () => {
    await routeCommand('unhover', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/unhover',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes set-viewport', async () => {
    await routeCommand('set-viewport', ['390', '844'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/set_viewport',
      expect.objectContaining({
        body: JSON.stringify({ width: 390, height: 844 }),
      }),
    );
  });

  it.each([[[]], [['390']], [['390', 'tall']], [['390', '844', '2']]])(
    'exits when set-viewport gets %j',
    async (args) => {
      await expect(
        routeCommand('set-viewport', args, 3000),
      ).rejects.toThrowError('process.exit');
      expectFailure('Usage: mm set-viewport <width> <height>', 2);
    },
  );

  it('routes reset-viewport', async () => {
    await routeCommand('reset-viewport', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/reset_viewport',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes close-tab with --role', async () => {
    await routeCommand('close-tab', ['--role', 'dapp'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/close_tab',
      expect.objectContaining({
        body: JSON.stringify({ role: 'dapp' }),
      }),
    );
  });

  it('routes close-tab with --url', async () => {
    await routeCommand('close-tab', ['--url', 'http://x.io'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/close_tab',
      expect.objectContaining({
        body: JSON.stringify({ url: 'http://x.io' }),
      }),
    );
  });

  it('exits when close-tab has no flags', async () => {
    await expect(routeCommand('close-tab', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('routes clipboard read', async () => {
    await routeCommand('clipboard', ['read'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/clipboard',
      expect.objectContaining({
        body: JSON.stringify({ action: 'read' }),
      }),
    );
  });

  it('routes clipboard write with text', async () => {
    await routeCommand('clipboard', ['write', 'hello'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/clipboard',
      expect.objectContaining({
        body: JSON.stringify({ action: 'write', text: 'hello' }),
      }),
    );
  });

  it('exits when clipboard has invalid action', async () => {
    await expect(
      routeCommand('clipboard', ['invalid'], 3000),
    ).rejects.toThrowError('process.exit');
  });

  it('exits when clipboard has no action', async () => {
    await expect(routeCommand('clipboard', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('exits when clipboard write has no text', async () => {
    await expect(
      routeCommand('clipboard', ['write'], 3000),
    ).rejects.toThrowError('process.exit');
  });

  it('routes seed-contract', async () => {
    await routeCommand('seed-contract', ['hst'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/seed_contract',
      expect.objectContaining({
        body: JSON.stringify({ contractName: 'hst' }),
      }),
    );
  });

  it('routes seed-contract with --hardfork', async () => {
    await routeCommand(
      'seed-contract',
      ['hst', '--hardfork', 'shanghai'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/seed_contract',
      expect.objectContaining({
        body: JSON.stringify({ contractName: 'hst', hardfork: 'shanghai' }),
      }),
    );
  });

  it('exits when seed-contract has no name', async () => {
    await expect(routeCommand('seed-contract', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('routes seed-contracts with multiple names', async () => {
    await routeCommand('seed-contracts', ['hst', 'nfts'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/seed_contracts',
      expect.objectContaining({
        body: JSON.stringify({ contracts: ['hst', 'nfts'] }),
      }),
    );
  });

  it('routes seed-contracts with --hardfork', async () => {
    await routeCommand(
      'seed-contracts',
      ['hst', '--hardfork', 'shanghai'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/seed_contracts',
      expect.objectContaining({
        body: expect.stringContaining('"hardfork":"shanghai"'),
      }),
    );
  });

  it('exits when seed-contracts has no names', async () => {
    await expect(routeCommand('seed-contracts', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('routes get-contract-address', async () => {
    await routeCommand('get-contract-address', ['hst'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_contract_address',
      expect.objectContaining({
        body: JSON.stringify({ contractName: 'hst' }),
      }),
    );
  });

  it('exits when get-contract-address has no name', async () => {
    await expect(
      routeCommand('get-contract-address', [], 3000),
    ).rejects.toThrowError('process.exit');
  });

  it('routes list-contracts', async () => {
    await routeCommand('list-contracts', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/list_contracts',
      expect.anything(),
    );
  });

  it('routes list-testids', async () => {
    await routeCommand('list-testids', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/list_testids',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes list-testids with --limit', async () => {
    await routeCommand('list-testids', ['--limit', '50'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/list_testids',
      expect.objectContaining({
        body: JSON.stringify({ limit: 50 }),
      }),
    );
  });

  it('routes accessibility-snapshot', async () => {
    await routeCommand('accessibility-snapshot', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/accessibility_snapshot',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes accessibility-snapshot with --root', async () => {
    await routeCommand('accessibility-snapshot', ['--root', '#main'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/accessibility_snapshot',
      expect.objectContaining({
        body: JSON.stringify({ rootSelector: '#main' }),
      }),
    );
  });

  it('routes run-steps with JSON input', async () => {
    const input = JSON.stringify({
      steps: [{ tool: 'click', args: { a11yRef: 'e1' } }],
    });
    await routeCommand('run-steps', [input], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/run_steps',
      expect.objectContaining({ body: input }),
    );
  });

  it('exits when run-steps has no input', async () => {
    await expect(routeCommand('run-steps', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
  });

  it('exits when run-steps has invalid JSON', async () => {
    await expect(
      routeCommand('run-steps', ['{bad json}'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('invalid JSON'), 2);
  });

  it('routes mock-network add with a JSON rule', async () => {
    const rule = {
      id: 'accounts-supported-networks',
      method: 'GET',
      url: 'https://accounts.api.cx.metamask.io/v2/supportedNetworks',
      response: { status: 200, json: { fullSupport: [1] } },
    };

    await routeCommand('mock-network', ['add', JSON.stringify(rule)], 3000);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/mock_network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'add', rule }),
      }),
    );
  });

  it('routes mock-network add with a JSON config', async () => {
    const routes = [
      {
        id: 'accounts-balances',
        method: 'GET',
        url: 'https://accounts.api.cx.metamask.io/v5/multiaccount/balances**',
        response: { status: 200, json: { balances: [] } },
      },
    ];

    await routeMockNetworkCommand(['add', JSON.stringify({ routes })], 3000);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/mock_network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'add', routes }),
      }),
    );
  });

  it('routes mock-network clear', async () => {
    await routeCommand('mock-network', ['clear'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/mock_network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'clear' }),
      }),
    );
  });

  it('routes mock-network list', async () => {
    await routeCommand('mock-network', ['list'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/mock_network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'list' }),
      }),
    );
  });

  it('routes mock-network requests with limit', async () => {
    await routeCommand('mock-network', ['requests', '--limit', '10'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/mock_network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'requests', limit: 10 }),
      }),
    );
  });

  it('routes mock-network requests with url and bodies flags', async () => {
    await routeCommand(
      'mock-network',
      ['requests', '--url', 'api.segment.io', '--bodies', '--limit', '5'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/mock_network',
      expect.objectContaining({
        body: JSON.stringify({
          action: 'requests',
          limit: 5,
          url: 'api.segment.io',
          includeBodies: true,
        }),
      }),
    );
  });

  it('keeps the default mock-network requests payload unchanged', async () => {
    await routeCommand('mock-network', ['requests'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/mock_network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'requests' }),
      }),
    );
  });

  it('exits when mock-network requests --url has no value', async () => {
    await expect(
      routeCommand('mock-network', ['requests', '--url', '--bodies'], 3000),
    ).rejects.toThrowError('process.exit');
    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('Usage: mm mock-network requests'),
    );
  });

  it('exits when mock-network add has no payload', async () => {
    await expect(
      routeCommand('mock-network', ['add'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm mock-network add'), 2);
  });

  it('routes events mark', async () => {
    await routeCommand('events', ['mark'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/events',
      expect.objectContaining({ body: JSON.stringify({ action: 'mark' }) }),
    );
  });

  it('routes events clear with and without --kind', async () => {
    await routeCommand('events', ['clear'], 3000);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/events',
      expect.objectContaining({ body: JSON.stringify({ action: 'clear' }) }),
    );
    await routeCommand('events', ['clear', '--kind', 'network'], 3000);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/events',
      expect.objectContaining({
        body: JSON.stringify({ action: 'clear', kind: 'network' }),
      }),
    );
  });

  it('exits when events clear --kind has no value', async () => {
    await expect(
      routeCommand('events', ['clear', '--kind'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm events'), 2);
  });

  it.each<[string, string[]]>([
    ['mark with a flag', ['mark', '--kind', 'console']],
    ['mark with a stray value', ['mark', 'extra']],
    ['clear with a stray value', ['clear', 'extra']],
    ['clear with an unknown flag', ['clear', '--error']],
    ['clear with a flag after --kind', ['clear', '--kind', 'console', '--x']],
  ])('exits when events %s', async (_name, args) => {
    await expect(routeCommand('events', args, 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm events'), 2);
  });

  it('exits when events has an unknown action', async () => {
    await expect(routeCommand('events', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm events'), 2);
  });

  it('routes logs with read flags', async () => {
    await routeCommand(
      'logs',
      [
        '--cursor',
        '12',
        '--limit',
        '50',
        '--since',
        '2026-11-18T10:00:00Z',
        '--grep',
        'boom',
      ],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/logs',
      expect.objectContaining({
        body: JSON.stringify({
          cursor: 12,
          limit: 50,
          since: '2026-11-18T10:00:00Z',
          grep: 'boom',
        }),
      }),
    );
    await routeCommand('logs', [], 3000);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/logs',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
    // A cursor of 0 is valid (the start of the session).
    await routeCommand('logs', ['--cursor', '0'], 3000);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/logs',
      expect.objectContaining({ body: JSON.stringify({ cursor: 0 }) }),
    );
  });

  it('routes logs configure', async () => {
    await routeCommand(
      'logs',
      ['configure', '--levels', 'error, warning'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/logs',
      expect.objectContaining({
        body: JSON.stringify({
          action: 'configure',
          levels: ['error', 'warning'],
        }),
      }),
    );
  });

  it.each([
    [['--cursor', 'x']],
    [['--limit']],
    [['--limit', '0']],
    [['--limit', '-5']],
    [['--since']],
    [['--grep', '--cursor', '1']],
    [['--grap', 'x']],
    [['--levels', 'warning']],
    [['--error']],
    [['configure']],
    [['configure', '--levels', ',']],
    [['configure', '--levels', 'warning', '--cursor', '1']],
    [['configure', '--levels', 'warning', 'extra']],
    [['configure', '--levels', 'warning', '--levels', 'error']],
    [['tail']],
  ])('exits on bad logs arguments %j', async (args) => {
    await expect(routeCommand('logs', args, 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm logs'), 2);
  });

  it('routes network with read flags', async () => {
    await routeCommand(
      'network',
      [
        '--cursor',
        '3',
        '--url',
        'https://*.api.cx.metamask.io/**',
        '--errors',
        '--settled',
        '--since',
        '1700000000000',
      ],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/network',
      expect.objectContaining({
        body: JSON.stringify({
          cursor: 3,
          url: 'https://*.api.cx.metamask.io/**',
          errors: true,
          settled: true,
          since: '1700000000000',
        }),
      }),
    );
    await routeCommand('network', [], 3000);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/network',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes network configure', async () => {
    await routeCommand('network', ['configure', '--rpc-errors'], 3000);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'configure', rpcErrors: true }),
      }),
    );
    await routeCommand('network', ['configure', '--no-rpc-errors'], 3000);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      'http://127.0.0.1:3000/tool/network',
      expect.objectContaining({
        body: JSON.stringify({ action: 'configure', rpcErrors: false }),
      }),
    );
  });

  it.each([
    [['--url']],
    [['--cursor', 'abc']],
    [['--error']],
    [['--errors', 'true']],
    [['--settled', 'true']],
    [['configure']],
    [['configure', '--rpc-errors', '--no-rpc-errors']],
    [['configure', '--rpc-errors', 'extra']],
    [['requests']],
  ])('exits on bad network arguments %j', async (args) => {
    await expect(routeCommand('network', args, 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm network'), 2);
  });

  it('exits when mock-network has an unknown action', async () => {
    await expect(
      routeCommand('mock-network', ['unknown'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm mock-network'), 2);
  });

  it('routes cdp with method and params', async () => {
    await routeCommand(
      'cdp',
      ['Runtime.evaluate', '{"expression":"1+1"}'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/cdp',
      expect.objectContaining({
        body: JSON.stringify({
          method: 'Runtime.evaluate',
          params: { expression: '1+1' },
        }),
      }),
    );
  });

  it('routes cdp with method only', async () => {
    await routeCommand('cdp', ['Network.enable'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/cdp',
      expect.objectContaining({
        body: JSON.stringify({ method: 'Network.enable' }),
      }),
    );
  });

  it('routes cdp with --timeout', async () => {
    await routeCommand(
      'cdp',
      ['DOM.getDocument', '{"depth":2}', '--timeout', '60000'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/cdp',
      expect.objectContaining({
        body: JSON.stringify({
          method: 'DOM.getDocument',
          params: { depth: 2 },
          timeoutMs: 60000,
        }),
      }),
    );
  });

  it('exits when cdp has no method', async () => {
    await expect(routeCommand('cdp', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm cdp'), 2);
  });

  it('exits when cdp has invalid JSON params', async () => {
    await expect(
      routeCommand('cdp', ['Runtime.evaluate', '{bad json}'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('invalid JSON'), 2);
  });

  it('routes cdp with --target android-webview and --url-filter', async () => {
    await routeCommand(
      'cdp',
      [
        'Runtime.evaluate',
        '{"expression":"1+1"}',
        '--target',
        'android-webview',
        '--url-filter',
        'test-dapp',
      ],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/cdp',
      expect.objectContaining({
        body: JSON.stringify({
          method: 'Runtime.evaluate',
          params: { expression: '1+1' },
          target: 'android-webview',
          urlFilter: 'test-dapp',
        }),
      }),
    );
  });

  it('routes cdp with --target hermes', async () => {
    await routeCommand('cdp', ['Runtime.evaluate', '--target', 'hermes'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/cdp',
      expect.objectContaining({
        body: JSON.stringify({
          method: 'Runtime.evaluate',
          target: 'hermes',
        }),
      }),
    );
  });

  it('routes cdp with --target page', async () => {
    await routeCommand('cdp', ['Runtime.evaluate', '--target', 'page'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/cdp',
      expect.objectContaining({
        body: JSON.stringify({
          method: 'Runtime.evaluate',
          target: 'page',
        }),
      }),
    );
  });

  it('routes cdp with --target sw and --fresh', async () => {
    await routeCommand(
      'cdp',
      [
        'Runtime.evaluate',
        '{"expression":"typeof globalThis.stateHooks"}',
        '--target',
        'sw',
        '--fresh',
      ],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/cdp',
      expect.objectContaining({
        body: JSON.stringify({
          method: 'Runtime.evaluate',
          params: { expression: 'typeof globalThis.stateHooks' },
          target: 'sw',
          fresh: true,
        }),
      }),
    );
  });

  it('exits when cdp --target is invalid', async () => {
    await expect(
      routeCommand('cdp', ['Runtime.evaluate', '--target', 'bogus'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('--target must be'), 2);
  });

  it('routes scroll-to-element with a11y ref', async () => {
    await routeCommand('scroll-to-element', ['e1'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/scroll_to_element',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e1' }),
      }),
    );
  });

  it('routes scroll-to-element with direction and maxAttempts', async () => {
    await routeCommand(
      'scroll-to-element',
      ['e1', '--direction', 'down', '--maxAttempts', '3'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/scroll_to_element',
      expect.objectContaining({
        body: JSON.stringify({
          a11yRef: 'e1',
          direction: 'down',
          maxAttempts: 3,
        }),
      }),
    );
  });

  it('routes scroll-to-element with --testid', async () => {
    await routeCommand('scroll-to-element', ['--testid', 'row'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/scroll_to_element',
      expect.objectContaining({
        body: JSON.stringify({ testId: 'row' }),
      }),
    );
  });

  it('exits when scroll-to-element has no target', async () => {
    await expect(
      routeCommand('scroll-to-element', [], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm scroll-to-element'), 2);
  });

  it.each([
    ['scroll-to-element', 'scroll_to_element'],
    ['long-press', 'long_press'],
  ])('rejects --frame on %s', async (command, toolName) => {
    await expect(
      routeCommand(
        command,
        ['--testid', 'row', '--frame', 'testid:chart'],
        3000,
      ),
    ).rejects.toThrowError('process.exit');
    expectFailure(`--frame is not supported by ${toolName}`, 2);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('routes device-swipe with positional direction', async () => {
    await routeCommand('device-swipe', ['up'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_swipe',
      expect.objectContaining({
        body: JSON.stringify({ direction: 'up' }),
      }),
    );
  });

  it('routes device-swipe with flags', async () => {
    await routeCommand(
      'device-swipe',
      [
        '--direction',
        'left',
        '--startX',
        '10',
        '--startY',
        '20',
        '--distance',
        '300',
      ],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_swipe',
      expect.objectContaining({
        body: JSON.stringify({
          direction: 'left',
          startX: 10,
          startY: 20,
          distance: 300,
        }),
      }),
    );
  });

  it('exits when device-swipe has no direction', async () => {
    await expect(routeCommand('device-swipe', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm device-swipe'), 2);
  });

  it('routes long-press with a11y ref', async () => {
    await routeCommand('long-press', ['e2'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/long_press',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e2' }),
      }),
    );
  });

  it('routes long-press with --duration', async () => {
    await routeCommand('long-press', ['e2', '--duration', '2000'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/long_press',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e2', durationMs: 2000 }),
      }),
    );
  });

  it('exits when long-press has no target', async () => {
    await expect(routeCommand('long-press', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm long-press'), 2);
  });

  it('routes tap-coordinates with positionals', async () => {
    await routeCommand('tap-coordinates', ['100', '200'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/tap_coordinates',
      expect.objectContaining({
        body: JSON.stringify({ x: 100, y: 200 }),
      }),
    );
  });

  it('routes tap-coordinates with --x/--y flags', async () => {
    await routeCommand('tap-coordinates', ['--x', '50', '--y', '75'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/tap_coordinates',
      expect.objectContaining({
        body: JSON.stringify({ x: 50, y: 75 }),
      }),
    );
  });

  it('exits when tap-coordinates missing coordinates', async () => {
    await expect(
      routeCommand('tap-coordinates', ['100'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm tap-coordinates'), 2);
  });

  it('routes dismiss-keyboard', async () => {
    await routeCommand('dismiss-keyboard', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/dismiss_keyboard',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes dismiss-alert with --accept', async () => {
    await routeCommand('dismiss-alert', ['--accept'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/dismiss_alert',
      expect.objectContaining({ body: JSON.stringify({ accept: true }) }),
    );
  });

  it('routes dismiss-alert without --accept as false', async () => {
    await routeCommand('dismiss-alert', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/dismiss_alert',
      expect.objectContaining({ body: JSON.stringify({ accept: false }) }),
    );
  });

  it('routes get-alert-text', async () => {
    await routeCommand('get-alert-text', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_alert_text',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes open-app with bundleId', async () => {
    await routeCommand('open-app', ['io.metamask'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/open_app',
      expect.objectContaining({
        body: JSON.stringify({ bundleId: 'io.metamask' }),
      }),
    );
  });

  it('exits when open-app has no bundleId', async () => {
    await expect(routeCommand('open-app', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm open-app'), 2);
  });

  it('routes close-app with bundleId', async () => {
    await routeCommand('close-app', ['io.metamask'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/close_app',
      expect.objectContaining({
        body: JSON.stringify({ bundleId: 'io.metamask' }),
      }),
    );
  });

  it('exits when close-app has no bundleId', async () => {
    await expect(routeCommand('close-app', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm close-app'), 2);
  });

  it('routes press-button with button name', async () => {
    await routeCommand('press-button', ['home'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/press_button',
      expect.objectContaining({
        body: JSON.stringify({ button: 'home' }),
      }),
    );
  });

  it('exits when press-button has no button', async () => {
    await expect(routeCommand('press-button', [], 3000)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('Usage: mm press-button'), 2);
  });

  it('routes device-context list', async () => {
    await routeCommand('device-context', ['list'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_context',
      expect.objectContaining({
        body: JSON.stringify({ action: 'list' }),
      }),
    );
  });

  it('routes device-context switch with name', async () => {
    await routeCommand('device-context', ['switch', 'WEBVIEW_1'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_context',
      expect.objectContaining({
        body: JSON.stringify({ action: 'switch', name: 'WEBVIEW_1' }),
      }),
    );
  });

  it('exits when device-context has invalid action', async () => {
    await expect(
      routeCommand('device-context', ['bogus'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm device-context'), 2);
  });

  it('exits when device-context switch has no name', async () => {
    await expect(
      routeCommand('device-context', ['switch'], 3000),
    ).rejects.toThrowError('process.exit');
  });

  it('routes device-clipboard read', async () => {
    await routeCommand('device-clipboard', ['read'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_clipboard',
      expect.objectContaining({
        body: JSON.stringify({ action: 'read' }),
      }),
    );
  });

  it('routes device-clipboard write with text', async () => {
    await routeCommand('device-clipboard', ['write', 'hello'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_clipboard',
      expect.objectContaining({
        body: JSON.stringify({ action: 'write', text: 'hello' }),
      }),
    );
  });

  it('exits when device-clipboard has invalid action', async () => {
    await expect(
      routeCommand('device-clipboard', ['bogus'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm device-clipboard'), 2);
  });

  it('exits when device-clipboard write has no text', async () => {
    await expect(
      routeCommand('device-clipboard', ['write'], 3000),
    ).rejects.toThrowError('process.exit');
  });

  it('routes screen-recording start', async () => {
    await routeCommand('screen-recording', ['start'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/screen_recording',
      expect.objectContaining({
        body: JSON.stringify({ action: 'start' }),
      }),
    );
  });

  it('routes screen-recording start with --output', async () => {
    await routeCommand(
      'screen-recording',
      ['start', '--output', '/tmp/rec.mp4'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/screen_recording',
      expect.objectContaining({
        body: JSON.stringify({
          action: 'start',
          outputPath: '/tmp/rec.mp4',
        }),
      }),
    );
  });

  it('routes screen-recording stop', async () => {
    await routeCommand('screen-recording', ['stop'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/screen_recording',
      expect.objectContaining({
        body: JSON.stringify({ action: 'stop' }),
      }),
    );
  });

  it('exits when screen-recording has invalid action', async () => {
    await expect(
      routeCommand('screen-recording', ['bogus'], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('Usage: mm screen-recording'), 2);
  });

  it('routes device-logs with no args', async () => {
    await routeCommand('device-logs', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_logs',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('routes device-logs with --duration and --filter', async () => {
    await routeCommand(
      'device-logs',
      ['--duration', '30', '--filter', 'MetaMask'],
      3000,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/device_logs',
      expect.objectContaining({
        body: JSON.stringify({
          durationSeconds: 30,
          filter: 'MetaMask',
        }),
      }),
    );
  });

  it('routes generate-locators to /tool/generate_locators', async () => {
    await routeCommand('generate-locators', [], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/generate_locators',
      expect.objectContaining({ body: JSON.stringify({}) }),
    );
  });

  it('exits for unknown command', async () => {
    await expect(
      routeCommand('unknown-cmd' as RoutedCommand, [], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining("unknown command 'unknown-cmd'"), 2);
  });

  it.each([
    'knowledge-last',
    'knowledge-search',
    'knowledge-sessions',
    'knowledge-summarize',
  ])('exits for removed %s command', async (command) => {
    await expect(
      routeCommand(command as RoutedCommand, [], 3000),
    ).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining(`unknown command '${command}'`), 2);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('discoverDaemon', () => {
  it('returns existing alive daemon with matching version', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    const result = await discoverDaemon('/root', 'click');
    expect(result).toStrictEqual(mockState);
  });

  it('restarts daemon on version mismatch', async () => {
    const {
      readDaemonState,
      isDaemonAlive,
      isDaemonVersionMatch,
      removeDaemonState,
    } = await import('../server/daemon-state.js');

    const killSpy = vi
      .spyOn(process, 'kill')
      .mockImplementation(vi.fn() as unknown as typeof process.kill);

    const oldState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '0.0.1',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(oldState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(false);

    await expect(discoverDaemon('/root', 'click')).rejects.toThrowError(
      'process.exit',
    );

    expect(removeDaemonState).toHaveBeenCalledWith('/root');
    expect(stderrSpy).toHaveBeenCalledWith(
      expect.stringContaining('Daemon version mismatch'),
    );

    killSpy.mockRestore();
  });

  it('auto-starts daemon for launch command when no daemon running', async () => {
    const {
      readDaemonState,
      isDaemonAlive,
      acquireStartupLock,
      releaseStartupLock,
    } = await import('../server/daemon-state.js');

    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    vi.mocked(acquireStartupLock).mockResolvedValueOnce(true);

    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    const result = await discoverDaemon('/root', 'launch');

    expect(result).toStrictEqual(mockState);
    expect(releaseStartupLock).toHaveBeenCalledWith('/root');
  });

  it('removes stale daemon state when not alive', async () => {
    const { readDaemonState, isDaemonAlive, removeDaemonState } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(false);

    await expect(discoverDaemon('/root', 'click')).rejects.toThrowError(
      'process.exit',
    );

    expect(removeDaemonState).toHaveBeenCalledWith('/root');
    expectFailure(expect.stringContaining('no daemon running'), 3);
  });

  it('exits for non-auto-start commands when no daemon', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    await expect(discoverDaemon('/root', 'status')).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('no daemon running'), 3);
  });
});

describe('waitForDaemon', () => {
  it('returns daemon state when daemon becomes alive', async () => {
    const { readDaemonState, isDaemonAlive } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    vi.useFakeTimers();
    const promise = waitForDaemon('/root');
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(200);
    }
    const result = await promise;
    vi.useRealTimers();

    expect(result).toStrictEqual(mockState);
  });

  it('throws when daemon fails to start within timeout', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValue(null);

    vi.useFakeTimers();
    const promise = waitForDaemon('/root').catch((error: Error) => error);
    for (let i = 0; i < 155; i++) {
      await vi.advanceTimersByTimeAsync(200);
    }
    const result = await promise;
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toBe(
      'Daemon failed to start within 30 seconds',
    );
    vi.useRealTimers();
  });
});

describe('main', () => {
  it('prints help when no args', async () => {
    const origArgv = process.argv;
    process.argv = ['node', 'mm'];

    await expect(main()).rejects.toThrowError('process.exit');
    expect(stdoutSpy).toHaveBeenCalledWith(expect.stringContaining('mm —'));

    process.argv = origArgv;
  });

  it('prints help for --help flag', async () => {
    const origArgv = process.argv;
    process.argv = ['node', 'mm', '--help'];

    await expect(main()).rejects.toThrowError('process.exit');
    expect(stdoutSpy).toHaveBeenCalledWith(expect.stringContaining('Usage:'));

    process.argv = origArgv;
  });

  it('prints help for -h flag', async () => {
    const origArgv = process.argv;
    process.argv = ['node', 'mm', '-h'];

    await expect(main()).rejects.toThrowError('process.exit');

    process.argv = origArgv;
  });

  it.each([
    'launch --help',
    'launch -h',
    'launch --platform ios --help',
    'stop --help',
    'cleanup --shutdown -h',
    'serve --background --help',
    'click --help',
    'status -h',
  ])('prints help for `mm %s` without running it', async (command) => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    const { spawn } = await import('node:child_process');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const origArgv = process.argv;
    process.argv = ['node', 'mm', ...command.split(' ')];

    try {
      await expect(main()).rejects.toThrowError('process.exit');
      expect(exitSpy).toHaveBeenCalledWith(0);
      expect(stdoutSpy).toHaveBeenCalledWith(expect.stringContaining('Usage:'));
      expect(stderrSpy).not.toHaveBeenCalled();
      expect(fs.realpath).not.toHaveBeenCalled();
      expect(readDaemonState).not.toHaveBeenCalled();
      expect(spawn).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      process.argv = origArgv;
    }
  });

  it('types --help as text when it is not the first argument', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce({
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: {},
    });
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: {} }),
    } as Response);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'type', 'e5', '--help'];

    try {
      await main();
    } finally {
      process.argv = origArgv;
    }

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/type',
      expect.objectContaining({
        body: JSON.stringify({ a11yRef: 'e5', text: '--help' }),
      }),
    );
  });

  it('rejects an unknown command before its --help flag', async () => {
    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'frobnicate', '--help'];

    try {
      await expect(main()).rejects.toThrowError('process.exit');
      expectFailure(expect.stringContaining("unknown command 'frobnicate'"), 2);
      expect(stdoutSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('Usage:'),
      );
    } finally {
      process.argv = origArgv;
    }
  });

  it('routes stop command to handleStop', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'stop'];

    await main();

    expect(stderrSpy).toHaveBeenCalledWith('No daemon is running.\n');
    process.argv = origArgv;
  });

  it('routes stop --force command to handleStop with force', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'stop', '--force'];

    await main();

    expect(stderrSpy).toHaveBeenCalledWith('No daemon is running.\n');
    process.argv = origArgv;
  });

  it('routes serve command', async () => {
    const { readDaemonState, isDaemonAlive } =
      await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce({
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    });
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'serve'];

    await expect(main()).rejects.toThrowError('process.exit');
    expectFailure(expect.stringContaining('daemon already running'), 1);

    process.argv = origArgv;
  });

  it('routes launch command through discoverDaemon', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: 'launched' }),
    } as Response);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'launch'];

    await main();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/launch',
      expect.objectContaining({ method: 'POST' }),
    );

    process.argv = origArgv;
  });

  it('rejects an invalid launch arg before discovering the daemon', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'launch', '--state', 'nope'];

    try {
      await expect(main()).rejects.toThrowError('process.exit');
      const line = expectFailure(
        '--state expects one of: default, onboarding, custom, got "nope"',
        2,
      );
      expect(line.error.code).toBe('MM_INVALID_INPUT');
      expect(readDaemonState).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      process.argv = origArgv;
    }
  });

  it('rejects an unknown command before discovering the daemon', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'frobnicate'];

    try {
      await expect(main()).rejects.toThrowError('process.exit');
      const line = expectFailure(
        expect.stringContaining("unknown command 'frobnicate'"),
        2,
      );
      expect(line.error.code).toBe('MM_INVALID_INPUT');
      expect(readDaemonState).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      process.argv = origArgv;
    }
  });

  it('rejects an unknown command even when a daemon is running', async () => {
    const { readDaemonState, isDaemonAlive } =
      await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce({
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: {},
    });
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'frobnicate'];

    try {
      await expect(main()).rejects.toThrowError('process.exit');
      expectFailure(expect.stringContaining("unknown command 'frobnicate'"), 2);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      process.argv = origArgv;
    }
  });

  it('sends the global --observe level with the request', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce({
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: {},
    });
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: { state: {} } }),
    } as Response);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'get-state', '--observe', 'full'];

    try {
      await main();
    } finally {
      process.argv = origArgv;
      setObserveLevel(undefined);
    }

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/get_state',
      expect.objectContaining({ body: '{"observe":"full"}' }),
    );
  });

  describe('output format', () => {
    const originalIsTTY = Object.getOwnPropertyDescriptor(
      process.stdout,
      'isTTY',
    );

    const setStdoutIsTTY = (isTTY: boolean): void => {
      Object.defineProperty(process.stdout, 'isTTY', {
        value: isTTY,
        configurable: true,
        writable: true,
      });
    };

    beforeEach(() => {
      setStdoutIsTTY(false);
    });

    afterEach(() => {
      if (originalIsTTY === undefined) {
        delete (process.stdout as { isTTY?: boolean }).isTTY;
      } else {
        Object.defineProperty(process.stdout, 'isTTY', originalIsTTY);
      }
      setObserveLevel(undefined);
    });

    const runGetState = async (argv: string[]): Promise<void> => {
      const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
        await import('../server/daemon-state.js');
      vi.mocked(readDaemonState).mockResolvedValueOnce({
        port: 3000,
        pid: 123,
        nonce: 'abc',
        startedAt: '2024-01-01',
        version: '1.0.0',
        subPorts: {},
      });
      vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
      vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, result: { count: 2 } }),
      } as Response);

      const origArgv = process.argv;
      process.argv = ['node', 'mm', ...argv];
      try {
        await main();
      } finally {
        process.argv = origArgv;
      }
    };

    it('prints one line of JSON when stdout is not a terminal', async () => {
      await runGetState(['get-state']);

      expect(stdoutSpy).toHaveBeenCalledWith('{"count":2}\n');
    });

    it('consumes --pretty and prints indented JSON', async () => {
      await runGetState(['--pretty', 'get-state']);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://127.0.0.1:3000/tool/get_state',
        expect.anything(),
      );
      expect(stdoutSpy).toHaveBeenCalledWith('{\n  "count": 2\n}\n');
    });

    it('consumes --pretty together with --observe', async () => {
      await runGetState(['--observe', 'none', 'get-state', '--pretty']);

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://127.0.0.1:3000/tool/get_state',
        expect.objectContaining({ body: '{"observe":"none"}' }),
      );
      expect(stdoutSpy).toHaveBeenCalledWith('{\n  "count": 2\n}\n');
    });

    it('prints indented JSON when MM_PRETTY=1', async () => {
      vi.stubEnv('MM_PRETTY', '1');

      await runGetState(['get-state']);

      expect(stdoutSpy).toHaveBeenCalledWith('{\n  "count": 2\n}\n');
    });

    it('prints indented JSON on a terminal', async () => {
      setStdoutIsTTY(true);

      await runGetState(['get-state']);

      expect(stdoutSpy).toHaveBeenCalledWith('{\n  "count": 2\n}\n');
    });

    it('prints one line on a terminal when MM_PRETTY=0', async () => {
      setStdoutIsTTY(true);
      vi.stubEnv('MM_PRETTY', '0');

      await runGetState(['get-state']);

      expect(stdoutSpy).toHaveBeenCalledWith('{"count":2}\n');
    });
  });

  it('sends the stdin recovery phrase with a self-onboarding launch', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: 'launched' }),
    } as Response);

    const origArgv = process.argv;
    const origStdin = Object.getOwnPropertyDescriptor(process, 'stdin');
    process.argv = ['node', 'mm', 'launch', '--self-onboarding'];
    Object.defineProperty(process, 'stdin', {
      value: Readable.from([`${RECOVERY_PHRASE}\n`]),
      configurable: true,
    });

    try {
      await main();
    } finally {
      process.argv = origArgv;
      if (origStdin) {
        Object.defineProperty(process, 'stdin', origStdin);
      }
    }

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/launch',
      expect.objectContaining({
        body: JSON.stringify({ selfOnboarding: true, srp: RECOVERY_PHRASE }),
      }),
    );
  });

  it('sends the stdin vault password with a self-onboarding launch', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: 'launched' }),
    } as Response);

    const origArgv = process.argv;
    const origStdin = Object.getOwnPropertyDescriptor(process, 'stdin');
    process.argv = ['node', 'mm', 'launch', '--self-onboarding'];
    Object.defineProperty(process, 'stdin', {
      value: Readable.from([`${RECOVERY_PHRASE}\n${VAULT_PASSWORD}\n`]),
      configurable: true,
    });

    try {
      await main();
    } finally {
      process.argv = origArgv;
      if (origStdin) {
        Object.defineProperty(process, 'stdin', origStdin);
      }
    }

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/launch',
      expect.objectContaining({
        body: JSON.stringify({
          selfOnboarding: true,
          srp: RECOVERY_PHRASE,
          password: VAULT_PASSWORD,
        }),
      }),
    );
  });

  it('resolves a relative extension path from the worktree root', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: 'launched' }),
    } as Response);

    const originalProject = process.env.MM_PROJECT;
    process.env.MM_PROJECT = '/mock/worktree';
    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'launch', '--extension-path', 'dist/chrome'];

    await main();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/launch',
      expect.objectContaining({
        body: JSON.stringify({
          extensionPath: path.resolve('/mock/worktree', 'dist/chrome'),
        }),
      }),
    );

    process.argv = origArgv;
    if (originalProject === undefined) {
      delete process.env.MM_PROJECT;
    } else {
      process.env.MM_PROJECT = originalProject;
    }
  });

  it('preserves an absolute extension path', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: 'launched' }),
    } as Response);

    const extensionPath = path.resolve('/custom-extension');
    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'launch', '--extension-path', extensionPath];

    await main();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/launch',
      expect.objectContaining({
        body: JSON.stringify({ extensionPath }),
      }),
    );

    process.argv = origArgv;
  });

  it('routes cleanup command through discoverDaemon', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: {} }),
    } as Response);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'cleanup'];

    await main();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/cleanup',
      expect.objectContaining({ method: 'POST' }),
    );

    process.argv = origArgv;
  });

  it('routes cleanup --shutdown command', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: {} }),
    } as Response);
    const killSpy = vi
      .spyOn(process, 'kill')
      .mockImplementation(vi.fn() as unknown as typeof process.kill);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'cleanup', '--shutdown'];

    await main();

    expect(killSpy).toHaveBeenCalledWith(123, 'SIGTERM');

    process.argv = origArgv;
    killSpy.mockRestore();
  });

  it('routes general commands through discoverDaemon and routeCommand', async () => {
    const { readDaemonState, isDaemonAlive, isDaemonVersionMatch } =
      await import('../server/daemon-state.js');
    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      version: '1.0.0',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);
    vi.mocked(isDaemonVersionMatch).mockReturnValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: { status: 'running' } }),
    } as Response);

    const origArgv = process.argv;
    process.argv = ['node', 'mm', 'status'];

    await main();

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/status',
      expect.objectContaining({ method: 'GET' }),
    );

    process.argv = origArgv;
  });
});

describe('type command --selector/--testid text resolution', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: {} }),
    } as Response);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('routes type with --selector and text after selector', async () => {
    await routeCommand('type', ['--selector', '.input', 'hello world'], 3000);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/tool/type',
      expect.objectContaining({
        body: JSON.stringify({
          selector: '.input',
          text: 'hello world',
        }),
      }),
    );
  });
});

describe('handleServe', () => {
  it('exits when daemon is already running', async () => {
    const { readDaemonState, isDaemonAlive } =
      await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce({
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    });
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    await expect(handleServe('/root', false)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('daemon already running'), 1);
  });

  it('starts daemon in background mode', async () => {
    const { readDaemonState, isDaemonAlive } =
      await import('../server/daemon-state.js');
    const { spawn } = await import('node:child_process');

    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    mockSearch.mockResolvedValueOnce({
      config: { daemon: './daemon.ts', runtime: 'node' },
      filepath: '/root/mm-client-cli.config.ts',
      isEmpty: false,
    });

    const mockState = {
      port: 4000,
      pid: 456,
      nonce: 'xyz',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    vi.useFakeTimers();
    const promise = handleServe('/root', true);
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(200);
    }
    await promise;
    vi.useRealTimers();

    expect(spawn).toHaveBeenCalledWith('node', ['./daemon.ts'], {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore'],
      cwd: '/root',
    });
    expect(stdoutSpy).toHaveBeenCalledWith(
      'Daemon started on port 4000 (PID 456)\n',
    );
  });

  it('cleans stale state before starting', async () => {
    const { readDaemonState, isDaemonAlive, removeDaemonState } =
      await import('../server/daemon-state.js');
    const staleState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(staleState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(false);

    mockSearch.mockResolvedValueOnce({
      config: { daemon: './d.ts', runtime: 'node' },
      filepath: '/root/mm-client-cli.config.ts',
      isEmpty: false,
    });

    const { spawn } = await import('node:child_process');
    vi.mocked(spawn).mockReturnValue({
      stdio: 'inherit',
      on: vi.fn((event: string, handler: (code: number | null) => void) => {
        if (event === 'exit') {
          setTimeout(() => handler(0), 10);
        }
      }),
    } as any);

    const promise = handleServe('/root', false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await promise;

    expect(removeDaemonState).toHaveBeenCalledWith('/root');
  });
});

describe('handleStop', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('prints message and returns when no daemon state exists', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    await handleStop('/root', false);

    expect(stderrSpy).toHaveBeenCalledWith('No daemon is running.\n');
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('returns without error when no daemon state exists and --force is set', async () => {
    const { readDaemonState } = await import('../server/daemon-state.js');
    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    await handleStop('/root', true);

    expect(stderrSpy).toHaveBeenCalledWith('No daemon is running.\n');
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('sends cleanup, shuts down daemon, and prints confirmation when alive', async () => {
    const { readDaemonState, isDaemonAlive, removeDaemonState } =
      await import('../server/daemon-state.js');
    const killSpy = vi
      .spyOn(process, 'kill')
      .mockImplementation(vi.fn() as unknown as typeof process.kill);

    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: {} }),
    } as Response);

    await handleStop('/root', false);

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/cleanup',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(exitSpy).not.toHaveBeenCalled();
    expect(killSpy).toHaveBeenCalledWith(123, 'SIGTERM');
    expect(removeDaemonState).toHaveBeenCalledWith('/root');
    expect(stdoutSpy).toHaveBeenCalledTimes(1);
    expect(stdoutSpy).toHaveBeenCalledWith(
      'Daemon stopped (was PID 123 on port 3000).\n',
    );

    killSpy.mockRestore();
  });

  it('still shuts down when cleanup request throws', async () => {
    const { readDaemonState, isDaemonAlive, removeDaemonState } =
      await import('../server/daemon-state.js');
    const killSpy = vi
      .spyOn(process, 'kill')
      .mockImplementation(vi.fn() as unknown as typeof process.kill);

    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));

    await handleStop('/root', false);

    expect(exitSpy).not.toHaveBeenCalled();
    expect(killSpy).toHaveBeenCalledWith(123, 'SIGTERM');
    expect(removeDaemonState).toHaveBeenCalledWith('/root');
    expect(stdoutSpy).toHaveBeenCalledWith(
      'Daemon stopped (was PID 123 on port 3000).\n',
    );

    killSpy.mockRestore();
  });

  it('exits with error for stale state without --force', async () => {
    const { readDaemonState, isDaemonAlive } =
      await import('../server/daemon-state.js');

    const mockState = {
      port: 3000,
      pid: 99999,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(false);

    await expect(handleStop('/root', false)).rejects.toThrowError(
      'process.exit',
    );
    expectFailure(expect.stringContaining('mm stop --force'), 3);
  });

  it('removes stale state file with --force', async () => {
    const { readDaemonState, isDaemonAlive, removeDaemonState } =
      await import('../server/daemon-state.js');

    const mockState = {
      port: 3000,
      pid: 99999,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(false);

    await handleStop('/root', true);

    expect(removeDaemonState).toHaveBeenCalledWith('/root');
    expect(stdoutSpy).toHaveBeenCalledWith('Removed stale daemon state.\n');
    expect(exitSpy).not.toHaveBeenCalled();
  });
});

describe('autoStartDaemon', () => {
  it('returns existing daemon if one appeared after locking', async () => {
    const {
      acquireStartupLock,
      readDaemonState,
      isDaemonAlive,
      releaseStartupLock,
    } = await import('../server/daemon-state.js');

    vi.mocked(acquireStartupLock).mockResolvedValueOnce(true);

    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState).mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    const result = await autoStartDaemon('/root');

    expect(result).toStrictEqual(mockState);
    expect(releaseStartupLock).toHaveBeenCalledWith('/root');
  });

  it('spawns daemon when no existing daemon is found', async () => {
    const {
      acquireStartupLock,
      readDaemonState,
      isDaemonAlive,
      releaseStartupLock,
    } = await import('../server/daemon-state.js');
    const { spawn } = await import('node:child_process');

    vi.mocked(acquireStartupLock).mockResolvedValueOnce(true);
    vi.mocked(readDaemonState).mockResolvedValueOnce(null);

    mockSearch.mockResolvedValueOnce({
      config: { daemon: './daemon.ts', runtime: 'node' },
      filepath: '/root/mm-client-cli.config.ts',
      isEmpty: false,
    });

    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    vi.useFakeTimers();
    const promise = autoStartDaemon('/root');
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(200);
    }
    const result = await promise;
    vi.useRealTimers();

    expect(spawn).toHaveBeenCalledWith('node', ['./daemon.ts'], {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore'],
      cwd: '/root',
    });
    expect(releaseStartupLock).toHaveBeenCalledWith('/root');
    expect(result).toStrictEqual(mockState);
  });

  it('waits when lock is held by another process', async () => {
    const { acquireStartupLock, readDaemonState, isDaemonAlive } =
      await import('../server/daemon-state.js');

    vi.mocked(acquireStartupLock).mockResolvedValueOnce(false);

    const mockState = {
      port: 3000,
      pid: 123,
      nonce: 'abc',
      startedAt: '2024-01-01',
      subPorts: { anvil: 8545, fixture: 8546, mock: 8547 },
    };
    vi.mocked(readDaemonState)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(mockState);
    vi.mocked(isDaemonAlive).mockResolvedValueOnce(true);

    vi.useFakeTimers();
    const promise = autoStartDaemon('/root');
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(200);
    }
    const result = await promise;
    vi.useRealTimers();

    expect(result).toStrictEqual(mockState);
  });
});
