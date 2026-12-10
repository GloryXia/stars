import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  changePasswordSchema,
  confirmEmailChangeSchema,
  deleteAccountSchema,
  googleStartSchema,
  localSeatImportSchema,
  loginAccountSchema,
  logoutAllSchema,
  registerAccountSchema,
  requestEmailChangeCodeSchema,
  requestPasswordResetCodeSchema,
  requestRegisterCodeSchema,
  resetPasswordSchema,
  updateProfileSchema,
  type BirthZone,
  type LocalSeatImport,
  type SeatContext,
} from '@stars/contracts';
import { createCivilization, migrateLegacySnapshotToV12, projectSeat, restoreSimulation } from '@stars/sim-core';
import { GOOGLE_CALLBACK_PATH, type GoogleIdentityProvider, type GoogleIdentityProfile } from './google-oidc.js';
import type { EmailSender } from './mailer.js';
import type { SeatRepository, StoredState } from './repository.js';
import { verifyTurnstileToken, type TurnstileConfig } from './turnstile.js';
import { AccountError, type WebAccounts, type WebPlayer } from './web-accounts.js';

export interface WebAuthOptions {
  origin: string;
  allowedOrigins?: string[];
  accounts: WebAccounts;
  google?: GoogleIdentityProvider;
  mailer?: EmailSender;
  turnstile?: TurnstileConfig;
  requireEmailVerification?: boolean;
  rateLimit?: boolean;
}

const LOGIN_AGE = 600;
const VERIFICATION_CODE_TTL_S = 600;
const VERIFICATION_COOLDOWN_S = 60;
const SESSION_AGE = 7 * 24 * 60 * 60;
const REMEMBER_SESSION_AGE = 30 * 24 * 60 * 60;
const MAX_LOCAL_SEAT_AGE_MS = 5 * 365 * 24 * 60 * 60 * 1000;
const MAX_LOCAL_SEAT_FUTURE_MS = 60_000;

const secret = () => randomBytes(32).toString('base64url');
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

function cookieHash(request: FastifyRequest, name: string) {
  const values = (request.headers.cookie ?? '')
    .split(';')
    .map(item => item.trim())
    .filter(item => item.startsWith(`${name}=`));
  const value = values[0]?.slice(name.length + 1);
  return values.length === 1 && value && /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : undefined;
}

function sanitizeReturnTo(value: string | undefined): string {
  if (!value) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || /[\r\n\0]/.test(value)) return '/';
  return value;
}

function appendQueryFlag(target: string, key: string, value: string): string {
  const url = new URL(target, 'https://stars.invalid');
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function prepareImportedLocalSeat(
  localSeat: LocalSeatImport,
  targetContext: SeatContext,
  nowMs: number,
  minViewVersion = 0,
): StoredState {
  let state: ReturnType<typeof restoreSimulation>;
  try {
    state = migrateLegacySnapshotToV12(localSeat.simulation).state;
  } catch {
    throw new AccountError('INVALID_LOCAL_SEAT', 400);
  }
  if (!Number.isFinite(localSeat.anchor_real_ms)) {
    throw new AccountError('INVALID_LOCAL_SEAT', 400);
  }
  const minAnchor = nowMs - MAX_LOCAL_SEAT_AGE_MS;
  const maxAnchor = nowMs + MAX_LOCAL_SEAT_FUTURE_MS;
  const anchor_real_ms = Math.min(maxAnchor, Math.max(minAnchor, localSeat.anchor_real_ms));
  state.context = { ...targetContext };
  if (state.species) {
    const oldSpeciesId = state.species.species_id;
    const nextSpeciesId = [targetContext.epoch_id, targetContext.seat_id, targetContext.civ_gen].join('/');
    state.species = { ...state.species, species_id: nextSpeciesId };
    for (const node of state.nodes) {
      if (node.founding_species_id === oldSpeciesId) {
        node.founding_species_id = nextSpeciesId;
      }
    }
  }
  if (state.view_version < minViewVersion) {
    state.view_version = minViewVersion;
  }
  try {
    state = restoreSimulation(state);
  } catch {
    throw new AccountError('INVALID_LOCAL_SEAT', 400);
  }
  return { simulation: state, anchor_real_ms };
}

class SlidingRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  constructor(private readonly windowMs: number, private readonly maxHits: number) {}

  allow(key: string, nowMs: number): boolean {
    const cutoff = nowMs - this.windowMs;
    const list = (this.buckets.get(key) ?? []).filter(ts => ts > cutoff);
    if (list.length >= this.maxHits) {
      this.buckets.set(key, list);
      return false;
    }
    list.push(nowMs);
    this.buckets.set(key, list);
    if (this.buckets.size > 2_000) {
      for (const [k, v] of this.buckets) {
        if (v.length === 0 || v[v.length - 1]! <= cutoff) this.buckets.delete(k);
      }
    }
    return true;
  }
}

