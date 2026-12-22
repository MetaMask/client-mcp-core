import type {
  DeviceBackend,
  ElementQuery,
  HermesClient,
  HermesSession,
  HermesSessionResolved,
  HermesTarget,
  ScrollToElementResult,
  SnapshotResult,
  UIElement,
} from '@metamask/device-mcp';
import * as fs from 'node:fs/promises';

import type { DeviceMcpRuntime } from './device-mcp-runtime.js';
import { loadDeviceMcp } from './device-mcp-runtime.js';
import {
  filterAppHierarchy,
  pruneLayoutOnly,
  viewportFromHierarchy,
} from './mobile-hierarchy.js';
import type { Viewport } from './mobile-hierarchy.js';
import type {
  AccessibilityTree,
  IPlatformDriver,
  HermesDefaults,
  HermesEventClient,
  TargetType,
  ClickActionResult,
  ClickOptions,
  TypeActionResult,
  TypeOptions,
  GetTextActionResult,
  PlatformScreenshotOptions,
  PlatformType,
  ScreenCapture,
  ScrollToElementOutcome,
  WaitGoneOutcome,
  WithinScope,
} from './types.js';
import type {
  ScreenshotResult,
  ExtensionState,
} from '../capabilities/types.js';
import { TargetStillPresentError } from '../tools/error-classification.js';
import type { TestIdItem, A11yNodeTrimmed } from '../tools/types/discovery.js';
import { ErrorCodes } from '../tools/types/errors.js';
import type {
  CdpInput,
  DeviceButtonName,
  HermesTargetsInput,
} from '../tools/types/tool-inputs.js';
import type {
  CdpOutcome,
  ElementLocatorInfo,
  HermesTargetInfo,
  HermesTargetsResult,
} from '../tools/types/tool-outputs.js';
import {
  MISSING_TARGET_WAIT_MS,
  OBSERVATION_TESTID_LIMIT,
} from '../tools/utils/constants.js';

const DEFAULT_BUNDLE_ID = 'io.metamask';
const APPIUM_STATE_RUNNING_IN_FOREGROUND = '4';
const HERMES_DISCOVERY_TIMEOUT_MS = 10_000;
// The poll interval of device-mcp's `waitForElement`.
const GONE_POLL_INTERVAL_MS = 500;
const HERMES_MULTIPLE_DEVICES_CODE = 'HERMES_MULTIPLE_DEVICES';
// device-mcp returns this code for its destructive-method blocklist
// (Runtime.terminateExecution, Inspector.detached); mirror it to MM_CDP_BLOCKED
// so the agent-facing contract matches the browser driver.
const HERMES_BLOCKED_METHOD_CODE = 'HERMES_BLOCKED_METHOD';
// device-mcp returns this code for the WebView destructive-method blocklist
// (Browser.close, Target.closeTarget, etc.); mirror it to MM_CDP_BLOCKED so the
// agent-facing contract matches the browser and Hermes drivers.
const WEBVIEW_BLOCKED_METHOD_CODE = 'WEBVIEW_BLOCKED_METHOD';

/**
 * A mobile ref that the tool cannot use. Nothing was sent to the device.
 * Without a `hint`, the CLI prints the default hint of the code.
 */
export class MobileRefError extends Error {
  readonly code = ErrorCodes.MM_TARGET_NOT_FOUND;

  readonly hint: string | undefined;

  /**
   * @param message - What is wrong with the ref.
   * @param hint - What to do instead.
   */
  constructor(message: string, hint?: string) {
    super(message);
    this.name = 'MobileRefError';
    this.hint = hint;
  }
}

/** The target of a `click` or `type` did not appear in time. Nothing was tapped. */
export class MobileTargetNotFoundError extends Error {
  readonly code = ErrorCodes.MM_TARGET_NOT_FOUND;

  readonly hint =
    'Run `mm describe-screen`; pass `--timeout <ms>` to wait for a target that appears later.';

  /**
   * @param target - The target, as `<type>:<value>`.
   * @param waitMs - How long the driver waited for it.
   */
  constructor(target: string, waitMs: number) {
    super(
      `Target ${target} is not on the screen after ${waitMs} ms. Nothing was tapped.`,
    );
    this.name = 'MobileTargetNotFoundError';
  }
}

/** Options of `MobilePlatformDriver`. */
export type MobilePlatformDriverOptions = {
  /**
   * Remove the Expo DevLauncher "Tools" button of development builds from
   * the accessibility tree and the test IDs. Default true.
   */
  excludeDevOverlay?: boolean;
  /**
   * Metro inspector proxy port kept for this session. `cdp` and
   * `hermes-targets` use it instead of falling back to another port, unless
   * the call passes its own `metroPort`. Default: `HERMES_METRO_PORT`, else
   * 8081.
   */
  metroPort?: number;
  /** Device the session runs on. Informational: reported by `hermes-targets`. */
  deviceId?: string;
  /**
   * Hermes app bundle identifier of the session. Default: `HERMES_APP_ID`,
   * else the device-mcp platform default (`io.metamask.MetaMask` on iOS,
   * `io.metamask` on Android).
   */
  appId?: string;
};

/**
 * Platform driver for mobile devices backed by @metamask/device-mcp.
 * Wraps DeviceBackend behind the IPlatformDriver interface so the
 * tool layer can interact with iOS/Android devices using the same
 * API it uses for Playwright browser sessions.
 */
export class MobilePlatformDriver implements IPlatformDriver {
  readonly #backend: DeviceBackend;

  readonly #bundleId: string;

  // Scoped to this driver instance rather than the process-wide
  // getHermesSession() singleton so the pinned Hermes deviceId cannot leak
  // across mobile sessions (e.g. a relaunch against a different simulator).
  // Created on first use, because device-mcp is loaded on first use.
  #hermesSession: HermesSession | undefined;

  // One persistent connection per session target (Metro port + app id),
  // created on the first Hermes cdp call that uses the session target. A call
  // with a different port or app id takes the one-shot path instead, so this
  // client is never retargeted. Created on first use (device-mcp is loaded
  // lazily), so releasing it in dispose() must tolerate it being absent.
  #hermesClient: HermesClient | undefined;

  // Session defaults kept from the launch (or the driver options). Undefined
  // leaves the choice to device-mcp: env `HERMES_METRO_PORT` /
  // `HERMES_APP_ID`, else the platform default.
  #metroPort: number | undefined;

  #appId: string | undefined;

  // Informational: the device this session runs on, shown by hermes-targets.
  #deviceId: string | undefined;

  readonly #excludeDevOverlay: boolean;

  #windowSize: Viewport | undefined;

  #disposing: Promise<void> | undefined;

  /**
   * @param backend - The device-mcp backend to delegate to.
   * @param bundleId - The app bundle ID for getAppState calls.
   * @param options - Driver options.
   * @param options.excludeDevOverlay - Remove the Expo DevLauncher "Tools"
   * button of development builds from the accessibility tree and the test
   * IDs (default true). Android System UI (status bar, navigation bar) is
   * always removed.
   * @param options.metroPort - Metro inspector proxy port of the session.
   * @param options.deviceId - Device of the session (informational).
   * @param options.appId - Hermes app bundle identifier of the session.
   */
  constructor(
    backend: DeviceBackend,
    bundleId: string = DEFAULT_BUNDLE_ID,
    options: MobilePlatformDriverOptions = {},
  ) {
    this.#backend = backend;
    this.#bundleId = bundleId;
    this.#excludeDevOverlay = options.excludeDevOverlay ?? true;
    this.#metroPort = options.metroPort;
    this.#appId = options.appId;
    this.#deviceId = options.deviceId;
  }

