import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_CRISES_CATALOG,
  DEFAULT_ENUM_REGISTRY,
  DEFAULT_HAZARDS_CATALOG,
  DEFAULT_MECHANICS,
  DEFAULT_PHENOMENA_CATALOG,
  DEV_CONTEXT,
  LAUNCH_ENUM_REGISTRY,
  LAUNCH_HAZARDS,
  LAUNCH_MECHANICS,
  LAUNCH_SURVEY,
  type CrisesRelease,
  type EnumRegistryRelease,
  type HazardsRelease,
  type MechanicsRelease,
  type PhenomenaRelease,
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
    for (const file of ['0001_foundation.sql', '0002_web_accounts.sql', '0003_gameplay_releases.sql', '0008_funnel_metrics.sql']) {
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
            'extinction.report': { extinct: false },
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
    expect(initialMods.modules.map((m: { module: string }) => m.module)).toEqual([
      'exploration',
      'mechanics',
      'enums',
      'hazards',
      'phenomena',
      'crises',
    ]);

    // Default v0 values before any publish.
    expect((await app.inject({ url: '/api/admin/gameplay/mechanics', headers: adminHeaders })).json()).toEqual(LAUNCH_MECHANICS);
    expect((await app.inject({ url: '/api/admin/gameplay/enums', headers: adminHeaders })).json()).toEqual(LAUNCH_ENUM_REGISTRY);
    expect((await app.inject({ url: '/api/admin/gameplay/exploration', headers: adminHeaders })).json()).toEqual(LAUNCH_SURVEY);
    expect((await app.inject({ url: '/api/admin/gameplay/hazards', headers: adminHeaders })).json()).toEqual(LAUNCH_HAZARDS);

    // Publish mechanics v1 and verify concurrent stale write returns 409.
    const mechDraft: MechanicsRelease = {
      revision: 0,
      catalog: structuredClone(DEFAULT_MECHANICS),
    };
    mechDraft.catalog.beacon.ping_cooldown_years = 8;
    mechDraft.catalog.stability.auto_detach_sdi_threshold = 75;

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
    mechV2.catalog.beacon.ping_cooldown_years = 12;
    const v2Res = await app.inject({ method: 'PUT', url: '/api/admin/gameplay/mechanics', headers: adminHeaders, payload: mechV2 });
    expect(v2Res.statusCode).toBe(200);
    expect(v2Res.json().revision).toBe(2);

    // Check history and inspect revision v1 & v0.
    const hist = (await app.inject({ url: '/api/admin/gameplay/mechanics/history', headers: adminHeaders })).json();
    expect(hist.history.map((h: { revision: number }) => h.revision)).toEqual([2, 1]);

    const rev0 = (await app.inject({ url: '/api/admin/gameplay/mechanics/revisions/0', headers: adminHeaders })).json();
    expect(rev0.catalog.beacon.ping_cooldown_years).toBe(5);

    // Roll back v2 -> v1 content (creates v3 preserving audit history).
    const rbRes = await app.inject({
      method: 'POST',
      url: '/api/admin/gameplay/mechanics/rollback',
      headers: adminHeaders,
      payload: { expected_revision: 2, target_revision: 1 },
    });
    expect(rbRes.statusCode).toBe(200);
    expect(rbRes.json().revision).toBe(3);
    expect(rbRes.json().catalog.beacon.ping_cooldown_years).toBe(8);

    // Publish enums v1 and verify public /api/gameplay/dictionary reflects i18n override.
    const enumDraft: EnumRegistryRelease = {
      revision: 0,
      catalog: structuredClone(DEFAULT_ENUM_REGISTRY),
    };
    const dimGroup = enumDraft.catalog.groups.find(g => g.id === 'construction_dimensions')!;
    dimGroup.items.find(i => i.code === 'observatory')!.label['zh-CN'] = '全天深空巡天台';

    const enumPub = await app.inject({ method: 'PUT', url: '/api/admin/gameplay/enums', headers: adminHeaders, payload: enumDraft });
    expect(enumPub.statusCode).toBe(200);
    expect(enumPub.json().revision).toBe(1);

    const dictRes = await app.inject({ url: '/api/gameplay/dictionary' });
    expect(dictRes.statusCode).toBe(200);
    const dict = dictRes.json();
    expect(dict.enums.revision).toBe(1);
    expect(dict.mechanics_revision).toBe(3);
    expect(dict.i18n_overrides['zh-CN'].observatory).toBe('全天深空巡天台');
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

  it('publishes hazards module with custom templates and runs operational hazard drills on an active seat', async () => {
    const hazDraft: HazardsRelease = {
      revision: 0,
      catalog: structuredClone(DEFAULT_HAZARDS_CATALOG),
    };
    hazDraft.catalog.recovery.base_repair_years = 8;
    hazDraft.catalog.custom_events.push({
      id: 'magnetar_pulse',
      enabled: true,
      name: { 'zh-CN': '磁星软伽马脉冲', en: 'Magnetar Soft-Gamma Pulse' },
      description: { 'zh-CN': '远方磁星耀发扫过母星，主网短时解列抢修。', en: 'A distant magnetar flare trips the main grid.' },
      severity: 'major',
      rate_per_1000yr: 0.2,
      min_interval_years: 30,
      conditions: {
        min_k: 0,
        min_worlds: 1,
        min_stars: 1,
        spectral_types: ['O', 'B', 'A', 'F', 'G', 'K', 'M'],
        immune_r_persist: 0,
      },
      effects: {
        interrupt_grid: true,
        repair_years: 5,
        parts_required_t: 2,
        sdi_pulse: 0.05,
        k_drop: 0,
      },
    });
    const pub = await app.inject({ method: 'PUT', url: '/api/admin/gameplay/hazards', headers: adminHeaders, payload: hazDraft });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().revision).toBe(1);

    const drill = await app.inject({
      method: 'POST',
      url: `/api/admin/ops/seats/${DEV_CONTEXT.epoch_id}/${DEV_CONTEXT.seat_id}/trigger-hazard`,
      headers: adminHeaders,
      payload: { target: 'custom', custom_id: 'magnetar_pulse' },
    });
    expect(drill.statusCode).toBe(200);
    expect(drill.json()).toMatchObject({
      triggered: 'custom:magnetar_pulse',
      main_grid_online: false,
      extinct: false,
    });

    const detail = (await app.inject({
      url: `/api/admin/ops/seats/${DEV_CONTEXT.epoch_id}/${DEV_CONTEXT.seat_id}`,
      headers: adminHeaders,
    })).json();
    const recent = detail.projection['hazards.state'].recent_events;
    expect(recent.at(-1)).toMatchObject({
      kind: 'custom_hazard',
      custom_id: 'magnetar_pulse',
      edition: { revision: 1, name: { 'zh-CN': '磁星软伽马脉冲', en: 'Magnetar Soft-Gamma Pulse' } },
    });
  });

  it('publishes phenomena & crises modules and runs internal crisis drills on an active seat', async () => {
    const phenDraft: PhenomenaRelease = {
      revision: 0,
      catalog: structuredClone(DEFAULT_PHENOMENA_CATALOG),
    };
    phenDraft.catalog.events[0]!.enabled = true;
    const phenPub = await app.inject({ method: 'PUT', url: '/api/admin/gameplay/phenomena', headers: adminHeaders, payload: phenDraft });
    expect(phenPub.statusCode).toBe(200);
    expect(phenPub.json().revision).toBe(1);

    const crisesDraft: CrisesRelease = {
      revision: 0,
      catalog: structuredClone(DEFAULT_CRISES_CATALOG),
    };
    crisesDraft.catalog.sociology.sync_radius_base_ly = 4.0;
    crisesDraft.catalog.custom_crises[0]!.enabled = true;
    const crisesPub = await app.inject({ method: 'PUT', url: '/api/admin/gameplay/crises', headers: adminHeaders, payload: crisesDraft });
    expect(crisesPub.statusCode).toBe(200);
    expect(crisesPub.json().revision).toBe(1);

    const crisisDrill = await app.inject({
      method: 'POST',
      url: `/api/admin/ops/seats/${DEV_CONTEXT.epoch_id}/${DEV_CONTEXT.seat_id}/trigger-crisis`,
      headers: adminHeaders,
      payload: { crisis_id: 'planetary_thermal_overshoot' },
    });
    expect(crisisDrill.statusCode).toBe(200);
    expect(crisisDrill.json().triggered).toBe('crisis:planetary_thermal_overshoot');

    const dict = (await app.inject({ url: '/api/gameplay/dictionary' })).json();
    expect(dict.phenomena_revision).toBe(1);
    expect(dict.crises_revision).toBe(1);
  });

  it('records zero-PII funnel telemetry events and aggregates them in admin overview', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/telemetry/funnel',
      payload: { event: 'unknown_event' },
    });
    expect(bad.statusCode).toBe(400);

    for (const event of ['app_enter_local', 'first_obs_open', 'first_obs_submit_dust', 'first_obs_hit', 'return_day2']) {
      const ok = await app.inject({
        method: 'POST',
        url: '/api/telemetry/funnel',
        payload: { event },
      });
      expect(ok.statusCode).toBe(204);
    }

    const overview = (await app.inject({ url: '/api/admin/ops/overview', headers: adminHeaders })).json();
    expect(overview.funnel.last_7d).toMatchObject({
      app_enter_local: 1,
      first_obs_open: 1,
      first_obs_submit_dust: 1,
      first_obs_hit: 1,
      return_day2: 1,
    });
    expect(overview.funnel.last_30d.first_obs_hit).toBe(1);
  });
});
