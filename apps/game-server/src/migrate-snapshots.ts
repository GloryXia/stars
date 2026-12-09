import type { DatabaseClient, DatabasePool } from '@stars/database';
import {
  migrateLegacySnapshotToV12,
  projectSeat,
  type SnapshotMigrationResult,
} from '@stars/sim-core';
import {
  readCrisesRelease,
  readHazardsRelease,
  readMechanicsRelease,
  readPhenomenaRelease,
  readSurveyRelease,
} from './gameplay-config.js';
import type { StoredState } from './repository.js';

export type MigrationDb = Pick<DatabasePool, 'query'> & {
  connect?: DatabasePool['connect'];
};

export interface SnapshotMigrationItem {
  epoch_id: string;
  seat_id: string;
  civ_gen: number;
  outcome: 'empty' | 'already_v12' | 'migrated' | 'failed';
  from_version?: number;
  notes?: string[];
  error?: string;
}

export interface DatabaseMigrationReport {
  dry_run: boolean;
  scanned: number;
  empty: number;
  already_v12: number;
  migrated: number;
  failed: number;
  items: SnapshotMigrationItem[];
}

export interface MigrateDatabaseSnapshotsOptions {
  dryRun?: boolean;
  /** Optional filter for migrating a single seat during targeted canary rollout. */
  seatId?: string;
}

interface GenerationRow {
  epoch_id: string;
  seat_id: string;
  civ_gen: number | string;
  status: string;
  view_version: number | string;
  state_snapshot: unknown;
}

function parseStoredSnapshot(raw: unknown): Partial<StoredState> {
  if (typeof raw === 'string') {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Partial<StoredState>)
      : {};
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Partial<StoredState>;
  }
  return {};
}

async function withOptionalRowLock<T>(
  db: MigrationDb,
  fn: (conn: Pick<DatabaseClient, 'query'>, locked: boolean) => Promise<T>,
): Promise<T> {
  if (!db.connect) return fn(db, false);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client, true);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Scan every row in `civilization_generations` and migrate pre-v12 (`v8..v11`)
 * simulation snapshots to `v12`, refreshing `seat_knowledge_snapshots` in lockstep.
 *
 * - Safe to run repeatedly (already-v12 rows are skipped without writes).
 * - Defaults to `dryRun: true` so operators can inspect exact counts before writing.
 * - When given a real `pg.Pool` (with `connect()`), each migrated row is locked with
 *   `FOR UPDATE` inside its own transaction so online execution cannot race with live seats.
 */
