import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createCivilization } from '@stars/sim-core';
import { GOOGLE_CALLBACK_PATH, type GoogleIdentityProvider } from './google-oidc.js';
import type { WebAccounts } from './web-accounts.js';

export interface WebAuthOptions { origin: string; accounts: WebAccounts; google: GoogleIdentityProvider }
const LOGIN_AGE = 600;
const SESSION_AGE = 7 * 24 * 60 * 60;
const secret = () => randomBytes(32).toString('base64url');
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

function cookieHash(request: FastifyRequest, name: string) {
  const values = (request.headers.cookie ?? '').split(';').map(item => item.trim())
    .filter(item => item.startsWith(`${name}=`));
  const value = values[0]?.slice(name.length + 1);
  return values.length === 1 && value && /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : undefined;
}

export function registerWebAuth(app: FastifyInstance, options: WebAuthOptions, now: () => number) {
  const { origin, accounts, google } = options;
  const secure = new URL(origin).protocol === 'https:';
  const loginCookie = secure ? '__Host-stars_login' : 'stars_login';
  const sessionCookie = secure ? '__Host-stars_session' : 'stars_session';
  const encodeCookie = (name: string, value: string, age: number) =>
    `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

  app.post('/api/auth/google/start', async (request, reply) => {
    if (request.headers.origin !== origin) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const token = secret();
    const attempt = { state: secret(), nonce: secret(), verifier: secret() };
    const url = await google.authorizationUrl(attempt);
    await accounts.beginLogin(digest(token), attempt, new Date(now() + LOGIN_AGE * 1000));
    reply.header('Set-Cookie', encodeCookie(loginCookie, token, LOGIN_AGE));
    return { url: url.href };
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
    let subject: string;
    try {
      subject = await google.verifyCallback(query, attempt);
    } catch {
      return reply.redirect('/?login=failed', 303);
    }
    const token = secret();
    await accounts.signIn({
      subject, tokenHash: digest(token), previousTokenHash: cookieHash(request, sessionCookie),
      expiresAt: new Date(now() + SESSION_AGE * 1000),
      initialize: context => ({ simulation: createCivilization({ context }), anchor_real_ms: now() }),
    });
    reply.removeHeader('Set-Cookie');
    return reply.header('Set-Cookie', [clear, encodeCookie(sessionCookie, token, SESSION_AGE)]).redirect('/', 303);
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.headers.origin !== origin) return reply.code(403).send({ error: { code: 'ORIGIN_NOT_ALLOWED' } });
    const tokenHash = cookieHash(request, sessionCookie);
    if (tokenHash) await accounts.signOut(tokenHash);
    return reply.header('Set-Cookie', encodeCookie(sessionCookie, '', 0)).code(204).send();
  });

  return {
    canResume: (request: FastifyRequest) => !!cookieHash(request, sessionCookie),
    player(request: FastifyRequest) {
      const hash = cookieHash(request, sessionCookie);
      return hash ? accounts.player(hash) : undefined;
    },
  };
}
