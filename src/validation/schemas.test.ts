/**
 * Unit tests for Zod schema refinement validations.
 *
 * Tests the custom refine() validations for:
 * - switchToTabInputSchema (role or url required)
 * - closeTabInputSchema (role or url required)
 * - clipboardInputSchema (text required when action is 'write')
 */

import { describe, it, expect } from 'vitest';

import {
  switchToTabInputSchema,
  closeTabInputSchema,
  clipboardInputSchema,
  navigateInputSchema,
  inspectInputSchema,
  hoverInputSchema,
  waitForInputSchema,
  setViewportInputSchema,
  networkMockRouteRuleSchema,
  mockNetworkInputSchema,
  eventsInputSchema,
  logsInputSchema,
  networkInputSchema,
  launchInputSchema,
  scrollToElementInputSchema,
  clickInputSchema,
  typeInputSchema,
  deviceSwipeInputSchema,
  tapCoordinatesInputSchema,
  dismissAlertInputSchema,
  openAppInputSchema,
  pressButtonInputSchema,
  deviceContextInputSchema,
  deviceClipboardInputSchema,
  screenRecordingInputSchema,
  deviceLogsInputSchema,
  generateLocatorsInputSchema,
  cdpInputSchema,
  observeLevelSchema,
  omitObserve,
  runStepsInputSchema,
  seedContractInputSchema,
  seedContractsInputSchema,
  toolSchemas,
  TARGET_TOOL_NAMES,
  withObserve,
} from './schemas.js';

describe('switchToTabInputSchema', () => {
  describe('refine validation: role or url required', () => {
    it('passes with role only', () => {
      const input = { role: 'extension' as const };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with url only', () => {
      const input = { url: 'https://example.com' };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with both role and url', () => {
      const input = { role: 'dapp' as const, url: 'https://example.com' };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('fails with neither role nor url', () => {
      const input = {};
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'Either role or url must be provided',
        );
      }
    });

    it('fails with empty role and no url', () => {
      const input = { role: undefined };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'Either role or url must be provided',
        );
      }
    });

    it('fails with empty url and no role', () => {
      const input = { url: undefined };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'Either role or url must be provided',
        );
      }
    });

    it('passes with notification role', () => {
      const input = { role: 'notification' as const };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with other role', () => {
      const input = { role: 'other' as const };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with url containing special characters', () => {
      const input = { url: 'https://app.uniswap.org/swap?chain=ethereum' };
      const result = switchToTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });
  });
});

describe('closeTabInputSchema', () => {
  describe('refine validation: role or url required', () => {
    it('passes with role only', () => {
      const input = { role: 'notification' as const };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with url only', () => {
      const input = { url: 'https://example.com' };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with both role and url', () => {
      const input = { role: 'dapp' as const, url: 'https://example.com' };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('fails with neither role nor url', () => {
      const input = {};
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'Either role or url must be provided',
        );
      }
    });

    it('fails with empty role and no url', () => {
      const input = { role: undefined };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'Either role or url must be provided',
        );
      }
    });

    it('fails with empty url and no role', () => {
      const input = { url: undefined };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'Either role or url must be provided',
        );
      }
    });

    it('passes with dapp role', () => {
      const input = { role: 'dapp' as const };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with other role', () => {
      const input = { role: 'other' as const };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with url containing special characters', () => {
      const input = { url: 'https://app.uniswap.org/swap?chain=ethereum' };
      const result = closeTabInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });
  });
});

describe('clipboardInputSchema', () => {
  describe('refine validation: text required when action is write', () => {
    it('passes write action with text', () => {
      const input = { action: 'write' as const, text: 'hello world' };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes read action without text', () => {
      const input = { action: 'read' as const };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes read action with text (text is optional for read)', () => {
      const input = { action: 'read' as const, text: 'ignored' };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('fails write action without text', () => {
      const input = { action: 'write' as const };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          "text is required when action is 'write'",
        );
      }
    });

    it('fails write action with undefined text', () => {
      const input = { action: 'write' as const, text: undefined };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          "text is required when action is 'write'",
        );
      }
    });

    it('fails write action with empty string text', () => {
      const input = { action: 'write' as const, text: '' };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          "text is required when action is 'write'",
        );
      }
    });

    it('passes write action with whitespace text', () => {
      const input = { action: 'write' as const, text: '   ' };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes write action with long text', () => {
      const longText = 'a'.repeat(10000);
      const input = { action: 'write' as const, text: longText };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes write action with special characters', () => {
      const input = {
        action: 'write' as const,
        text: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
      };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes write action with newlines', () => {
      const input = { action: 'write' as const, text: 'line1\nline2\nline3' };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes read action without any text property', () => {
      const input = { action: 'read' as const };
      const result = clipboardInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });
  });
});

