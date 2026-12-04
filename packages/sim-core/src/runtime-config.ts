import { DEFAULT_MECHANICS, type MechanicsConfig } from '@stars/contracts';

let currentMechanics: MechanicsConfig = DEFAULT_MECHANICS;

export function activeMechanics(): MechanicsConfig {
  return currentMechanics;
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
