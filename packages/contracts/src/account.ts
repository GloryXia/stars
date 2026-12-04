import { z } from 'zod';

export const BIRTH_ZONES = ['spiral_arm', 'inner_frontier', 'outer_halo'] as const;
export const birthZoneSchema = z.enum(BIRTH_ZONES);
export type BirthZone = z.infer<typeof birthZoneSchema>;

export const authProviderSchema = z.enum(['google']);
export type AuthProvider = z.infer<typeof authProviderSchema>;

const emailSchema = z.string().trim().min(3).max(320).email().transform(v => v.toLowerCase());
const passwordSchema = z.string().min(8).max(128).refine(v => v.trim().length > 0, 'INVALID_PASSWORD');
const optionalLabelSchema = z.string().trim().max(48).transform(v => (v.length > 0 ? v : null));

export const accountProfileSchema = z.object({
  account_id: z.string().uuid(),
  email: z.string().email().nullable(),
  display_name: z.string().min(1).max(48).nullable(),
  callsign: z.string().min(1).max(48).nullable(),
  birth_zone: birthZoneSchema,
  avatar_url: z.string().max(512).nullable(),
  has_password: z.boolean(),
  providers: z.array(authProviderSchema),
  created_at: z.string(),
}).strict();
export type AccountProfile = z.infer<typeof accountProfileSchema>;

export const authOptionsSchema = z.object({
  google: z.boolean(),
  password: z.boolean(),
  development: z.boolean(),
  resume: z.boolean(),
}).strict();
export type AuthOptions = z.infer<typeof authOptionsSchema>;

export const localSeatImportSchema = z.object({
  anchor_real_ms: z.number().finite(),
  simulation: z.record(z.string(), z.unknown()),
  previous_extinction: z.unknown().optional(),
}).strict();
export type LocalSeatImport = z.infer<typeof localSeatImportSchema>;

export const registerAccountSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  display_name: optionalLabelSchema.optional(),
  callsign: optionalLabelSchema.optional(),
  birth_zone: birthZoneSchema.optional(),
  remember: z.boolean().optional(),
  local_seat: localSeatImportSchema.optional(),
}).strict();
export type RegisterAccountInput = z.infer<typeof registerAccountSchema>;

export const loginAccountSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  remember: z.boolean().optional(),
}).strict();
export type LoginAccountInput = z.infer<typeof loginAccountSchema>;

export const updateProfileSchema = z.object({
  display_name: optionalLabelSchema.optional(),
  callsign: optionalLabelSchema.optional(),
  birth_zone: birthZoneSchema.optional(),
}).strict();
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  current_password: z.string().min(1).max(128).optional(),
  new_password: passwordSchema,
}).strict();
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const deleteAccountSchema = z.object({
  password: z.string().min(1).max(128).optional(),
  confirm: z.literal('DELETE'),
}).strict();
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

export const googleStartSchema = z.object({
  return_to: z.string().max(512).optional(),
}).strict().optional();
export type GoogleStartInput = z.infer<typeof googleStartSchema>;