describe('navigateInputSchema', () => {
  describe('refine validation: url required when screen is "url"', () => {
    it('passes with screen "home"', () => {
      const input = { screen: 'home' as const };
      const result = navigateInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with screen "settings"', () => {
      const input = { screen: 'settings' as const };
      const result = navigateInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('passes with screen "url" and url provided', () => {
      const input = { screen: 'url' as const, url: 'https://example.com' };
      const result = navigateInputSchema.safeParse(input);

      expect(result.success).toBe(true);
    });

    it('fails with screen "url" and no url', () => {
      const input = { screen: 'url' as const };
      const result = navigateInputSchema.safeParse(input);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'url is required when screen is "url"',
        );
      }
    });

    it('fails with screen "url" and empty url', () => {
      const input = { screen: 'url' as const, url: '' };
      const result = navigateInputSchema.safeParse(input);

      expect(result.success).toBe(false);
    });
  });

  describe('refine validation: route required when screen is "route"', () => {
    it.each(['/settings', 'settings'])(
      'passes with screen "route" and route "%s"',
      (route) => {
        const result = navigateInputSchema.safeParse({
          screen: 'route',
          route,
        });

        expect(result.success).toBe(true);
      },
    );

    it('fails with screen "route" and no route', () => {
      const result = navigateInputSchema.safeParse({ screen: 'route' });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe(
          'route is required when screen is "route"',
        );
      }
    });

    it('fails with screen "route" and empty route', () => {
      const result = navigateInputSchema.safeParse({
        screen: 'route',
        route: '',
      });

      expect(result.success).toBe(false);
    });
  });
});

describe('network mock schemas', () => {
  const route = {
    id: 'accounts-supported-networks',
    method: 'get',
    url: 'https://accounts.api.cx.metamask.io/v2/supportedNetworks',
    response: { json: { fullSupport: [1] } },
  };

  it('normalizes route methods and applies response defaults', () => {
    const result = networkMockRouteRuleSchema.safeParse(route);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.method).toBe('GET');
      expect(result.data.response?.status).toBe(200);
    }
  });

  it('rejects non-http URLs', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      ...route,
      url: 'chrome-extension://abc/home.html',
    });

    expect(result.success).toBe(false);
  });

  it('rejects malformed URLs', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      ...route,
      url: 'not a url',
    });

    expect(result.success).toBe(false);
  });

  it('requires a response body', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      ...route,
      response: { status: 200 },
    });

    expect(result.success).toBe(false);
  });

  it('rejects response with both json and body', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      ...route,
      response: { json: { ok: true }, body: 'ok' },
    });

    expect(result.success).toBe(false);
  });

  it.each([
    ['an empty name', { '': 'x' }],
    ['a name with a space', { 'x note': 'x' }],
    ['a name with a colon', { 'x-note:': 'x' }],
    ['a value with CR LF', { 'x-note': 'a\r\nset-cookie: b' }],
    ['a value with LF', { 'x-note': 'a\nb' }],
    ['a value with NUL', { 'x-note': 'a\0b' }],
  ])('rejects a response header with %s', (_label, headers) => {
    const result = networkMockRouteRuleSchema.safeParse({
      ...route,
      response: { json: {}, headers },
    });

    expect(result.success).toBe(false);
  });

  it('accepts ordinary response headers', () => {
    const headers = {
      'Cache-Control': 'no-store',
      'x-custom_1': 'a, b; c="d" \t é',
    };
    const result = networkMockRouteRuleSchema.safeParse({
      ...route,
      response: { json: {}, headers },
    });

    expect(result.success).toBe(true);
    expect(result.data?.response?.headers).toStrictEqual(headers);
  });

  it('accepts mock-network add with one route', () => {
    const result = mockNetworkInputSchema.safeParse({
      action: 'add',
      rule: route,
    });

    expect(result.success).toBe(true);
  });

  it('rejects mock-network add with both rule and routes', () => {
    const result = mockNetworkInputSchema.safeParse({
      action: 'add',
      rule: route,
      routes: [route],
    });

    expect(result.success).toBe(false);
  });

  it('accepts record options on a route', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      ...route,
      record: { body: true, headers: true, maxBodyBytes: 1024 },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.record).toStrictEqual({
        body: true,
        headers: true,
        maxBodyBytes: 1024,
      });
    }
  });

  it('accepts a rule with record and no response', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      id: 'segment-record',
      method: 'post',
      url: 'https://api.segment.io/**',
      record: { body: true },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.method).toBe('POST');
      expect(result.data.response).toBeUndefined();
      expect(result.data.record).toStrictEqual({ body: true });
    }
  });

  it('accepts a rule with an empty record and no response', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      id: 'quotes-record',
      method: 'get',
      url: 'https://bridge.api.cx.metamask.io/getQuote**',
      record: {},
    });

    expect(result.success).toBe(true);
  });

  it('rejects a rule with neither response nor record', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      id: 'no-response',
      method: 'get',
      url: 'https://api.example.com/v1/balance',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        'A mock-network rule must have at least one of response or record',
      );
    }
  });

  it('still requires a response body when response is given', () => {
    const result = networkMockRouteRuleSchema.safeParse({
      id: 'empty-response',
      method: 'get',
      url: 'https://api.example.com/v1/balance',
      response: { status: 200 },
    });

    expect(result.success).toBe(false);
  });

  it('leaves record undefined when not provided', () => {
    const result = networkMockRouteRuleSchema.safeParse(route);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.record).toBeUndefined();
    }
  });

  it('rejects unknown record options and out-of-range maxBodyBytes', () => {
    expect(
      networkMockRouteRuleSchema.safeParse({
        ...route,
        record: { bodies: true },
      }).success,
    ).toBe(false);
    expect(
      networkMockRouteRuleSchema.safeParse({
        ...route,
        record: { body: true, maxBodyBytes: 0 },
      }).success,
    ).toBe(false);
    expect(
      networkMockRouteRuleSchema.safeParse({
        ...route,
        record: { body: true, maxBodyBytes: 512 * 1024 + 1 },
      }).success,
    ).toBe(false);
  });

  it('accepts mock-network requests with url and includeBodies', () => {
    const result = mockNetworkInputSchema.safeParse({
      action: 'requests',
      limit: 10,
      url: 'https://api.segment.io/**',
      includeBodies: true,
    });

    expect(result.success).toBe(true);
  });

  it('rejects mock-network requests with an empty url filter', () => {
    const result = mockNetworkInputSchema.safeParse({
      action: 'requests',
      url: '',
    });

    expect(result.success).toBe(false);
  });
});

