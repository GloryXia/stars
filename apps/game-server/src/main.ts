import { createDatabasePool, SeatNotFoundError } from '@stars/database';
import { createApp, type TrustProxyOption } from './app.js';
import { validateAdminOrigin } from './admin-origin.js';
import { PostgresSeatRepository } from './repository.js';
import { googleIdentityProvider, type GoogleIdentityProvider } from './google-oidc.js';
import { createMailerFromEnv } from './mailer.js';
import { createTurnstileFromEnv } from './turnstile.js';
import { PostgresWebAccounts } from './web-accounts.js';
import type { WebAuthOptions } from './web-auth.js';

function parseTrustProxy(raw: string | undefined, production: boolean, host: string): TrustProxyOption {
  const value = raw?.trim();
  if (!value) return production && ['127.0.0.1', '::1'].includes(host) ? 'loopback' : false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) {
    const maxHops = Number(value);
    return (_address: string, hop: number) => hop <= maxHops;
  }
  return value;
}

const host = process.env.HOST ?? '127.0.0.1';
const production = process.env.NODE_ENV === 'production';
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY, production, host);
const developmentAuth = process.env.DEV_AUTH_ENABLED === 'true';
const devToken = developmentAuth ? process.env.DEV_AUTH_TOKEN ?? '' : undefined;
if (developmentAuth && (production || !['127.0.0.1', '::1'].includes(host))) {
  throw new Error('Development auth requires a loopback binding outside production.');
}
if (devToken !== undefined && devToken.length < 32) throw new Error('Set DEV_AUTH_TOKEN to at least 32 characters.');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required. Run db:migrate first.');
const pool = createDatabasePool(process.env.DATABASE_URL);

const clientOrigins = (process.env.DEV_CLIENT_ORIGINS ?? '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);
for (const origin of clientOrigins) {
  const url = new URL(origin);
  if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('DEV_CLIENT_ORIGINS must contain exact HTTP(S) origins.');
  }
}

const { WEB_ORIGIN: rawWebOrigin, GOOGLE_OIDC_CLIENT_ID, GOOGLE_OIDC_CLIENT_SECRET } = process.env;
if (Boolean(GOOGLE_OIDC_CLIENT_ID) !== Boolean(GOOGLE_OIDC_CLIENT_SECRET)) {
  throw new Error('Set both GOOGLE_OIDC_CLIENT_ID and GOOGLE_OIDC_CLIENT_SECRET to enable Google sign-in.');
}
const hasGoogleConfig = Boolean(GOOGLE_OIDC_CLIENT_ID && GOOGLE_OIDC_CLIENT_SECRET);
const WEB_ORIGIN = rawWebOrigin?.trim() || (!production ? 'http://localhost:5173' : undefined);
if (!WEB_ORIGIN && (production || hasGoogleConfig || !developmentAuth)) {
  throw new Error('WEB_ORIGIN is required in production or when web accounts / Google sign-in are enabled.');
}

let webAuth: WebAuthOptions | undefined;
if (WEB_ORIGIN) {
  const origin = new URL(WEB_ORIGIN);
  const localHttp = !production && origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.origin !== WEB_ORIGIN || (origin.protocol !== 'https:' && !localHttp)) {
    throw new Error('WEB_ORIGIN must be an exact HTTPS origin, or an HTTP loopback origin outside production.');
  }
  await pool.query('SELECT 1 FROM web_sessions LIMIT 0');
  await pool.query('SELECT failed_attempts, locked_until FROM password_credentials LIMIT 0');
  await pool.query('SELECT account_id FROM email_verification_codes LIMIT 0');
  let google: GoogleIdentityProvider | undefined;
  if (hasGoogleConfig) {
    google = await googleIdentityProvider(WEB_ORIGIN, GOOGLE_OIDC_CLIENT_ID!, GOOGLE_OIDC_CLIENT_SECRET!);
  }
  const mailer = createMailerFromEnv(process.env);
  const turnstile = createTurnstileFromEnv(process.env, origin.hostname);
  const requireEmailVerification = process.env.EMAIL_VERIFICATION_REQUIRED !== 'false';
  if (production && requireEmailVerification && !mailer) {
    console.warn('No email provider configured (CLOUDFLARE_EMAIL_API_TOKEN, RESEND_API_KEY, or SMTP_HOST). Email registration verification codes will return 503 until configured.');
  } else if (production && !requireEmailVerification) {
    console.warn('EMAIL_VERIFICATION_REQUIRED=false (trial mode): email registrations will skip verification codes until re-enabled.');
  }
  const localAliases = !production && localHttp
    ? [
        `http://localhost:${origin.port || '80'}`,
        `http://127.0.0.1:${origin.port || '80'}`,
      ]
    : [];
  webAuth = {
    origin: WEB_ORIGIN,
    allowedOrigins: Array.from(new Set([WEB_ORIGIN, ...localAliases, ...clientOrigins])),
    accounts: new PostgresWebAccounts(pool),
    requireEmailVerification,
    ...(mailer ? { mailer } : {}),
    ...(turnstile ? { turnstile } : {}),
    ...(google ? { google } : {}),
  };
}

const adminOriginRaw = process.env.ADMIN_ORIGIN?.trim() || undefined;
let admin: { token: string; db: typeof pool; origin?: string } | undefined;
if (process.env.GAME_ADMIN_TOKEN) {
  if (production && !adminOriginRaw) {
    throw new Error('ADMIN_ORIGIN is required in production when GAME_ADMIN_TOKEN is enabled. Run `pnpm admin:gen-origin -- --domain=yourdomain.com` to generate a randomized subdomain.');
  }
  const validatedAdminOrigin = adminOriginRaw
    ? validateAdminOrigin(adminOriginRaw, { production, webOrigin: WEB_ORIGIN })
    : undefined;
  admin = {
    token: process.env.GAME_ADMIN_TOKEN,
    db: pool,
    ...(validatedAdminOrigin ? { origin: validatedAdminOrigin.origin } : {}),
  };
}
const { app, tick } = createApp({
  admin,
  configDb: pool,
  repository: new PostgresSeatRepository(pool),
  devToken,
  webAuth,
  logger: true,
  clientOrigins,
  trustProxy,
});
let timer: NodeJS.Timeout | undefined;
if (developmentAuth) {
  try {
    await tick();
    timer = setInterval(() => { void tick().catch(error => app.log.error(error, 'fixture worker tick failed')); }, 1000);
    timer.unref();
  } catch (error) {
    if (error instanceof SeatNotFoundError) app.log.warn('Development fixture seat is not seeded; run pnpm db:seed to enable background fixture ticks.');
    else throw error;
  }
}
app.addHook('onClose', async () => { clearInterval(timer); await pool.end(); });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close(); });
await app.listen({ host, port: Number(process.env.PORT ?? 3000) });