  /**
   * Keeps the session defaults the launch resolved, so later `cdp` and
   * `hermes-targets` calls use the same Metro port and device. A changed
   * session target drops the persistent client; the next call creates one for
   * the new target instead of retargeting the old connection.
   *
   * @param defaults - The defaults to keep. Absent fields are left unchanged.
   */
  setHermesDefaults(defaults: HermesDefaults): void {
    const previousPort = this.#metroPort;
    const previousAppId = this.#appId;
    this.#metroPort = defaults.metroPort ?? this.#metroPort;
    this.#appId = defaults.appId ?? this.#appId;
    this.#deviceId = defaults.deviceId ?? this.#deviceId;
    if (
      this.#hermesClient &&
      (this.#metroPort !== previousPort || this.#appId !== previousAppId)
    ) {
      this.#closeHermesClient();
    }
  }

  /**
   * Returns this driver's Hermes session, creating it on first use.
   *
   * @returns The Hermes session of this driver.
   */
  async #getHermesSession(): Promise<HermesSession> {
    const { HermesSession: Session } = await loadDeviceMcp();
    // Concurrent first calls both get here; the first one creates the session.
    this.#hermesSession ??= new Session({ platform: this.#backend.platform });
    return this.#hermesSession;
  }

  /**
   * Resolves the effective Hermes target of a call: per-call overrides over
   * this session's defaults (kept from the launch), over the device-mcp
   * env/default.
   *
   * @param session - This driver's Hermes session.
   * @param overrides - Optional per-call overrides.
   * @param overrides.metroPort - Per-call Metro inspector proxy port.
   * @param overrides.appId - Per-call Hermes app id.
   * @returns The resolved target, with the session's device pin.
   */
  #resolveHermesTarget(
    session: HermesSession,
    overrides: { metroPort?: number; appId?: string } = {},
  ): HermesSessionResolved {
    return session.resolve({
      metroPort: overrides.metroPort ?? this.#metroPort,
      appId: overrides.appId ?? this.#appId,
      platform: this.#backend.platform,
    });
  }

  /**
   * Returns the persistent client of the session target, creating it on first
   * use. Returns undefined when the cached client was built for another
   * target: the caller then uses the one-shot path, so the client is never
   * retargeted. The client is created without `trackContexts`: only the
   * session event sources (`mm logs`) send `Runtime.enable` on it.
   *
   * @param runtime - The loaded device-mcp module.
   * @param session - This driver's Hermes session.
   * @param target - The session target (Metro port and app id).
   * @returns The client, or undefined when the cached client is for another
   * target.
   */
  #getHermesClient(
    runtime: DeviceMcpRuntime,
    session: HermesSession,
    target: HermesSessionResolved,
  ): HermesClient | undefined {
    const existing = this.#hermesClient;
    if (existing) {
      return existing.metroPort === target.metroPort &&
        existing.appId === target.appId
        ? existing
        : undefined;
    }
    const { HermesClient: Client } = runtime;
    const client = new Client({
      metroPort: target.metroPort,
      appId: target.appId,
      pinnedDeviceId: target.pinnedDeviceId,
      onPin: (logicalDeviceId): void =>
        this.#pinHermesDevice(session, logicalDeviceId),
    });
    this.#hermesClient = client;
    return client;
  }

  /**
   * Keeps the device pin of the session on the first successful identity
   * probe, so later calls cannot switch to another device.
   *
   * @param session - This driver's Hermes session.
   * @param logicalDeviceId - The `logicalDeviceId` the probe resolved.
   */
  #pinHermesDevice(session: HermesSession, logicalDeviceId: string): void {
    if (session.getPinnedHermesDeviceId() !== undefined) {
      return;
    }
    session.setPinnedHermesDeviceId(logicalDeviceId);
  }

  /**
   * Returns the persistent client of the session target for session event
   * sources (`mm logs`).
   *
   * @returns The client, or undefined when the cached client is for another
   * target.
   */
  async getHermesEventClient(): Promise<HermesEventClient | undefined> {
    const runtime = await loadDeviceMcp();
    const session = await this.#getHermesSession();
    return this.#getHermesClient(
      runtime,
      session,
      this.#resolveHermesTarget(session),
    );
  }

  /**
   * Closes the persistent client, if one was created. Idempotent.
   */
  #closeHermesClient(): void {
    const client = this.#hermesClient;
    this.#hermesClient = undefined;
    client?.close();
  }

  /**
   * Release only this backend's resources. `DeviceBackend.dispose()` is
   * optional: backends without it (for example the ADB backend) have nothing
   * to release.
   */
  async dispose(): Promise<void> {
    this.#disposing ??= (async (): Promise<void> => {
      this.#closeHermesClient();
      await this.#backend.dispose?.();
    })().catch((error: unknown) => {
      this.#disposing = undefined;
      throw error;
    });
    await this.#disposing;
  }

  /**
   * @param targetType - Target identifier type.
   * @param targetValue - Target value for element lookup.
   * @param refMap - Map of a11y refs to stable identifiers.
   * @param timeoutMs - Maximum wait time in milliseconds.
   * @param within - Must be undefined — scoped search is not supported on mobile.
   * @param signal - When aborted during the target wait, throws instead of
   * tapping. device-mcp takes no signal: a wait or tap that is already
   * running inside the backend is not cancelled.
   * @param options - Click options.
   * @param options.dismissKeyboard - When device-mcp refuses the tap because
   * the keyboard covers the target (`TARGET_OBSCURED`, `keyboard: true`),
   * dismiss the keyboard and tap once more. The element is looked up again,
   * because closing the keyboard can move the layout.
   * @param options.failFastWhenMissing - Wait at most
   * `MISSING_TARGET_WAIT_MS` for the target (not for a bounds ref).
   * @returns Click result with success status and target info.
   */
  async click(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
    signal?: AbortSignal,
    options?: ClickOptions,
  ): Promise<ClickActionResult> {
    rejectWithinScope(within);
    const deadline = Date.now() + timeoutMs;
    const boundsRef =
      targetType === 'a11yRef'
        ? parseBoundsRef(refMap.get(targetValue))
        : undefined;
    // Never the first match of a query for a bounds ref: that can be another
    // element with the same identity.
    const query = boundsRef
      ? boundsRef.query
      : resolveTargetToQuery(targetType, targetValue, refMap);
    const target = `${targetType}:${targetValue}${boundsRef ? ' (bounds)' : ''}`;
    const locate = async (waitMs: number): Promise<UIElement> =>
      boundsRef
        ? this.#elementAtBounds(targetValue, boundsRef, deadline)
        : this.#waitForTarget(query, target, waitMs);
    const element = await locate(firstWaitMs(timeoutMs, options));
    // The request may have timed out while we waited for the target.
    signal?.throwIfAborted();
    try {
      await withTimeout(
        async () => this.#backend.tapElement(query, { element }),
        deadline - Date.now(),
        'tapElement',
      );
      return { clicked: true, target };
    } catch (error) {
      if (!options?.dismissKeyboard || !isKeyboardObscured(error)) {
        throw error;
      }
    }
    // Nothing was tapped: the keyboard was on top of the target.
    await withTimeout(
      async () => this.#backend.dismissKeyboard(),
      deadline - Date.now(),
      'dismissKeyboard',
    );
    signal?.throwIfAborted();
    const moved = await locate(Math.max(0, deadline - Date.now()));
    signal?.throwIfAborted();
    await withTimeout(
      async () => this.#backend.tapElement(query, { element: moved }),
      deadline - Date.now(),
      'tapElement',
    );
    return { clicked: true, target, keyboardDismissed: true };
  }

  /**
   * Finds the element of a bounds ref in a new device snapshot. It comes
   * from the backend's own snapshot, so `tapElement` can run its viewport
   * check and hit test on it.
   *
   * @param ref - The ref, for the error message.
   * @param boundsRef - The parsed bounds ref.
   * @param deadline - Epoch ms by which the snapshot must return.
   * @returns The element.
   * @throws When no such element is on the screen any more.
   */
  async #elementAtBounds(
    ref: string,
    boundsRef: BoundsRef,
    deadline: number,
  ): Promise<UIElement> {
    const { hierarchy } = await withTimeout(
      async () => this.#backend.snapshot(),
      deadline - Date.now(),
      'snapshot',
    );
    const element = findAtBounds(hierarchy, boundsRef);
    if (!element) {
      const { x, y, width, height } = boundsRef.frame;
      throw new MobileRefError(
        `Element of ref ${ref} not found at its snapshot bounds ` +
          `(${x}, ${y} ${width}x${height}): the screen changed after the snapshot. Nothing was tapped.`,
      );
    }
    return element;
  }

  /**
   * Waits for the target of a `click` or `type`.
   *
   * @param query - The element query.
   * @param target - The target, for the error message.
   * @param waitMs - How long to wait for it.
   * @returns The element.
   * @throws {MobileTargetNotFoundError} When it does not appear in time.
   */
  async #waitForTarget(
    query: ElementQuery,
    target: string,
    waitMs: number,
  ): Promise<UIElement> {
    try {
      return await this.#backend.waitForElement(query, waitMs);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith('Timed out waiting for element')
      ) {
        throw new MobileTargetNotFoundError(target, waitMs);
      }
      throw error;
    }
  }

  /**
   * @param targetType - Target identifier type.
   * @param targetValue - Target value for element lookup.
   * @param text - Text to type into the element.
   * @param refMap - Map of a11y refs to stable identifiers.
   * @param timeoutMs - Maximum wait time in milliseconds.
   * @param within - Must be undefined — scoped search is not supported on mobile.
   * @param signal - When aborted during the target wait or after the focus
   * tap, throws instead of tapping or typing. device-mcp takes no signal: a
   * wait, tap or typeText that is already running is not cancelled.
   * @param options - Type options.
   * @param options.failFastWhenMissing - Wait at most
   * `MISSING_TARGET_WAIT_MS` for the target.
   * @returns Type result with success status and text length.
   */
  async type(
    targetType: TargetType,
    targetValue: string,
    text: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
    signal?: AbortSignal,
    options?: TypeOptions,
  ): Promise<TypeActionResult> {
    rejectWithinScope(within);
    const query = resolveTargetToQuery(targetType, targetValue, refMap);
    const target = `${targetType}:${targetValue}`;
    const deadline = Date.now() + timeoutMs;
    const element = await this.#waitForTarget(
      query,
      target,
      firstWaitMs(timeoutMs, options),
    );
    signal?.throwIfAborted();
    let remaining = deadline - Date.now();
    await withTimeout(
      async () => this.#backend.tapElement(query, { element }),
      remaining,
      'tapElement',
    );
    signal?.throwIfAborted();
    remaining = deadline - Date.now();
    await withTimeout(
      async () => this.#backend.typeText(text),
      remaining,
      'typeText',
    );
    return { typed: true, target, textLength: text.length };
  }

  /**
   * @param targetType - Target identifier type.
   * @param targetValue - Target value for element lookup.
   * @param refMap - Map of a11y refs to stable identifiers.
   * @param timeoutMs - Maximum wait time in milliseconds.
   * @param within - Must be undefined — scoped search is not supported on mobile.
   */
  async waitForElement(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
  ): Promise<void> {
    rejectWithinScope(within);
    const query = resolveTargetToQuery(targetType, targetValue, refMap);
    await this.#backend.waitForElement(query, timeoutMs);
  }

  /**
   * Polls device snapshots until no element matches the target, with the
   * same matching rule as `waitForElement`. A target absent at first is
   * polled for up to `minWaitMs` until it appears.
   *
   * @param targetType - Target identifier type.
   * @param targetValue - Target value for element lookup.
   * @param refMap - Map of a11y refs to stable identifiers.
   * @param timeoutMs - Maximum wait time in milliseconds.
   * @param within - Must be undefined — scoped search is not supported on mobile.
   * @param minWaitMs - How long to wait for an absent target to appear.
   * @returns Whether the target was seen, and the warnings of the snapshot
   * that found it absent.
   */
  async waitForElementGone(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
    minWaitMs = 0,
  ): Promise<WaitGoneOutcome> {
    rejectWithinScope(within);
    const query = resolveTargetToQuery(targetType, targetValue, refMap);
    const { findElement } = await loadDeviceMcp();
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    let wasPresent = false;
    for (;;) {
      const snapshot = await this.#backend.snapshot();
      const present = Boolean(findElement(snapshot.hierarchy, query));
      wasPresent ||= present;
      const absentUntil = wasPresent ? 0 : startedAt + minWaitMs;
      const waitUntil = present ? deadline : absentUntil;
      const remaining = waitUntil - Date.now();
      if (remaining <= 0) {
        if (present) {
          throw new TargetStillPresentError(
            timeoutMs,
            `${targetType}:${targetValue}`,
            'screen',
          );
        }
        const warnings = warningsOf(snapshot);
        return warnings ? { warnings, wasPresent } : { wasPresent };
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(GONE_POLL_INTERVAL_MS, remaining)),
      );
    }
  }

  /**
   * @param targetType - Target identifier type.
   * @param targetValue - Target value for element lookup.
   * @param refMap - Map of a11y refs to stable identifiers.
   * @param timeoutMs - Maximum wait time in milliseconds.
   * @param within - Must be undefined — scoped search is not supported on mobile.
   * @returns The element's text content, target descriptor, and length.
   */
  async getText(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
  ): Promise<GetTextActionResult> {
    rejectWithinScope(within);
    const query = resolveTargetToQuery(targetType, targetValue, refMap);
    const deadline = Date.now() + timeoutMs;
    await this.#backend.waitForElement(query, timeoutMs);
    const remaining = deadline - Date.now();
    const text = await withTimeout(
      async () => this.#backend.getElementText(query),
      remaining,
      'getElementText',
    );
    return {
      text,
      target: `${targetType}:${targetValue}`,
      length: text.length,
    };
  }

  /**
   * @param _rootSelector - Unused on mobile — no CSS selectors.
   * @returns Accessibility nodes and ref-to-identifier map.
   */
  async getAccessibilityTree(
    _rootSelector?: string,
  ): Promise<AccessibilityTree> {
    const { hierarchy, warnings } = await this.#snapshotApp();
    return {
      ...normalizeSnapshot(hierarchy, this.#backend.platform),
      ...(warnings === undefined ? {} : { warnings }),
    };
  }

  /**
   * @param limit - Maximum number of test IDs to return.
   * @returns Array of test ID items with identifiers from the UI hierarchy.
   * Visibility reflects whether each element's frame overlaps the device
   * viewport with a positive area (the rule a tap uses); when the viewport
   * is unknown, elements are assumed visible.
   */
  async getTestIds(limit?: number): Promise<TestIdItem[]> {
    const { hierarchy, viewport } = await this.#snapshotApp();
    return this.#testIdsOf(hierarchy, viewport, limit);
  }

  /**
   * Takes one device snapshot and returns its accessibility tree and test
   * IDs, so both describe the same screen.
   *
   * @returns The nodes, refMap and a test ID reader for the same snapshot.
   */
  async captureScreen(): Promise<ScreenCapture> {
    const { hierarchy, viewport, warnings } = await this.#snapshotApp();
    return {
      ...normalizeSnapshot(hierarchy, this.#backend.platform),
      ...(warnings === undefined ? {} : { warnings }),
      getTestIds: async (limit?: number) =>
        this.#testIdsOf(hierarchy, viewport, limit),
    };
  }

  /**
   * Takes one device snapshot, reads the viewport from it, and removes the
   * elements that are not part of the app (see `filterAppHierarchy`), so the
   * tree, the refs and the test IDs all use the same filtered hierarchy.
   *
   * @returns The filtered hierarchy, viewport and warnings.
   */
  async #snapshotApp(): Promise<{
    hierarchy: UIElement[];
    viewport: Viewport | undefined;
    warnings: string[] | undefined;
  }> {
    const snapshot = await this.#backend.snapshot();
    const { platform } = this.#backend;
    return {
      hierarchy: filterAppHierarchy(snapshot.hierarchy, {
        platform,
        excludeDevOverlay: this.#excludeDevOverlay,
      }),
      viewport: viewportFromHierarchy(snapshot.hierarchy, platform),
      warnings: warningsOf(snapshot),
    };
  }

  /**
   * @param hierarchy - The filtered UIElement tree of a snapshot.
   * @param snapshotViewport - The viewport read from that snapshot, if any.
   * @param limit - Maximum number of test IDs to return.
   * @returns The test IDs, with visibility against the device viewport.
   */
  async #testIdsOf(
    hierarchy: UIElement[],
    snapshotViewport: Viewport | undefined,
    limit?: number,
  ): Promise<TestIdItem[]> {
    const items: TestIdItem[] = [];
    const max = limit ?? OBSERVATION_TESTID_LIMIT;
    const viewport = snapshotViewport ?? (await this.#cachedWindowSize());
    collectTestIds(hierarchy, items, max, viewport);
    return items;
  }

  /**
   * The device window size, read from the backend once per driver (a device
   * round trip: `idb describe` / `adb shell wm size`). Used for the screenshot
   * point size, and when a snapshot has no top-level frame to read the
   * viewport from. A failed read is not cached. The cached size is never
   * invalidated, so after a rotation it keeps the old orientation; snapshots
   * with root frames (all idb and adb snapshots seen so far) do not use it.
   *
   * @returns The window size, or undefined when the backend cannot read it.
   */
  async #cachedWindowSize(): Promise<Viewport | undefined> {
    if (!this.#windowSize) {
      try {
        this.#windowSize = await this.#backend.getWindowSize();
      } catch {
        // Without a viewport we cannot judge visibility; report everything.
        return undefined;
      }
    }
    return this.#windowSize;
  }

  /**
   * @param options - Screenshot options.
   * @returns Screenshot result with the path, optional base64 data, the image
   * size in pixels and the window size in tap units.
   */
  async screenshot(
    options: PlatformScreenshotOptions,
  ): Promise<ScreenshotResult> {
    const includeBase64 = options.includeBase64 === true;
    const result = await this.#backend.screenshot(undefined, {
      encode: includeBase64,
    });
    const path = result.path ?? `${options.name}.${result.format}`;
    const image = pngSize(
      result.data === undefined
        ? await readPngHeader(path).catch(() => undefined)
        : Buffer.from(result.data, 'base64'),
    );
    const points = await this.#cachedWindowSize();
    return {
      path,
      base64: result.data ?? '',
      ...image,
      ...(points && { pointWidth: points.width, pointHeight: points.height }),
      ...(image &&
        points && {
          scale: Math.round((image.width / points.width) * 100) / 100,
        }),
    };
  }

  /**
   * Reads only what the device backend knows: whether the app is running.
   * Wallet fields (unlock, screen, account, network, balance) are omitted
   * rather than guessed, and `source: 'stub'` marks the result as partial.
   *
   * @returns The partial app state.
   */
  async getAppState(): Promise<ExtensionState> {
    const appState = await this.#backend.getAppState(this.#bundleId);
    const isRunning =
      appState.state === 'Running' ||
      appState.state === APPIUM_STATE_RUNNING_IN_FOREGROUND;
    return {
      isLoaded: isRunning,
      extensionId: this.#bundleId,
      source: 'stub',
    };
  }

  /**
   * @returns Empty string — no URL concept on mobile.
   */
  getCurrentUrl(): string {
    return '';
  }

  /**
   * @returns The device platform as a PlatformType.
   */
  getPlatform(): PlatformType {
    return this.#backend.platform;
  }

  // ---- Mobile-specific ----

  /**
   * @param direction - Swipe direction.
   * @param startX - Optional start X coordinate.
   * @param startY - Optional start Y coordinate.
   * @param distance - Optional swipe distance in pixels.
   */
  async swipe(
    direction: 'up' | 'down' | 'left' | 'right',
    startX?: number,
    startY?: number,
    distance?: number,
  ): Promise<void> {
    await this.#backend.swipe(direction, startX, startY, distance);
  }

  /**
   * Swipe until the element is in the viewport.
   *
   * `direction` is the **content** direction (`down` reveals content below),
   * so it maps to the opposite finger direction in device-mcp. `auto` sends
   * no direction, so device-mcp picks it from the element's position.
   *
   * @param targetType - Target identifier type.
   * @param targetValue - Target value for element lookup.
   * @param refMap - Map of a11y refs to stable identifiers.
   * @param direction - Content direction, or `auto`.
   * @param maxAttempts - Maximum number of swipes.
   * @param _timeoutMs - Unused: the scroll is bounded by `maxAttempts`.
   * @param within - Must be undefined — scoped search is not supported on mobile.
   * @returns Swipe count, whether the element is in view, and its frame.
   */
  async scrollToElement(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    direction: 'up' | 'down' | 'auto' = 'auto',
    maxAttempts?: number,
    _timeoutMs?: number,
    within?: WithinScope,
  ): Promise<ScrollToElementOutcome> {
    rejectWithinScope(within);
    const query = resolveTargetToQuery(targetType, targetValue, refMap);
    const finger = { auto: undefined, down: 'up', up: 'down' } as const;
    return readScrollOutcome(
      await this.#backend.scrollToElement(
        query,
        finger[direction],
        maxAttempts,
      ),
    );
  }

  /**
   * @param targetType - Target identifier type.
   * @param targetValue - Target value for element lookup.
   * @param refMap - Map of a11y refs to stable identifiers.
   * @param durationMs - Press duration in milliseconds.
   */
  async longPress(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    durationMs?: number,
  ): Promise<void> {
    const query = resolveTargetToQuery(targetType, targetValue, refMap);
    await this.#backend.longPress(query, durationMs);
  }

  /**
   * @param coordX - X coordinate in pixels.
   * @param coordY - Y coordinate in pixels.
   */
  async tapCoordinates(coordX: number, coordY: number): Promise<void> {
    await this.#backend.tapCoordinates(coordX, coordY);
  }

  /**
   * Hides the on-screen keyboard.
   */
  async dismissKeyboard(): Promise<void> {
    await this.#backend.dismissKeyboard();
  }

  /**
   * @param accept - True to accept, false to dismiss.
   */
  async dismissAlert(accept: boolean): Promise<void> {
    await this.#backend.dismissAlert(accept);
  }

  /**
   * @returns The text content of the current system alert.
   */
  async getAlertText(): Promise<string> {
    return this.#backend.getAlertText();
  }

  /**
   * @returns The device screen dimensions.
   */
  async getWindowSize(): Promise<{ width: number; height: number }> {
    return this.#backend.getWindowSize();
  }

  /**
   * @param bundleId - App bundle ID to launch.
   */
  async openApp(bundleId: string): Promise<void> {
    await this.#backend.openApp(bundleId);
  }

  /**
   * @param bundleId - App bundle ID to terminate.
   */
  async closeApp(bundleId: string): Promise<void> {
    await this.#backend.closeApp(bundleId);
  }

  /**
   * @param button - Device button name (home, back, enter, lock).
   */
  async pressButton(button: DeviceButtonName): Promise<void> {
    await this.#backend.pressButton(button);
  }

  /**
   * @returns Available app contexts (NATIVE_APP, WEBVIEW_*, etc.).
   */
  async getDeviceContexts(): Promise<string[]> {
    return this.#backend.getContexts();
  }

  /**
   * @param contextName - Context to switch to (e.g. NATIVE_APP, WEBVIEW_1).
   */
  async setDeviceContext(contextName: string): Promise<void> {
    await this.#backend.setContext(contextName);
  }

  /**
   * @returns Current clipboard text.
   */
  async getClipboard(): Promise<string> {
    return this.#backend.getClipboard();
  }

  /**
   * @param text - Text to write to the device clipboard.
   */
  async setClipboard(text: string): Promise<void> {
    await this.#backend.setClipboard(text);
  }

  /**
   * @param outputPath - Optional file path for the recording.
   */
  async startScreenRecording(outputPath?: string): Promise<void> {
    await this.#backend.startScreenRecording(outputPath);
  }

  /**
   * @returns File path of the saved recording.
   */
  async stopScreenRecording(): Promise<string> {
    return this.#backend.stopScreenRecording();
  }

  /**
   * @param durationSeconds - Seconds of logs to retrieve.
   * @param filter - Text pattern to filter log entries.
   * @returns Filtered log entries.
   */
  async getLogs(
    durationSeconds?: number,
    filter?: string,
  ): Promise<{
    entries: { timestamp: string; level: string; message: string }[];
    source: string;
  }> {
    return this.#backend.getLogs(durationSeconds, filter);
  }

  /**
   * Send a raw Chrome DevTools Protocol command to a mobile CDP target.
   *
   * Two targets are supported, selected by `input.target`:
   * - `'hermes'` (default): the app's React Native Hermes JS runtime via
   *   Metro's inspector proxy. Exposes only the JS-engine CDP subset (Runtime,
   *   Debugger, Log, HeapProfiler) — no DOM/Page/Network. Works on iOS and
   *   Android. This path is unchanged and is what local development relies on.
   * - `'android-webview'`: a debuggable in-app Android WebView via adb. Exposes
   *   the full Chrome surface (Runtime, DOM, Page, Network, Input). Android
   *   only.
   *
   * The browser targets (`'page'`, `'sw'`) are rejected with `MM_INVALID_INPUT`.
   *
   * @param input - The CDP method, params, timeout, and optional target /
   * Metro / appId / urlFilter overrides.
   * @returns A discriminated outcome carrying the raw CDP result or an error.
   */
  async cdp(input: CdpInput): Promise<CdpOutcome> {
    if (input.target === 'page' || input.target === 'sw') {
      return {
        ok: false,
        code: ErrorCodes.MM_INVALID_INPUT,
        message:
          `CDP target "${input.target}" is browser only. ` +
          'Mobile targets: hermes, android-webview.',
      };
    }
    if (input.target === 'android-webview') {
      return this.#webviewCdp(input);
    }
    return this.#hermesCdp(input);
  }

  /**
   * Drives the React Native Hermes JS runtime via Metro.
   *
   * A call that uses the session target (the launch Metro port and app id, or
   * no per-call override) goes through this driver's persistent
   * `HermesClient`, created on first use and reused after. A call with a
   * different `metroPort` or `appId` uses a one-shot `runHermesCdp` instead,
   * so the persistent client is never retargeted.
   *
   * @param input - The CDP command input.
   * @returns A discriminated CDP outcome. A failure names the Metro port used.
   */
  async #hermesCdp(input: CdpInput): Promise<CdpOutcome> {
    const runtime = await loadDeviceMcp();
    const session = await this.#getHermesSession();
    const sessionTarget = this.#resolveHermesTarget(session);
    const resolved = this.#resolveHermesTarget(session, {
      metroPort: input.metroPort,
      appId: input.appId,
    });
    const usesSessionTarget =
      resolved.metroPort === sessionTarget.metroPort &&
      resolved.appId === sessionTarget.appId;
    const client = usesSessionTarget
      ? this.#getHermesClient(runtime, session, sessionTarget)
      : undefined;
    if (client && input.method === 'Runtime.disable') {
      return {
        ok: false,
        code: ErrorCodes.MM_CDP_BLOCKED,
        message:
          'CDP method "Runtime.disable" is refused on the session Hermes ' +
          'connection: it would stop the console events `mm logs` records.',
      };
    }

    const outcome = client
      ? await client.send(input.method, input.params, {
          timeoutMs: input.timeoutMs,
        })
      : await this.#runOneShotHermesCdp(runtime, session, resolved, input);

    return toHermesCdpOutcome(outcome, resolved.metroPort);
  }

  /**
   * Runs one CDP command with a fresh discovery fetch and WebSocket, for a
   * call whose target differs from the session's.
   *
   * @param runtime - The loaded device-mcp module.
   * @param session - This driver's Hermes session.
   * @param resolved - The resolved target of this call.
   * @param input - The CDP command input.
   * @returns The raw device-mcp result.
   */
  async #runOneShotHermesCdp(
    runtime: DeviceMcpRuntime,
    session: HermesSession,
    resolved: HermesSessionResolved,
    input: CdpInput,
  ): Promise<CdpOutcome> {
    const { runHermesCdp } = runtime;
    return runHermesCdp({
      method: input.method,
      params: input.params,
      timeoutMs: input.timeoutMs,
      metroPort: resolved.metroPort,
      appId: resolved.appId,
      pinnedDeviceId: resolved.pinnedDeviceId,
      onPin: (logicalDeviceId) => {
        this.#pinHermesDevice(session, logicalDeviceId);
        // The persistent client, if one exists, was created without this pin:
        // recreate it on the next call so it cannot select another device.
        this.#closeHermesClient();
      },
    });
  }

  /**
   * Drives a debuggable in-app Android WebView via the device-mcp backend.
   *
   * @param input - The CDP command input, honoring an optional urlFilter.
   * @returns A discriminated CDP outcome.
   */
  async #webviewCdp(input: CdpInput): Promise<CdpOutcome> {
    if (!this.#backend.webviewCdp) {
      return {
        ok: false,
        code: ErrorCodes.MM_CDP_FAILED,
        message:
          'WebView CDP is not available on this session. It requires an ' +
          'Android (adb) device with a debuggable in-app WebView.',
      };
    }

    const outcome = await this.#backend.webviewCdp({
      method: input.method,
      params: input.params,
      timeoutMs: input.timeoutMs,
      urlFilter: input.urlFilter,
    });

    if (outcome.ok) {
      return { ok: true, result: outcome.result };
    }
    return {
      ok: false,
      code:
        outcome.code === WEBVIEW_BLOCKED_METHOD_CODE
          ? ErrorCodes.MM_CDP_BLOCKED
          : ErrorCodes.MM_CDP_FAILED,
      message: `[${outcome.code}] ${outcome.message}`,
    };
  }

  /**
   * Lists and diagnoses the debuggable Hermes targets Metro currently exposes,
   * reporting which target would be chosen (or why selection is ambiguous).
   * The report also says which Metro port the session keeps, which device is
   * pinned, and whether the persistent client is connected.
   *
   * @param input - Optional Metro port / appId overrides and an `all` flag to
   * bypass the appId filter for discovery.
   * @returns A structured report of discovered targets and the selection result.
   */
  async hermesTargets(input: HermesTargetsInput): Promise<HermesTargetsResult> {
    const {
      fetchDiscoveryTargets,
      selectHermesTarget,
      hasAmbiguousTarget,
      LEGACY_SYNTHETIC_TITLE,
    } = await loadDeviceMcp();
    const session = await this.#getHermesSession();
    const sessionTarget = this.#resolveHermesTarget(session);
    const resolved = this.#resolveHermesTarget(session, {
      metroPort: input.metroPort,
      appId: input.appId,
    });
    const filterBypassed = Boolean(input.all);
    const sessionFields = {
      sessionMetroPort: sessionTarget.metroPort,
      pinnedDeviceId: session.getPinnedHermesDeviceId(),
      connected: this.#hermesClient?.isConnected === true,
      deviceId: this.#deviceId,
    };

    let targets: HermesTarget[];
    try {
      targets = await fetchDiscoveryTargets(
        resolved.metroPort,
        HERMES_DISCOVERY_TIMEOUT_MS,
      );
    } catch (error) {
      if (isMetroDownError(error)) {
        return {
          metroPort: resolved.metroPort,
          expectedAppId: resolved.appId,
          filterBypassed,
          metroDown: true,
          targetsDiscovered: 0,
          candidates: [],
          ...sessionFields,
        };
      }
      throw error;
    }

    const selectionCandidates = targets
      .filter((target) => Boolean(target.webSocketDebuggerUrl))
      .filter((target) => target.title !== LEGACY_SYNTHETIC_TITLE)
      .filter((target) => target.appId === resolved.appId)
      .filter(
        (target) =>
          !resolved.pinnedDeviceId ||
          target.reactNative?.logicalDeviceId === resolved.pinnedDeviceId,
      );
    const displayCandidates = input.all ? targets : selectionCandidates;

    const result: HermesTargetsResult = {
      metroPort: resolved.metroPort,
      expectedAppId: resolved.appId,
      filterBypassed,
      metroDown: false,
      targetsDiscovered: targets.length,
      candidates: displayCandidates.map(toHermesTargetInfo),
      ...sessionFields,
    };

    const selection = selectHermesTarget(
      targets,
      resolved.appId,
      resolved.pinnedDeviceId,
    );
    if (selection.ok) {
      result.chosen = {
        id: selection.target.id,
        logicalDeviceId: selection.target.reactNative?.logicalDeviceId,
      };
    } else if (
      selection.code === HERMES_MULTIPLE_DEVICES_CODE &&
      hasAmbiguousTarget(selectionCandidates)
    ) {
      result.ambiguous = selection.message;
    } else {
      result.noTargetReason = {
        code: selection.code,
        message: selection.message,
      };
    }

    return result;
  }

  /**
   * Generates ranked locator suggestions for every interactive element on the
   * current screen by walking the device snapshot hierarchy, without the
   * elements that are not part of the app (see `filterAppHierarchy`). Mobile
   * only.
   *
   * @returns The ranked element locators.
   */
  async generateLocators(): Promise<ElementLocatorInfo[]> {
    const [{ hierarchy }, { generateLocators }] = await Promise.all([
      this.#snapshotApp(),
      loadDeviceMcp(),
    ]);
    return generateLocators(hierarchy);
  }
}

