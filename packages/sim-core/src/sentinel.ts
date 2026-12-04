import { z } from 'zod';
import { KAPPA_T, reflexSlotSchema, type ReflexRuleConfig, type SeatCommandEnvelope } from '@stars/contracts';
import { SimError } from './errors.js';
import type { EvolutionState } from './evolution.js';
import { activeMechanics } from './runtime-config.js';

const nonnegative = z.number().finite().nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);

export const SENTINEL_GRACE_REAL_S = 30;
export const SENTINEL_COOLDOWN_REAL_S = 60;
export const SENTINEL_GRACE_SIM_MS = Math.round(SENTINEL_GRACE_REAL_S * KAPPA_T * 1000);
export const SENTINEL_COOLDOWN_SIM_MS = Math.round(SENTINEL_COOLDOWN_REAL_S * KAPPA_T * 1000);

export const sentinelRuleStateSchema = z.union([
  z.object({ slot: reflexSlotSchema, condition: z.literal('b1_warning'), action: z.literal('deflect_b1'), last_event_id: z.string().optional() }).strict(),
  z.object({ slot: reflexSlotSchema, condition: z.literal('heat_sink_gte_98'), action: z.literal('vent_sink') }).strict(),
  z.object({ slot: reflexSlotSchema, condition: z.literal('sdi_gte_80'), action: z.literal('detach_outer_node') }).strict(),
  z.object({ slot: reflexSlotSchema, condition: z.literal('sdi_gte_80'), action: z.literal('migrate_seed'), destination_node_id: z.string().min(1).max(128) }).strict(),
]);
export const sentinelStateSchema = z.object({
  trigger_mode: z.enum(['offline_only', 'always_armed']),
  grace_period_real_s: nonnegative,
  last_human_sim_ms: integer,
  slot_cooldowns: z.record(z.enum(['1', '2', '3']), integer).default({}),
  rules: z.array(sentinelRuleStateSchema).max(3),
}).strict();
export type SentinelState = z.infer<typeof sentinelStateSchema>;

export function createSentinel(nowMs = 0): SentinelState {
  return { trigger_mode: 'offline_only', grace_period_real_s: activeMechanics().sentinel.grace_period_real_s, last_human_sim_ms: nowMs, slot_cooldowns: {}, rules: [] };
}

export function sentinelCooldownSimMs(): number {
  return Math.round(activeMechanics().sentinel.slot_cooldown_real_s * KAPPA_T * 1000);
}

export function noteHumanCommand(state: SentinelState | undefined, nowMs: number): void {
  if (state) state.last_human_sim_ms = nowMs;
}

export function isSentinelArmed(state: SentinelState | undefined, nowMs: number, extinct: boolean): boolean {
  if (!state || extinct || state.rules.length === 0) return false;
  return state.trigger_mode === 'always_armed' || nowMs >= state.last_human_sim_ms + Math.round(state.grace_period_real_s * KAPPA_T * 1000);
}

export function nextSentinelTime(state: SentinelState | undefined, nowMs: number, extinct: boolean): number {
  if (!state || extinct || state.rules.length === 0) return Infinity;
  let next = Infinity;
  if (state.trigger_mode === 'offline_only') {
    const armAt = state.last_human_sim_ms + Math.round(state.grace_period_real_s * KAPPA_T * 1000);
    if (armAt > nowMs) next = Math.min(next, armAt);
  }
  for (const rule of state.rules) {
    const cd = state.slot_cooldowns[String(rule.slot) as '1' | '2' | '3'] ?? 0;
    if (cd > nowMs) next = Math.min(next, cd);
  }
  return next;
}

export function configureSentinel(
  state: SentinelState | undefined,
  _nowMs: number,
  action: Extract<SeatCommandEnvelope['action'], { type: 'configure_sentinel_reflex' }>,
): void {
  if (!state) throw new SimError('SENTINEL_UNAVAILABLE', 409);
  if (action.trigger_mode !== undefined) state.trigger_mode = action.trigger_mode;
  if (action.rules !== undefined) {
    const sorted = [...action.rules].sort((a, b) => a.slot - b.slot);
    state.rules = sorted.map((rule: ReflexRuleConfig) => {
      const prior = state.rules.find(old => old.slot === rule.slot && old.condition === rule.condition && old.action === rule.action);
      if (rule.condition === 'b1_warning') {
        return {
          slot: rule.slot, condition: 'b1_warning' as const, action: 'deflect_b1' as const,
          ...(prior && prior.condition === 'b1_warning' && prior.last_event_id ? { last_event_id: prior.last_event_id } : {}),
        };
      }
      if (rule.condition === 'heat_sink_gte_98') {
        return { slot: rule.slot, condition: 'heat_sink_gte_98' as const, action: 'vent_sink' as const };
      }
      if (rule.action === 'migrate_seed') {
        return { slot: rule.slot, condition: 'sdi_gte_80' as const, action: 'migrate_seed' as const, destination_node_id: rule.destination_node_id };
      }
      return { slot: rule.slot, condition: 'sdi_gte_80' as const, action: 'detach_outer_node' as const };
    });
  }
}

export function projectSentinel(state: SentinelState | undefined, evolution: EvolutionState, nowMs: number, extinct: boolean) {
  if (!state) {
    return { max_slots: 3 as const, trigger_mode: 'offline_only' as const, grace_period_real_s: SENTINEL_GRACE_REAL_S, armed_now: false, active_rules: [] };
  }
  const effectiveMs = evolution.halted_sim_ms ?? nowMs;
  return {
    max_slots: 3 as const,
    trigger_mode: state.trigger_mode,
    grace_period_real_s: state.grace_period_real_s,
    armed_now: isSentinelArmed(state, effectiveMs, extinct),
    active_rules: state.rules.map(rule => {
      const until = state.slot_cooldowns[String(rule.slot) as '1' | '2' | '3'] ?? 0;
      const cooldown_rem_real_s = Math.max(0, until - effectiveMs) / 1000 / KAPPA_T;
      if (rule.condition === 'b1_warning') {
        return { slot: rule.slot, condition: 'b1_warning' as const, action: 'deflect_b1' as const, cooldown_rem_real_s };
      }
      if (rule.condition === 'heat_sink_gte_98') {
        return { slot: rule.slot, condition: 'heat_sink_gte_98' as const, action: 'vent_sink' as const, cooldown_rem_real_s };
      }
      if (rule.action === 'migrate_seed') {
        return { slot: rule.slot, condition: 'sdi_gte_80' as const, action: 'migrate_seed' as const, destination_node_id: rule.destination_node_id, cooldown_rem_real_s };
      }
      return { slot: rule.slot, condition: 'sdi_gte_80' as const, action: 'detach_outer_node' as const, cooldown_rem_real_s };
    }),
  };
}

export function validateSentinel(state: SentinelState, evolution: EvolutionState, nowMs: number): void {
  const limit = evolution.halted_sim_ms ?? nowMs;
  const slots = state.rules.map(r => r.slot);
  if (state.last_human_sim_ms > limit || new Set(slots).size !== slots.length) {
    throw new SimError('INVALID_SENTINEL_SNAPSHOT', 422);
  }
}
