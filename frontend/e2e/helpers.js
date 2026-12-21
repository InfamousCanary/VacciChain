// frontend/e2e/helpers.js
// Shared E2E helpers: deterministic fixtures, Freighter wallet stub,
// seeded auth, API route interception, visual-test stabilisation,
// and an axe exception registry loader.

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_PUBLIC_KEY =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

const DEFAULT_ROLE = 'patient';

// Fixed clock used for visual tests so timestamps never drift.
const FIXED_CLOCK_ISO = '2024-01-15T12:00:00.000Z';

// ---------------------------------------------------------------------------
// Freighter wallet stub
// ---------------------------------------------------------------------------

/**
 * Build a deterministic Freighter wallet stub.
 *
 * @param {object} [options]
 * @param {string} [options.publicKey] Stellar public key exposed by the stub.
 * @param {string} [options.role] Role associated with the wallet (patient, issuer, admin).
 * @param {boolean} [options.connected] Whether the wallet starts connected.
 * @param {boolean} [options.reject] When true, every wallet call rejects (simulates denial).
 * @param {string} [options.rejectMessage] Error message used when rejecting.
 * @returns {object} Stub object suitable for `page.addInitScript`.
 */
function createFreighterStub(options = {}) {
  const {
    publicKey = DEFAULT_PUBLIC_KEY,
    role = DEFAULT_ROLE,
    connected = true,
    reject = false,
    rejectMessage = 'User declined access',
  } = options;

  return {
    publicKey,
    role,
    connected,
    reject,
    rejectMessage,
  };
}

/**
 * Install the Freighter stub into the page before any application script runs.
 *
 * @param {import('@playwright/test').Page} page
 * @param {object} [options] See {@link createFreighterStub}.
 */
