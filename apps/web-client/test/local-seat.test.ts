import { describe, expect, it } from 'vitest';
import { GameSession, STARTER_PLAN_ID, starterPlan } from '@stars/client-core';
import { localSeatTransport, resetLocalSeat } from '../src/local-seat.js';
import { LOCAL_SEAT_TOKEN, uuidv7 } from '../src/transport.js';

describe('local civilization seat adapter', () => {
  it('boots a live 4-star civilization seat and accepts real commands without replay fixtures', async () => {
    resetLocalSeat();
    const session = new GameSession(localSeatTransport, uuidv7);

    expect(await session.connect(LOCAL_SEAT_TOKEN)).toBe(true);
    expect(session.state.status).toBe('connected');
    expect(session.state.catalog.length).toBeGreaterThanOrEqual(4);
    expect(session.state.view?.['self.telemetry'].progression_model).toBe('local_engineering_v1');

    const plan = starterPlan(session.state.view, STARTER_PLAN_ID);
    expect(plan).toBeDefined();
    expect(await session.send(plan!)).toBe(true);
    expect(session.state.view?.['self.telemetry'].allocation_plan.template_id).toBe(STARTER_PLAN_ID);
    expect(session.state.view?.['self.telemetry'].allocation_plan.enabled).toBe(true);

    const previousSpecies = session.state.view!['self.telemetry'].species!.species_id;
    session.disconnect();
    resetLocalSeat();
    expect(await session.connect(LOCAL_SEAT_TOKEN)).toBe(true);
    expect(session.state.view!['self.telemetry'].species!.species_id).not.toBe(previousSpecies);
  });
});
