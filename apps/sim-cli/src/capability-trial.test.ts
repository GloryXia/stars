import { describe, expect, it } from 'vitest';
import { expeditionRisk, SIM_SECONDS_PER_YEAR, type SeatCommandEnvelope } from '@stars/contracts';
import {
  acceptCommand,
  advanceToRealSeconds,
  createCivilization,
  fixtureCommand,
  restoreSimulation,
  serializeSimulation,
} from '@stars/sim-core';
import { expeditionTrial, localDefense } from './capability-trial.js';

const baseline = { information: 0, industry: 0, space: 0 };
const local = { information: 5, industry: 5, space: 0 };
const ship = { information: 0, industry: 0, space: 10 };

describe('母系单库存备货与自动供电施工', () => {
  it('分批建设能源站与工坊按实际吨数增产，中途读档与整段离线一致，已赚点数在投产时连续', () => {
    const state = createCivilization({
      humanReference: true,
      instability: false,
      evolution: { inputs: { sdi_fraction: 0 }, growth: { seed: 'facility-replay', stochastic: false } },
    });
    const base = fixtureCommand(state.context);
    const control = restoreSimulation(serializeSimulation(state));
    let seq = 0;
    const enqueue = (dimension: 'power_plant' | 'workshop', unit_mass_t: number) =>
      acceptCommand(state, {
        ...base,
        command_id: `019a8700-0000-7000-8000-${String(++seq).padStart(12, '0')}`,
        base_view_version: state.view_version,
        action: { type: 'enqueue_construction', dimension, unit_mass_t },
      });

    for (let i = 0; i < 4; i++) enqueue('power_plant', 2.5);
    enqueue('workshop', 10);

    const continuous = restoreSimulation(serializeSimulation(state));
    for (const year of [2.5, 5, 7.5, 10, 15]) advanceToRealSeconds(continuous, year * 60);
    const checkpoint = restoreSimulation(serializeSimulation(continuous));
    const completed = advanceToRealSeconds(checkpoint, 20 * 60)['self.telemetry'];
    expect(completed.home_facilities).toMatchObject({
      power_plant: { count: 4, installed_t: 10 },
      workshop: { count: 1, installed_t: 10 },
    });

    const earnedAtSwitch = advanceToRealSeconds(control, 20 * 60)['self.telemetry'].evo_points_earned_total;
    expect(completed.evo_points_earned_total).toBeCloseTo(earnedAtSwitch, 12);
    const actual = advanceToRealSeconds(checkpoint, 25 * 60);
    expect(advanceToRealSeconds(state, 25 * 60)).toEqual(actual);
    const baseEarned = advanceToRealSeconds(control, 25 * 60)['self.telemetry'].evo_points_earned_total;
    expect(actual['self.telemetry'].evo_points_earned_total - earnedAtSwitch).toBeCloseTo(
      1.5 * (baseEarned - earnedAtSwitch),
      12,
    );
  });

  it('开工与重试只领料一次，移除待工项目不占单库存', () => {
    const state = createCivilization({ instability: false, evolution: { initial_points: 2 } });
    const base = fixtureCommand(state.context);
    const build = { ...base, action: { type: 'enqueue_construction' as const, dimension: 'observatory' as const } };
    const receipt = acceptCommand(state, build);
    const saved = restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(saved, build)).toEqual(receipt);
    expect(saved.evolution.home_freight.stock).toBe(45);
    expect(saved.evolution.spent_points).toBe(0);

    acceptCommand(saved, {
      ...base,
      command_id: '019a8700-0000-7000-8000-000000000002',
      base_view_version: saved.view_version,
      action: { type: 'enqueue_construction', dimension: 'world_up' },
    });
    acceptCommand(saved, {
      ...base,
      command_id: '019a8700-0000-7000-8000-000000000003',
      base_view_version: saved.view_version,
      action: { type: 'remove_construction', queue_index: 0 },
    });
    expect(saved.evolution.home_freight.stock).toBe(45);
  });

  it('母系施工连续占用备货产能，离线、读档及派舰共享同一构件单库存', () => {
    const state = createCivilization({ instability: false, evolution: { n_worlds: 2 } });
    const toD = { ...fixtureCommand(state.context), action: { type: 'dispatch_expedition' as const, target_node_id: 'D' } };
    acceptCommand(state, toD); // Consumes all 60t stock (50t consumables + 10t payload)
    const idle = restoreSimulation(serializeSimulation(state));

    acceptCommand(state, {
      ...toD,
      command_id: '019a8700-0000-7000-8000-000000000002',
      base_view_version: state.view_version,
      action: { type: 'enqueue_construction', dimension: 'world_up' },
    });
    const offline = restoreSimulation(serializeSimulation(state));
    const at = (s: typeof state, year: number) => advanceToRealSeconds(s, year * 60)['self.network'].home_freight;

    expect(at(state, 0)).toMatchObject({ stock: 0, construction_rate: 0, packing_rate: 2 });
    expect(advanceToRealSeconds(state, 10 * 60 - 0.001)['self.telemetry'].build_queue[0]).toMatchObject({
      status: 'waiting_materials',
    });
    expect(at(state, 10)).toMatchObject({ stock: 0, construction_rate: 1.5, packing_rate: 0.5 });
    expect(at(state, 25)).toMatchObject({ stock: 11.25, construction_rate: 1, packing_rate: 1 });
    expect(at(idle, 15).stock).toBe(30);

    const restarted = restoreSimulation(serializeSimulation(state));
    expect(at(restarted, 40)).toMatchObject({ stock: 30, construction_rate: 0, packing_rate: 2 });
    expect(at(offline, 40)).toEqual(at(restarted, 40));

    const toC = () =>
      acceptCommand(restarted, {
        ...toD,
        command_id: '019a8700-0000-7000-8000-000000000003',
        base_view_version: restarted.view_version,
        action: { type: 'dispatch_expedition', target_node_id: 'C' },
      });
    expect(at(restarted, 47.5).stock).toBe(45);
    expect(toC).toThrow('INSUFFICIENT_FREIGHT');
    expect(at(restarted, 48).stock).toBe(46);
    expect(toC().accepted).toBe(true);
    expect(at(restarted, 48).stock).toBe(0);
  });
});