describe('seed contract schemas', () => {
  it.each(['cancun', 'prague', 'osaka', 'amsterdam'])(
    'accepts the %s hardfork',
    (hardfork) => {
      expect(
        seedContractInputSchema.safeParse({ contractName: 'hst', hardfork })
          .success,
      ).toBe(true);
      expect(
        seedContractsInputSchema.safeParse({ contracts: ['hst'], hardfork })
          .success,
      ).toBe(true);
    },
  );

  it('rejects an unknown hardfork', () => {
    expect(
      seedContractInputSchema.safeParse({
        contractName: 'hst',
        hardfork: 'glamsterdam',
      }).success,
    ).toBe(false);
    expect(
      seedContractsInputSchema.safeParse({
        contracts: ['hst'],
        hardfork: 'glamsterdam',
      }).success,
    ).toBe(false);
  });
});

describe('eventsInputSchema', () => {
  it('accepts mark and clear with an optional kind', () => {
    expect(eventsInputSchema.safeParse({ action: 'mark' }).success).toBe(true);
    expect(eventsInputSchema.safeParse({ action: 'clear' }).success).toBe(true);
    expect(
      eventsInputSchema.safeParse({ action: 'clear', kind: 'console' }).success,
    ).toBe(true);
  });

  it('rejects an unknown kind, action or field', () => {
    expect(
      eventsInputSchema.safeParse({ action: 'clear', kind: 'dom' }).success,
    ).toBe(false);
    expect(eventsInputSchema.safeParse({ action: 'read' }).success).toBe(false);
    expect(
      eventsInputSchema.safeParse({ action: 'mark', cursor: 1 }).success,
    ).toBe(false);
  });
});

describe('logsInputSchema', () => {
  it('accepts reads and configure', () => {
    expect(logsInputSchema.safeParse({}).success).toBe(true);
    expect(
      logsInputSchema.safeParse({
        action: 'read',
        cursor: 0,
        since: '2026-11-18T10:00:00Z',
        limit: 2000,
        grep: 'x',
      }).success,
    ).toBe(true);
    expect(logsInputSchema.safeParse({ since: 5 }).success).toBe(true);
    expect(logsInputSchema.safeParse({ since: '123' }).success).toBe(true);
    expect(
      logsInputSchema.safeParse({ action: 'configure', levels: ['warning'] })
        .success,
    ).toBe(true);
    expect(
      logsInputSchema.safeParse({
        action: 'configure',
        levels: ['warn', 'error'],
      }),
    ).toMatchObject({ success: true, data: { levels: ['warning', 'error'] } });
  });

  it('accepts observe through the tool schema', () => {
    expect(
      toolSchemas.logs.safeParse({ grep: 'x', observe: 'full' }).success,
    ).toBe(true);
    expect(
      toolSchemas.logs.safeParse({
        action: 'configure',
        levels: ['error'],
        observe: 'diff',
      }).success,
    ).toBe(true);
  });

  it('rejects bad reads and configure', () => {
    expect(logsInputSchema.safeParse({ since: 'yesterday' }).success).toBe(
      false,
    );
    expect(logsInputSchema.safeParse({ limit: 2001 }).success).toBe(false);
    expect(logsInputSchema.safeParse({ cursor: -1 }).success).toBe(false);
    expect(logsInputSchema.safeParse({ url: 'x' }).success).toBe(false);
    expect(logsInputSchema.safeParse({ grep: 'x'.repeat(257) }).success).toBe(
      false,
    );
    expect(
      logsInputSchema.safeParse({ action: 'configure', levels: [] }).success,
    ).toBe(false);
    expect(
      logsInputSchema.safeParse({ action: 'configure', levels: ['verbose'] })
        .success,
    ).toBe(false);
  });
});

