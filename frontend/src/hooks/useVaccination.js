import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from './useFreighter';
import { useToast } from './useToast';
import { apiUrl } from '../config';

// Module-level cache: request URL -> { records, total, limit, timestamp }
export const cache = new Map();
const PAGE_SIZE = 10;
const recordsUrl = (wallet, page) => `/v1/vaccination/${wallet}?page=${page}&limit=${PAGE_SIZE}`;
const CACHE_TTL = 30_000; // 30 seconds

// Transaction lifecycle constants
const TX_POLL_INTERVAL = 2_000; // 2 seconds
const TX_POLL_TIMEOUT = 60_000; // 60 seconds
const TX_HASH_REGEX = /^[0-9a-f]{64}$/i;

// Safe, user-facing error categories (no provider internals)
export const TX_ERROR = {
  NETWORK: 'network',
  TIMEOUT: 'timeout',
  REJECTED: 'rejected',
  SERVER: 'server',
  UNKNOWN: 'unknown',
};

// Freshness / data-source states surfaced to the UI so cached, stale and
// authoritative live verification are never conflated.
export const DATA_SOURCE = {
  LIVE: 'live',
  CACHED: 'cached',
  STALE: 'stale',
  UNAVAILABLE: 'unavailable',
};

// Write outcomes. A write is only ever reported as CONFIRMED once the backend
// has verified the transaction on-chain.
export const WRITE_STATUS = {
  CONFIRMED: 'confirmed',
  UNCONFIRMED: 'unconfirmed',
  FAILED: 'failed',
};

const DEFAULT_FRESHNESS = {
  dataSource: DATA_SOURCE.LIVE,
  lastVerifiedAt: null,
  degraded: false,
};

function normalizeFreshness(meta, fallbackSource) {
  const source = meta && typeof meta.dataSource === 'string' ? meta.dataSource : fallbackSource;
  const lastVerifiedAt = meta && meta.lastVerifiedAt != null ? meta.lastVerifiedAt : null;
  const degraded = Boolean(
    (meta && meta.degraded) ||
    source === DATA_SOURCE.CACHED ||
    source === DATA_SOURCE.STALE ||
    source === DATA_SOURCE.UNAVAILABLE
  );
  return { dataSource: source, lastVerifiedAt, degraded };
}

const SUPPORT_PATH = {
  label: 'Contact support',
  url: 'mailto:support@example.com?subject=Transaction%20issue',
};

function isValidTxHash(hash) {
  return typeof hash === 'string' && TX_HASH_REGEX.test(hash);
}

function categorizeError(e) {
  if (!e) return TX_ERROR.UNKNOWN;
  if (e.name === 'AbortError') return TX_ERROR.TIMEOUT;
  if (e.name === 'TypeError' || /network|fetch/i.test(e.message || '')) return TX_ERROR.NETWORK;
  if (e.status && e.status >= 500) return TX_ERROR.SERVER;
  if (e.status && e.status >= 400) return TX_ERROR.REJECTED;
  return TX_ERROR.UNKNOWN;
}

function buildResult(status, extra = {}) {
  return {
    status,
    tokenId: extra.tokenId ?? null,
    transactionHash: extra.transactionHash ?? null,
    explorerUrl: extra.explorerUrl ?? null,
    error: extra.error ?? null,
    retry: extra.retry ?? null,
    support: SUPPORT_PATH,
  };
}

// Redaction utility for client-side diagnostics. Strips tokens, patient
// identifiers and record details before anything is logged or surfaced.
const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|auth|jwt|key|wallet|address|patient|name|dob|birth|record|vaccin|issuer|hash)/i;
const TOKEN_LIKE_PATTERN = /\b(?:bearer\s+)?[A-Za-z0-9_-]{20,}\b/gi;

export function redactForDiagnostics(input) {
  if (input == null) return input;
  if (typeof input === 'string') {
    return input.replace(TOKEN_LIKE_PATTERN, '[REDACTED]');
  }
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) return input.map(redactForDiagnostics);
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    out[key] = SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : redactForDiagnostics(value);
  }
  return out;
}

// Produce a safe, user-facing error message that never includes raw payloads.
function safeErrorMessage(e, fallback) {
  const raw = (e && typeof e.message === 'string' && e.message) || fallback;
  return redactForDiagnostics(raw);
}

