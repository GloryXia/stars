import { z } from 'zod';
import {
  KAPPA_T,
  MIN_START_K,
  SIM_SECONDS_PER_YEAR,
  FACILITY_REFERENCE_T,
  buildQueueItemSchema,
  evolutionDimensionSchema,
  capabilityPointsSchema,
  initialCapabilityPoints,
  homeFacilitiesSchema,
  constructionDimensions,
  defaultFacilityMass,
  isHomeFacility,
  observatoryTier,
  hasPlanetaryDefense,
  installedCapacity,
  islandPowerCapacity,
  storageRating,
  capabilityMultiplier,
  facilityNominalMs,
  engineeringLoad,
  engineeringSupply,
  workingSeconds,
  dysonOrderSchema,
  dysonBatchSchema,
  kardashevFromWatts,
  orbitalThermalBounds,
  swarmOutput,
  type CivilizationCapability,
  type EvolutionDimension,
} from '@stars/contracts';
import { SimError } from './errors.js';
import {
  stabilityStateSchema,
  createStability,
  sampleStability,
  projectStability,
  stabilityNetwork,
  stabilitySignature,
} from './stability.js';
import {
  growthStateSchema,
  createGrowth,
  sampleXi,
  advanceNoise,
  humanReferenceRate,
  humanReferencePoints,
  GROWTH_STEP_MS,
  YEAR_MS,
  type GrowthOptions,
} from './growth.js';
import { activeHazardsConfig, activeMechanics } from './runtime-config.js';

const nonnegative = z.number().finite().nonnegative();
const integer = nonnegative.int().max(Number.MAX_SAFE_INTEGER);
const TRICKLE_CHARGE_SHARE = 0.10;

export const evolutionInputsSchema = z.object({
  k_value: z.number().finite(),
  xi: z.number().finite().min(-0.65).max(0.65),
  sdi_fraction: nonnegative.max(1),
  p_pop: z.number().finite().min(0.88).max(1.12),
  i_sci: z.number().finite().min(0.90).max(1.10),
}).strict();

export const evolutionStateSchema = z.object({
  habitat: z.object({
    residents: integer.positive(),
    ambient_k: z.number().finite().positive(),
    required_w: nonnegative,
    /** Active environmental shielding/thermal load multiplier (e.g. during GMC astrosphere compression). */
    env_load_mult: nonnegative.positive().optional(),
  }).strict().optional(),
  power_meter: z.object({
    reference_k: z.number().finite().refine(k => Number.isFinite(10 ** (6 + 10 * k)) && 10 ** (6 + 10 * k) > 0),
    lost_main_units: nonnegative,
  }).strict(),
  home_facilities: homeFacilitiesSchema,
  swarm: z.object({
    host: z.string(),
    power: nonnegative.default(0),
    batches: z.array(dysonBatchSchema.extend({ loss_report_year: nonnegative.optional() })),
  }).strict(),
  grid_repair: z.object({
    at_ms: integer,
    work_left_ms: nonnegative.positive(),
  }).strict().optional(),
  grid_last_restored_ms: integer.optional(),
  storage: z.object({
    at_ms: integer,
    stored: nonnegative,
  }).strict(),
  home_freight: z.object({
    at_ms: integer,
    stock: nonnegative,
  }).strict(),
  defense_magazine_t: nonnegative.optional(),
  capability_points: capabilityPointsSchema,
  birth_k: z.number().finite().min(MIN_START_K).max(2).optional(),
  inputs: evolutionInputsSchema,
  growth: growthStateSchema.nullable().default(null),
  stability: stabilityStateSchema.nullable().default(null),
  halted_sim_ms: integer.nullable().default(null),
  n_worlds: integer.min(1).max(4),
  anchor_sim_ms: integer,
  initial_points: nonnegative,
  spent_points: nonnegative,
  build_queue: z.array(buildQueueItemSchema.omit({ material_shortage_t: true })).max(5),
  active_construction: z.object({
    dimension: evolutionDimensionSchema,
    target_level: integer.positive(),
    unit_mass_t: nonnegative.positive().optional(),
    dyson: dysonOrderSchema.optional(),
    started_sim_ms: integer,
    finishes_sim_ms: integer.nullable(),
    work: z.object({ at_ms: integer, completed_ms: nonnegative }).strict(),
  }).strict().nullable(),
}).strict();

export type EvolutionState = z.infer<typeof evolutionStateSchema>;
type Construction = NonNullable<EvolutionState['active_construction']>;

export interface EvolutionOptions {
  inputs?: Partial<z.infer<typeof evolutionInputsSchema>>;
  n_worlds?: number;
  facilities?: Partial<Record<keyof EvolutionState['home_facilities'], number>>;
  capability_points?: Partial<EvolutionState['capability_points']>;
  initial_points?: number;
  initial_stock_t?: number;
  growth?: GrowthOptions;
  dynamic_sdi?: boolean;
  s_org?: number;
}

export function createEvolution(anchorSimMs = 0, options: EvolutionOptions = {}): EvolutionState {
  const cfg = activeMechanics();
  const facInit = (key: keyof EvolutionState['home_facilities']) => {
    const t = options.facilities?.[key] ?? 0;
    return { count: t > 0 ? 1 : 0, installed_t: t };
  };
  const startK = options.inputs?.k_value ?? (options.growth ? 0.56 : 1.10);
  z.number().min(MIN_START_K).max(2).parse(startK);

  const state = evolutionStateSchema.parse({
    power_meter: { reference_k: startK, lost_main_units: 0 },
    home_facilities: {
      power_plant: facInit('power_plant'),
      workshop: facInit('workshop'),
      island_power: facInit('island_power'),
      energy_storage: facInit('energy_storage'),
      observatory: facInit('observatory'),
      planetary_defense: facInit('planetary_defense'),
      dyson_array: facInit('dyson_array'),
    },
    swarm: { host: 'A', power: 0, batches: [] },
    storage: { at_ms: anchorSimMs, stored: 0 },
    home_freight: {
      at_ms: anchorSimMs,
      stock: options.initial_stock_t ?? cfg.expedition.freight_capacity_t,
    },
    capability_points: { ...initialCapabilityPoints, ...options.capability_points },
    inputs: { k_value: startK, xi: 0, sdi_fraction: 0, p_pop: 1, i_sci: 1, ...options.inputs },
    growth: options.growth ? createGrowth(anchorSimMs, options.growth, options.n_worlds ?? 1) : null,
    n_worlds: options.n_worlds ?? 1,
    anchor_sim_ms: anchorSimMs,
    initial_points: options.initial_points ?? 0,
    spent_points: 0,
    build_queue: [],
    active_construction: null,
  });

  // Calibrate reference_k so initial operating power corresponds cleanly to startK.
  const { used } = localPower(state);
  const connected = generatingCapacity(state, true);
  const normal = used || Math.min(connected.power_capacity, connected.industry_capacity);
  state.power_meter.reference_k = startK - Math.log10(normal) / 10;
  state.inputs.k_value = powerReading(state)?.k ?? startK;

  if (state.growth) {
    state.inputs.xi = sampleXi(state.growth, anchorSimMs);
    if (options.dynamic_sdi) {
      state.stability = createStability(anchorSimMs, options.s_org ?? 1);
      sampleStability(state, anchorSimMs, 1);
    }
  }
  return state;
}