describe('networkInputSchema', () => {
  it('accepts reads and configure', () => {
    expect(networkInputSchema.safeParse({}).success).toBe(true);
    expect(
      networkInputSchema.safeParse({
        cursor: 4,
        limit: 10,
        url: '**infura**',
        errors: true,
        settled: true,
      }).success,
    ).toBe(true);
    expect(
      networkInputSchema.safeParse({ action: 'configure', rpcErrors: true })
        .success,
    ).toBe(true);
  });

  it('rejects unknown fields and a configure without rpcErrors', () => {
    expect(networkInputSchema.safeParse({ grep: 'x' }).success).toBe(false);
    expect(networkInputSchema.safeParse({ url: '' }).success).toBe(false);
    expect(networkInputSchema.safeParse({ action: 'configure' }).success).toBe(
      false,
    );
    expect(networkInputSchema.safeParse({ settled: 'true' }).success).toBe(
      false,
    );
  });
});

describe('launchInputSchema', () => {
  it('preserves platform field', () => {
    const input = { platform: 'ios' };
    const result = launchInputSchema.safeParse(input);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.platform).toBe('ios');
    }
  });

  it('preserves deviceId field', () => {
    const input = { deviceId: 'emulator-5554' };
    const result = launchInputSchema.safeParse(input);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.deviceId).toBe('emulator-5554');
    }
  });

  it('preserves platform and deviceId together', () => {
    const input = {
      platform: 'android' as const,
      deviceId: 'emulator-5554',
      stateMode: 'default' as const,
    };
    const result = launchInputSchema.safeParse(input);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.platform).toBe('android');
      expect(result.data.deviceId).toBe('emulator-5554');
      expect(result.data.stateMode).toBe('default');
    }
  });

  it('rejects invalid platform value', () => {
    const input = { platform: 'windows' };
    const result = launchInputSchema.safeParse(input);

    expect(result.success).toBe(false);
  });

  it('rejects empty deviceId', () => {
    const input = { deviceId: '' };
    const result = launchInputSchema.safeParse(input);

    expect(result.success).toBe(false);
  });

  it('accepts launch input without platform or deviceId', () => {
    const input = { stateMode: 'default' as const };
    const result = launchInputSchema.safeParse(input);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.platform).toBe('browser');
      expect(result.data.deviceId).toBeUndefined();
    }
  });

  it('preserves mobile launch-specific fields', () => {
    const result = launchInputSchema.safeParse({
      platform: 'ios',
      deviceId: 'UDID-1',
      appBundlePath: '/tmp/MetaMask.app',
      metroPort: 8082,
      reinstall: true,
      resetAppData: true,
      allowFoxCodeMismatch: true,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toMatchObject({
        platform: 'ios',
        deviceId: 'UDID-1',
        appBundlePath: '/tmp/MetaMask.app',
        metroPort: 8082,
        reinstall: true,
        resetAppData: true,
        allowFoxCodeMismatch: true,
      });
    }
  });

  it('defaults mobile destructive flags to false', () => {
    const result = launchInputSchema.safeParse({ platform: 'ios' });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reinstall).toBe(false);
      expect(result.data.resetAppData).toBe(false);
      expect(result.data.allowFoxCodeMismatch).toBe(false);
      expect(result.data.appBundlePath).toBeUndefined();
      expect(result.data.metroPort).toBeUndefined();
    }
  });

  it('rejects empty appBundlePath', () => {
    expect(launchInputSchema.safeParse({ appBundlePath: '' }).success).toBe(
      false,
    );
  });

  it.each([0, 65536, 8081.5])('rejects out-of-range metroPort %s', (port) => {
    expect(launchInputSchema.safeParse({ metroPort: port }).success).toBe(
      false,
    );
  });

  it('accepts self-onboarding with a 12 word phrase and omits the phrase from the error', () => {
    const phrase = Array.from({ length: 12 }, () => 'abandon').join(' ');
    const accepted = launchInputSchema.safeParse({
      selfOnboarding: true,
      srp: phrase,
    });
    expect(accepted.success).toBe(true);

    const rejected = launchInputSchema.safeParse({
      selfOnboarding: true,
      srp: phrase.split(' ').slice(0, 3).join(' '),
    });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      const message = rejected.error.issues
        .map((issue) => issue.message)
        .join(' ');
      expect(message).toContain('12 or 24 word');
      expect(message).not.toContain('abandon');
    }
  });

  it('rejects self-onboarding without a phrase', () => {
    const result = launchInputSchema.safeParse({ selfOnboarding: true });

    expect(result.success).toBe(false);
  });

  it('accepts a self-onboarding vault password of at least 8 characters', () => {
    const phrase = Array.from({ length: 12 }, () => 'abandon').join(' ');
    const result = launchInputSchema.safeParse({
      selfOnboarding: true,
      srp: phrase,
      password: 'eight-ch',
    });

    expect(result.success).toBe(true);
  });

  it('rejects a short vault password without echoing it', () => {
    const phrase = Array.from({ length: 12 }, () => 'abandon').join(' ');
    const result = launchInputSchema.safeParse({
      selfOnboarding: true,
      srp: phrase,
      password: 'tiny',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const message = result.error.issues
        .map((issue) => issue.message)
        .join(' ');
      expect(message).not.toContain('tiny');
    }
  });

  it('rejects a vault password without self-onboarding', () => {
    const result = launchInputSchema.safeParse({ password: 'eight-ch' });

    expect(result.success).toBe(false);
  });
});

