import { afterEach, describe, expect, it } from 'vitest';
import {
  GameSession,
  RequestError,
  presentationProfile,
  nextQuality,
  QUALITY_TIERS,
  isQualityPreference,
  progression,
  coordinationControls,
  expeditionRoute,
  type ClientTransport,
} from '@stars/client-core';
import { createCivilization, fixtureCommand } from '@stars/sim-core';
import { DEV_CONTEXT, SIM_SECONDS_PER_YEAR, type SeatViewProjection } from '@stars/contracts';
import { createApp } from './app.js';
import type { Receipt, SeatRepository } from './repository.js';

class MemoryRepository implements SeatRepository {
  snapshot: unknown = {
    simulation: createCivilization({ seed: 'cold-start-reference-v1', humanReference: true }),
    anchor_real_ms: 0,
  };
  receipts = new Map<string, Receipt>();
  async ready() {}
  async transaction<T>(_context: unknown, _account: string, fn: Parameters<SeatRepository['transaction']>[2]): Promise<T> {
    return (await fn({
      context: DEV_CONTEXT,
      isCurrent: true,
      snapshot: structuredClone(this.snapshot),
      receipt: async (kind, id) => this.receipts.get(kind + id),
      save: async state => { this.snapshot = structuredClone(state); },
      record: async (kind, id, result) => { this.receipts.set(kind + id, result); },
    })) as T;
  }
}

const apps: ReturnType<typeof createApp>['app'][] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map(app => app.close()));
});

function setup() {
  const repository = new MemoryRepository();
  let time = 0;
  const app = createApp({ repository, devToken: 'test-only', now: () => time }).app;
  apps.push(app);
  let id = 0;
  const sent: string[] = [];
  const transport: ClientTransport = {
    async request(path, request) {
      if (request.body) sent.push(request.body);
      const response = await app.inject({
        url: path,
        method: request.method,
        headers: {
          authorization: `Bearer ${request.token}`,
          ...(request.body ? { 'content-type': 'application/json' } : {}),
        },
        ...(request.body ? { payload: request.body } : {}),
      });
      const body = response.json();
      if (response.statusCode >= 400) throw new RequestError(body.error.code, response.statusCode);
      return body;
    },
  };
  const client = (adapter: ClientTransport = transport) =>
    new GameSession(adapter, () => `019a8700-0000-7000-8000-${(++id).toString().padStart(12, '0')}`);
  return {
    repository,
    transport,
    client,
    sent,
    year: (year: number) => { time = year * 60_000; },
  };
}

