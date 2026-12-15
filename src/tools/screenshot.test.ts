/**
 * Unit tests for screenshot tool handler.
 *
 * Tests screenshotTool with various options including base64 encoding,
 * selector scoping, and error handling.
 */

import { describe, it, expect, vi } from 'vitest';

import { screenshotTool } from './screenshot.js';
import { createMockSessionManager } from './test-utils/mock-factories.js';
import {
  createMockLocator,
  createMockPage,
} from './test-utils/mock-playwright.js';
import type { ScreenshotToolResult } from './types';
import { ErrorCodes } from './types/errors.js';
import { PlaywrightPlatformDriver } from '../platform/playwright-driver.js';
import type { ToolContext } from '../types/http.js';

function createMockContext(
  options: {
    hasActive?: boolean;
  } = {},
): ToolContext {
  const { hasActive = true } = options;
  const locator = createMockLocator();
  vi.spyOn(locator, 'first').mockReturnValue(locator);
  const page = createMockPage({ locatorMock: locator });
  const sessionManager = createMockSessionManager({ hasActive });

  return {
    sessionManager,
    page,
    refMap: new Map(),
    workflowContext: {},
    driver: hasActive
      ? new PlaywrightPlatformDriver(() => page, sessionManager as any)
      : undefined,
  } as unknown as ToolContext;
}

