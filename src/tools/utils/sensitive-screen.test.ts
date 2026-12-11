import { describe, expect, it } from 'vitest';

import { sensitiveScreenReason, withholdText } from './sensitive-screen.js';

const PHRASE =
  'test test test test test test test test test test test junk'.split(' ');

describe('sensitiveScreenReason', () => {
  it.each([
    ['Extension reveal SRP', 'reveal-seed-tabs-container'],
    ['Extension backup and confirm steps', 'recovery-phrase-chips'],
    ['Extension private key list', 'multichain-private-keyring-list'],
    ['Mobile reveal SRP', 'reveal-private-credential-screen'],
    ['Mobile reveal SRP QR tab, fallback read', 'reveal-credential-title'],
    ['Mobile backup step', 'manual_backup_step_1-screen'],
    ['Mobile first word, fallback read', 'manual-backup-step-1-word-0'],
    ['Mobile confirm step', 'missing-words-0'],
  ])('withholds %s (%s)', (_screen, testId) => {
    expect(sensitiveScreenReason([{ testId }])).toBe(
      `the screen can show a Secret Recovery Phrase or private key (test ID ${testId})`,
    );
  });

  it.each([
    [
      'Extension wallet home',
      [
        'account-menu-icon',
        'eth-overview-send',
        'multichain-token-list-button',
      ],
    ],
    [
      'Extension reveal SRP password and quiz',
      ['reveal-seed-page', 'reveal-seed-password-form', 'srp-quiz-continue'],
    ],
    [
      'Mobile wallet home',
      ['wallet-screen', 'account-picker', 'asset-ETH', 'tab-bar-item-Wallet'],
    ],
    [
      'Mobile security settings',
      ['reveal-seed-button', 'show-private-key', 'srp-list'],
    ],
  ])('does not withhold %s', (_screen, testIds) => {
    expect(
      sensitiveScreenReason(testIds.map((testId) => ({ testId }))),
    ).toBeUndefined();
  });
});

describe('withholdText', () => {
  it('drops the words and keeps refs, roles, test IDs and bounds', () => {
    const bounds = { x: 0, y: 0, width: 10, height: 10 };
    const screen = withholdText(
      {
        testIds: [
          {
            testId: 'recovery-phrase-chips',
            tag: 'element',
            text: PHRASE.join(''),
            visible: true,
          },
        ],
        nodes: [
          {
            ref: 'e1',
            role: 'generic',
            name: PHRASE[0],
            testId: 'recovery-phrase-chip-0',
            textContent: `1.${PHRASE[0]}`,
            bounds,
          },
          { ref: 'e2', role: 'button', name: 'Back' },
        ],
        warnings: ['ax-tree-fallback'],
      },
      'reason',
    );

    expect(screen).toStrictEqual({
      testIds: [
        { testId: 'recovery-phrase-chips', tag: 'element', visible: true },
      ],
      nodes: [
        {
          ref: 'e1',
          role: 'generic',
          name: '',
          testId: 'recovery-phrase-chip-0',
          bounds,
        },
        { ref: 'e2', role: 'button', name: '' },
      ],
      warnings: [
        'ax-tree-fallback',
        'sensitive-screen: reason. Labels, values and screenshots are withheld; navigate by test ID or ref.',
      ],
    });
  });
});
