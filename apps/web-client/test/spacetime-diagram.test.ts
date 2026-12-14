import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, lorentzGamma, type PublicCatalog, type SeatViewProjection } from '@stars/contracts';
import { buildMinkowskiDiagram } from '../src/spacetime-diagram.js';

const CATALOG: PublicCatalog = [
  { catalog_id: 'A', label: 'Sol-A', spectral_type: 'G', local_pos_vec3: [0, 0, 0] },
  { catalog_id: 'B', label: 'Prox-B', spectral_type: 'M', local_pos_vec3: [4, 0, 0] },
  { catalog_id: 'C', label: 'Tau-C', spectral_type: 'K', local_pos_vec3: [0, 12, 0] },
];

describe('buildMinkowskiDiagram', () => {
  it('computes retarded past-light-cone epochs, relativistic proper ship time, and causal blackout windows', () => {
    const nowYear = 42;
    const nowSimS = nowYear * SIM_SECONDS_PER_YEAR;
    const mockView = {
      'self.telemetry': {
        core_node_id: 'A',
        beacon: {
          outbound_pings: [
            {
              target_id: 'B',
              sent_sim_s: 10 * SIM_SECONDS_PER_YEAR,
              expected_return_sim_s: 18 * SIM_SECONDS_PER_YEAR,
              status: 'civilization_reply',
            },
          ],
        },
      },
      'self.network': {
        nodes: [
          {
            node_id: 'A',
            last_confirmed_status: 'confirmed',
            t_source_sim_s: nowSimS,
            t_arrive_sim_s: nowSimS,
          },
          {
            node_id: 'B',
            last_confirmed_status: 'pending',
            t_source_sim_s: 2 * SIM_SECONDS_PER_YEAR,
            t_arrive_sim_s: 6 * SIM_SECONDS_PER_YEAR,
          },
        ],
        active_expeditions: [
          {
            exp_id: 'exp-1',
            origin_node_id: 'A',
            target_node_id: 'B',
            origin_local_pos_vec3: [0, 0, 0],
            target_local_pos_vec3: [4, 0, 0],
            t_launch_sim_s: 0,
            eta_sim_s: 40 * SIM_SECONDS_PER_YEAR,
            speed_c: 0.1,
            status: 'awaiting_receipt',
            blackout_wager: {
              choice: 'blind_resupply',
              decided_sim_s: 35 * SIM_SECONDS_PER_YEAR,
              cost_t: 12,
              resolved_outcome: 'pending',
            },
          },
        ],
      },
    } as unknown as SeatViewProjection;

    const model = buildMinkowskiDiagram(mockView, CATALOG, {
      nowSimS,
      rangeMode: 'near',
    });

    expect(model.now_year).toBeCloseTo(42, 6);
    const starA = model.stars.find((s) => s.catalog_id === 'A')!;
    const starB = model.stars.find((s) => s.catalog_id === 'B')!;
    const starC = model.stars.find((s) => s.catalog_id === 'C')!;
    expect(starA.retarded_year).toBeCloseTo(42, 6);
    // Past light cone (-45 deg): observer at t=42 sees B (4 ly) at t=38 and C (12 ly) at t=30
    expect(starB.retarded_year).toBeCloseTo(38, 6);
    expect(starC.retarded_year).toBeCloseTo(30, 6);

    expect(model.expeditions).toHaveLength(1);
    const exp = model.expeditions[0]!;
    expect(exp.launch_year).toBe(0);
    expect(exp.arrive_year).toBe(40);
    expect(exp.receipt_year).toBe(44);
    // At t=42 yr (between arrival yr 40 and 1.0c receipt yr 44), expedition sits inside causal blackout triangle
    expect(exp.in_blackout_now).toBe(true);
    expect(exp.lorentz_gamma).toBeCloseTo(lorentzGamma(0.1), 8);
    expect(exp.proper_ship_years).toBeCloseTo(40 / lorentzGamma(0.1), 6);
    expect(exp.proper_ship_years).toBeLessThan(exp.coord_flight_years);
    expect(exp.wager?.choice).toBe('blind_resupply');

    expect(model.beacons).toHaveLength(1);
    expect(model.beacons[0]).toMatchObject({
      target_id: 'B',
      sent_year: 10,
      turnaround_year: 14,
      return_year: 18,
      distance_ly: 4,
      status: 'civilization_reply',
    });
  });
});
