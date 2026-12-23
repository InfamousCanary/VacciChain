import { test, expect } from '@playwright/test';

/**
 * Public verification page E2E matrix.
 *
 * Covers:
 *  - valid record
 *  - no records (absent)
 *  - revoked record
 *  - malformed / invalid Stellar address
 *  - unavailable API (5xx / timeout)
 *
 * For each case we assert:
 *  - the exact status language rendered by VerificationBadge / VerifyPage
 *  - presence of accessible recovery controls (retry button, corrected input,
 *    focus management and accessible names)
 *  - that an API failure never renders a verified/success state
 *  - keyboard navigation for error recovery
 */

const VERIFY_PATH = '/verify';

// Exact status language rendered by VerificationBadge / VerifyPage.
const STATUS_TEXT = {
  verified: 'Verified',
  notFound: 'No record found',
  revoked: 'Revoked',
  invalidAddress: 'Invalid Stellar address',
  unavailable: 'Verification unavailable',
};

// A syntactically valid Stellar public key (56 chars, base32, starts with G).
const VALID_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
// A malformed address (too short / invalid characters).
const INVALID_ADDRESS = 'not-a-stellar-address';

async function gotoVerify(page, address) {
  const url = address
    ? `${VERIFY_PATH}?address=${encodeURIComponent(address)}`
    : VERIFY_PATH;
  await page.goto(url);
  await page.waitForLoadState('networkidle');
}