export async function migrateDatabaseSnapshots(
  db: MigrationDb,
  options: MigrateDatabaseSnapshotsOptions = {},
): Promise<DatabaseMigrationReport> {
  const dryRun = options.dryRun ?? true;
  const [surveyRelease, mechanicsRelease, hazardsRelease, phenomenaRelease, crisesRelease] = await Promise.all([
    readSurveyRelease(db),
    readMechanicsRelease(db),
    readHazardsRelease(db),
    readPhenomenaRelease(db),
    readCrisesRelease(db),
  ]);
  const runtime = {
    mechanics: mechanicsRelease.catalog,
    hazards: hazardsRelease,
    phenomena: phenomenaRelease,
    crises: crisesRelease,
  };

  const params: unknown[] = [];
  const where = options.seatId ? (params.push(options.seatId), 'WHERE seat_id = $1') : '';
  const result = await db.query<GenerationRow>(
    `SELECT epoch_id, seat_id, civ_gen, status, view_version, state_snapshot
     FROM civilization_generations
     ${where}
     ORDER BY epoch_id, seat_id, civ_gen`,
    params,
  );

  const report: DatabaseMigrationReport = {
    dry_run: dryRun,
    scanned: result.rows.length,
    empty: 0,
    already_v12: 0,
    migrated: 0,
    failed: 0,
    items: [],
  };

  for (const row of result.rows) {
    const civGen = Number(row.civ_gen);
    const key = { epoch_id: row.epoch_id, seat_id: row.seat_id, civ_gen: civGen };

    const processRow = async (conn: Pick<DatabaseClient, 'query'>, locked: boolean): Promise<SnapshotMigrationItem> => {
      let currentRow = row;
      if (locked) {
        const lockedRes = await conn.query<GenerationRow>(
          `SELECT epoch_id, seat_id, civ_gen, status, view_version, state_snapshot
           FROM civilization_generations
           WHERE epoch_id = $1 AND seat_id = $2 AND civ_gen = $3
           FOR UPDATE`,
          [key.epoch_id, key.seat_id, key.civ_gen],
        );
        if (!lockedRes.rows[0]) {
          return { ...key, outcome: 'empty' };
        }
        currentRow = lockedRes.rows[0];
      }

      const saved = parseStoredSnapshot(currentRow.state_snapshot);
      if (saved.simulation === undefined) {
        if (Object.keys(saved).length === 0) {
          return { ...key, outcome: 'empty' };
        }
        return { ...key, outcome: 'failed', error: 'Snapshot object is missing simulation payload' };
      }

      if (typeof saved.anchor_real_ms !== 'number' || !Number.isFinite(saved.anchor_real_ms)) {
        return { ...key, outcome: 'failed', error: 'Snapshot is missing a finite anchor_real_ms clock' };
      }

      let migrated: SnapshotMigrationResult;
      try {
        migrated = migrateLegacySnapshotToV12(saved.simulation, runtime);
      } catch (err) {
        return {
          ...key,
          outcome: 'failed',
          error: err instanceof Error ? err.message : String(err),
        };
      }

      if (!migrated.migrated) {
        return { ...key, outcome: 'already_v12', from_version: migrated.fromVersion };
      }

      const ctx = migrated.state.context;
      if (ctx.epoch_id !== key.epoch_id || ctx.seat_id !== key.seat_id || ctx.civ_gen !== key.civ_gen) {
        return {
          ...key,
          outcome: 'failed',
          from_version: migrated.fromVersion,
          error: `Context mismatch: row=(${key.epoch_id}/${key.seat_id}/${key.civ_gen}) snapshot=(${ctx.epoch_id}/${ctx.seat_id}/${ctx.civ_gen})`,
        };
      }

      const currentVersion = Number(currentRow.view_version);
      migrated.state.view_version = Math.max(
        migrated.state.view_version,
        Number.isFinite(currentVersion) ? currentVersion : 0,
      ) + 1;

      const projection = projectSeat(
        migrated.state,
        surveyRelease,
        mechanicsRelease.catalog,
        hazardsRelease,
        phenomenaRelease,
        crisesRelease,
      );
      const nextStatus = projection['extinction.report'].extinct ? 'extinct' : 'active';

      if (!dryRun) {
        const nextSnapshot: StoredState = {
          simulation: migrated.state,
          anchor_real_ms: saved.anchor_real_ms,
        };
        await conn.query(
          `UPDATE civilization_generations
           SET state_snapshot = $4, view_version = $5, status = $6, updated_at = now()
           WHERE epoch_id = $1 AND seat_id = $2 AND civ_gen = $3`,
          [
            key.epoch_id,
            key.seat_id,
            key.civ_gen,
            JSON.stringify(nextSnapshot),
            projection.view_version,
            nextStatus,
          ],
        );
        await conn.query(
          `INSERT INTO seat_knowledge_snapshots(epoch_id, seat_id, civ_gen, view_version, observed_sim_ms, projection)
           VALUES($1, $2, $3, $4, $5, $6)
           ON CONFLICT(epoch_id, seat_id, civ_gen) DO UPDATE
           SET view_version = EXCLUDED.view_version,
               observed_sim_ms = EXCLUDED.observed_sim_ms,
               projection = EXCLUDED.projection,
               updated_at = now()`,
          [
            key.epoch_id,
            key.seat_id,
            key.civ_gen,
            projection.view_version,
            Math.ceil(projection.t_sim_s * 1000),
            JSON.stringify(projection),
          ],
        );
      }

      return {
        ...key,
        outcome: 'migrated',
        from_version: migrated.fromVersion,
        notes: migrated.notes,
      };
    };

    try {
      const item = dryRun
        ? await processRow(db, false)
        : await withOptionalRowLock(db, processRow);
      report.items.push(item);
      if (item.outcome === 'empty') report.empty++;
      else if (item.outcome === 'already_v12') report.already_v12++;
      else if (item.outcome === 'migrated') report.migrated++;
      else report.failed++;
    } catch (err) {
      report.failed++;
      report.items.push({
        ...key,
        outcome: 'failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return report;
}