export function swarmPower(state: EvolutionState): number {
  return state.swarm.power;
}

export function swarmPowerWAtHost(state: EvolutionState, hostId: string): number {
  if (state.halted_sim_ms !== null) return 0;
  return swarmOutput(
    state.swarm.batches.filter(b => b.host === hostId && b.end_year === undefined),
  ).power_w;
}

export function activeSwarmPowerW(state: EvolutionState): number {
  return swarmPowerWAtHost(state, state.swarm.host);
}

function updateSwarmPower(state: EvolutionState): void {
  state.swarm.power = swarmOutput(
    state.swarm.batches.filter(b => b.host === state.swarm.host && b.end_year === undefined),
  ).power;
}

export function generatingCapacity(state: EvolutionState, mainOnline = !state.grid_repair) {
  const installed = state.home_facilities;
  const independent = islandPowerCapacity(installed.island_power.installed_t, state.capability_points.energy);
  const main = installedCapacity(installed.power_plant.installed_t, state.capability_points.energy);
  // Both planetary power plants and Dyson beam-down rectennas feed the connected main grid and share k_drop damage.
  const connected = Math.max(0, main + swarmPower(state) - state.power_meter.lost_main_units);
  return {
    power_capacity: independent + (mainOnline ? connected : 0),
    industry_capacity: installedCapacity(installed.workshop.installed_t, state.capability_points.industry),
  };
}

function wattsPerUnit(state: EvolutionState): number {
  return 10 ** (6 + 10 * state.power_meter.reference_k);
}

function effectiveHabitatRequiredW(state: EvolutionState): number {
  if (!state.habitat) return 0;
  const mult = state.habitat.env_load_mult ?? 1;
  if (state.habitat.required_w > 0) {
    return state.habitat.required_w * mult;
  }
  // Even on a temperate cradle with 0 W passive climate load, active astrosphere compression (e.g. GMC passage)
  // requires planetary radiation & atmospheric stabilization power proportional to (mult - 1).
  return mult > 1 ? (mult - 1) * 0.30 * wattsPerUnit(state) : 0;
}

function habitatLoad(state: EvolutionState): number {
  return state.habitat ? effectiveHabitatRequiredW(state) / wattsPerUnit(state) : 0;
}

/** Fully automatic storage charging & backup discharging. */
function storageFlow(state: EvolutionState, generation = generatingCapacity(state)): number {
  const bank = state.storage;
  const rating = storageRating(state.home_facilities.energy_storage.installed_t);
  if (rating.capacity <= 0) return 0;
  const supply = generation.power_capacity;
  const habitat = habitatLoad(state);
  const shortage = state.grid_repair ? habitat + generation.industry_capacity - supply : habitat - supply;
  if (shortage > 0 && bank.stored > 0) {
    return -Math.min(rating.converter, shortage);
  }
  if (state.grid_repair || supply <= habitat || bank.stored >= rating.capacity) return 0;
  const productionSupply = supply - habitat;
  const desiredCharge = Math.max(productionSupply - generation.industry_capacity, productionSupply * TRICKLE_CHARGE_SHARE);
  return Math.min(rating.converter, productionSupply, desiredCharge);
}

export function homeCapacity(state: EvolutionState) {
  const gen = generatingCapacity(state);
  return {
    ...gen,
    power_capacity: Math.max(0, gen.power_capacity - storageFlow(state, gen) - habitatLoad(state)),
  };
}

function localPower(state: EvolutionState) {
  const gen = generatingCapacity(state);
  const online = state.halted_sim_ms === null;
  const generated = online ? gen.power_capacity : 0;
  const flow = online ? storageFlow(state, gen) : 0;
  const charging = Math.max(0, flow);
  const discharging = Math.max(0, -flow);
  const available = generated + discharging;
  const habitat = Math.min(available, habitatLoad(state));
  const production = Math.min(gen.industry_capacity, Math.max(0, available - habitat - charging));
  const used = Math.min(available, habitat + production + charging);
  return { available, used, generated, charging, discharging, production, habitat, unused: Math.max(0, available - used) };
}

function storageBoundary(state: EvolutionState): number {
  const flow = storageFlow(state);
  if (!flow) return Infinity;
  const bank = state.storage;
  const capacity = storageRating(state.home_facilities.energy_storage.installed_t).capacity;
  const remaining = flow > 0 ? capacity - bank.stored : -bank.stored;
  if (remaining === 0) return Infinity;
  const due = bank.at_ms + Math.max(1, Math.ceil((remaining / flow) * YEAR_MS));
  return Number.isSafeInteger(due) ? due : Infinity;
}

export function storedEnergy(state: EvolutionState, now: number): number {
  const bank = state.storage;
  const capacity = storageRating(state.home_facilities.energy_storage.installed_t).capacity;
  if (capacity <= 0) return 0;
  const flow = storageFlow(state);
  if (now >= storageBoundary(state)) return flow > 0 ? capacity : 0;
  return Math.min(capacity, Math.max(0, bank.stored + flow * ((now - bank.at_ms) / YEAR_MS)));
}

function commitStorage(state: EvolutionState, now: number): void {
  state.storage.stored = storedEnergy(state, now);
  state.storage.at_ms = now;
}

function energyBalance(state: EvolutionState, now: number) {
  const rates = localPower(state);
  const unit = wattsPerUnit(state);
  const unitWh = unit * (SIM_SECONDS_PER_YEAR / 3600);
  const rating = storageRating(state.home_facilities.energy_storage.installed_t);
  const orbitalW = activeSwarmPowerW(state);
  return {
    generated_w: rates.generated * unit,
    production_w: rates.production * unit,
    charging_w: rates.charging * unit,
    discharging_w: rates.discharging * unit,
    unused_w: rates.unused * unit,
    stored_wh: storedEnergy(state, now) * unitWh,
    capacity_wh: rating.capacity * unitWh,
    ...(orbitalW > 0 && {
      orbital_intercepted_w: orbitalW,
      orbital_k_value: kardashevFromWatts(orbitalW),
    }),
    ...(state.habitat && state.halted_sim_ms === null && {
      habitat: {
        residents: state.habitat.residents,
        ambient_k: state.habitat.ambient_k,
        required_w: effectiveHabitatRequiredW(state),
        supplied_w: rates.habitat >= habitatLoad(state) ? effectiveHabitatRequiredW(state) : rates.habitat * unit,
      },
    }),
  };
}

