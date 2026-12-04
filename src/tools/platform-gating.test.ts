import { describe, it, expect } from 'vitest';

import {
  checkPlatformGate,
  isBrowserOnlyTool,
  isMobileOnlyTool,
} from './registry.js';

describe('isBrowserOnlyTool', () => {
  it('returns true for browser-only tools', () => {
    expect(isBrowserOnlyTool('navigate')).toBe(true);
    expect(isBrowserOnlyTool('switch_to_tab')).toBe(true);
    expect(isBrowserOnlyTool('close_tab')).toBe(true);
    expect(isBrowserOnlyTool('wait_for_notification')).toBe(true);
    expect(isBrowserOnlyTool('clipboard')).toBe(true);
    expect(isBrowserOnlyTool('mock_network')).toBe(true);
    expect(isBrowserOnlyTool('network')).toBe(true);
    expect(isBrowserOnlyTool('reload')).toBe(true);
    expect(isBrowserOnlyTool('build')).toBe(true);
    expect(isBrowserOnlyTool('inspect')).toBe(true);
    expect(isBrowserOnlyTool('hover')).toBe(true);
    expect(isBrowserOnlyTool('unhover')).toBe(true);
    expect(isBrowserOnlyTool('set_viewport')).toBe(true);
    expect(isBrowserOnlyTool('reset_viewport')).toBe(true);
  });

  it('returns false for cross-platform tools', () => {
    expect(isBrowserOnlyTool('click')).toBe(false);
    expect(isBrowserOnlyTool('type')).toBe(false);
    expect(isBrowserOnlyTool('wait_for')).toBe(false);
    expect(isBrowserOnlyTool('describe_screen')).toBe(false);
    expect(isBrowserOnlyTool('screenshot')).toBe(false);
    expect(isBrowserOnlyTool('get_state')).toBe(false);
    expect(isBrowserOnlyTool('launch')).toBe(false);
    expect(isBrowserOnlyTool('cleanup')).toBe(false);
    expect(isBrowserOnlyTool('list_testids')).toBe(false);
    expect(isBrowserOnlyTool('accessibility_snapshot')).toBe(false);
    expect(isBrowserOnlyTool('get_text')).toBe(false);
    expect(isBrowserOnlyTool('events')).toBe(false);
    expect(isBrowserOnlyTool('logs')).toBe(false);
    expect(isBrowserOnlyTool('cdp')).toBe(false);
  });

  it('returns false for the mobile-only hermes tools', () => {
    expect(isBrowserOnlyTool('hermes_targets')).toBe(false);
  });

  it('returns false for unknown tools', () => {
    expect(isBrowserOnlyTool('nonexistent_tool')).toBe(false);
  });
});

describe('isMobileOnlyTool', () => {
  it('returns true for mobile-only tools', () => {
    expect(isMobileOnlyTool('hermes_targets')).toBe(true);
    expect(isMobileOnlyTool('get_window_size')).toBe(true);
    expect(isMobileOnlyTool('device_swipe')).toBe(true);
    expect(isMobileOnlyTool('long_press')).toBe(true);
    expect(isMobileOnlyTool('tap_coordinates')).toBe(true);
    expect(isMobileOnlyTool('dismiss_keyboard')).toBe(true);
    expect(isMobileOnlyTool('dismiss_alert')).toBe(true);
    expect(isMobileOnlyTool('get_alert_text')).toBe(true);
    expect(isMobileOnlyTool('open_app')).toBe(true);
    expect(isMobileOnlyTool('close_app')).toBe(true);
    expect(isMobileOnlyTool('press_button')).toBe(true);
    expect(isMobileOnlyTool('device_context')).toBe(true);
    expect(isMobileOnlyTool('device_clipboard')).toBe(true);
    expect(isMobileOnlyTool('screen_recording')).toBe(true);
    expect(isMobileOnlyTool('device_logs')).toBe(true);
    expect(isMobileOnlyTool('generate_locators')).toBe(true);
  });

  it('returns false for browser-only and cross-platform tools', () => {
    expect(isMobileOnlyTool('cdp')).toBe(false);
    expect(isMobileOnlyTool('click')).toBe(false);
    expect(isMobileOnlyTool('scroll_to_element')).toBe(false);
    expect(isMobileOnlyTool('navigate')).toBe(false);
    expect(isMobileOnlyTool('screenshot')).toBe(false);
    expect(isMobileOnlyTool('build')).toBe(false);
  });

  it('returns false for unknown tools', () => {
    expect(isMobileOnlyTool('nonexistent_tool')).toBe(false);
  });
});

describe('checkPlatformGate', () => {
  it('allows browser-only tools on the browser platform', () => {
    expect(checkPlatformGate('navigate', 'browser')).toBeUndefined();
  });

  it('allows browser-only tools when no platform driver is present', () => {
    expect(checkPlatformGate('navigate', undefined)).toBeUndefined();
  });

  it.each(['events', 'logs'])('allows %s on mobile platforms', (tool) => {
    expect(checkPlatformGate(tool, 'ios')).toBeUndefined();
    expect(checkPlatformGate(tool, 'android')).toBeUndefined();
  });

  it('keeps network browser only', () => {
    expect(checkPlatformGate('network', 'ios')).toMatchObject({
      code: 'MM_TOOL_NOT_SUPPORTED_ON_PLATFORM',
    });
  });

  it('blocks browser-only tools on a mobile platform', () => {
    expect(checkPlatformGate('navigate', 'ios')).toStrictEqual({
      code: 'MM_TOOL_NOT_SUPPORTED_ON_PLATFORM',
      message: 'Tool "navigate" is not supported on ios platform',
    });
    expect(checkPlatformGate('hover', 'android')).toStrictEqual({
      code: 'MM_TOOL_NOT_SUPPORTED_ON_PLATFORM',
      message: 'Tool "hover" is not supported on android platform',
    });
  });

  it('allows mobile-only tools on a mobile platform', () => {
    expect(checkPlatformGate('hermes_targets', 'android')).toBeUndefined();
  });

  it('blocks mobile-only tools on the browser platform', () => {
    expect(checkPlatformGate('hermes_targets', 'browser')).toStrictEqual({
      code: 'MM_TOOL_NOT_SUPPORTED_ON_PLATFORM',
      message:
        'Tool "hermes_targets" is only supported on mobile (iOS/Android) platforms',
    });
  });

  it('blocks mobile-only tools when no platform driver is present', () => {
    expect(checkPlatformGate('hermes_targets', undefined)).toStrictEqual({
      code: 'MM_TOOL_NOT_SUPPORTED_ON_PLATFORM',
      message:
        'Tool "hermes_targets" is only supported on mobile (iOS/Android) platforms',
    });
  });

  it('allows cross-platform tools on any platform', () => {
    expect(checkPlatformGate('cdp', 'ios')).toBeUndefined();
    expect(checkPlatformGate('cdp', 'browser')).toBeUndefined();
    expect(checkPlatformGate('cdp', undefined)).toBeUndefined();
  });
});
