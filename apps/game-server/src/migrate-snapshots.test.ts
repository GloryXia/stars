import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEV_CONTEXT, SIM_SECONDS_PER_YEAR, seatViewSchema, type SeatContext } from '@stars/contracts';
import type { DatabasePool } from '@stars/database';
import { advanceSimulation, createCivilization, type SimulationState } from '@stars/sim-core';
import { createApp, DEV_ACCOUNT_ID } from './app.js';
import { migrateDatabaseSnapshots } from './migrate-snapshots.js';
import type { SeatRepository, SeatTransaction, StoredState } from './repository.js';
import { prepareImportedLocalSeat } from './web-auth.js';

function makeV11StoredState(
  context: SeatContext,
  seed: string,
  options: { extinct?: boolean; anchorRealMs?: number } = {},
): StoredState {
  const base = createCivilization({ context, seed });
  advanceSimulation(base, 30);
  const raw = structuredClone(base) as unknown as Record<string, unknown>;
  const tSimMs = Number(raw.t_sim_ms);
  const yearMs = SIM_SECONDS_PER_YEAR * 1000;

  raw.snapshot_version = 11;
  delete raw.hazards;
  delete raw.defense_policy;
  delete raw.beacon;

  raw.b1a = {
    seed: `${seed}:b1a`,
    impact_sim_ms: tSimMs + 10 * yearMs,
    last_checked_sim_ms: tSimMs,
  };
  raw.cataclysms = {
    seed: `${seed}:cataclysms`,
    next_b2_sim_ms: tSimMs + 6 * yearMs,
    next_b3_sim_ms: tSimMs + 14 * yearMs,
    b4_bursts: [],
    recent_events: [],
  };
  raw.sentinel = {
    enabled: true,
    auto_intercept_b1a: true,
    auto_shelter_storm: false,
  };
  const evo = raw.evolution as Record<string, unknown>;
  (evo.home_facilities as Record<string, unknown>).extractor = { count: 1, installed_t: 20 };
  evo.tech_levels_5 = { obs: 1, strike: 2, persist: 1, stealth: 1, beacon: 1 };
  raw.extinction = options.extinct
    ? {
        extinct: true,
        cause: 'B4_Supernova',
        t_extinct_sim_s: Math.max(1, tSimMs / 1000 - 5),
        posthumous_callbacks: [],
      }
    : { extinct: false, posthumous_callbacks: [] };

  return {
    simulation: raw as unknown as StoredState['simulation'],
    anchor_real_ms: options.anchorRealMs ?? 1_700_000_000_000,
  };
}

