// frontend/e2e/accessibility.spec.js
//
// Automated WCAG checks for high-value flows (Backlog #169).
//
// Runs @axe-core/playwright against representative routes and open
// modal/form states. Violations fail the test unless they are covered by an
// entry in the exception registry (see ./helpers/axeExceptions.js). Each
// exception must carry an owner and an expiry date; once an exception
// expires it is no longer applied and the violation fails the run again.
// Rules are never disabled globally.

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  AXE_EXCEPTIONS,
  getActiveExceptions,
  getExpiredExceptions,
  isExceptionExpired,
  matchesException,
} from './helpers/axeExceptions';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/**
 * Filter axe violations through the exception registry.
 *
 * A violation is only suppressed when every offending node matches an
 * active (non-expired) exception that names the rule and a selector that
 * matches the node's target. Expired exceptions are reported so the test
 * fails loudly instead of silently keeping a stale suppression.
 */
function applyExceptionRegistry(violations) {
  const active = getActiveExceptions();
  const expired = getExpiredExceptions();

  const remaining = [];
  const suppressed = [];

  for (const violation of violations) {
    const unmatchedNodes = [];

    for (const node of violation.nodes) {
      const exception = active.find((entry) =>
        matchesException(entry, violation.id, node.target)
      );

      if (exception) {
        suppressed.push({
          rule: violation.id,
          target: node.target,
          owner: exception.owner,
          expires: exception.expires,
        });
      } else {
        unmatchedNodes.push(node);
      }
    }

    if (unmatchedNodes.length > 0) {
      remaining.push({ ...violation, nodes: unmatchedNodes });
    }
  }

  return { remaining, suppressed, expired };
}

/**
 * Run axe on the current page state and assert there are no un-excepted
 * violations. Also fails if the registry contains expired exceptions so
 * stale suppressions cannot linger.
 */
async function expectNoAxeViolations(page, contextLabel) {
  const results = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();

  const { remaining, suppressed, expired } = applyExceptionRegistry(
    results.violations
  );

  if (suppressed.length > 0) {
    // Surface what was suppressed for traceability in CI logs.
    console.log(
      `[a11y:${contextLabel}] suppressed ${suppressed.length} node(s) via exception registry:`,
      JSON.stringify(suppressed, null, 2)
    );
  }

  if (expired.length > 0) {
    const expiredSummary = expired
      .map(
        (entry) =>
          `- rule "${entry.rule}" (selector: ${entry.selector}) owned by ${entry.owner} expired on ${entry.expires}`
      )
      .join('\n');
    throw new Error(
      `[a11y:${contextLabel}] The following accessibility exceptions have expired and must be fixed or renewed:\n${expiredSummary}`
    );
  }

  if (remaining.length > 0) {
    const summary = remaining
      .map((violation) => {
        const nodes = violation.nodes
          .map((node) => `    - ${node.target.join(' ')}`)
          .join('\n');
        return `  [${violation.impact}] ${violation.id}: ${violation.help}\n${nodes}`;
      })
      .join('\n');

    throw new Error(
      `[a11y:${contextLabel}] ${remaining.length} accessibility violation(s) found:\n${summary}`
    );
  }

  expect(remaining, `No un-excepted axe violations on ${contextLabel}`).toEqual(
    []
  );
}

// ---------------------------------------------------------------------------
// Representative routes
// ---------------------------------------------------------------------------

test.describe('Accessibility: representative routes', () => {
  test('landing page has no WCAG violations', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expectNoAxeViolations(page, 'route:/');
  });

  test('issuer dashboard has no WCAG violations', async ({ page }) => {
    await page.goto('/issuer');
    await page.waitForLoadState('networkidle');
    await expectNoAxeViolations(page, 'route:/issuer');
  });

  test('patient portal has no WCAG violations', async ({ page }) => {
    await page.goto('/patient');
    await page.waitForLoadState('networkidle');
    await expectNoAxeViolations(page, 'route:/patient');
  });

  test('analytics view has no WCAG violations', async ({ page }) => {
    await page.goto('/analytics');
    await page.waitForLoadState('networkidle');
    await expectNoAxeViolations(page, 'route:/analytics');
  });

  test('verification page has no WCAG violations', async ({ page }) => {
    await page.goto('/verification');
    await page.waitForLoadState('networkidle');
    await expectNoAxeViolations(page, 'route:/verification');
  });
});

// ---------------------------------------------------------------------------
// Open modal / form states
// ---------------------------------------------------------------------------

test.describe('Accessibility: modal and form states', () => {
  test('ConfirmMintDialog open state has no WCAG violations', async ({
    page,
  }) => {
    await page.goto('/issuer');
    await page.waitForLoadState('networkidle');

    const trigger = page.getByRole('button', { name: /mint/i }).first();
    await trigger.click();

    const dialog = page.getByRole('dialog', { name: /confirm mint/i });
    await expect(dialog).toBeVisible();

    await expectNoAxeViolations(page, 'modal:ConfirmMintDialog');
  });

  test('RecordDetailModal open state has no WCAG violations', async ({
    page,
  }) => {
    await page.goto('/patient');
    await page.waitForLoadState('networkidle');

    const recordTrigger = page
      .getByRole('button', { name: /view details|record/i })
      .first();
    await recordTrigger.click();

    const dialog = page.getByRole('dialog', { name: /record detail/i });
    await expect(dialog).toBeVisible();

    await expectNoAxeViolations(page, 'modal:RecordDetailModal');
  });

  test('QRCodeModal open state has no WCAG violations', async ({ page }) => {
    await page.goto('/patient');
    await page.waitForLoadState('networkidle');

    const qrTrigger = page.getByRole('button', { name: /qr|share/i }).first();
    await qrTrigger.click();

    const dialog = page.getByRole('dialog', { name: /qr/i });
    await expect(dialog).toBeVisible();

    await expectNoAxeViolations(page, 'modal:QRCodeModal');
  });

  test('consent screen has no WCAG violations', async ({ page }) => {
    await page.goto('/patient/consent');
    await page.waitForLoadState('networkidle');

    await expectNoAxeViolations(page, 'form:consent');
  });
});

// ---------------------------------------------------------------------------
// Exception registry hygiene
// ---------------------------------------------------------------------------

test.describe('Accessibility: exception registry', () => {
  test('every exception has an owner and a valid expiry date', () => {
    for (const entry of AXE_EXCEPTIONS) {
      expect(entry.owner, `exception for "${entry.rule}" has an owner`).toBeTruthy();
      expect(
        entry.expires,
        `exception for "${entry.rule}" has an expiry date`
      ).toBeTruthy();
      expect(
        Number.isNaN(Date.parse(entry.expires)),
        `exception for "${entry.rule}" has a parseable expiry date`
      ).toBe(false);
    }
  });

  test('no exceptions have expired', () => {
    const expired = AXE_EXCEPTIONS.filter((entry) =>
      isExceptionExpired(entry)
    );
    expect(
      expired,
      'Expired accessibility exceptions must be fixed or renewed'
    ).toEqual([]);
  });
});