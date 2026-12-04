#!/usr/bin/env node
import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const domainArg = args.find(a => a.startsWith('--domain='))?.slice('--domain='.length)
  ?? args.find(a => !a.startsWith('-'))
  ?? 'example.com';

const cleanDomain = domainArg.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^\.+/, '');
if (!cleanDomain || !cleanDomain.includes('.')) {
  console.error('Usage: pnpm admin:gen-origin -- --domain=yourdomain.com');
  process.exit(1);
}

const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
function randomSubdomainLabel(length = 18) {
  while (true) {
    const bytes = randomBytes(length);
    let label = '';
    for (let i = 0; i < length; i++) {
      // Ensure first character is a letter for strict DNS/TLS compatibility.
      const pool = i === 0 ? 'abcdefghijklmnopqrstuvwxyz' : alphabet;
      label += pool[bytes[i] % pool.length];
    }
    if (/[a-z]/.test(label) && /[0-9]/.test(label)) return label;
  }
}

const label = randomSubdomainLabel(18);
const adminOrigin = `https://${label}.${cleanDomain}`;
const adminToken = `stars_admin_${randomBytes(24).toString('hex')}`;

console.log('# Generated randomized production admin subdomain & token (keep private, do not commit):');
console.log(`ADMIN_ORIGIN=${adminOrigin}`);
console.log(`GAME_ADMIN_TOKEN=${adminToken}`);
console.log('');
console.log('# Next steps:');
console.log(`# 1. Add a private DNS A/AAAA/CNAME record for ${label}.${cleanDomain}`);
console.log('# 2. Deploy apps/web-client/dist-admin/ to that subdomain root / (never put dist-admin on the main game domain)');
console.log('# 3. Proxy /api/admin/* on that subdomain to game-server preserving Host header (see infra/nginx.admin.example.conf)');
console.log('# 4. Rotate the subdomain anytime by re-running this script and updating DNS + ADMIN_ORIGIN');