/**
 * Maps a device-mcp Hermes result to the agent-facing CDP outcome. A failure
 * names the Metro port that was used, so a wrong port (B5) is visible.
 *
 * @param outcome - The result of the persistent client or the one-shot call.
 * @param metroPort - The Metro inspector proxy port the call used.
 * @returns The CDP outcome.
 */
function toHermesCdpOutcome(
  outcome: CdpOutcome,
  metroPort: number,
): CdpOutcome {
  if (outcome.ok) {
    return outcome;
  }
  return {
    ok: false,
    code:
      outcome.code === HERMES_BLOCKED_METHOD_CODE
        ? ErrorCodes.MM_CDP_BLOCKED
        : ErrorCodes.MM_CDP_FAILED,
    message: `[${outcome.code}] ${outcome.message} (Metro port ${metroPort})`,
  };
}

/**
 * Projects a raw Metro Hermes target into the trimmed shape returned to agents.
 *
 * @param target - A discovered Hermes target from Metro.
 * @returns The trimmed target info for the tool response.
 */
function toHermesTargetInfo(target: HermesTarget): HermesTargetInfo {
  return {
    id: target.id,
    title: target.title,
    appId: target.appId,
    logicalDeviceId: target.reactNative?.logicalDeviceId,
    nativePageReloads: target.reactNative?.capabilities?.nativePageReloads,
    webSocketDebuggerUrl: target.webSocketDebuggerUrl,
  };
}

