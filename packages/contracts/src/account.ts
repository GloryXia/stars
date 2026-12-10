import { z } from 'zod';

export const BIRTH_ZONES = ['spiral_arm', 'inner_frontier', 'outer_halo'] as const;
export const birthZoneSchema = z.enum(BIRTH_ZONES);
export type BirthZone = z.infer<typeof birthZoneSchema>;

export const authProviderSchema = z.enum(['google']);
export type AuthProvider = z.infer<typeof authProviderSchema>;

const emailSchema = z.string().trim().min(3).max(320).email().transform(v => v.toLowerCase());
const passwordSchema = z.string().min(8).max(128).refine(v => v.trim().length > 0, 'INVALID_PASSWORD');
const optionalLabelSchema = z.string().trim().max(48).transform(v => (v.length > 0 ? v : null));
export const emailVerificationCodeSchema = z.string().trim().regex(/^\d{6}$/, 'INVALID_VERIFICATION_CODE');

export const accountProfileSchema = z.object({
  account_id: z.string().uuid(),
  email: z.string().email().nullable(),
  email_verified: z.boolean(),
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
  email_verification_required: z.boolean(),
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

export const VERIFICATION_PURPOSES = ['register', 'reset_password', 'change_email'] as const;
export const verificationPurposeSchema = z.enum(VERIFICATION_PURPOSES);
export type VerificationPurpose = z.infer<typeof verificationPurposeSchema>;

export const requestRegisterCodeSchema = z.object({
  email: emailSchema,
  locale: z.enum(['zh-CN', 'en']).optional(),
  turnstile_token: z.string().min(1).max(2048).optional(),
}).strict();
export type RequestRegisterCodeInput = z.infer<typeof requestRegisterCodeSchema>;

export const requestPasswordResetCodeSchema = z.object({
  email: emailSchema,
  locale: z.enum(['zh-CN', 'en']).optional(),
  turnstile_token: z.string().min(1).max(2048).optional(),
}).strict();
export type RequestPasswordResetCodeInput = z.infer<typeof requestPasswordResetCodeSchema>;

export const resetPasswordSchema = z.object({
  email: emailSchema,
  verification_code: emailVerificationCodeSchema,
  new_password: passwordSchema,
}).strict();
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const requestEmailChangeCodeSchema = z.object({
  new_email: emailSchema,
  locale: z.enum(['zh-CN', 'en']).optional(),
}).strict();
export type RequestEmailChangeCodeInput = z.infer<typeof requestEmailChangeCodeSchema>;

export const confirmEmailChangeSchema = z.object({
  new_email: emailSchema,
  verification_code: emailVerificationCodeSchema,
  current_password: z.string().min(1).max(128).optional(),
}).strict();
export type ConfirmEmailChangeInput = z.infer<typeof confirmEmailChangeSchema>;

export const logoutAllSchema = z.object({
  include_current: z.boolean().optional(),
}).strict().optional();
export type LogoutAllInput = z.infer<typeof logoutAllSchema>;

export const registerAccountSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  verification_code: emailVerificationCodeSchema.optional(),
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
