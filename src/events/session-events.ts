import type { BrowserContext } from '@playwright/test';

import { ConsoleSource, DEFAULT_CONSOLE_LEVELS } from './console-source.js';
import { EventBuffer } from './event-buffer.js';
import { HermesConsoleSource } from './hermes-console-source.js';
import { NetworkSource } from './network-source.js';
import { redactText, truncateText } from './redact.js';
import type { CdpManager, CdpSubscription } from '../platform/cdp-manager.js';
import { getCdpManager } from '../platform/cdp-manager.js';
import type { HermesEventClient, IPlatformDriver } from '../platform/types.js';
import type { ISessionManager } from '../server/session-manager.js';
import type { EventConfig, NetworkStats } from '../tools/types/events.js';
import { debugWarn, extractErrorMessage } from '../utils';

/**
 * How long a call waits for the sources to start. Each attach step of the
 * CDP manager is bounded already; this caps the wait as a whole, so a call
 * never hangs on a start that is still running. The start keeps going.
 */
export const SESSION_EVENTS_START_WAIT_MS = 5_000;

/** Longest capture error text kept in the buffer summary. */
const MAX_CAPTURE_ERROR_LENGTH = 300;

/**
 * A producer of event records: it listens to CDP events of the session's
 * connection (the CDP manager of a browser session, the Hermes client of a
 * mobile session) and writes records into the session buffer.
 */
export type SessionEventSource<Connection = CdpManager> = {
  /**
   * Starts listening. Called once per connection of the session.
   *
   * @param connection - The session's connection.
   * @param events - The session's events.
   * @returns The subscription to end when the session stops.
   */
  start(
    connection: Connection,
    events: SessionEvents<Connection>,
  ): Promise<CdpSubscription>;
};

/**
 * The event buffer and event sources of one session.
 */
export class SessionEvents<Connection = CdpManager> {
  readonly buffer = new EventBuffer();

  /** What the sources record. Sources read it for each event. */
  config: EventConfig = {
    consoleLevels: [...DEFAULT_CONSOLE_LEVELS],
    rpcErrors: false,
  };

  /** Counters of the network source. */
  readonly networkStats: NetworkStats = {
    pending: 0,
    ignored: 0,
    rpcErrorsSkipped: 0,
  };

  readonly #connect: () => Connection | Promise<Connection>;

  readonly #sources: SessionEventSource<Connection>[];

  #connection: Connection | undefined;

  #starting: Promise<void> | undefined;

  #subscriptions: CdpSubscription[] = [];

  /** Sources of the current connection that have not started. */
  #failed: SessionEventSource<Connection>[] = [];

  /**
   * @param connect - Returns the session's current connection.
   * @param sources - The sources that fill the buffer.
   */
  constructor(
    connect: () => Connection | Promise<Connection>,
    sources: SessionEventSource<Connection>[],
  ) {
    this.#connect = connect;
    this.#sources = sources;
  }

  /**
   * Records an error of an event source: it is counted in the buffer
   * summary (`captureErrors`, `lastCaptureError`) and written to the debug
   * log. Sources pass it as the `onError` of their CDP subscription. Never
   * throws.
   *
   * @param error - The error.
   */
  readonly reportError = (error: unknown): void => {
    try {
      debugWarn('session-events.source', error);
      this.buffer.noteCaptureError(
        truncateText(
          redactText(extractErrorMessage(error)),
          MAX_CAPTURE_ERROR_LENGTH,
        ),
      );
    } catch {
      // Error reporting must never break event dispatch.
    }
  };

