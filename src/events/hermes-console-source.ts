import { randomBytes } from 'node:crypto';

import type { ConsoleEvent } from './console-source.js';
import { ConsoleRecorder, toConsoleRecord } from './console-source.js';
import type { RecordSourceTarget } from './read-options.js';
import { redactText } from './redact.js';
import type { SessionEventSource, SessionEvents } from './session-events.js';
import type { CdpSubscription } from '../platform/cdp-manager.js';
import type { HermesEventClient } from '../platform/types.js';
import type { ConsoleRecord } from '../tools/types/events.js';

/** Timeout of each CDP call of the source. */
const HERMES_CALL_TIMEOUT_MS = 5_000;

/** Pause between two attempts to install the uncaught-error hook. */
const HOOK_RETRY_MS = 500;

/**
 * How long the source tries to install the hook after a new JS context. The
 * app's bundle must have run first: about 4 s on Android and 14 s on iOS dev
 * builds.
 */
const HOOK_INSTALL_TIMEOUT_MS = 60_000;

/** How long an uncaught error and its console message are matched. */
const UNCAUGHT_JOIN_MS = 5_000;

/** Recent records and reports kept for the match. */
const MAX_JOIN_ENTRIES = 20;

/**
 * Console events after which the source releases the console object group:
 * Hermes keeps every object argument of a console call until then.
 */
const RELEASE_OBJECTS_EVERY = 200;

/** Longest error text the hook sends. */
const MAX_HOOK_TEXT_LENGTH = 8_000;

/**
 * Builds the script that wraps the `ErrorUtils` global handler of the current
 * JS context. The wrapper sends `{ fatal, text }` of each error once to every
 * binding listed in `globalThis.__mmLogsHook`, then calls the previous
 * handler with the same `this` and arguments and returns its result, so the
 * app's handling (red box, LogBox, crash) does not change. It reads nothing
 * else and changes no other app state. When the app replaced the wrapper, the
 * new handler is wrapped in turn.
 *
 * @param bindingName - The binding of this session.
 * @returns The script. It evaluates to `installed`, `present` (the wrapper
 * is the global handler already; the binding is added) or `not-ready` (the
 * app's bundle has not run yet).
 */
export function hookScript(bindingName: string): string {
  return `(function () {
  var g = globalThis;
  var utils = g.ErrorUtils;
  if (typeof g.__r !== 'function' || !utils || typeof utils.getGlobalHandler !== 'function') return 'not-ready';
  var current = utils.getGlobalHandler();
  if (typeof current !== 'function') return 'not-ready';
  var state = g.__mmLogsHook;
  if (!state) {
    state = { bindings: [], seen: new WeakSet() };
    g.__mmLogsHook = state;
  }
  if (state.bindings.indexOf(${JSON.stringify(bindingName)}) < 0) state.bindings.push(${JSON.stringify(bindingName)});
  if (current === state.hook) return 'present';
  var hook = function (error, isFatal) {
    try {
      var isObject = error !== null && (typeof error === 'object' || typeof error === 'function');
      if (!isObject || !state.seen.has(error)) {
        if (isObject) state.seen.add(error);
        var text = isObject
          ? (typeof error.stack === 'string' && error.stack) || String(error.name) + ': ' + String(error.message)
          : String(error);
        var payload = JSON.stringify({ fatal: isFatal === true, text: text.slice(0, ${MAX_HOOK_TEXT_LENGTH}) });
        for (var i = 0; i < state.bindings.length; i++) {
          var binding = g[state.bindings[i]];
          if (typeof binding === 'function') binding(payload);
        }
      }
    } catch (ignored) {}
    return current.apply(this, arguments);
  };
  state.hook = hook;
  utils.setGlobalHandler(hook);
  return 'installed';
})()`;
}

/**
 * Returns the first line of a text.
 *
 * @param text - The text.
 * @returns Its first line.
 */
function firstLine(text: string): string {
  const end = text.indexOf('\n');
  return end === -1 ? text : text.slice(0, end);
}

/**
 * Reads the hook payload of a `Runtime.bindingCalled` event.
 *
 * @param payload - The binding payload.
 * @returns The report, or undefined when the payload is not one.
 */
function parseHookPayload(
  payload: unknown,
): { fatal: boolean; text: string } | undefined {
  if (typeof payload !== 'string') {
    return undefined;
  }
  try {
    const parsed = JSON.parse(payload) as { fatal?: unknown; text?: unknown };
    if (typeof parsed.text !== 'string') {
      return undefined;
    }
    return { fatal: parsed.fatal === true, text: parsed.text };
  } catch {
    return undefined;
  }
}

/**
 * Records the console messages of the app's Hermes runtime (mobile), at the
 * levels in the session config, through the session's persistent Hermes
 * client.
 *
 * `Runtime.exceptionThrown` never fires on Hermes: an uncaught error only
 * arrives as the `console.error` that React Native logs for it. To mark it
 * `uncaught` (and `fatal`, when it shows the red box), the source installs an
 * observe-only wrapper of the `ErrorUtils` global handler ({@link hookScript})
 * that reports through a binding of this session, again after each JS reload.
 *
 * `Runtime.enable` replays the messages Hermes kept before its response:
 * those are dropped.
 */
