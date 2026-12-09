import { describe, expect, it } from 'vitest';
import { type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand, advanceToRealSeconds, createSimulation, createCivilization, fixtureCommand,
  projectSeat, restoreSimulation, serializeSimulation, type SimulationState,
} from './index.js';

const telemetry = (state: SimulationState) => projectSeat(state)['self.telemetry'];
const stock = (state: SimulationState) => projectSeat(state)['self.network'].home_freight.stock;

function enqueue(
  state: SimulationState,
  dimension: 'power_plant' | 'workshop' | 'island_power' | 'energy_storage' | 'observatory' | 'planetary_defense' | 'world_up',
  id: number,
  unitMassT?: number,
): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${id.toString().padStart(12, '0')}`,
    base_view_version: state.view_version,
    action: {
      type: 'enqueue_construction',
      dimension,
      ...(unitMassT !== undefined && { unit_mass_t: unitMassT }),
    },
  };
}

function removeAt(state: SimulationState, id: number, queueIndex: number): SeatCommandEnvelope {
  return {
    ...fixtureCommand(state.context),
    command_id: `019a8700-0000-7000-8000-${id.toString().padStart(12, '0')}`,
    base_view_version: state.view_version,
    action: { type: 'remove_construction', queue_index: queueIndex },
  };
}

describe('single-stock material ledger, capability investment and FIFO construction', () => {
  it('waits for single-stock material accumulation before starting construction and starts automatically once ready', () => {
    const state = createSimulation({ evolution: { initial_stock_t: 0, inputs: { sdi_fraction: 1 } } });
    // Starting stock is 0t; packing rate at start is 2 t/sim yr. Observatory needs 15t (7.5 sim yr = 450 real s).
    const cmd = enqueue(state, 'observatory', 1);
    const res = acceptCommand(state, cmd);
    expect(telemetry(state).active_construction).toBeNull();
    expect(telemetry(state).build_queue[0]?.status).toBe('waiting_materials');

    advanceToRealSeconds(state, 449);
    expect(telemetry(state).active_construction).toBeNull();

    advanceToRealSeconds(state, 451);
    expect(telemetry(state).active_construction).toMatchObject({ dimension: 'observatory', unit_mass_t: 15 });
    const before = serializeSimulation(state);
    expect(acceptCommand(state, cmd)).toEqual(res);
    expect(serializeSimulation(state)).toBe(before);

    // 15t takes 15 sim yr (900 real s) at standard 1x labor & supply
    advanceToRealSeconds(state, 450 + 900 + 1);
    expect(telemetry(state).observatory_tier).toBe(1);
    expect(telemetry(state).home_facilities.observatory.installed_t).toBe(15);
  });

  it('enforces five waiting slots, preserves FIFO and removes blocked head cleanly', () => {
    const state = createSimulation({ evolution: { initial_stock_t: 0, inputs: { sdi_fraction: 1 } } });
    // Queue a 55t workshop (exceeds initial stock, blocks queue head) followed by 4 smaller items
    acceptCommand(state, enqueue(state, 'workshop', 1, 55));
    acceptCommand(state, enqueue(state, 'observatory', 2, 15));
    acceptCommand(state, enqueue(state, 'planetary_defense', 3, 15));
    acceptCommand(state, enqueue(state, 'island_power', 4, 10));
    acceptCommand(state, enqueue(state, 'world_up', 5));

    expect(state.evolution.build_queue).toHaveLength(5);
    expect(() => acceptCommand(state, enqueue(state, 'energy_storage', 6, 10))).toThrow('BUILD_QUEUE_FULL');

    // Advance 10 yr (20t stock accumulated): head needs 55t so queue stays blocked; removing head immediately starts 15t observatory!
    advanceToRealSeconds(state, 600);
    expect(telemetry(state).active_construction).toBeNull();
    expect(stock(state)).toBeCloseTo(20, 4);

    acceptCommand(state, removeAt(state, 7, 0));
    expect(telemetry(state).active_construction).toMatchObject({ dimension: 'observatory', unit_mass_t: 15 });
    expect(stock(state)).toBeCloseTo(5, 4);
  });

  it('caps cradle world expansion at 4 worlds and invests evolution points into 6 capabilities', () => {
    const state = createCivilization({ seed: 'evo-caps', humanReference: true, instability: false, evolution: { initial_points: 10 } });
    // Give 60t stock by advancing 30 sim yr (1800s)
    advanceToRealSeconds(state, 1800);
    acceptCommand(state, enqueue(state, 'world_up', 1));
    acceptCommand(state, enqueue(state, 'world_up', 2));
    acceptCommand(state, enqueue(state, 'world_up', 3));
    expect(() => acceptCommand(state, enqueue(state, 'world_up', 4))).toThrow('DIMENSION_MAXED');

    // Invest 5 points into space -> depot capacity expands by +10t (from 60t to 70t)
    acceptCommand(state, {
      ...fixtureCommand(state.context),
      command_id: '019a8700-0000-7000-8000-000000000010',
      base_view_version: state.view_version,
      action: { type: 'invest_capability', capability: 'space', points: 5 },
    });
    expect(telemetry(state).capability_points.space).toBe(5);
    expect(projectSeat(state)['self.network'].home_freight.capacity_t).toBe(70);
  });

  it('produces identical ledgers, completion times and versions for polling, offline catchup and restore', () => {
    const initial = createCivilization({ seed: 'evo-offline', humanReference: true, instability: false });
    acceptCommand(initial, enqueue(initial, 'observatory', 1));
    acceptCommand(initial, enqueue(initial, 'planetary_defense', 2));
    acceptCommand(initial, enqueue(initial, 'world_up', 3));

    const offline = restoreSimulation(serializeSimulation(initial));
    let polled = restoreSimulation(serializeSimulation(initial));
    for (let time = 37; time < 12000; time += 37) {
      advanceToRealSeconds(polled, time);
      if (time === 37 * 100 || time === 37 * 200) {
        polled = restoreSimulation(serializeSimulation(polled));
      }
    }
    expect(advanceToRealSeconds(polled, 12000)).toEqual(advanceToRealSeconds(offline, 12000));
    expect(serializeSimulation(polled)).toBe(serializeSimulation(offline));
    expect(telemetry(polled).observatory_tier).toBe(1);
    expect(telemetry(polled).can_deflect).toBe(true);
    expect(telemetry(polled).n_worlds).toBe(2);
  });

  it('rejects corrupt ledgers or pre-v12 snapshots cleanly', () => {
    const state = createSimulation({ evolution: { initial_points: 2 } });
    const saved = JSON.parse(serializeSimulation(state));
    expect(() => restoreSimulation({ ...saved, snapshot_version: 11 })).toThrow();
    expect(() => restoreSimulation({ ...saved, evolution: { ...saved.evolution, spent_points: 10 } })).toThrow('INVALID_EVOLUTION_SNAPSHOT');
    expect(() => restoreSimulation({ ...saved, evolution: { ...saved.evolution, anchor_sim_ms: 5000 } })).toThrow('INVALID_EVOLUTION_SNAPSHOT');
  });
});