/**
 * Detects the discovery failure that means Metro is not running (or has no
 * registered app), which callers surface as a soft `metroDown` result rather
 * than a hard error.
 *
 * @param error - The error thrown by Metro target discovery.
 * @returns True when the failure indicates Metro is unreachable.
 */
function isMetroDownError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('ECONNREFUSED') || message.includes('fetch failed');
}

/**
 * Whether device-mcp refused a tap because the software keyboard covers the
 * target (`TargetObscuredError` with `keyboard: true`).
 *
 * @param error - The thrown error.
 * @returns True for a keyboard-obscured tap.
 */
function isKeyboardObscured(error: unknown): boolean {
  const value = error as { code?: unknown; keyboard?: unknown } | null;
  return value?.code === 'TARGET_OBSCURED' && value.keyboard === true;
}

/**
 * @param timeoutMs - The budget of the whole action.
 * @param options - The action options.
 * @returns How long the first wait for the target may take.
 */
function firstWaitMs(timeoutMs: number, options?: TypeOptions): number {
  return options?.failFastWhenMissing
    ? Math.min(MISSING_TARGET_WAIT_MS, timeoutMs)
    : timeoutMs;
}

/**
 * Projects device-mcp's `scrollToElement` result onto the tool response: the
 * swipe count, the viewport flag and the element's frame. device-mcp only
 * returns after checking the viewport, so `inViewport` is always true here.
 *
 * @param outcome - The backend result.
 * @returns Swipe count, viewport flag and the element's frame.
 */
