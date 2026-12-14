import { z } from 'zod';
import { enumRegistryReleaseSchema } from './enums.js';
import { crisesReleaseSchema } from './crises-config.js';
import { hazardsReleaseSchema } from './hazards-config.js';
import { mechanicsReleaseSchema } from './mechanics.js';
import { phenomenaReleaseSchema } from './phenomena-config.js';
import { surveyReleaseSchema } from './survey.js';

const nonnegative = z.number().finite().nonnegative();
const intNonnegative = z.number().int().nonnegative();
const rev = z.number().int().min(0).max(2_147_483_646);

export const gameplayModules = ['exploration', 'mechanics', 'enums', 'hazards', 'phenomena', 'crises'] as const;
export const gameplayModuleSchema = z.enum(gameplayModules);
export type GameplayModule = z.infer<typeof gameplayModuleSchema>;

export const releaseHistoryEntrySchema = z.object({
  module: gameplayModuleSchema,
  revision: rev,
  published_at: z.string(),
}).strict();
export type ReleaseHistoryEntry = z.infer<typeof releaseHistoryEntrySchema>;

export const moduleSummarySchema = z.object({
  module: gameplayModuleSchema,
  current_revision: rev,
  published_at: z.string().nullable(),
  total_revisions: intNonnegative,
}).strict();
export type ModuleSummary = z.infer<typeof moduleSummarySchema>;

export const rollbackRequestSchema = z.object({
  expected_revision: rev,
  target_revision: rev,
}).strict();
export type RollbackRequest = z.infer<typeof rollbackRequestSchema>;

export const runtimeDictionaryResponseSchema = z.object({
  enums: enumRegistryReleaseSchema,
  mechanics_revision: rev,
  exploration_revision: rev,
  hazards_revision: rev.default(0),
  phenomena_revision: rev.default(0),
  crises_revision: rev.default(0),
  i18n_overrides: z.object({
    'zh-CN': z.record(z.string()),
    en: z.record(z.string()),
  }).strict(),
}).strict();
export type RuntimeDictionaryResponse = z.infer<typeof runtimeDictionaryResponseSchema>;

export const funnelEventNames = [
  'app_enter_local',
  'first_obs_open',
  'first_obs_submit_transit',
  'first_obs_submit_dust',
  'first_obs_hit',
  'first_obs_skip',
  'photometry_classify',
  'blackout_wager',
  'light_letter_share',
  'local_to_cloud_convert',
  'return_day2',
] as const;
export const funnelEventNameSchema = z.enum(funnelEventNames);
export type FunnelEventName = z.infer<typeof funnelEventNameSchema>;

export const funnelEventRequestSchema = z.object({
  event: funnelEventNameSchema,
}).strict();
export type FunnelEventRequest = z.infer<typeof funnelEventRequestSchema>;

export const adminOverviewSchema = z.object({
  counts: z.object({
    accounts: intNonnegative,
    epochs: intNonnegative,
    seats: intNonnegative,
    active_generations: intNonnegative,
    extinct_generations: intNonnegative,
    sectors_in_use: intNonnegative,
    receipts_24h: intNonnegative,
    receipts_total: intNonnegative,
  }).strict(),
  modules: z.array(moduleSummarySchema),
  funnel: z.object({
    last_7d: z.record(intNonnegative),
    last_30d: z.record(intNonnegative),
  }).strict().optional(),
}).strict();
export type AdminOverview = z.infer<typeof adminOverviewSchema>;

export const adminSeatSummarySchema = z.object({
  epoch_id: z.string().uuid(),
  seat_id: z.string().uuid(),
  account_id: z.string().uuid(),
  civ_gen: z.number().int().positive(),
  sector_id: z.string(),
  status: z.enum(['active', 'extinct']),
  view_version: intNonnegative,
  t_sim_s: nonnegative.nullable(),
  k_value: z.number().finite().nullable(),
  sdi_total: nonnegative.nullable(),
  controlled_nodes: intNonnegative.nullable(),
  stage: z.string().nullable(),
  extinction_cause: z.string().nullable(),
  updated_at: z.string(),
  created_at: z.string(),
}).strict();
export type AdminSeatSummary = z.infer<typeof adminSeatSummarySchema>;

export const adminReceiptEntrySchema = z.object({
  epoch_id: z.string().uuid(),
  seat_id: z.string().uuid(),
  civ_gen: z.number().int().positive(),
  principal_kind: z.enum(['human', 'l1_reflex', 'internal_ai', 'external_agent']),
  command_id: z.string().uuid(),
  http_status: z.number().int().min(100).max(599),
  result: z.record(z.unknown()),
  created_at: z.string(),
}).strict();
export type AdminReceiptEntry = z.infer<typeof adminReceiptEntrySchema>;

export const adminSeatDetailSchema = z.object({
  seat: adminSeatSummarySchema,
  generations: z.array(z.object({
    civ_gen: z.number().int().positive(),
    sector_id: z.string(),
    status: z.enum(['active', 'extinct']),
    view_version: intNonnegative,
    created_at: z.string(),
    updated_at: z.string(),
  }).strict()),
  projection: z.record(z.unknown()).nullable(),
  recent_receipts: z.array(adminReceiptEntrySchema),
}).strict();
export type AdminSeatDetail = z.infer<typeof adminSeatDetailSchema>;

export const adminSectorSummarySchema = z.object({
  epoch_id: z.string().uuid(),
  sector_id: z.string(),
  active_count: intNonnegative,
  extinct_count: intNonnegative,
  total_generations: intNonnegative,
  latest_updated_at: z.string().nullable(),
}).strict();
export type AdminSectorSummary = z.infer<typeof adminSectorSummarySchema>;

export const adminReleaseSchemas = {
  exploration: surveyReleaseSchema,
  mechanics: mechanicsReleaseSchema,
  enums: enumRegistryReleaseSchema,
  hazards: hazardsReleaseSchema,
  phenomena: phenomenaReleaseSchema,
  crises: crisesReleaseSchema,
} as const;