export function powerReading(state: EvolutionState) {
  const { available, used } = localPower(state);
  const referenceK = state.power_meter.reference_k;
  const unit = 10 ** (6 + 10 * referenceK);
  return {
    available_w: available * unit,
    used_w: used * unit,
    k: used > 0 ? referenceK + Math.log10(used) / 10 : null,
  };
}

export function productivity(state: EvolutionState) {
  const pi_exp = Math.exp(1.35 * (state.inputs.k_value - 0.56));
  const xi_stochastic_factor = Math.exp(state.inputs.xi);
  return {
    pi_exp,
    xi_stochastic_factor,
    total: state.halted_sim_ms === null ? pi_exp * xi_stochastic_factor * (1 - state.inputs.sdi_fraction) : 0,
  };
}

export function observationPowerFraction(state: EvolutionState): number {
  // Deep-space observatories & neutrino arrays draw megawatts (<5% of a 400 GW planetary grid),
  // staying at 100% instrument sensitivity unless grid supply collapses near blackout.
  return Math.min(1, homeCapacity(state).power_capacity / 0.05);
}

export function currentObservatoryTier(state: EvolutionState): 0 | 1 | 2 | 3 | 4 {
  return observatoryTier(
    state.home_facilities.observatory.installed_t,
    activeMechanics().construction.instrument_reference_t,
  );
}

export function hasDeflectionHardware(state: EvolutionState): boolean {
  const minT = activeMechanics().construction.instrument_reference_t;
  return (
    currentObservatoryTier(state) >= 1 &&
    hasPlanetaryDefense(state.home_facilities.planetary_defense.installed_t, minT) &&
    observationPowerFraction(state) > 0
  );
}

export function deflectionCostStatus(state: EvolutionState, now = state.home_freight.at_ms) {
  const cfg = activeHazardsConfig().impact;
  const baseT = cfg.interceptor_cost_t ?? 8;
  const magazineT = state.defense_magazine_t ?? 0;
  const current_stock_t = homeFreight(state, now).stock;
  if (magazineT >= baseT) {
    return {
      required_stock_t: 0,
      discharge_py: 0,
      magazine_used_t: baseT,
      current_stock_t,
      shortage_t: 0,
    };
  }
  const remBaseT = Math.max(0, baseT - magazineT);
  const pulsePy = cfg.pulse_storage_discount_py ?? 0.4;
  const storedPy = storedEnergy(state, now);
  const usePulse = pulsePy > 0 && storedPy + 1e-9 >= pulsePy;
  const required_stock_t = usePulse ? remBaseT * 0.5 : remBaseT;
  const discharge_py = usePulse ? pulsePy : 0;
  const shortage_t = Math.max(0, required_stock_t - current_stock_t);
  return {
    required_stock_t,
    discharge_py,
    magazine_used_t: magazineT,
    current_stock_t,
    shortage_t,
  };
}

export function canDeflectImpacts(state: EvolutionState, now = state.home_freight.at_ms): boolean {
  return hasDeflectionHardware(state) && deflectionCostStatus(state, now).shortage_t <= 1e-9;
}

export function consumeDeflectionResources(
  state: EvolutionState,
  now: number,
  confirmedStars = state.growth?.confirmed_stars ?? 1,
): { freight_spent_t: number; storage_spent_py: number; used_magazine: boolean } {
  const cost = deflectionCostStatus(state, now);
  if (cost.shortage_t > 1e-9) {
    throw new SimError('INSUFFICIENT_DEFENSE_STOCK', 409);
  }
  commitHomeFreight(state, now);
  commitStorage(state, now);
  const used_magazine = cost.magazine_used_t > 0;
  if (cost.magazine_used_t > 0) {
    const remMag = Math.max(0, (state.defense_magazine_t ?? 0) - cost.magazine_used_t);
    if (remMag > 1e-9) state.defense_magazine_t = remMag;
    else delete state.defense_magazine_t;
  }
  if (cost.required_stock_t > 0) {
    state.home_freight.stock = Math.max(0, state.home_freight.stock - cost.required_stock_t);
  }
  if (cost.discharge_py > 0) {
    state.storage.stored = Math.max(0, state.storage.stored - cost.discharge_py);
  }
  settleEvolution(state, now, confirmedStars);
  return {
    freight_spent_t: Number((cost.required_stock_t + cost.magazine_used_t).toFixed(3)),
    storage_spent_py: Number(cost.discharge_py.toFixed(3)),
    used_magazine,
  };
}

function gridRepairRate(state: EvolutionState): number {
  return (
    homeCapacity(state).industry_capacity *
    state.inputs.p_pop *
    capabilityMultiplier(state.capability_points.survival) *
    activeHazardsConfig().recovery.repair_speed_multiplier
  );
}

function gridRestorationTime(state: EvolutionState): number {
  const repair = state.grid_repair;
  if (!repair) return Infinity;
  const rate = gridRepairRate(state);
  if (rate <= 0) return Infinity;
  const due = repair.at_ms + Math.max(1, Math.ceil(repair.work_left_ms / rate));
  return Number.isSafeInteger(due) ? due : Infinity;
}

function commitGridRepair(state: EvolutionState, now: number): void {
  const repair = state.grid_repair;
  if (repair) {
    const work = (now - repair.at_ms) * gridRepairRate(state);
    repair.work_left_ms = Math.max(0, repair.work_left_ms - work);
    repair.at_ms = now;
  }
}

function pointFactors(state: EvolutionState) {
  const capacity = homeCapacity(state);
  const outMult = Math.min(capacity.power_capacity, capacity.industry_capacity);
  return {
    local: state.halted_sim_ms === null ? outMult * state.inputs.p_pop * state.inputs.i_sci : 0,
    stability: 1 - state.inputs.sdi_fraction,
    fluctuation: Math.exp(state.inputs.xi),
  };
}

function actualPointOutput(state: EvolutionState, reference: number): number {
  const { local, stability, fluctuation } = pointFactors(state);
  return reference * local * stability * fluctuation;
}

