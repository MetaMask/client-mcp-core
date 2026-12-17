import type { TestIdItem, A11yNodeTrimmed } from './discovery.js';
import type {
  ConsoleLevel,
  ConsoleRecord,
  EventKind,
  EventPage,
  EventSummary,
  NetworkRecord,
  NetworkStats,
} from './events.js';
import type {
  NetworkMockContext,
  NetworkMockPendingContext,
  NetworkMockRequestRecord,
  NetworkMockRouteRule,
  NetworkMockSummary,
  TabRole,
} from './tool-inputs.js';
import type { ExtensionState } from '../../capabilities/types.js';

export type BuildToolResult = {
  buildType: 'build:test';
  extensionPathResolved: string;
};

export type LaunchPrerequisite = {
  step: string;
  description: string;
};

export type LaunchResult = {
  sessionId: string;
  extensionId: string;
  state: ExtensionState;
  prerequisites?: LaunchPrerequisite[];
};

export type CleanupResult = {
  cleanedUp: boolean;
};

export type GetStateResult = {
  state: ExtensionState;
  tabs?: {
    active: TabInfo;
    tracked: TabInfo[];
  };
};

export type NavigateResult = {
  navigated: boolean;
  currentUrl: string;
};

export type ReloadResult = {
  reloaded: boolean;
  currentUrl: string;
};

export type WaitForNotificationResult = {
  found: boolean;
  pageUrl: string;
};

export type ListTestIdsResult = {
  items: TestIdItem[];
};

export type AccessibilitySnapshotResult = {
  nodes: A11yNodeTrimmed[];
  warnings?: string[];
};

export type ScreenshotInfo = {
  path: string;
  width?: number;
  height?: number;
  pointWidth?: number;
  pointHeight?: number;
  scale?: number;
  base64?: string | null;
} | null;

export type DescribeScreenResult = {
  state: ExtensionState;
  activeTab?: TabInfo;
  testIds: {
    items: TestIdItem[];
  };
  a11y: {
    nodes: A11yNodeTrimmed[];
  };
  screenshot: ScreenshotInfo;
  warnings?: string[];
};

export type ScreenshotToolResult = {
  path: string;
  width?: number;
  height?: number;
  pointWidth?: number;
  pointHeight?: number;
  scale?: number;
  base64?: string;
};

export type ClickResult = {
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
  /**
   * Mobile, with an observation: whether the screen after the click differs
   * from the last screen the agent received. `false` is a hint (many taps
   * change nothing, e.g. the open tab), not an error.
   */
  screenChanged?: boolean;
};

export type TypeResult = {
  typed: boolean;
  target: string;
  textLength: number;
};

export type WaitForResult = {
  found: boolean;
  /** The call waited for the target to be absent, and it is. */
  gone?: true;
  target: string;
  /**
   * Only with `gone`: whether the target was seen before it was found
   * absent (on mobile, in any read). `false` means it was never there,
   * which a typo also produces.
   */
  wasPresent?: boolean;
  /**
   * Mobile, with `gone`: the device read that found the target absent was
   * partial, so the target may only be missing from that read.
   */
  warnings?: string[];
};

export type GetTextResult = {
  text: string;
  target: string;
  length: number;
};

export type InspectResult = {
  target: string;
  tagName: string;
  attributes: Record<string, string>;
  disabled: boolean;
  readOnly: boolean;
  styles: Record<string, string>;
  /** Opacity of the element times that of its ancestors. */
  effectiveOpacity: number;
};

export type HoverResult = {
  hovered: boolean;
  target: string;
};

export type UnhoverResult = {
  unhovered: boolean;
};

export type ViewportSize = {
  width: number;
  height: number;
};

export type SetViewportResult = ViewportSize & {
  /** The size before the first `set_viewport` on this page. */
  original: ViewportSize;
};

export type ResetViewportResult = {
  /** False when `set_viewport` was not used on this page: nothing changed. */
  reset: boolean;
  /** The viewport after the reset (null: the page has no fixed viewport). */
  viewport: ViewportSize | null;
};

export type StepResult = {
  tool: string;
  ok: boolean;
  result?: unknown;
  error?: {
    code: string;
    message: string;
    hint?: string;
    details?: unknown;
  };
  meta: {
    durationMs: number;
    timestamp: string;
    skipped?: boolean;
  };
};

export type RunStepsResult = {
  steps: StepResult[];
  summary: {
    ok: boolean;
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
    durationMs: number;
  };
};

export type TabInfo = {
  role: TabRole;
  url: string;
};

export type SwitchToTabResult = {
  switched: boolean;
  activeTab: TabInfo;
};

export type CloseTabResult = {
  closed: boolean;
  closedUrl: string;
};

export type ClipboardResult = {
  action: 'write' | 'read';
  success: boolean;
  text?: string;
};

export type CdpResult = {
  method: string;
  result: unknown;
};

export type CdpOutcome =
  | { ok: true; result: unknown }
  | { ok: false; code: string; message: string };

export type HermesTargetInfo = {
  id?: string;
  title?: string;
  appId?: string;
  logicalDeviceId?: string;
  nativePageReloads?: boolean;
  webSocketDebuggerUrl?: string;
};