describe('按实际航段结算远征风险', () => {
  it('组织投入连续扩展同步半径 r_sync，离线与恢复一致', () => {
    const state = createCivilization({ instability: false, evolution: { initial_points: 10 } });
    const command = {
      ...fixtureCommand(state.context),
      action: { type: 'invest_capability' as const, capability: 'organization' as const, points: 2.5 },
    };
    const initial = advanceToRealSeconds(state, 0)['self.telemetry'].r_sync_ly!;
    acceptCommand(state, command);
    const online = restoreSimulation(serializeSimulation(state));
    expect(advanceToRealSeconds(online, 60)['self.telemetry'].r_sync_ly).toBeCloseTo(initial * 1.5, 10);
    const offline = advanceToRealSeconds(state, 20 * 60);
    expect(advanceToRealSeconds(online, 20 * 60)).toEqual(offline);
    expect(offline['self.telemetry'].capability_points.organization).toBe(2.5);
  });

  it('指定小数吨建站物资时实验与在线派舰按同一载荷交付，重试只扣一次', () => {
    const seed = 'cargo-155';
    const payload = 2.5;
    const trial = expeditionTrial(baseline, 'A', seed);
    trial.dispatch('B', payload);
    const state = createCivilization({ seed, humanReference: true, instability: false, evolution: { n_worlds: 2 } });
    const initialProductivity = advanceToRealSeconds(state, 0)['self.telemetry'].pi_productivity.total;
    const command = {
      ...fixtureCommand(state.context),
      action: { type: 'dispatch_expedition' as const, target_node_id: 'B', payload_t: payload },
    };
    const receipt = acceptCommand(state, command);
    const restored = restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(restored, command)).toEqual(receipt);
    expect(restored.evolution.home_freight.stock).toBe(17.5);
    const report = advanceToRealSeconds(restored, 44 * 60)['self.network'].active_expeditions[0]!;
    expect(report.status).toBe('incomplete');
    expect(report.reported_progress).toBeCloseTo(trial.progressAt(44)! * initialProductivity, 10);
  });

  it('已完成的工程量可累积，且相同航程与种子下保障增加能连续提高交付量', () => {
    function partial(industry: number) {
      const trial = expeditionTrial({ ...baseline, industry }, 'A', 'cargo-155');
      trial.dispatch('B');
      expect(trial.progressAt(43)).toBeUndefined();
      expect(() => trial.resupply(44, false)).toThrow('Resupply unavailable');
      expect(trial.reportAt(44)).toBe('incomplete');
      const fraction = trial.progressAt(44)!;
      trial.resupply(44);
      expect(trial.progressAt(88)).toBe(1);
      return fraction;
    }
    const fraction = partial(0);
    expect(fraction).toBeGreaterThan(0);
    expect(partial(0.1)).toBeCloseTo(fraction * 1.01, 10);
  });

  it('三种结局总和为一，较短航段与空间能力投入提高成功率', () => {
    expect(expeditionRisk(4, 0, 0.8).success).toBe(0);
    expect(expeditionRisk(4, 1, 0.6).success).toBeCloseTo(0.953134, 5);
    expect(expeditionRisk(0).success).toBe(1);
    for (const distance of [3, 4, 5, 100]) {
      const risk = expeditionRisk(distance);
      expect(risk.shipLoss + risk.stationFailure + risk.success).toBeCloseTo(1, 12);
      expect(risk.success).toBeLessThan(expeditionRisk(distance - 1).success);
    }
    expect(expeditionRisk(10, 1, 0, 10).shipLoss).toBeLessThan(expeditionRisk(10, 1, 0, 0).shipLoss);
  });

  it.each([
    ['flight-0', 'confirmed'],
    ['flight-10', 'ship_lost'],
    ['flight-81', 'incomplete'],
  ] as const)('在线与能力实验用同一种子 %s，在第 44 年收到 %s', (seed, outcome) => {
    const trial = expeditionTrial(ship, 'A', seed);
    trial.dispatch('B');
    const state = createCivilization({
      seed,
      evolution: { n_worlds: 2, capability_points: { space: 10 } },
      instability: false,
    });
    const command = fixtureCommand(state.context);
    const receipt = acceptCommand(state, command);
    expect(acceptCommand(state, command)).toEqual(receipt);
    const before = advanceToRealSeconds(state, 44 * 60 - 1)['self.network'];
    expect(before.active_expeditions[0]?.status).toBe('awaiting_receipt');
    expect(before.nodes).toHaveLength(1);
    expect(trial.reportAt(43.99)).toBe('pending');
    const restored = restoreSimulation(serializeSimulation(state));
    const after = advanceToRealSeconds(restored, 44 * 60)['self.network'];
    expect(after.active_expeditions[0]?.status).toBe(outcome);
    expect(after.pending_frontier_requests[0]?.status).toBe(outcome);
    expect(trial.reportAt(44)).toBe(outcome === 'confirmed' ? 'reported' : outcome);
    expect(after.nodes).toHaveLength(outcome === 'confirmed' ? 2 : 1);
    if (outcome !== 'confirmed') {
      const retry = {
        ...command,
        base_view_version: restored.view_version,
        command_id: '019a8700-0000-7000-8000-000000000002',
      };
      acceptCommand(restored, retry);
      const network = advanceToRealSeconds(restoreSimulation(serializeSimulation(restored)), 88 * 60)['self.network'];
      expect(network.active_expeditions.map(route => route.status)).toEqual([outcome, 'confirmed']);
      expect(network.nodes).toHaveLength(2);
    }
  });

  it('未收到损毁回执时只显示超时，在途任务保留原定结果', () => {
    const state = createCivilization({ seed: 'flight-10', evolution: { n_worlds: 2 }, instability: false, branch: 'no-ack' });
    acceptCommand(state, fixtureCommand(state.context));
    const network = advanceToRealSeconds(state, 46 * 60)['self.network'];
    expect(network.active_expeditions[0]?.status).toBe('timeout');
    expect(network.nodes).toHaveLength(1);
  });
});

