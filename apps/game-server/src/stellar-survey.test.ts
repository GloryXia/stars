import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, orbitalThermalBounds, swarmOutput } from '@stars/contracts';
import { createCivilization } from '@stars/sim-core';
import { projectObservedSwarmBatches } from './stellar-survey.js';

describe('projectObservedSwarmBatches (light-cone megastructure archaeology)', () => {
  it('shows active heat-pumped Dyson swarms before extinction light-cone arrival and cold T_bb ruins afterward', () => {
    const neighbor = createCivilization({
      seed: 'extinct-megastructure-neighbor',
      instability: false,
      humanReference: true,
    });
    neighbor.evolution.swarm.batches.push({
      host: 'A',
      spectral_type: 'G',
      online_year: 15,
      plan: {
        mass_t: 30,
        radius_au: 2.5,
        pole_lon: 90,
        pole_lat: 85,
        phase_deg: 20,
        layout: 'clump',
        radiator_share: 0.3,
        temperature_k: 380,
        vent_lon: 15,
        vent_lat: 0,
      },
    });
    // Neighbor went extinct at source year 60
    neighbor.extinction = {
      extinct: true,
      t_extinct_sim_s: 60 * SIM_SECONDS_PER_YEAR,
      cause: 'Supernova_Blast',
    };

    // Retarded light emitted at source year 45 (< 60): observer still sees living 380 K heat-pumped clump!
    const beforeExtinctionCone = projectObservedSwarmBatches(neighbor, 'A', 45);
    expect(beforeExtinctionCone).toHaveLength(1);
    expect(beforeExtinctionCone[0]!.plan.temperature_k).toBe(380);
    expect(beforeExtinctionCone[0]!.plan.layout).toBe('clump');
    const aliveCapture = swarmOutput(beforeExtinctionCone).capture;

    // Retarded light emitted at source year 65 (5 yr after extinction): cooled to local passive blackbody T_bb(2.5 AU) ≈ 176 K
    const soonAfterExtinction = projectObservedSwarmBatches(neighbor, 'A', 65);
    expect(soonAfterExtinction).toHaveLength(1);
    const expectedEqTemp = Math.round(orbitalThermalBounds(2.5, 'G').t_bb_k);
    expect(soonAfterExtinction[0]!.plan.temperature_k).toBe(expectedEqTemp);
    expect(soonAfterExtinction[0]!.plan.temperature_k).toBeLessThan(200);
    expect(soonAfterExtinction[0]!.plan.layout).toBe('clump');
    expect(swarmOutput(soonAfterExtinction).capture).toBeCloseTo(aliveCapture, 2);

    // Retarded light emitted at source year 200 (140 yr = ~35 orbits at 2.5 AU < 150 orbits): still a cold shearing clump
    const centuriesAfterExtinction = projectObservedSwarmBatches(neighbor, 'A', 200);
    expect(centuriesAfterExtinction[0]!.plan.layout).toBe('clump');
    expect(centuriesAfterExtinction[0]!.plan.temperature_k).toBe(expectedEqTemp);

    // Retarded light emitted at source year 700 (640 yr > 150 Keplerian orbits at 2.5 AU): sheared into cold passive ring
    const millenniaAfterExtinction = projectObservedSwarmBatches(neighbor, 'A', 700);
    expect(millenniaAfterExtinction[0]!.plan.layout).toBe('ring');
    expect(millenniaAfterExtinction[0]!.plan.temperature_k).toBe(expectedEqTemp);
  });
});
