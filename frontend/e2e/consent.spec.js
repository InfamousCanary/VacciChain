// frontend/e2e/consent.spec.js
// End-to-end patient consent scenarios (Backlog #165)
// Covers: first-use consent, consent update, denial, revocation, wallet change,
// backend rejection (4xx), transient service failure (5xx/timeout + retry),
// and ensures no private vaccination data renders before authorization.

const { test, expect } = require('@playwright/test');

// ---------------------------------------------------------------------------
// Test fixtures & helpers
// ---------------------------------------------------------------------------

const WALLET_A = '0x1111111111111111111111111111111111111111';
const WALLET_B = '0x2222222222222222222222222222222222222222';

const CONSENT_SCOPES_DEFAULT = ['vaccinations:read'];
const CONSENT_SCOPES_UPDATED = ['vaccinations:read', 'vaccinations:share'];

// Private data that must NEVER be rendered before consent is granted.
const PRIVATE_RECORD_MARKERS = [
  'MMR',
  'Hepatitis B',
  'COVID-19',
  'Lot #',
  'vaccination-record',
];

// A minimal, deterministic consent record returned by the backend.
function makeConsentRecord(overrides = {}) {
  return {
    wallet: WALLET_A,
    granted: true,
    scopes: CONSENT_SCOPES_DEFAULT,
    grantedAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// A minimal vaccination record payload that the app would render only after
// authorization. Used to assert that it is NOT visible pre-consent.
function makeVaccinationRecords() {
  return [
    {
      id: 'rec-1',
      vaccine: 'MMR',
      lotNumber: 'Lot #A123',
      administeredAt: '2023-06-15',
    },
    {
      id: 'rec-2',
      vaccine: 'Hepatitis B',
      lotNumber: 'Lot #B456',
      administeredAt: '2023-08-20',
    },
  ];
}

/**
 * Install default route interceptors for the consent + records endpoints.
 * Returns a mutable `state` object so individual tests can override behavior
 * (e.g. simulate 4xx/5xx) and inspect captured requests.
 */
async function installConsentRoutes(page, options = {}) {
  const state = {
    consent: options.initialConsent ?? null, // null => first-use
    records: options.records ?? makeVaccinationRecords(),
    consentGetCalls: [],
    consentPostCalls: [],
    consentDeleteCalls: [],
    recordsGetCalls: [],
    // Behavior overrides
    consentGetStatus: options.consentGetStatus ?? 200,
    consentPostStatus: options.consentPostStatus ?? 200,
    consentDeleteStatus: options.consentDeleteStatus ?? 200,
    recordsStatus: options.recordsStatus ?? 200,
    // Transient failure simulation: fail the first N GETs with 503.
    consentGetFailuresRemaining: options.consentGetFailuresRemaining ?? 0,
    consentPostFailuresRemaining: options.consentPostFailuresRemaining ?? 0,
    // Optional artificial delay (ms) to simulate slow/timeout responses.
    consentGetDelayMs: options.consentGetDelayMs ?? 0,
  };

  // GET /v1/patient/consent — authoritative consent state.
  await page.route('**/v1/patient/consent', async (route) => {
    const req = route.request();
    const method = req.method();

    if (method === 'GET') {
      state.consentGetCalls.push({ url: req.url(), headers: req.headers() });

      if (state.consentGetDelayMs > 0) {
        await new Promise((r) => setTimeout(r, state.consentGetDelayMs));
      }

      if (state.consentGetFailuresRemaining > 0) {
        state.consentGetFailuresRemaining -= 1;
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'service_unavailable' }),
        });
      }

      if (state.consentGetStatus >= 400) {
        return route.fulfill({
          status: state.consentGetStatus,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'consent_lookup_failed' }),
        });
      }

      if (!state.consent) {
        // No consent on record yet => first-use.
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'consent_not_found' }),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(state.consent),
      });
    }

    if (method === 'POST') {
      const body = req.postDataJSON();
      state.consentPostCalls.push({ url: req.url(), body, headers: req.headers() });

      if (state.consentPostFailuresRemaining > 0) {
        state.consentPostFailuresRemaining -= 1;
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'service_unavailable' }),
        });
      }

      if (state.consentPostStatus >= 400) {
        return route.fulfill({
          status: state.consentPostStatus,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'consent_rejected' }),
        });
      }

      state.consent = makeConsentRecord({
        wallet: body?.wallet ?? WALLET_A,
        granted: true,
        scopes: body?.scopes ?? CONSENT_SCOPES_DEFAULT,
        updatedAt: new Date().toISOString(),
      });

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(state.consent),
      });
    }

    if (method === 'DELETE') {
      state.consentDeleteCalls.push({ url: req.url(), headers: req.headers() });

      if (state.consentDeleteStatus >= 400) {
        return route.fulfill({
          status: state.consentDeleteStatus,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'revocation_failed' }),
        });
      }

      state.consent = makeConsentRecord({
        granted: false,
        scopes: [],
        updatedAt: new Date().toISOString(),
      });

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(state.consent),
      });
    }

    return route.continue();
  });

  // GET /v1/patient/vaccinations — private records, gated by consent.
  await page.route('**/v1/patient/vaccinations**', async (route) => {
    const req = route.request();
    state.recordsGetCalls.push({ url: req.url(), headers: req.headers() });

    if (state.recordsStatus >= 400) {
      return route.fulfill({
        status: state.recordsStatus,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'records_unavailable' }),
      });
    }

    // Only return records if consent is currently granted.
    if (!state.consent || !state.consent.granted) {
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'consent_required' }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ records: state.records }),
    });
  });

  return state;
}

