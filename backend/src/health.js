const config = require('./config');
const { getRpcServer } = require('./stellar/soroban');
const logger = require('./logger');
const { getDatabaseIntegrityStatus } = require('./db/integrity');

let sorobanHealthy = true;
let databaseHealthy = true;
let lastProbeAt = null;
let lastProbeDurationMs = null;
let lastProbeError = null;
let probeSuccessCount = 0;
let probeFailureCount = 0;
let dbInitialized = false;
let lastSuccessfulRpcAt = null;

/**
 * Lazily resolve the soroban connectivity layer. The module may not exist in
 * every deployment (or during early boot), so failures are tolerated and
 * treated as "no connectivity information available".
 */
function getConnectivitySnapshot() {
  try {
    // eslint-disable-next-line global-require
    const connectivity = require('./stellar/connectivity');
    if (connectivity && typeof connectivity.getConnectivityStatus === 'function') {
      return connectivity.getConnectivityStatus() || null;
    }
  } catch (error) {
    // Connectivity layer unavailable; fall back to probe-derived state.
  }
  return null;
}

/**
 * Summarize the data source / freshness for the current process so that UI
 * and API consumers can distinguish cached, stale, and live-verified data.
 */
function getDataSourceSummary(connectivity) {
  const rpcReachable = connectivity && typeof connectivity.rpcReachable === 'boolean'
    ? connectivity.rpcReachable
    : sorobanHealthy;
  const horizonReachable = connectivity && typeof connectivity.horizonReachable === 'boolean'
    ? connectivity.horizonReachable
    : sorobanHealthy;
  const degraded = !rpcReachable || !horizonReachable;

  let dataSource;
  if (!degraded) {
    dataSource = 'live';
  } else if (connectivity && connectivity.dataSource) {
    dataSource = connectivity.dataSource;
  } else {
    dataSource = 'cached';
  }

  const freshness = degraded ? 'stale' : 'fresh';

  return {
    degraded,
    dataSource,
    freshness,
    rpcReachable,
    horizonReachable,
    lastSuccessfulRpcAt: lastSuccessfulRpcAt ? lastSuccessfulRpcAt.toISOString() : null,
    lastSuccessfulRpcTimestamp: lastSuccessfulRpcAt ? lastSuccessfulRpcAt.getTime() : null,
  };
}

function getHealthStatus() {
  const dbIntegrity = getDatabaseIntegrityStatus();
  const connectivity = getConnectivitySnapshot();
  const summary = getDataSourceSummary(connectivity);
  return {
    status: summary.degraded ? 'degraded' : 'ok',
    degraded: summary.degraded,
    dataSource: summary.dataSource,
    freshness: summary.freshness,
    uptime: Number(process.uptime().toFixed(3)),
    database: dbIntegrity.status,
    soroban: {
      healthy: sorobanHealthy,
      rpcReachable: summary.rpcReachable,
      horizonReachable: summary.horizonReachable,
      lastProbeAt: lastProbeAt ? lastProbeAt.toISOString() : null,
      lastProbeTimestamp: lastProbeAt ? lastProbeAt.getTime() : null,
      lastSuccessfulRpcAt: summary.lastSuccessfulRpcAt,
      lastSuccessfulRpcTimestamp: summary.lastSuccessfulRpcTimestamp,
      lastProbeDurationMs,
      lastProbeError,
      probeSuccessCount,
      probeFailureCount,
    },
  };
}

function getHealthMetrics() {
  // Structured metrics suitable for scraping by a metrics collector.
  // Exposes gauges for probe success/failure and last probe timestamp,
  // plus counters that support latency and error-rate SLIs.
  const connectivity = getConnectivitySnapshot();
  const summary = getDataSourceSummary(connectivity);
  return {
    timestamp: new Date().toISOString(),
    gauges: {
      soroban_probe_healthy: sorobanHealthy ? 1 : 0,
      soroban_probe_last_timestamp_seconds: lastProbeAt
        ? Number((lastProbeAt.getTime() / 1000).toFixed(3))
        : 0,
      soroban_probe_last_duration_ms: lastProbeDurationMs === null ? 0 : lastProbeDurationMs,
      degraded_mode: summary.degraded ? 1 : 0,
      soroban_rpc_reachable: summary.rpcReachable ? 1 : 0,
      horizon_reachable: summary.horizonReachable ? 1 : 0,
      soroban_last_successful_rpc_timestamp_seconds: lastSuccessfulRpcAt
        ? Number((lastSuccessfulRpcAt.getTime() / 1000).toFixed(3))
        : 0,
    },
    counters: {
      soroban_probe_success_total: probeSuccessCount,
      soroban_probe_failure_total: probeFailureCount,
    },
  };
}