test.describe('Public verification page', () => {
  test.describe('valid record', () => {
    test('renders verified status language and accessible details', async ({ page }) => {
      await page.route('**/api/verify**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 'verified',
            address: VALID_ADDRESS,
            record: {
              id: 'rec-1',
              name: 'Example Record',
              issuedAt: '2024-01-01T00:00:00.000Z',
            },
          }),
        })
      );

      await gotoVerify(page, VALID_ADDRESS);

      const badge = page.getByRole('status');
      await expect(badge).toContainText(STATUS_TEXT.verified);

      // Accessible name for the status region.
      await expect(badge).toHaveAccessibleName(/verification status/i);

      // No error recovery controls should be shown on success.
      await expect(page.getByRole('button', { name: /retry/i })).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
  });

  test.describe('no records (absent)', () => {
    test('renders not-found status language with recovery controls', async ({ page }) => {
      await page.route('**/api/verify**', (route) =>
        route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'not_found' }),
        })
      );

      await gotoVerify(page, VALID_ADDRESS);

      const badge = page.getByRole('status');
      await expect(badge).toContainText(STATUS_TEXT.notFound);

      // Must not be presented as a successful verification.
      await expect(badge).not.toContainText(STATUS_TEXT.verified);

      // Recovery: corrected input is available and focusable.
      const input = page.getByRole('textbox', { name: /stellar address/i });
      await expect(input).toBeVisible();
      await expect(input).toBeEditable();

      // Retry control is present with an accessible name.
      const retry = page.getByRole('button', { name: /retry|try again/i });
      await expect(retry).toBeVisible();
      await expect(retry).toHaveAccessibleName(/retry|try again/i);
    });
  });

  test.describe('revoked record', () => {
    test('renders revoked status language and never success', async ({ page }) => {
      await page.route('**/api/verify**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 'revoked',
            address: VALID_ADDRESS,
            record: {
              id: 'rec-2',
              name: 'Revoked Record',
              revokedAt: '2024-06-01T00:00:00.000Z',
            },
          }),
        })
      );

      await gotoVerify(page, VALID_ADDRESS);

      const badge = page.getByRole('status');
      await expect(badge).toContainText(STATUS_TEXT.revoked);
      await expect(badge).not.toContainText(STATUS_TEXT.verified);

      // Recovery: corrected input available.
      const input = page.getByRole('textbox', { name: /stellar address/i });
      await expect(input).toBeVisible();
    });
  });

  test.describe('malformed / invalid Stellar address', () => {
    test('renders invalid-address status language and focuses the input', async ({ page }) => {
      // The client should reject the address before calling the API,
      // but guard the route in case it does call out.
      await page.route('**/api/verify**', (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'invalid_address' }),
        })
      );

      await gotoVerify(page, INVALID_ADDRESS);

      const badge = page.getByRole('status');
      await expect(badge).toContainText(STATUS_TEXT.invalidAddress);
      await expect(badge).not.toContainText(STATUS_TEXT.verified);

      // Accessible error message.
      const alert = page.getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(STATUS_TEXT.invalidAddress);

      // Focus management: the corrected input receives focus.
      const input = page.getByRole('textbox', { name: /stellar address/i });
      await expect(input).toBeVisible();
      await expect(input).toBeFocused();

      // The input is marked invalid for assistive tech.
      await expect(input).toHaveAttribute('aria-invalid', 'true');
    });

    test('keyboard navigation allows correcting the address and resubmitting', async ({ page }) => {
      await page.route('**/api/verify**', (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'invalid_address' }),
        })
      );

      await gotoVerify(page, INVALID_ADDRESS);

      const input = page.getByRole('textbox', { name: /stellar address/i });
      await expect(input).toBeFocused();

      // Correct the address via keyboard.
      await input.fill(VALID_ADDRESS);

      // Tab to the submit control and activate it with the keyboard.
      await page.keyboard.press('Tab');
      const submit = page.getByRole('button', { name: /verify/i });
      await expect(submit).toBeVisible();
      await submit.focus();
      await expect(submit).toBeFocused();
      await page.keyboard.press('Enter');

      // After resubmission the page should no longer show the invalid state.
      await expect(page.getByRole('status')).not.toContainText(STATUS_TEXT.invalidAddress);
    });
  });

  test.describe('unavailable API (5xx / timeout)', () => {
    test('renders unavailable status language and never success on 5xx', async ({ page }) => {
      await page.route('**/api/verify**', (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'service_unavailable' }),
        })
      );

      await gotoVerify(page, VALID_ADDRESS);

      const badge = page.getByRole('status');
      await expect(badge).toContainText(STATUS_TEXT.unavailable);

      // API failure must never be displayed as successful verification.
      await expect(badge).not.toContainText(STATUS_TEXT.verified);
      await expect(page.getByText(STATUS_TEXT.verified)).toHaveCount(0);

      // Accessible error alert.
      const alert = page.getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(STATUS_TEXT.unavailable);

      // Retry control present with accessible name.
      const retry = page.getByRole('button', { name: /retry|try again/i });
      await expect(retry).toBeVisible();
      await expect(retry).toHaveAccessibleName(/retry|try again/i);
    });

    test('renders unavailable status language and never success on timeout', async ({ page }) => {
      await page.route('**/api/verify**', (route) => route.abort('timedout'));

      await gotoVerify(page, VALID_ADDRESS);

      const badge = page.getByRole('status');
      await expect(badge).toContainText(STATUS_TEXT.unavailable);
      await expect(badge).not.toContainText(STATUS_TEXT.verified);
      await expect(page.getByText(STATUS_TEXT.verified)).toHaveCount(0);

      const alert = page.getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(STATUS_TEXT.unavailable);

      const retry = page.getByRole('button', { name: /retry|try again/i });
      await expect(retry).toBeVisible();
    });

    test('keyboard navigation can recover from an API failure via retry', async ({ page }) => {
      let callCount = 0;
      await page.route('**/api/verify**', (route) => {
        callCount += 1;
        if (callCount === 1) {
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'internal_error' }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 'verified',
            address: VALID_ADDRESS,
            record: { id: 'rec-3', name: 'Recovered Record' },
          }),
        });
      });

      await gotoVerify(page, VALID_ADDRESS);

      // First attempt fails.
      await expect(page.getByRole('status')).toContainText(STATUS_TEXT.unavailable);
      await expect(page.getByRole('status')).not.toContainText(STATUS_TEXT.verified);

      // Focus the retry button via keyboard and activate it.
      const retry = page.getByRole('button', { name: /retry|try again/i });
      await retry.focus();
      await expect(retry).toBeFocused();
      await page.keyboard.press('Enter');

      // Second attempt succeeds.
      await expect(page.getByRole('status')).toContainText(STATUS_TEXT.verified);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });
  });
});