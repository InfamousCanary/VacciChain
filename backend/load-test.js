import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Rate, Trend, Counter, Gauge } from 'k6/metrics';

// Custom metrics
const errorRate = new Rate('errors');
const responseTime = new Trend('response_time');
const successCount = new Counter('success_count');
const p95ResponseTime = new Trend('p95_response_time');
const integrityFailures = new Counter('integrity_failures');
const integrityChecks = new Counter('integrity_checks');
const writeConflicts = new Counter('write_conflicts');
const activeInstances = new Gauge('active_instances');

// Batch verification metrics
const batchLatency = new Trend('batch_latency');
const batchItemLatency = new Trend('batch_item_latency');
const batchPartialFailure = new Rate('batch_partial_failure');
const batchItemErrors = new Counter('batch_item_errors');
const batchItemsProcessed = new Counter('batch_items_processed');
const batchConcurrency = new Gauge('batch_concurrency');

// Public verification / batch scenario metrics (issue #174)
const verifyLatency = new Trend('verify_latency', true);
const batchEndpointLatency = new Trend('batch_endpoint_latency', true);
const publicErrorRate = new Rate('public_error_rate');
const cpuSaturation = new Gauge('cpu_saturation');
const memorySaturation = new Gauge('memory_saturation');
const upstreamLatency = new Trend('upstream_latency', true);

// Concurrent mint scenario metrics (issue #175)
const mintLatency = new Trend('mint_latency', true);
const mintDuplicateViolations = new Counter('mint_duplicate_violations');
const mintLogicalRequests = new Counter('mint_logical_requests');
const mintRecordsCreated = new Counter('mint_records_created');
const mintRateLimited = new Counter('mint_rate_limited');
const mintRateLimitRate = new Rate('mint_rate_limit_rate');
const sorobanRpcCalls = new Counter('soroban_rpc_calls');
const mintErrorRate = new Rate('mint_error_rate');
=======

// Configuration
const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
const DURATION = __ENV.DURATION || '60s';
const VUS = __ENV.VUS || 100;
const RAMP_UP = __ENV.RAMP_UP || '10s';

// Autoscaling scenario configuration. The sustained scenario drives load well
// above the steady-state baseline so ECS target-tracking policies scale out,
// while the spike scenario exercises rapid scale-out/scale-in transitions.
const SCALING = {
  baselineVus: Number(__ENV.BASELINE_VUS || 20),
  sustainedVus: Number(__ENV.SUSTAINED_VUS || 150),
  spikeVus: Number(__ENV.SPIKE_VUS || 300),
  sustainedDuration: __ENV.SUSTAINED_DURATION || '2m',
  spikeDuration: __ENV.SPIKE_DURATION || '30s',
  cooldown: __ENV.COOLDOWN || '30s',
};

// Backend/database concurrency safety: the backend constrains writers to a
// single instance (see issue #117), so the load test must verify that
// concurrent reads never observe corrupted or split-brain index state.
const INTEGRITY_SAMPLE_RATE = Number(__ENV.INTEGRITY_SAMPLE_RATE || 0.1);

// Documented rate limits (requests per minute) enforced by the backend.
const RATE_LIMITS = {
  verify: Number(__ENV.VERIFY_LIMIT_PER_MIN || 60),
  batchVerify: Number(__ENV.BATCH_VERIFY_LIMIT_PER_MIN || 30),
  verifierKey: Number(__ENV.VERIFIER_KEY_LIMIT_PER_MIN || 120),
};

// Public verification / batch scenario configuration (issue #174).
// The request mix is weighted so that the most exposed paths receive the
// majority of traffic while staying inside the documented rate limits.
const PUBLIC_SCENARIO = {
  vus: Number(__ENV.PUBLIC_VUS || 10),
  duration: __ENV.PUBLIC_DURATION || '1m',
  // Simulated upstream latency (ms) injected via a query hint so the backend
  // can emulate slow upstream dependencies during the run.
  upstreamLatencyMs: Number(__ENV.UPSTREAM_LATENCY_MS || 0),
  // Relative weights for the request mix.
  weights: {
    verify: Number(__ENV.WEIGHT_VERIFY || 60),
    batch: Number(__ENV.WEIGHT_BATCH || 30),
    pythonBatch: Number(__ENV.WEIGHT_PYTHON_BATCH || 10),
  },
  batchSize: Number(__ENV.BATCH_SIZE || 10),
};

