import { randomUUID } from 'node:crypto';
import type {
  AccountProfile,
  AuthProvider,
  BirthZone,
  SeatContext,
  UpdateProfileInput,
} from '@stars/contracts';
import { withTransaction, type DatabaseClient, type DatabasePool } from '@stars/database';
import type { GoogleIdentityProfile } from './google-oidc.js';
import { dummyPasswordCheck, hashPassword, verifyPassword } from './password.js';
import type { StoredState } from './repository.js';

const WEB_EPOCH_ID = '00000000-0000-4000-8000-000000000004';
const WEB_SECTOR_ID = 'web-starter';

export class AccountError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode: number,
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

export interface WebAccounts {
  beginLogin(tokenHash: string, attempt: LoginAttempt, expiresAt: Date): Promise<void>;
  consumeLogin(tokenHash: string, state: string): Promise<LoginAttempt | undefined>;
  signIn(input: {
    subject: string;
    googleProfile?: GoogleIdentityProfile;
    tokenHash: string;
    previousTokenHash?: string;
    expiresAt: Date;
    initialize: (context: SeatContext, birthZone: BirthZone) => StoredState;
  }): Promise<void>;
  registerWithPassword(input: {
    email: string;
    password: string;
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
  player(tokenHash: string): Promise<WebPlayer | undefined>;
  signOut(tokenHash: string): Promise<void>;
}

interface AccountRow {
  account_id: string;
  email: string | null;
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
  await client.query(
    `INSERT INTO seats (epoch_id, seat_id, account_id, current_civ_gen)
     VALUES ($1, $2, $3, $4)`,
    [context.epoch_id, context.seat_id, accountId, context.civ_gen],
  );
  await client.query(
    `INSERT INTO civilization_generations (epoch_id, seat_id, civ_gen, sector_id, state_snapshot)
     VALUES ($1, $2, $3, $4, $5)`,
    [context.epoch_id, context.seat_id, context.civ_gen, WEB_SECTOR_ID, JSON.stringify(snapshot)],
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

  async signIn({
    subject,
    googleProfile,
    tokenHash,
    previousTokenHash,
    expiresAt,
    initialize,
  }: Parameters<WebAccounts['signIn']>[0]) {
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
          `INSERT INTO accounts (account_id, email, display_name, avatar_url, birth_zone)
           VALUES ($1, $2, $3, $4, $5)`,
          [accountId, emailToStore, googleProfile?.name ?? null, googleProfile?.picture ?? null, birthZone],
        );
        await client.query(
          `INSERT INTO oidc_identities (provider, provider_subject, account_id)
           VALUES ('google', $1, $2)`,
          [subject, accountId],
        );
      }
      await ensureSeat(client, accountId, birthZone, initialize);
      await client.query(
        'INSERT INTO web_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)',
        [tokenHash, accountId, expiresAt],
      );
      if (previousTokenHash) await client.query('DELETE FROM web_sessions WHERE token_hash = $1', [previousTokenHash]);
    });
  }

  async registerWithPassword({
    email,
    password,
    displayName,
    callsign,
    birthZone,
    tokenHash,
    previousTokenHash,
    expiresAt,
    initialize,
  }: Parameters<WebAccounts['registerWithPassword']>[0]): Promise<AuthenticatedResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const passwordHash = await hashPassword(password);
    await this.pool.query('DELETE FROM web_sessions WHERE expires_at <= now()');
    return withTransaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${normalizedEmail}`]);
      const existing = await client.query(
        'SELECT 1 FROM accounts WHERE lower(email) = $1 AND deleted_at IS NULL',
        [normalizedEmail],
      );
      if (existing.rows.length) throw new AccountError('EMAIL_ALREADY_REGISTERED', 409);

      const accountId = randomUUID();
      await client.query(
        `INSERT INTO accounts (account_id, email, display_name, callsign, birth_zone)
         VALUES ($1, $2, $3, $4, $5)`,
        [accountId, normalizedEmail, displayName ?? null, callsign ?? null, birthZone],
      );
      await client.query(
        `INSERT INTO password_credentials (account_id, password_hash)
         VALUES ($1, $2)`,
        [accountId, passwordHash],
      );
      const context = await ensureSeat(client, accountId, birthZone, initialize);
      await client.query(
        'INSERT INTO web_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)',
        [tokenHash, accountId, expiresAt],
      );
      if (previousTokenHash) await client.query('DELETE FROM web_sessions WHERE token_hash = $1', [previousTokenHash]);
      const profile = await queryProfile(client, accountId);
      if (!profile) throw new AccountError('ACCOUNT_NOT_FOUND', 404);
      return { accountId, context, profile };
    });
  }

  async loginWithPassword({
    email,
    password,
    tokenHash,
    previousTokenHash,
    expiresAt,
    initialize,
  }: Parameters<WebAccounts['loginWithPassword']>[0]): Promise<AuthenticatedResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const lookup = await this.pool.query<{
      account_id: string;
      birth_zone: BirthZone;
      password_hash: string | null;
    }>(
      `SELECT a.account_id, a.birth_zone, pc.password_hash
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
    const matched = await verifyPassword(password, row.password_hash);
    if (!matched) throw new AccountError('INVALID_CREDENTIALS', 401);

    await this.pool.query('DELETE FROM web_sessions WHERE expires_at <= now()');
    return withTransaction(this.pool, async client => {
      const check = await client.query<{ birth_zone: BirthZone }>(
        'SELECT birth_zone FROM accounts WHERE account_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [row.account_id],
      );
      const live = check.rows[0];
      if (!live) throw new AccountError('INVALID_CREDENTIALS', 401);
      const context = await ensureSeat(client, row.account_id, live.birth_zone, initialize);
      await client.query(
        'INSERT INTO web_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)',
        [tokenHash, row.account_id, expiresAt],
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
      if (patch.birth_zone !== undefined) {
        params.push(patch.birth_zone);
        sets.push(`birth_zone = $${params.length}`);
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
    });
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
