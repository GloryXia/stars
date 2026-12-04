import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabasePool } from '@stars/database';
import { HUMAN_SCOPES } from '@stars/contracts';
import { acceptCommand, createCivilization } from '@stars/sim-core';
import { createApp } from './app.js';
import { GOOGLE_CALLBACK_PATH, type GoogleIdentityProvider } from './google-oidc.js';
import { PostgresSeatRepository } from './repository.js';
import { PostgresWebAccounts } from './web-accounts.js';

function createPglitePool(db: PGlite): DatabasePool {
  let queue = Promise.resolve();
  const client = {
    query: (sql: string, params?: unknown[]) => db.query(sql, params),
    release: () => {},
  };
  return {
    query: (sql: string, params?: unknown[]) => db.query(sql, params),
    async connect() {
      const prior = queue;
      let unlock!: () => void;
      queue = new Promise<void>(resolve => { unlock = resolve; });
      await prior;
      return {
        query: client.query,
        release: () => { unlock(); },
      };
    },
    end: async () => {},
  } as unknown as DatabasePool;
}

const ORIGIN = 'https://game.example.test';

function extractCookie(setCookie: string | string[] | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const header of list) {
    const pair = header.split(';', 1)[0]!;
    if (pair.startsWith(`${name}=`)) return pair;
  }
  return undefined;
}

