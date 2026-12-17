/**
 * Error classification utilities for tool handlers.
 *
 * These utilities help classify errors into specific error codes
 * based on error message patterns.
 */

import { stripVTControlCharacters } from 'node:util';

import { ErrorCodes } from './types';
import { extractErrorMessage } from '../utils';

const ERROR_PATTERNS = {
  targetNotFound: [
    'Unknown a11yRef',
    'not found',
    'No element found',
    'Timeout waiting for selector',
    'matched 0 elements',
    // An ambiguous selector: Playwright's strict mode found several elements.
    'strict mode violation',
  ],
  timeout: ['Timeout', 'exceeded', 'timed out'],
  notEditable: ['element is not editable'],
  navigation: ['Navigation failed', 'net::ERR'],
  pageClosed: [
    'Target page, context or browser has been closed',
    'page has been closed',
    'context has been closed',
    'browser has been closed',
    'Target closed',
    'Session closed',
  ],
} as const;

/**
 * Call log lines that only say Playwright retries the action. Most logs of a
 * timed-out click end with them, after the line that says why it failed.
 */
const CALL_LOG_RETRY_LINE = /^(retrying \w+ action|waiting \d+ms)\b/u;

/**
 * Returns the last step of the call log in a Playwright error, without the
 * retry lines, for example `<div class="modal"> intercepts pointer events`
 * or `locator resolved to hidden <input type="checkbox"/>`.
 *
 * @param error - The error thrown by a Playwright action.
 * @returns The last step, or undefined when the error has no call log.
 */
export function lastPlaywrightLogStep(error: unknown): string | undefined {
  const message = extractErrorMessage(error);
  const marker = message.indexOf('Call log:');
  if (marker === -1) {
    return undefined;
  }
  // With colors on (a TTY or FORCE_COLOR), Playwright dims each log line.
  const steps = stripVTControlCharacters(
    message.slice(marker + 'Call log:'.length),
  )
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^-\s*/u, '')
        .replace(/^\d+ × /u, ''),
    )
    .filter((line) => line !== '' && !CALL_LOG_RETRY_LINE.test(line));
  return steps.at(-1);
}

/**
 * Check if an error indicates the page was closed.
 *
 * @param error - The error to check for page closure indicators
 * @returns True if the error indicates the page was closed
 */
export function isPageClosedError(error: unknown): boolean {
  const message = extractErrorMessage(error);
  return ERROR_PATTERNS.pageClosed.some((pattern) => message.includes(pattern));
}

/**
 * `wait_for` with `gone`: the target is still there at the timeout. A class,
 * not a message pattern: the target (for example `text=Token not found`) can
 * contain "not found".
 */
export class TargetStillPresentError extends Error {
  /**
   * @param timeoutMs - The timeout that expired.
   * @param target - The target, as `<type>:<value>`.
   * @param where - `page` (browser) or `screen` (mobile).
   */
  constructor(timeoutMs: number, target: string, where: 'page' | 'screen') {
    super(
      `Timeout ${timeoutMs}ms exceeded: ${target} is still on the ${where}`,
    );
    this.name = 'TargetStillPresentError';
  }
}

/**
 * Reads the mobile driver's `MobileRefError`, which already carries the
 * agent-facing code and its own hint.
 *
 * @param error - The thrown error.
 * @returns The code, message and hint, or undefined for other errors.
 */
export function readTargetRefError(
  error: unknown,
): { code: string; message: string; hint?: string } | undefined {
  const typed = error as { code?: unknown; hint?: unknown } | null | undefined;
  if (typed?.code !== ErrorCodes.MM_TARGET_NOT_FOUND) {
    return undefined;
  }
  return {
    code: ErrorCodes.MM_TARGET_NOT_FOUND,
    message: extractErrorMessage(error),
    ...(typeof typed.hint === 'string' ? { hint: typed.hint } : {}),
  };
}

/**
 * Classify an interaction error into a specific error code.
 *
 * @param error - The error to classify
 * @param fallbackCode - The fallback error code if no pattern matches
 * @returns Object with error code, message and optional hint
 */
