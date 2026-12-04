import { randomBytes } from 'node:crypto';

import { toConsoleRecord } from './console-source.js';
import { MAX_RECORDED_TEXT_LENGTH, redactText } from './redact.js';
import type { SessionEventSource, SessionEvents } from './session-events.js';
import type {
  CdpEventTarget,
  CdpSubscription,
} from '../platform/cdp-manager.js';
import type { HermesEventClient } from '../platform/types.js';
import type {
  ConsoleRecord,
  EventRecordTarget,
} from '../tools/types/events.js';
import { extractErrorMessage } from '../utils';

const HERMES_CALL_TIMEOUT_MS = 5_000;
const HOOK_RETRY_MS = 500;
const HOOK_INSTALL_TIMEOUT_MS = 60_000;
const UNCAUGHT_JOIN_MS = 5_000;
const MAX_JOIN_ENTRIES = 20;

/**
 * Console events after which the source releases the console object group:
 * Hermes keeps every object argument of a console call until then.
 */
const RELEASE_OBJECTS_EVERY = 200;

const MAX_HOOK_TEXT_LENGTH = MAX_RECORDED_TEXT_LENGTH * 4;

const PLACEHOLDER_TARGET: CdpEventTarget = {
  kind: 'page',
  targetId: '',
  url: '',
};

/**
 * Builds the script that wraps the `ErrorUtils` global handler of the current
 * JS context. The wrapper sends `{ fatal, text }` of each error once to every
 * binding listed in `globalThis.__mmLogsHookV1`, then calls the previous
 * handler with the same `this` and arguments and returns its result, so the
 * app's handling does not change. When the app replaced the wrapper, the new
 * handler is wrapped in turn.
 *
 * @param bindingName - The binding of this session.
 * @returns The script, evaluating to `installed`, `present` or `not-ready`.
 */