async function installFreighterStub(page, options = {}) {
  const stub = createFreighterStub(options);

  await page.addInitScript((config) => {
    const state = {
      connected: config.connected,
      publicKey: config.publicKey,
      role: config.role,
      reject: config.reject,
      rejectMessage: config.rejectMessage,
    };

    const maybeReject = () => {
      if (state.reject) {
        return Promise.reject(new Error(state.rejectMessage));
      }
      return null;
    };

    const freighterApi = {
      isConnected: async () => {
        const rejection = maybeReject();
        if (rejection) return rejection;
        return { isConnected: state.connected };
      },
      getPublicKey: async () => {
        const rejection = maybeReject();
        if (rejection) return rejection;
        if (!state.connected) {
          throw new Error('Freighter is not connected');
        }
        return state.publicKey;
      },
      getNetwork: async () => {
        const rejection = maybeReject();
        if (rejection) return rejection;
        return { network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015' };
      },
      signTransaction: async (xdr) => {
        const rejection = maybeReject();
        if (rejection) return rejection;
        return { signedTxXdr: xdr, signerAddress: state.publicKey };
      },
      getAddress: async () => {
        const rejection = maybeReject();
        if (rejection) return rejection;
        return { address: state.publicKey };
      },
    };

    // Expose both the modern namespaced API and the legacy window.freighterApi.
    window.freighterApi = freighterApi;
    window.freighter = freighterApi;

    // Allow tests to mutate the stub at runtime.
    window.__freighterStub = {
      setConnected(value) {
        state.connected = Boolean(value);
      },
      setPublicKey(value) {
        state.publicKey = value;
      },
      setRole(value) {
        state.role = value;
      },
      setReject(value, message) {
        state.reject = Boolean(value);
        if (message) state.rejectMessage = message;
      },
      getState() {
        return { ...state };
      },
    };
  }, stub);

  return stub;
}

// ---------------------------------------------------------------------------
// Seeded localStorage auth helper
// ---------------------------------------------------------------------------

/**
 * Build a deterministic auth payload for seeding localStorage.
 *
 * @param {object} [options]
 * @param {string} [options.publicKey]
 * @param {string} [options.role]
 * @param {string} [options.token] Placeholder token; never a real credential.
 * @param {number} [options.expiresInSeconds]
 * @returns {object}
 */
function createAuthSeed(options = {}) {
  const {
    publicKey = DEFAULT_PUBLIC_KEY,
    role = DEFAULT_ROLE,
    token = 'e2e-test-session-token',
    expiresInSeconds = 3600,
  } = options;

  const issuedAt = new Date(FIXED_CLOCK_ISO);
  const expiresAt = new Date(issuedAt.getTime() + expiresInSeconds * 1000);

  return {
    publicKey,
    role,
    token,
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * Seed localStorage with an authenticated session before the app boots.
 *
 * @param {import('@playwright/test').Page} page
 * @param {object} [options] See {@link createAuthSeed}.
 */
async function seedAuth(page, options = {}) {
  const seed = createAuthSeed(options);

  await page.addInitScript((auth) => {
    try {
      window.localStorage.setItem('auth', JSON.stringify(auth));
      window.localStorage.setItem('authToken', auth.token);
      window.localStorage.setItem('walletPublicKey', auth.publicKey);
      window.localStorage.setItem('userRole', auth.role);
    } catch (err) {
      // localStorage may be unavailable on some origins; ignore.
    }
  }, seed);

  return seed;
}

/**
 * Clear any seeded auth state.
 *
 * @param {import('playwright/test').Page} page
 */
async function clearAuth(page) {
  await page.addInitScript(() => {
    try {
      window.localStorage.removeItem('auth');
      window.localStorage.removeItem('authToken');
      window.localStorage.removeItem('walletPublicKey');
      window.localStorage.removeItem('userRole');
    } catch (err) {
      // ignore
    }
  });
}

// ---------------------------------------------------------------------------
// Route interception helpers
// ---------------------------------------------------------------------------

/**
 * Build a JSON response descriptor.
 *
 * @param {number} status
 * @param {any} body
 * @param {object} [headers]
 */
function jsonResponse(status, body, headers = {}) {
  return {
    status,
    contentType: 'application/json',
    headers,
    body: JSON.stringify(body),
  };
}

/**
 * Intercept consent API endpoints with deterministic responses.
 *
 * @param {import('playwright/test').Page} page
 * @param {object} [options]
 * @param {object} [options.get] Response for GET consent status.
 * @param {object} [options.post] Response for POST consent grant/update.
 * @param {object} [options.revoke] Response for POST/DELETE consent revocation.
 * @param {object} [options.failure] When set, all consent calls return this failure.
 * @param {number} [options.delayMs] Artificial latency to simulate slow services.
 * @returns {Promise<{calls: Array<object>}>}
 */
async function mockConsentApi(page, options = {}) {
  const {
    get = jsonResponse(200, { consent: null, status: 'none' }),
    post = jsonResponse(200, { consent: { status: 'granted' } }),
    revoke = jsonResponse(200, { consent: { status: 'revoked' } }),
    failure = null,
    delayMs = 0,
  } = options;

  const calls = [];

  const handler = async (route) => {
    const request = route.request();
    const method = request.method();
    const url = request.url();

    calls.push({
      method,
      url,
      postData: request.postData(),
    });

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    if (failure) {
      await route.fulfill(failure);
      return;
    }

    if (method === 'GET') {
      await route.fulfill(get);
      return;
    }

    if (method === 'DELETE' || /revoke/i.test(url)) {
      await route.fulfill(revoke);
      return;
    }

    await route.fulfill(post);
  };

  await page.route('**/api/consent**', handler);
  await page.route('**/api/consents**', handler);

  return { calls };
}

/**
 * Intercept public verification API endpoints.
 *
 * @param {import('playwright/test').Page} page
 * @param {object} [options]
 * @param {object} [options.valid] Response for a valid record.
 * @param {object} [options.notFound] Response for a missing record.
 * @param {object} [options.revoked] Response for a revoked record.
 * @param {object} [options.failure] When set, all verify calls return this failure.
 * @param {number} [options.delayMs]
 * @returns {Promise<{calls: Array<object>}>}
 */
async function mockVerifyApi(page, options = {}) {
  const {
    valid = jsonResponse(200, {
      status: 'valid',
      record: {
        id: 'rec-valid-001',
        status: 'valid',
        issuedAt: FIXED_CLOCK_ISO,
      },
    }),
    notFound = jsonResponse(404, { status: 'not_found', error: 'Record not found' }),
    revoked = jsonResponse(200, {
      status: 'revoked',
      record: {
        id: 'rec-revoked-001',
        status: 'revoked',
        revokedAt: FIXED_CLOCK_ISO,
      },
    }),
    failure = null,
    delayMs = 0,
  } = options;

  const calls = [];

  const handler = async (route) => {
    const request = route.request();
    const url = request.url();

    calls.push({ method: request.method(), url });

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    if (failure) {
      await route.fulfill(failure);
      return;
    }

    if (/revoked/i.test(url)) {
      await route.fulfill(revoked);
      return;
    }

    if (/missing|not-found|unknown/i.test(url)) {
      await route.fulfill(notFound);
      return;
    }

    await route.fulfill(valid);
  };

  await page.route('**/api/verify**', handler);
  await page.route('**/api/verification**', handler);

  return { calls };
}

// ---------------------------------------------------------------------------
// Visual-test stabilisation
// ---------------------------------------------------------------------------

/**
 * Freeze time and disable animations for deterministic screenshots.
 *
 * @param {import('playwright/test').Page} page
 * @param {object} [options]
 * @param {string} [options.clockIso]
 */
async function stabilizeForVisual(page, options = {}) {
  const { clockIso = FIXED_CLOCK_ISO } = options;
  const fixedTime = new Date(clockIso).getTime();

  await page.addInitScript((now) => {
    // Freeze Date
    const RealDate = Date;
    class FixedDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) {
          super(now);
        } else {
          super(...args);
        }
      }
      static now() {
        return now;
      }
    }
    // eslint-disable-next-line no-global-assign
    window.Date = FixedDate;

    // Freeze performance.now for animation libraries
    if (window.performance && typeof window.performance.now === 'function') {
      window.performance.now = () => 0;
    }
  }, fixedTime);

  // Disable CSS animations/transitions and hide carets.
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        animation-duration: 0s !important;
        animation-delay: 0s !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
        caret-color: transparent !important;
      }
      html { scroll-behavior: auto !important; }
    `,
  });
}

// ---------------------------------------------------------------------------
// Axe exception registry
// ---------------------------------------------------------------------------

const DEFAULT_REGISTRY_PATH = path.join(__dirname, 'axe-exceptions.json');

/**
 * Load the axe exception registry.
 *
 * @param {string} [registryPath]
 * @returns {Array<{rule: string, selector?: string, owner: string, expires: string, reason?: string}>}
 */
function loadAxeExceptions(registryPath = DEFAULT_REGISTRY_PATH) {
  if (!fs.existsSync(registryPath)) {
    return [];
  }
  const raw = fs.readFileSync(registryPath, 'utf8');
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : parsed.exceptions || [];

  return list.map((entry) => {
    if (!entry.rule) {
      throw new Error('Axe exception entry is missing a "rule" field');
    }
    if (!entry.owner) {
      throw new Error(`Axe exception for rule "${entry.rule}" is missing an "owner"`);
    }
    if (!entry.expires) {
      throw new Error(`Axe exception for rule "${entry.rule}" is missing an "expires" date`);
    }
    return entry;
  });
}

/**
 * Validate that no axe exception has expired.
 *
 * @param {Array<object>} exceptions
 * @param {Date} [now]
 */
function assertNoExpiredAxeExceptions(exceptions, now = new Date()) {
  const expired = exceptions.filter((entry) => {
    const expiry = new Date(entry.expires);
    if (Number.isNaN(expiry.getTime())) {
      throw new Error(
        `Axe exception for rule "${entry.rule}" has an invalid expires date: ${entry.expires}`
      );
    }
    return expiry.getTime() < now.getTime();
  });

  if (expired.length > 0) {
    const details = expired
      .map((e) => `- ${e.rule} (owner: ${e.owner}, expired: ${e.expires})`)
      .join('\n');
    throw new Error(`Expired axe exceptions must be removed or renewed:\n${details}`);
  }
}

/**
 * Filter axe violations, removing only those explicitly listed in the registry.
 * Throws if the registry contains expired exceptions.
 *
 * @param {Array<object>} violations Axe violations array.
 * @param {object} [options]
 * @param {string} [options.registryPath]
 * @param {Date} [options.now]
 * @returns {Array<object>} Remaining (unexcepted) violations.
 */
function filterAxeViolations(violations, options = {}) {
  const { registryPath = DEFAULT_REGISTRY_PATH, now = new Date() } = options;
  const exceptions = loadAxeExceptions(registryPath);
  assertNoExpiredAxeExceptions(exceptions, now);

  const matches = (violation, exception) => {
    if (violation.id !== exception.rule) return false;
    if (!exception.selector) return true;
    return (violation.nodes || []).some((node) => {
      const target = Array.isArray(node.target) ? node.target.join(' ') : String(node.target || '');
      return target.includes(exception.selector);
    });
  };

  return violations.filter(
    (violation) => !exceptions.some((exception) => matches(violation, exception))
  );
}

// ---------------------------------------------------------------------------
// Misc utilities
// ---------------------------------------------------------------------------

/**
 * Assert that no private data is rendered on the page before authorization.
 *
 * @param {import('playwright/test').Page} page
 * @param {string[]} [sensitiveStrings]
 */
async function assertNoPrivateDataRendered(page, sensitiveStrings = []) {
  const bodyText = await page.locator('body').innerText();
  for (const value of sensitiveStrings) {
    if (value && bodyText.includes(value)) {
      throw new Error(`Private data rendered before authorization: "${value}"`);
    }
  }
}

module.exports = {
  DEFAULT_PUBLIC_KEY,
  DEFAULT_ROLE,
  FIXED_CLOCK_ISO,
  createFreighterStub,
  installFreighterStub,
  createAuthSeed,
  seedAuth,
  clearAuth,
  jsonResponse,
  mockConsentApi,
  mockVerifyApi,
  stabilizeForVisual,
  loadAxeExceptions,
  assertNoExpiredAxeExceptions,
  filterAxeViolations,
  assertNoPrivateDataRendered,
};