function readScrollOutcome(
  outcome: ScrollToElementResult,
): ScrollToElementOutcome {
  return {
    swipes: outcome.swipes,
    inViewport: outcome.inViewport,
    bounds: { ...outcome.element.frame },
  };
}

/**
 * Resolves a target selector to a DeviceBackend ElementQuery. A bounds ref
 * is refused: only `click` uses it, before calling this.
 *
 * @param targetType - The selector type (a11yRef, testId, selector).
 * @param targetValue - The selector value.
 * @param refMap - The ref-to-stable-identifier map from getAccessibilityTree.
 * @returns An ElementQuery suitable for DeviceBackend methods.
 */
function resolveTargetToQuery(
  targetType: TargetType,
  targetValue: string,
  refMap: Map<string, string>,
): ElementQuery {
  switch (targetType) {
    case 'a11yRef': {
      const resolution = refMap.get(targetValue);
      if (!resolution) {
        throw new MobileRefError(
          `Unknown a11yRef: ${targetValue}. ` +
            `Available refs: ${Array.from(refMap.keys()).join(', ')}`,
        );
      }
      const boundsRef = parseBoundsRef(resolution);
      if (boundsRef) {
        throw boundsRefError(targetValue, boundsRef);
      }
      return { ...parseStableIdentifier(resolution), exact: true };
    }
    case 'testId':
      return { identifier: targetValue };
    case 'selector':
      throw new Error(
        'CSS selectors are not supported on mobile. Use testId or a11yRef instead.',
      );
    default: {
      const _exhaustive: never = targetType;
      throw new Error(`Unknown target type: ${_exhaustive as string}`);
    }
  }
}

