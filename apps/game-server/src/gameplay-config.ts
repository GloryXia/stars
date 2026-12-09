import type { DatabasePool } from '@stars/database';
import {
  LAUNCH_CRISES,
  LAUNCH_ENUM_REGISTRY,
  LAUNCH_HAZARDS,
  LAUNCH_MECHANICS,
  LAUNCH_PHENOMENA,
  LAUNCH_SURVEY,
  adminReleaseSchemas,
  extractEnumI18nOverrides,
  gameplayModuleSchema,
  gameplayModules,
  rollbackRequestSchema,
  type CrisesRelease,
  type EnumRegistryRelease,
  type GameplayModule,
  type HazardsRelease,
  type MechanicsRelease,
  type ModuleSummary,
  type PhenomenaRelease,
  type ReleaseHistoryEntry,
  type RuntimeDictionaryResponse,
  type SurveyRelease,
} from '@stars/contracts';
import type { FastifyInstance } from 'fastify';

type QueryConnection = Pick<DatabasePool, 'query'>;

export type ModuleReleaseMap = {
  exploration: SurveyRelease;
  mechanics: MechanicsRelease;
  enums: EnumRegistryRelease;
  hazards: HazardsRelease;
  phenomena: PhenomenaRelease;
  crises: CrisesRelease;
};

const LAUNCH_DEFAULTS: ModuleReleaseMap = {
  exploration: LAUNCH_SURVEY,
  mechanics: LAUNCH_MECHANICS,
  enums: LAUNCH_ENUM_REGISTRY,
  hazards: LAUNCH_HAZARDS,
  phenomena: LAUNCH_PHENOMENA,
  crises: LAUNCH_CRISES,
};

function parseModuleRelease<M extends GameplayModule>(module: M, raw: unknown): ModuleReleaseMap[M] {
  return adminReleaseSchemas[module].parse(raw) as ModuleReleaseMap[M];
}

export async function readModuleRelease<M extends GameplayModule>(
  db: QueryConnection,
  module: M,
  cached?: ModuleReleaseMap[M],
): Promise<ModuleReleaseMap[M]> {
  const result = await db.query(
    `SELECT revision, CASE WHEN revision = $2 THEN NULL ELSE content END AS catalog
     FROM gameplay_releases WHERE module = $1 ORDER BY revision DESC LIMIT 1`,
    [module, cached?.revision ?? 0],
  );
  const row = result.rows[0];
  if (!row) return structuredClone(LAUNCH_DEFAULTS[module]);
  if (cached && Number(row.revision) === cached.revision) return cached;
  return parseModuleRelease(module, { revision: Number(row.revision), catalog: row.catalog });
}

export async function readSurveyRelease(db: QueryConnection, cached?: SurveyRelease): Promise<SurveyRelease> {
  return readModuleRelease(db, 'exploration', cached);
}

export async function readMechanicsRelease(db: QueryConnection, cached?: MechanicsRelease): Promise<MechanicsRelease> {
  return readModuleRelease(db, 'mechanics', cached);
}

export async function readEnumRegistryRelease(db: QueryConnection, cached?: EnumRegistryRelease): Promise<EnumRegistryRelease> {
  return readModuleRelease(db, 'enums', cached);
}

export async function readHazardsRelease(db: QueryConnection, cached?: HazardsRelease): Promise<HazardsRelease> {
  return readModuleRelease(db, 'hazards', cached);
}

export async function readPhenomenaRelease(db: QueryConnection, cached?: PhenomenaRelease): Promise<PhenomenaRelease> {
  return readModuleRelease(db, 'phenomena', cached);
}

export async function readCrisesRelease(db: QueryConnection, cached?: CrisesRelease): Promise<CrisesRelease> {
  return readModuleRelease(db, 'crises', cached);
}

export async function readModuleRevision<M extends GameplayModule>(
  db: QueryConnection,
  module: M,
  revision: number,
): Promise<{ release: ModuleReleaseMap[M]; published_at: string | null } | null> {
  if (revision === 0) {
    return { release: structuredClone(LAUNCH_DEFAULTS[module]), published_at: null };
  }
  const result = await db.query(
    `SELECT revision, content AS catalog, published_at
     FROM gameplay_releases WHERE module = $1 AND revision = $2 LIMIT 1`,
    [module, revision],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    release: parseModuleRelease(module, { revision: Number(row.revision), catalog: row.catalog }),
    published_at: row.published_at instanceof Date ? row.published_at.toISOString() : String(row.published_at),
  };
}

export async function listModuleHistory(
  db: QueryConnection,
  module: GameplayModule,
  limit = 50,
): Promise<ReleaseHistoryEntry[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.trunc(limit)));
  const result = await db.query(
    `SELECT module, revision, published_at
     FROM gameplay_releases WHERE module = $1 ORDER BY revision DESC LIMIT $2`,
    [module, safeLimit],
  );
  return result.rows.map(row => ({
    module,
    revision: Number(row.revision),
    published_at: row.published_at instanceof Date ? row.published_at.toISOString() : String(row.published_at),
  }));
}

export async function listModuleSummaries(db: QueryConnection): Promise<ModuleSummary[]> {
  const result = await db.query(
    `SELECT module, MAX(revision) AS current_revision, COUNT(*)::int AS total_revisions, MAX(published_at) AS published_at
     FROM gameplay_releases GROUP BY module`,
  );
  const byModule = new Map<string, { current_revision: number; total_revisions: number; published_at: string | null }>();
  for (const row of result.rows) {
    byModule.set(String(row.module), {
      current_revision: Number(row.current_revision ?? 0),
      total_revisions: Number(row.total_revisions ?? 0),
      published_at: row.published_at
        ? (row.published_at instanceof Date ? row.published_at.toISOString() : String(row.published_at))
        : null,
    });
  }
  return gameplayModules.map(mod => {
    const info = byModule.get(mod);
    return {
      module: mod,
      current_revision: info?.current_revision ?? 0,
      published_at: info?.published_at ?? null,
      total_revisions: info?.total_revisions ?? 0,
    };
  });
}