export function registerWebAuth(
  app: FastifyInstance,
  options: WebAuthOptions,
  now: () => number,
  repository: SeatRepository,
) {
  const { origin, accounts, google, mailer, turnstile } = options;
  const emailVerificationRequired = options.requireEmailVerification ?? Boolean(mailer);
  const allowedOrigins = new Set([origin, ...(options.allowedOrigins ?? [])]);
  const secure = new URL(origin).protocol === 'https:';
  const loginCookie = secure ? '__Host-stars_login' : 'stars_login';
  const sessionCookie = secure ? '__Host-stars_session' : 'stars_session';
  const encodeCookie = (name: string, value: string, age: number) =>
    `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const limiter = options.rateLimit === false ? undefined : new SlidingRateLimiter(60_000, 25);
  const codeLimiter = options.rateLimit === false ? undefined : new SlidingRateLimiter(10 * 60_000, 10);

  const isOriginAllowed = (requestOrigin: string | undefined) => !!requestOrigin && allowedOrigins.has(requestOrigin);

  const initializeCivilization = (context: SeatContext, birthZone: BirthZone, localSeat?: LocalSeatImport): StoredState => {
    if (localSeat) {
      return prepareImportedLocalSeat(localSeat, context, now());
    }
    return { simulation: createCivilization({ context, birthZone, catalogMode: 'sector' }), anchor_real_ms: now() };
  };

  app.post('/api/auth/register/code', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    if (codeLimiter && !codeLimiter.allow(`register-code:${request.ip}`, now())) {
      return reply.code(429).send({ error: { code: 'TOO_MANY_REQUESTS' } });
    }
    const parsed = requestRegisterCodeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    if (turnstile) {
      const check = await verifyTurnstileToken(turnstile, parsed.data.turnstile_token, 'register_code', request.ip);
      if (!check.ok) return reply.code(403).send({ error: { code: check.code ?? 'TURNSTILE_FAILED' } });
    }
    if (!mailer) {
      return reply.code(503).send({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE' } });
    }
    const currentNow = new Date(now());
    const expiresAt = new Date(currentNow.getTime() + VERIFICATION_CODE_TTL_S * 1000);
    const issued = await accounts.issueRegistrationCode({
      email: parsed.data.email,
      now: currentNow,
      expiresAt,
      cooldownMs: VERIFICATION_COOLDOWN_S * 1000,
    });
    try {
      await mailer.sendVerificationCode({
        to: parsed.data.email,
        code: issued.code,
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_S / 60),
        locale: parsed.data.locale ?? 'zh-CN',
        purpose: 'register',
      });
    } catch (error) {
      await accounts.revokeVerificationCode(issued.verificationId).catch(() => {});
      request.log.error(error, 'failed to deliver registration verification code');
      return reply.code(503).send({ error: { code: 'EMAIL_SEND_FAILED' } });
    }
    return {
      sent: true,
      expires_in_s: VERIFICATION_CODE_TTL_S,
      cooldown_s: VERIFICATION_COOLDOWN_S,
      delivery: mailer.provider === 'console' ? 'console' : 'email',
    };
  });

  app.post('/api/auth/password/reset/code', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    if (codeLimiter && !codeLimiter.allow(`reset-code:${request.ip}`, now())) {
      return reply.code(429).send({ error: { code: 'TOO_MANY_REQUESTS' } });
    }
    const parsed = requestPasswordResetCodeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    if (turnstile) {
      const check = await verifyTurnstileToken(turnstile, parsed.data.turnstile_token, 'reset_code', request.ip);
      if (!check.ok) return reply.code(403).send({ error: { code: check.code ?? 'TURNSTILE_FAILED' } });
    }
    if (!mailer) {
      return reply.code(503).send({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE' } });
    }
    const currentNow = new Date(now());
    const expiresAt = new Date(currentNow.getTime() + VERIFICATION_CODE_TTL_S * 1000);
    const issued = await accounts.issuePasswordResetCode({
      email: parsed.data.email,
      now: currentNow,
      expiresAt,
      cooldownMs: VERIFICATION_COOLDOWN_S * 1000,
    });
    if (issued) {
      try {
        await mailer.sendVerificationCode({
          to: parsed.data.email,
          code: issued.code,
          expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_S / 60),
          locale: parsed.data.locale ?? 'zh-CN',
          purpose: 'reset_password',
        });
      } catch (error) {
        await accounts.revokeVerificationCode(issued.verificationId).catch(() => {});
        request.log.error(error, 'failed to deliver password reset verification code');
        return reply.code(503).send({ error: { code: 'EMAIL_SEND_FAILED' } });
      }
    }
    // Always return uniform success to avoid leaking whether an email is registered.
    return {
      sent: true,
      expires_in_s: VERIFICATION_CODE_TTL_S,
      cooldown_s: VERIFICATION_COOLDOWN_S,
      delivery: mailer.provider === 'console' ? 'console' : 'email',
    };
  });

  app.post('/api/auth/password/reset', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    if (limiter && !limiter.allow(`reset:${request.ip}`, now())) {
      return reply.code(429).send({ error: { code: 'TOO_MANY_REQUESTS' } });
    }
    const parsed = resetPasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      const code = parsed.error.issues.some(i => i.path[0] === 'new_password')
        ? 'WEAK_PASSWORD'
        : parsed.error.issues.some(i => i.path[0] === 'verification_code')
          ? 'INVALID_VERIFICATION_CODE'
          : 'INVALID_REQUEST';
      return reply.code(400).send({ error: { code } });
    }
    await accounts.resetPasswordWithCode({
      email: parsed.data.email,
      verificationCode: parsed.data.verification_code,
      newPassword: parsed.data.new_password,
      now: new Date(now()),
    });
    return reply.header('Set-Cookie', encodeCookie(sessionCookie, '', 0)).code(204).send();
  });

  app.post('/api/auth/register', { bodyLimit: 512_000 }, async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    if (limiter && !limiter.allow(`register:${request.ip}`, now())) {
      return reply.code(429).send({ error: { code: 'TOO_MANY_REQUESTS' } });
    }
    const parsed = registerAccountSchema.safeParse(request.body);
    if (!parsed.success) {
      const code = parsed.error.issues.some(i => i.path[0] === 'password')
        ? 'WEAK_PASSWORD'
        : parsed.error.issues.some(i => i.path[0] === 'verification_code')
          ? 'INVALID_VERIFICATION_CODE'
          : 'INVALID_REQUEST';
      return reply.code(400).send({ error: { code } });
    }
    const data = parsed.data;
    const token = secret();
    const age = data.remember === false ? SESSION_AGE : REMEMBER_SESSION_AGE;
    const created = await accounts.registerWithPassword({
      email: data.email,
      password: data.password,
      verificationCode: data.verification_code,
      requireEmailVerification: emailVerificationRequired,
      now: new Date(now()),
      userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined,
      displayName: data.display_name,
      callsign: data.callsign,
      birthZone: 'spiral_arm',
      tokenHash: digest(token),
      previousTokenHash: cookieHash(request, sessionCookie),
      expiresAt: new Date(now() + age * 1000),
      initialize: (context, birthZone) => initializeCivilization(context, birthZone, data.local_seat),
    });
    reply.header('Set-Cookie', encodeCookie(sessionCookie, token, age));
    return reply.code(201).send({ profile: created.profile, context: created.context });
  });

  app.post('/api/auth/login', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    if (limiter && !limiter.allow(`login:${request.ip}`, now())) {
      return reply.code(429).send({ error: { code: 'TOO_MANY_REQUESTS' } });
    }
    const parsed = loginAccountSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    const data = parsed.data;
    const token = secret();
    const age = data.remember ? REMEMBER_SESSION_AGE : SESSION_AGE;
    const result = await accounts.loginWithPassword({
      email: data.email,
      password: data.password,
      now: new Date(now()),
      userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined,
      tokenHash: digest(token),
      previousTokenHash: cookieHash(request, sessionCookie),
      expiresAt: new Date(now() + age * 1000),
      initialize: (context, birthZone) => initializeCivilization(context, birthZone),
    });
    reply.header('Set-Cookie', encodeCookie(sessionCookie, token, age));
    return { profile: result.profile, context: result.context };
  });

  if (google) {
    app.post('/api/auth/google/start', async (request, reply) => {
      if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
      const parsed = googleStartSchema.safeParse(request.body ?? undefined);
      const returnTo = parsed.success ? sanitizeReturnTo(parsed.data?.return_to) : '/';
      const token = secret();
      const attempt = { state: secret(), nonce: secret(), verifier: secret(), intent: 'signin' as const, returnTo };
      const url = await google.authorizationUrl(attempt);
      await accounts.beginLogin(digest(token), attempt, new Date(now() + LOGIN_AGE * 1000));
      reply.header('Set-Cookie', encodeCookie(loginCookie, token, LOGIN_AGE));
      return { url: url.href };
    });

    app.post('/api/auth/google/link/start', async (request, reply) => {
      if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
      const player = request.getDecorator<WebPlayer>('player');
      const parsed = googleStartSchema.safeParse(request.body ?? undefined);
      const returnTo = parsed.success ? sanitizeReturnTo(parsed.data?.return_to) : '/';
      const token = secret();
      const attempt = {
        state: secret(),
        nonce: secret(),
        verifier: secret(),
        intent: 'link' as const,
        linkAccountId: player.accountId,
        returnTo,
      };
      const url = await google.authorizationUrl(attempt);
      await accounts.beginLogin(digest(token), attempt, new Date(now() + LOGIN_AGE * 1000));
      reply.header('Set-Cookie', encodeCookie(loginCookie, token, LOGIN_AGE));
      return { url: url.href };
    });

    app.delete('/api/auth/google/link', async (request, reply) => {
      if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
      const player = request.getDecorator<WebPlayer>('player');
      const profile = await accounts.unlinkGoogle(player.accountId);
      return { profile };
    });

    app.get(GOOGLE_CALLBACK_PATH, async (request, reply) => {
      reply.header('Referrer-Policy', 'no-referrer');
      const tokenHash = cookieHash(request, loginCookie);
      const query = new URLSearchParams(request.url.split('?').slice(1).join('?'));
      const states = query.getAll('state');
      if (!tokenHash || states.length !== 1) return reply.redirect('/?login=failed', 303);
      const attempt = await accounts.consumeLogin(tokenHash, states[0]!);
      if (!attempt) return reply.redirect('/?login=failed', 303);
      const clear = encodeCookie(loginCookie, '', 0);
      reply.header('Set-Cookie', clear);
      const returnTo = sanitizeReturnTo(attempt.returnTo);
      let googleProfile: GoogleIdentityProfile;
      try {
        if (google.verifyCallbackProfile) {
          googleProfile = await google.verifyCallbackProfile(query, attempt);
        } else {
          googleProfile = { subject: await google.verifyCallback(query, attempt) };
        }
      } catch {
        return reply.redirect(appendQueryFlag(returnTo, 'login', 'failed'), 303);
      }

      if (attempt.intent === 'link' && attempt.linkAccountId) {
        const currentHash = cookieHash(request, sessionCookie);
        const currentPlayer = currentHash ? await accounts.player(currentHash) : undefined;
        if (!currentPlayer || currentPlayer.accountId !== attempt.linkAccountId) {
          return reply.redirect(appendQueryFlag(returnTo, 'link', 'failed'), 303);
        }
        try {
          await accounts.linkGoogle({
            accountId: attempt.linkAccountId,
            subject: googleProfile.subject,
            googleProfile,
          });
        } catch (error) {
          const reason = error instanceof AccountError && error.code === 'GOOGLE_ALREADY_LINKED' ? 'conflict' : 'failed';
          return reply.redirect(appendQueryFlag(returnTo, 'link', reason), 303);
        }
        return reply.redirect(appendQueryFlag(returnTo, 'link', 'ok'), 303);
      }

      const token = secret();
      await accounts.signIn({
        subject: googleProfile.subject,
        googleProfile,
        tokenHash: digest(token),
        previousTokenHash: cookieHash(request, sessionCookie),
        expiresAt: new Date(now() + SESSION_AGE * 1000),
        initialize: (context, birthZone) => initializeCivilization(context, birthZone),
      });
      reply.removeHeader('Set-Cookie');
      return reply.header('Set-Cookie', [clear, encodeCookie(sessionCookie, token, SESSION_AGE)]).redirect(returnTo, 303);
    });
  }

  app.post('/api/auth/logout', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const tokenHash = cookieHash(request, sessionCookie);
    if (tokenHash) await accounts.signOut(tokenHash);
    return reply.header('Set-Cookie', encodeCookie(sessionCookie, '', 0)).code(204).send();
  });

  app.get('/api/account/me', async (request, reply) => {
    const player = request.getDecorator<WebPlayer>('player');
    const profile = await accounts.getProfile(player.accountId);
    if (!profile) return reply.code(404).send({ error: { code: 'ACCOUNT_NOT_FOUND' } });
    return { profile, context: player.context };
  });

  app.patch('/api/account/profile', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const parsed = updateProfileSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    const player = request.getDecorator<WebPlayer>('player');
    const profile = await accounts.updateProfile(player.accountId, parsed.data);
    return { profile };
  });

  app.post('/api/account/password', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const parsed = changePasswordSchema.safeParse(request.body);
    if (!parsed.success) {
      const code = parsed.error.issues.some(i => i.path[0] === 'new_password') ? 'WEAK_PASSWORD' : 'INVALID_REQUEST';
      return reply.code(400).send({ error: { code } });
    }
    const player = request.getDecorator<WebPlayer>('player');
    await accounts.changePassword({
      accountId: player.accountId,
      currentPassword: parsed.data.current_password,
      newPassword: parsed.data.new_password,
      keepTokenHash: cookieHash(request, sessionCookie),
    });
    return reply.code(204).send();
  });

  app.post('/api/account/import-local', { bodyLimit: 512_000 }, async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const parsed = localSeatImportSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_LOCAL_SEAT' } });
    const player = request.getDecorator<WebPlayer>('player');
    const result = await repository.transaction(
      { epoch_id: player.context.epoch_id, seat_id: player.context.seat_id },
      player.accountId,
      async tx => {
        const prev = tx.snapshot as Partial<StoredState> | undefined;
        let currentVersion = 0;
        if (prev?.simulation && typeof prev.simulation === 'object' && 'view_version' in prev.simulation) {
          const v = Number((prev.simulation as { view_version?: unknown }).view_version);
          if (Number.isFinite(v) && v >= 0) currentVersion = v;
        }
        const imported = prepareImportedLocalSeat(parsed.data, tx.context, now(), currentVersion + 1);
        const state = imported.simulation as ReturnType<typeof restoreSimulation>;
        const survey = await tx.surveyRelease?.();
        const mechanics = (await tx.mechanicsRelease?.())?.catalog;
        const view = projectSeat(state, survey, mechanics);
        await tx.save(imported, view);
        return { context: tx.context, view };
      },
    );
    return result;
  });

  app.post('/api/account/email/code', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    if (codeLimiter && !codeLimiter.allow(`email-change-code:${request.ip}`, now())) {
      return reply.code(429).send({ error: { code: 'TOO_MANY_REQUESTS' } });
    }
    const parsed = requestEmailChangeCodeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    if (!mailer) {
      return reply.code(503).send({ error: { code: 'EMAIL_DELIVERY_UNAVAILABLE' } });
    }
    const player = request.getDecorator<WebPlayer>('player');
    const currentNow = new Date(now());
    const expiresAt = new Date(currentNow.getTime() + VERIFICATION_CODE_TTL_S * 1000);
    const issued = await accounts.issueEmailChangeCode({
      accountId: player.accountId,
      newEmail: parsed.data.new_email,
      now: currentNow,
      expiresAt,
      cooldownMs: VERIFICATION_COOLDOWN_S * 1000,
    });
    try {
      await mailer.sendVerificationCode({
        to: parsed.data.new_email,
        code: issued.code,
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_S / 60),
        locale: parsed.data.locale ?? 'zh-CN',
        purpose: 'change_email',
      });
    } catch (error) {
      await accounts.revokeVerificationCode(issued.verificationId).catch(() => {});
      request.log.error(error, 'failed to deliver email change verification code');
      return reply.code(503).send({ error: { code: 'EMAIL_SEND_FAILED' } });
    }
    return {
      sent: true,
      expires_in_s: VERIFICATION_CODE_TTL_S,
      cooldown_s: VERIFICATION_COOLDOWN_S,
      delivery: mailer.provider === 'console' ? 'console' : 'email',
    };
  });

  app.post('/api/account/email', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const parsed = confirmEmailChangeSchema.safeParse(request.body);
    if (!parsed.success) {
      const code = parsed.error.issues.some(i => i.path[0] === 'verification_code')
        ? 'INVALID_VERIFICATION_CODE'
        : 'INVALID_REQUEST';
      return reply.code(400).send({ error: { code } });
    }
    const player = request.getDecorator<WebPlayer>('player');
    const profile = await accounts.confirmEmailChange({
      accountId: player.accountId,
      newEmail: parsed.data.new_email,
      verificationCode: parsed.data.verification_code,
      currentPassword: parsed.data.current_password,
      now: new Date(now()),
    });
    return { profile };
  });

  app.get('/api/account/sessions', async (request) => {
    const player = request.getDecorator<WebPlayer>('player');
    const activeCount = await accounts.activeSessionCount(player.accountId, new Date(now()));
    return { active_count: activeCount };
  });

  app.post('/api/account/logout-all', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const parsed = logoutAllSchema.safeParse(request.body ?? undefined);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    const includeCurrent = parsed.data?.include_current !== false;
    const player = request.getDecorator<WebPlayer>('player');
    const currentHash = cookieHash(request, sessionCookie);
    const revokedCount = await accounts.revokeAllSessions(
      player.accountId,
      includeCurrent ? undefined : currentHash,
    );
    if (includeCurrent) {
      reply.header('Set-Cookie', encodeCookie(sessionCookie, '', 0));
    }
    return { revoked_count: revokedCount, signed_out: includeCurrent };
  });

  app.post('/api/account/delete', async (request, reply) => {
    if (!isOriginAllowed(request.headers.origin)) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const parsed = deleteAccountSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'INVALID_REQUEST' } });
    const player = request.getDecorator<WebPlayer>('player');
    await accounts.deleteAccount(player.accountId, parsed.data.password);
    return reply.header('Set-Cookie', encodeCookie(sessionCookie, '', 0)).code(204).send();
  });

  return {
    googleEnabled: !!google,
    passwordEnabled: true,
    emailVerificationRequired,
    turnstileSiteKey: turnstile?.siteKey,
    isOriginAllowed,
    canResume: (request: FastifyRequest) => !!cookieHash(request, sessionCookie),
    player(request: FastifyRequest) {
      const hash = cookieHash(request, sessionCookie);
      return hash ? accounts.player(hash) : undefined;
    },
    profile(accountId: string) {
      return accounts.getProfile(accountId);
    },
  };
}
