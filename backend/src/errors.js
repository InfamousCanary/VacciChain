/**
 * Standard API error shape (#42) — see docs/api-errors.md.
 *
 *   { "error": "<safe message>", "code": "<STABLE_CODE>", "requestId": "<id>" }
 *
 * `error` stays a string so existing clients keep working; `code` is the
 * stable value clients should branch on. 5xx responses never carry internal
 * details (stack traces, RPC payloads, secrets) — only a generic message.
 */

const ERROR_CODES = Object.freeze({
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  TOKEN_INVALID: 'TOKEN_INVALID',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  RPC_ERROR: 'RPC_ERROR',
  RPC_DEGRADED: 'RPC_DEGRADED',
  TX_UNCONFIRMED: 'TX_UNCONFIRMED',
  DATA_STALE: 'DATA_STALE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

const DEFAULT_CODE_BY_STATUS = {
  400: ERROR_CODES.VALIDATION_FAILED,
  401: ERROR_CODES.UNAUTHENTICATED,
  403: ERROR_CODES.FORBIDDEN,
  404: ERROR_CODES.NOT_FOUND,
  429: ERROR_CODES.RATE_LIMITED,
  502: ERROR_CODES.RPC_ERROR,
  503: ERROR_CODES.RPC_DEGRADED,
};

const GENERIC_5XX_MESSAGE = 'Internal Server Error';

/**
 * Safe, user-facing messages for degraded-mode codes (#246). 5xx bodies never
 * echo upstream RPC/Horizon payloads, so these fixed strings are used instead.
 */
const DEGRADED_MESSAGES = Object.freeze({
  [ERROR_CODES.RPC_DEGRADED]:
    'Blockchain services are temporarily unavailable. Read-only cached data may be shown; writes cannot be submitted right now.',
  [ERROR_CODES.TX_UNCONFIRMED]:
    'Transaction submitted but not yet confirmed. Do not treat it as final until status is verified.',
  [ERROR_CODES.DATA_STALE]:
    'Showing cached data that may be out of date. Live verification is currently unavailable.',
});

/** Freshness values a client can branch on to distinguish data provenance. */
const DATA_FRESHNESS = Object.freeze({
  LIVE: 'live',
  CACHED: 'cached',
  STALE: 'stale',
});

/** Codes that describe a degraded blockchain dependency rather than a generic failure. */
const DEGRADED_CODES = Object.freeze([
  ERROR_CODES.RPC_DEGRADED,
  ERROR_CODES.TX_UNCONFIRMED,
  ERROR_CODES.DATA_STALE,
]);

/** Error carrying an HTTP status and stable code; its message is safe to return for 4xx. */
class ApiError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function codeForStatus(status) {
  return DEFAULT_CODE_BY_STATUS[status] || (status >= 500 ? ERROR_CODES.INTERNAL_ERROR : ERROR_CODES.VALIDATION_FAILED);
}

/**
 * Build the standard body. For 5xx the message is always replaced with a
 * generic one (or the fixed degraded-mode message for known degraded codes),
 * and `details` is dropped so internal RPC payloads never leak.
 *
 * `meta` may carry machine-readable hints such as `{ degraded: true }` or
 * `{ freshness: 'cached' | 'stale' | 'live' }`; only whitelisted, safe keys
 * are copied onto the body.
 */
function errorBody(req, status, code, message, details, meta) {
  const resolvedCode = code || codeForStatus(status);
  const isDegraded = DEGRADED_CODES.includes(resolvedCode);
  let safeMessage = message;
  if (status >= 500) {
    safeMessage = DEGRADED_MESSAGES[resolvedCode] || GENERIC_5XX_MESSAGE;
  }
  const body = {
    error: safeMessage,
    code: resolvedCode,
    requestId: req?.requestId,
  };
  if (details !== undefined && status < 500) body.details = details;
  if (isDegraded) body.degraded = true;
  if (meta && typeof meta === 'object') {
    if (typeof meta.degraded === 'boolean') body.degraded = meta.degraded;
    if (Object.values(DATA_FRESHNESS).includes(meta.freshness)) body.freshness = meta.freshness;
  }
  return body;
}

function sendError(req, res, status, code, message, details, meta) {
  return res.status(status).json(errorBody(req, status, code, message, details, meta));
}

module.exports = {
  ERROR_CODES,
  ApiError,
  GENERIC_5XX_MESSAGE,
  DEGRADED_MESSAGES,
  DATA_FRESHNESS,
  DEGRADED_CODES,
  codeForStatus,
  errorBody,
  sendError,
};