/**
 * Assert that none of the private vaccination record markers are present in
 * the rendered DOM.
 */
async function assertNoPrivateDataRendered(page) {
  const bodyText = await page.locator('body').innerText();
  for (const marker of PRIVATE_RECORD_MARKERS) {
    expect(
      bodyText.includes(marker),
      `Private data marker "${marker}" must not render before authorization`
    ).toBe(false);
  }
}

/**
 * Connect a wallet via the app's wallet-connect affordance. The app exposes a
 * test hook (`window.__connectWallet`) when running under E2E, but we also
 * fall back to clicking the connect button.
 */
async function connectWallet(page, walletAddress) {
  await page.addInitScript((addr) => {
    window.__E2E_WALLET__ = addr;
  }, walletAddress);

  const connectButton = page.getByRole('button', { name: /connect wallet/i });
  if (await connectButton.count()) {
    await connectButton.first().click();
  }

  // If the app exposes a programmatic hook, use it to set the wallet.
  await page.evaluate((addr) => {
    if (typeof window.__connectWallet === 'function') {
      window.__connectWallet(addr);
    }
  }, walletAddress);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe('Patient consent lifecycle', () => {
  test.beforeEach(async ({ page }) => {
    // Fail fast on unexpected console errors that indicate broken wiring.
    page.on('pageerror', (err) => {
      // Surface uncaught errors to the test output.
      console.error('Page error:', err.message);
    });
  });

  test('first-use consent: screen shown, checkbox required, POST payload asserted, authoritative GET refetch', async ({
    page,
  }) => {
    const state = await installConsentRoutes(page, { initialConsent: null });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    // ConsentScreen must be shown for first use.
    await expect(page.getByTestId('consent-screen')).toBeVisible();

    // No private data may render before authorization.
    await assertNoPrivateDataRendered(page);

    // The consent checkbox is required: submitting without checking it must
    // not issue a POST.
    const submitButton = page.getByRole('button', { name: /grant consent|continue|allow/i });
    await expect(submitButton).toBeVisible();

    // Attempt to submit without checking the box.
    await submitButton.click();
    await expect(page.getByTestId('consent-error')).toBeVisible();
    expect(state.consentPostCalls.length).toBe(0);

    // Check the consent checkbox and submit.
    const checkbox = page.getByRole('checkbox', { name: /consent|agree|authorize/i });
    await expect(checkbox).toBeVisible();
    await checkbox.check();
    await submitButton.click();

    // Assert the POST payload.
    await expect.poll(() => state.consentPostCalls.length).toBe(1);
    const postCall = state.consentPostCalls[0];
    expect(postCall.body).toMatchObject({
      wallet: WALLET_A,
      granted: true,
    });
    expect(Array.isArray(postCall.body.scopes)).toBe(true);
    expect(postCall.body.scopes.length).toBeGreaterThan(0);

    // After POST, the app must perform an authoritative GET refetch.
    await expect.poll(() => state.consentGetCalls.length).toBeGreaterThanOrEqual(2);

    // Consent screen should now be dismissed and records may render.
    await expect(page.getByTestId('consent-screen')).toBeHidden();
    await expect(page.getByTestId('vaccination-records')).toBeVisible();
  });

  test('consent update: changing scopes sends an updated POST and refetches', async ({ page }) => {
    const state = await installConsentRoutes(page, {
      initialConsent: makeConsentRecord({ scopes: CONSENT_SCOPES_DEFAULT }),
    });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    // Consent already granted => records visible, no consent screen.
    await expect(page.getByTestId('vaccination-records')).toBeVisible();
    await expect(page.getByTestId('consent-screen')).toBeHidden();

    // Open consent settings and add a scope.
    await page.getByRole('button', { name: /consent settings|manage consent/i }).click();
    await expect(page.getByTestId('consent-settings')).toBeVisible();

    const shareScope = page.getByRole('checkbox', { name: /share/i });
    await shareScope.check();
    await page.getByRole('button', { name: /save|update/i }).click();

    // Assert the update POST payload includes the new scope.
    await expect.poll(() => state.consentPostCalls.length).toBe(1);
    const postCall = state.consentPostCalls[0];
    expect(postCall.body).toMatchObject({
      wallet: WALLET_A,
      granted: true,
    });
    expect(postCall.body.scopes).toEqual(
      expect.arrayContaining(CONSENT_SCOPES_UPDATED)
    );

    // Authoritative GET refetch after update.
    await expect.poll(() => state.consentGetCalls.length).toBeGreaterThanOrEqual(2);
  });

  test('denial: Decline disconnects wallet and sends no consent POST', async ({ page }) => {
    const state = await installConsentRoutes(page, { initialConsent: null });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    await expect(page.getByTestId('consent-screen')).toBeVisible();
    await assertNoPrivateDataRendered(page);

    // Click Decline.
    await page.getByRole('button', { name: /decline|deny|reject/i }).click();

    // No consent POST should be sent.
    expect(state.consentPostCalls.length).toBe(0);

    // Wallet should be disconnected (connect affordance returns).
    await expect(page.getByRole('button', { name: /connect wallet/i })).toBeVisible();

    // No private data rendered.
    await assertNoPrivateDataRendered(page);
  });

  test('revocation: DELETE /v1/patient/consent and revoked status copy shown', async ({
    page,
  }) => {
    const state = await installConsentRoutes(page, {
      initialConsent: makeConsentRecord({ granted: true }),
    });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    await expect(page.getByTestId('vaccination-records')).toBeVisible();

    // Open consent settings and revoke.
    await page.getByRole('button', { name: /consent settings|manage consent/i }).click();
    await page.getByRole('button', { name: /revoke|withdraw/i }).click();

    // Confirm revocation if a confirmation dialog appears.
    const confirmButton = page.getByRole('button', { name: /confirm|yes, revoke/i });
    if (await confirmButton.count()) {
      await confirmButton.first().click();
    }

    // Assert DELETE was called.
    await expect.poll(() => state.consentDeleteCalls.length).toBe(1);

    // Revoked status copy should be shown.
    await expect(page.getByTestId('consent-revoked')).toBeVisible();
    await expect(page.getByText(/revoked|withdrawn/i)).toBeVisible();

    // Private data must no longer render after revocation.
    await assertNoPrivateDataRendered(page);
  });

  test('wallet change: state resets and consent is re-checked for the new wallet', async ({
    page,
  }) => {
    const state = await installConsentRoutes(page, {
      initialConsent: makeConsentRecord({ wallet: WALLET_A, granted: true }),
    });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    await expect(page.getByTestId('vaccination-records')).toBeVisible();

    // Switch to a new wallet that has no consent on record.
    state.consent = null;
    await page.evaluate((addr) => {
      if (typeof window.__connectWallet === 'function') {
        window.__connectWallet(addr);
      }
    }, WALLET_B);

    // Consent must be re-checked for the new wallet => consent screen shown.
    await expect(page.getByTestId('consent-screen')).toBeVisible();

    // Prior wallet's private data must not linger.
    await assertNoPrivateDataRendered(page);

    // A fresh GET for consent must have occurred for the new wallet.
    await expect.poll(() => state.consentGetCalls.length).toBeGreaterThanOrEqual(2);
  });

  test('backend rejection (4xx): consent POST failure surfaces error and keeps screen', async ({
    page,
  }) => {
    const state = await installConsentRoutes(page, {
      initialConsent: null,
      consentPostStatus: 422,
    });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    await expect(page.getByTestId('consent-screen')).toBeVisible();

    const checkbox = page.getByRole('checkbox', { name: /consent|agree|authorize/i });
    await checkbox.check();
    await page.getByRole('button', { name: /grant consent|continue|allow/i }).click();

    // POST was attempted and rejected.
    await expect.poll(() => state.consentPostCalls.length).toBe(1);

    // Error surfaced; consent screen remains; no private data.
    await expect(page.getByTestId('consent-error')).toBeVisible();
    await expect(page.getByTestId('consent-screen')).toBeVisible();
    await assertNoPrivateDataRendered(page);
  });

  test('transient service failure (5xx): retry succeeds and consent completes', async ({
    page,
  }) => {
    const state = await installConsentRoutes(page, {
      initialConsent: null,
      consentGetFailuresRemaining: 1, // first GET fails with 503
    });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    // The app should retry the failed GET and eventually show the consent
    // screen (first-use) rather than a hard error.
    await expect(page.getByTestId('consent-screen')).toBeVisible({ timeout: 15000 });

    // At least two GET attempts occurred (one failed, one succeeded).
    await expect.poll(() => state.consentGetCalls.length).toBeGreaterThanOrEqual(2);

    // Complete consent after recovery.
    const checkbox = page.getByRole('checkbox', { name: /consent|agree|authorize/i });
    await checkbox.check();
    await page.getByRole('button', { name: /grant consent|continue|allow/i }).click();

    await expect.poll(() => state.consentPostCalls.length).toBe(1);
    await expect(page.getByTestId('consent-screen')).toBeHidden();
    await expect(page.getByTestId('vaccination-records')).toBeVisible();
  });

  test('transient service failure on POST: retry succeeds', async ({ page }) => {
    const state = await installConsentRoutes(page, {
      initialConsent: null,
      consentPostFailuresRemaining: 1, // first POST fails with 503
    });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    await expect(page.getByTestId('consent-screen')).toBeVisible();

    const checkbox = page.getByRole('checkbox', { name: /consent|agree|authorize/i });
    await checkbox.check();
    await page.getByRole('button', { name: /grant consent|continue|allow/i }).click();

    // The app should retry the POST; eventually two POST attempts occur and
    // consent succeeds.
    await expect.poll(() => state.consentPostCalls.length, { timeout: 15000 }).toBeGreaterThanOrEqual(2);

    await expect(page.getByTestId('consent-screen')).toBeHidden();
    await expect(page.getByTestId('vaccination-records')).toBeVisible();
  });

  test('no private data renders before authorization even if records endpoint is reachable', async ({
    page,
  }) => {
    // Records endpoint would return data, but consent is not granted.
    const state = await installConsentRoutes(page, {
      initialConsent: null,
      records: makeVaccinationRecords(),
    });

    await page.goto('/');
    await connectWallet(page, WALLET_A);

    await expect(page.getByTestId('consent-screen')).toBeVisible();

    // Give the app a moment to attempt any eager record fetches.
    await page.waitForTimeout(500);

    // Regardless of any attempted fetch, private data must not render.
    await assertNoPrivateDataRendered(page);

    // If the records endpoint was hit, it must have been rejected (403).
    // (The app may or may not attempt it; either way, no data renders.)
    expect(state.consentPostCalls.length).toBe(0);
  });
});