describe('device tool schemas', () => {
  describe('click and type timeoutMs', () => {
    it.each([
      ['click', clickInputSchema, {}],
      ['type', typeInputSchema, { text: 'hi' }],
    ] as const)(
      '%s has no default, so it can tell an explicit timeout',
      (_name, schema, extra) => {
        expect(schema.parse({ testId: 'x', ...extra })).toStrictEqual({
          testId: 'x',
          ...extra,
        });
        expect(
          schema.parse({ testId: 'x', timeoutMs: 30000, ...extra }).timeoutMs,
        ).toBe(30000);
      },
    );
  });

  describe('clickInputSchema dismissKeyboard', () => {
    it('accepts dismissKeyboard', () => {
      expect(
        clickInputSchema.safeParse({ testId: 'x', dismissKeyboard: true })
          .success,
      ).toBe(true);
    });

    it('rejects a non-boolean dismissKeyboard', () => {
      expect(
        clickInputSchema.safeParse({ testId: 'x', dismissKeyboard: 'yes' })
          .success,
      ).toBe(false);
    });

    it('accepts a ref inside an iframe', () => {
      expect(clickInputSchema.safeParse({ a11yRef: 'f1e3' }).success).toBe(
        true,
      );
      expect(clickInputSchema.safeParse({ a11yRef: 'f1' }).success).toBe(false);
    });

    it('accepts exactly one iframe target in frame', () => {
      expect(
        clickInputSchema.safeParse({
          testId: 'zoom-in',
          frame: { testId: 'advanced-chart-iframe' },
        }).success,
      ).toBe(true);
      expect(
        clickInputSchema.safeParse({
          testId: 'zoom-in',
          frame: { testId: 'chart', selector: 'iframe' },
        }).success,
      ).toBe(false);
    });
  });

  describe('scrollToElementInputSchema', () => {
    it('accepts a target with direction and maxAttempts', () => {
      const result = scrollToElementInputSchema.safeParse({
        testId: 'foo',
        direction: 'down',
        maxAttempts: 5,
      });

      expect(result.success).toBe(true);
    });

    it('keeps timeoutMs and within', () => {
      const result = scrollToElementInputSchema.safeParse({
        testId: 'row',
        timeoutMs: 3000,
        within: { testId: 'list' },
      });

      expect(result.success && result.data).toMatchObject({
        timeoutMs: 3000,
        within: { testId: 'list' },
      });
    });

    it('rejects when no target selector is provided', () => {
      const result = scrollToElementInputSchema.safeParse({
        direction: 'down',
      });

      expect(result.success).toBe(false);
    });

    it('accepts direction auto', () => {
      expect(
        scrollToElementInputSchema.safeParse({
          testId: 'foo',
          direction: 'auto',
        }).success,
      ).toBe(true);
    });

    it('rejects an invalid direction', () => {
      const result = scrollToElementInputSchema.safeParse({
        testId: 'foo',
        direction: 'left',
      });

      expect(result.success).toBe(false);
    });
  });

  describe('deviceSwipeInputSchema', () => {
    it('accepts a valid direction', () => {
      const result = deviceSwipeInputSchema.safeParse({ direction: 'up' });

      expect(result.success).toBe(true);
    });

    it('rejects a missing direction', () => {
      const result = deviceSwipeInputSchema.safeParse({});

      expect(result.success).toBe(false);
    });

    it('rejects an invalid direction', () => {
      const result = deviceSwipeInputSchema.safeParse({
        direction: 'diagonal',
      });

      expect(result.success).toBe(false);
    });
  });

  describe('tapCoordinatesInputSchema', () => {
    it('accepts numeric coordinates', () => {
      const result = tapCoordinatesInputSchema.safeParse({ x: 5, y: 10 });

      expect(result.success).toBe(true);
    });

    it('rejects negative coordinates', () => {
      const result = tapCoordinatesInputSchema.safeParse({ x: -1, y: 10 });

      expect(result.success).toBe(false);
    });

    it('rejects missing coordinates', () => {
      const result = tapCoordinatesInputSchema.safeParse({ x: 5 });

      expect(result.success).toBe(false);
    });
  });

  describe('dismissAlertInputSchema', () => {
    it('accepts a boolean accept flag', () => {
      const result = dismissAlertInputSchema.safeParse({ accept: true });

      expect(result.success).toBe(true);
    });

    it('rejects a missing accept flag', () => {
      const result = dismissAlertInputSchema.safeParse({});

      expect(result.success).toBe(false);
    });
  });

  describe('openAppInputSchema', () => {
    it('accepts a non-empty bundleId', () => {
      const result = openAppInputSchema.safeParse({ bundleId: 'io.metamask' });

      expect(result.success).toBe(true);
    });

    it('rejects an empty bundleId', () => {
      const result = openAppInputSchema.safeParse({ bundleId: '' });

      expect(result.success).toBe(false);
    });
  });

  describe('pressButtonInputSchema', () => {
    it('accepts a known device button', () => {
      const result = pressButtonInputSchema.safeParse({ button: 'home' });

      expect(result.success).toBe(true);
    });

    it('rejects an unknown button value', () => {
      const result = pressButtonInputSchema.safeParse({ button: 'volume_up' });

      expect(result.success).toBe(false);
    });
  });

  describe('deviceContextInputSchema', () => {
    it('accepts a list action', () => {
      const result = deviceContextInputSchema.safeParse({ action: 'list' });

      expect(result.success).toBe(true);
    });

    it('accepts a switch action with a name', () => {
      const result = deviceContextInputSchema.safeParse({
        action: 'switch',
        name: 'WEBVIEW_1',
      });

      expect(result.success).toBe(true);
    });

    it('rejects a switch action without a name', () => {
      const result = deviceContextInputSchema.safeParse({ action: 'switch' });

      expect(result.success).toBe(false);
    });

    it('rejects an unknown action', () => {
      const result = deviceContextInputSchema.safeParse({ action: 'reset' });

      expect(result.success).toBe(false);
    });
  });

  describe('deviceClipboardInputSchema', () => {
    it('accepts a read action', () => {
      const result = deviceClipboardInputSchema.safeParse({ action: 'read' });

      expect(result.success).toBe(true);
    });

    it('accepts a write action with text', () => {
      const result = deviceClipboardInputSchema.safeParse({
        action: 'write',
        text: 'hello',
      });

      expect(result.success).toBe(true);
    });

    it('rejects a write action without text', () => {
      const result = deviceClipboardInputSchema.safeParse({ action: 'write' });

      expect(result.success).toBe(false);
    });
  });

  describe('screenRecordingInputSchema', () => {
    it('accepts a start action without outputPath', () => {
      const result = screenRecordingInputSchema.safeParse({
        action: 'start',
      });

      expect(result.success).toBe(true);
    });

    it('accepts a start action with outputPath', () => {
      const result = screenRecordingInputSchema.safeParse({
        action: 'start',
        outputPath: '/tmp/rec.mp4',
      });

      expect(result.success).toBe(true);
    });

    it('accepts a stop action', () => {
      const result = screenRecordingInputSchema.safeParse({ action: 'stop' });

      expect(result.success).toBe(true);
    });

    it('rejects an unknown action', () => {
      const result = screenRecordingInputSchema.safeParse({
        action: 'pause',
      });

      expect(result.success).toBe(false);
    });
  });

  describe('deviceLogsInputSchema', () => {
    it('accepts an empty input', () => {
      const result = deviceLogsInputSchema.safeParse({});

      expect(result.success).toBe(true);
    });

    it('accepts durationSeconds and filter', () => {
      const result = deviceLogsInputSchema.safeParse({
        durationSeconds: 30,
        filter: 'MetaMask',
      });

      expect(result.success).toBe(true);
    });

    it('rejects a non-positive durationSeconds', () => {
      const result = deviceLogsInputSchema.safeParse({ durationSeconds: 0 });

      expect(result.success).toBe(false);
    });
  });

  describe('generateLocatorsInputSchema', () => {
    it('accepts an empty input', () => {
      const result = generateLocatorsInputSchema.safeParse({});

      expect(result.success).toBe(true);
    });
  });
});