describe('单星防灾与首次自由远征 · 同一份 10 点预算', () => {
  it('同一场真实内核撞击下，信息与工业各投 5 点可在断网前投产 25 吨独立电站', () => {
    expect(localDefense(baseline)).toMatchObject({
      warningYear: 70,
      backupReadyYear: 115.25,
      interruptedYears: 14,
      independentAtImpact: 0,
    });
    expect(localDefense(local)).toMatchObject({
      warningYear: 62.5,
      backupReadyYear: 87.5,
      interruptedYears: 0,
      independentAtImpact: 0.625,
    });
    expect(localDefense(ship).interruptedYears).toBe(14);
    expect(() => localDefense({ ...local, space: 1 })).toThrow(RangeError);
  });

  it('相同载荷，从 A 首次直飞 C／D 分别在第 49.5／55 年收到回报', () => {
    for (const [id, arrivalYear, receiptYear, report] of [
      ['C', 45, 49.5, 'reported'],
      ['D', 50, 55, 'reported'],
    ] as const) {
      const trial = expeditionTrial(ship, 'A', 'flight-0');
      expect(trial.dispatch(id)).toEqual({ accepted: true, arrivalYear, receiptYear });
      expect(() => trial.dispatch('B')).toThrow('Ship already dispatched');
      expect(trial.reportAt(arrivalYear)).toBe('pending');
      expect(trial.reportAt(receiptYear - 1 / 60)).toBe('pending');
      expect(trial.reportAt(receiptYear, false)).toBe('pending');
      expect(trial.reportAt(receiptYear)).toBe(report);
      expect(trial.reportAt(receiptYear + 2, false)).toBe('unconfirmed');
    }
  });

  it('失败不占船：首次去 D 差 5 吨，同一艘船随即能去 C；增加载荷也会缩短续航', () => {
    const trial = expeditionTrial({ ...baseline, space: 2.5 }); // 60 + 2.5 * 2 = 65 t
    expect(trial.dispatch('D')).toEqual({ accepted: false, shortageTonnes: 5 });
    expect(trial.dispatch('C', 21)).toEqual({ accepted: false, shortageTonnes: 1 });
    expect(trial.dispatch('C').accepted).toBe(true);
    expect(expeditionTrial(local).dispatch('C')).toEqual({ accepted: false, shortageTonnes: 5 });
  });

  it('已协同 B 枢纽：指令飞行 4 年，B→D 航行 30 年，回报再用 5 年', () => {
    expect(expeditionTrial(baseline, 'B').dispatch('D')).toEqual({ accepted: true, arrivalYear: 34, receiptYear: 39 });
  });

  it('首航可直达 D；离线补算与读档恢复同一枢纽的剩余运力', () => {
    const state = createCivilization({ instability: false, evolution: { n_worlds: 2 } });
    const command = { ...fixtureCommand(state.context), action: { type: 'dispatch_expedition' as const, target_node_id: 'D' } };
    const receipt = acceptCommand(state, command);
    const restored = restoreSimulation(serializeSimulation(state));
    expect(acceptCommand(restored, command)).toEqual(receipt);
    const toC = () =>
      acceptCommand(restored, {
        ...command,
        command_id: '019a8700-0000-7000-8000-000000000002',
        base_view_version: restored.view_version,
        action: { type: 'dispatch_expedition', target_node_id: 'C' },
      });
    advanceToRealSeconds(restored, 22.5 * 60);
    const before = serializeSimulation(restored);
    expect(toC).toThrow('INSUFFICIENT_FREIGHT');
    expect(serializeSimulation(restored)).toBe(before);
    advanceToRealSeconds(restored, 23 * 60);
    expect(toC().accepted).toBe(true);
  });

  it('对照防灾路线：建成深空观测台与行星防卫阵列后，自动或手动偏转撞击，全程零远征', () => {
    const state = createCivilization({ seed: 'local-defense-comparison', evolution: { initial_points: 10 } });
    state.hazards!.impact_sim_ms = 100 * SIM_SECONDS_PER_YEAR * 1000;
    state.hazards!.next_storm_sim_ms = null;
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    function submit(sequence: number, action: SeatCommandEnvelope['action']) {
      return acceptCommand(state, {
        ...fixtureCommand(state.context),
        command_id: `019a8700-0000-7000-8000-${String(sequence).padStart(12, '0')}`,
        base_view_version: state.view_version,
        action,
      });
    }
    submit(1, { type: 'set_defense_policy', auto_deflect: false });
    submit(2, { type: 'enqueue_construction', dimension: 'observatory' });
    submit(3, { type: 'enqueue_construction', dimension: 'planetary_defense' });
    const warning = advanceToRealSeconds(state, 70 * 60)['hazards.state'].warning;
    expect(warning?.t_arrive_sim_s).toBe(70 * SIM_SECONDS_PER_YEAR);
    submit(4, { type: 'deflect_impact', event_id: warning!.event_id });
    const final = advanceToRealSeconds(state, 100 * 60);
    expect(final['hazards.state'].last_outcome?.outcome).toBe('deflected');
    expect(final['self.network'].active_expeditions).toHaveLength(0);
    expect(final['self.telemetry'].controlled_node_count).toBe(1);
  });
});
