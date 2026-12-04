import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_ENUM_REGISTRY,
  DEFAULT_MECHANICS,
  DEV_CONTEXT,
  LAUNCH_ENUM_REGISTRY,
  LAUNCH_MECHANICS,
  LAUNCH_SURVEY,
  type EnumRegistryRelease,
  type MechanicsRelease,
} from '@stars/contracts';
import type { DatabasePool } from '@stars/database';
import { createApp, DEV_ACCOUNT_ID } from './app.js';
import type { SeatRepository } from './repository.js';

const ADMIN_TOKEN = 'admin-secret-token-for-testing-32-chars!!';
const PLAYER_TOKEN = 'player-dev-token-for-testing-32-chars!!';
const adminHeaders = { authorization: `Bearer ${ADMIN_TOKEN}` };
const playerHeaders = { authorization: `Bearer ${PLAYER_TOKEN}` };

const dummyRepo: SeatRepository = {
  async ready() {},
  async transaction() {
    throw new Error('Not used in admin API test');
  },
};

describe('multi-module admin config, version governance, and ops monitoring APIs', () => {
  let db: PGlite;
  let app: ReturnType<typeof createApp>['app'];

  beforeAll(async () => {
    db = new PGlite();
    const migDir = new URL('../../../packages/database/migrations/', import.meta.url);
    for (const file of ['0001_foundation.sql', '0002_web_accounts.sql', '0003_gameplay_releases.sql']) {
      await db.exec(await readFile(new URL(file, migDir), 'utf8'));
    }

    // Seed sample runtime data for ops monitoring endpoints (seats_current_generation_fk is DEFERRABLE).
    await db.transaction(async (tx) => {
      await tx.query('INSERT INTO accounts(account_id) VALUES ($1)', [DEV_ACCOUNT_ID]);
      await tx.query('INSERT INTO epochs(epoch_id, galaxy_seed) VALUES ($1, $2)', [DEV_CONTEXT.epoch_id, 'test-seed']);
      await tx.query('INSERT INTO sectors(epoch_id, sector_id) VALUES ($1, $2)', [DEV_CONTEXT.epoch_id, 'SEC-R25-A001-ZM']);
      await tx.query('INSERT INTO seats(epoch_id, seat_id, account_id, current_civ_gen) VALUES ($1, $2, $3, 1)', [
        DEV_CONTEXT.epoch_id, DEV_CONTEXT.seat_id, DEV_ACCOUNT_ID,
      ]);
      await tx.query(
        `INSERT INTO civilization_generations(epoch_id, seat_id, civ_gen, sector_id, status, view_version)
         VALUES ($1, $2, 1, 'SEC-R25-A001-ZM', 'active', 3)`,
        [DEV_CONTEXT.epoch_id, DEV_CONTEXT.seat_id],
      );
      await tx.query(
        `INSERT INTO seat_knowledge_snapshots(epoch_id, seat_id, civ_gen, view_version, observed_sim_ms, projection)
         VALUES ($1, $2, 1, 3, 1000000, $3::jsonb)`,
        [
          DEV_CONTEXT.epoch_id,
          DEV_CONTEXT.seat_id,
          JSON.stringify({
            t_sim_s: 31_557_600 * 42,
            'self.telemetry': { k_value: 0.612, sdi_total: 18.5, controlled_node_count: 2, stage: 'multi_star' },
            'extinction.report': { extinct: false, posthumous_callbacks: [] },
          }),
        ],
      );
      await tx.query(
        `INSERT INTO command_receipts(epoch_id, seat_id, civ_gen, principal_kind, command_id, payload_hash, http_status, result)
         VALUES ($1, $2, 1, 'human', '019a8700-0000-7000-8000-000000000010', $3, 200, '{"accepted":true}')`,
        [DEV_CONTEXT.epoch_id, DEV_CONTEXT.seat_id, 'a'.repeat(64)],
      );
    });

    const queryConn: Pick<DatabasePool, 'query'> = {
      query: ((text: string, params?: unknown[]) => db.query(text, params)) as unknown as DatabasePool['query'],
    };
    app = createApp({
      admin: { token: ADMIN_TOKEN, db: queryConn },
      configDb: queryConn,
      repository: dummyRepo,
      devToken: PLAYER_TOKEN,
    }).app;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it('enforces admin auth on all gameplay and ops endpoints', async () => {
    expect((await app.inject({ url: '/api/admin/gameplay/modules' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/admin/gameplay/mechanics', headers: playerHeaders })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/admin/ops/overview', headers: playerHeaders })).statusCode).toBe(401);
  });

  it('lists modules, publishes mechanics & enums with optimistic locking, and supports history & rollback', async () => {
    const initialMods = (await app.inject({ url: '/api/admin/gameplay/modules', headers: adminHeaders })).json();
    expect(initialMods.modules.map((m: { module: string }) => m.module)).toEqual(['exploration', 'mechanics', 'enums']);

    // Default v0 values before any publish.
    expect((await app.inject({ url: '/api/admin/gameplay/mechanics', headers: adminHeaders })).json()).toEqual(LAUNCH_MECHANICS);
    expect((await app.inject({ url: '/api/admin/gameplay/enums', headers: adminHeaders })).json()).toEqual(LAUNCH_ENUM_REGISTRY);
    expect((await app.inject({ url: '/api/admin/gameplay/exploration', headers: adminHeaders })).json()).toEqual(LAUNCH_SURVEY);

    // Publish mechanics v1 and verify concurrent stale write returns 409.
    const mechDraft: MechanicsRelease = {
      revision: 0,
      catalog: structuredClone(DEFAULT_MECHANICS),
    };
    mechDraft.catalog.sentinel.slot_cooldown_real_s = 90;
    mechDraft.catalog.operations.rays.induce_grb.enabled = false;

    const [r1, r2] = await Promise.all([
      app.inject({ method: 'PUT', url: '/api/admin/gameplay/mechanics', headers: adminHeaders, payload: mechDraft }),
      app.inject({ method: 'PUT', url: '/api/admin/gameplay/mechanics', headers: adminHeaders, payload: mechDraft }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);

    // Publish mechanics v2.
    const mechV2: MechanicsRelease = {
      revision: 1,
      catalog: structuredClone(mechDraft.catalog),
    };
    mechV2.catalog.sentinel.slot_cooldown_real_s = 120;
    const v2Res = await app.inject({ method: 'PUT', url: '/api/admin/gameplay/mechanics', headers: adminHeaders, payload: mechV2 });
    expect(v2Res.statusCode).toBe(200);
    expect(v2Res.json().revision).toBe(2);

    // Check history and inspect revision v1 & v0.
    const hist = (await app.inject({ url: '/api/admin/gameplay/mechanics/history', headers: adminHeaders })).json();
    expect(hist.history.map((h: { revision: number }) => h.revision)).toEqual([2, 1]);

    const rev0 = (await app.inject({ url: '/api/admin/gameplay/mechanics/revisions/0', headers: adminHeaders })).json();
    expect(rev0.catalog.sentinel.slot_cooldown_real_s).toBe(60);

    // Roll back v2 -> v1 content (creates v3 preserving audit history).
    const rbRes = await app.inject({
      method: 'POST',
      url: '/api/admin/gameplay/mechanics/rollback',
      headers: adminHeaders,
      payload: { expected_revision: 2, target_revision: 1 },
    });
    expect(rbRes.statusCode).toBe(200);
    expect(rbRes.json().revision).toBe(3);
    expect(rbRes.json().catalog.sentinel.slot_cooldown_real_s).toBe(90);

    // Publish enums v1 and verify public /api/gameplay/dictionary reflects i18n override.
    const enumDraft: EnumRegistryRelease = {
      revision: 0,
      catalog: structuredClone(DEFAULT_ENUM_REGISTRY),
    };
    const stealthGroup = enumDraft.catalog.groups.find(g => g.id === 'stealth_modes')!;
    stealthGroup.items.find(i => i.code === 'emcon')!.label['zh-CN'] = '全向电磁静默';

    const enumPub = await app.inject({ method: 'PUT', url: '/api/admin/gameplay/enums', headers: adminHeaders, payload: enumDraft });
    expect(enumPub.statusCode).toBe(200);
    expect(enumPub.json().revision).toBe(1);

    const dictRes = await app.inject({ url: '/api/gameplay/dictionary' });
    expect(dictRes.statusCode).toBe(200);
    const dict = dictRes.json();
    expect(dict.enums.revision).toBe(1);
    expect(dict.mechanics_revision).toBe(3);
    expect(dict.i18n_overrides['zh-CN'].stealth_emcon).toBe('全向电磁静默');
  });

  it('serves live ops overview, seat search/detail, sector aggregation, and command receipts', async () => {
    const overview = (await app.inject({ url: '/api/admin/ops/overview', headers: adminHeaders })).json();
    expect(overview.counts).toMatchObject({
      accounts: 1,
      seats: 1,
      active_generations: 1,
      extinct_generations: 0,
      sectors_in_use: 1,
      receipts_total: 1,
    });
    expect(overview.counts.epochs).toBeGreaterThanOrEqual(1);

    const seats = (await app.inject({ url: '/api/admin/ops/seats?status=active&q=SEC-R25', headers: adminHeaders })).json();
    expect(seats.total).toBe(1);
    expect(seats.items[0]).toMatchObject({
      seat_id: DEV_CONTEXT.seat_id,
      sector_id: 'SEC-R25-A001-ZM',
      k_value: 0.612,
      sdi_total: 18.5,
      controlled_nodes: 2,
    });

    const detail = (await app.inject({
      url: `/api/admin/ops/seats/${DEV_CONTEXT.epoch_id}/${DEV_CONTEXT.seat_id}`,
      headers: adminHeaders,
    })).json();
    expect(detail.generations).toHaveLength(1);
    expect(detail.recent_receipts).toHaveLength(1);
    expect(detail.projection['self.telemetry'].stage).toBe('multi_star');

    const sectors = (await app.inject({ url: '/api/admin/ops/sectors', headers: adminHeaders })).json();
    expect(sectors.items[0]).toMatchObject({
      sector_id: 'SEC-R25-A001-ZM',
      active_count: 1,
      extinct_count: 0,
    });

    const receipts = (await app.inject({ url: '/api/admin/ops/receipts?principal=human&status_class=ok', headers: adminHeaders })).json();
    expect(receipts.items).toHaveLength(1);
    expect(receipts.items[0].http_status).toBe(200);
  });
});
