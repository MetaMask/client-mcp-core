import type { A11yNodeTrimmed, TestIdItem } from '../types/discovery.js';

// Test IDs on screen while a Secret Recovery Phrase or private key can be
// shown.
const SENSITIVE_TEST_IDS = new Set([
  // Extension: the phrase in the onboarding backup and confirm steps
  // (`recovery-phrase-chips.tsx`), reveal SRP with its text and QR tabs
  // (`reveal-seed-content.tsx`), the private key list
  // (`multichain-private-key-list.tsx`).
  'recovery-phrase-chips',
  'reveal-seed-tabs-container',
  'multichain-private-keyring-list',
  // Mobile: reveal SRP (`RevealSeedView.testIds.ts`), the backup step, and
  // the reveal header title, the first word of reveal SRP and backup and the
  // first word choice of the confirm step (`ManualBackUpSteps.testIds.ts`):
  // the iOS fallback read can drop the screen containers.
  'reveal-private-credential-screen',
  'reveal-credential-title',
  'manual_backup_step_1-screen',
  'manual-backup-step-1-word-0',
  'missing-words-0',
]);

/**
 * Tells whether the screen can show a Secret Recovery Phrase or private key.
 *
 * @param items - All test IDs of the screen, or its accessibility nodes.
 * @returns Why the screen is sensitive, or undefined.
 */
export function sensitiveScreenReason(
  items: { testId?: string }[],
): string | undefined {
  const match = items.find(
    ({ testId }) => testId !== undefined && SENSITIVE_TEST_IDS.has(testId),
  );
  return match
    ? `the screen can show a Secret Recovery Phrase or private key (test ID ${match.testId})`
    : undefined;
}

/**
 * Drops the labels and values of a sensitive screen. Roles, refs, test IDs
 * and bounds stay, so the agent can still navigate away.
 *
 * @param screen - The screen.
 * @param screen.testIds - Its test IDs.
 * @param screen.nodes - Its accessibility nodes.
 * @param screen.warnings - The warnings of the read, if any.
 * @param reason - Why the screen is sensitive.
 * @returns The screen without text, with a warning that says why.
 */
export function withholdText(
  screen: {
    testIds: TestIdItem[];
    nodes: A11yNodeTrimmed[];
    warnings?: string[];
  },
  reason: string,
): { testIds: TestIdItem[]; nodes: A11yNodeTrimmed[]; warnings: string[] } {
  return {
    testIds: screen.testIds.map(({ text: _text, ...item }) => item),
    nodes: screen.nodes.map(({ textContent: _textContent, ...node }) => ({
      ...node,
      name: '',
    })),
    warnings: [
      ...(screen.warnings ?? []),
      `sensitive-screen: ${reason}. Labels, values and screenshots are withheld; navigate by test ID or ref.`,
    ],
  };
}
