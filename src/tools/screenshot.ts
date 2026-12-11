import { classifyScreenshotError } from './error-classification.js';
import type {
  ScreenshotInput,
  ScreenshotToolResult,
  ScreenshotWithheld,
} from './types';
import { ErrorCodes } from './types';
import {
  resolveFrameSelector,
  resolveWithinScope,
  selectorInFrame,
} from './utils/frame-scope.js';
import { sensitiveScreenReason } from './utils/sensitive-screen.js';
import {
  createToolError,
  createToolSuccess,
  requireActiveSession,
} from './utils.js';
import type { ToolContext, ToolResponse } from '../types/http.js';

/**
 * Captures a screenshot of the current page.
 *
 * @param input - The screenshot options including name, selector, and base64 flag.
 * @param context - The tool execution context.
 * @returns The screenshot metadata and optional base64 data.
 */
export async function screenshotTool(
  input: ScreenshotInput,
  context: ToolContext,
): Promise<ToolResponse<ScreenshotToolResult | ScreenshotWithheld>> {
  const missingSession = requireActiveSession<ScreenshotToolResult>(context);
  if (missingSession) {
    return missingSession;
  }

  if (!context.driver) {
    return createToolError(
      ErrorCodes.MM_NO_ACTIVE_SESSION,
      'No platform driver available',
    );
  }

  const frame = resolveWithinScope(input.frame);
  if (frame && context.driver.getPlatform() !== 'browser') {
    return createToolError(
      ErrorCodes.MM_TOOL_NOT_SUPPORTED_ON_PLATFORM,
      `frame is not supported on ${context.driver.getPlatform()} platform`,
    );
  }

  try {
    // No limit: the sensitive test ID can come after the first 150. A screen
    // that cannot be read fails the call: no screenshot.
    const withheld = sensitiveScreenReason(
      await context.driver.getTestIds(Number.MAX_SAFE_INTEGER),
    );
    if (withheld) {
      return createToolSuccess({ withheld: true, reason: withheld });
    }

    const screenshotName = input.name ?? `screenshot-${Date.now()}`;
    let { selector } = input;
    if (frame) {
      const frameSelector = resolveFrameSelector(frame, context.refMap);
      selector = selector
        ? selectorInFrame(frameSelector, selector)
        : frameSelector;
    }
    const result = await context.driver.screenshot({
      name: screenshotName,
      fullPage: input.fullPage ?? true,
      selector,
      includeBase64: input.includeBase64,
      ...(selector !== undefined && input.timeoutMs !== undefined
        ? { timeoutMs: input.timeoutMs }
        : {}),
    });

    const response: ScreenshotToolResult = {
      path: result.path,
      ...(result.width === undefined ? {} : { width: result.width }),
      ...(result.height === undefined ? {} : { height: result.height }),
    };

    if (input.includeBase64) {
      response.base64 = result.base64;
    }

    return createToolSuccess(response);
  } catch (error) {
    const errorInfo = classifyScreenshotError(error);
    return createToolError(errorInfo.code, errorInfo.message);
  }
}