// Concurrent mint scenario configuration (issue #175).
const MINT_SCENARIO = {
  vus: Number(__ENV.MINT_VUS || 20),
  duration: __ENV.MINT_DURATION || '1m',
  // Number of identical logical requests fired per burst (same Idempotency-Key).
  burstSize: Number(__ENV.MINT_BURST_SIZE || 5),
  // Number of distinct logical requests per iteration.
  distinctRequests: Number(__ENV.MINT_DISTINCT_REQUESTS || 3),
  // Operational budgets (documented in docs/operations.md).
  maxRpcCallsPerMint: Number(__ENV.MAX_RPC_CALLS_PER_MINT || 2),
  maxRateLimitRatio: Number(__ENV.MAX_RATE_LIMIT_RATIO || 0.25),
};

// Pass thresholds. These are the documented capacity baselines enforced by CI.
const PASS_THRESHOLDS = {
  verifyP95Ms: Number(__ENV.THRESHOLD_VERIFY_P95_MS || 500),
  verifyP99Ms: Number(__ENV.THRESHOLD_VERIFY_P99_MS || 1000),
  batchP95Ms: Number(__ENV.THRESHOLD_BATCH_P95_MS || 1500),
  batchP99Ms: Number(__ENV.THRESHOLD_BATCH_P99_MS || 3000),
  publicErrorRate: Number(__ENV.THRESHOLD_PUBLIC_ERROR_RATE || 0.01),
  cpuSaturation: Number(__ENV.THRESHOLD_CPU_SATURATION || 0.85),
  memorySaturation: Number(__ENV.THRESHOLD_MEMORY_SATURATION || 0.85),
  mintP95Ms: Number(__ENV.THRESHOLD_MINT_P95_MS || 2000),
  mintErrorRate: Number(__ENV.THRESHOLD_MINT_ERROR_RATE || 0.01),
  mintRateLimitRatio: MINT_SCENARIO.maxRateLimitRatio,
  mintDuplicateViolations: 0,
};

// Test wallets (valid Stellar addresses for testing)
const TEST_WALLETS = [
  'GBRPYHIL2CI3WHZDTOOQFC6EB4RBMPUTKXWDAUUJQHTITE4K3B6Rrytm',
  'GBBD47UZQ5UARKHTX4V2HA2KYRMF2ZSXBK6D5I4VRVHBT5RMJJWUBTQ',
  'GCZST3XVCDTUJ76ZAV2HA2KYRMF2ZSXBK6D5I4VRVHBT5RMJJWUBTQ',
  'GDZST3XVCDTUJ76ZAV2HA2KYRMF2ZSXBK6D5I4VRVHBT5RMJJWUBTQ',
  'GEZST3XVCDTUJ76ZAV2HA2KYRMF2ZSXBK6D5I4VRVHBT5RMJJWUBTQ',
];