/**
 * Parses a stable identifier string into an ElementQuery.
 *
 * @param stableId - String in "identifier:xxx", "label:xxx", or "value:xxx" format.
 * @returns The corresponding ElementQuery.
 */
function parseStableIdentifier(stableId: string): ElementQuery {
  const segments = stableId.split('|');
  const core = segments[0];

  const colonIndex = core.indexOf(':');
  if (colonIndex < 0) {
    return { identifier: core };
  }
  const prefix = core.slice(0, colonIndex);
  const value = core.slice(colonIndex + 1);

  let query: ElementQuery;
  switch (prefix) {
    case 'identifier':
      query = { identifier: value };
      break;
    case 'label':
      query = { label: value };
      break;
    case 'value':
      query = { text: value };
      break;
    default:
      query = { identifier: core };
      break;
  }

  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i];
    const segColonIndex = segment.indexOf(':');
    if (segColonIndex < 0) {
      continue;
    }
    const key = segment.slice(0, segColonIndex);
    const val = segment.slice(segColonIndex + 1);
    if (key === 'type') {
      query.type = val;
    }
  }

  return query;
}

/**
 * A ref that `click` resolves by the node's snapshot frame instead of an
 * element query (see `normalizeSnapshot`). Stored in the refMap as
 * `bounds:` followed by the JSON of this object.
 */
