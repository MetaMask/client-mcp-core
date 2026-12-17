import type { HermesClient } from '@metamask/device-mcp';

import type {
  ScreenshotResult,
  ExtensionState,
} from '../capabilities/types.js';
import type {
  TestIdItem,
  A11yNodeTrimmed,
  FrameSnapshotTarget,
} from '../tools/types/discovery.js';
import type {
  CdpInput,
  DeviceButtonName,
  HermesTargetsInput,
} from '../tools/types/tool-inputs.js';
import type {
  CdpOutcome,
  ElementLocatorInfo,
  HermesTargetsResult,
} from '../tools/types/tool-outputs.js';

export type PlatformType = 'browser' | 'ios' | 'android';

export type TargetType = 'a11yRef' | 'testId' | 'selector';

export type ClickActionResult = {
  clicked: boolean;
  target: string;
  pageClosedAfterClick?: boolean;
  /** Mobile: the keyboard covered the target and was dismissed first. */
  keyboardDismissed?: boolean;
  /**
   * Browser: the target was a visually hidden checkbox or radio, so its label
   * was clicked instead.
   */
  clickedLabel?: boolean;
};

export type ClickOptions = {
  /**
   * Mobile: when the software keyboard covers the target, dismiss it and tap
   * once more. Ignored by the browser driver.
   */
  dismissKeyboard?: boolean;
  /**
   * Fail with `MM_TARGET_NOT_FOUND` when the target is not there after
   * `MISSING_TARGET_WAIT_MS`, instead of waiting for the whole timeout.
   * Only for a call without an explicit timeout: a caller that gives one
   * wants to wait that long for a target that appears late. Ignored by the
   * browser `type`.
   */
  failFastWhenMissing?: boolean;
};

export type TypeOptions = Pick<ClickOptions, 'failFastWhenMissing'>;

export type TypeActionResult = {
  typed: boolean;
  target: string;
  textLength: number;
};

/**
 * What `scrollToElement` did. Mobile reports the swipe count and whether the
 * element is in the viewport (device-mcp only returns after checking it);
 * the browser reports nothing extra.
 */
export type ScrollToElementOutcome = {
  swipes?: number;
  inViewport?: boolean;
  bounds?: { x: number; y: number; width: number; height: number };
};

/** What `waitForElementGone` saw on the way to absent. */
export type WaitGoneOutcome = {
  /**
   * Whether the target was seen before it was found absent: on mobile, in
   * any snapshot; on the browser, visible at the first read or while waiting
   * for it with `minWaitMs`.
   */
  wasPresent: boolean;
  /** Mobile: the warnings of the device read that found the target absent. */
  warnings?: string[];
};

export type GetTextActionResult = {
  text: string;
  target: string;
  length: number;
};

export type InspectActionResult = {
  target: string;
  tagName: string;
  attributes: Record<string, string>;
  disabled: boolean;
  readOnly: boolean;
  styles: Record<string, string>;
  effectiveOpacity: number;
};

export type HoverActionResult = {
  hovered: boolean;
  target: string;
};

export type PlatformScreenshotOptions = {
  name: string;
  fullPage?: boolean;
  selector?: string;
  includeBase64?: boolean;
  /**
   * Browser: how long to wait for `selector` to appear, in ms. Without it, a
   * selector that matches nothing fails after `MISSING_TARGET_WAIT_MS`.
   */
  timeoutMs?: number;
};

export type WithinScope = {
  type: TargetType;
  value: string;
};

export type AccessibilityTree = {
  nodes: A11yNodeTrimmed[];
  refMap: Map<string, string>;
  warnings?: string[];
};

/**
 * One snapshot of the screen: the accessibility tree, and the test IDs of the
 * same snapshot.
 */
export type ScreenCapture = AccessibilityTree & {
  /**
   * Lists the test IDs of this snapshot (no new snapshot).
   *
   * @param limit - Maximum number of test IDs to return.
   */
  getTestIds(limit?: number): Promise<TestIdItem[]>;
};

/**
 * Hermes defaults of a mobile session, kept from the launch so `cdp` and
 * `hermes-targets` do not fall back to another Metro port or device between
 * calls. A per-call option still overrides them.
 */
export type HermesDefaults = {
  /** Metro inspector proxy port of the session. */
  metroPort?: number;
  /** Device the session runs on (informational). */
  deviceId?: string;
  /** Hermes app bundle identifier of the session. */
  appId?: string;
};

/** The part of the session's persistent Hermes client that event sources use. */
export type HermesEventClient = Pick<
  HermesClient,
  'connect' | 'send' | 'on' | 'off'
>;

