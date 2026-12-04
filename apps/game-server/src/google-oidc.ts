import * as oidc from 'openid-client';
import type { LoginAttempt } from './web-accounts.js';

export const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback';

export interface GoogleIdentityProfile {
  subject: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string;
}

export interface GoogleIdentityProvider {
  authorizationUrl(attempt: LoginAttempt): Promise<URL>;
  verifyCallback(query: URLSearchParams, attempt: LoginAttempt): Promise<string>;
  verifyCallbackProfile?(query: URLSearchParams, attempt: LoginAttempt): Promise<GoogleIdentityProfile>;
}

export async function googleIdentityProvider(origin: string, clientId: string, clientSecret: string): Promise<GoogleIdentityProvider> {
  const config = await oidc.discovery(new URL('https://accounts.google.com'), clientId, clientSecret, undefined, {
    execute: [oidc.enableNonRepudiationChecks],
  });
  const redirectUri = new URL(GOOGLE_CALLBACK_PATH, origin);

  async function verifyProfile(query: URLSearchParams, { state, nonce, verifier }: LoginAttempt): Promise<GoogleIdentityProfile> {
    const callback = new URL(redirectUri);
    callback.search = query.toString();
    const tokens = await oidc.authorizationCodeGrant(config, callback, {
      expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier,
    });
    const claims = tokens.claims();
    const subject = claims?.sub;
    if (!subject || subject.length > 255) throw new Error('INVALID_GOOGLE_SUBJECT');
    const email = typeof claims?.email === 'string' && claims.email.length <= 320 ? claims.email.trim().toLowerCase() : undefined;
    const emailVerified = claims?.email_verified === true;
    const rawName = typeof claims?.name === 'string' ? claims.name.trim() : '';
    const name = rawName ? rawName.slice(0, 48) : undefined;
    const picture = typeof claims?.picture === 'string' && claims.picture.length <= 512 ? claims.picture : undefined;
    return {
      subject,
      ...(email ? { email } : {}),
      ...(emailVerified ? { emailVerified: true } : {}),
      ...(name ? { name } : {}),
      ...(picture ? { picture } : {}),
    };
  }

  return {
    async authorizationUrl({ state, nonce, verifier }) {
      return oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri.href, scope: 'openid profile email', prompt: 'select_account', state, nonce,
        code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      });
    },
    async verifyCallback(query, attempt) {
      return (await verifyProfile(query, attempt)).subject;
    },
    verifyCallbackProfile: verifyProfile,
  };
}
