import { describe, expect, it, vi } from 'vitest';

import { readAppState } from './app-state.js';
import type {
  ExtensionState,
  StateSnapshotCapability,
} from '../../capabilities/types.js';
import type { IPlatformDriver, PlatformType } from '../../platform/types.js';
import type { ToolContext } from '../../types/http.js';
import { createMockSessionManager } from '../test-utils/mock-factories.js';

const STUB: ExtensionState = {
  isLoaded: true,
  extensionId: 'io.metamask',
  source: 'stub',
};

const APP: ExtensionState = {
  isLoaded: true,
  extensionId: 'io.metamask',
  isUnlocked: true,
  currentScreen: 'home',
};

function setup(
  platform: PlatformType,
  capability?: Pick<StateSnapshotCapability, 'getState'>,
) {
  const sessionManager = createMockSessionManager({
    sessionState: { extensionId: 'io.metamask' } as never,
  });
  const context = {
    sessionManager,
    workflowContext: { stateSnapshot: capability },
  } as unknown as Pick<ToolContext, 'sessionManager' | 'workflowContext'>;
  const driver = {
    getPlatform: () => platform,
    getAppState: vi.fn().mockResolvedValue(STUB),
  } as unknown as IPlatformDriver;
  return { context, driver };
}

describe('readAppState', () => {
  it.each(['ios', 'android'] as const)(
    'reads the state through the capability on %s',
    async (platform) => {
      const getState = vi.fn().mockResolvedValue(APP);
      const { context, driver } = setup(platform, { getState });

      expect(await readAppState(context, driver)).toStrictEqual({
        source: 'app',
        ...APP,
      });
      expect(getState).toHaveBeenCalledWith(undefined, {
        extensionId: 'io.metamask',
      });
      expect(driver.getAppState).not.toHaveBeenCalled();
    },
  );

  it('uses the capability of the session manager when the workflow context has none', async () => {
    const getState = vi.fn().mockResolvedValue(APP);
    const { context, driver } = setup('ios');
    vi.mocked(
      context.sessionManager.getStateSnapshotCapability,
    ).mockReturnValue({ getState, detectCurrentScreen: vi.fn() });

    expect(await readAppState(context, driver)).toStrictEqual({
      source: 'app',
      ...APP,
    });
  });

  it('merges a stub from the capability over the fallback state', async () => {
    const getState = vi.fn().mockResolvedValue({ ...STUB, hint: 'no Metro' });
    const { context, driver } = setup('android', { getState });
    const fallback = vi.fn().mockResolvedValue({
      isLoaded: true,
      extensionId: 'io.metamask',
      isUnlocked: false,
    });

    expect(await readAppState(context, driver, fallback)).toStrictEqual({
      isLoaded: true,
      extensionId: 'io.metamask',
      isUnlocked: false,
      source: 'stub',
      hint: 'no Metro',
    });
  });

  it('uses the driver state on the browser', async () => {
    const getState = vi.fn();
    const { context, driver } = setup('browser', { getState });

    expect(await readAppState(context, driver)).toStrictEqual(STUB);
    expect(getState).not.toHaveBeenCalled();
  });

  it('uses the driver state on mobile without a capability', async () => {
    const { context, driver } = setup('ios');

    expect(await readAppState(context, driver)).toStrictEqual(STUB);
  });

  it('returns the fallback as a stub with a hint when the capability throws', async () => {
    const { context, driver } = setup('android', {
      getState: vi.fn().mockRejectedValue(new Error('Metro is not running')),
    });
    const fallback = vi.fn().mockResolvedValue({
      isLoaded: true,
      extensionId: 'io.metamask',
      isUnlocked: false,
    });

    expect(await readAppState(context, driver, fallback)).toStrictEqual({
      isLoaded: true,
      extensionId: 'io.metamask',
      isUnlocked: false,
      source: 'stub',
      hint: 'The app state could not be read: Metro is not running',
    });
  });
});
