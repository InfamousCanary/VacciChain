const issuerCache = require('../stellar/issuerCache');
const logger = require('../logger');

const { isAuthorizedIssuer } = issuerCache;
// The cache module may expose the richer state lookup under either name.
const getIssuerState =
  typeof issuerCache.getCachedIssuerState === 'function'
    ? issuerCache.getCachedIssuerState
    : typeof issuerCache.getIssuerState === 'function'
      ? issuerCache.getIssuerState
      : null;

/**
 * Issuer lifecycle states.
 *
 * - ACTIVE: issuer is authorized on-chain and may issue credentials.
 * - REVOKED: issuer was authorized but has since been revoked on-chain.
 * - PENDING_READD: issuer was revoked and a re-add is in flight; not yet usable.
 * - UNKNOWN: no record of the issuer on-chain.
 */
const ISSUER_STATE = Object.freeze({
  ACTIVE: 'active',
  REVOKED: 'revoked',
  PENDING_READD: 'pending_re_add',
  UNKNOWN: 'unknown',
});

/**
 * Resolve the lifecycle state for a wallet.
 *
 * Prefers the richer `getIssuerState` lookup when available (it exposes the
 * revoked / pending re-add distinction) and falls back to the boolean
 * `isAuthorizedIssuer` check for backwards compatibility.
 *
 * @param {string} wallet - Stellar public key of the issuer
 * @returns {Promise<string>} One of ISSUER_STATE values
 */
async function resolveIssuerState(wallet) {
  if (typeof getIssuerState === 'function') {
    try {
      const state = await getIssuerState(wallet);
      if (state && Object.values(ISSUER_STATE).includes(state)) {
        return state;
      }
    } catch (error) {
      logger.warn('Failed to resolve issuer state from cache', {
        wallet,
        error: error.message,
      });
    }
  }

  if (typeof isAuthorizedIssuer !== 'function') {
    return ISSUER_STATE.UNKNOWN;
  }

  try {
    const isAuthorized = await isAuthorizedIssuer(wallet);
    return isAuthorized === true ? ISSUER_STATE.ACTIVE : ISSUER_STATE.UNKNOWN;
  } catch (error) {
    logger.warn('Failed to resolve issuer authorization', {
      wallet,
      error: error.message,
    });
    return ISSUER_STATE.UNKNOWN;
  }
}

/**
 * Require the authenticated user to have the 'issuer' role AND 
 * verify their wallet is currently authorized on-chain.
 * Must be used after authMiddleware.
 * Issuer role authorization middleware.
 *
 * Verifies that the authenticated user has the 'issuer' role.
 * Must be used after authMiddleware to ensure req.user is populated.
 *
 * @param {Object} req - Express request object
 * @param {Object} req.user - Decoded JWT payload (set by authMiddleware)
 * @param {string} req.user.role - User role ('patient' or 'issuer')
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 *
 * @returns {void} Calls next() if user has 'issuer' role, sends 403 response otherwise
 *
 * @throws {Error} 403 - User does not have 'issuer' role
 *
 * @side-effects None
 */
async function issuerMiddleware(req, res, next) {
  if (req.user?.role !== 'issuer') {
    return res.status(403).json({
      error: 'Issuer role required',
      code: 'ISSUER_ROLE_REQUIRED',
    });
  }

  const wallet = req.user.wallet || req.user.publicKey;
  if (!wallet) {
    return res.status(401).json({
      error: 'Wallet address missing in token',
      code: 'ISSUER_WALLET_MISSING',
    });
  }

  if (typeof isAuthorizedIssuer !== 'function') {
    logger.error('Issuer authorization check unavailable', { wallet });
    return res.status(503).json({
      error: 'Failed to verify issuer authorization',
      code: 'ISSUER_AUTHORIZATION_CHECK_FAILED',
    });
  }

  try {
    const isAuthorized = await isAuthorizedIssuer(wallet);
    if (isAuthorized !== true) {
      logger.warn('Unauthorized issuer attempt', { wallet });
      return res.status(403).json({
        error: 'Issuer authorization revoked or not found on-chain',
        code: 'ISSUER_NOT_AUTHORIZED',
      });
    }
  } catch (error) {
    // Fail closed: any RPC/storage error denies access and never calls next().
    logger.error('Error verifying issuer allowlist', { wallet, error: error.message });
    return res.status(503).json({
      error: 'Failed to verify issuer authorization',
      code: 'ISSUER_AUTHORIZATION_CHECK_FAILED',
    });
  }

  return next();
}

module.exports = issuerMiddleware;
module.exports.ISSUER_STATE = ISSUER_STATE;
module.exports.resolveIssuerState = resolveIssuerState;