describe('cdpInputSchema', () => {
  it('accepts every platform target and leaves target optional', () => {
    expect(cdpInputSchema.parse({ method: 'Runtime.evaluate' })).toMatchObject({
      method: 'Runtime.evaluate',
      timeoutMs: 30_000,
    });
    expect(cdpInputSchema.parse({ method: 'x' }).target).toBeUndefined();

    for (const target of ['page', 'sw', 'hermes', 'android-webview']) {
      expect(cdpInputSchema.parse({ method: 'x', target }).target).toBe(target);
    }
  });

  it('rejects an unknown target', () => {
    expect(
      cdpInputSchema.safeParse({ method: 'x', target: 'bogus' }).success,
    ).toBe(false);
  });

  it('accepts the fresh flag', () => {
    expect(cdpInputSchema.parse({ method: 'x', fresh: true }).fresh).toBe(true);
    expect(
      cdpInputSchema.safeParse({ method: 'x', fresh: 'yes' }).success,
    ).toBe(false);
  });
});

describe('inspectInputSchema', () => {
  it('defaults styles and timeout', () => {
    const parsed = inspectInputSchema.parse({ testId: 'nickname' });

    expect(parsed.styles).toStrictEqual([
      'color',
      'background-color',
      'opacity',
      'cursor',
    ]);
    expect(parsed.timeoutMs).toBe(15000);
  });

  it('accepts styles and within', () => {
    const parsed = inspectInputSchema.parse({
      a11yRef: 'e3',
      styles: ['color', 'opacity'],
      within: { testId: 'form' },
    });

    expect(parsed.styles).toStrictEqual(['color', 'opacity']);
  });

  it('rejects an empty style list or style name', () => {
    expect(
      inspectInputSchema.safeParse({ testId: 'x', styles: [] }).success,
    ).toBe(false);
    expect(
      inspectInputSchema.safeParse({ testId: 'x', styles: [''] }).success,
    ).toBe(false);
  });

  it('requires exactly one target', () => {
    expect(inspectInputSchema.safeParse({}).success).toBe(false);
    expect(
      inspectInputSchema.safeParse({ testId: 'x', selector: '#x' }).success,
    ).toBe(false);
  });
});