export function evolutionRate(state: EvolutionState, now = state.growth?.points_at_ms ?? state.anchor_sim_ms): number {
  now = state.halted_sim_ms ?? now;
  if (state.growth) {
    return actualPointOutput(state, humanReferenceRate((now - state.growth.origin_sim_ms) / YEAR_MS));
  }
  return 0.0056 * productivity(state).total * state.inputs.p_pop * state.inputs.i_sci;
}

function earned(state: EvolutionState, now: number): number {
  now = state.halted_sim_ms ?? now;
  if (state.growth) {
    const from = state.growth.points_at_ms;
    return (
      state.growth.earned_at_segment +
      actualPointOutput(state, humanReferencePoints((from - state.growth.origin_sim_ms) / YEAR_MS, (now - from) / YEAR_MS))
    );
  }
  return evolutionRate(state, now) * ((now - state.anchor_sim_ms) / YEAR_MS);
}

function commitLocalProduction(state: EvolutionState, now: number): void {
  if (!state.growth) return;
  state.growth.earned_at_segment = earned(state, now);
  state.growth.points_at_ms = now;
}

function commitGridLoads(state: EvolutionState, now: number): void {
  commitLocalProduction(state, now);
  commitHomeFreight(state, now);
  commitWork(state, now);
}

/** Main-grid assets share a failure; independent power & automatic storage continue serving workshops. */
export function interruptHomeGrid(
  state: EvolutionState,
  now: number,
  stars: number,
  override?: { baseRepairYears?: number; requiredPartsT?: number },
): number {
  const independent = islandPowerCapacity(
    state.home_facilities.island_power.installed_t,
    state.capability_points.energy,
  );
  const normal = generatingCapacity(state, true);
  const demand = Math.min(normal.power_capacity, normal.industry_capacity + habitatLoad(state));
  commitGridLoads(state, now);
  commitStorage(state, now);
  commitGridRepair(state, now);

  const recovery = activeHazardsConfig().recovery;
  const requiredParts = override?.requiredPartsT ?? recovery.grid_parts_per_impact_t;
  const baseRepairYears = override?.baseRepairYears ?? recovery.base_repair_years;
  const fromMagazine = Math.min(requiredParts, state.defense_magazine_t ?? 0);
  if (fromMagazine > 0) {
    const remMag = Math.max(0, (state.defense_magazine_t ?? 0) - fromMagazine);
    if (remMag > 1e-9) state.defense_magazine_t = remMag;
    else delete state.defense_magazine_t;
  }
  const afterMag = requiredParts - fromMagazine;
  const fromDepot = Math.min(afterMag, state.home_freight.stock);
  state.home_freight.stock -= fromDepot;
  const missingParts = afterMag - fromDepot;
  const extraWorkMs = missingParts * recovery.rebuild_years_per_t * YEAR_MS;

  state.grid_repair = {
    at_ms: now,
    work_left_ms: (state.grid_repair?.work_left_ms ?? 0) + baseRepairYears * YEAR_MS + extraWorkMs,
  };
  updateCompletion(state);
  settleEvolution(state, now, stars);

  const repairYears = Math.max(0.1, (gridRestorationTime(state) - now) / YEAR_MS);
  const storedCover = Math.min(-storageFlow(state), state.storage.stored / repairYears);
  return demand > 0 ? Math.max(0, 1 - (independent + storedCover) / demand) : 0;
}

export function tickGrowth(state: EvolutionState, now: number): boolean {
  if (state.halted_sim_ms !== null) return false;
  const growth = state.growth;
  if (!growth || now !== growth.next_tick_sim_ms) return false;
  commitLocalProduction(state, now);
  advanceNoise(growth);
  growth.next_tick_sim_ms += GROWTH_STEP_MS;
  state.inputs.xi = sampleXi(growth, now);
  sampleStability(state, now, growth.confirmed_stars);
  return true;
}

function syncGrowthCapacity(state: EvolutionState, now: number, confirmedStars: number, remoteSpan?: number): boolean {
  const growth = state.growth;
  const measured = powerReading(state).k;
  const powerChanged = measured != null && measured !== state.inputs.k_value;
  const riskChanged =
    state.stability &&
    (state.stability.source_signature !== stabilitySignature(state, confirmedStars) ||
      (remoteSpan !== undefined && state.stability.remote_span_ly !== remoteSpan));
  if (!growth || (growth.worlds === state.n_worlds && growth.confirmed_stars === confirmedStars && !riskChanged && !powerChanged)) {
    return false;
  }
  commitLocalProduction(state, now);
  if (measured != null) state.inputs.k_value = measured;
  growth.worlds = state.n_worlds;
  growth.confirmed_stars = confirmedStars;
  if (state.stability && remoteSpan !== undefined) state.stability.remote_span_ly = remoteSpan;
  sampleStability(state, now, confirmedStars);
  return true;
}

export function availablePoints(state: EvolutionState, now: number): number {
  return state.initial_points + earned(state, now) - state.spent_points;
}

export function depotCapacity(state: EvolutionState): number {
  const cfg = activeMechanics().expedition;
  return cfg.freight_capacity_t + state.capability_points.space * cfg.space_capacity_per_point_t;
}

export function investCapability(
  state: EvolutionState,
  capability: CivilizationCapability,
  points: number,
  now: number,
  stars: number,
): void {
  if (points > availablePoints(state, now)) throw new SimError('INSUFFICIENT_POINTS', 409);
  const spent = state.spent_points + points;
  const invested = state.capability_points[capability] + points;
  if (spent === state.spent_points || invested === state.capability_points[capability]) {
    throw new SimError('POINTS_BELOW_PRECISION', 422);
  }
  commitGridLoads(state, now);
  commitStorage(state, now);
  if (capability === 'industry' || capability === 'survival') commitGridRepair(state, now);
  state.capability_points[capability] = invested;
  state.spent_points = spent;
  updateCompletion(state);
  settleEvolution(state, now, stars);
}

function currentLevel(state: EvolutionState, dimension: EvolutionDimension): number {
  if (isHomeFacility(dimension)) return state.home_facilities[dimension].count;
  return state.n_worlds;
}

function maxLevel(dimension: EvolutionDimension): number {
  return isHomeFacility(dimension) ? Number.MAX_SAFE_INTEGER : 4;
}

function nextRequestedLevel(state: EvolutionState, dimension: EvolutionDimension): number {
  return (
    currentLevel(state, dimension) +
    1 +
    state.build_queue.filter(item => item.dimension === dimension).length +
    (state.active_construction?.dimension === dimension ? 1 : 0)
  );
}

function projectMaterials(dimension: EvolutionDimension, unitMass?: number): number {
  const cfg = activeMechanics().construction;
  if (dimension === 'world_up') return cfg.world_up_materials_t;
  if (unitMass !== undefined) return unitMass;
  return dimension === 'observatory' || dimension === 'planetary_defense'
    ? cfg.instrument_reference_t
    : cfg.facility_reference_t;
}