function redactProbeError(error) {
  // Only surface a coarse, non-sensitive classification of the failure.
  // Never log raw error messages, codes, or payloads that may contain secrets.
  if (!error) {
    return { reason: 'unknown' };
  }
  return { reason: 'probe_failed' };
}

function getReadinessStatus() {
  const connectivity = getConnectivitySnapshot();
  const summary = getDataSourceSummary(connectivity);
  const ready = databaseHealthy && sorobanHealthy && !summary.degraded;
  return {
    status: ready ? 'ok' : 'degraded',
    ready,
    degraded: summary.degraded,
    dataSource: summary.dataSource,
    freshness: summary.freshness,
    dependencies: {
      database: databaseHealthy,
      sorobanRpc: summary.rpcReachable,
      horizon: summary.horizonReachable,
    },
    checks: {
      db: dbInitialized ? 'ok' : 'unavailable',
      soroban: sorobanHealthy ? 'ok' : 'unavailable',
      horizon: summary.horizonReachable ? 'ok' : 'unavailable',
    },
    uptime: Number(process.uptime().toFixed(3)),
    lastProbeAt: lastProbeAt ? lastProbeAt.toISOString() : null,
    lastSuccessfulRpcAt: summary.lastSuccessfulRpcAt,
  };
}

/**
 * Backwards-compatible aggregate health status. Reports 'ok' only when all
 * required dependencies are healthy.
 */
function getHealthStatus() {
  return getReadinessStatus();
}

async function probeSorobanHealth() {
  const startedAt = Date.now();
  try {
    await getRpcServer().getHealth();
    sorobanHealthy = true;
    lastProbeError = null;
    lastSuccessfulRpcAt = new Date();
    probeSuccessCount += 1;
  } catch (error) {
    sorobanHealthy = false;
    lastProbeError = error.message || String(error);
    probeFailureCount += 1;
    logger.warn('Soroban health probe failed', redactProbeError(error));
  } finally {
    lastProbeDurationMs = Date.now() - startedAt;
    lastProbeAt = new Date();
  }
}

async function probeDatabaseHealth() {
  try {
    // Lazy-require to avoid a hard dependency at module load time and to keep
    // the probe resilient if the DB module is unavailable.
    const db = require('./db');
    if (db && typeof db.healthCheck === 'function') {
      await db.healthCheck();
    } else if (db && typeof db.query === 'function') {
      await db.query('SELECT 1');
    }
    databaseHealthy = true;
  } catch (error) {
    databaseHealthy = false;
    logger.warn('Database health probe failed', {
      message: error.message,
      code: error.code,
    });
  } finally {
    lastProbeAt = new Date();
  }
}

async function probeDependencies() {
  await Promise.all([
    probeSorobanHealth(),
    probeDatabaseHealth(),
  ]);
}

function startHealthProbe() {
  // Run an initial probe immediately, then refresh at the configured interval.
  probeSorobanHealth().catch((error) => {
    logger.error('Initial Soroban health probe failed', redactProbeError(error));
  });

  const interval = setInterval(() => {
    probeSorobanHealth().catch((error) => {
      logger.error('Soroban health probe failed', redactProbeError(error));
    });
  }, config.HEALTH_POLL_INTERVAL_MS);

  return () => clearInterval(interval);
}

function setSorobanHealthy(value) {
  sorobanHealthy = value;
  lastProbeAt = new Date();
  if (value) {
    lastSuccessfulRpcAt = lastProbeAt;
  }
}

function setDatabaseHealthy(value) {
  databaseHealthy = value;
  lastProbeAt = new Date();
}

function setDbInitialized(value) {
  dbInitialized = Boolean(value);
}

module.exports = {
  getHealthStatus,
  getHealthMetrics,
  getReadinessStatus,
  getDataSourceSummary,
  startHealthProbe,
  setSorobanHealthy,
  setDatabaseHealthy,
  setDbInitialized,
  _getLastProbeAt: () => lastProbeAt,
  _getLastSuccessfulRpcAt: () => lastSuccessfulRpcAt,
};