const GUESSABLE_ADMIN_LABELS = new Set([
  'admin', 'manage', 'manager', 'backend', 'cms', 'panel', 'dashboard',
  'ops', 'console', 'staff', 'boss', 'control', 'internal', 'backoffice',
  'portal', 'root', 'sys', 'system', 'www', 'api', 'app', 'game', 'play',
]);

function isLocalDevHostname(hostname: string): boolean {
  return (
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.127.0.0.1.nip.io')
  );
}

export interface ValidatedAdminOrigin {
  origin: string;
  host: string;
  hostname: string;
}

/**
 * Validates ADMIN_ORIGIN for separate-subdomain admin isolation.
 * In production, enforces HTTPS, a separate hostname from WEB_ORIGIN,
 * and a non-guessable randomized subdomain label (>= 12 chars with letters + digits).
 */
export function validateAdminOrigin(
  rawOrigin: string,
  options: { production: boolean; webOrigin?: string },
): ValidatedAdminOrigin {
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    throw new Error('ADMIN_ORIGIN must be a valid exact origin URL (e.g. https://<random>.example.com).');
  }
  if (parsed.origin !== rawOrigin) {
    throw new Error('ADMIN_ORIGIN must be an exact origin without trailing slash, path, or query.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (options.webOrigin) {
    const webUrl = new URL(options.webOrigin);
    if (options.production && hostname === webUrl.hostname.toLowerCase()) {
      throw new Error('ADMIN_ORIGIN must use a separate subdomain from WEB_ORIGIN in production.');
    }
    if (!options.production && parsed.origin === webUrl.origin) {
      throw new Error('ADMIN_ORIGIN must use a distinct origin (subdomain or port) from WEB_ORIGIN.');
    }
  }

  if (options.production) {
    if (parsed.protocol !== 'https:') {
      throw new Error('ADMIN_ORIGIN must use HTTPS in production.');
    }
    if (isLocalDevHostname(hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(':')) {
      throw new Error('ADMIN_ORIGIN must be a dedicated public subdomain in production, not loopback or an IP literal.');
    }
    const labels = hostname.split('.');
    if (labels.length < 3) {
      throw new Error('ADMIN_ORIGIN must be a dedicated subdomain (e.g. https://<random>.example.com).');
    }
    const firstLabel = labels[0]!;
    if (GUESSABLE_ADMIN_LABELS.has(firstLabel)) {
      throw new Error(`ADMIN_ORIGIN subdomain "${firstLabel}" is too guessable. Use a randomized subdomain (run: pnpm admin:gen-origin).`);
    }
    if (firstLabel.length < 12 || !/[a-z]/.test(firstLabel) || !/[0-9]/.test(firstLabel)) {
      throw new Error('ADMIN_ORIGIN subdomain must be at least 12 characters containing both letters and digits to prevent guessing (run: pnpm admin:gen-origin).');
    }
  } else if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalDevHostname(hostname))) {
    throw new Error('ADMIN_ORIGIN must be HTTPS, or HTTP on a loopback/local subdomain (*.localhost / *.127.0.0.1.nip.io / 127.0.0.1) outside production.');
  }

  return {
    origin: parsed.origin,
    host: parsed.host.toLowerCase(),
    hostname,
  };
}