export async function readPublicRuntimeDictionary(db?: QueryConnection): Promise<RuntimeDictionaryResponse> {
  if (!db) {
    return {
      enums: structuredClone(LAUNCH_ENUM_REGISTRY),
      mechanics_revision: 0,
      exploration_revision: 0,
      hazards_revision: 0,
      phenomena_revision: 0,
      crises_revision: 0,
      i18n_overrides: extractEnumI18nOverrides(LAUNCH_ENUM_REGISTRY.catalog),
    };
  }
  const [enums, summaries] = await Promise.all([
    readEnumRegistryRelease(db),
    listModuleSummaries(db),
  ]);
  const summaryMap = new Map(summaries.map(s => [s.module, s.current_revision]));
  return {
    enums,
    mechanics_revision: summaryMap.get('mechanics') ?? 0,
    exploration_revision: summaryMap.get('exploration') ?? 0,
    hazards_revision: summaryMap.get('hazards') ?? 0,
    phenomena_revision: summaryMap.get('phenomena') ?? 0,
    crises_revision: summaryMap.get('crises') ?? 0,
    i18n_overrides: extractEnumI18nOverrides(enums.catalog),
  };
}

async function atomicInsertRelease(
  db: QueryConnection,
  module: GameplayModule,
  expectedRevision: number,
  catalog: unknown,
): Promise<number | null> {
  const result = await db.query(
    `INSERT INTO gameplay_releases(module, revision, content)
     SELECT $1, $2::integer + 1, $3::jsonb
     WHERE $2 = (SELECT COALESCE(MAX(revision), 0) FROM gameplay_releases WHERE module = $1)
     ON CONFLICT DO NOTHING RETURNING revision`,
    [module, expectedRevision, JSON.stringify(catalog)],
  );
  const row = result.rows[0];
  if (!row) return null;
  return Number(row.revision);
}

export function registerGameplayAdmin(app: FastifyInstance, db: QueryConnection) {
  app.get('/api/admin/gameplay/modules', async () => ({
    modules: await listModuleSummaries(db),
  }));

  app.get<{ Params: { module: string } }>('/api/admin/gameplay/:module', async (req, reply) => {
    const mod = gameplayModuleSchema.safeParse(req.params.module);
    if (!mod.success) return reply.code(404).send({ error: { code: 'UNKNOWN_MODULE' } });
    return readModuleRelease(db, mod.data);
  });

  app.put<{ Params: { module: string } }>(
    '/api/admin/gameplay/:module',
    { bodyLimit: 6 * 1024 * 1024 },
    async (req, reply) => {
      const mod = gameplayModuleSchema.safeParse(req.params.module);
      if (!mod.success) return reply.code(404).send({ error: { code: 'UNKNOWN_MODULE' } });
      const parsed = adminReleaseSchemas[mod.data].safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: 'INVALID_CATALOG', issues: parsed.error.issues } });
      }
      const { revision, catalog } = parsed.data;
      const nextRevision = await atomicInsertRelease(db, mod.data, revision, catalog);
      if (nextRevision === null) return reply.code(409).send({ error: { code: 'RELEASE_CHANGED' } });
      return { revision: nextRevision, catalog };
    },
  );

  app.get<{ Params: { module: string }; Querystring: { limit?: string } }>(
    '/api/admin/gameplay/:module/history',
    async (req, reply) => {
      const mod = gameplayModuleSchema.safeParse(req.params.module);
      if (!mod.success) return reply.code(404).send({ error: { code: 'UNKNOWN_MODULE' } });
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const history = await listModuleHistory(db, mod.data, Number.isFinite(limit) ? limit : 50);
      return { module: mod.data, history };
    },
  );

  app.get<{ Params: { module: string; revision: string } }>(
    '/api/admin/gameplay/:module/revisions/:revision',
    async (req, reply) => {
      const mod = gameplayModuleSchema.safeParse(req.params.module);
      if (!mod.success) return reply.code(404).send({ error: { code: 'UNKNOWN_MODULE' } });
      const revNum = Number(req.params.revision);
      if (!Number.isInteger(revNum) || revNum < 0) {
        return reply.code(400).send({ error: { code: 'INVALID_REVISION' } });
      }
      const entry = await readModuleRevision(db, mod.data, revNum);
      if (!entry) return reply.code(404).send({ error: { code: 'REVISION_NOT_FOUND' } });
      return { ...entry.release, published_at: entry.published_at };
    },
  );

  app.post<{ Params: { module: string } }>(
    '/api/admin/gameplay/:module/rollback',
    async (req, reply) => {
      const mod = gameplayModuleSchema.safeParse(req.params.module);
      if (!mod.success) return reply.code(404).send({ error: { code: 'UNKNOWN_MODULE' } });
      const parsed = rollbackRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: 'INVALID_REQUEST', issues: parsed.error.issues } });
      }
      const target = await readModuleRevision(db, mod.data, parsed.data.target_revision);
      if (!target) return reply.code(404).send({ error: { code: 'REVISION_NOT_FOUND' } });
      const nextRevision = await atomicInsertRelease(db, mod.data, parsed.data.expected_revision, target.release.catalog);
      if (nextRevision === null) return reply.code(409).send({ error: { code: 'RELEASE_CHANGED' } });
      return { revision: nextRevision, catalog: target.release.catalog, rolled_back_from: parsed.data.target_revision };
    },
  );
}
