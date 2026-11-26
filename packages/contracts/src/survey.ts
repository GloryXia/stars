import { z } from 'zod';

export const surveyIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export type SurveySite = string;
const text = (length: number) => z.string().trim().min(1).max(length);
const bilingual = (length: number) => z.object({'zh-CN': text(length), en: text(length)}).strict();
const title = bilingual(100);
export const surveySiteInfoSchema = z.object({id: surveyIdSchema, name: title}).strict();
export const SURVEY_WEIGHT_TOTAL = 10_000_000;
const weight = z.number().int().min(0).max(SURVEY_WEIGHT_TOTAL);
const outcomeSchema = z.object({
  id: surveyIdSchema, name: title, description: bilingual(600),
  home: weight, away: weight, ancient_ruin: z.boolean().default(false),
}).strict();

export const surveyCatalogSchema = z.object({
  sites: z.array(surveySiteInfoSchema.extend({outcomes: z.array(outcomeSchema).min(1).max(24)})).min(1).max(32),
}).strict().superRefine(({sites}, ctx) => {
  if (new Set(sites.map(site => site.id)).size !== sites.length)
    ctx.addIssue({code:'custom', path:['sites'], message:'地点标识重复'});
  sites.forEach(({outcomes}, i) => {
    if (new Set(outcomes.map(item => item.id)).size !== outcomes.length)
      ctx.addIssue({code:'custom', path:['sites',i,'outcomes'], message:'同一地点内的发现标识必须唯一'});
    for (const region of ['home','away'] as const) {
      if (outcomes.reduce((sum, item) => sum + item[region], 0) !== SURVEY_WEIGHT_TOTAL)
        ctx.addIssue({code:'custom', path:['sites',i,region], message:'同一地点的概率合计须为 100%'});
    }
  });
});
export type SurveyCatalog = z.infer<typeof surveyCatalogSchema>;
export const surveyRevisionSchema = z.number().int().min(0).max(2147483646);
export const surveyReleaseSchema = z.object({revision:surveyRevisionSchema, catalog:surveyCatalogSchema}).strict();
export type SurveyRelease = z.infer<typeof surveyReleaseSchema>;
export const surveyFindingSchema = z.object({
  node_id:z.string(), site:surveyIdSchema, finding:surveyIdSchema, t_analyzed_sim_s:z.number().finite().nonnegative(),
  // Old journals predate publishing and contain only the original IDs.
  edition:z.object({revision:surveyRevisionSchema, site_name:title, name:title, description:bilingual(600), ancient_ruin:z.boolean().optional()}).strict().optional(),
}).strict();
export type SurveyFinding = z.infer<typeof surveyFindingSchema>;