export type IPlatformDriver = {
  /** Release resources owned by this driver. Idempotent; does not shut down the device. */
  dispose?(): Promise<void>;

  /**
   * Waits for the target, then clicks it. When `signal` is aborted while the
   * driver waits for the target, the driver throws the abort reason and does
   * not click. A click that already started is not cancelled.
   */
  click(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
    signal?: AbortSignal,
    options?: ClickOptions,
  ): Promise<ClickActionResult>;

  /**
   * Waits for the target, then types into it. When `signal` is aborted while
   * the driver waits for the target, the driver throws the abort reason and
   * does not type. Typing that already started is not cancelled.
   */
  type(
    targetType: TargetType,
    targetValue: string,
    text: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
    signal?: AbortSignal,
    options?: TypeOptions,
  ): Promise<TypeActionResult>;

  waitForElement(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
  ): Promise<void>;

  waitForElementGone(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
    minWaitMs?: number,
  ): Promise<WaitGoneOutcome>;

  getText(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
  ): Promise<GetTextActionResult>;

  /**
   * Waits for the target, then reads its attributes, disabled and read-only
   * flags, and the computed value of each of `styles`. Browser only.
   */
  inspect?(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    styles: string[],
    within?: WithinScope,
  ): Promise<InspectActionResult>;

  /**
   * Waits for the target, then moves the pointer over it. When `signal` is
   * aborted while the driver waits for the target, the driver throws the
   * abort reason and does not hover. Browser only.
   */
  hover?(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    timeoutMs: number,
    within?: WithinScope,
    signal?: AbortSignal,
  ): Promise<HoverActionResult>;

  /**
   * @param rootSelector - Optional CSS selector that scopes the tree.
   * @param frame - Browser only: an iframe element and the prefix of the
   * refs of its nodes; the tree is then the content of that iframe only.
   */
  getAccessibilityTree(
    rootSelector?: string,
    frame?: FrameSnapshotTarget,
  ): Promise<AccessibilityTree>;

  getTestIds(limit?: number): Promise<TestIdItem[]>;

  /**
   * Takes one snapshot and returns both the accessibility tree and its test
   * IDs, so they describe the same screen. Optional: without it, callers use
   * `getAccessibilityTree` and `getTestIds` (two snapshots).
   */
  captureScreen?(): Promise<ScreenCapture>;

  screenshot(options: PlatformScreenshotOptions): Promise<ScreenshotResult>;

  getAppState(): Promise<ExtensionState>;

  getCurrentUrl(): string;

  getPlatform(): PlatformType;

  cdp(input: CdpInput): Promise<CdpOutcome>;

  /**
   * Browser: waits for the target to be visible, then scrolls it into view
   * (`direction` and `maxAttempts` are ignored). Mobile: swipes until the
   * target is inside the viewport (`timeoutMs` is ignored, `within` is
   * rejected).
   */
  scrollToElement?(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    direction?: 'up' | 'down' | 'auto',
    maxAttempts?: number,
    timeoutMs?: number,
    within?: WithinScope,
  ): Promise<ScrollToElementOutcome>;

  // ---- Mobile-specific (optional) ----

  swipe?(
    direction: 'up' | 'down' | 'left' | 'right',
    startX?: number,
    startY?: number,
    distance?: number,
  ): Promise<void>;

  longPress?(
    targetType: TargetType,
    targetValue: string,
    refMap: Map<string, string>,
    durationMs?: number,
  ): Promise<void>;

  tapCoordinates?(x: number, y: number): Promise<void>;

  dismissKeyboard?(): Promise<void>;

  dismissAlert?(accept: boolean): Promise<void>;

  getAlertText?(): Promise<string>;

  getWindowSize?(): Promise<{ width: number; height: number }>;

  openApp?(bundleId: string): Promise<void>;

  closeApp?(bundleId: string): Promise<void>;

  pressButton?(button: DeviceButtonName): Promise<void>;

  getDeviceContexts?(): Promise<string[]>;

  setDeviceContext?(contextName: string): Promise<void>;

  getClipboard?(): Promise<string>;

  setClipboard?(text: string): Promise<void>;

  startScreenRecording?(outputPath?: string): Promise<void>;

  stopScreenRecording?(): Promise<string>;

  getLogs?(
    durationSeconds?: number,
    filter?: string,
  ): Promise<{
    entries: { timestamp: string; level: string; message: string }[];
    source: string;
  }>;

  hermesTargets?(input: HermesTargetsInput): Promise<HermesTargetsResult>;

  /**
   * Mobile: keeps the session defaults for the Hermes tools (the launch Metro
   * port, device and app id), so they apply to later calls without the caller
   * passing them again. Browser drivers do not implement it.
   */
  setHermesDefaults?(defaults: HermesDefaults): void;

  /**
   * Mobile: the session's persistent Hermes client, for the session event
   * sources (`mm logs`). Undefined when the client cannot be created.
   */
  getHermesEventClient?(): Promise<HermesEventClient | undefined>;

  generateLocators?(): Promise<ElementLocatorInfo[]>;
};