function durationMs(state: EvolutionState, dimension: EvolutionDimension, unitMass?: number): number {
  const cfg = activeMechanics().construction;
  if (dimension === 'world_up') {
    return Math.max(1, Math.ceil((cfg.world_up_years * YEAR_MS) / state.inputs.p_pop));
  }
  return facilityNominalMs(projectMaterials(dimension, unitMass), state.inputs.p_pop);
}

export function constructionThroughput(
  state: EvolutionState,
  project: { dimension: EvolutionDimension; unit_mass_t?: number } | null = state.active_construction,
) {
  const demand = project ? engineeringLoad(projectMaterials(project.dimension, project.unit_mass_t)) : 1;
  const capacity = homeCapacity(state);
  return engineeringSupply(capacity.power_capacity, capacity.industry_capacity, demand);
}

function completedWork(active: Pick<Construction, 'work'>, now: number, rate: number): number {
  return active.work.completed_ms + (now - active.work.at_ms) * rate;
}

function commitWork(state: EvolutionState, now: number): void {
  const active = state.active_construction;
  if (active) {
    active.work = {
      at_ms: now,
      completed_ms: completedWork(active, now, constructionThroughput(state).work_rate),
    };
  }
}

function completionTime(state: EvolutionState, active: Construction): number | null {
  const nominal = durationMs(state, active.dimension, active.unit_mass_t);
  const rate = constructionThroughput(state, active).work_rate;
  if (rate <= 0) return null;
  const finish = active.work.at_ms + Math.max(1, Math.ceil((nominal - active.work.completed_ms) / rate));
  return Number.isSafeInteger(finish) ? finish : null;
}

function updateCompletion(state: EvolutionState): void {
  const active = state.active_construction;
  if (active) active.finishes_sim_ms = completionTime(state, active);
}

function constructionEstimates(state: EvolutionState, now: number) {
  const stock = homeFreight(state, now).stock;
  const dimensions = constructionDimensions(state.n_worlds);
  return dimensions.flatMap(dimension => {
    const level = nextRequestedLevel(state, dimension);
    if (level > maxLevel(dimension)) return [];
    const materials = projectMaterials(dimension);
    const nominal = durationMs(state, dimension);
    const { work_rate, power_ratio, industry_ratio } = constructionThroughput(state, { dimension });
    return [
      {
        dimension,
        target_level: level,
        material_cost_t: materials,
        material_shortage_t: Math.max(0, materials - stock),
        power_ratio,
        industry_ratio,
        nominal_sim_s: nominal / 1000,
        working_sim_s: workingSeconds(nominal, work_rate, now),
      },
    ];
  });
}

/** Finite planetary & intra-system extraction efficiency: extra worlds expand accessible reserves rather than granting infinite matter. */
export function planetaryResourceFactor(state: EvolutionState): number {
  const cfg = activeMechanics().construction;
  if (!cfg.planetary_depletion_enabled) return 1;
  const installed = state.home_facilities;
  const totalT =
    installed.power_plant.installed_t +
    installed.workshop.installed_t +
    installed.island_power.installed_t +
    installed.energy_storage.installed_t +
    installed.observatory.installed_t +
    installed.planetary_defense.installed_t +
    installed.dyson_array.installed_t;
  const effectiveReserveT = cfg.crustal_reserve_t * state.n_worlds ** 1.35;
  if (totalT <= effectiveReserveT) return 1;
  const excess = totalT - effectiveReserveT;
  const floorRatio = Math.min(0.82, cfg.depletion_floor_ratio + 0.08 * (state.n_worlds - 1));
  return floorRatio + (1 - floorRatio) * Math.exp(-excess / effectiveReserveT);
}

export function homeFreight(state: EvolutionState, now: number) {
  now = state.halted_sim_ms ?? now;
  const depot = state.home_freight;
  const cfg = activeMechanics().expedition;
  const capacity = homeCapacity(state);
  const resFactor = planetaryResourceFactor(state);
  const lineRate = cfg.freight_t_per_year * resFactor * Math.min(capacity.power_capacity, capacity.industry_capacity);
  const active = state.active_construction;
  let constructionTonnes = 0;
  let constructionRate = 0;
  if (active) {
    const duration = durationMs(state, active.dimension, active.unit_mass_t);
    const rate = constructionThroughput(state, active).work_rate;
    const start = Math.max(active.work.at_ms, depot.at_ms);
    const end = Math.min(active.finishes_sim_ms ?? Infinity, now);
    const shareAt = (time: number) => rate * (0.75 - 0.5 * Math.min(1, completedWork(active, time, rate) / duration));
    if (end > start) {
      constructionTonnes = ((lineRate * (end - start)) / YEAR_MS) * ((shareAt(start) + shareAt(end)) / 2);
    }
    if (now >= active.started_sim_ms && now < (active.finishes_sim_ms ?? Infinity)) {
      constructionRate = lineRate * shareAt(now);
    }
  }
  const years = (now - depot.at_ms) / YEAR_MS;
  const supply = Math.max(0, lineRate * years - constructionTonnes);
  const capacity_t = depotCapacity(state);
  const stock = Math.min(capacity_t, depot.stock + supply);
  const running = state.halted_sim_ms === null;
  const packing = running ? Math.max(0, lineRate - constructionRate) : 0;
  return {
    stock,
    capacity_t,
    construction_rate: running ? constructionRate : 0,
    packing_rate: packing,
    ...(resFactor < 0.9999 ? { resource_efficiency: Number(resFactor.toFixed(3)) } : {}),
  };
}

export function commitHomeFreight(state: EvolutionState, now: number): void {
  const freight = homeFreight(state, now);
  state.home_freight.at_ms = now;
  state.home_freight.stock = freight.stock;
}