export const options = {
  scenarios: {
    // Steady-state baseline used to establish normal latency before scaling.
    baseline: {
      executor: 'constant-vus',
      exec: 'verifyVaccination',
      vus: SCALING.baselineVus,
      duration: RAMP_UP,
      tags: { scenario: 'baseline' },
    },
    // Sustained high load: should trigger ECS scale-out and capacity alarms.
    sustained_load: {
      executor: 'ramping-vus',
      exec: 'verifyVaccination',
      startTime: RAMP_UP,
      stages: [
        { duration: '30s', target: SCALING.sustainedVus },
        { duration: SCALING.sustainedDuration, target: SCALING.sustainedVus },
        { duration: SCALING.cooldown, target: SCALING.baselineVus },
      ],
      tags: { scenario: 'sustained_load' },
    },
    // Short spike: exercises rapid scale-out and scale-in transitions.
    spike: {
      executor: 'ramping-arrival-rate',
      exec: 'verifyVaccination',
      startTime: RAMP_UP,
      startRate: 10,
      timeUnit: '1s',
      preAllocatedVUs: SCALING.baselineVus,
      maxVUs: SCALING.spikeVus,
      stages: [
        { duration: '10s', target: SCALING.spikeVus },
        { duration: SCALING.spikeDuration, target: SCALING.spikeVus },
        { duration: SCALING.cooldown, target: 10 },
      ],
      tags: { scenario: 'spike' },
    },
    // Integrity probe: continuously reads shared state and validates that
    // concurrent access never yields corrupted or split-brain index data.
    integrity_probe: {
      executor: 'constant-vus',
      exec: 'integrityProbe',
      vus: 5,
      duration: `${RAMP_UP}+${SCALING.sustainedDuration}+${SCALING.cooldown}`,
      tags: { scenario: 'integrity_probe' },
    },
    // Public verification and batch endpoints (issue #174). Paced to respect
    // the documented rate limits and weighted across the exposed paths.
    public_verification: {
      executor: 'constant-vus',
      exec: 'publicVerificationMix',
      vus: PUBLIC_SCENARIO.vus,
      duration: PUBLIC_SCENARIO.duration,
      tags: { scenario: 'public_verification' },
    },
    // Concurrent mint requests (issue #175). Fires bursts of identical logical
    // requests to prove idempotency under concurrency.
    concurrent_mint: {
      executor: 'constant-vus',
      exec: 'concurrentMint',
      vus: MINT_SCENARIO.vus,
      duration: MINT_SCENARIO.duration,
      tags: { scenario: 'concurrent_mint' },
    },
  },
  thresholds: {
    'http_req_duration': ['p(95)<500', 'p(99)<1000'],
    'http_req_duration{scenario:sustained_load}': ['p(95)<800'],
    'errors': ['rate<0.01'],
    'integrity_failures': ['count==0'],
    // Public verification / batch pass thresholds (issue #174).
    'verify_latency': [
      `p(50)<${PASS_THRESHOLDS.verifyP95Ms}`,
      `p(95)<${PASS_THRESHOLDS.verifyP95Ms}`,
      `p(99)<${PASS_THRESHOLDS.verifyP99Ms}`,
    ],
    'batch_endpoint_latency': [
      `p(95)<${PASS_THRESHOLDS.batchP95Ms}`,
      `p(99)<${PASS_THRESHOLDS.batchP99Ms}`,
    ],
    'public_error_rate': [`rate<${PASS_THRESHOLDS.publicErrorRate}`],
    'cpu_saturation': [`value<${PASS_THRESHOLDS.cpuSaturation}`],
    'memory_saturation': [`value<${PASS_THRESHOLDS.memorySaturation}`],
    // Concurrent mint pass thresholds (issue #175).
    'mint_latency': [`p(95)<${PASS_THRESHOLDS.mintP95Ms}`],
    'mint_error_rate': [`rate<${PASS_THRESHOLDS.mintErrorRate}`],
    'mint_rate_limit_rate': [`rate<${PASS_THRESHOLDS.mintRateLimitRatio}`],
    'mint_duplicate_violations': [`count==${PASS_THRESHOLDS.mintDuplicateViolations}`],
  },
};

export default function () {
  verifyVaccination();
}

