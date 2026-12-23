export const handlers = [
  // Authentication
  http.post('/v1/auth/sep10', async ({ request }) => {
    const { public_key } = await request.json();
    return HttpResponse.json({
      transaction: 'AAAAAgAAAAB...', // Mock XDR
      nonce: 'mock-nonce-fixture'
    });
  }),

  http.post('/v1/auth/verify', async ({ request }) => {
    const { transaction, nonce } = await request.json();
    return HttpResponse.json({
      token: 'mock-jwt-token',
      publicKey: 'GA...',
      role: 'patient'
    });
  }),

  // Vaccination Records
  http.get('/v1/vaccination/:wallet', ({ params, url }) => {
    const { wallet } = params;
    const page = Number(url.searchParams.get('page') || '1');
    const limit = Number(url.searchParams.get('limit') || '10');
    const records = Array.from({ length: 24 }, (_, index) => ({
      token_id: String(index + 1),
      vaccine_name: 'MMR',
      date_administered: `2026-01-${String(index + 1).padStart(2, '0')}`,
      issuer_address: 'GISS...',
    }));
    const total = records.length;
    const start = (page - 1) * limit;
    const data = records.slice(start, start + limit);

    return HttpResponse.json({
      wallet,
      data,
      total,
      page,
      limit,
    });
  }),

  http.post('/v1/vaccination/issue', async ({ request }) => {
    const payload = await request.json();
    return HttpResponse.json({
      success: true,
      tokenId: 'token-fixture-1',
      transactionHash: 'hash-fixture-1'
    });
  }),

  // Verification
  // Deterministic fixtures keyed by wallet so browser tests and visual
  // snapshots never depend on live or random data.
  //   GVERIFYVALID...  -> valid record
  //   GVERIFYEMPTY...  -> no records
  //   GVERIFYREVOKED...-> revoked record
  //   GVERIFYDOWN...   -> simulated service outage (503)
  http.get('/v1/verify/:wallet', ({ params }) => {
    const { wallet } = params;

    if (wallet.startsWith('GVERIFYDOWN')) {
      return HttpResponse.json(
        { error: 'verification_unavailable', message: 'Verification service is temporarily unavailable' },
        { status: 503 }
      );
    }

    if (wallet.startsWith('GVERIFYREVOKED')) {
      return HttpResponse.json({
        wallet,
        vaccinated: false,
        revoked: true,
        record_count: 1,
        records: [{ vaccine: 'MMR', date: '2026-01-01', revoked: true }]
      });
    }

    if (wallet.startsWith('GVERIFYEMPTY')) {
      return HttpResponse.json({
        wallet,
        vaccinated: false,
        revoked: false,
        record_count: 0,
        records: []
      });
    }

    return HttpResponse.json({
      wallet,
      vaccinated: true,
      revoked: false,
      record_count: 1,
      records: [{ vaccine: 'MMR', date: '2026-01-01', revoked: false }]
    });
  }),

  // Patient Registration
  http.post('/v1/patient/register', async ({ request }) => {
    const { publicKey } = await request.json();
    return HttpResponse.json({ success: true, wallet: publicKey || 'GB...' });
  }),

  // Consent
  // Deterministic fixtures keyed by wallet:
  //   GCONSENTGRANTED... -> consent already granted
  //   GCONSENTREVOKED... -> consent previously granted then revoked
  //   GCONSENTDENIED...  -> backend rejects consent updates (403)
  //   GCONSENTDOWN...    -> transient service failure (503)
  //   anything else      -> no consent on record (first use)
  const consentStateByWallet = (wallet) => {
    if (wallet.startsWith('GCONSENTGRANTED')) {
      return { consented: true, status: 'granted', updated_at: '2026-01-01T00:00:00.000Z' };
    }
    if (wallet.startsWith('GCONSENTREVOKED')) {
      return { consented: false, status: 'revoked', updated_at: '2026-01-02T00:00:00.000Z' };
    }
    return { consented: false, status: 'absent', updated_at: null };
  };

  http.get('/v1/patient/consent/:wallet', ({ params }) => {
    const { wallet } = params;
    if (wallet.startsWith('GCONSENTDOWN')) {
      return HttpResponse.json(
        { error: 'consent_unavailable', message: 'Consent service is temporarily unavailable' },
        { status: 503 }
      );
    }
    return HttpResponse.json({ wallet, ...consentStateByWallet(wallet) });
  }),

  http.post('/v1/patient/consent', async ({ request }) => {
    const { wallet, consented } = await request.json();

    if (wallet && wallet.startsWith('GCONSENTDOWN')) {
      return HttpResponse.json(
        { error: 'consent_unavailable', message: 'Consent service is temporarily unavailable' },
        { status: 503 }
      );
    }

    if (wallet && wallet.startsWith('GCONSENTDENIED')) {
      return HttpResponse.json(
        { error: 'consent_rejected', message: 'Consent update was rejected' },
        { status: 403 }
      );
    }

    const granted = consented !== false;
    return HttpResponse.json({
      success: true,
      wallet,
      consented: granted,
      status: granted ? 'granted' : 'revoked',
      updated_at: '2026-01-03T00:00:00.000Z'
    });
  }),

  // Admin / API Keys
  http.get('/v1/admin/api-keys', () => {
    return HttpResponse.json([
      { 
        id: '1', 
        label: 'Default School District', 
        created_at: '2026-01-01T00:00:00.000Z', 
        revoked: false 
      }
    ]);
  }),

  http.post('/v1/admin/api-keys', async ({ request }) => {
    const { label } = await request.json();
    return HttpResponse.json({
      id: 'key-fixture-1',
      label: label || 'New Key',
      key: ['sk', 'test', 'fixturekeyplaceholder'].join('_'),
      created_at: '2026-01-01T00:00:00.000Z',
      revoked: false
    });
  }),

  http.delete('/v1/admin/api-keys/:id', () => {
    return HttpResponse.json({ revoked: true });
  }),

  // Health check
  http.get('/health', () => {
    return HttpResponse.json({ status: 'ok' });
  }),

  // Events
  http.get('/v1/events', () => {
    return HttpResponse.json({
      events: [],
      count: 0
    });
  }),
];