export function settleEvolution(
  state: EvolutionState,
  now: number,
  confirmedStars: number,
  remoteSpan?: number,
): boolean {
  if (state.halted_sim_ms !== null) return false;
  let changed = false;
  const statuses = state.build_queue.map(item => item.status);
  const restored = gridRestorationTime(state) === now;
  const storageChanged = storageBoundary(state) === now;
  if (storageChanged || restored) {
    commitGridLoads(state, now);
    commitStorage(state, now);
  }
  const active = state.active_construction;
  if (active && active.finishes_sim_ms !== null && active.finishes_sim_ms <= now) {
    commitHomeFreight(state, now);
    commitLocalProduction(state, now);
    commitStorage(state, now);
    if (active.dimension === 'world_up') {
      state.n_worlds = active.target_level;
    } else {
      if (active.dimension === 'workshop') commitGridRepair(state, now);
      const facility = state.home_facilities[active.dimension];
      if (active.dyson) {
        const batches = state.swarm.batches;
        if (active.dyson.replace_index !== undefined) {
          batches[active.dyson.replace_index]!.end_year = now / YEAR_MS;
        }
        batches.push({ ...active.dyson, online_year: now / YEAR_MS });
        updateSwarmPower(state);
      }
      facility.count = active.target_level;
      facility.installed_t += active.unit_mass_t ?? defaultFacilityMass(active.dimension);
      facility.last_commissioned_sim_s = now / 1000;
    }
    state.active_construction = null;
    changed = true;
  }
  if (restored) {
    delete state.grid_repair;
    state.grid_last_restored_ms = now;
  }
  if (storageChanged || restored) {
    updateCompletion(state);
    changed = true;
  }
  changed = syncGrowthCapacity(state, now, confirmedStars, remoteSpan) || changed;

  for (const item of state.build_queue) item.status = 'queued';
  const head = state.build_queue[0];
  if (state.active_construction || !head) {
    return changed || state.build_queue.some((item, i) => item.status !== statuses[i]);
  }
  const level = currentLevel(state, head.dimension) + 1;
  const materials = projectMaterials(head.dimension, head.unit_mass_t);
  const throughput = constructionThroughput(state, head);
  if (throughput.work_rate <= 0) {
    head.status = 'waiting_supply';
  } else if (homeFreight(state, now).stock < materials) {
    head.status = 'waiting_materials';
  } else {
    const nominal = durationMs(state, head.dimension, head.unit_mass_t);
    if (!Number.isSafeInteger(now + nominal)) throw new SimError('TIME_OUT_OF_RANGE', 422);
    commitHomeFreight(state, now);
    state.home_freight.stock -= materials;
    state.build_queue.shift();
    state.active_construction = {
      dimension: head.dimension,
      target_level: level,
      started_sim_ms: now,
      finishes_sim_ms: now + nominal,
      work: { at_ms: now, completed_ms: 0 },
      ...(head.dyson && { dyson: head.dyson }),
      ...(head.unit_mass_t !== undefined && { unit_mass_t: head.unit_mass_t }),
    };
    updateCompletion(state);
    return true;
  }
  return changed || state.build_queue.some((item, i) => item.status !== statuses[i]);
}

export function nextEvolutionTime(state: EvolutionState, now: number): number {
  if (state.halted_sim_ms !== null) return Infinity;
  let next = Math.min(
    state.growth?.next_tick_sim_ms ?? Infinity,
    gridRestorationTime(state),
    storageBoundary(state),
  );
  if (state.active_construction) {
    return Math.min(next, state.active_construction.finishes_sim_ms ?? Infinity);
  }
  const head = state.build_queue[0];
  if (!head) return next;
  const materials = projectMaterials(head.dimension, head.unit_mass_t);
  if (constructionThroughput(state, head).work_rate <= 0) return next;
  const freight = homeFreight(state, now);
  if (freight.stock >= materials) return now;
  if (freight.packing_rate <= 0) return next;
  const waitMs = Math.max(1, Math.ceil(((materials - freight.stock) / freight.packing_rate) * YEAR_MS));
  return Number.isSafeInteger(now + waitMs) ? Math.min(next, now + waitMs) : next;
}

export function enqueueConstruction(
  state: EvolutionState,
  dimension: Exclude<EvolutionDimension, 'dyson_array'>,
  unitMass: number | undefined,
  now: number,
  confirmedStars: number,
): void {
  if (state.build_queue.length >= 5) throw new SimError('BUILD_QUEUE_FULL', 409);
  if (nextRequestedLevel(state, dimension) > maxLevel(dimension)) throw new SimError('DIMENSION_MAXED', 409);
  const effectiveMass = isHomeFacility(dimension) ? (unitMass ?? projectMaterials(dimension)) : undefined;
  const nominal = durationMs(state, dimension, effectiveMass);
  if (!Number.isSafeInteger(now + nominal)) throw new SimError('TIME_OUT_OF_RANGE', 422);
  state.build_queue.push({
    dimension,
    ...(effectiveMass !== undefined && { unit_mass_t: effectiveMass }),
    queued_at_sim_s: now / 1000,
    status: 'queued',
  });
  settleEvolution(state, now, confirmedStars);
}

export function removeConstruction(
  state: EvolutionState,
  queueIndex: number,
  now: number,
  confirmedStars: number,
): void {
  if (queueIndex >= state.build_queue.length) throw new SimError('QUEUE_INDEX_OUT_OF_RANGE', 422);
  state.build_queue.splice(queueIndex, 1);
  settleEvolution(state, now, confirmedStars);
}

export const DYSON_MIN_LAUNCH_MASS_T = 5;

export function enqueueDyson(
  state: EvolutionState,
  order: z.infer<typeof dysonOrderSchema>,
  now: number,
  stars: number,
) {
  if (state.n_worlds < 2) throw new SimError('DYSON_REQUIRES_ORBITAL_INDUSTRY', 409);
  if (order.plan.mass_t < DYSON_MIN_LAUNCH_MASS_T) throw new SimError('DYSON_BATCH_TOO_SMALL', 422);
  const thermal = orbitalThermalBounds(order.plan.radius_au, order.spectral_type);
  if (order.plan.radius_au < thermal.min_orbit_au) throw new SimError('DYSON_ORBIT_TOO_HOT', 422);
  if (order.plan.temperature_k < thermal.min_radiator_k) throw new SimError('DYSON_RADIATOR_TOO_COLD', 422);
  if (state.build_queue.length >= 5) throw new SimError('BUILD_QUEUE_FULL', 409);
  if (order.replace_index !== undefined) {
    const old = state.swarm.batches[order.replace_index];
    const scheduled =
      state.active_construction?.dyson?.replace_index === order.replace_index ||
      state.build_queue.some(i => i.dyson?.replace_index === order.replace_index);
    if (!old || old.host !== order.host || old.end_year !== undefined || scheduled) {
      throw new SimError('INVALID_DYSON_BATCH', 409);
    }
  }
  if (!Number.isSafeInteger(now + facilityNominalMs(order.plan.mass_t, state.inputs.p_pop))) {
    throw new SimError('TIME_OUT_OF_RANGE', 422);
  }
  state.build_queue.push({
    dimension: 'dyson_array',
    unit_mass_t: order.plan.mass_t,
    dyson: order,
    queued_at_sim_s: now / 1000,
    status: 'queued',
  });
  settleEvolution(state, now, stars);
}

