import { createDatabasePool, SeatNotFoundError } from '@stars/database';
import { createApp } from './app.js';
import { PostgresSeatRepository } from './repository.js';
import { googleIdentityProvider } from './google-oidc.js';
import { PostgresWebAccounts } from './web-accounts.js';
import type { WebAuthOptions } from './web-auth.js';

const host=process.env.HOST??'127.0.0.1';
const production = process.env.NODE_ENV === 'production';
const developmentAuth = process.env.DEV_AUTH_ENABLED === 'true';
const devToken = developmentAuth ? process.env.DEV_AUTH_TOKEN ?? '' : undefined;
if (developmentAuth && (production || !['127.0.0.1', '::1'].includes(host))) {
  throw new Error('Development auth requires a loopback binding outside production.');
}
if (devToken !== undefined && devToken.length < 32) throw new Error('Set DEV_AUTH_TOKEN to at least 32 characters.');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required. Run db:migrate first.');
const pool = createDatabasePool(process.env.DATABASE_URL);

const { WEB_ORIGIN, GOOGLE_OIDC_CLIENT_ID, GOOGLE_OIDC_CLIENT_SECRET } = process.env;
let webAuth: WebAuthOptions | undefined;
if (WEB_ORIGIN || GOOGLE_OIDC_CLIENT_ID || GOOGLE_OIDC_CLIENT_SECRET || !developmentAuth) {
  if (!WEB_ORIGIN || !GOOGLE_OIDC_CLIENT_ID || !GOOGLE_OIDC_CLIENT_SECRET) {
    throw new Error('Set WEB_ORIGIN, GOOGLE_OIDC_CLIENT_ID and GOOGLE_OIDC_CLIENT_SECRET to enable Google sign-in.');
  }
  const origin = new URL(WEB_ORIGIN);
  const localHttp = !production && origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.origin !== WEB_ORIGIN || origin.protocol !== 'https:' && !localHttp) {
    throw new Error('WEB_ORIGIN must be an exact HTTPS origin, or an HTTP loopback origin outside production.');
  }
  await pool.query('SELECT 1 FROM web_sessions LIMIT 0');
  webAuth = {
    origin: WEB_ORIGIN, accounts: new PostgresWebAccounts(pool),
    google: await googleIdentityProvider(WEB_ORIGIN, GOOGLE_OIDC_CLIENT_ID, GOOGLE_OIDC_CLIENT_SECRET),
  };
}
const clientOrigins=(process.env.DEV_CLIENT_ORIGINS??'').split(',').map(origin=>origin.trim()).filter(Boolean);
for(const origin of clientOrigins){const url=new URL(origin);if(url.origin!==origin||!['http:','https:'].includes(url.protocol))throw new Error('DEV_CLIENT_ORIGINS must contain exact HTTP(S) origins.');}
const admin=process.env.GAME_ADMIN_TOKEN ? {token:process.env.GAME_ADMIN_TOKEN,db:pool} : undefined;
const {app,tick}=createApp({admin,repository:new PostgresSeatRepository(pool),devToken,webAuth,logger:true,clientOrigins});
let timer: NodeJS.Timeout | undefined;
if (developmentAuth) {
  try {
    await tick();
    timer=setInterval(()=>{void tick().catch(error=>app.log.error(error,'fixture worker tick failed'));},1000);
    timer.unref();
  } catch (error) {
    if (error instanceof SeatNotFoundError) app.log.warn('Development fixture seat is not seeded; run pnpm db:seed to enable background fixture ticks.');
    else throw error;
  }
}
app.addHook('onClose',async()=>{clearInterval(timer);await pool.end();});
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void app.close();});
await app.listen({host,port:Number(process.env.PORT??3000)});