type BoundsRef = {
  frame: UIElement['frame'];
  /** As in the stable identifier; only the type for an unnamed node. */
  query: ElementQuery;
  /** Ambiguous nodes only: how many kept nodes the query finds. */
  matches?: number;
};

const WARNING_ADVICE: Record<string, string> = {
  'ax-tree-truncated':
    'the tree hit the device read limit, so elements on screen can be missing from a11y and testIds. See them with `mm screenshot`; tap one with `mm tap-coordinates <x> <y>` (same units as `bounds`).',
  'ax-tree-fallback':
    'the full read failed, so containers, screen markers and row texts can be missing and `wait-for` on them can time out. Confirm the screen with a control that is present or `mm screenshot`; tap a missing element with `mm tap-coordinates <x> <y>` (same units as `bounds`).',
};

/**
 * @param warning - A device-mcp warning.
 * @returns The warning with its advice.
 */
function withAdvice(warning: string): string {
  const advice = WARNING_ADVICE[warning.split('(', 1)[0] ?? ''];
  return advice ? `${warning}: ${advice}` : warning;
}

/**
 * @param snapshot - A device snapshot.
 * @returns Its warnings with their advice, or undefined when it has none.
 */
function warningsOf(snapshot: SnapshotResult): string[] | undefined {
  return snapshot.warnings?.length
    ? snapshot.warnings.map(withAdvice)
    : undefined;
}

const BOUNDS_REF_PREFIX = 'bounds:';

/** Frame tolerance, in points (iOS) or pixels (Android). */
const BOUNDS_TOLERANCE = 1;

/**
 * Normalizes a UIElement hierarchy into a flat, pre-order list of
 * A11yNodeTrimmed nodes with sequential refs.
 *
 * Layout-only elements (no name, no testId, not actionable, see
 * `pruneLayoutOnly`) are removed first, so they get no node, and node refs
 * number only the kept nodes. Nodes have no `path`: on mobile the ancestors
 * are native view classes (`android.widget.FrameLayout`, `RNSScreenView`)
 * with no targeting value, and the ancestor list was most of the payload.
 * Targeting is by `ref` or `testId`.
 *
 * Every node gets a refMap entry. A node whose query finds only that node
 * gets its stable identifier. The others get a bounds ref (see `BoundsRef`):
 * unnamed nodes (unlabelled tap targets, progress indicators, unnamed
 * controls), which a query cannot find, and `ambiguous` nodes, for which a
 * query can find another element. Only `click` uses a bounds ref.
 *
 * @param hierarchy - The UIElement tree from a device snapshot (after
 * `filterAppHierarchy`).
 * @param platform - The device platform.
 * @returns Trimmed nodes and the ref-to-stable-identifier map.
 */
function normalizeSnapshot(
  hierarchy: UIElement[],
  platform: 'ios' | 'android',
): {
  nodes: A11yNodeTrimmed[];
  refMap: Map<string, string>;
} {
  const nodes: A11yNodeTrimmed[] = [];
  const entries: {
    node: A11yNodeTrimmed;
    el: UIElement;
    stableId?: string;
    query: ElementQuery;
  }[] = [];
  let refCounter = 0;

  /**
   * @param elements - UIElement nodes to walk.
   */
  function walk(elements: UIElement[]): void {
    for (const el of elements) {
      refCounter += 1;
      const ref = `e${refCounter}`;
      const role = el.type || 'element';
      const name = el.label ?? el.value ?? '';

      const node: A11yNodeTrimmed = { ref, role, name };
      if (!el.enabled) {
        node.disabled = true;
      }
      if (el.identifier) {
        node.testId = el.identifier;
      }
      if (el.value && el.value !== name) {
        node.textContent = el.value;
      }
      if (el.frame.width > 0 || el.frame.height > 0) {
        // Fixed key order: idb returns frame keys in varying order, and
        // screenSignature / diffs compare the serialized nodes.
        const { x, y, width, height } = el.frame;
        node.bounds = { x, y, width, height };
      }
      nodes.push(node);

      let stableId: string | undefined;
      let query: ElementQuery = { type: role };
      if (el.identifier) {
        stableId = `identifier:${el.identifier}`;
        query = { identifier: el.identifier };
      } else if (el.label) {
        stableId = `label:${el.label}|type:${role}`;
        query = { label: el.label, type: role };
      } else if (el.value) {
        stableId = `value:${el.value}|type:${role}`;
        query = { text: el.value, type: role };
      }

      entries.push({ node, el, stableId, query });

      if (el.children?.length) {
        walk(el.children);
      }
    }
  }

  walk(pruneLayoutOnly(hierarchy, platform));

  const refMap = new Map<string, string>();
  for (const { node, el, stableId, query } of entries) {
    // Counted as device-mcp's exact match finds elements: a label query also
    // finds a node with a testId and the same label and type.
    const matches = stableId
      ? entries.filter((entry) => matchesExactly(entry.el, query)).length
      : 0;
    if (stableId && matches === 1) {
      refMap.set(node.ref, stableId);
      continue;
    }
    if (matches > 1) {
      node.ambiguous = true;
    }
    const { x, y, width, height } = el.frame;
    const boundsRef: BoundsRef = {
      frame: { x, y, width, height },
      query,
      matches: matches > 1 ? matches : undefined,
    };
    refMap.set(node.ref, `${BOUNDS_REF_PREFIX}${JSON.stringify(boundsRef)}`);
  }

  return { nodes, refMap };
}