describe('existing player v11->v12 SQL batch migration and zero-downtime fallback', () => {
  let db: PGlite;
  let queryConn: Pick<DatabasePool, 'query'>;

  const EPOCH = DEV_CONTEXT.epoch_id;
  const SEAT_ACTIVE_V11 = '00000000-0000-4000-8000-000000000101';
  const SEAT_EXTINCT_V11 = '00000000-0000-4000-8000-000000000102';
  const SEAT_ALREADY_V12 = '00000000-0000-4000-8000-000000000103';
  const SEAT_EMPTY = '00000000-0000-4000-8000-000000000104';
  const SEAT_LIVE_FALLBACK = DEV_CONTEXT.seat_id;

  beforeAll(async () => {
    db = new PGlite();
    const migDir = new URL('../../../packages/database/migrations/', import.meta.url);
    for (const file of [
      '0001_foundation.sql',
      '0002_web_accounts.sql',
      '0003_gameplay_releases.sql',
      '0004_account_system.sql',
      '0005_email_verification_codes.sql',
      '0006_account_security_flows.sql',
    ]) {
      await db.exec(await readFile(new URL(file, migDir), 'utf8'));
    }

    queryConn = {
      query: ((text: string, params?: unknown[]) => db.query(text, params)) as unknown as DatabasePool['query'],
    };

    const activeV11 = makeV11StoredState(
      { epoch_id: EPOCH, seat_id: SEAT_ACTIVE_V11, civ_gen: 1 },
      'db-active-v11',
    );
    const extinctV11 = makeV11StoredState(
      { epoch_id: EPOCH, seat_id: SEAT_EXTINCT_V11, civ_gen: 1 },
      'db-extinct-v11',
      { extinct: true },
    );
    const alreadyV12: StoredState = {
      simulation: createCivilization({
        context: { epoch_id: EPOCH, seat_id: SEAT_ALREADY_V12, civ_gen: 1 },
        seed: 'db-already-v12',
      }),
      anchor_real_ms: 1_700_000_000_000,
    };

    await db.transaction(async tx => {
      await tx.query('INSERT INTO accounts(account_id) VALUES ($1)', [DEV_ACCOUNT_ID]);
      await tx.query('INSERT INTO epochs(epoch_id, galaxy_seed) VALUES ($1, $2)', [EPOCH, 'mig-test-galaxy']);
      await tx.query('INSERT INTO sectors(epoch_id, sector_id) VALUES ($1, $2)', [EPOCH, 'SEC-MIG-01']);

      const rows: Array<{ seatId: string; status: string; snapshot: unknown; viewVersion: number }> = [
        { seatId: SEAT_ACTIVE_V11, status: 'active', snapshot: activeV11, viewVersion: 4 },
        { seatId: SEAT_EXTINCT_V11, status: 'extinct', snapshot: extinctV11, viewVersion: 7 },
        { seatId: SEAT_ALREADY_V12, status: 'active', snapshot: alreadyV12, viewVersion: 2 },
        { seatId: SEAT_EMPTY, status: 'active', snapshot: {}, viewVersion: 0 },
      ];
      for (const r of rows) {
        await tx.query(
          `INSERT INTO seats(epoch_id, seat_id, account_id, current_civ_gen) VALUES ($1, $2, $3, 1)`,
          [EPOCH, r.seatId, DEV_ACCOUNT_ID],
        );
        await tx.query(
          `INSERT INTO civilization_generations(epoch_id, seat_id, civ_gen, sector_id, status, view_version, state_snapshot)
           VALUES ($1, $2, 1, 'SEC-MIG-01', $3, $4, $5::jsonb)`,
          [EPOCH, r.seatId, r.status, r.viewVersion, JSON.stringify(r.snapshot)],
        );
      }
    });
  }, 30_000);

  afterAll(async () => {
    await db.close();
  });

  it('dry-run reports exact migration counts without mutating PostgreSQL rows', async () => {
    const report = await migrateDatabaseSnapshots(queryConn, { dryRun: true });
    expect(report.dry_run).toBe(true);
    expect(report.scanned).toBe(4);
    expect(report.migrated).toBe(2);
    expect(report.already_v12).toBe(1);
    expect(report.empty).toBe(1);
    expect(report.failed).toBe(0);

    // Confirm DB rows are still untouched (still v11)
    const check = await db.query<{ ver: string }>(
      `SELECT state_snapshot->'simulation'->>'snapshot_version' AS ver
       FROM civilization_generations WHERE seat_id = $1`,
      [SEAT_ACTIVE_V11],
    );
    expect(check.rows[0]?.ver).toBe('11');
  });

  it('apply migrates v11 rows to v12, refreshes seat_knowledge_snapshots, and is idempotent', async () => {
    const applied = await migrateDatabaseSnapshots(queryConn, { dryRun: false });
    expect(applied.dry_run).toBe(false);
    expect(applied.scanned).toBe(4);
    expect(applied.migrated).toBe(2);
    expect(applied.already_v12).toBe(1);
    expect(applied.empty).toBe(1);
    expect(applied.failed).toBe(0);

    // Verify migrated active row
    const activeRow = await db.query<{ ver: string; status: string; view_version: number }>(
      `SELECT state_snapshot->'simulation'->>'snapshot_version' AS ver, status, view_version
       FROM civilization_generations WHERE seat_id = $1`,
      [SEAT_ACTIVE_V11],
    );
    expect(activeRow.rows[0]?.ver).toBe('12');
    expect(activeRow.rows[0]?.status).toBe('active');
    expect(Number(activeRow.rows[0]?.view_version)).toBeGreaterThan(4);

    // Verify migrated extinct row + projection schema
    const extinctProj = await db.query<{ projection: unknown }>(
      `SELECT projection FROM seat_knowledge_snapshots WHERE seat_id = $1`,
      [SEAT_EXTINCT_V11],
    );
    const parsedExtinct = seatViewSchema.parse(extinctProj.rows[0]?.projection);
    expect(parsedExtinct['extinction.report'].extinct).toBe(true);
    if (parsedExtinct['extinction.report'].extinct) {
      expect(parsedExtinct['extinction.report'].cause).toBe('Supernova_Blast');
    }

    // Re-running apply is completely idempotent (0 new migrations)
    const rerun = await migrateDatabaseSnapshots(queryConn, { dryRun: false });
    expect(rerun.scanned).toBe(4);
    expect(rerun.migrated).toBe(0);
    expect(rerun.already_v12).toBe(3);
    expect(rerun.empty).toBe(1);
    expect(rerun.failed).toBe(0);
  });

  it('zero-downtime runtime fallback loads an unmigrated v11 seat on GET /api/dev/bootstrap and upgrades it to v12', async () => {
    const fixedNow = 1_700_000_060_000;
    let stored: StoredState = makeV11StoredState(DEV_CONTEXT, 'live-fallback-v11', {
      anchorRealMs: fixedNow - 10_000,
    });

    const repo: SeatRepository = {
      async ready() {},
      async transaction(_scope, _accountId, fn) {
        const tx: SeatTransaction = {
          context: DEV_CONTEXT,
          isCurrent: true,
          snapshot: stored,
          async save(nextState) {
            stored = nextState;
          },
          async receipt() { return undefined; },
          async record() {},
        };
        return fn(tx);
      },
    };

    const devToken = 'dev-token-for-migration-fallback-test-32!';
    const { app } = createApp({
      repository: repo,
      configDb: queryConn,
      devToken,
      now: () => fixedNow,
    });

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/dev/bootstrap',
        headers: { authorization: `Bearer ${devToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { view: unknown };
      const view = seatViewSchema.parse(body.view);
      expect(view.seat_id).toBe(SEAT_LIVE_FALLBACK);
      expect((stored.simulation as SimulationState).snapshot_version).toBe(12);
    } finally {
      await app.close();
    }
  });

  it('prepareImportedLocalSeat accepts a legacy v11 guest localStorage snapshot and converts it to v12', () => {
    const nowMs = 1_700_000_100_000;
    const legacyLocal = makeV11StoredState(
      { epoch_id: EPOCH, seat_id: '00000000-0000-4000-8000-000000009999', civ_gen: 1 },
      'guest-local-v11',
      { anchorRealMs: nowMs - 5_000 },
    );
    const imported = prepareImportedLocalSeat(
      {
        anchor_real_ms: legacyLocal.anchor_real_ms,
        simulation: legacyLocal.simulation as unknown as Record<string, unknown>,
      },
      DEV_CONTEXT,
      nowMs,
    );
    const migratedSim = imported.simulation as SimulationState;
    expect(migratedSim.snapshot_version).toBe(12);
    expect(migratedSim.context).toEqual(DEV_CONTEXT);
  });
});