export class HermesConsoleSource implements SessionEventSource<HermesEventClient> {
  readonly #recorder = new ConsoleRecorder();

  readonly #bindingName = `__mmLogs_${randomBytes(6).toString('hex')}`;

  /** `Runtime.enable` calls without a response yet. */
  #enabling = 0;

  /** Bumped to stop a running hook install. */
  #hookGeneration = 0;

  #consoleEvents = 0;

  #target: RecordSourceTarget = { kind: 'hermes', targetId: '', url: '' };

  /** Recent error records, to mark the one an uncaught error logged. */
  readonly #recentErrors: { record: ConsoleRecord; at: number }[] = [];

  /** Recent uncaught errors recorded from the hook, to drop their console message. */
  readonly #recentUncaught: { head: string; at: number }[] = [];

  /**
   * @param client - The session's persistent Hermes client.
   * @param events - The session's events.
   * @returns The subscription.
   */
  async start(
    client: HermesEventClient,
    events: SessionEvents<HermesEventClient>,
  ): Promise<CdpSubscription> {
    let active = true;
    const onConsole = (event: { params: unknown }): void => {
      if (active) {
        this.#onConsole(client, events, event.params);
      }
    };
    const onBinding = (event: { params: unknown }): void => {
      const params = event.params as { name?: unknown; payload?: unknown };
      if (active && params?.name === this.#bindingName) {
        this.#onUncaught(events, params.payload);
      }
    };
    const onExecutionContext = (): void => {
      // The context of the source's own `Runtime.enable` is not a reload.
      if (active && this.#enabling === 0) {
        this.#installHook(client, events);
      }
    };
    const onContextCreated = (event: {
      reason: string;
      target: { id?: string };
    }): void => {
      if (active && event.reason === 'reconnect') {
        this.#setTarget(event.target);
        this.#enable(client, events).catch(events.reportError);
      }
    };
    const onDisconnected = (event: { reason: string }): void => {
      if (active) {
        events.reportError(
          new Error(`Hermes connection lost: ${event.reason}`),
        );
      }
    };
    const onReconnectFailed = (event: {
      code: string;
      message: string;
    }): void => {
      if (active) {
        events.reportError(
          new Error(
            `Hermes reconnect failed: [${event.code}] ${event.message}`,
          ),
        );
      }
    };
    const listeners: [string, (payload: never) => void][] = [
      ['Runtime.consoleAPICalled', onConsole],
      ['Runtime.bindingCalled', onBinding],
      ['Runtime.executionContextCreated', onExecutionContext],
      ['contextCreated', onContextCreated],
      ['disconnected', onDisconnected],
      ['reconnectFailed', onReconnectFailed],
    ];
    const on = client.on.bind(client) as (
      name: string,
      listener: (payload: never) => void,
    ) => void;
    const off = client.off.bind(client) as typeof on;
    const unsubscribe = async (): Promise<void> => {
      active = false;
      this.#hookGeneration += 1;
      for (const [name, listener] of listeners) {
        off(name, listener);
      }
    };
    for (const [name, listener] of listeners) {
      on(name, listener);
    }

    try {
      const connected = await client.connect({
        timeoutMs: HERMES_CALL_TIMEOUT_MS,
      });
      if (!connected.ok) {
        throw new Error(
          `Hermes connect failed: [${connected.code}] ${connected.message}`,
        );
      }
      this.#setTarget(connected.target);
      await this.#enable(client, events);
    } catch (error) {
      await unsubscribe();
      throw error;
    }
    return { unsubscribe };
  }

