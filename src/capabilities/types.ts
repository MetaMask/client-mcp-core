import type { Page, BrowserContext } from '@playwright/test';

export type StateMode = 'default' | 'onboarding' | 'custom';

export type NetworkMode = 'localhost' | 'fork' | 'custom';

export type NetworkConfig = {
  mode?: NetworkMode;
  chainId?: number;
  rpcUrl?: string;
  forkBlockNumber?: number;
  chainName?: string;
  nativeCurrency?: {
    symbol: string;
    decimals: number;
  };
};

export type FixtureData = {
  data: Record<string, unknown>;
  meta?: {
    version: number;
  };
};

export type PortsConfig = {
  anvil?: number;
  fixtureServer?: number;
};

export type ScreenshotOptions = {
  name: string;
  fullPage?: boolean;
  selector?: string;
  timestamp?: boolean;
  page?: Page;
};

export type ScreenshotResult = {
  path: string;
  base64: string;
  width?: number;
  height?: number;
  /** Mobile: the window size in `bounds` / `tap-coordinates` units. */
  pointWidth?: number;
  pointHeight?: number;
  /** Mobile: image pixels per `bounds` unit (`width / pointWidth`). */
  scale?: number;
};

export type ScreenName = string;

/**
 * App state returned by `get_state` and `launch`. Fields the platform cannot
 * read are omitted rather than guessed (for example, the mobile driver only
 * knows whether the app is running).
 */
export type ExtensionState = {
  isLoaded: boolean;
  /** Omitted on platforms with no URL concept (mobile). */
  currentUrl?: string;
  extensionId: string;
  isUnlocked?: boolean;
  currentScreen?: ScreenName;
  accountAddress?: string | null;
  networkName?: string | null;
  chainId?: number | null;
  balance?: string | null;
  /**
   * `'app'` when the state was read from the app. `'stub'` when it is
   * partial: fields that were not read from the app are omitted (for
   * example, the mobile driver only knows `isLoaded` and `extensionId`; a
   * consumer may add fields it did read). Absent on the browser, where the
   * state is read from the page.
   */
  source?: 'app' | 'stub';
  /** With `source: 'stub'`: why the app was not read, and what to check. */
  hint?: string;
  /** Mobile: the app's Engine (its controllers) is initialized. */
  engineReady?: boolean;
  activeTab?: {
    role: string;
    url: string;
    title?: string;
  };
};

export type LaunchOptions = {
  extensionPath?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  slowMo?: number;
  autoBuild?: boolean;
  stateMode?: StateMode;
  fixture?: FixtureData;
  ports?: PortsConfig;
  seedContracts?: string[];
};

export type BrowserSession = {
  context: BrowserContext;
  extensionPage: Page;
  extensionId: string;
};

export type BuildOptions = {
  buildType?: string;
  force?: boolean;
};

export type BuildResult = {
  success: boolean;
  extensionPath: string;
  durationMs: number;
  error?: string;
};

export type WalletState = FixtureData;

export type DeployOptions = {
  hardfork?: string;
  deployerOptions?: {
    fromAddress?: string;
    fromPrivateKey?: string;
  };
};

export type ContractDeployment = {
  name: string;
  address: string;
  deployedAt: string;
};

export type ContractInfo = {
  name: string;
  address: string;
  deployedAt: string;
};

export type StateSnapshot = ExtensionState;

export type StateOptions = {
  extensionId?: string;
  chainId?: number;
};

export type OnboardOptions = {
  seedPhrase?: string;
  password?: string;
};

export type Observation = {
  state: ExtensionState;
  testIds: string[];
  a11yNodes: unknown[];
};

export type BuildCapability = {
  build(options?: BuildOptions): Promise<BuildResult>;
  getExtensionPath(): string;
  isBuilt(): Promise<boolean>;
};

export type FixtureCapability = {
  start(state: WalletState): Promise<void>;
  stop(): Promise<void>;
  getDefaultState(): WalletState;
  getOnboardingState(): WalletState;
  resolvePreset(presetName: string): WalletState;
};

export type ChainCapability = {
  start(): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;
  setPort(port: number): void;
};

export type ContractSeedingCapability = {
  deployContract(
    name: string,
    options?: DeployOptions,
  ): Promise<ContractDeployment>;
  deployContracts(
    names: string[],
    options?: DeployOptions,
  ): Promise<{
    deployed: ContractDeployment[];
    failed: {
      name: string;
      error: string;
    }[];
  }>;
  getContractAddress(name: string): string | null;
  listDeployedContracts(): ContractInfo[];
  getAvailableContracts(): string[];
  clearRegistry(): void;
  initialize(): void;
};

export type StateSnapshotCapability = {
  /** `page` is undefined on mobile. */
  getState(
    page: Page | undefined,
    options: StateOptions,
  ): Promise<StateSnapshot>;
  detectCurrentScreen(page: Page): Promise<string>;
};

export type MockServerCapability = {
  start(): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;
  getServer(): unknown;
  getPort(): number;
};
