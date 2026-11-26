import * as oidc from 'openid-client';
import type { LoginAttempt } from './web-accounts.js';

export const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback';

export interface GoogleIdentityProvider {
  authorizationUrl(attempt: LoginAttempt): Promise<URL>;
  verifyCallback(query: URLSearchParams, attempt: LoginAttempt): Promise<string>;
}

export async function googleIdentityProvider(origin: string, clientId: string, clientSecret: string): Promise<GoogleIdentityProvider> {
  const config = await oidc.discovery(new URL('https://accounts.google.com'), clientId, clientSecret, undefined, {
    execute: [oidc.enableNonRepudiationChecks],
  });
  const redirectUri = new URL(GOOGLE_CALLBACK_PATH, origin);
  return {
    async authorizationUrl({ state, nonce, verifier }) {
      return oidc.buildAuthorizationUrl(config, {
        redirect_uri: redirectUri.href, scope: 'openid profile', prompt: 'select_account', state, nonce,
        code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      });
    },
    async verifyCallback(query, { state, nonce, verifier }) {
      const callback = new URL(redirectUri);
      callback.search = query.toString();
      const tokens = await oidc.authorizationCodeGrant(config, callback, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier,
      });
      const subject = tokens.claims()?.sub;
      if (!subject || subject.length > 255) throw new Error('INVALID_GOOGLE_SUBJECT');
      return subject;
    },
  };
}
