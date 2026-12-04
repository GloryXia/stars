import pg, { type Pool, type PoolClient } from 'pg';

export type DatabasePool = Pool;
export type DatabaseClient = PoolClient;

export interface SeatContext {
  epoch_id: string;
  seat_id: string;
  civ_gen: number;
}

export type SeatSelection = Omit<SeatContext, 'civ_gen'> & { civ_gen?: number };

export interface StoredGeneration extends SeatContext {
  account_id: string;
  current_civ_gen: number;
  sector_id: string;
  status: 'active' | 'extinct';
  // pg deliberately keeps PostgreSQL bigint as string; callers must check range.
  view_version: string;
  state_snapshot: Record<string, unknown>;
}

export function createDatabasePool(connectionString: string): Pool {
  return new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5_000 });
}

export async function withTransaction<T>(pool: Pool, operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class SeatNotFoundError extends Error {
  constructor() { super('SEAT_NOT_FOUND'); }
}

/** Mutations, command receipts, and projections must commit in this same callback. */
export function withLockedSeat<T>(
  pool: Pool,
  context: SeatSelection,
  operation: (client: PoolClient, generation: StoredGeneration) => Promise<T>,
): Promise<T> {
  return withTransaction(pool, async (client) => {
    const scope = [context.epoch_id, context.seat_id];
    // Take the seat lock first so a waiter sees the generation selected by a committed restart.
    const seats = await client.query<Pick<StoredGeneration, 'account_id' | 'current_civ_gen'>>(
      `SELECT account_id, current_civ_gen FROM seats WHERE epoch_id = $1 AND seat_id = $2 FOR UPDATE`, scope,
    );
    const seat = seats.rows[0];
    if (!seat) throw new SeatNotFoundError();
    const result = await client.query<Omit<StoredGeneration, keyof typeof seat>>(
      `SELECT * FROM civilization_generations WHERE epoch_id = $1 AND seat_id = $2 AND civ_gen = $3 FOR UPDATE`,
      [...scope, context.civ_gen ?? seat.current_civ_gen],
    );
    const generation = result.rows[0];
    if (!generation) throw new SeatNotFoundError();
    return operation(client, { ...generation, ...seat });
  });
}

export { migrate } from './migrate.js';
export { seedDevelopment, DEVELOPMENT_IDS } from './seed.js';