export function useVaccination(walletAddress) {
  const { apiFetch, walletAddress: activeAccount } = useAuth();
  const toast = useToast();
  const announce = useAnnounce();
  const [records, setRecords] = useState([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, limit: PAGE_SIZE });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [freshness, setFreshness] = useState(DEFAULT_FRESHNESS);
  const abortRef = useRef(null);
  // Track the account the current records belong to so we never show stale data
  const recordsAccountRef = useRef(null);
  // Keep latest apiFetch/toast in refs so effects don't re-run when they change
  const apiFetchRef = useRef(apiFetch);
  const toastRef = useRef(toast);
  const announceRef = useRef(announce);
  useEffect(() => { apiFetchRef.current = apiFetch; }, [apiFetch]);
  useEffect(() => { toastRef.current = toast; }, [toast]);
  useEffect(() => { announceRef.current = announce; }, [announce]);

  const fetchFromApi = useCallback(async (url, signal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetchRef.current(url, { signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const list = Array.isArray(data.data) ? data.data : [];
      if (signal.aborted) return;
      const meta = { total: data.total ?? list.length, limit: data.limit ?? PAGE_SIZE };
      const nextFreshness = normalizeFreshness(data, DATA_SOURCE.LIVE);
      cache.set(url, { records: list, ...meta, freshness: nextFreshness, timestamp: Date.now() });
      setRecords(list);
      setPagination(meta);
      setFreshness(nextFreshness);
      // The history may have shrunk since the last request
      setPage((p) => Math.min(p, Math.max(1, Math.ceil(meta.total / meta.limit))));
      return list;
    } catch (e) {
      if (e.name === 'AbortError') return;
      const msg = safeErrorMessage(e, 'Failed to fetch records.');
      setError(msg);
      setFreshness({ dataSource: DATA_SOURCE.UNAVAILABLE, lastVerifiedAt: null, degraded: true });
      toastRef.current(msg, 'error');
      return null;
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []); // stable — uses refs internally

  useEffect(() => {
    setPage(1);
    setRecords([]);
    setPagination({ total: 0, limit: PAGE_SIZE });
    setFreshness(DEFAULT_FRESHNESS);
  }, [walletAddress]);

  useEffect(() => {
    if (!walletAddress) return;

    const cached = cache.get(recordsUrl(walletAddress, page));
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      setRecords(cached.records);
      setPagination({ total: cached.total, limit: cached.limit });
      // Cached data is never presented as authoritative live verification.
      setFreshness({
        dataSource: DATA_SOURCE.CACHED,
        lastVerifiedAt: cached.freshness?.lastVerifiedAt ?? cached.timestamp ?? null,
        degraded: Boolean(cached.freshness?.degraded),
      });
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    fetchFromApi(recordsUrl(walletAddress, page), controller.signal);

    return () => { controller.abort(); };
  }, [walletAddress, page, fetchFromApi]);

  const refetch = useCallback(() => {
    if (!walletAddress) return;
    for (const key of cache.keys()) {
      if (key.startsWith(`/v1/vaccination/${walletAddress}?`)) cache.delete(key);
    }
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return fetchFromApi(recordsUrl(walletAddress, page), controller.signal);
  }, [walletAddress, page, fetchFromApi]);

  const pollTransaction = useCallback(async (txHash, signal) => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < TX_POLL_TIMEOUT) {
      if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      let res;
      try {
        res = await apiFetchRef.current(`/v1/transaction/${txHash}/status`, { signal });
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        throw Object.assign(new Error('network'), { name: 'TypeError', category: TX_ERROR.NETWORK });
      }
      if (res.ok) {
        const data = await res.json();
        const state = data && data.status;
        if (state === 'confirmed' || state === 'failed') {
          return { status: state, tokenId: data.tokenId ?? null };
        }
      } else if (res.status >= 400 && res.status < 500) {
        throw Object.assign(new Error('rejected'), { status: res.status, category: TX_ERROR.REJECTED });
      }
      await new Promise((r) => setTimeout(r, TX_POLL_INTERVAL));
    }
    throw Object.assign(new Error('timeout'), { name: 'AbortError', category: TX_ERROR.TIMEOUT });
  }, []);

  const issueVaccination = useCallback(async (payload) => {
    setLoading(true);
    try {
      const res = await apiFetchRef.current(apiUrl('/v1/vaccination/issue'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      // A write is only confirmed once the backend reports on-chain verification.
      const verified = data.verified === true || data.status === WRITE_STATUS.CONFIRMED;
      if (!verified) {
        const unconfirmed = buildResult(WRITE_STATUS.UNCONFIRMED, {
          tokenId: data.tokenId ?? null,
          transactionHash: data.transactionHash ?? null,
          explorerUrl: data.transactionHash
            ? `https://stellar.expert/explorer/testnet/tx/${data.transactionHash}`
            : null,
          error: 'Transaction submitted but not yet verified on-chain.',
          retry: true,
        });
        toastRef.current(
          'Transaction submitted but not yet verified on-chain. It is not confirmed.',
          'warning'
        );
        announceRef.current('Transaction submitted but not yet verified on-chain.', 'warning');
        return unconfirmed;
      }

      const explorerUrl = `https://stellar.expert/explorer/testnet/tx/${data.transactionHash}`;
      toastRef.current(`Vaccination NFT minted! Token ID: ${data.tokenId} — View on Explorer: ${explorerUrl}`, 'success');
      announceRef.current(`Vaccination NFT minted. Token ID: ${data.tokenId}.`, 'success');
      return buildResult(WRITE_STATUS.CONFIRMED, {
        tokenId: data.tokenId ?? null,
        transactionHash: data.transactionHash ?? null,
        explorerUrl,
      });
    } catch (e) {
      const msg = safeErrorMessage(e, 'Failed to issue vaccination.');
      toastRef.current(msg, 'error');
      announceRef.current(msg, 'error');
      return buildResult(WRITE_STATUS.FAILED, { error: msg });
    } finally {
      setLoading(false);
    }
  }, [pollTransaction]);

  const checkIssuerStatus = useCallback(async () => {
    try {
      const res = await apiFetchRef.current(apiUrl('/v1/issuer/status'));
      const data = await res.json();
      return res.ok ? data.authorized : false;
    } catch {
      return false;
    }
  }, []);

  const totalPages = Math.max(1, Math.ceil(pagination.total / pagination.limit));
  const degraded = freshness.degraded;

  return {
    page,
    setPage,
    total: pagination.total,
    totalPages,
    records,
    loading,
    error,
    freshness,
    degraded,
    refetch,
    issueVaccination,
    checkIssuerStatus,
  };
}
