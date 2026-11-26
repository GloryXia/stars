import type { DatabasePool } from '@stars/database';
import { LAUNCH_SURVEY, surveyReleaseSchema, type SurveyRelease } from '@stars/contracts';
import type { FastifyInstance } from 'fastify';

type QueryConnection = Pick<DatabasePool, 'query'>;
export async function readSurveyRelease(db: QueryConnection, cached?: SurveyRelease): Promise<SurveyRelease> {
  const result = await db.query(
    `SELECT revision, CASE WHEN revision = $1 THEN NULL ELSE content END AS catalog
     FROM gameplay_releases WHERE module='exploration' ORDER BY revision DESC LIMIT 1`, [cached?.revision ?? 0]);
  const row = result.rows[0];
  if (!row) return LAUNCH_SURVEY;
  return cached && row.revision === cached.revision ? cached : surveyReleaseSchema.parse(row);
}

export function registerGameplayAdmin(app: FastifyInstance, db: DatabasePool) {
  const path = '/api/admin/gameplay/exploration';
  app.get(path, async () => readSurveyRelease(db));
  app.put(path, {bodyLimit: 6 * 1024 * 1024}, async (req, reply) => {
    const parsed = surveyReleaseSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:{code:'INVALID_CATALOG', issues:parsed.error.issues}});
    const {revision, catalog} = parsed.data;
    const result = await db.query(
      `INSERT INTO gameplay_releases(module, revision, content)
       SELECT 'exploration', $1::integer + 1, $2::jsonb
       WHERE $1 = (SELECT COALESCE(MAX(revision),0) FROM gameplay_releases WHERE module='exploration')
       ON CONFLICT DO NOTHING RETURNING revision`, [revision, JSON.stringify(catalog)]);
    if (!result.rowCount) return reply.code(409).send({error:{code:'RELEASE_CHANGED'}});
    return {revision:result.rows[0].revision, catalog};
  });
}
