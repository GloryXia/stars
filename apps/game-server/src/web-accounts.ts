import { randomUUID } from 'node:crypto';
import type { SeatContext } from '@stars/contracts';
import { withTransaction, type DatabasePool } from '@stars/database';
import type { StoredState } from './repository.js';

const WEB_EPOCH_ID = '00000000-0000-4000-8000-000000000004';
const WEB_SECTOR_ID = 'web-starter';

export interface LoginAttempt { state: string; nonce: string; verifier: string }
export interface WebPlayer { accountId: string; context: SeatContext }
export interface WebAccounts {
  beginLogin(tokenHash: string, attempt: LoginAttempt, expiresAt: Date): Promise<void>;
  consumeLogin(tokenHash: string, state: string): Promise<LoginAttempt | undefined>;
  signIn(input: {
    subject: string; tokenHash: string; previousTokenHash?: string; expiresAt: Date;
    initialize: (context: SeatContext) => StoredState;
  }): Promise<void>;
  player(tokenHash: string): Promise<WebPlayer | undefined>;
  signOut(tokenHash: string): Promise<void>;
}

export class PostgresWebAccounts implements WebAccounts {
  constructor(private readonly pool: DatabasePool) {}

  async beginLogin(tokenHash: string, attempt: LoginAttempt, expiresAt: Date) {
    await this.pool.query('DELETE FROM web_login_attempts WHERE expires_at <= now()');
    await this.pool.query(`INSERT INTO web_login_attempts (token_hash, state, nonce, verifier, expires_at)
      VALUES ($1, $2, $3, $4, $5)`, [tokenHash, attempt.state, attempt.nonce, attempt.verifier, expiresAt]);
  }

  async consumeLogin(tokenHash: string, state: string) {
    const result = await this.pool.query<LoginAttempt>(`DELETE FROM web_login_attempts
      WHERE token_hash = $1 AND state = $2 AND expires_at > now() RETURNING state, nonce, verifier`, [tokenHash, state]);
    return result.rows[0];
  }

  async signIn({ subject, tokenHash, previousTokenHash, expiresAt, initialize }: Parameters<WebAccounts['signIn']>[0]) {
    await this.pool.query('DELETE FROM web_sessions WHERE expires_at <= now()');
    await withTransaction(this.pool, async client => {
      // Serialize the first OAuth callbacks for the same identity across gateway processes.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`oidc:google:${subject}`]);
      const identity = await client.query<{ account_id: string }>(`SELECT account_id FROM oidc_identities
        WHERE provider = 'google' AND provider_subject = $1`, [subject]);
      const accountId = identity.rows[0]?.account_id ?? randomUUID();
      if (!identity.rows.length) {
        await client.query('INSERT INTO accounts (account_id) VALUES ($1)', [accountId]);
        await client.query(`INSERT INTO oidc_identities (provider, provider_subject, account_id)
          VALUES ('google', $1, $2)`, [subject, accountId]);
      }
      const seat = await client.query('SELECT 1 FROM seats WHERE epoch_id = $1 AND account_id = $2', [WEB_EPOCH_ID, accountId]);
      if (!seat.rowCount) {
        const context = { epoch_id: WEB_EPOCH_ID, seat_id: randomUUID(), civ_gen: 1 };
        const snapshot = initialize(context);
        await client.query(`INSERT INTO seats (epoch_id, seat_id, account_id, current_civ_gen)
          VALUES ($1, $2, $3, $4)`, [context.epoch_id, context.seat_id, accountId, context.civ_gen]);
        await client.query(`INSERT INTO civilization_generations (epoch_id, seat_id, civ_gen, sector_id, state_snapshot)
          VALUES ($1, $2, $3, $4, $5)`, [context.epoch_id, context.seat_id, context.civ_gen, WEB_SECTOR_ID, JSON.stringify(snapshot)]);
      }
      await client.query('INSERT INTO web_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)', [tokenHash, accountId, expiresAt]);
      if (previousTokenHash) await client.query('DELETE FROM web_sessions WHERE token_hash = $1', [previousTokenHash]);
    });
  }

  async player(tokenHash: string): Promise<WebPlayer | undefined> {
    const result = await this.pool.query<SeatContext & { account_id: string }>(`SELECT s.account_id, s.epoch_id, s.seat_id, s.current_civ_gen AS civ_gen
      FROM web_sessions w JOIN seats s USING (account_id)
      WHERE w.token_hash = $1 AND w.expires_at > now() AND s.epoch_id = $2`, [tokenHash, WEB_EPOCH_ID]);
    const row = result.rows[0];
    if (!row) return;
    const { account_id, ...context } = row;
    return { accountId: account_id, context };
  }

  async signOut(tokenHash: string) {
    await this.pool.query('DELETE FROM web_sessions WHERE token_hash = $1', [tokenHash]);
  }
}