describe('renderer-independent playable foundation', () => {
  it('automatically trickle-charges fractional storage installations offline until full', async () => {
    const f = setup();
    const session = f.client();
    f.repository.snapshot = {
      simulation: createCivilization({ humanReference: true, instability: false }),
      anchor_real_ms: 0,
    };
    await session.connect('test-only');
    const read = () => session.state.view!['self.telemetry'];
    expect(await session.send({ type: 'enqueue_construction', dimension: 'energy_storage', unit_mass_t: 2.5 })).toBe(true);
    f.year(2.5);
    await session.refresh();
    expect(read().home_grid.storage.capacity_power_years).toBeCloseTo(0.25, 6);
    expect(read().home_grid.storage.net_charge_power).toBeGreaterThan(0);

    session.disconnect();
    f.year(12);
    await session.connect('test-only');
    expect(read().home_grid.storage).toMatchObject({ stored_power_years: 0.25, net_charge_power: 0 });
  });

  it('discloses emergency power and restoration time through the seat gateway after an offline impact', async () => {
    const f = setup();
    const session = f.client();
    const state = createCivilization({ seed: 'grid-client', humanReference: true });
    state.hazards!.impact_sim_ms = 100 * SIM_SECONDS_PER_YEAR * 1000;
    state.hazards!.next_storm_sim_ms = null;
    state.instability!.fatal_remaining = 1000;
    state.instability!.crisis_remaining = 1000;
    f.repository.snapshot = { simulation: state, anchor_real_ms: 0 };
    await session.connect('test-only');
    expect(await session.send({ type: 'enqueue_construction', dimension: 'island_power', unit_mass_t: 10 })).toBe(true);
    session.disconnect();
    f.year(103);
    await session.connect('test-only');
    const read = () => session.state.view!['self.telemetry'];
    expect(read().home_grid.main_grid_online).toBe(false);
    expect(read().home_grid.independent_capacity).toBe(0.25);
    expect(read().home_grid.repair_remaining_sim_s).toBeGreaterThan(0);

    f.year(120);
    await session.refresh();
    expect(read().home_grid.main_grid_online).toBe(true);
    expect(read().home_facilities.power_capacity).toBe(1.25);
  });

  it('commissions sized power and workshop installations offline, with output limited by the smaller capacity', async () => {
    const f = setup();
    const session = f.client();
    f.repository.snapshot = {
      simulation: createCivilization({
        humanReference: true,
        instability: false,
        evolution: { inputs: { sdi_fraction: 0 }, growth: { seed: 'facilities', stochastic: false } },
      }),
      anchor_real_ms: 0,
    };
    await session.connect('test-only');
    const read = () => session.state.view!['self.telemetry'];
    const packing = () => session.state.view!['self.network'].home_freight.packing_rate;

    expect(await session.send({ type: 'enqueue_construction', dimension: 'power_plant', unit_mass_t: 12.5 })).toBe(true);
    expect(session.state.view!['self.network'].home_freight.stock).toBe(47.5);
    f.year(12.5);
    await session.refresh();
    expect(read().home_facilities).toMatchObject({
      power_capacity: 1.625,
      industry_capacity: 1,
      power_plant: { count: 1, installed_t: 12.5 },
    });
    expect(packing()).toBe(2);

    expect(await session.send({ type: 'enqueue_construction', dimension: 'workshop', unit_mass_t: 10 })).toBe(true);
    session.disconnect();
    f.year(22.5);
    await session.connect('test-only');
    expect(read().home_facilities).toMatchObject({
      power_capacity: 1.625,
      industry_capacity: 1.5,
      workshop: { count: 1, installed_t: 10 },
    });
    expect(read().point_production.local).toBe(1.5);
    expect(packing()).toBe(3);
  });

  it('uses the same single stock for dispatch and construction, then starts the FIFO head between simulation ticks', async () => {
    const f = setup();
    const session = f.client();
    f.repository.snapshot = {
      simulation: createCivilization({ instability: false, evolution: { initial_points: 0, n_worlds: 2 } }),
      anchor_real_ms: 0,
    };
    await session.connect('test-only');
    const telemetry = () => session.state.view!['self.telemetry'];
    const stock = () => session.state.view!['self.network'].home_freight.stock;
    const project = () => telemetry().construction_estimates.find(item => item.dimension === 'observatory')!;

    expect(project()).toMatchObject({ material_cost_t: 15, material_shortage_t: 0 });
    expect(await session.send({ type: 'dispatch_expedition', target_node_id: 'D' })).toBe(true);
    expect(stock()).toBe(0);
    expect(project().material_shortage_t).toBe(15);

    expect(await session.send({ type: 'enqueue_construction', dimension: 'observatory' })).toBe(true);
    expect(await session.send({ type: 'enqueue_construction', dimension: 'world_up' })).toBe(true);
    f.year(5);
    await session.refresh();
    expect(telemetry().build_queue[0]).toMatchObject({ status: 'waiting_materials', material_shortage_t: 5 });
    expect(stock()).toBe(10);

    session.disconnect();
    f.year(7.5);
    await session.connect('test-only');
    expect(telemetry().active_construction).toMatchObject({ dimension: 'observatory', progress: 0 });
    expect(stock()).toBe(0);
    expect(telemetry().build_queue[0]?.dimension).toBe('world_up');
  });

  it('spends one point balance on industry, energy and space and dispatches the resulting freight through HTTP', async () => {
    const f = setup();
    const session = f.client();
    f.repository.snapshot = {
      simulation: createCivilization({ instability: false, evolution: { initial_points: 20, n_worlds: 2 } }),
      anchor_real_ms: 0,
    };
    await session.connect('test-only');
    const telemetry = () => session.state.view!['self.telemetry'];
    const depot = () => session.state.view!['self.network'].home_freight;
    const invest = (capability: 'industry' | 'energy' | 'space', points: number) =>
      session.send({ type: 'invest_capability', capability, points });
    const route = () => expeditionRoute(session.state.view, session.state.catalog, 'C', 20)!;

    expect(route().load?.shortage).toBe(5);
    expect(await invest('space', 5)).toBe(true); // Expands depot capacity to 70 t
    expect(depot().capacity_t).toBe(70);
    expect(route().load?.shortage).toBe(5); // Still 60 t in stock until packed

    const originalOdds = expeditionRoute(session.state.view, session.state.catalog, 'C', 1)!.risk.success;
    expect(await invest('industry', 5)).toBe(true);
    expect(expeditionRoute(session.state.view, session.state.catalog, 'C', 1)!.risk.success).toBeGreaterThan(originalOdds);

    f.year(1);
    await session.refresh();
    expect(depot().stock).toBe(62);
    expect(await invest('energy', 2.5)).toBe(true);
    expect(depot().packing_rate).toBe(2.5);
    expect(await invest('space', 8)).toBe(false);
    expect(telemetry().capability_points).toMatchObject({ space: 5, industry: 5, energy: 2.5 });

    session.disconnect();
    f.year(3);
    await session.connect('test-only');
    expect(route().load).toMatchObject({ stock: 67, payload: 20, shortage: 0 });
    expect(await session.send({ type: 'dispatch_expedition', target_node_id: 'C', payload_t: 20 })).toBe(true);
    expect(depot().stock).toBe(2);
  });

  it('previews fractional cargo, joins synchronized hubs automatically on receipt, and relays dispatches from outer hubs', async () => {
    const f = setup();
    const session = f.client();
    f.repository.snapshot = {
      simulation: createCivilization({ seed: 'flight-0', instability: false, evolution: { n_worlds: 2 } }),
      anchor_real_ms: 0,
    };
    await session.connect('test-only');
    const preview = (id: string, payload?: number) => expeditionRoute(session.state.view, session.state.catalog, id, payload)!;
    const launch = (id: string, payload?: number) =>
      session.send({ type: 'dispatch_expedition', target_node_id: id, payload_t: payload });

    expect(preview('C', 20).load?.shortage).toBe(5);
    expect(await launch('C', 20)).toBe(false);
    expect(preview('B', 12.5).risk.success).toBeLessThan(preview('B').risk.success);
    expect(await launch('B', 12.5)).toBe(true);

    const network = () => session.state.view!['self.network'];
    expect(network().home_freight.stock).toBe(7.5);
    expect(network().active_expeditions[0]?.payload_t).toBe(12.5);

    // At year 78, B has been confirmed since year 44 (arrived year 40 -> 38 yr * 2 t/yr = 60t capped stock at B!)
    f.year(78);
    await session.refresh();
    expect(session.state.view!['self.telemetry'].controlled_node_count).toBe(2);
    expect(preview('D', 4.5)).toMatchObject({ origin: { catalog_id: 'B' }, load: { consumables: 30, payload: 4.5 } });
    expect(await launch('D', 4.5)).toBe(true);
    expect(network().freight_remainders?.B).toBe(25.5);
  });

  it('carries reported work into the next follow-up shipment and unlocks survey automatically on colony confirmation', async () => {
    const f = setup();
    const session = f.client();
    f.repository.snapshot = {
      simulation: createCivilization({ seed: 'cargo-155', instability: false, evolution: { n_worlds: 2 } }),
      anchor_real_ms: 0,
    };
    await session.connect('test-only');
    const ocean = (node_id: string) => session.send({ type: 'analyze_survey', node_id, site: 'ice_ocean' });
    const log = () => session.state.view?.['self.exploration'];
    const dispatch = () => session.send({ type: 'dispatch_expedition', target_node_id: 'B' });

    expect(await ocean('A')).toBe(true);
    expect(await dispatch()).toBe(true);
    f.year(43.99);
    await session.refresh();
    expect(session.state.view?.['self.network'].active_expeditions[0]?.reported_progress).toBeUndefined();

    f.year(44);
    await session.refresh();
    const route = expeditionRoute(session.state.view, session.state.catalog, 'B');
    expect(route?.progress).toBeGreaterThan(0);
    expect(route?.progress).toBeLessThan(1);
    expect(await ocean('B')).toBe(false);

    expect(await dispatch()).toBe(true);
    session.disconnect();
    f.year(88);
    await session.connect('test-only');
    expect(session.state.view?.['self.network'].active_expeditions.map(e => e.status)).toEqual(['incomplete', 'confirmed']);
    expect(log()?.systems).toEqual(['A', 'B']);
    expect(await ocean('B')).toBe(true);
    expect(log()?.journal.map(row => row.node_id)).toEqual(['A', 'B']);
  });

  it('previews route odds and offers a fresh expedition only after the failure receipt', async () => {
    const f = setup();
    const session = f.client();
    const simulation = createCivilization({ seed: 'flight-81', instability: false, evolution: { n_worlds: 2 } });
    f.repository.snapshot = { simulation, anchor_real_ms: 0 };
    await session.connect('test-only');
    const route = () => expeditionRoute(session.state.view, session.state.catalog, 'B');
    const dispatch = () => session.send({ type: 'dispatch_expedition', target_node_id: 'B' });
    expect(route()?.risk.success).toBeGreaterThan(0.9);
    expect(await dispatch()).toBe(true);
    f.year(40);
    await session.refresh();
    expect(route()).toBeUndefined();
    expect(progression(session.state.view).stage).toBe('awaiting_receipt');
    f.year(44);
    await session.refresh();
    expect(progression(session.state.view)).toEqual({ stage: 'incomplete', canDispatch: true });
    expect(route()?.distanceLy).toBe(4);
    expect(await dispatch()).toBe(true);
    f.year(88);
    await session.refresh();
    expect(progression(session.state.view)).toEqual({ stage: 'develop_network', canDispatch: true });
  });

  it('prepares Observatory & Planetary Defense offline, then auto-deflects or manually deflects impacts', async () => {
    const f = setup();
    const session = f.client();
    const simulation = createCivilization({ seed: 'b1-client-flow' });
    simulation.hazards!.impact_sim_ms = 100 * SIM_SECONDS_PER_YEAR * 1000;
    simulation.hazards!.next_storm_sim_ms = null;
    simulation.instability!.fatal_remaining = 1000;
    simulation.instability!.crisis_remaining = 1000;
    f.repository.snapshot = { simulation, anchor_real_ms: 0 };
    await session.connect('test-only');
    expect(session.state.view?.['hazards.state'].warning).toBeNull();
    expect(await session.send({ type: 'set_defense_policy', auto_deflect: false })).toBe(true);
    expect(await session.send({ type: 'enqueue_construction', dimension: 'observatory' })).toBe(true);
    expect(await session.send({ type: 'enqueue_construction', dimension: 'planetary_defense' })).toBe(true);

    session.disconnect();
    f.year(70);
    await session.connect('test-only');
    expect(session.state.view?.['self.telemetry']).toMatchObject({ observatory_tier: 1, can_deflect: true });
    const warning = session.state.view?.['hazards.state'].warning;
    expect(warning?.kind).toBe('impact_warning');
    expect(await session.send({ type: 'deflect_impact', event_id: warning!.event_id })).toBe(true);

    session.disconnect();
    f.year(120);
    await session.connect('test-only');
    expect(session.state.view?.['hazards.state']).toMatchObject({ warning: null, last_outcome: { outcome: 'deflected' } });
  });

  it('runs cold start, offline construction, expedition, detach/resync, peaceful PING echo, and abandonment across two clients', async () => {
    const f = setup();
    const web = f.client();
    const app = f.client();
    const sim = createCivilization({ seed: 'flight-0', humanReference: true, instability: false });
    f.repository.snapshot = { simulation: sim, anchor_real_ms: 0 };

    expect(await web.connect('test-only')).toBe(true);
    expect(progression(web.state.view).stage).toBe('build_world');
    expect(await web.send({ type: 'enqueue_construction', dimension: 'world_up' })).toBe(true);
    expect(await web.send({ type: 'enqueue_construction', dimension: 'observatory', unit_mass_t: 30 })).toBe(true);
    expect(web.disconnect()).toBe(true);

    f.year(80);
    expect(await app.connect('test-only')).toBe(true);
    expect(progression(app.state.view)).toEqual({ stage: 'ready', canDispatch: true });
    expect(app.state.view?.['self.telemetry'].observatory_tier).toBe(2);

    // Dispatch to B and send a peaceful 1.00c radio PING toward detected active neighbor civilization wavefront
    expect(await app.send({ type: 'dispatch_expedition', target_node_id: 'B' })).toBe(true);
    const civWf = () => app.state.view!['lightcone.wavefronts'].find(w => w.event_id === 'neighbor:1')!;
    const wf = civWf();
    const dir = wf.kind === 'weak' ? wf.coarse_dir_vec3 : wf.local_dir_vec3;
    expect(await app.send({ type: 'send_beacon_ping', local_dir_vec3: dir, message: 'HELLO-CONE' })).toBe(true);

    f.year(145);
    await app.refresh();
    expect(progression(app.state.view).stage).toBe('develop_network');
    expect(civWf()).toMatchObject({ kind: 'ranged', echo_kind: 'civilization_reply' });
    expect((civWf() as { ping_payload?: string }).ping_payload).toContain('HELLO-CONE');
    expect(app.state.view!['self.telemetry'].achievements.map(a => a.id)).toContain('simultaneous_gaze');
    expect(app.state.view!['self.telemetry'].achievements.map(a => a.id)).toContain('steady_survivor');

    // Toggle B between autonomous and synchronized
    expect(coordinationControls(app.state.view, 'B')).toEqual({ canDetach: true, canSync: false });
    expect(await app.send({ type: 'set_node_coordination', node_id: 'B', mode: 'detach_outer_node' })).toBe(true);
    expect(coordinationControls(app.state.view, 'B')).toEqual({ canDetach: false, canSync: true });
    expect(await app.send({ type: 'set_node_coordination', node_id: 'B', mode: 'sync' })).toBe(true);
    f.year(153);
    await app.refresh();
    expect(coordinationControls(app.state.view, 'B')).toEqual({ canDetach: true, canSync: false });

    await web.connect('test-only');
    expect(web.state.view).toEqual(app.state.view);
  });

  it('keeps a lost-response order intact, blocks replacement and retries without duplicate work', async () => {
    const f = setup();
    let lose = true;
    const session = f.client({
      async request(path, request) {
        const result = await f.transport.request(path, request);
        if (request.method === 'POST' && lose) {
          lose = false;
          throw new RequestError('RESPONSE_LOST', 503);
        }
        return result;
      },
    });
    await session.connect('test-only');
    expect(await session.send({ type: 'enqueue_construction', dimension: 'world_up' })).toBe(false);
    expect(session.state).toMatchObject({ pending: true, busy: false });
    expect(session.disconnect()).toBe(false);
    expect(await session.connect('different-token')).toBe(false);
    expect(await session.send({ type: 'enqueue_construction', dimension: 'observatory' })).toBe(false);
    expect(await session.send()).toBe(true);
    expect(f.sent).toHaveLength(2);
    expect(f.sent[0]).toBe(f.sent[1]);
    expect(f.repository.receipts.size).toBe(1);
    expect(session.state.pending).toBe(false);
    expect(session.state.view?.['self.telemetry'].active_construction?.target_level).toBe(2);
  });

  it('refreshes after a definitive rejection and leaves the client able to issue the next legal order', async () => {
    const f = setup();
    const session = f.client();
    await session.connect('test-only');
    expect(await session.send({ type: 'dispatch_expedition', target_node_id: 'B' })).toBe(false);
    expect(session.state).toMatchObject({ pending: false, busy: false, error: 'EXPEDITION_LOCKED' });
    expect(await session.send({ type: 'enqueue_construction', dimension: 'world_up' })).toBe(true);
  });

  it('clears a transient polling error after recovery and keeps explicit rejection feedback', async () => {
    const f = setup();
    let fail = false;
    const session = f.client({
      request: (path, request) =>
        fail && path.includes('/view') ? Promise.reject(new Error('OFFLINE')) : f.transport.request(path, request),
    });
    await session.connect('test-only');
    fail = true;
    await session.refresh();
    expect(session.state.error).toBe('OFFLINE');
    fail = false;
    await session.refresh();
    expect(session.state.error).toBe('');
    await session.send({ type: 'dispatch_expedition', target_node_id: 'B' });
    await session.refresh();
    expect(session.state.error).toBe('EXPEDITION_LOCKED');
  });

  it('retains uncertain orders when the acknowledgement has a wrong ID', async () => {
    const f = setup();
    const session = f.client({
      async request(path, request) {
        const result = await f.transport.request(path, request);
        return request.method === 'POST'
          ? { ...(result as object), command_id: '019a8700-0000-7000-8000-999999999999' }
          : result;
      },
    });
    await session.connect('test-only');
    expect(await session.send({ type: 'enqueue_construction', dimension: 'world_up' })).toBe(false);
    expect(session.state).toMatchObject({ pending: true, error: 'COMMAND_RECEIPT_MISMATCH' });
  });

  it('preserves the extinction report and refuses new orders after reconnect', async () => {
    const f = setup();
    const sim = createCivilization({ seed: 'extinct-reconnect', evolution: { inputs: { k_value: 0.85 } } });
    sim.instability!.fatal_remaining = sim.instability!.fatal_rate * 5;
    sim.instability!.crisis_remaining = 1000;
    f.repository.snapshot = { simulation: sim, anchor_real_ms: 0 };
    const session = f.client();
    await session.connect('test-only');
    f.year(10);
    await session.refresh();
    expect(progression(session.state.view).stage).toBe('extinct');
    const report = session.state.view?.['extinction.report'];
    session.disconnect();
    f.year(200);
    await session.connect('test-only');
    expect(session.state.view?.['extinction.report']).toEqual(report);
    const count = f.sent.length;
    expect(await session.send({ type: 'enqueue_construction', dimension: 'world_up' })).toBe(false);
    expect(f.sent).toHaveLength(count);
  });

  it('rejects wrong-generation views and never rolls back to an older projection', async () => {
    const f = setup();
    let substitute: SeatViewProjection | undefined;
    const session = f.client({
      request: (path, request) =>
        substitute && path.includes('/view') ? Promise.resolve(substitute) : f.transport.request(path, request),
    });
    await session.connect('test-only');
    const initial = session.state.view!;
    f.year(30);
    await session.refresh();
    const current = session.state.view;
    substitute = initial;
    await session.refresh();
    expect(session.state.view).toEqual(current);
    substitute = { ...initial, civ_gen: 2 };
    await session.refresh();
    expect(session.state.view).toEqual(current);
    expect(session.state.error).toBe('SEAT_CONTEXT_MISMATCH');
  });

  it('ignores an old connection and a late poll after switching seats', async () => {
    const f = setup();
    let resolve!: (data: unknown) => void;
    const session = f.client({
      request: (path, request) =>
        request.token === 'delayed' ? new Promise(r => { resolve = r; }) : f.transport.request(path, request),
    });
    const first = session.connect('delayed');
    await session.connect('test-only');
    const valid = session.state.view;
    resolve({});
    expect(await first).toBe(false);
    expect(session.state.view).toEqual(valid);
    let release!: (data: unknown) => void;
    const old = f.client({
      request: (path, request) =>
        path.includes('/view') ? new Promise(r => { release = r; }) : f.transport.request(path, request),
    });
    await old.connect('test-only');
    const poll = old.refresh();
    old.disconnect();
    release(valid);
    await poll;
    expect(old.state.status).toBe('disconnected');
    expect(old.state.view).toBeUndefined();
  });

  it('finishes a pre-command poll and fetches a fresh projection after acceptance', async () => {
    const f = setup();
    let release!: (data: unknown) => void;
    let hold = true;
    const session = f.client({
      request: (path, request) => {
        if (path.includes('/view') && hold) {
          hold = false;
          return new Promise(r => { release = r; });
        }
        return f.transport.request(path, request);
      },
    });
    await session.connect('test-only');
    const before = session.state.view;
    const poll = session.refresh();
    const send = session.send({ type: 'enqueue_construction', dimension: 'world_up' });
    release(before);
    await poll;
    expect(await send).toBe(true);
    expect(session.state.view?.['self.telemetry'].active_construction?.dimension).toBe('world_up');
  });

  it('labels a missing receipt as unconfirmed without guessing the remote outcome', async () => {
    const f = setup();
    f.repository.snapshot = {
      simulation: createCivilization({ seed: 'cold-start-reference-v1', humanReference: true, branch: 'no-ack' }),
      anchor_real_ms: 0,
    };
    const session = f.client();
    await session.connect('test-only');
    await session.send({ type: 'enqueue_construction', dimension: 'world_up' });
    f.year(60);
    await session.refresh();
    await session.send({ type: 'dispatch_expedition', target_node_id: 'B' });
    f.year(106);
    await session.refresh();
    expect(progression(session.state.view).stage).toBe('unconfirmed');
    expect(session.state.view?.['self.telemetry'].controlled_node_count).toBe(1);
  });
});

