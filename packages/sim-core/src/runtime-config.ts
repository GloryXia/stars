import {
  DEFAULT_CRISES_CATALOG,
  DEFAULT_HAZARDS_CATALOG,
  DEFAULT_MECHANICS,
  DEFAULT_PHENOMENA_CATALOG,
  LAUNCH_CRISES,
  LAUNCH_HAZARDS,
  LAUNCH_PHENOMENA,
  type CrisesCatalog,
  type CrisesRelease,
  type HazardsCatalog,
  type HazardsRelease,
  type MechanicsConfig,
  type PhenomenaCatalog,
  type PhenomenaRelease,
} from '@stars/contracts';

let currentMechanics: MechanicsConfig = DEFAULT_MECHANICS;
let currentHazards: HazardsRelease = LAUNCH_HAZARDS;
let hasExplicitHazards = false;
let currentPhenomena: PhenomenaRelease = LAUNCH_PHENOMENA;
let currentCrises: CrisesRelease = LAUNCH_CRISES;

export function activeMechanics(): MechanicsConfig {
  return currentMechanics;
}

export function activeHazardsRelease(): HazardsRelease {
  return currentHazards;
}

export function activePhenomenaRelease(): PhenomenaRelease {
  return currentPhenomena;
}

export function activePhenomenaConfig(): PhenomenaCatalog {
  return currentPhenomena.catalog ?? DEFAULT_PHENOMENA_CATALOG;
}

export function activeCrisesRelease(): CrisesRelease {
  return currentCrises;
}

export function activeCrisesConfig(): CrisesCatalog {
  return currentCrises.catalog ?? DEFAULT_CRISES_CATALOG;
}

/**
 * Returns the active hazards & recovery config.
 * When a published hazards release (or explicit override) is active, it takes full precedence.
 * Otherwise, mirrors the 7 overlapping legacy mechanics fields for backward compatibility.
 */
export function activeHazardsConfig(): HazardsCatalog {
  if (hasExplicitHazards || currentHazards.revision > 0) {
    return currentHazards.catalog;
  }
  if (currentMechanics === DEFAULT_MECHANICS) {
    return DEFAULT_HAZARDS_CATALOG;
  }
  const m = currentMechanics;
  return {
    ...DEFAULT_HAZARDS_CATALOG,
    impact: {
      ...DEFAULT_HAZARDS_CATALOG.impact,
      rate_per_1000yr: m.hazards.impact_rate_per_1000yr,
      base_warning_years: m.hazards.impact_base_warning_years,
      sdi_pulse_base: m.hazards.impact_sdi_pulse_base,
    },
    stellar_storm: {
      ...DEFAULT_HAZARDS_CATALOG.stellar_storm,
      sdi_pulse_base: m.hazards.storm_sdi_pulse_base,
    },
    supernova: {
      ...DEFAULT_HAZARDS_CATALOG.supernova,
      fluence_ref_j_m2: m.hazards.supernova_fluence_ref_j_m2,
    },
    recovery: {
      ...DEFAULT_HAZARDS_CATALOG.recovery,
      grid_parts_per_impact_t: m.construction.grid_parts_per_impact_t,
      rebuild_years_per_t: m.construction.rebuild_years_per_t,
    },
  };
}

/** Run synchronous deterministic simulation logic under a specific mechanics config release. */
export function withMechanicsConfig<T>(config: MechanicsConfig | undefined, fn: () => T): T {
  if (!config || config === currentMechanics) return fn();
  const prev = currentMechanics;
  currentMechanics = config;
  try {
    return fn();
  } finally {
    currentMechanics = prev;
  }
}

/** Run synchronous deterministic simulation logic under a specific hazards & recovery release. */
export function withHazardsConfig<T>(release: HazardsRelease | undefined, fn: () => T): T {
  if (!release) return fn();
  const prevRelease = currentHazards;
  const prevExplicit = hasExplicitHazards;
  currentHazards = release;
  hasExplicitHazards = release !== LAUNCH_HAZARDS || release.revision > 0;
  try {
    return fn();
  } finally {
    currentHazards = prevRelease;
    hasExplicitHazards = prevExplicit;
  }
}

/** Run synchronous deterministic simulation logic under a specific deep-sky phenomena catalog release. */
export function withPhenomenaConfig<T>(release: PhenomenaRelease | undefined, fn: () => T): T {
  if (!release || release === currentPhenomena) return fn();
  const prev = currentPhenomena;
  currentPhenomena = release;
  try {
    return fn();
  } finally {
    currentPhenomena = prev;
  }
}

/** Run synchronous deterministic simulation logic under a specific internal crises & sociology release. */
export function withCrisesConfig<T>(release: CrisesRelease | undefined, fn: () => T): T {
  if (!release || release === currentCrises) return fn();
  const prev = currentCrises;
  currentCrises = release;
  try {
    return fn();
  } finally {
    currentCrises = prev;
  }
}

export function withRuntimeConfig<T>(
  options: {
    mechanics?: MechanicsConfig;
    hazards?: HazardsRelease;
    phenomena?: PhenomenaRelease;
    crises?: CrisesRelease;
  },
  fn: () => T,
): T {
  return withMechanicsConfig(options.mechanics, () =>
    withHazardsConfig(options.hazards, () =>
      withPhenomenaConfig(options.phenomena, () => withCrisesConfig(options.crises, fn)),
    ),
  );
}
