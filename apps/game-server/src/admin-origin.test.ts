import { describe, expect, it } from 'vitest';
import { validateAdminOrigin } from './admin-origin.js';
import { createApp } from './app.js';
import type { SeatRepository } from './repository.js';

const ADMIN_TOKEN = 'admin-secret-token-for-origin-test-32chars';
const RANDOM_ADMIN_ORIGIN = 'https://k9x4m2p7q8v1w5z3n8.example.com';

const dummyRepo: SeatRepository = {
  async ready() {},
  async transaction() {
    throw new Error('Not used in admin-origin test');
  },
};

describe('validateAdminOrigin', () => {
  it('accepts a randomized HTTPS subdomain distinct from WEB_ORIGIN in production', () => {
    const res = validateAdminOrigin(RANDOM_ADMIN_ORIGIN, {
      production: true,
      webOrigin: 'https://play.example.com',
    });
    expect(res).toEqual({
      origin: RANDOM_ADMIN_ORIGIN,
      host: 'k9x4m2p7q8v1w5z3n8.example.com',
      hostname: 'k9x4m2p7q8v1w5z3n8.example.com',
    });
  });

  it('rejects guessable, short, HTTP, apex, or shared-host origins in production', () => {
    const opts = { production: true, webOrigin: 'https://play.example.com' };
    expect(() => validateAdminOrigin('https://admin.example.com', opts)).toThrow(/guessable/i);
    expect(() => validateAdminOrigin('https://ops.example.com', opts)).toThrow(/guessable/i);
    expect(() => validateAdminOrigin('https://backend.example.com', opts)).toThrow(/guessable/i);
    expect(() => validateAdminOrigin('https://short123.example.com', opts)).toThrow(/at least 12/i);
    expect(() => validateAdminOrigin('https://onlylettershere.example.com', opts)).toThrow(/letters and digits/i);
    expect(() => validateAdminOrigin('http://k9x4m2p7q8v1w5z3n8.example.com', opts)).toThrow(/HTTPS/i);
    expect(() => validateAdminOrigin('https://play.example.com', opts)).toThrow(/separate subdomain/i);
    expect(() => validateAdminOrigin('https://example.com', opts)).toThrow(/dedicated subdomain/i);
    expect(() => validateAdminOrigin('https://127.0.0.1:5178', opts)).toThrow(/public subdomain/i);
    expect(() => validateAdminOrigin(`${RANDOM_ADMIN_ORIGIN}/`, opts)).toThrow(/exact origin/i);
  });

  it('allows loopback and local dev subdomains outside production', () => {
    expect(validateAdminOrigin('http://127.0.0.1:5178', { production: false, webOrigin: 'http://127.0.0.1:5173' }).host).toBe('127.0.0.1:5178');
    expect(validateAdminOrigin('http://ops-r8a3.localhost:5178', { production: false, webOrigin: 'http://localhost:5173' }).hostname).toBe('ops-r8a3.localhost');
    expect(() => validateAdminOrigin('http://localhost:5173', { production: false, webOrigin: 'http://localhost:5173' })).toThrow(/distinct origin/i);
  });
});

describe('admin API stealth host isolation', () => {
  it('returns 404 on non-admin hosts, 403 on foreign origins, and 200 with stealth headers on the configured admin subdomain', async () => {
    const mockDb = {
      query: async () => ({ rows: [] }),
    } as unknown as Parameters<typeof createApp>[0]['configDb'];

    const { app } = createApp({
      admin: { token: ADMIN_TOKEN, db: mockDb!, origin: RANDOM_ADMIN_ORIGIN },
      configDb: mockDb,
      repository: dummyRepo,
    });

    try {
      // 1. Probing /api/admin/* via the main game domain returns 404 even with a valid token.
      const wrongHost = await app.inject({
        url: '/api/admin/gameplay/modules',
        headers: {
          host: 'play.example.com',
          authorization: `Bearer ${ADMIN_TOKEN}`,
        },
      });
      expect(wrongHost.statusCode).toBe(404);
      expect(wrongHost.json()).toEqual({ error: { code: 'NOT_FOUND' } });

      // 2. Correct host but foreign browser Origin is rejected with 403.
      const wrongOrigin = await app.inject({
        url: '/api/admin/gameplay/modules',
        headers: {
          host: 'k9x4m2p7q8v1w5z3n8.example.com',
          origin: 'https://play.example.com',
          authorization: `Bearer ${ADMIN_TOKEN}`,
        },
      });
      expect(wrongOrigin.statusCode).toBe(403);

      // 3. Correct randomized admin host + matching origin + token succeeds with anti-indexing headers.
      const ok = await app.inject({
        url: '/api/admin/gameplay/modules',
        headers: {
          host: 'k9x4m2p7q8v1w5z3n8.example.com',
          origin: RANDOM_ADMIN_ORIGIN,
          authorization: `Bearer ${ADMIN_TOKEN}`,
        },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
      expect(ok.headers['referrer-policy']).toBe('no-referrer');
      expect(ok.headers['access-control-allow-origin']).toBe(RANDOM_ADMIN_ORIGIN);
    } finally {
      await app.close();
    }
  });
});