describe('capability-based 3D presentation budget', () => {
  it('keeps a running 3D budget at every quality level, including data saving', () => {
    for (const tier of QUALITY_TIERS) {
      const profile = presentationProfile(tier, { graphics: true, reducedMotion: false, saveData: false });
      expect(profile.maxFps).toBeGreaterThan(0);
      expect(profile.sphereSegments).toBeGreaterThanOrEqual(6);
    }
    expect(presentationProfile('auto', { graphics: true, reducedMotion: false, saveData: true })).toMatchObject({
      tier: 'minimal',
      maxFps: 30,
    });
  });

  it('treats unavailable graphics as incompatibility, never as a 2D tier', () => {
    expect(() => presentationProfile('basic', { graphics: false, reducedMotion: false, saveData: false })).toThrow(
      'GRAPHICS_UNAVAILABLE',
    );
  });

  it('adds cosmetic detail and resolution while reduced motion only disables decorative animation', () => {
    const capabilities = { graphics: true, reducedMotion: false, saveData: false };
    const basic = presentationProfile('minimal', capabilities);
    const standard = presentationProfile('standard', capabilities);
    const enhanced = presentationProfile('enhanced', capabilities);
    expect(basic.glowLayers).toBe(0);
    expect(basic.trailParticles).toBe(0);
    expect(standard.glowLayers).toBeGreaterThan(basic.glowLayers);
    expect(enhanced.glowLayers).toBeGreaterThan(standard.glowLayers);
    expect(enhanced.trailParticles).toBeGreaterThan(standard.trailParticles);
    expect(enhanced.maxPixelRatio).toBeGreaterThan(basic.maxPixelRatio);
    expect(presentationProfile('enhanced', { ...capabilities, reducedMotion: true })).toEqual({
      ...enhanced,
      animateEffects: false,
    });
  });

  it('steps down only within 3D and upgrades only with sustained measured headroom', () => {
    expect(nextQuality('enhanced', 35, 10, false)).toBe('standard');
    expect(nextQuality('standard', 55, 20, false)).toBe('basic');
    expect(nextQuality('minimal', 150, 70, false)).toBe('minimal');
    expect(nextQuality('basic', 150, 70, false)).toBe('low');
    expect(nextQuality('standard', 16.7, 4, true)).toBe('enhanced');
    expect(nextQuality('standard', 16.7, 4, false)).toBe('standard');
    expect(nextQuality('standard', 16.7, 12, true)).toBe('standard');
    expect(nextQuality('ultra', 16, 4, true)).toBe('ultra');
    expect(nextQuality('standard', 33.3, 2, true)).toBe('standard');
    expect(nextQuality('enhanced', 33.3, 2, false)).toBe('enhanced');
    expect(nextQuality('ultra', 33.3, 2, false)).toBe('ultra');
    expect(nextQuality('ultra', 45, 2, false)).toBe('enhanced');
    for (const tier of QUALITY_TIERS) expect(isQualityPreference(tier)).toBe(true);
    expect(isQualityPreference('auto')).toBe(true);
    expect(isQualityPreference('invalid')).toBe(false);
    expect(nextQuality('standard', NaN, 4, true)).toBe('standard');
  });
});
