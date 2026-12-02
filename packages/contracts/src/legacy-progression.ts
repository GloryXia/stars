import { z } from 'zod';

const item = z.object({dimension:z.string(),plan_index:z.number().int().nonnegative().optional()}).passthrough();
const ledger = z.object({
  k_tier:z.number().int().min(1).max(3).optional(),
  active_construction:item.nullable(), build_queue:z.array(item),
  allocation_plan:z.object({items:z.array(item),cursor_index:z.number().int().nonnegative()}).passthrough().optional(),
}).passthrough();

/** Shared read boundary for old saves and recorded seat projections. */
export function readLegacyProjects(value:unknown) {
  const {k_tier, ...state}=ledger.parse(value);
  const keep=(entry:z.infer<typeof item>)=>entry.dimension!=='k_tier_up';
  const plan=state.allocation_plan;
  if (plan && plan.cursor_index>plan.items.length) throw new Error('Invalid allocation plan cursor');
  const newIndex=(index:number)=>plan ? index-plan.items.slice(0,index).filter(entry=>!keep(entry)).length : index;
  const remap=(entry:z.infer<typeof item>)=>entry.plan_index===undefined ? entry : {...entry,plan_index:newIndex(entry.plan_index)};
  const canceled=state.active_construction && !keep(state.active_construction) ? state.active_construction : null;
  const current=plan?.items[plan.cursor_index];
  if (plan) state.allocation_plan={...plan,cursor_index:newIndex(plan.cursor_index),items:plan.items.filter(keep)};
  if ('plan_target_level' in state && current && !keep(current)) state.plan_target_level=null;
  state.active_construction=state.active_construction && !canceled ? remap(state.active_construction) : null;
  state.build_queue=state.build_queue.filter(keep).map(remap);
  return {state,canceled,hadTier:k_tier!==undefined};
}

export function readLegacyTimeline(raw:unknown,version:string) {
  const envelope=z.object({schema_version:z.enum(['0.9.0','0.10.0']),initial_snapshot:z.unknown(),
    frames:z.array(z.object({snapshot:z.unknown()}).passthrough())}).passthrough().parse(raw);
  function view(input:unknown) {
    const frame=z.object({schema_version:z.literal(envelope.schema_version),'self.telemetry':z.unknown()}).passthrough().parse(input);
    if (envelope.schema_version==='0.10.0') return {...frame,schema_version:version};
    const {state}=readLegacyProjects(frame['self.telemetry']);
    const {tier_tech,...rest}=z.object({tier_tech:z.number().finite()}).passthrough().parse(state.sdi_breakdown);
    state.sdi_breakdown={...rest,technology:tier_tech};
    delete state.k_max_confirmed;
    if (state.construction_estimates!==undefined) state.construction_estimates=z.array(item).parse(state.construction_estimates).filter(entry=>entry.dimension!=='k_tier_up');
    return {...frame,schema_version:version,'self.telemetry':state};
  }
  return {...envelope,schema_version:version,initial_snapshot:view(envelope.initial_snapshot),frames:envelope.frames.map(f=>({...f,snapshot:view(f.snapshot)}))};
}
