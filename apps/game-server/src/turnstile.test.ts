import { describe, expect, it } from 'vitest';
import { createTurnstileFromEnv, verifyTurnstileToken } from './turnstile.js';

describe('Cloudflare Turnstile server-side verification', () => {
  it('returns undefined when neither site key nor secret key is configured', () => {
    expect(createTurnstileFromEnv({}, 'beyondthelightcone.app')).toBeUndefined();
  });

  it('rejects loopback hostnames in production TURNSTILE_HOSTNAMES', () => {
    expect(() =>
      createTurnstileFromEnv(
        {
          NODE_ENV: 'production',
          TURNSTILE_SITE_KEY: '0xsite',
          TURNSTILE_SECRET_KEY: '0xsecret',
          TURNSTILE_HOSTNAMES: 'beyondthelightcone.app,localhost',
        },
        'beyondthelightcone.app',
      ),
    ).toThrow(/loopback/i);
  });

  it('requires a non-empty token and validates success, action, and hostname (failing closed)', async () => {
    const mockFetch: typeof fetch = async (_url, init) => {
      const body = init?.body as URLSearchParams;
      const token = body.get('response');
      if (token === 'network-err') throw new Error('network down');
      if (token === 'http-500') return new Response('err', { status: 500 });
      if (token === 'wrong-action') {
        return new Response(JSON.stringify({ success: true, action: 'other', hostname: 'beyondthelightcone.app' }), { status: 200 });
      }
      if (token === 'wrong-host') {
        return new Response(JSON.stringify({ success: true, action: 'register_code', hostname: 'evil.example' }), { status: 200 });
      }
      if (token === 'valid-tok') {
        return new Response(JSON.stringify({ success: true, action: 'register_code', hostname: 'beyondthelightcone.app' }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: false }), { status: 200 });
    };

    const config = {
      siteKey: '0xsite',
      secretKey: '0xsecret',
      expectedHostnames: new Set(['beyondthelightcone.app']),
      fetchImpl: mockFetch,
    };

    expect(await verifyTurnstileToken(config, undefined, 'register_code', '1.2.3.4')).toEqual({ ok: false, code: 'TURNSTILE_REQUIRED' });
    expect(await verifyTurnstileToken(config, '   ', 'register_code', '1.2.3.4')).toEqual({ ok: false, code: 'TURNSTILE_REQUIRED' });
    expect(await verifyTurnstileToken(config, 'network-err', 'register_code', '1.2.3.4')).toEqual({ ok: false, code: 'TURNSTILE_FAILED' });
    expect(await verifyTurnstileToken(config, 'http-500', 'register_code', '1.2.3.4')).toEqual({ ok: false, code: 'TURNSTILE_FAILED' });
    expect(await verifyTurnstileToken(config, 'wrong-action', 'register_code', '1.2.3.4')).toEqual({ ok: false, code: 'TURNSTILE_FAILED' });
    expect(await verifyTurnstileToken(config, 'wrong-host', 'register_code', '1.2.3.4')).toEqual({ ok: false, code: 'TURNSTILE_FAILED' });
    expect(await verifyTurnstileToken(config, 'bad', 'register_code', '1.2.3.4')).toEqual({ ok: false, code: 'TURNSTILE_FAILED' });
    expect(await verifyTurnstileToken(config, 'valid-tok', 'register_code', '1.2.3.4')).toEqual({ ok: true });
  });
});