  /**
   * Starts every source, once per connection. Safe to call often: a call
   * while the sources run does nothing. When the connection was replaced (a
   * CDP manager disposed and created again, a new Hermes client), the
   * sources start on the new one.
   * Failures are recorded (see {@link reportError}), never thrown: events
   * are best-effort.
   *
   * Waits at most {@link SESSION_EVENTS_START_WAIT_MS} for a start in
   * progress, so a caller (`mm launch`, `mm logs`, …) never hangs on a
   * target that does not answer; the start keeps going.
   */
  async ensureStarted(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.#start(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SESSION_EVENTS_START_WAIT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  /**
   * Starts every source once per connection, or returns the start in
   * progress. A source that failed to start is started again by the next
   * call.
   *
   * @returns Settles when the sources started. Never rejects.
   */
  async #start(): Promise<void> {
    let connection: Connection;
    try {
      connection = await this.#connect();
    } catch (error) {
      this.reportError(error);
      return;
    }
    if (connection === this.#connection) {
      const current = this.#starting;
      await current;
      if (this.#starting !== current) {
        await this.#starting;
        return;
      }
      if (this.#failed.length === 0 || this.#connection !== connection) {
        return;
      }
    } else {
      this.#connection = connection;
      this.#failed = this.#sources;
    }
    const previous = this.#subscriptions;
    const sources = this.#failed;
    const restart = sources === this.#sources;
    this.#failed = [];
    if (restart) {
      this.#subscriptions = [];
    }
    const starting = (async (): Promise<void> => {
      if (restart) {
        await Promise.all(
          previous.map(async (subscription) =>
            subscription.unsubscribe().catch(() => undefined),
          ),
        );
      }
      const results = await Promise.allSettled(
        sources.map(async (source) => source.start(connection, this)),
      );
      const failed: SessionEventSource<Connection>[] = [];
      const started = results.flatMap((result, index) => {
        if (result.status === 'fulfilled') {
          return [result.value];
        }
        failed.push(sources[index]);
        this.reportError(result.reason);
        return [];
      });
      if (this.#connection !== connection) {
        // The connection was replaced while the sources started: these
        // subscriptions belong to the old one, not to this session.
        await Promise.all(
          started.map(async (subscription) =>
            subscription.unsubscribe().catch(() => undefined),
          ),
        );
        return;
      }
      this.#subscriptions.push(...started);
      this.#failed.push(...failed);
    })();
    this.#starting = starting;
    await starting;
  }
}

const sessions = new WeakMap<BrowserContext, SessionEvents>();

const mobileSessions = new WeakMap<
  IPlatformDriver,
  SessionEvents<HermesEventClient>
>();

/**
 * Returns the events of a browser session, creating them (and a new buffer
 * with a new `startedAt`) on first use. A relaunched session has a new
 * browser context, so it gets a new buffer.
 *
 * @param context - The browser context of the session.
 * @returns Its events.
 */
export function getSessionEvents(context: BrowserContext): SessionEvents {
  let events = sessions.get(context);
  if (!events) {
    events = new SessionEvents(
      () => getCdpManager(context),
      [new ConsoleSource(), new NetworkSource()],
    );
    sessions.set(context, events);
  }
  return events;
}

/**
 * Returns the events of the active session: those of its mobile driver (the
 * app's Hermes runtime) on iOS and Android, else those of its browser
 * context. A relaunched session has a new driver or browser context, so it
 * gets a new buffer.
 *
 * @param sessionManager - The session manager.
 * @returns The session's events.
 */
export function getActiveSessionEvents(
  sessionManager: ISessionManager,
): SessionEvents<CdpManager> | SessionEvents<HermesEventClient> {
  const driver = sessionManager.getPlatformDriver?.();
  if (driver === undefined || driver.getPlatform() === 'browser') {
    return getSessionEvents(sessionManager.getContext());
  }
  let events = mobileSessions.get(driver);
  if (!events) {
    events = new SessionEvents<HermesEventClient>(async () => {
      const client = await driver.getHermesEventClient?.();
      if (client === undefined) {
        throw new Error('No Hermes client for the session target');
      }
      // Reconnects a client whose reconnect loop gave up; the source
      // enables again on its `contextCreated` (`reconnect`).
      client
        .connect({ timeoutMs: SESSION_EVENTS_START_WAIT_MS })
        .catch(() => undefined);
      return client;
    }, [new HermesConsoleSource()]);
    mobileSessions.set(driver, events);
  }
  return events;
}