  /**
   * Keeps the Metro target ID of the connection for the records.
   *
   * @param target - The connected target.
   * @param target.id - Metro's target ID.
   */
  #setTarget(target: { id?: string }): void {
    this.#target = { kind: 'hermes', targetId: target.id ?? '', url: '' };
  }

  /**
   * Adds the binding and enables `Runtime` on the current socket, then
   * installs the hook. Console messages that arrive before the
   * `Runtime.enable` response are replays and are dropped.
   *
   * @param client - The Hermes client.
   * @param events - The session's events.
   */
  async #enable(
    client: HermesEventClient,
    events: SessionEvents<HermesEventClient>,
  ): Promise<void> {
    this.#enabling += 1;
    try {
      const bound = await client.send(
        'Runtime.addBinding',
        { name: this.#bindingName },
        { timeoutMs: HERMES_CALL_TIMEOUT_MS },
      );
      if (!bound.ok) {
        throw new Error(
          `Runtime.addBinding failed: [${bound.code}] ${bound.message}`,
        );
      }
      const enabled = await client.send('Runtime.enable', undefined, {
        timeoutMs: HERMES_CALL_TIMEOUT_MS,
      });
      if (!enabled.ok) {
        throw new Error(
          `Runtime.enable failed: [${enabled.code}] ${enabled.message}`,
        );
      }
    } finally {
      this.#enabling -= 1;
    }
    this.#installHook(client, events);
  }

  /**
   * Installs the hook in the current JS context, retrying until the app's
   * bundle has run. A newer install, or the end of the subscription, stops
   * this one. Never rejects: a hook that cannot be installed is a capture
   * error.
   *
   * @param client - The Hermes client.
   * @param events - The session's events.
   */
  #installHook(
    client: HermesEventClient,
    events: SessionEvents<HermesEventClient>,
  ): void {
    this.#hookGeneration += 1;
    const generation = this.#hookGeneration;
    const deadline = Date.now() + HOOK_INSTALL_TIMEOUT_MS;
    const expression = hookScript(this.#bindingName);
    (async (): Promise<void> => {
      let last = 'not-ready';
      while (generation === this.#hookGeneration) {
        const outcome = await client.send(
          'Runtime.evaluate',
          { expression, returnByValue: true },
          { timeoutMs: HERMES_CALL_TIMEOUT_MS },
        );
        if (outcome.ok) {
          const value = (outcome.result as { result?: { value?: unknown } })
            ?.result?.value;
          if (value === 'installed' || value === 'present') {
            return;
          }
          last = typeof value === 'string' ? value : 'no result';
        } else {
          last = `[${outcome.code}] ${outcome.message}`;
        }
        if (Date.now() >= deadline) {
          if (generation === this.#hookGeneration) {
            events.reportError(
              new Error(`uncaught-error hook not installed: ${last}`),
            );
          }
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, HOOK_RETRY_MS));
      }
    })().catch(events.reportError);
  }

  /**
   * Records one console message, unless it is a replay, a synthetic message
   * of the React Native backend, or the console message of an uncaught error
   * the hook recorded already.
   *
   * @param client - The Hermes client.
   * @param events - The session's events.
   * @param params - The `Runtime.consoleAPICalled` parameters.
   */
  #onConsole(
    client: HermesEventClient,
    events: SessionEvents<HermesEventClient>,
    params: unknown,
  ): void {
    this.#consoleEvents += 1;
    if (this.#consoleEvents % RELEASE_OBJECTS_EVERY === 0) {
      client
        .send(
          'Runtime.releaseObjectGroup',
          { objectGroup: 'ConsoleObjectGroup' },
          { timeoutMs: HERMES_CALL_TIMEOUT_MS },
        )
        .catch(() => undefined);
    }
    const context = (params as { context?: unknown } | undefined)?.context;
    if (
      this.#enabling > 0 ||
      (typeof context === 'string' && context.endsWith('#InstanceAgent'))
    ) {
      return;
    }
    const event: ConsoleEvent = {
      target: this.#target,
      method: 'Runtime.consoleAPICalled',
      params: (params ?? {}) as Record<string, unknown>,
      t: Date.now(),
    };
    const built = toConsoleRecord(event);
    const now = Date.now();
    if (built?.record.level === 'error') {
      const head = firstLine(built.record.text);
      const index = this.#recentUncaught.findIndex(
        (entry) => entry.head === head && now - entry.at <= UNCAUGHT_JOIN_MS,
      );
      if (index !== -1) {
        this.#recentUncaught.splice(index, 1);
        return;
      }
    }
    // Device timestamps are not compared with the daemon clock: replays are
    // dropped by the `Runtime.enable` boundary instead.
    const stored = this.#recorder.add(built, events, 0);
    if (stored?.level === 'error') {
      this.#recentErrors.push({ record: stored, at: now });
      this.#recentErrors.splice(
        0,
        this.#recentErrors.length - MAX_JOIN_ENTRIES,
      );
    }
  }

  /**
   * Records an uncaught error the hook reported. When its console message
   * was recorded already, that record is marked instead.
   *
   * @param events - The session's events.
   * @param payload - The binding payload.
   */
  #onUncaught(
    events: SessionEvents<HermesEventClient>,
    payload: unknown,
  ): void {
    const report = parseHookPayload(payload);
    if (report === undefined) {
      return;
    }
    const text = redactText(report.text);
    const head = firstLine(text);
    const now = Date.now();
    const index = this.#recentErrors.findIndex(
      (entry) =>
        entry.record.uncaught === undefined &&
        firstLine(entry.record.text) === head &&
        now - entry.at <= UNCAUGHT_JOIN_MS,
    );
    if (index !== -1) {
      const [{ record }] = this.#recentErrors.splice(index, 1);
      record.uncaught = true;
      if (report.fatal) {
        record.fatal = true;
      }
      return;
    }
    this.#recorder.add(
      {
        record: {
          t: now,
          target: { kind: 'hermes', id: this.#target.targetId, url: '' },
          level: 'error',
          text,
          uncaught: true,
          ...(report.fatal ? { fatal: true as const } : {}),
        },
      },
      events,
      0,
    );
    this.#recentUncaught.push({ head, at: now });
    this.#recentUncaught.splice(
      0,
      this.#recentUncaught.length - MAX_JOIN_ENTRIES,
    );
  }
}