export function verifyVaccination() {
  group('Verify Vaccination Endpoint', () => {
    const wallet = TEST_WALLETS[Math.floor(Math.random() * TEST_WALLETS.length)];
    const url = `${BASE_URL}/verify/${wallet}`;

    const params = {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${__ENV.JWT_TOKEN || 'test-token'}`,
      },
      timeout: '10s',
    };

    const response = http.get(url, params);

    // Record response time
    responseTime.add(response.timings.duration);
    p95ResponseTime.add(response.timings.duration);

    // Check response
    const success = check(response, {
      'status is 200 or 401': (r) => r.status === 200 || r.status === 401,
      'response time < 500ms': (r) => r.timings.duration < 500,
      'response has wallet field': (r) => r.body.includes('wallet'),
    });

    if (success) {
      successCount.add(1);
    } else {
      errorRate.add(1);
    }

    // Small delay between requests
    sleep(0.1);
  });
}

// Reads shared state and validates consistency. Because the backend constrains
// writers to a single instance, concurrent reads must always return a
// well-formed, internally consistent record for each wallet.
export function integrityProbe() {
  const wallet = TEST_WALLETS[Math.floor(Math.random() * TEST_WALLETS.length)];
  const params = {
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${__ENV.JWT_TOKEN || 'test-token'}`,
    },
    timeout: '10s',
  };

  const response = http.get(`${BASE_URL}/verify/${wallet}`, params);
  integrityChecks.add(1);

  let parsed = null;
  try {
    parsed = JSON.parse(response.body);
  } catch (e) {
    parsed = null;
  }

  const consistent = check(response, {
    'integrity: status is 200 or 401': (r) => r.status === 200 || r.status === 401,
    'integrity: body is valid JSON': () => parsed !== null,
    'integrity: wallet matches request': () => parsed === null || parsed.wallet === undefined || parsed.wallet === wallet,
    'integrity: no split-brain marker': () => parsed === null || parsed.splitBrain !== true,
  });

  if (!consistent) {
    integrityFailures.add(1);
  }

  // Track observed instance count reported by the backend (if exposed) so
  // scale-out can be correlated with the capacity alarms.
  if (parsed && typeof parsed.instanceCount === 'number') {
    activeInstances.add(parsed.instanceCount);
  }

  sleep(0.5);
}

// Weighted request mix across the public verification and batch endpoints.
// Each iteration picks one endpoint according to PUBLIC_SCENARIO.weights and
// sleeps long enough to stay within the documented rate limits.
export function publicVerificationMix() {
  const wallet = TEST_WALLETS[Math.floor(Math.random() * TEST_WALLETS.length)];
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${__ENV.JWT_TOKEN || 'test-token'}`,
  };
  const latencyHint = PUBLIC_SCENARIO.upstreamLatencyMs > 0
    ? `?simulatedLatencyMs=${PUBLIC_SCENARIO.upstreamLatencyMs}`
    : '';

  const totalWeight =
    PUBLIC_SCENARIO.weights.verify +
    PUBLIC_SCENARIO.weights.batch +
    PUBLIC_SCENARIO.weights.pythonBatch;
  const pick = Math.random() * totalWeight;

  let response;
  let kind;
  if (pick < PUBLIC_SCENARIO.weights.verify) {
    kind = 'verify';
    response = http.get(`${BASE_URL}/verify/${wallet}${latencyHint}`, { headers, timeout: '10s' });
    verifyLatency.add(response.timings.duration);
  } else if (pick < PUBLIC_SCENARIO.weights.verify + PUBLIC_SCENARIO.weights.batch) {
    kind = 'batch';
    const items = buildBatchItems(wallet, PUBLIC_SCENARIO.batchSize);
    response = http.post(`${BASE_URL}/verify/batch${latencyHint}`, JSON.stringify({ items }), {
      headers,
      timeout: '30s',
    });
    batchEndpointLatency.add(response.timings.duration);
    batchLatency.add(response.timings.duration);
  } else {
    kind = 'python_batch';
    const items = buildBatchItems(wallet, PUBLIC_SCENARIO.batchSize);
    response = http.post(`${BASE_URL}/python/verify/batch${latencyHint}`, JSON.stringify({ items }), {
      headers,
      timeout: '30s',
    });
    batchEndpointLatency.add(response.timings.duration);
  }

  const ok = check(response, {
    [`public ${kind}: status is 200, 401 or 429`]: (r) => [200, 401, 429].includes(r.status),
    [`public ${kind}: response time within threshold`]: (r) =>
      r.timings.duration < PASS_THRESHOLDS.batchP99Ms,
  });

  if (response.status === 429) {
    // Rate limiting is expected behaviour when pacing is tight; it is not an error.
    publicErrorRate.add(0);
  } else if (ok) {
    publicErrorRate.add(0);
    successCount.add(1);
  } else {
    publicErrorRate.add(1);
    errorRate.add(1);
  }

  // Record saturation hints reported by the backend when available.
  recordSaturation(response);

  // Pace requests to respect the documented rate limits. The per-VU sleep is
  // derived from the tightest limit for the chosen endpoint.
  const limitPerMin = kind === 'verify'
    ? RATE_LIMITS.verify
    : RATE_LIMITS.batchVerify;
  const perVuRate = limitPerMin / 60 / Math.max(1, PUBLIC_SCENARIO.vus);
  sleep(Math.max(0.05, 1 / Math.max(perVuRate, 0.01)));
}

function buildBatchItems(seedWallet, size) {
  const items = [];
  for (let i = 0; i < size; i++) {
    items.push({
      wallet: i === 0 ? seedWallet : TEST_WALLETS[i % TEST_WALLETS.length],
      vaccineId: `vaccine-${i}`,
    });
  }
  return items;
}

function recordSaturation(response) {
  let parsed = null;
  try {
    parsed = JSON.parse(response.body);
  } catch (e) {
    parsed = null;
  }
  if (!parsed || !parsed.resources) return;
  if (typeof parsed.resources.cpu === 'number') {
    cpuSaturation.add(parsed.resources.cpu);
  }
  if (typeof parsed.resources.memory === 'number') {
    memorySaturation.add(parsed.resources.memory);
  }
  if (typeof parsed.resources.upstreamLatencyMs === 'number') {
    upstreamLatency.add(parsed.resources.upstreamLatencyMs);
  }
}

// Fires bursts of identical logical requests (same Idempotency-Key) alongside
// distinct requests against the mint endpoint. Asserts that each logical
// request produces exactly one record and tracks rate-limit and RPC budgets.
export function concurrentMint() {
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${__ENV.JWT_TOKEN || 'test-token'}`,
  };

  // Identical logical request burst.
  const logicalKey = `mint-${__VU}-${__ITER}-${Date.now()}`;
  const payload = JSON.stringify({
    wallet: TEST_WALLETS[__VU % TEST_WALLETS.length],
    vaccineId: `vaccine-${__ITER}`,
  });

  const burstResponses = [];
  for (let i = 0; i < MINT_SCENARIO.burstSize; i++) {
    const res = http.post(`${BASE_URL}/mint`, payload, {
      headers: { ...headers, 'Idempotency-Key': logicalKey },
      timeout: '30s',
    });
    burstResponses.push(res);
    mintLatency.add(res.timings.duration);
    trackMintResponse(res);
  }

  mintLogicalRequests.add(1);

  // Collect the record identifiers returned for the burst. All successful
  // responses must reference the same record; more than one distinct id means
  // the idempotency guarantee was violated.
  const recordIds = new Set();
  for (const res of burstResponses) {
    if (res.status === 200 || res.status === 201) {
      let parsed = null;
      try {
        parsed = JSON.parse(res.body);
      } catch (e) {
        parsed = null;
      }
      if (parsed && parsed.recordId) {
        recordIds.add(parsed.recordId);
      }
    }
  }

  if (recordIds.size > 1) {
    mintDuplicateViolations.add(1);
  } else if (recordIds.size === 1) {
    mintRecordsCreated.add(1);
  }

  // Distinct logical requests.
  for (let i = 0; i < MINT_SCENARIO.distinctRequests; i++) {
    const distinctKey = `mint-${__VU}-${__ITER}-${i}-${Date.now()}`;
    const res = http.post(`${BASE_URL}/mint`, payload, {
      headers: { ...headers, 'Idempotency-Key': distinctKey },
      timeout: '30s',
    });
    mintLatency.add(res.timings.duration);
    mintLogicalRequests.add(1);
    trackMintResponse(res);
    if (res.status === 200 || res.status === 201) {
      mintRecordsCreated.add(1);
    }
  }

  sleep(0.2);
}