export function classifyInteractionError(
  error: unknown,
  fallbackCode: string,
): {
  code: string;
  message: string;
  hint?: string;
} {
  const message = extractErrorMessage(error);

  const refError = readTargetRefError(error);
  if (refError) {
    return refError;
  }

  if (error instanceof TargetStillPresentError) {
    return { code: ErrorCodes.MM_WAIT_TIMEOUT, message };
  }

  // Typed device-mcp errors first: their messages can contain "not found"
  // or "timed out" text that the patterns below would misread.
  const deviceCode = (error as { code?: unknown } | null | undefined)?.code;
  if (deviceCode === 'TARGET_OBSCURED') {
    return { code: ErrorCodes.MM_TARGET_OBSCURED, message };
  }
  if (deviceCode === 'ELEMENT_NOT_IN_VIEWPORT') {
    return { code: ErrorCodes.MM_TARGET_NOT_VISIBLE, message };
  }

  // Page-closed takes priority — the browser/context is gone, so no other
  // classification is meaningful.
  for (const pattern of ERROR_PATTERNS.pageClosed) {
    if (message.includes(pattern)) {
      return { code: ErrorCodes.MM_PAGE_CLOSED, message };
    }
  }

  for (const pattern of ERROR_PATTERNS.targetNotFound) {
    if (message.includes(pattern)) {
      return { code: ErrorCodes.MM_TARGET_NOT_FOUND, message };
    }
  }

  for (const pattern of ERROR_PATTERNS.timeout) {
    if (message.includes(pattern)) {
      return { code: ErrorCodes.MM_WAIT_TIMEOUT, message };
    }
  }

  return { code: fallbackCode, message: `Operation failed: ${message}` };
}