export function hookScript(bindingName: string): string {
  return `(function () {
  var g = globalThis;
  var utils = g.ErrorUtils;
  if (typeof g.__r !== 'function' || !utils || typeof utils.getGlobalHandler !== 'function') return 'not-ready';
  var current = utils.getGlobalHandler();
  if (typeof current !== 'function') return 'not-ready';
  var state = g.__mmLogsHookV1;
  if (!state) {
    state = { bindings: [], seen: new WeakSet() };
    g.__mmLogsHookV1 = state;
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
 * Records console messages and uncaught errors of the app's Hermes runtime
 * (mobile) through the session's persistent Hermes client.
 */
export class HermesConsoleSource implements SessionEventSource<HermesEventClient> {
  readonly #bindingName = `__mmLogs_${randomBytes(6).toString('hex')}`;

  #enabling = 0;

  #hookGeneration = 0;

  #consoleEvents = 0;

  #target: EventRecordTarget = { kind: 'hermes', id: '', url: '' };

  readonly #recent: { head: string; at: number; record?: ConsoleRecord }[] = [];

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
    let connecting = true;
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
      if (
        active &&
        !connecting &&
        (event.reason === 'connect' || event.reason === 'reconnect')
      ) {
        this.#target = { kind: 'hermes', id: event.target.id ?? '', url: '' };
        this.#enable(client, events);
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

    let connected;
    try {
      connected = await client.connect({
        timeoutMs: HERMES_CALL_TIMEOUT_MS,
      });
    } finally {
      connecting = false;
    }
    if (!active) {
      return { unsubscribe };
    }
    if (!connected.ok) {
      events.reportError(
        new Error(
          `Hermes connect failed: [${connected.code}] ${connected.message}`,
        ),
      );
      return { unsubscribe };
    }
    this.#target = { kind: 'hermes', id: connected.target.id ?? '', url: '' };
    this.#enable(client, events);
    return { unsubscribe };
  }

  /**
   * Adds the binding, enables `Runtime` and installs the hook, retrying a
   * failure until the deadline.
   *
   * @param client - The Hermes client.
   * @param events - The session's events.
   */
  #enable(
    client: HermesEventClient,
    events: SessionEvents<HermesEventClient>,
  ): void {
    this.#installHook(client, events, true);
  }

  /**
   * Adds the binding and enables `Runtime` on the current socket.
   *
   * @param client - The Hermes client.
   */
  async #enableRuntime(client: HermesEventClient): Promise<void> {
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
  }

  /**
   * Installs the hook in the current JS context, retrying until the bundle
   * runs. With `enable`, adds the binding and enables `Runtime` first.
   *
   * @param client - The Hermes client.
   * @param events - The session's events.
   * @param enable - Whether to enable `Runtime` before evaluating the hook.
   */
  #installHook(
    client: HermesEventClient,
    events: SessionEvents<HermesEventClient>,
    enable = false,
  ): void {
    this.#hookGeneration += 1;
    const generation = this.#hookGeneration;
    const deadline = Date.now() + HOOK_INSTALL_TIMEOUT_MS;
    const expression = hookScript(this.#bindingName);
    (async (): Promise<void> => {
      let last = 'not-ready';
      let enabled = !enable;
      while (generation === this.#hookGeneration) {
        if (enabled) {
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
        } else {
          try {
            await this.#enableRuntime(client);
            enabled = true;
            continue;
          } catch (error) {
            last = extractErrorMessage(error);
          }
        }
        if (Date.now() >= deadline) {
          if (generation === this.#hookGeneration) {
            events.reportError(
              new Error(
                enabled ? `uncaught-error hook not installed: ${last}` : last,
              ),
            );
          }
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, HOOK_RETRY_MS));
      }
    })().catch(events.reportError);
  }

  /**
   * Records a `Runtime.consoleAPICalled` event, dropping replays and synthetic
   * `#InstanceAgent` messages.
   *
   * @param client - The Hermes client.
   * @param events - The session's events.
   * @param params - Event parameters.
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
    const now = Date.now();
    const built = toConsoleRecord({
      target: PLACEHOLDER_TARGET,
      method: 'Runtime.consoleAPICalled',
      params: (params ?? {}) as Record<string, unknown>,
      t: now,
    });
    if (built === undefined) {
      return;
    }
    const record = { ...built.record, target: this.#target };
    const head = record.level === 'error' ? firstLine(record.text) : undefined;
    if (head !== undefined && this.#takeRecent(head, now)) {
      return;
    }
    if (!events.config.consoleLevels.includes(record.level)) {
      return;
    }
    const stored = events.buffer.append<ConsoleRecord>('console', record);
    if (head !== undefined) {
      this.#recent.push({ head, at: now, record: stored });
      this.#recent.splice(0, this.#recent.length - MAX_JOIN_ENTRIES);
    }
  }

  /**
   * Records an uncaught error the hook reported, or marks its console record.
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
    const match = this.#takeRecent(head, now, text);
    if (match?.record) {
      match.record.uncaught = true;
      if (report.fatal) {
        match.record.fatal = true;
      }
      return;
    }
    if (events.config.consoleLevels.includes('error')) {
      events.buffer.append<ConsoleRecord>('console', {
        t: now,
        target: this.#target,
        level: 'error',
        text,
        uncaught: true,
        ...(report.fatal ? { fatal: true as const } : {}),
      });
    }
    this.#recent.push({ head, at: now });
    this.#recent.splice(0, this.#recent.length - MAX_JOIN_ENTRIES);
  }

  /**
   * Takes the newest matching entry within the join window.
   *
   * @param head - First line of the error text.
   * @param now - Current epoch ms.
   * @param text - Full error text when matching a console record; omit to match a hook report.
   * @returns The matched entry, or undefined.
   */
  #takeRecent(
    head: string,
    now: number,
    text?: string,
  ): { head: string; at: number; record?: ConsoleRecord } | undefined {
    for (let index = this.#recent.length - 1; index >= 0; index -= 1) {
      const entry = this.#recent[index];
      if (
        entry.head === head &&
        now - entry.at <= UNCAUGHT_JOIN_MS &&
        (text === undefined
          ? entry.record === undefined
          : entry.record?.text === text)
      ) {
        this.#recent.splice(index, 1);
        return entry;
      }
    }
    return undefined;
  }
}