function trackMintResponse(res) {
  if (res.status === 429) {
    mintRateLimited.add(1);
    mintRateLimitRate.add(1);
    return;
  }
  mintRateLimitRate.add(0);

  const ok = check(res, {
    'mint: status is 200, 201 or 409': (r) => [200, 201, 409].includes(r.status),
  });
  mintErrorRate.add(ok ? 0 : 1);

  // Count Soroban RPC calls reported by the backend for this request.
  let parsed = null;
  try {
    parsed = JSON.parse(res.body);
  } catch (e) {
    parsed = null;
  }
  if (parsed && typeof parsed.sorobanRpcCalls === 'number') {
    sorobanRpcCalls.add(parsed.sorobanRpcCalls);
  }
}

export function handleSummary(data) {
  const report = buildMachineReadableSummary(data);
  return {
    'stdout': textSummary(data, { indent: ' ', enableColors: true }),
    'summary.json': JSON.stringify(report, null, 2),
  };
}

function percentile(metric, p) {
  if (!metric || !metric.stats) return null;
  const value = metric.stats[`p(${p})`];
  return typeof value === 'number' ? Number(value.toFixed(2)) : null;
}

function buildMachineReadableSummary(data) {
  const m = data.metrics || {};
  const verify = m.verify_latency;
  const batch = m.batch_endpoint_latency;
  const mint = m.mint_latency;

  const publicErrorRateValue = m.public_error_rate?.value ?? 0;
  const mintErrorRateValue = m.mint_error_rate?.value ?? 0;
  const mintRateLimitValue = m.mint_rate_limit_rate?.value ?? 0;
  const duplicateViolations = m.mint_duplicate_violations?.value ?? 0;
  const logicalRequests = m.mint_logical_requests?.value ?? 0;
  const recordsCreated = m.mint_records_created?.value ?? 0;
  const rpcCalls = m.soroban_rpc_calls?.value ?? 0;
  const rpcCallsPerMint = logicalRequests > 0 ? rpcCalls / logicalRequests : 0;

  const cpuMax = m.cpu_saturation?.stats?.max ?? null;
  const memoryMax = m.memory_saturation?.stats?.max ?? null;

  const checks = {
    publicLatency: (verify?.stats?.['p(95)'] ?? 0) < PASS_THRESHOLDS.verifyP95Ms &&
      (verify?.stats?.['p(99)'] ?? 0) < PASS_THRESHOLDS.verifyP99Ms &&
      (batch?.stats?.['p(95)'] ?? 0) < PASS_THRESHOLDS.batchP95Ms &&
      (batch?.stats?.['p(99)'] ?? 0) < PASS_THRESHOLDS.batchP99Ms,
    publicErrorRate: publicErrorRateValue < PASS_THRESHOLDS.publicErrorRate,
    cpuSaturation: cpuMax === null || cpuMax < PASS_THRESHOLDS.cpuSaturation,
    memorySaturation: memoryMax === null || memoryMax < PASS_THRESHOLDS.memorySaturation,
    mintLatency: (mint?.stats?.['p(95)'] ?? 0) < PASS_THRESHOLDS.mintP95Ms,
    mintErrorRate: mintErrorRateValue < PASS_THRESHOLDS.mintErrorRate,
    mintRateLimitBudget: mintRateLimitValue < PASS_THRESHOLDS.mintRateLimitRatio,
    mintIdempotency: duplicateViolations === 0,
    sorobanRpcBudget: rpcCallsPerMint <= MINT_SCENARIO.maxRpcCallsPerMint,
  };

  return {
    generatedAt: new Date().toISOString(),
    thresholds: PASS_THRESHOLDS,
    publicVerification: {
      latencyMs: {
        verify: {
          p50: percentile(verify, 50),
          p95: percentile(verify, 95),
          p99: percentile(verify, 99),
        },
        batch: {
          p50: percentile(batch, 50),
          p95: percentile(batch, 95),
          p99: percentile(batch, 99),
        },
      },
      errorRate: Number(publicErrorRateValue.toFixed(4)),
      saturation: {
        cpuMax,
        memoryMax,
      },
      rateLimitsPerMin: RATE_LIMITS,
    },
    concurrentMint: {
      latencyMs: {
        p50: percentile(mint, 50),
        p95: percentile(mint, 95),
        p99: percentile(mint, 99),
      },
      errorRate: Number(mintErrorRateValue.toFixed(4)),
      rateLimitRatio: Number(mintRateLimitValue.toFixed(4)),
      rateLimitedResponses: m.mint_rate_limited?.value ?? 0,
      logicalRequests,
      recordsCreated,
      duplicateViolations,
      sorobanRpcCalls: rpcCalls,
      sorobanRpcCallsPerMint: Number(rpcCallsPerMint.toFixed(3)),
      budgets: {
        maxRpcCallsPerMint: MINT_SCENARIO.maxRpcCallsPerMint,
        maxRateLimitRatio: MINT_SCENARIO.maxRateLimitRatio,
      },
    },
    checks,
    passed: Object.values(checks).every(Boolean),
  };
}

