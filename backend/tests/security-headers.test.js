const request = require('supertest');
const app = require('../src/app');

describe('Security Headers', () => {
  describe('GET /health', () => {
    it('should include X-Content-Type-Options header', async () => {
      const response = await request(app).get('/health');
      
      expect(response.headers['x-content-type-options']).toBe('nosniff');
    });

    it('should include X-Frame-Options header', async () => {
      const response = await request(app).get('/health');
      
      expect(response.headers['x-frame-options']).toBe('DENY');
    });

    it('should include Referrer-Policy header', async () => {
      const response = await request(app).get('/health');
      
      expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    });

    it('should include X-XSS-Protection header', async () => {
      const response = await request(app).get('/health');
      
      expect(response.headers['x-xss-protection']).toBe('1; mode=block');
    });

    it('should include Content-Security-Policy header', async () => {
      const response = await request(app).get('/health');
      
      expect(response.headers['content-security-policy']).toBeDefined();
      expect(response.headers['content-security-policy']).toContain("default-src 'none'");
      expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    });

    it('should include Permissions-Policy header', async () => {
      const response = await request(app).get('/health');
      
      expect(response.headers['permissions-policy']).toBeDefined();
      expect(response.headers['permissions-policy']).toContain('geolocation=()');
    });
  });

  describe('All API endpoints', () => {
    it('should include security headers on error responses', async () => {
      const response = await request(app).get('/v1/nonexistent-endpoint');
      
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    });

    it('should include security headers on successful API responses', async () => {
      const response = await request(app).get('/health');
      
      expect(response.status).toBe(200);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
    });
  });

  describe('Security Headers Middleware', () => {
    it('should not include HSTS header by default (for development)', async () => {
      const response = await request(app).get('/health');
      
      // HSTS should be set by reverse proxy in production, not by the app
      expect(response.headers['strict-transport-security']).toBeUndefined();
    });

    it('should set restrictive CSP for API responses', async () => {
      const response = await request(app).get('/health');
      
      const csp = response.headers['content-security-policy'];
      expect(csp).toContain("default-src 'none'");
      // API responses should not allow any resource loading
    });
  });

  describe('Header regression matrix', () => {
    const routes = [
      { method: 'get', path: '/health', expectedStatus: 200 },
      { method: 'get', path: '/v1/nonexistent-endpoint', expectedStatus: 404 },
      { method: 'get', path: '/', expectedStatus: null },
      { method: 'get', path: '/dashboard', expectedStatus: null },
      { method: 'get', path: '/wallet/connect', expectedStatus: null },
    ];

    routes.forEach(({ method, path, expectedStatus }) => {
      it(`should set all required security headers on ${method.toUpperCase()} ${path}`, async () => {
        const response = await request(app)[method](path);

        if (expectedStatus !== null) {
          expect(response.status).toBe(expectedStatus);
        }

        // MIME sniffing protection
        expect(response.headers['x-content-type-options']).toBe('nosniff');

        // Framing protection
        expect(response.headers['x-frame-options']).toBe('DENY');

        // Referrer policy
        expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');

        // Permissions policy
        expect(response.headers['permissions-policy']).toBeDefined();
        expect(response.headers['permissions-policy']).toContain('geolocation=()');

        // CSP must always be present and forbid framing
        const csp = response.headers['content-security-policy'];
        expect(csp).toBeDefined();
        expect(csp).toContain("frame-ancestors 'none'");
      });
    });

    it('should not allow unsafe-eval in CSP on any route', async () => {
      for (const { method, path } of routes) {
        const response = await request(app)[method](path);
        const csp = response.headers['content-security-policy'];

        expect(csp).toBeDefined();
        expect(csp).not.toContain("'unsafe-eval'");
      }
    });

    it('should only allow required wallet/Stellar origins in connect-src', async () => {
      const response = await request(app).get('/health');
      const csp = response.headers['content-security-policy'];

      const connectSrcMatch = csp.match(/connect-src\s+([^;]+)/);
      expect(connectSrcMatch).not.toBeNull();

      const allowedOrigins = connectSrcMatch[1].trim().split(/\s+/);
      const allowedWalletOrigins = [
        "'self'",
        'https://horizon.stellar.org',
        'https://horizon-testnet.stellar.org',
        'https://soroban-testnet.stellar.org',
        'https://soroban.stellar.org',
      ];

      allowedOrigins.forEach((origin) => {
        expect(allowedWalletOrigins).toContain(origin);
      });

      // No wildcard origins should be permitted
      expect(allowedOrigins).not.toContain('*');
      expect(allowedOrigins).not.toContain('https:');
    });

    it('should set HSTS with a long max-age when NODE_ENV is production', async () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';

      try {
        // Re-require app to pick up production header configuration
        jest.resetModules();
        const prodApp = require('../src/app');
        const response = await request(prodApp).get('/health');

        const hsts = response.headers['strict-transport-security'];
        expect(hsts).toBeDefined();
        expect(hsts).toMatch(/max-age=\d+/);
        const maxAge = parseInt(hsts.match(/max-age=(\d+)/)[1], 10);
        expect(maxAge).toBeGreaterThanOrEqual(31536000);
        expect(hsts).toContain('includeSubDomains');
      } finally {
        process.env.NODE_ENV = originalEnv;
        jest.resetModules();
      }
    });
  });
});
