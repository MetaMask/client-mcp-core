import type { ExtensionState } from '../../capabilities/types.js';
import type { IPlatformDriver } from '../../platform/types.js';
import type { ToolContext } from '../../types/http.js';
import { extractErrorMessage } from '../../utils';

/**
 * Reads the app state. On mobile, the consumer's state capability reads it
 * from the app (`source: 'app'` unless the capability marks it `'stub'`);
 * when the capability throws, the fallback state is returned as a stub with
 * a hint. The browser, and mobile without the capability, use the fallback.
 *
 * @param context - The tool context.
 * @param driver - The platform driver of the session.
 * @param fallback - Reads the state without the capability (default: the driver's).
 * @returns The app state.
 */
export async function readAppState(
  context: Pick<ToolContext, 'sessionManager' | 'workflowContext'>,
  driver: IPlatformDriver,
  fallback: () => Promise<ExtensionState> = async () => driver.getAppState(),
): Promise<ExtensionState> {
  const capability =
    context.workflowContext.stateSnapshot ??
    context.sessionManager.getStateSnapshotCapability?.();
  if (!capability || driver.getPlatform() === 'browser') {
    return fallback();
  }
  try {
    return {
      source: 'app',
      ...(await capability.getState(undefined, {
        extensionId: context.sessionManager.getSessionState()?.extensionId,
      })),
    };
  } catch (error) {
    return {
      ...(await fallback()),
      source: 'stub',
      hint: `The app state could not be read: ${extractErrorMessage(error)}`,
    };
  }
}