export type HermesTargetsResult = {
  /** The Metro port this report used (per-call override, else the session's). */
  metroPort: number;
  expectedAppId: string;
  filterBypassed: boolean;
  metroDown: boolean;
  targetsDiscovered: number;
  candidates: HermesTargetInfo[];
  chosen?: { id?: string; logicalDeviceId?: string };
  ambiguous?: string;
  noTargetReason?: { code: string; message: string };
  /** The Metro port the session keeps (the launch `--metro-port`). */
  sessionMetroPort?: number;
  /** The pinned Hermes `logicalDeviceId` of the session, once a call pinned one. */
  pinnedDeviceId?: string;
  /** Whether the persistent Hermes connection of the session is open. */
  connected?: boolean;
  /** The device the session runs on, when the launch or consumer reported it. */
  deviceId?: string;
};

export type GetWindowSizeResult = {
  width: number;
  height: number;
};

export type LocatorSuggestionInfo = {
  strategy: 'identifier' | 'label' | 'text' | 'type';
  value: string;
  confidence: 'high' | 'medium' | 'low';
};

export type ElementLocatorInfo = {
  description: string;
  frame: { x: number; y: number; width: number; height: number };
  suggestions: LocatorSuggestionInfo[];
};

export type GenerateLocatorsResult = {
  locators: ElementLocatorInfo[];
};

/**
 * Where the rules intercept requests now. Empty without rules.
 */
export type NetworkMockCoverage = {
  /** The contexts whose requests the rules intercept now. */
  contexts: NetworkMockContext[];
  /**
   * The contexts not intercepted yet. `iframe` is normal while no snap runs:
   * each new snaps iframe is intercepted before its first request.
   */
  pending: NetworkMockPendingContext[];
};

export type MockNetworkResult =
  | ({
      action: 'add';
      added: number;
      rules: NetworkMockRouteRule[];
      summary: NetworkMockSummary;
    } & NetworkMockCoverage)
  | {
      action: 'clear';
      cleared: boolean;
      summary: NetworkMockSummary;
    }
  | ({
      action: 'list';
      rules: NetworkMockRouteRule[];
      summary: NetworkMockSummary;
    } & NetworkMockCoverage)
  | {
      action: 'requests';
      requests: NetworkMockRequestRecord[];
      summary: NetworkMockSummary;
    };

export type EventsResult =
  | {
      action: 'mark';
      /** Pass to `mm logs --cursor` and `mm network --cursor` later. */
      cursor: number;
      summary: EventSummary;
    }
  | {
      action: 'clear';
      cleared: EventKind[];
      summary: EventSummary;
    };

export type LogsResult =
  | EventPage<ConsoleRecord>
  | {
      action: 'configure';
      config: { levels: ConsoleLevel[] };
      summary: EventSummary;
    };

export type NetworkResult =
  | (EventPage<NetworkRecord> & { stats: NetworkStats })
  | {
      action: 'configure';
      config: { rpcErrors: boolean };
      summary: EventSummary;
    };

export type SetContextResult = {
  previousContext: 'e2e' | 'prod';
  newContext: 'e2e' | 'prod';
  availableCapabilities: string[];
};

export type GetContextResult = {
  currentContext: 'e2e' | 'prod';
  hasActiveSession: boolean;
  sessionId: string | null;
  capabilities: {
    available: string[];
  };
  canSwitchContext: boolean;
};

export type ScrollToElementResult = {
  scrolled: boolean;
  target: string;
  /** Swipes performed (0 when the element was already in view). */
  swipes?: number;
  /** Always true on success (the element is inside the viewport). */
  inViewport?: boolean;
  /** The element's frame after scrolling, in device points. */
  bounds?: { x: number; y: number; width: number; height: number };
};

export type DeviceSwipeResult = {
  swiped: boolean;
};

export type LongPressResult = {
  pressed: boolean;
  target: string;
};

export type TapCoordinatesResult = {
  tapped: boolean;
  x: number;
  y: number;
};

export type DismissKeyboardResult = {
  dismissed: boolean;
};

export type DismissAlertResult = {
  dismissed: boolean;
  accepted: boolean;
};

export type GetAlertTextResult = {
  text: string;
};

export type OpenAppResult = {
  opened: boolean;
  bundleId: string;
};

export type CloseAppResult = {
  closed: boolean;
  bundleId: string;
};

export type PressButtonResult = {
  pressed: boolean;
  button: string;
};

export type DeviceContextResult =
  | {
      action: 'list';
      contexts: string[];
    }
  | {
      action: 'switch';
      switched: boolean;
      name: string;
    };

export type DeviceClipboardResult =
  | {
      action: 'read';
      text: string;
    }
  | {
      action: 'write';
      success: boolean;
    };

export type ScreenRecordingResult =
  | {
      action: 'start';
      recording: boolean;
    }
  | {
      action: 'stop';
      path: string;
    };

export type DeviceLogsResult = {
  entries: { timestamp: string; level: string; message: string }[];
  source: string;
};