export function decommissionDyson(
  state: EvolutionState,
  host: string,
  batchIndex: number,
  now: number,
  stars: number,
) {
  const batch = state.swarm.batches[batchIndex];
  const pendingReplace =
    state.active_construction?.dyson?.replace_index === batchIndex ||
    state.build_queue.some(i => i.dyson?.replace_index === batchIndex);
  if (!batch || batch.host !== host || batch.end_year !== undefined || pendingReplace) {
    throw new SimError('INVALID_DYSON_BATCH', 409);
  }
  commitGridLoads(state, now);
  commitStorage(state, now);
  batch.end_year = now / YEAR_MS;
  updateSwarmPower(state);
  updateCompletion(state);
  settleEvolution(state, now, stars);
}

export function endSwarmAt(state: EvolutionState, host: string, year: number, reportYear = year) {
  for (const batch of state.swarm.batches) {
    if (batch.host === host && batch.end_year === undefined) {
      batch.end_year = year;
      if (reportYear > year) batch.loss_report_year = reportYear;
    }
  }
}

export function relocateCoreFacilities(
  state: EvolutionState,
  host: string,
  now: number,
  destroyed: boolean,
  habitat?: EvolutionState['habitat'],
  survivingHubStockT?: number,
) {
  commitGridLoads(state, now);
  commitStorage(state, now);
  if (destroyed) {
    endSwarmAt(state, state.swarm.host, now / YEAR_MS);
    // Physical facilities, stored battery energy, magazine warheads, and depot stock on the destroyed
    // core star perish locally — zero faster-than-light matter teleportation to the surviving colony.
    for (const key of Object.keys(state.home_facilities) as Array<keyof EvolutionState['home_facilities']>) {
      state.home_facilities[key] = { count: 0, installed_t: 0 };
    }
    state.power_meter.lost_main_units = 0;
    state.storage = { at_ms: now, stored: 0 };
    delete state.defense_magazine_t;
    delete state.grid_repair;
    state.active_construction = null;
    state.build_queue = [];
    state.home_freight = {
      at_ms: now,
      stock: Math.min(depotCapacity(state), Math.max(0, survivingHubStockT ?? 0)),
    };
  } else {
    state.build_queue = state.build_queue.filter(i => i.dimension !== 'dyson_array');
    if (state.active_construction?.dimension === 'dyson_array') state.active_construction = null;
  }
  state.swarm.host = host;
  updateSwarmPower(state);
  state.habitat = habitat;
  updateCompletion(state);
}

export function projectEvolution(state: EvolutionState, now: number, confirmedStars = 1) {
  const effectiveNow = state.halted_sim_ms ?? now;
  const active = state.active_construction;
  const remMs =
    active === null || active.finishes_sim_ms === null ? null : Math.max(0, active.finishes_sim_ms - effectiveNow);
  const avail = availablePoints(state, now);
  const ratePerYr = evolutionRate(state, now);
  const stability = projectStability(state, confirmedStars);
  const capacity = homeCapacity(state);
  const throughput = constructionThroughput(state);
  const stock = homeFreight(state, now).stock;
  const repair = state.grid_repair;
  const repairEta = gridRestorationTime(state);
  const rating = storageRating(state.home_facilities.energy_storage.installed_t);

  return {
    observatory_tier: currentObservatoryTier(state),
    can_deflect: canDeflectImpacts(state, effectiveNow),
    home_grid: {
      independent_capacity: islandPowerCapacity(
        state.home_facilities.island_power.installed_t,
        state.capability_points.energy,
      ),
      main_grid_online: !repair,
      repair_remaining_sim_s: repair && repairEta < Infinity ? Math.max(0, repairEta - effectiveNow) / 1000 : null,
      ...(state.grid_last_restored_ms !== undefined && {
        last_restored_sim_s: state.grid_last_restored_ms / 1000,
      }),
      storage: {
        stored_power_years: storedEnergy(state, effectiveNow),
        capacity_power_years: rating.capacity,
        net_charge_power: state.halted_sim_ms === null ? storageFlow(state) : 0,
      },
    },
    home_facilities: {
      ...state.home_facilities,
      power_capacity: capacity.power_capacity,
      industry_capacity: capacity.industry_capacity,
      labor: state.inputs.p_pop,
    },
    construction_estimates: constructionEstimates(state, now),
    work_rate: throughput.work_rate,
    capability_points: state.capability_points,
    point_production: {
      reference_per_year: state.growth
        ? humanReferenceRate((effectiveNow - state.growth.origin_sim_ms) / YEAR_MS)
        : 0.0056,
      ...pointFactors(state),
    },
    ...(state.birth_k !== undefined && { birth_k: state.birth_k }),
    birth_traits: {
      p_pop: state.inputs.p_pop,
      i_sci: state.inputs.i_sci,
      s_org: state.stability?.s_org ?? 1,
    },
    ...stability,
    energy_balance: energyBalance(state, effectiveNow),
    k_value: state.halted_sim_ms === null ? powerReading(state).k : null,
    n_eff_stars: confirmedStars,
    stage: confirmedStars > 1 ? ('multi_star' as const) : state.n_worlds > 1 ? ('multi_planet' as const) : ('single_planet' as const),
    n_worlds: state.n_worlds,
    active_construction: active && {
      dimension: active.dimension,
      target_level: active.target_level,
      ...(active.unit_mass_t !== undefined && { unit_mass_t: active.unit_mass_t }),
      ...(active.dyson && { dyson: active.dyson }),
      rem_sim_s: remMs === null ? null : remMs / 1000,
      rem_real_s: remMs === null ? null : remMs / 1000 / KAPPA_T,
      progress: Math.min(
        1,
        completedWork(active, effectiveNow, throughput.work_rate) /
          durationMs(state, active.dimension, active.unit_mass_t),
      ),
    },
    build_queue: state.build_queue.map(item => {
      const needed = projectMaterials(item.dimension, item.unit_mass_t);
      const shortage = Math.max(0, needed - stock);
      return { ...item, ...(shortage > 0 && { material_shortage_t: shortage }) };
    }),
    evo_points_avail: avail,
    evo_points_earned_total: earned(state, now),
    v_e_rate_per_sim_yr: ratePerYr,
    v_e_rate_per_real_h: (ratePerYr * (3600 * KAPPA_T)) / SIM_SECONDS_PER_YEAR,
    pi_productivity: productivity(state),
  };
}