function textSummary(data, options) {
  const indent = options.indent || '';
  const colors = options.enableColors || false;

  let summary = '\n=== Load Test Summary ===\n';
  summary += `Total Requests: ${data.metrics.http_reqs?.value || 0}\n`;
  summary += `Errors: ${data.metrics.errors?.value || 0}\n`;
  summary += `Success Rate: ${((1 - (data.metrics.errors?.value || 0) / (data.metrics.http_reqs?.value || 1)) * 100).toFixed(2)}%\n`;

  if (data.metrics.batch_latency) {
    const batch = data.metrics.batch_latency;
    summary += `\nBatch Verification:\n`;
    summary += `  Batch Size: ${BATCH_SIZE} (max 100)\n`;
    summary += `  Parallelism: ${BATCH_PARALLELISM} (max 10)\n`;
    summary += `  Items Processed: ${data.metrics.batch_items_processed?.value || 0}\n`;
    summary += `  Item Errors: ${data.metrics.batch_item_errors?.value || 0}\n`;
    summary += `  Partial Failure Rate: ${((data.metrics.batch_partial_failure?.value || 0) * 100).toFixed(2)}%\n`;
    summary += `  Batch P95: ${batch.stats?.p(95)?.toFixed(2) || 'N/A'}ms\n`;
    summary += `  Batch P99: ${batch.stats?.p(99)?.toFixed(2) || 'N/A'}ms\n`;
  }

  if (data.metrics.batch_item_latency) {
    const item = data.metrics.batch_item_latency;
    summary += `  Item P95: ${item.stats?.p(95)?.toFixed(2) || 'N/A'}ms\n`;
    summary += `  Item P99: ${item.stats?.p(99)?.toFixed(2) || 'N/A'}ms\n`;
  }

  if (data.metrics.http_req_duration) {
    const duration = data.metrics.http_req_duration;
    summary += `\nResponse Times:\n`;
    summary += `  Min: ${duration.stats?.min?.toFixed(2) || 'N/A'}ms\n`;
    summary += `  Max: ${duration.stats?.max?.toFixed(2) || 'N/A'}ms\n`;
    summary += `  Avg: ${duration.stats?.avg?.toFixed(2) || 'N/A'}ms\n`;
    summary += `  P95: ${duration.stats?.p(95)?.toFixed(2) || 'N/A'}ms\n`;
    summary += `  P99: ${duration.stats?.p(99)?.toFixed(2) || 'N/A'}ms\n`;
  }

  summary += `\nData Integrity:\n`;
  summary += `  Checks: ${data.metrics.integrity_checks?.value || 0}\n`;
  summary += `  Failures: ${data.metrics.integrity_failures?.value || 0}\n`;
  summary += `  Write Conflicts: ${data.metrics.write_conflicts?.value || 0}\n`;
  summary += `  Result: ${(data.metrics.integrity_failures?.value || 0) === 0 ? 'PASS' : 'FAIL'}\n`;

  if (data.metrics.active_instances) {
    summary += `\nScaling:\n`;
    summary += `  Max Observed Instances: ${data.metrics.active_instances.stats?.max ?? 'N/A'}\n`;
  }

  if (data.metrics.verify_latency || data.metrics.batch_endpoint_latency) {
    summary += `\nPublic Verification / Batch:\n`;
    summary += `  Verify P50/P95/P99: ${percentile(data.metrics.verify_latency, 50) ?? 'N/A'} / ${percentile(data.metrics.verify_latency, 95) ?? 'N/A'} / ${percentile(data.metrics.verify_latency, 99) ?? 'N/A'}ms\n`;
    summary += `  Batch P50/P95/P99: ${percentile(data.metrics.batch_endpoint_latency, 50) ?? 'N/A'} / ${percentile(data.metrics.batch_endpoint_latency, 95) ?? 'N/A'} / ${percentile(data.metrics.batch_endpoint_latency, 99) ?? 'N/A'}ms\n`;
    summary += `  Error Rate: ${((data.metrics.public_error_rate?.value || 0) * 100).toFixed(2)}%\n`;
    summary += `  CPU Saturation Max: ${data.metrics.cpu_saturation?.stats?.max ?? 'N/A'}\n`;
    summary += `  Memory Saturation Max: ${data.metrics.memory_saturation?.stats?.max ?? 'N/A'}\n`;
  }

  if (data.metrics.mint_latency) {
    summary += `\nConcurrent Mint:\n`;
    summary += `  P50/P95/P99: ${percentile(data.metrics.mint_latency, 50) ?? 'N/A'} / ${percentile(data.metrics.mint_latency, 95) ?? 'N/A'} / ${percentile(data.metrics.mint_latency, 99) ?? 'N/A'}ms\n`;
    summary += `  Error Rate: ${((data.metrics.mint_error_rate?.value || 0) * 100).toFixed(2)}%\n`;
    summary += `  Rate Limited: ${data.metrics.mint_rate_limited?.value || 0}\n`;
    summary += `  Duplicate Violations: ${data.metrics.mint_duplicate_violations?.value || 0}\n`;
    summary += `  Soroban RPC Calls: ${data.metrics.soroban_rpc_calls?.value || 0}\n`;
  }

  return summary;
}
