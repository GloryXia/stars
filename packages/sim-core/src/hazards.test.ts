import { describe, expect, it } from 'vitest';
import { SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import {
  PHI_REF_B4_J_M2,
  acceptCommand,
  advanceToRealSeconds,
  b4FluenceAtNode,
  createCivilization,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  serializeSimulation,
  type SimulationState,
} from './index.js';
import { YEAR_MS } from './growth.js';

function send(state: SimulationState, id: number, action: SeatCommandEnvelope['action']) {
  return acceptCommand(state, {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${String(id).padStart(12, '0')}`,
    base_view_version: state.view_version,
    action,
  });
}

describe('unified cosmic hazards, autopilot defense, and resilience', () => {
  it('detects incoming impactors when Observatory >= 15t, scales lead time with Information, and auto-deflects when Planetary Defense >= 15t', () => {
    const blind = createCivilization({ seed: 'haz-blind', humanReference: true, instability: false, hazards: true });
    blind.hazards!.impact_sim_ms = 50 * YEAR_MS;
    blind.hazards!.next_storm_sim_ms = null;
    advanceToRealSeconds(blind, 30 * 60);
    // Without Observatory >= 15t, no warning is surfaced before impact
    expect(projectSeat(blind)['hazards.state'].warning).toBeNull();

    // With Observatory + Planetary Defense + auto_deflect=true (default), incoming asteroid is deflected automatically!
    const autoProtected = createCivilization({
      seed: 'haz-auto',
      humanReference: true,
      instability: false,
      hazards: true,
      evolution: { facilities: { observatory: 15, planetary_defense: 15 } },
    });
    autoProtected.hazards!.impact_sim_ms = 50 * YEAR_MS;
    autoProtected.hazards!.next_storm_sim_ms = null;

    const afterAuto = advanceToRealSeconds(autoProtected, 25 * 60);
    expect(afterAuto['hazards.state'].warning).toBeNull();
    expect(afterAuto['hazards.state'].last_outcome).toMatchObject({ outcome: 'deflected', auto: true });

    // With auto_deflect disabled, player sees active warning and can manually deflect_impact
    const manual = createCivilization({
      seed: 'haz-manual',
      humanReference: true,
      instability: false,
      hazards: true,
      evolution: { initial_points: 20, facilities: { observatory: 15, planetary_defense: 15 } },
    });
    manual.hazards!.impact_sim_ms = 50 * YEAR_MS;
    manual.hazards!.next_storm_sim_ms = null;
    send(manual, 1, { type: 'set_defense_policy', auto_deflect: false });
    send(manual, 2, { type: 'invest_capability', capability: 'information', points: 15 }); // Doubles lead window from 30 yr to 45 yr!

    const atWarning = advanceToRealSeconds(manual, 10 * 60);
    expect(atWarning['hazards.state'].warning?.event_id).toBe('impact:1');
    send(manual, 3, { type: 'deflect_impact', event_id: 'impact:1' });
    expect(projectSeat(manual)['hazards.state'].last_outcome).toMatchObject({ outcome: 'deflected' });
  });

  it('interrupts main power grid on undeflected impact, repairs from single stock, and awards steady_survivor upon restoration', () => {
    const state = createCivilization({ seed: 'haz-hit', humanReference: true, instability: false, hazards: true });
    state.evolution.home_freight.stock = 10;
    state.hazards!.impact_sim_ms = 30 * YEAR_MS;
    state.hazards!.next_storm_sim_ms = null;

    // Advance across impact at year 30: stock has >=7t so repair takes minimal time, or let's set stock=0 right before impact to inspect repair!
    advanceToRealSeconds(state, 29 * 60);
    state.evolution.home_freight.stock = 0;
    const hitView = advanceToRealSeconds(state, 30 * 60);
    expect(hitView['hazards.state'].last_outcome?.outcome).toBe('damaged');
    expect(hitView['self.telemetry'].home_grid.main_grid_online).toBe(false);

    // After repair finishes (7t * 2 yr/t = 14 yr -> year 44), grid is online and steady_survivor is unlocked!
    const restoredView = advanceToRealSeconds(state, 46 * 60);
    expect(restoredView['self.telemetry'].home_grid.main_grid_online).toBe(true);
    expect(restoredView['self.telemetry'].achievements.map(a => a.id)).toContain('steady_survivor');
  });

  it('propagates nearby supernova radiation at 1.00c and hands over command core if an outer settlement survives', () => {
    const nearIso = b4FluenceAtNode({ xyz: [10, 0, 0], d_ref_ly: 20, is_beamed: false, jet_dir: [1, 0, 0] }, [0, 0, 0]);
    expect(nearIso.phi_j_m2).toBeGreaterThan(3.5 * PHI_REF_B4_J_M2);

    const survivor = createCivilization({ seed: 'b4-handover', humanReference: true, instability: true, hazards: true, evolution: { n_worlds: 2 } });
    survivor.instability!.fatal_remaining = 1000;
    survivor.instability!.crisis_remaining = 1000;
    survivor.evolution.home_freight.stock = 60;
    survivor.hazards!.impact_sim_ms = null;
    survivor.hazards!.next_storm_sim_ms = null;
    // Place an distant colony at D (30 ly away along +Y) or B, and a lethal beamed burst aimed only at A!
    survivor.nodes.push({
      node_id: 'D',
      last_confirmed_status: 'confirmed',
      t_source_sim_s: 10 * SIM_SECONDS_PER_YEAR,
      t_arrive_sim_s: 40 * SIM_SECONDS_PER_YEAR,
    });
    survivor.coordination.D = { mode: 'synced', t_decided_sim_s: 40 * SIM_SECONDS_PER_YEAR };
    survivor.hazards!.supernovae = [
      {
        event_id: 'b4:close:1',
        xyz: [-5, 0, 0],
        emit_sim_ms: 45 * YEAR_MS,
        d_ref_ly: 22,
        is_beamed: true,
        jet_dir: [1, 0, 0],
        resolved_nodes: [],
      },
    ];
    // Wavefront travels 5 ly from [-5,0,0] to A [0,0,0], arriving at year 50
    expect(advanceToRealSeconds(survivor, 49.9 * 60)['extinction.report'].extinct).toBe(false);
    const at50 = advanceToRealSeconds(survivor, 50.1 * 60);
    expect(at50['extinction.report'].extinct).toBe(false);
    expect(at50['self.telemetry'].core_node_id).toBe('D');
    expect(at50['self.telemetry'].instability.last_event?.kind).toBe('core_handover');
    expect(() => restoreSimulation(serializeSimulation(survivor))).not.toThrow();
  });

  it('consumes physical interceptor stock (or capacitor boost) on deflection and enforces causal blackout wager trade-offs', () => {
    const scarce = createCivilization({
      seed: 'haz-scarce',
      humanReference: true,
      instability: false,
      hazards: true,
      evolution: { facilities: { observatory: 15, planetary_defense: 15, energy_storage: 20 } },
    });
    scarce.hazards!.impact_sim_ms = 20 * YEAR_MS;
    scarce.hazards!.next_storm_sim_ms = null;
    send(scarce, 1, { type: 'set_defense_policy', auto_deflect: false });

    // Drain freight stock to 2t right when warning is active at T+10 yr (storage has charged >= 0.4 py so cost is 4t instead of 8t)
    advanceToRealSeconds(scarce, 10 * 60);
    scarce.evolution.home_freight.stock = 2;
    scarce.evolution.home_freight.at_ms = scarce.t_sim_ms;
    const lowStockView = projectSeat(scarce);
    expect(lowStockView['hazards.state'].deflection_cost).toMatchObject({
      required_stock_t: 4,
      discharge_py: 0.4,
      shortage_t: 2,
    });
    expect(lowStockView['hazards.state'].can_deflect).toBe(false);
    expect(() => send(scarce, 2, { type: 'deflect_impact', event_id: 'impact:1' })).toThrow(
      'INSUFFICIENT_DEFENSE_STOCK',
    );

    // After 1.5 sim years of packing at 1.8 t/yr (10% power trickle-charging storage -> stock = 4.7t >= 4t), deflection spends 4t + 0.4 py!
    advanceToRealSeconds(scarce, 11.5 * 60);
    send(scarce, 3, { type: 'deflect_impact', event_id: 'impact:1' });
    const afterDeflect = projectSeat(scarce);
    expect(afterDeflect['hazards.state'].last_outcome).toMatchObject({
      outcome: 'deflected',
      freight_spent_t: 4,
      storage_spent_py: 0.4,
    });
    expect(afterDeflect['self.network'].home_freight.stock).toBeCloseTo(0.7, 5);
    expect(() => restoreSimulation(serializeSimulation(scarce))).not.toThrow();

    // Causal Blackout Wager across confirmed ('flight-0') vs. ship_lost ('flight-10') with zero FTL leak before T+44 yr
    const runBlackoutWager = (seed: string) => {
      const s = createCivilization({
        seed,
        humanReference: true,
        instability: false,
        hazards: false,
        evolution: { n_worlds: 2, capability_points: { space: 10 } },
      });
      const res = send(s, 1, { type: 'dispatch_expedition', target_node_id: 'B' });
      // Advance into the 4-year causal blackout window (T+41 yr: ship arrived at T+40, receipt due at T+44)
      const at41 = advanceToRealSeconds(s, 41 * 60);
      expect(at41['self.network'].active_expeditions[0]?.status).toBe('awaiting_receipt');
      // 41 yr * 2 t/yr -> stock capped at 80t? Actually dispatch at T=0 spent 60t, 41 yr * 2 t/yr = 80t (cap 60 + 20 = 80t)
      send(s, 2, {
        type: 'commit_blackout_wager',
        exp_id: at41['self.network'].active_expeditions[0]!.exp_id,
        choice: 'blind_resupply',
      });
      const at439 = advanceToRealSeconds(s, 43.99 * 60);
      expect(at439['self.network'].active_expeditions[0]?.blackout_wager?.resolved_outcome).toBe('pending');
      return { state: s, preReceiptWager: at439['self.network'].active_expeditions[0]?.blackout_wager };
    };

    const win = runBlackoutWager('flight-0');
    const lost = runBlackoutWager('flight-10');
    // Strictly identical projected wager state before the 1.00c receipt arrives at T+44!
    expect(win.preReceiptWager).toEqual(lost.preReceiptWager);

    const winAt44 = advanceToRealSeconds(win.state, 44 * 60);
    const lostAt44 = advanceToRealSeconds(lost.state, 44 * 60);
    expect(winAt44['self.network'].active_expeditions[0]?.blackout_wager?.resolved_outcome).toBe('colony_boosted');
    // Zero conjured evolution points and zero FTL cargo teleportation upon 1.00c receipt arrival at T+44
    expect(winAt44['self.telemetry'].capability_points.organization).toBe(0);
    expect(winAt44['self.network'].freight_remainders?.B).toBeUndefined();
    // Sublight cargo pod launched at T+41 (12t gross = 6t propellant + 6t dry cargo) arrives at B at T+81 and confirms at T+85
    const winAt85 = advanceToRealSeconds(win.state, 85 * 60);
    expect(winAt85['self.network'].freight_remainders?.B).toBe(6);
    expect(lostAt44['self.network'].active_expeditions[0]?.blackout_wager?.resolved_outcome).toBe(
      'wasted_on_lost_ship',
    );
    expect(() => restoreSimulation(serializeSimulation(win.state))).not.toThrow();
    expect(() => restoreSimulation(serializeSimulation(lost.state))).not.toThrow();
  });
});
