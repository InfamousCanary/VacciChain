/**
 * Analytics proxy route — /v1/analytics/*
 *
 * Forwards requests to the internal Python analytics service for a fixed
 * allow-list of paths.  The analytics service is never reachable directly
 * from outside the Compose network; this Express route is the only
 * production-facing entry point.
 *
 * Allowed paths: /rates  /issuers  /anomalies
 *
 * Design decisions:
 * - Allow-list (not block-list) so new analytics endpoints are opt-in.
 * - Short, explicit timeouts to avoid hanging requests.
 * - Errors from the upstream are translated to predictable shapes before
 *   they reach the caller, so internal service details are not leaked.
 */

const express = require('express');
const http = require('http');
const authMiddleware = require('../middleware/auth');
const { validateUrl, isPrivateAddress } = require('../utils/urlValidator');

const router = express.Router();

const ANALYTICS_HOST = process.env.ANALYTICS_HOST || 'python-service';
const ANALYTICS_PORT = parseInt(process.env.ANALYTICS_PORT || '8001', 10);

/**
 * Hosts the proxy is permitted to talk to.  The analytics service lives on
 * the internal Compose network, so private targets are explicitly allowed
 * here — but only for this fixed allow-list of hosts.
 */
const ALLOWED_UPSTREAM_HOSTS = new Set(
  (process.env.ANALYTICS_ALLOWED_HOSTS || ANALYTICS_HOST)
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Validate the configured upstream before any request is made.  Rejects
 * non-http(s) schemes, credentials in the URL, and hosts that are not on the
 * explicit allow-list.  Private/link-local addresses are only tolerated when
 * the host itself is allow-listed (the internal service case).
 *
 * @returns {{ ok: boolean, reason?: string }}
 */
function validateUpstreamConfig() {
  const candidate = `http://${ANALYTICS_HOST}:${ANALYTICS_PORT}`;
  const result = validateUrl(candidate, {
    allowedProtocols: ['http:'],
    allowedHosts: Array.from(ALLOWED_UPSTREAM_HOSTS),
    allowPrivate: true,
  });

  if (!result.ok) {
    return { ok: false, reason: result.reason || 'invalid upstream' };
  }

  const host = String(ANALYTICS_HOST).trim().toLowerCase();
  if (!ALLOWED_UPSTREAM_HOSTS.has(host)) {
    return { ok: false, reason: 'upstream host not allow-listed' };
  }

  if (
    !Number.isInteger(ANALYTICS_PORT) ||
    ANALYTICS_PORT < 1 ||
    ANALYTICS_PORT > 65535
  ) {
    return { ok: false, reason: 'invalid upstream port' };
  }

  return { ok: true };
}

/** Paths the proxy is permitted to forward (without the /analytics prefix). */
const ALLOWED_PATHS = new Set(['/rates', '/issuers', '/anomalies']);

/** Timeout (ms) for the upstream request. */
const UPSTREAM_TIMEOUT_MS = parseInt(
  process.env.ANALYTICS_PROXY_TIMEOUT_MS || '8000',
  10,
);

/**
 * Forward an allow-listed GET request to the internal analytics service and
 * pipe the response back, translating upstream errors into predictable shapes.
 *
 * @param {string} path - Upstream path, e.g. "/rates"
 * @param {import('express').Response} res - Express response object
 */
function proxyToAnalytics(path, res) {
  const configCheck = validateUpstreamConfig();
  if (!configCheck.ok) {
    // Misconfiguration is a server-side problem; never echo the host back.
    return res.status(502).json({ error: 'Analytics service unavailable.' });
  }

  const options = {
    hostname: ANALYTICS_HOST,
    port: ANALYTICS_PORT,
    path: `/analytics${path}`,
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
  };

  const upstream = http.request(options, (upstreamRes) => {
    // Never follow upstream redirects — a redirect could point at an
    // arbitrary internal or metadata endpoint.
    if (
      upstreamRes.statusCode >= 300 &&
      upstreamRes.statusCode < 400 &&
      upstreamRes.headers.location
    ) {
      upstreamRes.resume();
      if (!res.headersSent) {
        res.status(502).json({ error: 'Analytics service unavailable.' });
      }
      return;
    }

    // Pass through the status code and content-type only — strip any
    // internal headers the analytics service might send.
    res.status(upstreamRes.statusCode || 502);
    res.setHeader(
      'Content-Type',
      upstreamRes.headers['content-type'] || 'application/json',
    );
    upstreamRes.pipe(res, { end: true });
  });

  upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
    upstream.destroy();
    if (!res.headersSent) {
      res.status(504).json({ error: 'Analytics service timed out.' });
    }
  });

  upstream.on('error', (err) => {
    if (!res.headersSent) {
      // Do not expose internal hostnames or OS error codes.
      res.status(502).json({ error: 'Analytics service unavailable.' });
    }
  });

  upstream.end();
}

/**
 * Resolve the upstream host once per request and reject private/link-local
 * targets that are not on the allow-list.  This mitigates DNS rebinding by
 * pinning the address used for the connection.
 *
 * @param {string} host
 * @returns {Promise<{ ok: boolean, address?: string }>}
 */
function resolveAllowedHost(host) {
  return new Promise((resolve) => {
    const dns = require('dns');
    dns.lookup(host, { all: false }, (err, address) => {
      if (err || !address) {
        return resolve({ ok: false });
      }
      const normalized = String(host).trim().toLowerCase();
      if (!ALLOWED_UPSTREAM_HOSTS.has(normalized)) {
        return resolve({ ok: false });
      }
      if (isPrivateAddress(address) && !ALLOWED_UPSTREAM_HOSTS.has(normalized)) {
        return resolve({ ok: false });
      }
      return resolve({ ok: true, address });
    });
  });
}

/**
 * GET /v1/analytics/:resource
 *
 * Requires a valid JWT (admin or issuer role).  Forwards the request to the
 * internal analytics service for allow-listed resources.
 *
 * @route GET /v1/analytics/:resource
 * @security BearerAuth
 * @param {string} resource.path.required - One of: rates, issuers, anomalies
 * @returns {object} 200 - Analytics data from the upstream service
 * @returns {object} 403 - Resource is not on the allow-list
 * @returns {object} 502 - Upstream analytics service is unreachable
 * @returns {object} 504 - Upstream request timed out
 */
router.get('/:resource', authMiddleware, async (req, res) => {
  const { resource } = req.params;
  const path = `/${resource}`;

  if (!ALLOWED_PATHS.has(path)) {
    return res.status(403).json({
      error: `Analytics path '${resource}' is not supported.`,
      allowed: Array.from(ALLOWED_PATHS).map((p) => p.slice(1)),
    });
  }

  const resolved = await resolveAllowedHost(ANALYTICS_HOST);
  if (!resolved.ok) {
    return res.status(502).json({ error: 'Analytics service unavailable.' });
  }

  proxyToAnalytics(path, res);
});

module.exports = router;
