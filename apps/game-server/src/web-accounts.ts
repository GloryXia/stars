import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  AccountProfile,
  AuthProvider,
  BirthZone,
  SeatContext,
  UpdateProfileInput,
  VerificationPurpose,
} from '@stars/contracts';
import { withTransaction, type DatabaseClient, type DatabasePool } from '@stars/database';
import type { GoogleIdentityProfile } from './google-oidc.js';
import { dummyPasswordCheck, hashPassword, verifyPassword } from './password.js';
import type { StoredState } from './repository.js';

const WEB_EPOCH_ID = '00000000-0000-4000-8000-000000000004';
const WEB_SECTOR_ID = 'web-starter';
const LOGIN_LOCKOUT_THRESHOLD = 5;
const LOGIN_LOCKOUT_MS = 15 * 60_000;

function hashVerificationCode(
  verificationId: string,
  normalizedEmail: string,
  purpose: VerificationPurpose,
  code: string,
): string {
  return createHash('sha256')
    .update(`${verificationId}:${normalizedEmail}:${purpose}:${code}`)
    .digest('hex');
}

function sanitizeUserAgent(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 256) : null;
}

type CodeCheckOutcome =
  | { ok: true }
  | { ok: false; code: string; statusCode: number };

async function createCodeRecord(
  client: DatabaseClient,
  input: {
    normalizedEmail: string;
    purpose: VerificationPurpose;
    accountId?: string;
    now: Date;
    expiresAt: Date;
    cooldownMs: number;
    maxPerHour: number;
  },
): Promise<IssuedVerificationCode> {
  const { normalizedEmail, purpose, accountId, now, expiresAt, cooldownMs, maxPerHour } = input;
  const pruneBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const hourWindowStart = new Date(now.getTime() - 60 * 60 * 1000);
  await client.query('DELETE FROM email_verification_codes WHERE expires_at <= $1', [pruneBefore]);

  const latest = await client.query<{ created_at: Date | string }>(
    `SELECT created_at
     FROM email_verification_codes
     WHERE lower(email) = $1 AND purpose = $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [normalizedEmail, purpose],
  );
  if (latest.rows[0]) {
    const elapsedMs = now.getTime() - new Date(latest.rows[0].created_at).getTime();
    if (elapsedMs < cooldownMs) {
      const retryAfterS = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
      throw new AccountError('VERIFICATION_COOLDOWN', 429, { retry_after_s: retryAfterS });
    }
  }

  const hourly = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count
     FROM email_verification_codes
     WHERE lower(email) = $1 AND purpose = $2 AND created_at > $3`,
    [normalizedEmail, purpose, hourWindowStart],
  );
  if (Number(hourly.rows[0]?.count ?? '0') >= maxPerHour) {
    throw new AccountError('TOO_MANY_REQUESTS', 429);
  }

  await client.query(
    `UPDATE email_verification_codes
     SET consumed_at = $3
     WHERE lower(email) = $1 AND purpose = $2 AND consumed_at IS NULL`,
    [normalizedEmail, purpose, now],
  );

  const verificationId = randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = hashVerificationCode(verificationId, normalizedEmail, purpose, code);
  await client.query(
    `INSERT INTO email_verification_codes
       (verification_id, email, purpose, account_id, code_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [verificationId, normalizedEmail, purpose, accountId ?? null, codeHash, expiresAt, now],
  );
  return { verificationId, code, expiresAt };
}

async function verifyAndConsumeCode(
  client: DatabaseClient,
  input: {
    normalizedEmail: string;
    purpose: VerificationPurpose;
    code: string;
    now: Date;
    accountId?: string;
  },
): Promise<CodeCheckOutcome> {
  const { normalizedEmail, purpose, code, now, accountId } = input;
  const pending = accountId
    ? await client.query<{
        verification_id: string;
        code_hash: string;
        attempts: number;
        max_attempts: number;
        expires_at: Date | string;
      }>(
        `SELECT verification_id, code_hash, attempts, max_attempts, expires_at
         FROM email_verification_codes
         WHERE lower(email) = $1 AND purpose = $2 AND account_id = $3 AND consumed_at IS NULL
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [normalizedEmail, purpose, accountId],
      )
    : await client.query<{
        verification_id: string;
        code_hash: string;
        attempts: number;
        max_attempts: number;
        expires_at: Date | string;
      }>(
        `SELECT verification_id, code_hash, attempts, max_attempts, expires_at
         FROM email_verification_codes
         WHERE lower(email) = $1 AND purpose = $2 AND consumed_at IS NULL
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [normalizedEmail, purpose],
      );

  const record = pending.rows[0];
  if (!record) return { ok: false, code: 'INVALID_VERIFICATION_CODE', statusCode: 400 };
  if (new Date(record.expires_at).getTime() <= now.getTime()) {
    await client.query(
      'UPDATE email_verification_codes SET consumed_at = $2 WHERE verification_id = $1',
      [record.verification_id, now],
    );
    return { ok: false, code: 'VERIFICATION_CODE_EXPIRED', statusCode: 400 };
  }
  if (record.attempts >= record.max_attempts) {
    return { ok: false, code: 'VERIFICATION_CODE_LOCKED', statusCode: 429 };
  }

  const expectedBuf = Buffer.from(record.code_hash, 'hex');
  const actualBuf = Buffer.from(
    hashVerificationCode(record.verification_id, normalizedEmail, purpose, code.trim()),
    'hex',
  );
  const matched = expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
  if (!matched) {
    const nextAttempts = record.attempts + 1;
    await client.query(
      'UPDATE email_verification_codes SET attempts = $2 WHERE verification_id = $1',
      [record.verification_id, nextAttempts],
    );
    return nextAttempts >= record.max_attempts
      ? { ok: false, code: 'VERIFICATION_CODE_LOCKED', statusCode: 429 }
      : { ok: false, code: 'INVALID_VERIFICATION_CODE', statusCode: 400 };
  }

  await client.query(
    'UPDATE email_verification_codes SET consumed_at = $2 WHERE verification_id = $1',
    [record.verification_id, now],
  );
  return { ok: true };
}

export class AccountError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
    public readonly meta?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export interface LoginAttempt {
  state: string;
  nonce: string;
  verifier: string;
  intent?: 'signin' | 'link';
  linkAccountId?: string;
  returnTo?: string;
}

export interface WebPlayer {
  accountId: string;
  context: SeatContext;
}

export interface AuthenticatedResult {
  accountId: string;
  context: SeatContext;
  profile: AccountProfile;
}

export interface IssuedVerificationCode {
  verificationId: string;
  code: string;
  expiresAt: Date;
}

export interface WebAccounts {
  beginLogin(tokenHash: string, attempt: LoginAttempt, expiresAt: Date): Promise<void>;
  consumeLogin(tokenHash: string, state: string): Promise<LoginAttempt | undefined>;
  issueRegistrationCode(input: {
    email: string;
    now: Date;
    expiresAt: Date;
    cooldownMs: number;
    maxPerHour?: number;
  }): Promise<IssuedVerificationCode>;
  issuePasswordResetCode(input: {
    email: string;
    now: Date;
    expiresAt: Date;
    cooldownMs: number;
    maxPerHour?: number;
  }): Promise<IssuedVerificationCode | undefined>;
  resetPasswordWithCode(input: {
    email: string;
    verificationCode: string;
    newPassword: string;
    now?: Date;
  }): Promise<void>;
  issueEmailChangeCode(input: {
    accountId: string;
    newEmail: string;
    now: Date;
    expiresAt: Date;
    cooldownMs: number;
    maxPerHour?: number;
  }): Promise<IssuedVerificationCode>;
  confirmEmailChange(input: {
    accountId: string;
    newEmail: string;
    verificationCode: string;
    currentPassword?: string;
    now?: Date;
  }): Promise<AccountProfile>;
  revokeVerificationCode(verificationId: string): Promise<void>;
  signIn(input: {
    subject: string;
    googleProfile?: GoogleIdentityProfile;
    tokenHash: string;
    previousTokenHash?: string;
    expiresAt: Date;
    userAgent?: string;
    initialize: (context: SeatContext, birthZone: BirthZone) => StoredState;
  }): Promise<void>;
  registerWithPassword(input: {
    email: string;
    password: string;
    verificationCode?: string;
    requireEmailVerification?: boolean;
    now?: Date;
    userAgent?: string;
    displayName?: string | null;
    callsign?: string | null;
    birthZone: BirthZone;
    tokenHash: string;
    previousTokenHash?: string;
    expiresAt: Date;
    initialize: (context: SeatContext, birthZone: BirthZone) => StoredState;
  }): Promise<AuthenticatedResult>;
  loginWithPassword(input: {
    email: string;
    password: string;
    now?: Date;
    userAgent?: string;
    tokenHash: string;
    previousTokenHash?: string;
    expiresAt: Date;
    initialize: (context: SeatContext, birthZone: BirthZone) => StoredState;
  }): Promise<AuthenticatedResult>;
  linkGoogle(input: {
    accountId: string;
    subject: string;
    googleProfile?: GoogleIdentityProfile;
  }): Promise<AccountProfile>;
  unlinkGoogle(accountId: string): Promise<AccountProfile>;
  getProfile(accountId: string): Promise<AccountProfile | undefined>;
  updateProfile(accountId: string, patch: UpdateProfileInput): Promise<AccountProfile>;
  changePassword(input: {
    accountId: string;
    currentPassword?: string;
    newPassword: string;
    keepTokenHash?: string;
  }): Promise<void>;
  deleteAccount(accountId: string, password?: string): Promise<void>;
  activeSessionCount(accountId: string, now?: Date): Promise<number>;
  revokeAllSessions(accountId: string, keepTokenHash?: string): Promise<number>;
  player(tokenHash: string): Promise<WebPlayer | undefined>;
  signOut(tokenHash: string): Promise<void>;
}

interface AccountRow {
  account_id: string;
  email: string | null;
  email_verified_at: Date | string | null;
  display_name: string | null;
  callsign: string | null;
  birth_zone: BirthZone;
  avatar_url: string | null;
  created_at: Date | string;
  has_password: boolean;
  providers: string[] | null;
}

function isoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapProfile(row: AccountRow): AccountProfile {
  const providers = (row.providers ?? []).filter((p): p is AuthProvider => p === 'google');
  return {
    account_id: row.account_id,
    email: row.email,
    email_verified: Boolean(row.email_verified_at),
    display_name: row.display_name,
    callsign: row.callsign,
    birth_zone: row.birth_zone,
    avatar_url: row.avatar_url,
    has_password: Boolean(row.has_password),
    providers,
    created_at: isoString(row.created_at),
  };
}

async function queryProfile(client: Pick<DatabaseClient, 'query'>, accountId: string): Promise<AccountProfile | undefined> {
  const result = await client.query<AccountRow>(
    `SELECT
       a.account_id,
       a.email,
       a.email_verified_at,
       a.display_name,
       a.callsign,
       a.birth_zone,
       a.avatar_url,
       a.created_at,
       EXISTS(SELECT 1 FROM password_credentials pc WHERE pc.account_id = a.account_id) AS has_password,
       COALESCE(
         (SELECT array_agg(oi.provider ORDER BY oi.provider) FROM oidc_identities oi WHERE oi.account_id = a.account_id),
         ARRAY[]::text[]
       ) AS providers
     FROM accounts a
     WHERE a.account_id = $1 AND a.deleted_at IS NULL`,
    [accountId],
  );
  const row = result.rows[0];
  return row ? mapProfile(row) : undefined;
}

function birthZoneForRadius(rGalLy: number): BirthZone {
  if (rGalLy < 14_000) return 'inner_frontier';
  if (rGalLy > 33_000) return 'outer_halo';
  return 'spiral_arm';
}

async function ensureSeat(
  client: DatabaseClient,
  accountId: string,
  birthZone: BirthZone,
  initialize: (context: SeatContext, birthZone: BirthZone) => StoredState,
): Promise<SeatContext> {
  const existing = await client.query<SeatContext>(
    `SELECT epoch_id, seat_id, current_civ_gen AS civ_gen
     FROM seats
     WHERE epoch_id = $1 AND account_id = $2`,
    [WEB_EPOCH_ID, accountId],
  );
  if (existing.rows[0]) return existing.rows[0];
  const context: SeatContext = { epoch_id: WEB_EPOCH_ID, seat_id: randomUUID(), civ_gen: 1 };
  const snapshot = initialize(context, birthZone);
  const sampledRadius = (snapshot.simulation as { sector_env?: { r_gal_ly?: unknown } } | null | undefined)?.sector_env?.r_gal_ly;
  if (typeof sampledRadius === 'number' && Number.isFinite(sampledRadius)) {
    const sampledZone = birthZoneForRadius(sampledRadius);
    await client.query(
      `UPDATE accounts SET birth_zone = $2 WHERE account_id = $1 AND birth_zone <> $2`,
      [accountId, sampledZone],
    );
  }
  const simSectorId = (snapshot.simulation as { sector_env?: { sector_id?: unknown } } | undefined)?.sector_env?.sector_id;
  const sectorId = typeof simSectorId === 'string' && simSectorId.trim() ? simSectorId.trim() : WEB_SECTOR_ID;
  await client.query(
    `INSERT INTO sectors (epoch_id, sector_id)
     VALUES ($1, $2)
     ON CONFLICT (epoch_id, sector_id) DO NOTHING`,
    [context.epoch_id, sectorId],
  );
  await client.query(
    `INSERT INTO seats (epoch_id, seat_id, account_id, current_civ_gen)
     VALUES ($1, $2, $3, $4)`,
    [context.epoch_id, context.seat_id, accountId, context.civ_gen],
  );
  await client.query(
    `INSERT INTO civilization_generations (epoch_id, seat_id, civ_gen, sector_id, state_snapshot)
     VALUES ($1, $2, $3, $4, $5)`,
    [context.epoch_id, context.seat_id, context.civ_gen, sectorId, JSON.stringify(snapshot)],
  );
  return context;
}

export class PostgresWebAccounts implements WebAccounts {
  constructor(private readonly pool: DatabasePool) {}

  async beginLogin(tokenHash: string, attempt: LoginAttempt, expiresAt: Date) {
    await this.pool.query('DELETE FROM web_login_attempts WHERE expires_at <= now()');
    const intent = attempt.intent ?? 'signin';
    await this.pool.query(
      `INSERT INTO web_login_attempts (token_hash, state, nonce, verifier, expires_at, intent, link_account_id, return_to)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        tokenHash,
        attempt.state,
        attempt.nonce,
        attempt.verifier,
        expiresAt,
        intent,
        intent === 'link' ? attempt.linkAccountId ?? null : null,
        attempt.returnTo ?? null,
      ],
    );
  }

  async consumeLogin(tokenHash: string, state: string): Promise<LoginAttempt | undefined> {
    const result = await this.pool.query<{
      state: string;
      nonce: string;
      verifier: string;
      intent: 'signin' | 'link';
      link_account_id: string | null;
      return_to: string | null;
    }>(
      `DELETE FROM web_login_attempts
       WHERE token_hash = $1 AND state = $2 AND expires_at > now()
       RETURNING state, nonce, verifier, intent, link_account_id, return_to`,
      [tokenHash, state],
    );
    const row = result.rows[0];
    if (!row) return;
    return {
      state: row.state,
      nonce: row.nonce,
      verifier: row.verifier,
      intent: row.intent,
      ...(row.link_account_id ? { linkAccountId: row.link_account_id } : {}),
      ...(row.return_to ? { returnTo: row.return_to } : {}),
    };
  }

  async issueRegistrationCode({
    email,
    now,
    expiresAt,
    cooldownMs,
    maxPerHour = 6,
  }: Parameters<WebAccounts['issueRegistrationCode']>[0]): Promise<IssuedVerificationCode> {
    const normalizedEmail = email.trim().toLowerCase();
    return withTransaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${normalizedEmail}`]);
      const existing = await client.query(
        'SELECT 1 FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL',
        [normalizedEmail],
      );
      if (existing.rows.length) throw new AccountError('EMAIL_ALREADY_REGISTERED', 409);

      return createCodeRecord(client, {
        normalizedEmail,
        purpose: 'register',
        now,
        expiresAt,
        cooldownMs,
        maxPerHour,
      });
    });
  }

  async issuePasswordResetCode({
    email,
    now,
    expiresAt,
    cooldownMs,
    maxPerHour = 6,
  }: Parameters<WebAccounts['issuePasswordResetCode']>[0]): Promise<IssuedVerificationCode | undefined> {
    const normalizedEmail = email.trim().toLowerCase();
    return withTransaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${normalizedEmail}`]);
      const existing = await client.query<{ account_id: string }>(
        'SELECT account_id FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL LIMIT 1',
        [normalizedEmail],
      );
      if (!existing.rows[0]) return undefined;

      return createCodeRecord(client, {
        normalizedEmail,
        purpose: 'reset_password',
        accountId: existing.rows[0].account_id,
        now,
        expiresAt,
        cooldownMs,
        maxPerHour,
      });
    });
  }

  async resetPasswordWithCode({
    email,
    verificationCode,
    newPassword,
    now = new Date(),
  }: Parameters<WebAccounts['resetPasswordWithCode']>[0]): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const nextHash = await hashPassword(newPassword);

    const outcome = await withTransaction<CodeCheckOutcome>(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${normalizedEmail}`]);
      const check = await verifyAndConsumeCode(client, {
        normalizedEmail,
        purpose: 'reset_password',
        code: verificationCode,
        now,
      });
      if (!check.ok) return check;

      const acct = await client.query<{ account_id: string }>(
        'SELECT account_id FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL FOR UPDATE',
        [normalizedEmail],
      );
      const accountId = acct.rows[0]?.account_id;
      if (!accountId) return { ok: false, code: 'INVALID_VERIFICATION_CODE', statusCode: 400 };

      await client.query(
        `INSERT INTO password_credentials (account_id, password_hash, failed_attempts, locked_until, updated_at)
         VALUES ($1, $2, 0, NULL, $3)
         ON CONFLICT (account_id) DO UPDATE
           SET password_hash = EXCLUDED.password_hash,
               failed_attempts = 0,
               locked_until = NULL,
               updated_at = $3`,
        [accountId, nextHash, now],
      );
      await client.query(
        `UPDATE accounts
         SET email_verified_at = COALESCE(email_verified_at, $2::timestamptz), updated_at = $2::timestamptz
         WHERE account_id = $1`,
        [accountId, now],
      );
      await client.query('DELETE FROM web_sessions WHERE account_id = $1', [accountId]);
      return { ok: true };
    });

    if (!outcome.ok) throw new AccountError(outcome.code, outcome.statusCode);
  }

  async issueEmailChangeCode({
    accountId,
    newEmail,
    now,
    expiresAt,
    cooldownMs,
    maxPerHour = 6,
  }: Parameters<WebAccounts['issueEmailChangeCode']>[0]): Promise<IssuedVerificationCode> {
    const normalizedNewEmail = newEmail.trim().toLowerCase();
    return withTransaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${normalizedNewEmail}`]);
      const self = await client.query<{ email: string | null }>(
        'SELECT email FROM accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [accountId],
      );
      if (!self.rows[0]) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      if (self.rows[0].email && self.rows[0].email.toLowerCase() === normalizedNewEmail) {
        throw new AccountError('EMAIL_UNCHANGED', 409);
      }

      const taken = await client.query(
        'SELECT 1 FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL AND account_id <> $2',
        [normalizedNewEmail, accountId],
      );
      if (taken.rows.length) throw new AccountError('EMAIL_ALREADY_REGISTERED', 409);

      return createCodeRecord(client, {
        normalizedEmail: normalizedNewEmail,
        purpose: 'change_email',
        accountId,
        now,
        expiresAt,
        cooldownMs,
        maxPerHour,
      });
    });
  }

  async confirmEmailChange({
    accountId,
    newEmail,
    verificationCode,
    currentPassword,
    now = new Date(),
  }: Parameters<WebAccounts['confirmEmailChange']>[0]): Promise<AccountProfile> {
    const normalizedNewEmail = newEmail.trim().toLowerCase();
    const cred = await this.pool.query<{ password_hash: string }>(
      `SELECT pc.password_hash
       FROM password_credentials pc
       JOIN accounts a USING (account_id)
       WHERE pc.account_id = $1 AND a.deleted_at IS NULL`,
      [accountId],
    );
    if (cred.rows[0]) {
      if (!currentPassword) throw new AccountError('INVALID_CURRENT_PASSWORD', 401);
      const ok = await verifyPassword(currentPassword, cred.rows[0].password_hash);
      if (!ok) throw new AccountError('INVALID_CURRENT_PASSWORD', 401);
    }

    type TxOutcome =
      | { ok: true; profile: AccountProfile }
      | { ok: false; code: string; statusCode: number };

    const outcome = await withTransaction<TxOutcome>(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${normalizedNewEmail}`]);
      const self = await client.query<{ email: string | null }>(
        'SELECT email FROM accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [accountId],
      );
      if (!self.rows[0]) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      if (self.rows[0].email && self.rows[0].email.toLowerCase() === normalizedNewEmail) {
        throw new AccountError('EMAIL_UNCHANGED', 409);
      }
      const taken = await client.query(
        'SELECT 1 FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL AND account_id <> $2',
        [normalizedNewEmail, accountId],
      );
      if (taken.rows.length) throw new AccountError('EMAIL_ALREADY_REGISTERED', 409);

      const check = await verifyAndConsumeCode(client, {
        normalizedEmail: normalizedNewEmail,
        purpose: 'change_email',
        accountId,
        code: verificationCode,
        now,
      });
      if (!check.ok) return check;

      await client.query(
        'UPDATE accounts SET email = $2, email_verified_at = $3, updated_at = $3 WHERE account_id = $1 AND deleted_at IS NULL',
        [accountId, normalizedNewEmail, now],
      );
      const profile = await queryProfile(client, accountId);
      if (!profile) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      return { ok: true, profile };
    });

    if (!outcome.ok) throw new AccountError(outcome.code, outcome.statusCode);
    return outcome.profile;
  }

  async revokeVerificationCode(verificationId: string): Promise<void> {
    await this.pool.query('DELETE FROM email_verification_codes WHERE verification_id = $1', [verificationId]);
  }

  async signIn({
    subject,
    googleProfile,
    tokenHash,
    previousTokenHash,
    expiresAt,
    userAgent,
    initialize,
  }: Parameters<WebAccounts['signIn']>[0]) {
    const safeUa = sanitizeUserAgent(userAgent);
    await this.pool.query('DELETE FROM web_sessions WHERE expires_at <= now()');
    await withTransaction(this.pool, async client => {
      // Serialize the first OAuth callbacks for the same identity across gateway processes.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`oidc:google:${subject}`]);
      const identity = await client.query<{ account_id: string; birth_zone: BirthZone }>(
        `SELECT oi.account_id, a.birth_zone
         FROM oidc_identities oi
         JOIN accounts a USING (account_id)
         WHERE oi.provider = 'google' AND oi.provider_subject = $1 AND a.deleted_at IS NULL`,
        [subject],
      );
      let accountId = identity.rows[0]?.account_id;
      let birthZone: BirthZone = identity.rows[0]?.birth_zone ?? 'spiral_arm';
      if (!accountId) {
        accountId = randomUUID();
        let emailToStore: string | null = null;
        if (googleProfile?.email && googleProfile.emailVerified) {
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${googleProfile.email}`]);
          const emailTaken = await client.query(
            'SELECT 1 FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL',
            [googleProfile.email],
          );
          if (!emailTaken.rows.length) emailToStore = googleProfile.email;
        }
        await client.query(
          `INSERT INTO accounts (account_id, email, email_verified_at, display_name, avatar_url, birth_zone)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [accountId, emailToStore, emailToStore ? new Date() : null, googleProfile?.name ?? null, googleProfile?.picture ?? null, birthZone],
        );
        await client.query(
          `INSERT INTO oidc_identities (provider, provider_subject, account_id)
           VALUES ('google', $1, $2)`,
          [subject, accountId],
        );
      }
      await ensureSeat(client, accountId, birthZone, initialize);
      await client.query(
        'INSERT INTO web_sessions (token_hash, account_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)',
        [tokenHash, accountId, expiresAt, safeUa],
      );
      if (previousTokenHash) await client.query('DELETE FROM web_sessions WHERE token_hash = $1', [previousTokenHash]);
    });
  }

  async registerWithPassword({
    email,
    password,
    verificationCode,
    requireEmailVerification = false,
    now = new Date(),
    userAgent,
    displayName,
    callsign,
    birthZone,
    tokenHash,
    previousTokenHash,
    expiresAt,
    initialize,
  }: Parameters<WebAccounts['registerWithPassword']>[0]): Promise<AuthenticatedResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const safeUa = sanitizeUserAgent(userAgent);
    if (requireEmailVerification && !verificationCode) {
      throw new AccountError('VERIFICATION_CODE_REQUIRED', 400);
    }
    const passwordHash = await hashPassword(password);
    await this.pool.query('DELETE FROM web_sessions WHERE expires_at <= now()');
    type TxOutcome =
      | { ok: true; result: AuthenticatedResult }
      | { ok: false; code: string; statusCode: number };

    const outcome = await withTransaction<TxOutcome>(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${normalizedEmail}`]);
      const existing = await client.query(
        'SELECT 1 FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL',
        [normalizedEmail],
      );
      if (existing.rows.length) throw new AccountError('EMAIL_ALREADY_REGISTERED', 409);

      let emailVerifiedAt: Date | null = null;
      if (requireEmailVerification) {
        const check = await verifyAndConsumeCode(client, {
          normalizedEmail,
          purpose: 'register',
          code: verificationCode!,
          now,
        });
        if (!check.ok) return check;
        emailVerifiedAt = now;
      }

      const accountId = randomUUID();
      await client.query(
        `INSERT INTO accounts (account_id, email, email_verified_at, display_name, callsign, birth_zone)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [accountId, normalizedEmail, emailVerifiedAt, displayName ?? null, callsign ?? null, birthZone],
      );
      await client.query(
        `INSERT INTO password_credentials (account_id, password_hash)
         VALUES ($1, $2)`,
        [accountId, passwordHash],
      );
      const context = await ensureSeat(client, accountId, birthZone, initialize);
      await client.query(
        'INSERT INTO web_sessions (token_hash, account_id, expires_at, last_used_at, user_agent) VALUES ($1, $2, $3, $4, $5)',
        [tokenHash, accountId, expiresAt, now, safeUa],
      );
      if (previousTokenHash) await client.query('DELETE FROM web_sessions WHERE token_hash = $1', [previousTokenHash]);
      const profile = await queryProfile(client, accountId);
      if (!profile) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      return { ok: true, result: { accountId, context, profile } };
    });

    if (!outcome.ok) throw new AccountError(outcome.code, outcome.statusCode);
    return outcome.result;
  }

  async loginWithPassword({
    email,
    password,
    now = new Date(),
    userAgent,
    tokenHash,
    previousTokenHash,
    expiresAt,
    initialize,
  }: Parameters<WebAccounts['loginWithPassword']>[0]): Promise<AuthenticatedResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const safeUa = sanitizeUserAgent(userAgent);
    const lookup = await this.pool.query<{
      account_id: string;
      birth_zone: BirthZone;
      password_hash: string | null;
      failed_attempts: number | null;
      locked_until: Date | string | null;
    }>(
      `SELECT a.account_id, a.birth_zone, pc.password_hash, pc.failed_attempts, pc.locked_until
       FROM accounts a
       LEFT JOIN password_credentials pc USING (account_id)
       WHERE lower(a.email) = $1 AND a.deleted_at IS NULL
       LIMIT 1`,
      [normalizedEmail],
    );
    const row = lookup.rows[0];
    if (!row || !row.password_hash) {
      await dummyPasswordCheck(password);
      throw new AccountError('INVALID_CREDENTIALS', 401);
    }
    if (row.locked_until) {
      const remainingMs = new Date(row.locked_until).getTime() - now.getTime();
      if (remainingMs > 0) {
        throw new AccountError('ACCOUNT_LOCKED', 429, { retry_after_s: Math.max(1, Math.ceil(remainingMs / 1000)) });
      }
    }

    const matched = await verifyPassword(password, row.password_hash);
    if (!matched) {
      const lockUntil = new Date(now.getTime() + LOGIN_LOCKOUT_MS);
      const updated = await this.pool.query<{ failed_attempts: number; locked_until: Date | string | null }>(
        `UPDATE password_credentials
         SET failed_attempts = CASE
               WHEN locked_until IS NOT NULL AND locked_until <= $2::timestamptz THEN 1
               ELSE failed_attempts + 1
             END,
             locked_until = CASE
               WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until <= $2::timestamptz THEN 1 ELSE failed_attempts + 1 END) >= $3::int
                 THEN $4::timestamptz
               ELSE NULL
             END,
             updated_at = $2::timestamptz
         WHERE account_id = $1
         RETURNING failed_attempts, locked_until`,
        [row.account_id, now, LOGIN_LOCKOUT_THRESHOLD, lockUntil],
      );
      const nextLock = updated.rows[0]?.locked_until;
      if (nextLock && new Date(nextLock).getTime() > now.getTime()) {
        const retryAfterS = Math.max(1, Math.ceil((new Date(nextLock).getTime() - now.getTime()) / 1000));
        throw new AccountError('ACCOUNT_LOCKED', 429, { retry_after_s: retryAfterS });
      }
      throw new AccountError('INVALID_CREDENTIALS', 401);
    }

    await this.pool.query('DELETE FROM web_sessions WHERE expires_at <= $1', [now]);
    return withTransaction(this.pool, async client => {
      const check = await client.query<{ birth_zone: BirthZone }>(
        'SELECT birth_zone FROM accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [row.account_id],
      );
      const live = check.rows[0];
      if (!live) throw new AccountError('INVALID_CREDENTIALS', 401);
      await client.query(
        'UPDATE password_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = $2 WHERE account_id = $1',
        [row.account_id, now],
      );
      const context = await ensureSeat(client, row.account_id, live.birth_zone, initialize);
      await client.query(
        'INSERT INTO web_sessions (token_hash, account_id, expires_at, last_used_at, user_agent) VALUES ($1, $2, $3, $4, $5)',
        [tokenHash, row.account_id, expiresAt, now, safeUa],
      );
      if (previousTokenHash) await client.query('DELETE FROM web_sessions WHERE token_hash = $1', [previousTokenHash]);
      const profile = await queryProfile(client, row.account_id);
      if (!profile) throw new AccountError('INVALID_CREDENTIALS', 401);
      return { accountId: row.account_id, context, profile };
    });
  }

  async linkGoogle({
    accountId,
    subject,
    googleProfile,
  }: Parameters<WebAccounts['linkGoogle']>[0]): Promise<AccountProfile> {
    return withTransaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`oidc:google:${subject}`]);
      const acct = await client.query<{ display_name: string | null; avatar_url: string | null }>(
        'SELECT display_name, avatar_url FROM accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [accountId],
      );
      if (!acct.rows[0]) throw new AccountError('ACCOUNT_NOT_FOUND', 404);

      const existingSubject = await client.query<{ account_id: string }>(
        `SELECT oi.account_id
         FROM oidc_identities oi
         JOIN accounts a USING (account_id)
         WHERE oi.provider = 'google' AND oi.provider_subject = $1 AND a.deleted_at IS NULL`,
        [subject],
      );
      if (existingSubject.rows[0] && existingSubject.rows[0].account_id !== accountId) {
        throw new AccountError('GOOGLE_ALREADY_LINKED', 409);
      }

      if (!existingSubject.rows[0]) {
        const currentLinked = await client.query(
          `SELECT 1 FROM oidc_identities WHERE account_id = $1 AND provider = 'google'`,
          [accountId],
        );
        if (currentLinked.rows.length) throw new AccountError('PROVIDER_ALREADY_LINKED', 409);
        await client.query(
          `INSERT INTO oidc_identities (provider, provider_subject, account_id)
           VALUES ('google', $1, $2)`,
          [subject, accountId],
        );
      }

      const nextName = acct.rows[0].display_name ?? googleProfile?.name ?? null;
      const nextAvatar = acct.rows[0].avatar_url ?? googleProfile?.picture ?? null;
      if (nextName !== acct.rows[0].display_name || nextAvatar !== acct.rows[0].avatar_url) {
        await client.query(
          'UPDATE accounts SET display_name = $2, avatar_url = $3, updated_at = now() WHERE account_id = $1',
          [accountId, nextName, nextAvatar],
        );
      }

      const profile = await queryProfile(client, accountId);
      if (!profile) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      return profile;
    });
  }

  async unlinkGoogle(accountId: string): Promise<AccountProfile> {
    return withTransaction(this.pool, async client => {
      const hasPassword = await client.query(
        'SELECT 1 FROM password_credentials WHERE account_id = $1',
        [accountId],
      );
      if (!hasPassword.rows.length) throw new AccountError('CANNOT_UNLINK_LAST_AUTH', 409);
      await client.query(
        `DELETE FROM oidc_identities WHERE account_id = $1 AND provider = 'google'`,
        [accountId],
      );
      const profile = await queryProfile(client, accountId);
      if (!profile) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      return profile;
    });
  }

  async getProfile(accountId: string): Promise<AccountProfile | undefined> {
    return queryProfile(this.pool, accountId);
  }

  async updateProfile(accountId: string, patch: UpdateProfileInput): Promise<AccountProfile> {
    return withTransaction(this.pool, async client => {
      const sets: string[] = [];
      const params: unknown[] = [accountId];
      if (patch.display_name !== undefined) {
        params.push(patch.display_name);
        sets.push(`display_name = $${params.length}`);
      }
      if (patch.callsign !== undefined) {
        params.push(patch.callsign);
        sets.push(`callsign = $${params.length}`);
      }
      if (sets.length > 0) {
        sets.push('updated_at = now()');
        const updated = await client.query(
          `UPDATE accounts SET ${sets.join(', ')} WHERE account_id = $1 AND deleted_at IS NULL RETURNING account_id`,
          params,
        );
        if (!updated.rows.length) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      }
      const profile = await queryProfile(client, accountId);
      if (!profile) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      return profile;
    });
  }

  async changePassword({
    accountId,
    currentPassword,
    newPassword,
    keepTokenHash,
  }: Parameters<WebAccounts['changePassword']>[0]): Promise<void> {
    const existing = await this.pool.query<{ password_hash: string }>(
      `SELECT pc.password_hash
       FROM password_credentials pc
       JOIN accounts a USING (account_id)
       WHERE pc.account_id = $1 AND a.deleted_at IS NULL`,
      [accountId],
    );
    if (existing.rows[0]) {
      if (!currentPassword) throw new AccountError('INVALID_CURRENT_PASSWORD', 401);
      const ok = await verifyPassword(currentPassword, existing.rows[0].password_hash);
      if (!ok) throw new AccountError('INVALID_CURRENT_PASSWORD', 401);
    }
    const nextHash = await hashPassword(newPassword);
    await withTransaction(this.pool, async client => {
      const acct = await client.query(
        'SELECT 1 FROM accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [accountId],
      );
      if (!acct.rows.length) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      await client.query(
        `INSERT INTO password_credentials (account_id, password_hash)
         VALUES ($1, $2)
         ON CONFLICT (account_id) DO UPDATE
           SET password_hash = EXCLUDED.password_hash, updated_at = now()`,
        [accountId, nextHash],
      );
      if (keepTokenHash) {
        await client.query('DELETE FROM web_sessions WHERE account_id = $1 AND token_hash <> $2', [accountId, keepTokenHash]);
      }
    });
  }

  async deleteAccount(accountId: string, password?: string): Promise<void> {
    const cred = await this.pool.query<{ password_hash: string }>(
      `SELECT pc.password_hash
       FROM password_credentials pc
       JOIN accounts a USING (account_id)
       WHERE pc.account_id = $1 AND a.deleted_at IS NULL`,
      [accountId],
    );
    if (cred.rows[0]) {
      if (!password) throw new AccountError('INVALID_CREDENTIALS', 401);
      const ok = await verifyPassword(password, cred.rows[0].password_hash);
      if (!ok) throw new AccountError('INVALID_CREDENTIALS', 401);
    }
    await withTransaction(this.pool, async client => {
      const res = await client.query(
        'UPDATE accounts SET deleted_at = now(), updated_at = now() WHERE account_id = $1 AND deleted_at IS NULL RETURNING account_id',
        [accountId],
      );
      if (!res.rows.length) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      await client.query('DELETE FROM web_sessions WHERE account_id = $1', [accountId]);
      await client.query('DELETE FROM password_credentials WHERE account_id = $1', [accountId]);
      await client.query('DELETE FROM oidc_identities WHERE account_id = $1', [accountId]);
      await client.query('DELETE FROM web_login_attempts WHERE link_account_id = $1', [accountId]);
      await client.query('DELETE FROM email_verification_codes WHERE account_id = $1', [accountId]);
    });
  }

  async activeSessionCount(accountId: string, now = new Date()): Promise<number> {
    const res = await this.pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM web_sessions WHERE account_id = $1 AND expires_at > $2',
      [accountId, now],
    );
    return Number(res.rows[0]?.count ?? '0');
  }

  async revokeAllSessions(accountId: string, keepTokenHash?: string): Promise<number> {
    const res = keepTokenHash
      ? await this.pool.query(
          'DELETE FROM web_sessions WHERE account_id = $1 AND token_hash <> $2 RETURNING token_hash',
          [accountId, keepTokenHash],
        )
      : await this.pool.query(
          'DELETE FROM web_sessions WHERE account_id = $1 RETURNING token_hash',
          [accountId],
        );
    return res.rows.length;
  }

  async player(tokenHash: string): Promise<WebPlayer | undefined> {
    const result = await this.pool.query<SeatContext & { account_id: string }>(
      `SELECT s.account_id, s.epoch_id, s.seat_id, s.current_civ_gen AS civ_gen
       FROM web_sessions w
       JOIN accounts a USING (account_id)
       JOIN seats s USING (account_id)
       WHERE w.token_hash = $1 AND w.expires_at > now() AND a.deleted_at IS NULL AND s.epoch_id = $2`,
      [tokenHash, WEB_EPOCH_ID],
    );
    const row = result.rows[0];
    if (!row) return;
    const { account_id, ...context } = row;
    return { accountId: account_id, context };
  }

  async signOut(tokenHash: string) {
    await this.pool.query('DELETE FROM web_sessions WHERE token_hash = $1', [tokenHash]);
  }
}
