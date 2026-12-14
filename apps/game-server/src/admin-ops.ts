import type { DatabasePool } from '@stars/database';
import {
  adminCrisisDrillSchema,
  adminHazardDrillSchema,
  type AdminOverview,
  type AdminReceiptEntry,
  type AdminSeatDetail,
  type AdminSeatSummary,
  type AdminSectorSummary,
} from '@stars/contracts';
import {
  advanceSimulation,
  createCivilization,
  migrateLegacySnapshotToV12,
  projectSeat,
  SimError,
  triggerCrisisDrill,
  triggerHazardDrill,
  withRuntimeConfig,
} from '@stars/sim-core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  listModuleSummaries,
  readCrisesRelease,
  readHazardsRelease,
  readMechanicsRelease,
  readPhenomenaRelease,
  readSurveyRelease,
} from './gameplay-config.js';
import type { StoredState } from './repository.js';

type QueryConnection = Pick<DatabasePool, 'query'>;

const uuidSchema = z.string().uuid();

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? '');
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function mapSeatRow(row: Record<string, unknown>): AdminSeatSummary {
  return {
    epoch_id: String(row.epoch_id),
    seat_id: String(row.seat_id),
    account_id: String(row.account_id),
    civ_gen: Number(row.civ_gen),
    sector_id: String(row.sector_id),
    status: row.status === 'extinct' ? 'extinct' : 'active',
    view_version: Number(row.view_version ?? 0),
    t_sim_s: nullableNumber(row.t_sim_s),
    k_value: nullableNumber(row.k_value),
    sdi_total: nullableNumber(row.sdi_total),
    controlled_nodes: nullableNumber(row.controlled_nodes),
    stage: row.stage ? String(row.stage) : null,
    extinction_cause: row.extinction_cause ? String(row.extinction_cause) : null,
    updated_at: iso(row.updated_at),
    created_at: iso(row.created_at),
  };
}

function mapReceiptRow(row: Record<string, unknown>): AdminReceiptEntry {
  const principal = String(row.principal_kind);
  return {
    epoch_id: String(row.epoch_id),
    seat_id: String(row.seat_id),
    civ_gen: Number(row.civ_gen),
    principal_kind: (principal === 'l1_reflex' || principal === 'internal_ai' || principal === 'external_agent')
      ? principal
      : 'human',
    command_id: String(row.command_id),
    http_status: Number(row.http_status),
    result: (row.result && typeof row.result === 'object' ? row.result : {}) as Record<string, unknown>,
    created_at: iso(row.created_at),
  };
}