export function validateEvolution(state: EvolutionState, now: number, confirmedStars = 1): void {
  const limit = state.halted_sim_ms ?? now;
  if (state.anchor_sim_ms > limit || (state.halted_sim_ms !== null && state.halted_sim_ms > now)) {
    throw new SimError('INVALID_EVOLUTION_SNAPSHOT', 422);
  }
  if (state.home_freight.at_ms > limit || state.home_freight.stock > depotCapacity(state) + 1e-6) {
    throw new SimError('INVALID_EVOLUTION_SNAPSHOT', 422);
  }
  const rating = storageRating(state.home_facilities.energy_storage.installed_t);
  if (state.storage.at_ms > limit || state.storage.stored > rating.capacity + 1e-6) {
    throw new SimError('INVALID_EVOLUTION_SNAPSHOT', 422);
  }
  if (state.grid_repair && state.grid_repair.at_ms > limit) {
    throw new SimError('INVALID_EVOLUTION_SNAPSHOT', 422);
  }
  if (
    state.growth &&
    (state.growth.points_at_ms > limit ||
      state.growth.next_tick_sim_ms <= limit ||
      state.growth.worlds !== state.n_worlds)
  ) {
    throw new SimError('INVALID_GROWTH_SNAPSHOT', 422);
  }
  if (state.stability) {
    const net = stabilityNetwork(state, confirmedStars);
    const ratio = net.active_sync_span_ly / net.r_sync_ly;
    const expectedLagTarget = confirmedStars <= 1 ? 0 : Math.max(0, ratio - 0.5) ** 2;
    if (
      state.stability.sampled_sim_ms > limit ||
      Math.abs(state.stability.sampled_k - state.inputs.k_value) > 1e-9 ||
      Math.abs(state.stability.lag_target - expectedLagTarget) > 1e-9 ||
      state.stability.source_signature !== stabilitySignature(state, confirmedStars)
    ) {
      throw new SimError('INVALID_STABILITY_SNAPSHOT', 422);
    }
  }
  if (availablePoints(state, now) < -1e-9) {
    throw new SimError('INVALID_EVOLUTION_SNAPSHOT', 422);
  }
  const active = state.active_construction;
  if (active && (active.started_sim_ms > limit || active.work.at_ms > limit || (active.finishes_sim_ms !== null && active.finishes_sim_ms <= limit))) {
    throw new SimError('INVALID_EVOLUTION_SNAPSHOT', 422);
  }
  updateSwarmPower(state);
}

export function shockEvolution(
  state: EvolutionState,
  now: number,
  kLoss = 0,
  adjustment: { sdiTarget?: number; pulse?: number } = {},
): number {
  const stars = state.growth?.confirmed_stars ?? 1;
  commitLocalProduction(state, now);
  commitHomeFreight(state, now);
  commitWork(state, now);
  commitStorage(state, now);

  const before = state.inputs.k_value;
  if (kLoss > 0) {
    const installed = state.home_facilities;
    const mainRaw =
      installedCapacity(installed.power_plant.installed_t, state.capability_points.energy) + swarmPower(state);
    const available = generatingCapacity(state, true).power_capacity;
    const targetK = Math.max(MIN_START_K, before - kLoss);
    const targetUnits = 10 ** (10 * (targetK - state.power_meter.reference_k));
    if (available > targetUnits) {
      const dropUnits = available - targetUnits;
      const beforeLost = state.power_meter.lost_main_units;
      state.power_meter.lost_main_units = Math.min(mainRaw, beforeLost + dropUnits);
      const absorbedByMain = state.power_meter.lost_main_units - beforeLost;
      const leftoverDrop = dropUnits - absorbedByMain;
      if (leftoverDrop > 1e-9 && installed.island_power.installed_t > 0) {
        const indCap = islandPowerCapacity(installed.island_power.installed_t, state.capability_points.energy);
        if (indCap > 0) {
          const keepFrac = Math.max(0, (indCap - leftoverDrop) / indCap);
          installed.island_power.installed_t = Number((installed.island_power.installed_t * keepFrac).toFixed(4));
          if (installed.island_power.installed_t <= 0) installed.island_power.count = 0;
        }
      }
    }
    state.inputs.k_value = powerReading(state).k ?? targetK;
  }

  if (state.stability) {
    sampleStability(state, now, stars, adjustment.pulse ?? 0);
    if (adjustment.sdiTarget !== undefined) {
      const current = projectStability(state, stars).sdi_raw / 100;
      if (current > adjustment.sdiTarget) {
        state.stability.pulse = Math.max(0, state.stability.pulse - (current - adjustment.sdiTarget));
        state.inputs.sdi_fraction = projectStability(state, stars).sdi_total / 100;
      }
    }
  }
  updateCompletion(state);
  return Math.max(0, before - state.inputs.k_value);
}

export function consumeBeaconPulseEnergy(
  state: EvolutionState,
  now: number,
  pulseCostPy = 0.05,
): void {
  const sparePower = observationPowerFraction(state);
  const storedPy = storedEnergy(state, now);
  if (sparePower < 0.15 && storedPy < pulseCostPy) {
    throw new SimError('HOME_POWER_UNAVAILABLE', 409);
  }
  if (storedPy > 0 && pulseCostPy > 0) {
    commitGridLoads(state, now);
    commitStorage(state, now);
    state.storage.stored = Math.max(0, state.storage.stored - Math.min(state.storage.stored, pulseCostPy));
    updateCompletion(state);
  }
}

export function haltEvolution(state: EvolutionState, now: number): void {
  if (state.halted_sim_ms !== null) return;
  commitGridLoads(state, now);
  commitStorage(state, now);
  if (state.stability && state.growth) sampleStability(state, now, state.growth.confirmed_stars);
  state.active_construction = null;
  state.build_queue = [];
  state.halted_sim_ms = now;
}

export function setHabitatLoadMultiplier(
  state: EvolutionState,
  now: number,
  mult: number,
  stars: number,
): boolean {
  if (!state.habitat) return false;
  const clamped = Math.max(0.5, Math.min(10, mult));
  const current = state.habitat.env_load_mult ?? 1;
  if (Math.abs(clamped - current) < 1e-6) return false;
  commitGridLoads(state, now);
  commitStorage(state, now);
  if (Math.abs(clamped - 1) < 1e-6) delete state.habitat.env_load_mult;
  else state.habitat.env_load_mult = clamped;
  updateCompletion(state);
  settleEvolution(state, now, stars);
  return true;
}

export function setCradleWorlds(
  state: EvolutionState,
  nextWorlds: number,
  now: number,
  confirmedStars: number,
  remoteSpan?: number,
): void {
  const clamped = Math.max(1, Math.min(4, Math.round(nextWorlds)));
  if (clamped === state.n_worlds) return;
  commitLocalProduction(state, now);
  state.n_worlds = clamped;
  settleEvolution(state, now, confirmedStars, remoteSpan);
}
