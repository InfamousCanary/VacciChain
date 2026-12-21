import { test, expect } from '@playwright/test';
import {
  TEST_PATIENT_ADDRESS,
  TEST_ADMIN_ADDRESS,
  installMockWallet,
  connectWallet,
  expectNoPrivateData,
  expectRouteRenders,
} from './helpers';

const CONNECT_BUTTON = 'button:has-text("Connect"), button:has-text("Wallet"), button:has-text("Freighter")';

test.describe('VacciChain Frontend E2E Tests', () => {
  test.describe('Landing Page', () => {
    test('should load landing page', async ({ page }) => {
      await page.goto('/');
      await expect(page).toHaveTitle(/VacciChain|Vaccination/i);
    });

    test('should display project overview', async ({ page }) => {
      await page.goto('/');
      const heading = page.locator('h1, h2');
      await expect(heading.first()).toBeVisible();
    });

    test('should have connect wallet button', async ({ page }) => {
      await page.goto('/');
      const connectButton = page.locator(CONNECT_BUTTON);
      await expect(connectButton.first()).toBeVisible();
    });
  });

  test.describe('Wallet Connection Flow', () => {
    test('should navigate to patient dashboard after wallet connect', async ({ page, context }) => {
      await installMockWallet(context, TEST_PATIENT_ADDRESS);
      await page.goto('/');
      await connectWallet(page);

      // The dashboard (or its empty state) must become visible after connecting.
      const dashboardIndicator = page.locator('text=Dashboard, text=Records, text=Vaccination');
      await expect(dashboardIndicator.first()).toBeVisible({ timeout: 10_000 });
    });

    test('should display wallet address after connection', async ({ page, context }) => {
      await installMockWallet(context, TEST_PATIENT_ADDRESS);
      await page.goto('/');
      await connectWallet(page);

      const addressDisplay = page.locator(`text=${TEST_PATIENT_ADDRESS.substring(0, 10)}`);
      await expect(addressDisplay.first()).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('Vaccination Records Display', () => {
    test('should display vaccination records on patient dashboard', async ({ page, context }) => {
      await installMockWallet(context, TEST_PATIENT_ADDRESS);
      await page.goto('/');
      await connectWallet(page);

      const recordsContainer = page.locator('[class*="record"], [class*="vaccination"], [class*="card"]');
      const emptyState = page.locator('text=No records, text=No vaccinations, text=empty');

      await expect(async () => {
        const hasRecords = await recordsContainer.first().isVisible();
        const hasEmptyState = await emptyState.first().isVisible();
        expect(hasRecords || hasEmptyState).toBeTruthy();
      }).toPass({ timeout: 10_000 });
    });

    test('should display vaccine name and date in records', async ({ page, context }) => {
      await installMockWallet(context, TEST_PATIENT_ADDRESS);
      await page.goto('/');
      await connectWallet(page);

      const vaccineInfo = page.locator('text=COVID, text=Pfizer, text=Moderna, text=2024');
      await expect(vaccineInfo.first()).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('Verification Page', () => {
    test('should load verification page', async ({ page }) => {
      await page.goto('/verify');
      const heading = page.locator('h1, h2');
      await expect(heading.first()).toBeVisible();
    });

    test('should accept wallet address input', async ({ page }) => {
      await page.goto('/verify');

      const input = page.locator('input[type="text"], input[placeholder*="wallet"], input[placeholder*="address"]');
      await expect(input.first()).toBeVisible();
      await input.first().fill(TEST_PATIENT_ADDRESS);
      await expect(input.first()).toHaveValue(TEST_PATIENT_ADDRESS);
    });

    test('should display verification result', async ({ page }) => {
      await page.goto('/verify');

      const input = page.locator('input[type="text"], input[placeholder*="wallet"]');
      const verifyButton = page.locator('button:has-text("Verify"), button:has-text("Check")');

      await expect(input.first()).toBeVisible();
      await expect(verifyButton.first()).toBeVisible();
      await input.first().fill(TEST_PATIENT_ADDRESS);
      await verifyButton.first().click();

      const result = page.locator('[class*="badge"], [class*="result"], [class*="status"]');
      await expect(result.first()).toBeVisible({ timeout: 10_000 });
    });

    test('should reject invalid wallet address', async ({ page }) => {
      await page.goto('/verify');

      const input = page.locator('input[type="text"], input[placeholder*="wallet"]');
      const verifyButton = page.locator('button:has-text("Verify"), button:has-text("Check")');

      await expect(input.first()).toBeVisible();
      await expect(verifyButton.first()).toBeVisible();
      await input.first().fill('invalid-address');
      await verifyButton.first().click();

      const errorMessage = page.locator('[class*="error"], text=Invalid, text=invalid');
      await expect(errorMessage.first()).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('Issuer Dashboard', () => {
    test('should load issuer dashboard for admin', async ({ page, context }) => {
      const adminAddress = process.env.ADMIN_PUBLIC_KEY || TEST_ADMIN_ADDRESS;
      await installMockWallet(context, adminAddress);

      await page.goto('/issuer');
      await connectWallet(page);

      const form = page.locator('form, [class*="form"]');
      await expect(form.first()).toBeVisible({ timeout: 10_000 });
    });

    test('should display vaccination form fields', async ({ page, context }) => {
      const adminAddress = process.env.ADMIN_PUBLIC_KEY || TEST_ADMIN_ADDRESS;
      await installMockWallet(context, adminAddress);

      await page.goto('/issuer');
      await connectWallet(page);

      const patientField = page.locator('input[placeholder*="patient"], input[placeholder*="wallet"]');
      const vaccineField = page.locator('input[placeholder*="vaccine"], input[placeholder*="name"]');
      const dateField = page.locator('input[type="date"], input[placeholder*="date"]');

      await expect(async () => {
        const hasPatientField = await patientField.first().isVisible();
        const hasVaccineField = await vaccineField.first().isVisible();
        const hasDateField = await dateField.first().isVisible();
        expect(hasPatientField || hasVaccineField || hasDateField).toBeTruthy();
      }).toPass({ timeout: 10_000 });
    });
  });

  test.describe('Navigation', () => {
    test('should navigate between pages', async ({ page }) => {
      await page.goto('/');

      const verifyLink = page.locator('a:has-text("Verify"), a:has-text("Check")');
      await expect(verifyLink.first()).toBeVisible();
      await verifyLink.first().click();
      await expect(page).toHaveURL(/\/verify/);
    });

    test('should have responsive layout', async ({ page }) => {
      await page.goto('/');

      const viewport = page.viewportSize();
      expect(viewport).toBeTruthy();

      const mainContent = page.locator('main, [role="main"], body > div');
      await expect(mainContent.first()).toBeVisible();
    });
  });

  test.describe('Error Handling', () => {
    test('should handle network errors gracefully', async ({ page }) => {
      await page.context().setOffline(true);
      await page.goto('/verify').catch(() => {});
      await page.context().setOffline(false);

      const heading = page.locator('h1, h2');
      await expect(heading.first()).toBeVisible({ timeout: 10_000 });
    });

    test('should display error message for failed requests', async ({ page }) => {
      await page.goto('/verify');

      const verifyButton = page.locator('button:has-text("Verify")');
      await expect(verifyButton.first()).toBeVisible();
      await verifyButton.first().click();

      const errorMessage = page.locator('[class*="error"], [role="alert"]');
      await expect(errorMessage.first()).toBeVisible({ timeout: 10_000 });
    });
  });

  test.describe('Smoke: routes render without private data before authorization', () => {
    const routes = ['/', '/verify', '/consent', '/issuer'];

    for (const route of routes) {
      test(`${route} renders without private data before authorization`, async ({ page }) => {
        await expectRouteRenders(page, route);
        await expectNoPrivateData(page);
      });
    }

    test('consent screen is reachable and gated before wallet authorization', async ({ page }) => {
      await page.goto('/consent');
      await expect(page.locator('h1, h2').first()).toBeVisible();
      await expectNoPrivateData(page);

      const consentPrompt = page.locator('text=Consent, text=Authorize, text=Permission');
      await expect(consentPrompt.first()).toBeVisible({ timeout: 10_000 });
    });
  });
});