describe('hoverInputSchema', () => {
  it('defaults the timeout and accepts within', () => {
    const parsed = hoverInputSchema.parse({
      a11yRef: 'e3',
      within: { testId: 'list' },
    });

    expect(parsed.timeoutMs).toBe(15000);
    expect(parsed.within).toStrictEqual({ testId: 'list' });
  });

  it('requires exactly one target', () => {
    expect(hoverInputSchema.safeParse({}).success).toBe(false);
    expect(
      hoverInputSchema.safeParse({ testId: 'x', selector: '#x' }).success,
    ).toBe(false);
  });
});

describe('waitForInputSchema minWaitMs', () => {
  it('accepts minWaitMs with gone and the default timeout', () => {
    expect(
      waitForInputSchema.parse({
        testId: 'spinner',
        gone: true,
        minWaitMs: 2000,
      }),
    ).toStrictEqual({
      testId: 'spinner',
      gone: true,
      minWaitMs: 2000,
      timeoutMs: 15000,
    });
  });

  it('rejects minWaitMs without gone', () => {
    expect(
      waitForInputSchema.safeParse({ testId: 'spinner', minWaitMs: 2000 })
        .success,
    ).toBe(false);
  });

  it('rejects minWaitMs above timeoutMs and accepts it at the timeout', () => {
    expect(
      waitForInputSchema.safeParse({
        testId: 'spinner',
        gone: true,
        timeoutMs: 2000,
        minWaitMs: 2001,
      }).success,
    ).toBe(false);
    expect(
      waitForInputSchema.safeParse({
        testId: 'spinner',
        gone: true,
        timeoutMs: 2000,
        minWaitMs: 2000,
      }).success,
    ).toBe(true);
  });

  it('rejects a negative or non-integer minWaitMs', () => {
    expect(
      waitForInputSchema.safeParse({ testId: 'x', gone: true, minWaitMs: -1 })
        .success,
    ).toBe(false);
    expect(
      waitForInputSchema.safeParse({ testId: 'x', gone: true, minWaitMs: 1.5 })
        .success,
    ).toBe(false);
  });
});

describe('setViewportInputSchema', () => {
  it('accepts a phone size', () => {
    expect(
      setViewportInputSchema.safeParse({ width: 390, height: 844 }).success,
    ).toBe(true);
  });

  it.each([
    { width: 99, height: 844 },
    { width: 390, height: 99 },
    { width: 7681, height: 844 },
    { width: 390, height: 4321 },
    { width: 390.5, height: 844 },
    { width: 390 },
  ])('rejects %o', (input) => {
    expect(setViewportInputSchema.safeParse(input).success).toBe(false);
  });
});

