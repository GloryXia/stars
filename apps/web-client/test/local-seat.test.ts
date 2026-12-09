import { describe, expect, it } from 'vitest';
import { GameSession } from '@stars/client-core';
import { localSeatTransport, resetLocalSeat } from '../src/local-seat.js';
import { LOCAL_SEAT_TOKEN, uuidv7 } from '../src/transport.js';

describe('local civilization seat adapter', () => {
  it('boots a live 4-star civilization seat and accepts real commands without replay fixtures', async () => {
    resetLocalSeat();
    const session = new GameSession(localSeatTransport, uuidv7);

    expect(await session.connect(LOCAL_SEAT_TOKEN)).toBe(true);
    expect(session.state.status).toBe('connected');
    expect(session.state.catalog.length).toBeGreaterThanOrEqual(4);
    expect(session.state.view?.['self.telemetry'].n_worlds).toBe(1);

    expect(await session.send({ type: 'enqueue_construction', dimension: 'observatory' })).toBe(true);
    expect(
      session.state.view?.['self.telemetry'].active_construction?.dimension ??
        session.state.view?.['self.telemetry'].build_queue[0]?.dimension,
    ).toBe('observatory');

    const previousSpecies = session.state.view!['self.telemetry'].species!.species_id;
    session.disconnect();
    resetLocalSeat();
    expect(await session.connect(LOCAL_SEAT_TOKEN)).toBe(true);
    expect(session.state.view!['self.telemetry'].species!.species_id).not.toBe(previousSpecies);
  });
});