export function registerAdminOps(app: FastifyInstance, db: QueryConnection, now: () => number = Date.now) {
  app.get('/api/admin/ops/overview', async (): Promise<AdminOverview> => {
    const [countsResult, modules, funnel] = await Promise.all([
      db.query(`
        SELECT
          (SELECT COUNT(*)::int FROM accounts) AS accounts,
          (SELECT COUNT(*)::int FROM epochs) AS epochs,
          (SELECT COUNT(*)::int FROM seats) AS seats,
          (SELECT COUNT(*)::int FROM civilization_generations WHERE status = 'active') AS active_generations,
          (SELECT COUNT(*)::int FROM civilization_generations WHERE status = 'extinct') AS extinct_generations,
          (SELECT COUNT(DISTINCT sector_id)::int FROM civilization_generations) AS sectors_in_use,
          (SELECT COUNT(*)::int FROM command_receipts WHERE created_at >= now() - interval '24 hours') AS receipts_24h,
          (SELECT COUNT(*)::int FROM command_receipts) AS receipts_total
      `),
      listModuleSummaries(db),
      db
        .query<{ event_name: string; c7: number; c30: number }>(`
          SELECT
            event_name,
            COALESCE(SUM(CASE WHEN day_utc >= CURRENT_DATE - INTERVAL '6 days' THEN count ELSE 0 END), 0)::int AS c7,
            COALESCE(SUM(count), 0)::int AS c30
          FROM funnel_daily_counts
          WHERE day_utc >= CURRENT_DATE - INTERVAL '29 days'
          GROUP BY event_name
        `)
        .then((res) => {
          const last_7d: Record<string, number> = {};
          const last_30d: Record<string, number> = {};
          for (const r of res.rows) {
            last_7d[String(r.event_name)] = Number(r.c7 ?? 0);
            last_30d[String(r.event_name)] = Number(r.c30 ?? 0);
          }
          return { last_7d, last_30d };
        })
        .catch(() => ({ last_7d: {} as Record<string, number>, last_30d: {} as Record<string, number> })),
    ]);
    const row = countsResult.rows[0] ?? {};
    return {
      counts: {
        accounts: Number(row.accounts ?? 0),
        epochs: Number(row.epochs ?? 0),
        seats: Number(row.seats ?? 0),
        active_generations: Number(row.active_generations ?? 0),
        extinct_generations: Number(row.extinct_generations ?? 0),
        sectors_in_use: Number(row.sectors_in_use ?? 0),
        receipts_24h: Number(row.receipts_24h ?? 0),
        receipts_total: Number(row.receipts_total ?? 0),
      },
      modules,
      funnel,
    };
  });

  app.get<{
    Querystring: { status?: string; sector?: string; q?: string; limit?: string; offset?: string };
  }>('/api/admin/ops/seats', async (req) => {
    const status = req.query.status === 'active' || req.query.status === 'extinct' ? req.query.status : 'all';
    const sector = (req.query.sector ?? '').trim();
    const q = (req.query.q ?? '').trim();
    const limit = Math.min(200, Math.max(1, Number.isFinite(Number(req.query.limit)) ? Math.trunc(Number(req.query.limit)) : 50));
    const offset = Math.max(0, Number.isFinite(Number(req.query.offset)) ? Math.trunc(Number(req.query.offset)) : 0);

    const conditions: string[] = [];
    const params: unknown[] = [];
    if (status !== 'all') {
      params.push(status);
      conditions.push(`cg.status = $${params.length}`);
    }
    if (sector) {
      params.push(sector);
      conditions.push(`cg.sector_id = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      const p = `$${params.length}`;
      conditions.push(`(cg.seat_id::text ILIKE ${p} OR s.account_id::text ILIKE ${p} OR cg.sector_id ILIKE ${p})`);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countResult = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM seats s
       JOIN civilization_generations cg
         ON cg.epoch_id = s.epoch_id AND cg.seat_id = s.seat_id AND cg.civ_gen = s.current_civ_gen
       ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.total ?? 0);

    const listParams = [...params, limit, offset];
    const rowsResult = await db.query(
      `SELECT
         cg.epoch_id, cg.seat_id, s.account_id, cg.civ_gen, cg.sector_id,
         cg.status, cg.view_version, cg.created_at, cg.updated_at,
         sk.projection ->> 't_sim_s' AS t_sim_s,
         sk.projection #>> '{self.telemetry,k_value}' AS k_value,
         sk.projection #>> '{self.telemetry,sdi_total}' AS sdi_total,
         sk.projection #>> '{self.telemetry,controlled_node_count}' AS controlled_nodes,
         sk.projection #>> '{self.telemetry,stage}' AS stage,
         sk.projection #>> '{extinction.report,cause}' AS extinction_cause
       FROM seats s
       JOIN civilization_generations cg
         ON cg.epoch_id = s.epoch_id AND cg.seat_id = s.seat_id AND cg.civ_gen = s.current_civ_gen
       LEFT JOIN seat_knowledge_snapshots sk
         ON sk.epoch_id = cg.epoch_id AND sk.seat_id = cg.seat_id AND sk.civ_gen = cg.civ_gen
       ${whereClause}
       ORDER BY cg.updated_at DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      total,
      limit,
      offset,
      items: rowsResult.rows.map(row => mapSeatRow(row as Record<string, unknown>)),
    };
  });

  app.get<{ Params: { epochId: string; seatId: string } }>(
    '/api/admin/ops/seats/:epochId/:seatId',
    async (req, reply): Promise<AdminSeatDetail | ReturnType<typeof reply.send>> => {
      if (!uuidSchema.safeParse(req.params.epochId).success || !uuidSchema.safeParse(req.params.seatId).success) {
        return reply.code(400).send({ error: { code: 'INVALID_SEAT_IDENTIFIER' } });
      }
      const { epochId, seatId } = req.params;
      const seatResult = await db.query(
        `SELECT
           cg.epoch_id, cg.seat_id, s.account_id, cg.civ_gen, cg.sector_id,
           cg.status, cg.view_version, cg.created_at, cg.updated_at,
           sk.projection AS projection,
           sk.projection ->> 't_sim_s' AS t_sim_s,
           sk.projection #>> '{self.telemetry,k_value}' AS k_value,
           sk.projection #>> '{self.telemetry,sdi_total}' AS sdi_total,
           sk.projection #>> '{self.telemetry,controlled_node_count}' AS controlled_nodes,
           sk.projection #>> '{self.telemetry,stage}' AS stage,
           sk.projection #>> '{extinction.report,cause}' AS extinction_cause
         FROM seats s
         JOIN civilization_generations cg
           ON cg.epoch_id = s.epoch_id AND cg.seat_id = s.seat_id AND cg.civ_gen = s.current_civ_gen
         LEFT JOIN seat_knowledge_snapshots sk
           ON sk.epoch_id = cg.epoch_id AND sk.seat_id = cg.seat_id AND sk.civ_gen = cg.civ_gen
         WHERE s.epoch_id = $1 AND s.seat_id = $2
         LIMIT 1`,
        [epochId, seatId],
      );
      const seatRow = seatResult.rows[0] as Record<string, unknown> | undefined;
      if (!seatRow) return reply.code(404).send({ error: { code: 'SEAT_NOT_FOUND' } });

      const [gensResult, receiptsResult] = await Promise.all([
        db.query(
          `SELECT civ_gen, sector_id, status, view_version, created_at, updated_at
           FROM civilization_generations
           WHERE epoch_id = $1 AND seat_id = $2
           ORDER BY civ_gen DESC`,
          [epochId, seatId],
        ),
        db.query(
          `SELECT epoch_id, seat_id, civ_gen, principal_kind, command_id, http_status, result, created_at
           FROM command_receipts
           WHERE epoch_id = $1 AND seat_id = $2
           ORDER BY created_at DESC
           LIMIT 30`,
          [epochId, seatId],
        ),
      ]);

      return {
        seat: mapSeatRow(seatRow),
        generations: gensResult.rows.map(g => ({
          civ_gen: Number(g.civ_gen),
          sector_id: String(g.sector_id),
          status: g.status === 'extinct' ? 'extinct' : 'active',
          view_version: Number(g.view_version ?? 0),
          created_at: iso(g.created_at),
          updated_at: iso(g.updated_at),
        })),
        projection: (seatRow.projection && typeof seatRow.projection === 'object'
          ? seatRow.projection
          : null) as Record<string, unknown> | null,
        recent_receipts: receiptsResult.rows.map(r => mapReceiptRow(r as Record<string, unknown>)),
      };
    },
  );

  app.post<{ Params: { epochId: string; seatId: string } }>(
    '/api/admin/ops/seats/:epochId/:seatId/trigger-hazard',
    async (req, reply) => {
      if (!uuidSchema.safeParse(req.params.epochId).success || !uuidSchema.safeParse(req.params.seatId).success) {
        return reply.code(400).send({ error: { code: 'INVALID_SEAT_IDENTIFIER' } });
      }
      const parsed = adminHazardDrillSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: 'INVALID_REQUEST', issues: parsed.error.issues } });
      }
      const { epochId, seatId } = req.params;
      const seatResult = await db.query(
        `SELECT cg.epoch_id, cg.seat_id, cg.civ_gen, cg.status, cg.state_snapshot
         FROM seats s
         JOIN civilization_generations cg
           ON cg.epoch_id = s.epoch_id AND cg.seat_id = s.seat_id AND cg.civ_gen = s.current_civ_gen
         WHERE s.epoch_id = $1 AND s.seat_id = $2
         LIMIT 1`,
        [epochId, seatId],
      );
      const row = seatResult.rows[0] as {
        epoch_id: string;
        seat_id: string;
        civ_gen: number;
        status: string;
        state_snapshot: Partial<StoredState> | null;
      } | undefined;
      if (!row) return reply.code(404).send({ error: { code: 'SEAT_NOT_FOUND' } });
      if (row.status === 'extinct') return reply.code(409).send({ error: { code: 'CIVILIZATION_EXTINCT' } });

      const [surveyRelease, mechanicsRelease, hazardsRelease, phenomenaRelease, crisesRelease] = await Promise.all([
        readSurveyRelease(db),
        readMechanicsRelease(db),
        readHazardsRelease(db),
        readPhenomenaRelease(db),
        readCrisesRelease(db),
      ]);
      const context = { epoch_id: row.epoch_id, seat_id: row.seat_id, civ_gen: Number(row.civ_gen) };
      const saved = row.state_snapshot ?? {};
      let state;
      let anchorRealMs: number;
      if (saved.simulation === undefined) {
        anchorRealMs = now();
        state = withRuntimeConfig(
          { mechanics: mechanicsRelease.catalog, hazards: hazardsRelease, phenomena: phenomenaRelease, crises: crisesRelease },
          () => createCivilization({ context }),
        );
      } else {
        anchorRealMs = Number.isFinite(saved.anchor_real_ms) ? saved.anchor_real_ms! : now();
        state = migrateLegacySnapshotToV12(saved.simulation, {
          mechanics: mechanicsRelease.catalog,
          hazards: hazardsRelease,
          phenomena: phenomenaRelease,
          crises: crisesRelease,
        }).state;
        const elapsed = Math.max(state.t_real_s, (now() - anchorRealMs) / 1000);
        advanceSimulation(state, elapsed, undefined, undefined, mechanicsRelease.catalog, hazardsRelease, phenomenaRelease, crisesRelease);
      }

      let drillResult: { triggered: string; detail: string };
      try {
        drillResult = triggerHazardDrill(state, parsed.data, hazardsRelease, mechanicsRelease.catalog);
      } catch (err) {
        if (err instanceof SimError) return reply.code(err.statusCode).send({ error: { code: err.code } });
        throw err;
      }

      const projection = projectSeat(state, surveyRelease, mechanicsRelease.catalog, hazardsRelease, phenomenaRelease, crisesRelease);
      const nextStatus = projection['extinction.report'].extinct ? 'extinct' : 'active';
      await db.query(
        `UPDATE civilization_generations
         SET state_snapshot = $4, view_version = $5, status = $6, updated_at = now()
         WHERE epoch_id = $1 AND seat_id = $2 AND civ_gen = $3`,
        [context.epoch_id, context.seat_id, context.civ_gen, JSON.stringify({ simulation: state, anchor_real_ms: anchorRealMs }), projection.view_version, nextStatus],
      );
      await db.query(
        `INSERT INTO seat_knowledge_snapshots(epoch_id, seat_id, civ_gen, view_version, observed_sim_ms, projection)
         VALUES($1, $2, $3, $4, $5, $6)
         ON CONFLICT(epoch_id, seat_id, civ_gen) DO UPDATE
         SET view_version = EXCLUDED.view_version, observed_sim_ms = EXCLUDED.observed_sim_ms, projection = EXCLUDED.projection, updated_at = now()`,
        [context.epoch_id, context.seat_id, context.civ_gen, projection.view_version, Math.ceil(projection.t_sim_s * 1000), JSON.stringify(projection)],
      );

      return {
        ...drillResult,
        view_version: projection.view_version,
        t_sim_s: projection.t_sim_s,
        sdi_total: projection['self.telemetry'].sdi_total,
        main_grid_online: projection['self.telemetry'].home_grid.main_grid_online,
        repair_remaining_sim_s: projection['self.telemetry'].home_grid.repair_remaining_sim_s,
        extinct: projection['extinction.report'].extinct,
      };
    },
  );

  app.post<{ Params: { epochId: string; seatId: string } }>(
    '/api/admin/ops/seats/:epochId/:seatId/trigger-crisis',
    async (req, reply) => {
      if (!uuidSchema.safeParse(req.params.epochId).success || !uuidSchema.safeParse(req.params.seatId).success) {
        return reply.code(400).send({ error: { code: 'INVALID_SEAT_IDENTIFIER' } });
      }
      const parsed = adminCrisisDrillSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: 'INVALID_REQUEST', issues: parsed.error.issues } });
      }
      const { epochId, seatId } = req.params;
      const seatResult = await db.query(
        `SELECT cg.epoch_id, cg.seat_id, cg.civ_gen, cg.status, cg.state_snapshot
         FROM seats s
         JOIN civilization_generations cg
           ON cg.epoch_id = s.epoch_id AND cg.seat_id = s.seat_id AND cg.civ_gen = s.current_civ_gen
         WHERE s.epoch_id = $1 AND s.seat_id = $2
         LIMIT 1`,
        [epochId, seatId],
      );
      const row = seatResult.rows[0] as {
        epoch_id: string;
        seat_id: string;
        civ_gen: number;
        status: string;
        state_snapshot: Partial<StoredState> | null;
      } | undefined;
      if (!row) return reply.code(404).send({ error: { code: 'SEAT_NOT_FOUND' } });
      if (row.status === 'extinct') return reply.code(409).send({ error: { code: 'CIVILIZATION_EXTINCT' } });

      const [surveyRelease, mechanicsRelease, hazardsRelease, phenomenaRelease, crisesRelease] = await Promise.all([
        readSurveyRelease(db),
        readMechanicsRelease(db),
        readHazardsRelease(db),
        readPhenomenaRelease(db),
        readCrisesRelease(db),
      ]);
      const context = { epoch_id: row.epoch_id, seat_id: row.seat_id, civ_gen: Number(row.civ_gen) };
      const saved = row.state_snapshot ?? {};
      let state;
      let anchorRealMs: number;
      if (saved.simulation === undefined) {
        anchorRealMs = now();
        state = withRuntimeConfig(
          { mechanics: mechanicsRelease.catalog, hazards: hazardsRelease, phenomena: phenomenaRelease, crises: crisesRelease },
          () => createCivilization({ context }),
        );
      } else {
        anchorRealMs = Number.isFinite(saved.anchor_real_ms) ? saved.anchor_real_ms! : now();
        state = migrateLegacySnapshotToV12(saved.simulation, {
          mechanics: mechanicsRelease.catalog,
          hazards: hazardsRelease,
          phenomena: phenomenaRelease,
          crises: crisesRelease,
        }).state;
        const elapsed = Math.max(state.t_real_s, (now() - anchorRealMs) / 1000);
        advanceSimulation(state, elapsed, undefined, undefined, mechanicsRelease.catalog, hazardsRelease, phenomenaRelease, crisesRelease);
      }

      let drillResult: { triggered: string; detail: string };
      try {
        drillResult = triggerCrisisDrill(state, parsed.data, crisesRelease, mechanicsRelease.catalog, hazardsRelease);
      } catch (err) {
        if (err instanceof SimError) return reply.code(err.statusCode).send({ error: { code: err.code } });
        throw err;
      }

      const projection = projectSeat(state, surveyRelease, mechanicsRelease.catalog, hazardsRelease, phenomenaRelease, crisesRelease);
      const nextStatus = projection['extinction.report'].extinct ? 'extinct' : 'active';
      await db.query(
        `UPDATE civilization_generations
         SET state_snapshot = $4, view_version = $5, status = $6, updated_at = now()
         WHERE epoch_id = $1 AND seat_id = $2 AND civ_gen = $3`,
        [context.epoch_id, context.seat_id, context.civ_gen, JSON.stringify({ simulation: state, anchor_real_ms: anchorRealMs }), projection.view_version, nextStatus],
      );
      await db.query(
        `INSERT INTO seat_knowledge_snapshots(epoch_id, seat_id, civ_gen, view_version, observed_sim_ms, projection)
         VALUES($1, $2, $3, $4, $5, $6)
         ON CONFLICT(epoch_id, seat_id, civ_gen) DO UPDATE
         SET view_version = EXCLUDED.view_version, observed_sim_ms = EXCLUDED.observed_sim_ms, projection = EXCLUDED.projection, updated_at = now()`,
        [context.epoch_id, context.seat_id, context.civ_gen, projection.view_version, Math.ceil(projection.t_sim_s * 1000), JSON.stringify(projection)],
      );

      return {
        ...drillResult,
        view_version: projection.view_version,
        t_sim_s: projection.t_sim_s,
        sdi_total: projection['self.telemetry'].sdi_total,
        main_grid_online: projection['self.telemetry'].home_grid.main_grid_online,
        repair_remaining_sim_s: projection['self.telemetry'].home_grid.repair_remaining_sim_s,
        extinct: projection['extinction.report'].extinct,
      };
    },
  );

  app.get('/api/admin/ops/sectors', async (): Promise<{ items: AdminSectorSummary[] }> => {
    const result = await db.query(
      `SELECT
         epoch_id, sector_id,
         SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END)::int AS active_count,
         SUM(CASE WHEN status = 'extinct' THEN 1 ELSE 0 END)::int AS extinct_count,
         COUNT(*)::int AS total_generations,
         MAX(updated_at) AS latest_updated_at
       FROM civilization_generations
       GROUP BY epoch_id, sector_id
       ORDER BY active_count DESC, total_generations DESC, sector_id ASC
       LIMIT 200`,
    );
    return {
      items: result.rows.map(row => ({
        epoch_id: String(row.epoch_id),
        sector_id: String(row.sector_id),
        active_count: Number(row.active_count ?? 0),
        extinct_count: Number(row.extinct_count ?? 0),
        total_generations: Number(row.total_generations ?? 0),
        latest_updated_at: row.latest_updated_at ? iso(row.latest_updated_at) : null,
      })),
    };
  });

  app.get<{
    Querystring: { limit?: string; principal?: string; status_class?: string };
  }>('/api/admin/ops/receipts', async (req): Promise<{ items: AdminReceiptEntry[] }> => {
    const limit = Math.min(200, Math.max(1, Number.isFinite(Number(req.query.limit)) ? Math.trunc(Number(req.query.limit)) : 50));
    const conditions: string[] = [];
    const params: unknown[] = [];
    const principal = req.query.principal;
    if (principal && ['human', 'l1_reflex', 'internal_ai', 'external_agent'].includes(principal)) {
      params.push(principal);
      conditions.push(`principal_kind = $${params.length}`);
    }
    if (req.query.status_class === 'ok') {
      conditions.push('http_status >= 200 AND http_status < 300');
    } else if (req.query.status_class === 'error') {
      conditions.push('http_status >= 400');
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(limit);
    const result = await db.query(
      `SELECT epoch_id, seat_id, civ_gen, principal_kind, command_id, http_status, result, created_at
       FROM command_receipts
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${params.length}`,
      params,
    );
    return {
      items: result.rows.map(r => mapReceiptRow(r as Record<string, unknown>)),
    };
  });
}
