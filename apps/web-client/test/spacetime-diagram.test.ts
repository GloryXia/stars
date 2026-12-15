import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, lorentzGamma, type PublicCatalog, type SeatViewProjection } from '@stars/contracts';
import { buildMinkowskiDiagram, isInsidePastLightCone } from '../src/spacetime-diagram.js';

const CATALOG: PublicCatalog = [
  { catalog_id: 'A', label: 'Sol-A', spectral_type: 'G', local_pos_vec3: [0, 0, 0] },
  { catalog_id: 'B', label: 'Prox-B', spectral_type: 'M', local_pos_vec3: [4, 0, 0] },
  { catalog_id: 'C', label: 'Tau-C', spectral_type: 'K', local_pos_vec3: [0, 12, 0] },
  { catalog_id: 'D', label: 'Antipode-D', spectral_type: 'F', local_pos_vec3: [-4, 0, 0] },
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
      'lightcone.wavefronts': [],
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
    expect(exp.receipt_confirmed).toBe(false);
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
      return_confirmed: true,
      status: 'civilization_reply',
      visible_status: 'civilization_reply',
    });
  });

  it('strictly hides unconfirmed outcomes outside the past light cone and computes exact observed ship intersection', () => {
    // Ship flies from r=0 (t=0) to r=4 (t=40) at 0.1c; receipt arrives at t=44.
    const mockView = {
      'self.telemetry': {
        core_node_id: 'A',
        beacon: {
          outbound_pings: [
            {
              target_id: 'B',
              sent_sim_s: 18 * SIM_SECONDS_PER_YEAR,
              expected_return_sim_s: 26 * SIM_SECONDS_PER_YEAR,
              status: 'civilization_reply',
            },
          ],
        },
      },
      'self.network': {
        nodes: [
          {
            node_id: 'B',
            last_confirmed_status: 'confirmed',
            t_source_sim_s: 20 * SIM_SECONDS_PER_YEAR,
            t_arrive_sim_s: 24 * SIM_SECONDS_PER_YEAR,
          },
        ],
        active_expeditions: [
          {
            exp_id: 'exp-secret',
            origin_node_id: 'A',
            target_node_id: 'B',
            origin_local_pos_vec3: [0, 0, 0],
            target_local_pos_vec3: [4, 0, 0],
            t_launch_sim_s: 0,
            eta_sim_s: 40 * SIM_SECONDS_PER_YEAR,
            speed_c: 0.1,
            status: 'timeout',
          },
        ],
      },
      'lightcone.wavefronts': [
        {
          event_id: 'wf-future',
          kind: 'weak',
          messenger_class: 'neutrino',
          band: 'neutrino',
          t_arrive_sim_s: 30 * SIM_SECONDS_PER_YEAR,
          snr_current: 4,
          dissipation_margin_ratio: 2,
          coarse_dir_vec3: [1, 0, 0],
          dir_sigma_rad: 0.4,
        },
      ],
    } as unknown as SeatViewProjection;

    // At t = 22 yr: past light cone intersects ship worldline at u = 22 / (40 + 4) = 0.5 -> (r=2, t=20).
    const m22 = buildMinkowskiDiagram(mockView, CATALOG, {
      nowSimS: 22 * SIM_SECONDS_PER_YEAR,
      rangeMode: 'near',
    });
    const exp22 = m22.expeditions[0]!;
    expect(exp22.observed_fraction).toBeCloseTo(0.5, 6);
    expect(exp22.observed_r_ly).toBeCloseTo(2, 6);
    expect(exp22.observed_year).toBeCloseTo(20, 6);
    expect(exp22.receipt_confirmed).toBe(false);
    expect(exp22.visible_status).toBe('in_flight'); // Never spoils 'timeout' before t=44

    // Beacon sent at t=18, expected return t=26: at t=22 outbound front is at 4 ly, return NOT confirmed
    const ping22 = m22.beacons[0]!;
    expect(ping22.outbound_front_r_ly).toBeCloseTo(4, 6);
    expect(ping22.return_confirmed).toBe(false);
    expect(ping22.visible_status).toBe('in_flight'); // Never spoils 'civilization_reply'

    // Future node report (t_arrive=24) and future wavefront (t_arrive=30) must be invisible at t=22
    expect(m22.stars.find((s) => s.catalog_id === 'B')?.latest_report).toBeUndefined();
    expect(m22.wavefronts).toHaveLength(0);

    // At t = 45 yr: receipt has arrived, so 'timeout' is now causally revealed
    const m45 = buildMinkowskiDiagram(mockView, CATALOG, {
      nowSimS: 45 * SIM_SECONDS_PER_YEAR,
      rangeMode: 'near',
    });
    expect(m45.expeditions[0]!.receipt_confirmed).toBe(true);
    expect(m45.expeditions[0]!.observed_fraction).toBe(1);
    expect(m45.expeditions[0]!.visible_status).toBe('timeout');
    expect(m45.wavefronts).toHaveLength(1);
    expect(isInsidePastLightCone(4, 40, 45)).toBe(true);
    expect(isInsidePastLightCone(4, 42, 45)).toBe(false);
  });

  it('classifies multi-messenger wavefronts and slices events by focused star line-of-sight', () => {
    const nowSimS = 50 * SIM_SECONDS_PER_YEAR;
    const mockView = {
      'self.telemetry': {
        core_node_id: 'A',
        beacon: { outbound_pings: [] },
      },
      'self.network': {
        nodes: [],
        active_expeditions: [],
      },
      'lightcone.wavefronts': [
        {
          event_id: 'wf-gw-ranged',
          kind: 'ranged',
          messenger_class: 'gw',
          band: 'gw',
          t_arrive_sim_s: 48 * SIM_SECONDS_PER_YEAR,
          t_source_sim_s: 44 * SIM_SECONDS_PER_YEAR,
          snr_current: 12,
          dissipation_margin_ratio: 4,
          coarse_dir_vec3: [1, 0, 0],
          local_dir_vec3: [1, 0, 0],
          local_pos_vec3: [4, 0, 0],
          target_node_id: 'B',
          ranging_evidence: 'gw_triangulation',
          pos_sigma_ly: 0.1,
          dir_sigma_rad: 0.05,
        },
        {
          event_id: 'wf-em-bearing-opposite',
          kind: 'bearing',
          messenger_class: 'em',
          band: 'radio',
          t_arrive_sim_s: 47 * SIM_SECONDS_PER_YEAR,
          snr_current: 8,
          dissipation_margin_ratio: 3,
          coarse_dir_vec3: [-1, 0, 0],
          local_dir_vec3: [-1, 0, 0],
          dir_sigma_rad: 0.02,
        },
      ],
    } as unknown as SeatViewProjection;

    const model = buildMinkowskiDiagram(mockView, CATALOG, {
      nowSimS,
      rangeMode: 'near',
      selectedStarId: 'B',
      sliceMode: 'focus',
    });

    expect(model.slice_mode).toBe('focus');
    expect(model.focused_star_id).toBe('B');
    // B (+x, 4 ly) is focused; D (-x, 4 ly) is same distance but opposite direction -> NOT focused!
    expect(model.stars.find((s) => s.catalog_id === 'B')?.is_focused).toBe(true);
    expect(model.stars.find((s) => s.catalog_id === 'D')?.is_focused).toBe(false);

    const gw = model.wavefronts.find((w) => w.event_id === 'wf-gw-ranged')!;
    const emOpposite = model.wavefronts.find((w) => w.event_id === 'wf-em-bearing-opposite')!;
    expect(gw.distance_ly).toBeCloseTo(4, 6);
    expect(gw.source_year).toBeCloseTo(44, 6);
    expect(gw.is_focused).toBe(true);
    expect(emOpposite.distance_ly).toBeUndefined();
    expect(emOpposite.is_focused).toBe(false);
  });
});