describe('screenshotTool', () => {
  describe('basic screenshot', () => {
    it('captures full page screenshot by default', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/screenshot.png',
        width: 1280,
        height: 720,
        base64: 'mock-base64',
      });

      const result = await screenshotTool({ name: 'test-screenshot' }, context);

      expect(result.ok).toBe(true);
      if (result.ok) {
        const shot = result.result as ScreenshotToolResult;
        expect(shot.path).toBe('/path/to/screenshot.png');
        expect(shot.width).toBe(1280);
        expect(shot.height).toBe(720);
        expect(shot.base64).toBeUndefined();
      }
      expect(context.sessionManager.screenshot).toHaveBeenCalledWith({
        name: 'test-screenshot',
        fullPage: true,
        selector: undefined,
      });
    });

    it('captures viewport-only screenshot when fullPage is false', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/screenshot.png',
        width: 1280,
        height: 720,
        base64: 'mock-base64',
      });

      const result = await screenshotTool(
        {
          name: 'viewport-screenshot',
          fullPage: false,
        },
        context,
      );

      expect(result.ok).toBe(true);
      expect(context.sessionManager.screenshot).toHaveBeenCalledWith({
        name: 'viewport-screenshot',
        fullPage: false,
        selector: undefined,
      });
    });

    it('omits dimensions when the platform cannot determine them', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/mobile-screenshot.png',
        base64: '',
      });

      const result = await screenshotTool(
        { name: 'mobile-screenshot' },
        context,
      );

      expect(result).toStrictEqual({
        ok: true,
        result: { path: '/path/to/mobile-screenshot.png' },
      });
    });

    it('returns the mobile coordinate space', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/mobile-screenshot.png',
        base64: '',
        width: 920,
        height: 2000,
        pointWidth: 402,
        pointHeight: 874,
        scale: 2.29,
      });

      const result = await screenshotTool(
        { name: 'mobile-screenshot' },
        context,
      );

      expect(result).toStrictEqual({
        ok: true,
        result: {
          path: '/path/to/mobile-screenshot.png',
          width: 920,
          height: 2000,
          pointWidth: 402,
          pointHeight: 874,
          scale: 2.29,
        },
      });
    });
  });

  describe('with base64 encoding', () => {
    it('includes base64 when includeBase64 is true', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/screenshot.png',
        width: 1280,
        height: 720,
        base64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      });

      const result = await screenshotTool(
        {
          name: 'base64-screenshot',
          includeBase64: true,
        },
        context,
      );

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect((result.result as ScreenshotToolResult).base64).toBe(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        );
      }
    });

    it('excludes base64 when includeBase64 is false', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/screenshot.png',
        width: 1280,
        height: 720,
        base64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      });

      const result = await screenshotTool(
        {
          name: 'no-base64-screenshot',
          includeBase64: false,
        },
        context,
      );

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect((result.result as ScreenshotToolResult).base64).toBeUndefined();
      }
    });
  });

  describe('with selector scoping', () => {
    it('captures screenshot of specific element', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/element-screenshot.png',
        width: 400,
        height: 200,
        base64: 'mock-base64',
      });

      const result = await screenshotTool(
        {
          name: 'element-screenshot',
          selector: '[data-testid="account-menu"]',
        },
        context,
      );

      expect(result.ok).toBe(true);
      if (result.ok) {
        const shot = result.result as ScreenshotToolResult;
        expect(shot.width).toBe(400);
        expect(shot.height).toBe(200);
      }
      expect(context.sessionManager.screenshot).toHaveBeenCalledWith({
        name: 'element-screenshot',
        fullPage: true,
        selector: '[data-testid="account-menu"]',
      });
    });

    it('combines selector with fullPage false', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/element-screenshot.png',
        width: 400,
        height: 200,
        base64: 'mock-base64',
      });

      const result = await screenshotTool(
        {
          name: 'element-viewport-screenshot',
          selector: '.modal-content',
          fullPage: false,
        },
        context,
      );

      expect(result.ok).toBe(true);
      expect(context.sessionManager.screenshot).toHaveBeenCalledWith({
        name: 'element-viewport-screenshot',
        fullPage: false,
        selector: '.modal-content',
      });
    });
  });

  describe('with frame scoping', () => {
    it.each([
      [
        'the iframe',
        { frame: { testId: 'chart' } },
        '[data-testid="chart"] >> xpath=descendant-or-self::iframe',
      ],
      [
        'an element inside the iframe',
        { frame: { selector: 'iframe.chart' }, selector: '.legend' },
        'iframe.chart >> xpath=descendant-or-self::iframe >> internal:control=enter-frame >> .legend',
      ],
    ])('captures %s', async (_label, input, selector) => {
      const context = createMockContext();
      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/frame.png',
        width: 400,
        height: 300,
        base64: 'mock-base64',
      });

      const result = await screenshotTool({ name: 'frame', ...input }, context);

      expect(result.ok).toBe(true);
      expect(context.sessionManager.screenshot).toHaveBeenCalledWith({
        name: 'frame',
        fullPage: true,
        selector,
      });
    });

    it('returns MM_TOOL_NOT_SUPPORTED_ON_PLATFORM for frame on mobile', async () => {
      const context = createMockContext();
      const driver = context.driver as any;
      context.driver = { ...driver, getPlatform: () => 'ios' };

      const result = await screenshotTool(
        { frame: { testId: 'chart' } },
        context,
      );

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(
          ErrorCodes.MM_TOOL_NOT_SUPPORTED_ON_PLATFORM,
        );
      }
    });

    it.each([
      [
        'holds no iframe',
        Object.assign(new Error('locator.waitFor: Timeout 2000ms exceeded.'), {
          name: 'TimeoutError',
        }),
        0,
        'matched 0 elements',
      ],
      [
        'holds several iframes',
        new Error(
          "locator.waitFor: Error: strict mode violation: locator('div').locator('xpath=descendant-or-self::iframe') resolved to 2 elements",
        ),
        2,
        'strict mode violation',
      ],
    ])(
      'returns MM_TARGET_NOT_FOUND when the frame target %s',
      async (_label, waitError, count, message) => {
        const context = createMockContext();
        const locator = createMockLocator();
        vi.mocked(locator.first).mockReturnValue(locator);
        vi.mocked(locator.waitFor).mockRejectedValue(waitError);
        vi.mocked(locator.count).mockResolvedValue(count);
        vi.mocked(context.page.locator).mockReturnValue(locator);

        const result = await screenshotTool(
          { frame: { testId: 'advanced-chart-iframe' } },
          context,
        );

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(ErrorCodes.MM_TARGET_NOT_FOUND);
          expect(result.error.message).toContain(message);
        }
      },
    );

    it('returns MM_TARGET_NOT_FOUND for an unknown frame ref', async () => {
      const result = await screenshotTool(
        { frame: { a11yRef: 'e4' } },
        createMockContext(),
      );

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(ErrorCodes.MM_TARGET_NOT_FOUND);
        expect(result.error.message).toContain('Unknown a11yRef: e4');
      }
    });
  });

  describe('with a selector timeout', () => {
    it('returns MM_TARGET_NOT_FOUND when the selector matches nothing', async () => {
      const context = createMockContext();
      vi.spyOn(context.driver as any, 'screenshot').mockRejectedValue(
        new Error(
          'Selector [data-testid="does-not-exist"] matched 0 elements after 2000ms',
        ),
      );

      const result = await screenshotTool(
        { selector: '[data-testid="does-not-exist"]' },
        context,
      );

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(ErrorCodes.MM_TARGET_NOT_FOUND);
        expect(result.error.message).toContain('matched 0 elements');
      }
    });

    it('passes an explicit timeout to the driver', async () => {
      const context = createMockContext();
      const screenshot = vi
        .spyOn(context.driver as any, 'screenshot')
        .mockResolvedValue({ path: '/path/to/screenshot.png', base64: '' });

      await screenshotTool({ selector: '.modal', timeoutMs: 2000 }, context);
      expect(screenshot).toHaveBeenLastCalledWith(
        expect.objectContaining({ selector: '.modal', timeoutMs: 2000 }),
      );

      await screenshotTool({ selector: '.modal' }, context);
      expect(screenshot.mock.calls[1][0]).not.toHaveProperty('timeoutMs');
    });

    /**
     * Builds a locator for an element that is added after `appearsAfterMs`
     * (never when undefined), as `waitFor` sees it.
     *
     * @param appearsAfterMs - When the element is added.
     * @param visible - Whether the element is visible once added.
     * @returns The locator.
     */
    function createLateLocator(
      appearsAfterMs: number | undefined,
      visible = true,
    ) {
      let attached = false;
      const timeoutError = (timeout: number): Error =>
        Object.assign(
          new Error(`locator.waitFor: Timeout ${timeout}ms exceeded.`),
          { name: 'TimeoutError' },
        );
      const locator = createMockLocator();
      vi.mocked(locator.first).mockReturnValue(locator);
      vi.mocked(locator.count).mockImplementation(async () =>
        attached ? 1 : 0,
      );
      vi.mocked(locator.waitFor).mockImplementation(async (options) => {
        const timeout = options?.timeout ?? 0;
        if (options?.state === 'attached') {
          attached = appearsAfterMs !== undefined && timeout >= appearsAfterMs;
        }
        if (!attached || (options?.state === 'visible' && !visible)) {
          throw timeoutError(timeout);
        }
      });
      return locator;
    }

    describe.each([
      ['--selector', { selector: '#late' }],
      ['--frame', { frame: { testId: 'chart' } }],
      [
        '--frame and --selector',
        { frame: { testId: 'chart' }, selector: '#late' },
      ],
    ])('with %s', (_label, input) => {
      it('fails fast on a missing element without a timeout', async () => {
        const context = createMockContext();
        const locator = createLateLocator(3500);
        vi.mocked(context.page.locator).mockReturnValue(locator);

        const result = await screenshotTool(input, context);

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(ErrorCodes.MM_TARGET_NOT_FOUND);
          expect(result.error.message).toContain(
            'matched 0 elements after 2000ms',
          );
        }
        expect(context.sessionManager.screenshot).not.toHaveBeenCalled();
      });

      it('captures an element that appears within the timeout', async () => {
        const context = createMockContext();
        vi.mocked(context.page.locator).mockReturnValue(
          createLateLocator(3500),
        );
        vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
          path: '/path/to/late.png',
          base64: '',
        });

        const result = await screenshotTool(
          { ...input, timeoutMs: 10000 },
          context,
        );

        expect(result).toStrictEqual({
          ok: true,
          result: { path: '/path/to/late.png' },
        });
      });

      it('returns MM_TARGET_NOT_FOUND when the element never appears within the timeout', async () => {
        const context = createMockContext();
        const locator = createLateLocator(undefined);
        vi.mocked(context.page.locator).mockReturnValue(locator);

        const result = await screenshotTool(
          { ...input, timeoutMs: 3000 },
          context,
        );

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(ErrorCodes.MM_TARGET_NOT_FOUND);
          expect(result.error.message).toMatch(
            /matched 0 elements after \d+ms$/u,
          );
        }
        expect(locator.waitFor).toHaveBeenCalledWith({
          state: 'attached',
          timeout: expect.toSatisfy((ms: number) => ms > 2900 && ms <= 3000),
        });
        expect(context.sessionManager.screenshot).not.toHaveBeenCalled();
      });

      it('returns MM_SCREENSHOT_FAILED when the element stays hidden', async () => {
        const context = createMockContext();
        vi.mocked(context.page.locator).mockReturnValue(
          createLateLocator(0, false),
        );

        const result = await screenshotTool(
          { ...input, timeoutMs: 3000 },
          context,
        );

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(ErrorCodes.MM_SCREENSHOT_FAILED);
        }
        expect(context.sessionManager.screenshot).not.toHaveBeenCalled();
      });
    });

    it('does not set a timeout for a full-page capture', async () => {
      const context = createMockContext();
      const screenshot = vi
        .spyOn(context.driver as any, 'screenshot')
        .mockResolvedValue({ path: '/path/to/screenshot.png', base64: '' });

      await screenshotTool({}, context);

      expect(screenshot).toHaveBeenCalledWith(
        expect.objectContaining({ fullPage: true }),
      );
      expect(screenshot.mock.calls[0][0]).not.toHaveProperty('timeoutMs');
    });
  });

  describe('sensitive screens', () => {
    it('withholds the screenshot of a screen that can show a secret, and takes none', async () => {
      const context = createMockContext();
      vi.spyOn(context.driver as any, 'getTestIds').mockResolvedValue([
        { testId: 'reveal-seed-tabs-container', tag: 'div', visible: true },
      ]);
      const screenshot = vi.spyOn(context.driver as any, 'screenshot');

      const result = await screenshotTool({ name: 'srp' }, context);

      expect(result).toStrictEqual({
        ok: true,
        result: {
          withheld: true,
          reason:
            'the screen can show a Secret Recovery Phrase or private key (test ID reveal-seed-tabs-container)',
        },
      });
      expect(screenshot).not.toHaveBeenCalled();
    });

    it('takes no screenshot when the screen cannot be read', async () => {
      const context = createMockContext();
      vi.spyOn(context.driver as any, 'getTestIds').mockRejectedValue(
        new Error('snapshot failed'),
      );
      const screenshot = vi.spyOn(context.driver as any, 'screenshot');

      const result = await screenshotTool({ name: 'unread' }, context);

      expect(result.ok).toBe(false);
      expect(screenshot).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('generates default name when not provided', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockResolvedValue({
        path: '/path/to/screenshot.png',
        width: 1280,
        height: 720,
      });

      const result = await screenshotTool({}, context);

      expect(result.ok).toBe(true);
      expect(context.sessionManager.screenshot).toHaveBeenCalledWith(
        expect.objectContaining({
          name: expect.stringMatching(/^screenshot-\d+$/u),
        }),
      );
    });

    it('returns error when no active session', async () => {
      const context = createMockContext({ hasActive: false });

      const result = await screenshotTool({ name: 'test-screenshot' }, context);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(ErrorCodes.MM_NO_ACTIVE_SESSION);
      }
    });

    it('returns error when screenshot fails', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockRejectedValue(
        new Error('Screenshot failed'),
      );

      const result = await screenshotTool({ name: 'test-screenshot' }, context);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(ErrorCodes.MM_SCREENSHOT_FAILED);
        expect(result.error.message).toContain('Screenshot failed');
      }
    });

    it('returns error when page is closed', async () => {
      const context = createMockContext();

      vi.spyOn(context.sessionManager, 'screenshot').mockRejectedValue(
        new Error('Target page, context or browser has been closed'),
      );

      const result = await screenshotTool({ name: 'test-screenshot' }, context);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(ErrorCodes.MM_PAGE_CLOSED);
      }
    });
  });
});
