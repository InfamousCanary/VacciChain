'use strict';

/**
 * Input validation middleware.
 *
 * Applied at the API boundary (before route handlers) to all string fields
 * in req.body, req.query, and req.params.
 *
 * Rules:
 *  1. Reject null bytes and disallowed ASCII control characters
 *  2. Preserve legitimate Unicode, names, and markup characters verbatim
 *
 * This layer VALIDATES only — it never mutates valid data. Output encoding
 * (HTML escaping, etc.) is the responsibility of the rendering boundary,
 * not of storage or API input handling.
 *
 * This runs AFTER Zod schema validation so the shape is already known.
 * It is a defence-in-depth layer — the contract also enforces length limits.
 */

// Matches null bytes and ASCII control characters (0x00–0x1F) except
// tab (0x09), newline (0x0A), and carriage return (0x0D) which are
// legitimate in some text fields.
const CONTROL_CHAR_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

// Wallet addresses / identifiers: ASCII alphanumerics plus common separators.
const WALLET_RE = /^[A-Za-z0-9:_-]+$/;

// Audit identifiers: ASCII alphanumerics plus common separators.
const AUDIT_ID_RE = /^[A-Za-z0-9:._-]+$/;

/**
 * Validate a single string value without mutating it.
 * Returns the original string unchanged, or throws if the value contains
 * null bytes or disallowed control characters.
 *
 * @param {string} value
 * @returns {string}
 */
function sanitizeString(value) {
  if (typeof value !== 'string') return value;

  // Reject null bytes — these are never legitimate in API inputs
  if (value.includes('\x00')) {
    throw new SanitizationError('Input contains null bytes');
  }

  // Reject disallowed control characters
  if (CONTROL_CHAR_RE.test(value)) {
    throw new SanitizationError('Input contains disallowed control characters');
  }

  return value;
}

/**
 * Validate a free-text value (names, notes, vaccination records, etc.).
 * Preserves Unicode, whitespace, and markup characters verbatim.
 *
 * @param {string} value
 * @returns {string}
 */
function validateText(value) {
  return sanitizeString(value);
}

/**
 * Validate a wallet address / identifier.
 * Rejects values containing characters outside the allowed set.
 *
 * @param {string} value
 * @returns {string}
 */
function validateWallet(value) {
  const checked = sanitizeString(value);
  if (typeof checked !== 'string') return checked;
  if (!WALLET_RE.test(checked)) {
    throw new SanitizationError('Invalid wallet identifier');
  }
  return checked;
}

/**
 * Validate an audit identifier / field value.
 * Rejects values containing characters outside the allowed set.
 *
 * @param {string} value
 * @returns {string}
 */
function validateAudit(value) {
  const checked = sanitizeString(value);
  if (typeof checked !== 'string') return checked;
  if (!AUDIT_ID_RE.test(checked)) {
    throw new SanitizationError('Invalid audit identifier');
  }
  return checked;
}

/**
 * Recursively validate all string values in an object or array.
 * Returns a new structure with the same values (no mutation of valid data).
 *
 * @param {unknown} input
 * @returns {unknown}
 */
function sanitizeDeep(input) {
  if (typeof input === 'string') return sanitizeString(input);
  if (Array.isArray(input)) return input.map(sanitizeDeep);
  if (input !== null && typeof input === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(input)) {
      out[key] = sanitizeDeep(val);
    }
    return out;
  }
  return input;
}

class SanitizationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SanitizationError';
  }
}

/**
 * Express middleware that sanitizes req.body, req.query, and req.params.
 * Returns 400 if any value contains a null byte.
 */
function sanitizeInputs(req, res, next) {
  try {
    if (req.body && typeof req.body === 'object') {
      req.body = sanitizeDeep(req.body);
    }
    if (req.query && typeof req.query === 'object') {
      req.query = sanitizeDeep(req.query);
    }
    if (req.params && typeof req.params === 'object') {
      req.params = sanitizeDeep(req.params);
    }
    next();
  } catch (err) {
    if (err instanceof SanitizationError) {
      return res.status(400).json({ error: err.message });
    }
    next(err);
  }
}

module.exports = {
  sanitizeInputs,
  sanitizeString,
  sanitizeDeep,
  validateText,
  validateWallet,
  validateAudit,
  SanitizationError,
};
