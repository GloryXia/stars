export interface TurnstileConfig {
  readonly siteKey: string;
  readonly secretKey: string;
  readonly expectedHostnames: ReadonlySet<string>;
  readonly fetchImpl?: typeof fetch;
}

export interface TurnstileVerifyResult {
  ok: boolean;
  code?: 'TURNSTILE_REQUIRED' | 'TURNSTILE_FAILED';
}

export interface TurnstileEnv {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_HOSTNAMES?: string;
  NODE_ENV?: string;
}

export function createTurnstileFromEnv(env: TurnstileEnv, defaultHostname: string): TurnstileConfig | undefined {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  if (!siteKey && !secretKey) return undefined;
  if (!siteKey || !secretKey) {
    throw new Error('Both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be set together.');
  }
  const rawHosts = env.TURNSTILE_HOSTNAMES?.trim();
  const hosts = (rawHosts ? rawHosts.split(',') : [defaultHostname])
    .map(h => h.trim().toLowerCase())
    .filter(Boolean);
  if (env.NODE_ENV === 'production' && hosts.some(h => h === 'localhost' || h === '127.0.0.1' || h === '::1')) {
    throw new Error('Production TURNSTILE_HOSTNAMES must not include loopback hostnames.');
  }
  if (!hosts.length) {
    throw new Error('TURNSTILE_HOSTNAMES must contain at least one valid hostname.');
  }
  return {
    siteKey,
    secretKey,
    expectedHostnames: new Set(hosts),
  };
}

/**
 * Canonical server-side Cloudflare Turnstile siteverify check.
 * Fails closed on missing token, network error, non-2xx, or action/hostname mismatch.
 */
export async function verifyTurnstileToken(
  config: TurnstileConfig,
  token: string | undefined,
  expectedAction: string,
  remoteIp?: string,
): Promise<TurnstileVerifyResult> {
  if (typeof token !== 'string' || token.trim().length === 0 || token.length > 2048) {
    return { ok: false, code: 'TURNSTILE_REQUIRED' };
  }
  if (config.expectedHostnames.size === 0) {
    return { ok: false, code: 'TURNSTILE_FAILED' };
  }

  const fetchFn = config.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    secret: config.secretKey,
    response: token.trim(),
  });
  if (remoteIp) params.set('remoteip', remoteIp);

  let payload: { success?: unknown; action?: unknown; hostname?: unknown } | null = null;
  try {
    const res = await fetchFn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: params,
    });
    if (!res.ok) return { ok: false, code: 'TURNSTILE_FAILED' };
    payload = (await res.json()) as { success?: unknown; action?: unknown; hostname?: unknown } | null;
  } catch {
    return { ok: false, code: 'TURNSTILE_FAILED' };
  }

  const hostname = typeof payload?.hostname === 'string' ? payload.hostname.trim().toLowerCase() : '';
  if (
    payload?.success !== true ||
    payload?.action !== expectedAction ||
    !config.expectedHostnames.has(hostname)
  ) {
    return { ok: false, code: 'TURNSTILE_FAILED' };
  }
  return { ok: true };
}