describe('observe field', () => {
  it('accepts none, diff and full', () => {
    for (const level of ['none', 'diff', 'full']) {
      expect(observeLevelSchema.safeParse(level).success).toBe(true);
    }
    expect(observeLevelSchema.safeParse('all').success).toBe(false);
  });

  it('is accepted by every tool schema', () => {
    const minimalInputs: Record<string, Record<string, unknown>> = {
      launch: {},
      navigate: { screen: 'home' },
      switch_to_tab: { role: 'dapp' },
      close_tab: { role: 'dapp' },
      click: { testId: 'btn' },
      type: { testId: 'input', text: 'hi' },
      wait_for: { testId: 'btn' },
      get_text: { testId: 'btn' },
      inspect: { testId: 'btn' },
      hover: { testId: 'btn' },
      set_viewport: { width: 390, height: 844 },
      seed_contract: { contractName: 'hst' },
      seed_contracts: { contracts: ['hst'] },
      get_contract_address: { contractName: 'hst' },
      run_steps: { steps: [{ tool: 'click' }] },
      set_context: { context: 'e2e' },
      clipboard: { action: 'read' },
      cdp: { method: 'Runtime.evaluate' },
      mock_network: { action: 'list' },
      events: { action: 'mark' },
      scroll_to_element: { testId: 'row' },
      device_swipe: { direction: 'up' },
      long_press: { testId: 'row' },
      tap_coordinates: { x: 1, y: 1 },
      dismiss_alert: { accept: true },
      open_app: { bundleId: 'io.metamask' },
      close_app: { bundleId: 'io.metamask' },
      press_button: { button: 'home' },
      device_context: { action: 'list' },
      device_clipboard: { action: 'read' },
      screen_recording: { action: 'stop' },
    };

    for (const [name, schema] of Object.entries(toolSchemas)) {
      const input = { ...(minimalInputs[name] ?? {}), observe: 'full' };
      const parsed = schema.safeParse(input);
      expect({ name, success: parsed.success }).toStrictEqual({
        name,
        success: true,
      });
      expect((parsed.data as { observe?: string }).observe).toBe('full');

      const invalid = schema.safeParse({ ...input, observe: 'bogus' });
      expect({ name, success: invalid.success }).toStrictEqual({
        name,
        success: false,
      });
    }
  });

  it('keeps defaults and the inner refine checks', () => {
    const getText = toolSchemas.get_text.safeParse({
      testId: 'btn',
      observe: 'none',
    });
    expect(getText.data).toStrictEqual({
      testId: 'btn',
      timeoutMs: 15000,
      observe: 'none',
    });

    expect(
      toolSchemas.click.safeParse({ testId: 'a', selector: 'b' }).success,
    ).toBe(false);
    expect(
      toolSchemas.device_context.safeParse({
        action: 'switch',
        observe: 'none',
      }).success,
    ).toBe(false);
  });

  it('withObserve adds an optional observe field', () => {
    const schema = withObserve(runStepsInputSchema);
    expect(schema.safeParse({ steps: [{ tool: 'click' }] }).success).toBe(true);
  });

  it('omitObserve removes observe and leaves other values alone', () => {
    expect(omitObserve({ testId: 'btn', observe: 'full' })).toStrictEqual({
      testId: 'btn',
    });
    const withoutObserve = { testId: 'btn' };
    expect(omitObserve(withoutObserve)).toBe(withoutObserve);
    expect(omitObserve(null)).toBeNull();
    expect(omitObserve('text')).toBe('text');
    const list = [{ observe: 'full' }];
    expect(omitObserve(list)).toBe(list);
  });
});

describe('runStepsInputSchema includeObservations', () => {
  it('rejects the removed includeObservations field with a hint', () => {
    const parsed = toolSchemas.run_steps.safeParse({
      steps: [{ tool: 'get_state' }],
      includeObservations: 'none',
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toContain('use observe');
  });
});

describe('runStepsInputSchema batchTimeoutMs', () => {
  it.each([1000, 30_000])('accepts %i', (batchTimeoutMs) => {
    expect(
      toolSchemas.run_steps.safeParse({
        steps: [{ tool: 'get_state' }],
        batchTimeoutMs,
      }).success,
    ).toBe(true);
  });

  it('rejects values above the 30 s request ceiling', () => {
    expect(
      toolSchemas.run_steps.safeParse({
        steps: [{ tool: 'get_state' }],
        batchTimeoutMs: 30_001,
      }).success,
    ).toBe(false);
  });
});

describe('TARGET_TOOL_NAMES', () => {
  // Parsing {} through a schema built on targetSelectionSchema always fails
  // its refine. Tools with required extras (type's text) report those as
  // further issues, but never drop the refine's. No other schema produces
  // this message (the within and frame variants say "in within" / "in frame").
  const TARGET_REQUIRED_MESSAGE =
    'Exactly one of a11yRef, testId, or selector must be provided';

  it('derives the target tool list from the schemas', () => {
    const derived: string[] = [];
    for (const [name, schema] of Object.entries(toolSchemas)) {
      const parsed = schema.safeParse({});
      if (
        !parsed.success &&
        parsed.error.issues.some(
          (issue) => issue.message === TARGET_REQUIRED_MESSAGE,
        )
      ) {
        derived.push(name);
      }
    }

    // Equal both ways: a schema built on targetSelectionSchema that is not
    // listed (a new target tool would fail here) and a listed name whose
    // schema is not built on targetSelectionSchema.
    expect([...derived].sort()).toStrictEqual([...TARGET_TOOL_NAMES].sort());
  });
});