/**
 * Mirrors device-mcp's `matchesQuery` with `exact`: `text` also matches the
 * label.
 *
 * @param el - The element.
 * @param query - The query.
 * @returns True when every field of the query matches.
 */
function matchesExactly(el: UIElement, query: ElementQuery): boolean {
  const { identifier, label, text, type } = query;
  return (
    (identifier === undefined || el.identifier === identifier) &&
    (label === undefined || el.label === label) &&
    (text === undefined || el.value === text || el.label === text) &&
    (type === undefined || (el.type || 'element') === type)
  );
}

/**
 * @param value - A refMap value, if any.
 * @returns The bounds ref, or undefined for a stable identifier.
 */
function parseBoundsRef(value: string | undefined): BoundsRef | undefined {
  return value?.startsWith(BOUNDS_REF_PREFIX)
    ? (JSON.parse(value.slice(BOUNDS_REF_PREFIX.length)) as BoundsRef)
    : undefined;
}

/**
 * The error of a tool other than `click` given a bounds ref.
 *
 * @param ref - The ref.
 * @param boundsRef - The parsed bounds ref.
 * @returns The error, with a hint that names what works.
 */
function boundsRefError(ref: string, boundsRef: BoundsRef): MobileRefError {
  const { frame, matches } = boundsRef;
  if (matches) {
    return new MobileRefError(
      `Ref ${ref} is ambiguous (${matches} elements on the screen have the same test ID, or the same label and type); only click can use it. Nothing was sent to the device.`,
      `Target it by a unique \`--testid\`, or run \`mm click ${ref}\`: it taps the listed element at its bounds.`,
    );
  }
  const centerX = Math.round(frame.x + frame.width / 2);
  const centerY = Math.round(frame.y + frame.height / 2);
  return new MobileRefError(
    `Ref ${ref} has no test ID, label or value; only click can use it. Nothing was sent to the device.`,
    `Run \`mm click ${ref}\` (it taps the element at its bounds) or \`mm tap-coordinates ${centerX} ${centerY}\`.`,
  );
}

/**
 * Finds the element of a bounds ref in a raw snapshot: the same identity at
 * the same frame. Stricter than `matchesExactly`: `text` must be the value,
 * and an unnamed ref only matches an unnamed element. The deepest match
 * wins: an unnamed wrapper of the same type and frame (layout-only, so not
 * listed) can enclose the listed node.
 *
 * @param elements - The hierarchy to search.
 * @param boundsRef - The bounds ref.
 * @returns The element, or undefined.
 */
function findAtBounds(
  elements: UIElement[],
  boundsRef: BoundsRef,
): UIElement | undefined {
  const { frame, query } = boundsRef;
  const named = Boolean(query.identifier ?? query.label ?? query.text);
  const isMatch = (el: UIElement): boolean =>
    (['x', 'y', 'width', 'height'] as const).every(
      (key) => Math.abs(el.frame[key] - frame[key]) <= BOUNDS_TOLERANCE,
    ) &&
    matchesExactly(el, query) &&
    (query.text === undefined || el.value === query.text) &&
    (named || (!el.identifier && !el.label && !el.value));
  for (const el of elements) {
    const found =
      (el.children && findAtBounds(el.children, boundsRef)) ??
      (isMatch(el) ? el : undefined);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/**
 * Recursively collects test IDs from a UIElement hierarchy.
 *
 * @param elements - The UIElement nodes to scan.
 * @param items - Accumulator for discovered test ID items.
 * @param max - Maximum number of items to collect.
 * @param viewport - Device viewport in logical points, when known. Elements
 * whose frames do not overlap it with a positive area — including the
 * zero-height frames Android reports for off-screen rows — are reported
 * `visible: false`; an unknown viewport is treated as visible.
 * @param viewport.width - Viewport width in logical points.
 * @param viewport.height - Viewport height in logical points.
 */
function collectTestIds(
  elements: UIElement[],
  items: TestIdItem[],
  max: number,
  viewport?: { width: number; height: number },
): void {
  for (const el of elements) {
    if (items.length >= max) {
      return;
    }
    if (el.identifier) {
      items.push({
        testId: el.identifier,
        tag: el.type || 'element',
        text: el.label ?? el.value,
        visible: isWithinViewport(el.frame, viewport),
      });
    }
    if (el.children?.length) {
      collectTestIds(el.children, items, max, viewport);
    }
  }
}

/**
 * Checks whether an element frame overlaps the device viewport with a
 * positive area — the same rule a tap uses (device-mcp `visibleCenter`), so
 * `visible: true` means a tap will not be refused as off-screen. Android
 * clips off-screen nodes to zero height at the edge of their scroll
 * container, so a zero-size frame never counts as visible.
 *
 * @param frame - Element frame in logical points.
 * @param viewport - Device viewport in logical points, when known.
 * @param viewport.width - Viewport width in logical points.
 * @param viewport.height - Viewport height in logical points.
 * @returns False when the frame has no positive-area overlap with the
 * viewport; an unknown viewport is conservatively treated as visible.
 */
function isWithinViewport(
  frame: UIElement['frame'],
  viewport?: { width: number; height: number },
): boolean {
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) {
    return true;
  }
  const intersectsX =
    Math.min(frame.x + frame.width, viewport.width) > Math.max(frame.x, 0);
  const intersectsY =
    Math.min(frame.y + frame.height, viewport.height) > Math.max(frame.y, 0);
  return intersectsX && intersectsY;
}

/**
 * @param path - The image file.
 * @returns The first 24 bytes of the file: the PNG signature and `IHDR` size.
 */
async function readPngHeader(path: string): Promise<Buffer> {
  const handle = await fs.open(path);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(24), 0, 24, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * @param png - The image bytes.
 * @returns The width and height from the PNG `IHDR` header, or undefined when
 * the bytes are not a PNG.
 */
function pngSize(png: Buffer | undefined): Viewport | undefined {
  if (
    png === undefined ||
    png.length < 24 ||
    png.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    return undefined;
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/**
 * @param within - The within scope to validate.
 */
function rejectWithinScope(within: WithinScope | undefined): void {
  if (within) {
    throw new Error(
      'Scoped element search (within) is not supported on mobile. ' +
        'Target elements directly by testId or a11yRef.',
    );
  }
}

/**
 * Runs a backend operation within the remaining timeout budget.
 *
 * The operation is a function so that it never starts once the budget is
 * spent: a started device capture that nothing awaits rejects later as an
 * unhandled rejection, which ends the daemon process.
 *
 * @param operation - Starts the operation to race against the deadline.
 * @param remainingMs - Milliseconds remaining in the timeout budget.
 * @param operationName - Label for the timeout error message.
 * @returns The result of the operation if it resolves within the budget.
 */
async function withTimeout<TResult>(
  operation: () => Promise<TResult>,
  remainingMs: number,
  operationName: string,
): Promise<TResult> {
  if (remainingMs <= 0) {
    throw new Error(`Timeout exceeded before ${operationName}`);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timeout exceeded during ${operationName}`)),
          remainingMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