describe('Account system (email/password, profile, local-seat migration, Google OIDC link, deletion)', () => {
  let db: PGlite;
  let pool: DatabasePool;

  beforeAll(async () => {
    db = new PGlite();
    const migrationsDir = new URL('../../../packages/database/migrations/', import.meta.url);
    for (const file of [
      '0001_foundation.sql',
      '0002_web_accounts.sql',
      '0003_gameplay_releases.sql',
      '0004_account_system.sql',
    ]) {
      await db.exec(await readFile(new URL(file, migrationsDir), 'utf8'));
    }
    pool = createPglitePool(db);
  }, 30_000);

  afterAll(async () => {
    await db?.close();
  });

  function createFakeGoogle(): GoogleIdentityProvider {
    return {
      async authorizationUrl(attempt) {
        const url = new URL('https://accounts.google.test/o/oauth2/v2/auth');
        url.search = new URLSearchParams({ state: attempt.state, nonce: attempt.nonce }).toString();
        return url;
      },
      async verifyCallback(query, attempt) {
        if (query.get('state') !== attempt.state || query.get('nonce') !== attempt.nonce) {
          throw new Error('INVALID_CALLBACK');
        }
        return query.get('code')!;
      },
      async verifyCallbackProfile(query, attempt) {
        if (query.get('state') !== attempt.state || query.get('nonce') !== attempt.nonce) {
          throw new Error('INVALID_CALLBACK');
        }
        const subject = query.get('code')!;
        return {
          subject,
          email: query.get('email') ?? undefined,
          emailVerified: query.get('verified') === 'true',
          name: query.get('name') ?? undefined,
        };
      },
    };
  }

  it('registers with email/password & birth_zone, enforces uniqueness, signs in, updates profile, changes password, and deletes account', async () => {
    let now = Date.now();
    const { app } = createApp({
      repository: new PostgresSeatRepository(pool),
      now: () => now,
      webAuth: {
        origin: ORIGIN,
        accounts: new PostgresWebAccounts(pool),
        google: createFakeGoogle(),
        rateLimit: false,
      },
    });

    try {
      const optionsRes = await app.inject({ url: '/api/auth/options' });
      expect(optionsRes.statusCode).toBe(200);
      expect(optionsRes.json()).toEqual({ google: true, password: true, development: false, resume: false });

      // Weak password rejected
      const weak = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'pilot@example.com', password: 'short' },
      });
      expect(weak.statusCode).toBe(400);
      expect(weak.json().error.code).toBe('WEAK_PASSWORD');

      // Register in outer_halo with callsign and display name
      const reg = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: {
          email: 'Pilot@Example.com',
          password: 'secure-password-123',
          display_name: 'Captain Lin',
          callsign: 'Orion Station IV',
          birth_zone: 'outer_halo',
        },
      });
      expect(reg.statusCode).toBe(201);
      const regBody = reg.json();
      expect(regBody.profile).toMatchObject({
        email: 'pilot@example.com',
        display_name: 'Captain Lin',
        callsign: 'Orion Station IV',
        birth_zone: 'outer_halo',
        has_password: true,
        providers: [],
      });
      const sessionCookie = extractCookie(reg.headers['set-cookie'], '__Host-stars_session');
      expect(sessionCookie).toBeDefined();

      // Verify outer_halo galactic radius is in the outer rim
      const boot = await app.inject({ url: '/api/session/bootstrap', headers: { cookie: sessionCookie! } });
      expect(boot.statusCode).toBe(200);
      const bootJson = boot.json();
      expect(bootJson.account.callsign).toBe('Orion Station IV');
      expect(bootJson.view['self.telemetry'].sector.sector_id).toMatch(/^SEC-R\d{2}-A\d{3}-Z[MNS]$/);
      const envRow = await pool.query<{ r_gal: string }>(
        `SELECT state_snapshot #>> '{simulation,sector_env,r_gal_ly}' AS r_gal
         FROM civilization_generations WHERE seat_id = $1 AND civ_gen = 1`,
        [bootJson.context.seat_id],
      );
      const rGal = Number(envRow.rows[0]?.r_gal);
      expect(rGal).toBeGreaterThanOrEqual(34_000);
      expect(rGal).toBeLessThanOrEqual(48_000);

      // Duplicate email (case-insensitive) rejected
      const dup = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'PILOT@EXAMPLE.COM', password: 'another-password-123' },
      });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('EMAIL_ALREADY_REGISTERED');

      // Update profile
      const patched = await app.inject({
        method: 'PATCH',
        url: '/api/account/profile',
        headers: { origin: ORIGIN, cookie: sessionCookie! },
        payload: { display_name: 'Commander Lin', callsign: 'Cygnus Relay', birth_zone: 'inner_frontier' },
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().profile).toMatchObject({
        display_name: 'Commander Lin',
        callsign: 'Cygnus Relay',
        birth_zone: 'inner_frontier',
      });

      // Login from a second session
      const loginBad = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: ORIGIN },
        payload: { email: 'pilot@example.com', password: 'wrong-password' },
      });
      expect(loginBad.statusCode).toBe(401);
      expect(loginBad.json().error.code).toBe('INVALID_CREDENTIALS');

      const loginOk = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: ORIGIN },
        payload: { email: 'PILOT@example.com', password: 'secure-password-123', remember: true },
      });
      expect(loginOk.statusCode).toBe(200);
      const secondCookie = extractCookie(loginOk.headers['set-cookie'], '__Host-stars_session')!;
      expect(secondCookie).toBeDefined();

      // Change password using second session — revokes first session
      const badChange = await app.inject({
        method: 'POST',
        url: '/api/account/password',
        headers: { origin: ORIGIN, cookie: secondCookie },
        payload: { current_password: 'nope', new_password: 'new-secure-password-456' },
      });
      expect(badChange.statusCode).toBe(401);

      const goodChange = await app.inject({
        method: 'POST',
        url: '/api/account/password',
        headers: { origin: ORIGIN, cookie: secondCookie },
        payload: { current_password: 'secure-password-123', new_password: 'new-secure-password-456' },
      });
      expect(goodChange.statusCode).toBe(204);
      expect((await app.inject({ url: '/api/account/me', headers: { cookie: sessionCookie! } })).statusCode).toBe(401);
      expect((await app.inject({ url: '/api/account/me', headers: { cookie: secondCookie } })).statusCode).toBe(200);

      // Delete account requires correct password and DELETE confirmation
      const badDelete = await app.inject({
        method: 'POST',
        url: '/api/account/delete',
        headers: { origin: ORIGIN, cookie: secondCookie },
        payload: { confirm: 'DELETE', password: 'wrong' },
      });
      expect(badDelete.statusCode).toBe(401);

      const okDelete = await app.inject({
        method: 'POST',
        url: '/api/account/delete',
        headers: { origin: ORIGIN, cookie: secondCookie },
        payload: { confirm: 'DELETE', password: 'new-secure-password-456' },
      });
      expect(okDelete.statusCode).toBe(204);
      expect((await app.inject({ url: '/api/account/me', headers: { cookie: secondCookie } })).statusCode).toBe(401);

      // Same email can register fresh after deletion
      const reReg = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'pilot@example.com', password: 'fresh-password-789', birth_zone: 'inner_frontier' },
      });
      expect(reReg.statusCode).toBe(201);
      const reCookie = extractCookie(reReg.headers['set-cookie'], '__Host-stars_session')!;
      const reBoot = (await app.inject({ url: '/api/session/bootstrap', headers: { cookie: reCookie } })).json();
      expect(reBoot.context.seat_id).not.toBe(bootJson.context.seat_id);
      const innerEnvRow = await pool.query<{ r_gal: string }>(
        `SELECT state_snapshot #>> '{simulation,sector_env,r_gal_ly}' AS r_gal
         FROM civilization_generations WHERE seat_id = $1 AND civ_gen = 1`,
        [reBoot.context.seat_id],
      );
      const innerR = Number(innerEnvRow.rows[0]?.r_gal);
      expect(innerR).toBeGreaterThanOrEqual(2_200);
      expect(innerR).toBeLessThanOrEqual(11_500);
    } finally {
      await app.close();
    }
  });

  it('migrates a local guest civilization save during registration and via /api/account/import-local', async () => {
    const now = Date.now();
    const { app } = createApp({
      repository: new PostgresSeatRepository(pool),
      now: () => now,
      webAuth: {
        origin: ORIGIN,
        accounts: new PostgresWebAccounts(pool),
        rateLimit: false,
      },
    });

    try {
      // Build a real local sandbox civilization with progress (2 worlds + obs lv1)
      const guestState = createCivilization({
        seed: 'guest-sandbox-seed',
        evolution: { initial_points: 10 },
      });
      acceptCommand(guestState, {
        ...guestState.context,
        command_id: '019a8700-0000-7000-8000-000000000101',
        base_view_version: 0,
        principal: { kind: 'human', subject_id: '00000000-0000-4000-8000-000000000099', granted_scopes: [...HUMAN_SCOPES] },
        action: { type: 'allocate_evolution_point', dimension: 'obs' },
      });

      const reg = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: {
          email: 'migrated@example.com',
          password: 'migrate-password-123',
          callsign: 'Migrated Ark',
          local_seat: {
            anchor_real_ms: now - 30_000,
            simulation: guestState as unknown as Record<string, unknown>,
          },
        },
      });
      expect(reg.statusCode).toBe(201);
      const cookie = extractCookie(reg.headers['set-cookie'], '__Host-stars_session')!;
      const bootRes = await app.inject({ url: '/api/session/bootstrap', headers: { cookie } });
      expect(bootRes.statusCode, bootRes.body).toBe(200);
      const boot = bootRes.json();
      expect(boot.context.seat_id).not.toBe(guestState.context.seat_id);
      expect(boot.view.seat_id).toBe(boot.context.seat_id);
      expect(boot.view['self.telemetry'].active_construction?.dimension ?? boot.view['self.telemetry'].build_queue[0]?.dimension).toBe('obs');

      // Invalid local seat snapshot is rejected
      const badImport = await app.inject({
        method: 'POST',
        url: '/api/account/import-local',
        headers: { origin: ORIGIN, cookie },
        payload: { anchor_real_ms: now, simulation: { invalid: true } },
      });
      expect(badImport.statusCode).toBe(400);
      expect(badImport.json().error.code).toBe('INVALID_LOCAL_SEAT');

      // Valid subsequent import overwrites cleanly with bumped view_version
      const secondLocal = createCivilization({
        seed: 'second-local-seed',
        evolution: { n_worlds: 2, initial_points: 5 },
      });
      const okImport = await app.inject({
        method: 'POST',
        url: '/api/account/import-local',
        headers: { origin: ORIGIN, cookie },
        payload: {
          anchor_real_ms: now - 10_000,
          simulation: secondLocal as unknown as Record<string, unknown>,
        },
      });
      expect(okImport.statusCode).toBe(200);
      expect(okImport.json().view['self.telemetry'].n_worlds).toBe(2);
      expect(okImport.json().view.seat_id).toBe(boot.context.seat_id);
    } finally {
      await app.close();
    }
  });

  it('supports Google OIDC sign-in with profile sync, linking to email account, conflict protection, and unlink guard', async () => {
    const now = Date.now();
    const { app } = createApp({
      repository: new PostgresSeatRepository(pool),
      now: () => now,
      webAuth: {
        origin: ORIGIN,
        accounts: new PostgresWebAccounts(pool),
        google: createFakeGoogle(),
        rateLimit: false,
      },
    });

    const completeGoogleOAuth = async (
      startPath: '/api/auth/google/start' | '/api/auth/google/link/start',
      code: string,
      opts: { sessionCookie?: string; email?: string; name?: string } = {},
    ) => {
      const start = await app.inject({
        method: 'POST',
        url: startPath,
        headers: {
          origin: ORIGIN,
          ...(opts.sessionCookie ? { cookie: opts.sessionCookie } : {}),
        },
        payload: { return_to: '/' },
      });
      expect(start.statusCode).toBe(200);
      const loginCookie = extractCookie(start.headers['set-cookie'], '__Host-stars_login')!;
      const authUrl = new URL(start.json().url);
      authUrl.searchParams.set('code', code);
      if (opts.email) {
        authUrl.searchParams.set('email', opts.email);
        authUrl.searchParams.set('verified', 'true');
      }
      if (opts.name) authUrl.searchParams.set('name', opts.name);
      const cookieHeader = opts.sessionCookie ? `${loginCookie}; ${opts.sessionCookie}` : loginCookie;
      return app.inject({
        url: `${GOOGLE_CALLBACK_PATH}${authUrl.search}`,
        headers: { cookie: cookieHeader },
      });
    };

    try {
      // 1. Fresh Google sign-in creates account with profile info and no password
      const gSignIn = await completeGoogleOAuth('/api/auth/google/start', 'google-sub-1', {
        email: 'stargazer@gmail.com',
        name: 'Stargazer Ada',
      });
      expect(gSignIn.statusCode).toBe(303);
      expect(gSignIn.headers.location).toBe('/');
      const gCookie = extractCookie(gSignIn.headers['set-cookie'], '__Host-stars_session')!;

      const gMe = (await app.inject({ url: '/api/account/me', headers: { cookie: gCookie } })).json();
      expect(gMe.profile).toMatchObject({
        email: 'stargazer@gmail.com',
        display_name: 'Stargazer Ada',
        has_password: false,
        providers: ['google'],
      });

      // Cannot unlink Google while no password is set
      const blockedUnlink = await app.inject({
        method: 'DELETE',
        url: '/api/auth/google/link',
        headers: { origin: ORIGIN, cookie: gCookie },
      });
      expect(blockedUnlink.statusCode).toBe(409);
      expect(blockedUnlink.json().error.code).toBe('CANNOT_UNLINK_LAST_AUTH');

      // Set initial password (no current_password required when has_password=false)
      const setPwd = await app.inject({
        method: 'POST',
        url: '/api/account/password',
        headers: { origin: ORIGIN, cookie: gCookie },
        payload: { new_password: 'added-password-999' },
      });
      expect(setPwd.statusCode).toBe(204);

      // Now unlinking Google succeeds
      const okUnlink = await app.inject({
        method: 'DELETE',
        url: '/api/auth/google/link',
        headers: { origin: ORIGIN, cookie: gCookie },
      });
      expect(okUnlink.statusCode).toBe(200);
      expect(okUnlink.json().profile).toMatchObject({ has_password: true, providers: [] });

      // 2. Register an email account and link Google sub-2
      const emailReg = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'linker@example.com', password: 'linker-password-123' },
      });
      const emailCookie = extractCookie(emailReg.headers['set-cookie'], '__Host-stars_session')!;

      const linked = await completeGoogleOAuth('/api/auth/google/link/start', 'google-sub-2', {
        sessionCookie: emailCookie,
        name: 'Linked Observer',
      });
      expect(linked.statusCode).toBe(303);
      expect(linked.headers.location).toBe('/?link=ok');

      const linkedMe = (await app.inject({ url: '/api/account/me', headers: { cookie: emailCookie } })).json();
      expect(linkedMe.profile).toMatchObject({
        email: 'linker@example.com',
        display_name: 'Linked Observer',
        has_password: true,
        providers: ['google'],
      });

      // Linking same google-sub-2 to another account triggers conflict redirect
      const conflictLink = await completeGoogleOAuth('/api/auth/google/link/start', 'google-sub-2', {
        sessionCookie: gCookie,
      });
      expect(conflictLink.statusCode).toBe(303);
      expect(conflictLink.headers.location).toBe('/?link=conflict');
    } finally {
      await app.close();
    }
  });
});
