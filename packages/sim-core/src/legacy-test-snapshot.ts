import type { SimulationState } from './index.js';

/** Produce the old A/B snapshot shape for migration tests. */
export function legacySnapshot(state: SimulationState, version: number) {
  const { mode: _, b1a: __, expeditions, events, ...saved } = structuredClone(state);
  const first = expeditions[0];
  if (saved.evolution.stability) delete saved.evolution.stability.remote_span_ly;
  return {
    ...saved, snapshot_version: version, expedition: first?.route ?? null, command_started: !!first,
    authorized: first?.authorized ?? false, expedition_arrived: first?.arrived ?? false, b_joined: first?.joined ?? false,
    events: events.map(({ report, ...event }) => {
      if (event.kind === 'authorization' || event.kind === 'expedition_arrival') delete event.request_id;
      if (!report) return event;
      const { node_id: _, ...sample } = report;
      return { ...event, report: sample };
    }),
  };
}