/**
 * Classify a click error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyClickError(error: unknown): {
  code: string;
  message: string;
  hint?: string;
} {
  return classifyInteractionError(error, ErrorCodes.MM_CLICK_FAILED);
}

/**
 * Classify a type error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyTypeError(error: unknown): {
  code: string;
  message: string;
  hint?: string;
} {
  const message = extractErrorMessage(error);
  if (ERROR_PATTERNS.notEditable.some((pattern) => message.includes(pattern))) {
    return { code: ErrorCodes.MM_ELEMENT_NOT_EDITABLE, message };
  }
  return classifyInteractionError(error, ErrorCodes.MM_TYPE_FAILED);
}

/**
 * Classify a wait error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyWaitError(error: unknown): {
  code: string;
  message: string;
  hint?: string;
} {
  return classifyInteractionError(error, ErrorCodes.MM_WAIT_TIMEOUT);
}

/**
 * Classify a get-text error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyGetTextError(error: unknown): {
  code: string;
  message: string;
  hint?: string;
} {
  return classifyInteractionError(error, ErrorCodes.MM_GETTEXT_FAILED);
}

/**
 * Classify an inspect error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyInspectError(error: unknown): {
  code: string;
  message: string;
} {
  return classifyInteractionError(error, ErrorCodes.MM_INSPECT_FAILED);
}

/**
 * Classify a hover error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyHoverError(error: unknown): {
  code: string;
  message: string;
} {
  return classifyInteractionError(error, ErrorCodes.MM_HOVER_FAILED);
}

/**
 * Classify a navigation error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyNavigationError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  for (const pattern of ERROR_PATTERNS.navigation) {
    if (message.includes(pattern)) {
      return { code: ErrorCodes.MM_NAVIGATION_FAILED, message };
    }
  }

  for (const pattern of ERROR_PATTERNS.timeout) {
    if (message.includes(pattern)) {
      return { code: ErrorCodes.MM_WAIT_TIMEOUT, message };
    }
  }

  for (const pattern of ERROR_PATTERNS.pageClosed) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_NAVIGATION_FAILED,
        message: `Page closed during navigation: ${message}`,
      };
    }
  }

  return {
    code: ErrorCodes.MM_NAVIGATION_FAILED,
    message: `Navigation failed: ${message}`,
  };
}

/**
 * Classify a tab operation error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyTabError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  if (message.includes('not found') || message.includes('No tab found')) {
    return { code: ErrorCodes.MM_TAB_NOT_FOUND, message };
  }

  for (const pattern of ERROR_PATTERNS.timeout) {
    if (message.includes(pattern)) {
      return { code: ErrorCodes.MM_WAIT_TIMEOUT, message };
    }
  }

  for (const pattern of ERROR_PATTERNS.pageClosed) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_NAVIGATION_FAILED,
        message: `Tab operation failed - page closed: ${message}`,
      };
    }
  }

  return {
    code: ErrorCodes.MM_NAVIGATION_FAILED,
    message: `Tab operation failed: ${message}`,
  };
}

/**
 * Classify a notification wait error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyNotificationError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  for (const pattern of ERROR_PATTERNS.timeout) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_NOTIFICATION_TIMEOUT,
        message: `Notification popup did not appear: ${message}`,
      };
    }
  }

  for (const pattern of ERROR_PATTERNS.pageClosed) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_NOTIFICATION_TIMEOUT,
        message: `Browser closed while waiting for notification: ${message}`,
      };
    }
  }

  return {
    code: ErrorCodes.MM_NOTIFICATION_TIMEOUT,
    message: `Notification popup did not appear: ${message}`,
  };
}

/**
 * Classify a discovery tool error (list_testids, accessibility_snapshot, describe_screen).
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyDiscoveryError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  for (const pattern of ERROR_PATTERNS.pageClosed) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_PAGE_CLOSED,
        message: `Page closed during discovery: ${message}`,
      };
    }
  }

  for (const pattern of ERROR_PATTERNS.timeout) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_WAIT_TIMEOUT,
        message: `Discovery timed out: ${message}`,
      };
    }
  }

  if (
    message.startsWith('Frame not found') ||
    message.startsWith('Unknown a11yRef')
  ) {
    return { code: ErrorCodes.MM_TARGET_NOT_FOUND, message };
  }

  return {
    code: ErrorCodes.MM_DISCOVERY_FAILED,
    message: `Discovery failed: ${message}`,
  };
}

/**
 * Classify a screenshot error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyScreenshotError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  for (const pattern of ERROR_PATTERNS.pageClosed) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_PAGE_CLOSED,
        message: `Page closed during screenshot: ${message}`,
      };
    }
  }

  for (const pattern of ERROR_PATTERNS.targetNotFound) {
    if (message.includes(pattern)) {
      return { code: ErrorCodes.MM_TARGET_NOT_FOUND, message };
    }
  }

  return {
    code: ErrorCodes.MM_SCREENSHOT_FAILED,
    message: `Screenshot failed: ${message}`,
  };
}

/**
 * Classify a state tool error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyStateError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  for (const pattern of ERROR_PATTERNS.pageClosed) {
    if (message.includes(pattern)) {
      return {
        code: ErrorCodes.MM_PAGE_CLOSED,
        message: `Page closed during state retrieval: ${message}`,
      };
    }
  }

  return {
    code: ErrorCodes.MM_STATE_FAILED,
    message: `State retrieval failed: ${message}`,
  };
}

/**
 * Classify a seeding/contract deployment error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifySeedingError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  if (message.includes('not found') || message.includes('Unknown contract')) {
    return { code: ErrorCodes.MM_CONTRACT_NOT_FOUND, message };
  }

  return {
    code: ErrorCodes.MM_SEED_FAILED,
    message: `Contract operation failed: ${message}`,
  };
}

/**
 * Classify a context switching error.
 *
 * @param error - The error to classify
 * @returns Object with error code and message
 */
export function classifyContextError(error: unknown): {
  code: string;
  message: string;
} {
  const message = extractErrorMessage(error);

  if (message.includes(ErrorCodes.MM_CONTEXT_SWITCH_BLOCKED)) {
    return { code: ErrorCodes.MM_CONTEXT_SWITCH_BLOCKED, message };
  }

  return {
    code: ErrorCodes.MM_SET_CONTEXT_FAILED,
    message: `Context switch failed: ${message}`,
  };
}
