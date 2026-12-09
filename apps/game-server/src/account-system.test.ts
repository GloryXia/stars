import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabasePool } from '@stars/database';
import { HUMAN_SCOPES } from '@stars/contracts';
import { acceptCommand, createCivilization } from '@stars/sim-core';
import { createApp } from './app.js';
import { GOOGLE_CALLBACK_PATH, type GoogleIdentityProvider } from './google-oidc.js';
import type { EmailSender, VerificationEmailPayload } from './mailer.js';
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
      '0005_email_verification_codes.sql',
      '0006_account_security_flows.sql',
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

  it('registers with email/password & full random spawn, enforces uniqueness, signs in, updates profile, changes password, and deletes account', async () => {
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
      expect(optionsRes.json()).toEqual({
        google: true,
        password: true,
        email_verification_required: false,
        development: false,
        resume: false,
      });

      // Weak password rejected
      const weak = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'pilot@example.com', password: 'short' },
      });
      expect(weak.statusCode).toBe(400);
      expect(weak.json().error.code).toBe('WEAK_PASSWORD');

      // Register with callsign and display name (any client-supplied birth_zone is ignored in favor of full-galaxy random spawn)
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
        has_password: true,
        providers: [],
      });
      expect(['spiral_arm', 'inner_frontier', 'outer_halo']).toContain(regBody.profile.birth_zone);
      const assignedBirthZone = regBody.profile.birth_zone;
      const sessionCookie = extractCookie(reg.headers['set-cookie'], '__Host-stars_session');
      expect(sessionCookie).toBeDefined();

      // Verify randomly sampled galactic radius falls inside the galactic disk and matches stored birth_zone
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
      expect(rGal).toBeGreaterThanOrEqual(1_500);
      expect(rGal).toBeLessThanOrEqual(49_000);
      const expectedZone = rGal < 14_000 ? 'inner_frontier' : rGal > 33_000 ? 'outer_halo' : 'spiral_arm';
      expect(assignedBirthZone).toBe(expectedZone);

      // Duplicate email (case-insensitive) rejected
      const dup = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'PILOT@EXAMPLE.COM', password: 'another-password-123' },
      });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('EMAIL_ALREADY_REGISTERED');

      // Update profile (birth_zone cannot be overridden by client)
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
        birth_zone: assignedBirthZone,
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
      const reEnvRow = await pool.query<{ r_gal: string }>(
        `SELECT state_snapshot #>> '{simulation,sector_env,r_gal_ly}' AS r_gal
         FROM civilization_generations WHERE seat_id = $1 AND civ_gen = 1`,
        [reBoot.context.seat_id],
      );
      const reR = Number(reEnvRow.rows[0]?.r_gal);
      expect(reR).toBeGreaterThanOrEqual(1_500);
      expect(reR).toBeLessThanOrEqual(49_000);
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
        action: { type: 'enqueue_construction', dimension: 'observatory' },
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
      expect(boot.view['self.telemetry'].active_construction?.dimension ?? boot.view['self.telemetry'].build_queue[0]?.dimension).toBe('observatory');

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

  it('sends 6-digit email verification codes, enforces cooldown/attempt lock/expiry, and verifies accounts on registration', async () => {
    let now = Date.now();
    const sent: VerificationEmailPayload[] = [];
    let shouldFailSend = false;
    const fakeMailer: EmailSender = {
      provider: 'resend',
      async sendVerificationCode(payload) {
        if (shouldFailSend) throw new Error('SMTP_TRANSIENT_FAILURE');
        sent.push(payload);
      },
    };

    const { app } = createApp({
      repository: new PostgresSeatRepository(pool),
      now: () => now,
      webAuth: {
        origin: ORIGIN,
        accounts: new PostgresWebAccounts(pool),
        mailer: fakeMailer,
        requireEmailVerification: true,
        rateLimit: false,
      },
    });

    try {
      expect((await app.inject('/api/auth/options')).json()).toEqual({
        google: false,
        password: true,
        email_verification_required: true,
        development: false,
        resume: false,
      });

      // Registering without code is rejected
      const missingCode = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com', password: 'secure-password-123' },
      });
      expect(missingCode.statusCode).toBe(400);
      expect(missingCode.json().error.code).toBe('VERIFICATION_CODE_REQUIRED');

      // Upstream mail send failure returns 503 and revokes code so immediate retry is allowed
      shouldFailSend = true;
      const failedSend = await app.inject({
        method: 'POST',
        url: '/api/auth/register/code',
        headers: { origin: ORIGIN },
        payload: { email: 'Verify@Example.com', locale: 'zh-CN' },
      });
      expect(failedSend.statusCode).toBe(503);
      expect(failedSend.json().error.code).toBe('EMAIL_SEND_FAILED');
      shouldFailSend = false;

      // Request code succeeds immediately after revoked failure
      const firstSend = await app.inject({
        method: 'POST',
        url: '/api/auth/register/code',
        headers: { origin: ORIGIN },
        payload: { email: 'Verify@Example.com', locale: 'zh-CN' },
      });
      expect(firstSend.statusCode).toBe(200);
      expect(firstSend.json()).toEqual({ sent: true, expires_in_s: 600, cooldown_s: 60, delivery: 'email' });
      expect(sent).toHaveLength(1);
      const firstCode = sent[0]!.code;
      expect(firstCode).toMatch(/^\d{6}$/);
      expect(sent[0]!.to).toBe('verify@example.com');

      // Cooldown enforced within 60 seconds
      now += 15_000;
      const tooFast = await app.inject({
        method: 'POST',
        url: '/api/auth/register/code',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com' },
      });
      expect(tooFast.statusCode).toBe(429);
      expect(tooFast.json().error.code).toBe('VERIFICATION_COOLDOWN');
      expect(tooFast.json().error.retry_after_s).toBe(45);

      // 5 wrong attempts lock the current code (verifying attempts persist across failed calls)
      const wrongCode = firstCode === '000000' ? '111111' : '000000';
      for (let i = 1; i <= 4; i++) {
        const bad = await app.inject({
          method: 'POST',
          url: '/api/auth/register',
          headers: { origin: ORIGIN },
          payload: { email: 'verify@example.com', password: 'secure-password-123', verification_code: wrongCode },
        });
        expect(bad.statusCode).toBe(400);
        expect(bad.json().error.code).toBe('INVALID_VERIFICATION_CODE');
      }
      const fifth = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com', password: 'secure-password-123', verification_code: wrongCode },
      });
      expect(fifth.statusCode).toBe(429);
      expect(fifth.json().error.code).toBe('VERIFICATION_CODE_LOCKED');

      // Even the correct first code is rejected once locked
      const lockedCorrect = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com', password: 'secure-password-123', verification_code: firstCode },
      });
      expect(lockedCorrect.statusCode).toBe(429);
      expect(lockedCorrect.json().error.code).toBe('VERIFICATION_CODE_LOCKED');

      // After cooldown, issue a second code and let it expire past 10 minutes
      now += 50_000;
      const secondSend = await app.inject({
        method: 'POST',
        url: '/api/auth/register/code',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com', locale: 'en' },
      });
      expect(secondSend.statusCode).toBe(200);
      const secondCode = sent[1]!.code;

      now += 601_000;
      const expired = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com', password: 'secure-password-123', verification_code: secondCode },
      });
      expect(expired.statusCode).toBe(400);
      expect(expired.json().error.code).toBe('VERIFICATION_CODE_EXPIRED');

      // Request a third code and complete verified registration
      const thirdSend = await app.inject({
        method: 'POST',
        url: '/api/auth/register/code',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com', locale: 'zh-CN' },
      });
      expect(thirdSend.statusCode).toBe(200);
      const thirdCode = sent[2]!.code;

      const regOk = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: {
          email: 'verify@example.com',
          password: 'secure-password-123',
          verification_code: thirdCode,
          callsign: 'Verified Cradle',
        },
      });
      expect(regOk.statusCode).toBe(201);
      expect(regOk.json().profile).toMatchObject({
        email: 'verify@example.com',
        email_verified: true,
        callsign: 'Verified Cradle',
        has_password: true,
      });

      // Subsequent code request for the registered email returns 409 EMAIL_ALREADY_REGISTERED
      now += 65_000;
      const dupCode = await app.inject({
        method: 'POST',
        url: '/api/auth/register/code',
        headers: { origin: ORIGIN },
        payload: { email: 'verify@example.com' },
      });
      expect(dupCode.statusCode).toBe(409);
      expect(dupCode.json().error.code).toBe('EMAIL_ALREADY_REGISTERED');
    } finally {
      await app.close();
    }
  });

  it('supports login lockout, password reset via email code, email change verification, multi-device logout-all, and trustProxy IP isolation', async () => {
    let now = Date.now();
    const sent: VerificationEmailPayload[] = [];
    const fakeMailer: EmailSender = {
      provider: 'resend',
      async sendVerificationCode(payload) {
        sent.push(payload);
      },
    };

    const { app } = createApp({
      repository: new PostgresSeatRepository(pool),
      now: () => now,
      trustProxy: true,
      webAuth: {
        origin: ORIGIN,
        accounts: new PostgresWebAccounts(pool),
        mailer: fakeMailer,
        requireEmailVerification: false,
        rateLimit: false,
      },
    });

    try {
      // Seed two accounts
      const regA = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN, 'user-agent': 'Device-A/1.0' },
        payload: { email: 'alpha@example.com', password: 'alpha-password-123' },
      });
      expect(regA.statusCode).toBe(201);
      const cookieA1 = extractCookie(regA.headers['set-cookie'], '__Host-stars_session')!;

      const regB = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        headers: { origin: ORIGIN },
        payload: { email: 'beta@example.com', password: 'beta-password-123' },
      });
      expect(regB.statusCode).toBe(201);
      const cookieB = extractCookie(regB.headers['set-cookie'], '__Host-stars_session')!;

      // Sign in on a second device for alpha
      const loginA2 = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: ORIGIN, 'user-agent': 'Device-B/2.0' },
        payload: { email: 'alpha@example.com', password: 'alpha-password-123' },
      });
      expect(loginA2.statusCode).toBe(200);
      const cookieA2 = extractCookie(loginA2.headers['set-cookie'], '__Host-stars_session')!;

      // Active sessions count = 2
      const sessionsBefore = await app.inject({ url: '/api/account/sessions', headers: { cookie: cookieA2 } });
      expect(sessionsBefore.statusCode).toBe(200);
      expect(sessionsBefore.json()).toEqual({ active_count: 2 });

      // Logout other devices only (include_current: false)
      const logoutOthers = await app.inject({
        method: 'POST',
        url: '/api/account/logout-all',
        headers: { origin: ORIGIN, cookie: cookieA2 },
        payload: { include_current: false },
      });
      expect(logoutOthers.statusCode).toBe(200);
      expect(logoutOthers.json()).toEqual({ revoked_count: 1, signed_out: false });
      expect((await app.inject({ url: '/api/account/me', headers: { cookie: cookieA1 } })).statusCode).toBe(401);
      expect((await app.inject({ url: '/api/account/me', headers: { cookie: cookieA2 } })).statusCode).toBe(200);

      // Email change: rejects unchanged and already-taken emails
      const unchanged = await app.inject({
        method: 'POST',
        url: '/api/account/email/code',
        headers: { origin: ORIGIN, cookie: cookieA2 },
        payload: { new_email: 'alpha@example.com' },
      });
      expect(unchanged.statusCode).toBe(409);
      expect(unchanged.json().error.code).toBe('EMAIL_UNCHANGED');

      const taken = await app.inject({
        method: 'POST',
        url: '/api/account/email/code',
        headers: { origin: ORIGIN, cookie: cookieA2 },
        payload: { new_email: 'beta@example.com' },
      });
      expect(taken.statusCode).toBe(409);
      expect(taken.json().error.code).toBe('EMAIL_ALREADY_REGISTERED');

      // Send email change code to alpha-new@example.com
      const changeCodeRes = await app.inject({
        method: 'POST',
        url: '/api/account/email/code',
        headers: { origin: ORIGIN, cookie: cookieA2 },
        payload: { new_email: 'alpha-new@example.com', locale: 'zh-CN' },
      });
      expect(changeCodeRes.statusCode).toBe(200);
      const changeEmailPayload = sent.at(-1)!;
      expect(changeEmailPayload.purpose).toBe('change_email');
      expect(changeEmailPayload.to).toBe('alpha-new@example.com');

      // Account B cannot hijack Account A's email change code
      const hijack = await app.inject({
        method: 'POST',
        url: '/api/account/email',
        headers: { origin: ORIGIN, cookie: cookieB },
        payload: {
          new_email: 'alpha-new@example.com',
          verification_code: changeEmailPayload.code,
          current_password: 'beta-password-123',
        },
      });
      expect(hijack.statusCode).toBe(400);
      expect(hijack.json().error.code).toBe('INVALID_VERIFICATION_CODE');

      // Account A requires current_password to confirm email change
      const missingPwd = await app.inject({
        method: 'POST',
        url: '/api/account/email',
        headers: { origin: ORIGIN, cookie: cookieA2 },
        payload: { new_email: 'alpha-new@example.com', verification_code: changeEmailPayload.code },
      });
      expect(missingPwd.statusCode).toBe(401);
      expect(missingPwd.json().error.code).toBe('INVALID_CURRENT_PASSWORD');

      // Account A confirms email change cleanly
      const confirmChange = await app.inject({
        method: 'POST',
        url: '/api/account/email',
        headers: { origin: ORIGIN, cookie: cookieA2 },
        payload: {
          new_email: 'alpha-new@example.com',
          verification_code: changeEmailPayload.code,
          current_password: 'alpha-password-123',
        },
      });
      expect(confirmChange.statusCode).toBe(200);
      expect(confirmChange.json().profile).toMatchObject({
        email: 'alpha-new@example.com',
        email_verified: true,
      });

      // Login lockout after 5 consecutive failed passwords
      for (let i = 1; i <= 4; i++) {
        const fail = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          headers: { origin: ORIGIN },
          payload: { email: 'alpha-new@example.com', password: 'wrong-password' },
        });
        expect(fail.statusCode).toBe(401);
        expect(fail.json().error.code).toBe('INVALID_CREDENTIALS');
      }
      const fifthFail = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: ORIGIN },
        payload: { email: 'alpha-new@example.com', password: 'wrong-password' },
      });
      expect(fifthFail.statusCode).toBe(429);
      expect(fifthFail.json().error.code).toBe('ACCOUNT_LOCKED');
      expect(fifthFail.json().error.retry_after_s).toBe(900);

      // Even correct password is blocked while locked
      const blockedCorrect = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: ORIGIN },
        payload: { email: 'alpha-new@example.com', password: 'alpha-password-123' },
      });
      expect(blockedCorrect.statusCode).toBe(429);
      expect(blockedCorrect.json().error.code).toBe('ACCOUNT_LOCKED');

      // Anti-enumeration on forgot password: unknown email returns uniform 200 without sending email
      const countBeforeGhost = sent.length;
      const ghostReset = await app.inject({
        method: 'POST',
        url: '/api/auth/password/reset/code',
        headers: { origin: ORIGIN },
        payload: { email: 'nonexistent@example.com', locale: 'en' },
      });
      expect(ghostReset.statusCode).toBe(200);
      expect(sent.length).toBe(countBeforeGhost);

      // Request real password reset code for alpha-new@example.com
      const resetCodeRes = await app.inject({
        method: 'POST',
        url: '/api/auth/password/reset/code',
        headers: { origin: ORIGIN },
        payload: { email: 'alpha-new@example.com', locale: 'en' },
      });
      expect(resetCodeRes.statusCode).toBe(200);
      const resetPayload = sent.at(-1)!;
      expect(resetPayload.purpose).toBe('reset_password');

      // Reset password clears lockout and revokes all existing sessions (including cookieA2)
      const resetOk = await app.inject({
        method: 'POST',
        url: '/api/auth/password/reset',
        headers: { origin: ORIGIN },
        payload: {
          email: 'alpha-new@example.com',
          verification_code: resetPayload.code,
          new_password: 'alpha-reset-password-456',
        },
      });
      expect(resetOk.statusCode).toBe(204);
      expect((await app.inject({ url: '/api/account/me', headers: { cookie: cookieA2 } })).statusCode).toBe(401);

      // Sign in with new password succeeds immediately (lockout cleared)
      const loginAfterReset = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { origin: ORIGIN },
        payload: { email: 'alpha-new@example.com', password: 'alpha-reset-password-456' },
      });
      expect(loginAfterReset.statusCode).toBe(200);
      const cookieA3 = extractCookie(loginAfterReset.headers['set-cookie'], '__Host-stars_session')!;

      // Logout ALL devices (default include_current: true) invalidates current session too
      const logoutAll = await app.inject({
        method: 'POST',
        url: '/api/account/logout-all',
        headers: { origin: ORIGIN, cookie: cookieA3 },
        payload: { include_current: true },
      });
      expect(logoutAll.statusCode).toBe(200);
      expect(logoutAll.json()).toEqual({ revoked_count: 1, signed_out: true });
      expect((await app.inject({ url: '/api/account/me', headers: { cookie: cookieA3 } })).statusCode).toBe(401);
    } finally {
      await app.close();
    }

    // Verify trustProxy isolates per-IP rate limits using X-Forwarded-For
    const { app: proxyApp } = createApp({
      repository: new PostgresSeatRepository(pool),
      now: () => now,
      trustProxy: true,
      webAuth: {
        origin: ORIGIN,
        accounts: new PostgresWebAccounts(pool),
        mailer: fakeMailer,
        requireEmailVerification: true,
        rateLimit: true,
      },
    });
    try {
      for (let i = 0; i < 10; i++) {
        const res = await proxyApp.inject({
          method: 'POST',
          url: '/api/auth/password/reset/code',
          headers: { origin: ORIGIN, 'x-forwarded-for': '203.0.113.10' },
          payload: { email: `ghost-${i}@example.com` },
        });
        expect(res.statusCode).toBe(200);
      }
      // 11th request from same forwarded IP hits 429
      const blockedIp = await proxyApp.inject({
        method: 'POST',
        url: '/api/auth/password/reset/code',
        headers: { origin: ORIGIN, 'x-forwarded-for': '203.0.113.10' },
        payload: { email: 'ghost-overflow@example.com' },
      });
      expect(blockedIp.statusCode).toBe(429);

      // Request from a distinct forwarded IP succeeds cleanly
      const otherIp = await proxyApp.inject({
        method: 'POST',
        url: '/api/auth/password/reset/code',
        headers: { origin: ORIGIN, 'x-forwarded-for': '198.51.100.22' },
        payload: { email: 'ghost-other@example.com' },
      });
      expect(otherIp.statusCode).toBe(200);
    } finally {
      await proxyApp.close();
    }
  });
});
