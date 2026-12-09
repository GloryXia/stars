import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { SCHEMA_VERSION, KAPPA_T, timelineSchema, type SeatCommandEnvelope } from '@stars/contracts';
import { createCivilization, projectSeat, acceptCommand, advanceToRealSeconds, fixtureCommand } from '@stars/sim-core';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const output = resolve(root, 'artifacts/growth');
await mkdir(output, { recursive: true });

for (const route of [
  { file: 'cold-start', launchYear: 600, withDefense: true },
  { file: 'cold-start-risky', launchYear: 300, withDefense: false },
]) {
  const state = createCivilization({ seed: 'cold-start-reference-v1', humanReference: true });
  const initial_snapshot = projectSeat(state);
  let seq = 0;
  function submit(action: SeatCommandEnvelope['action']) {
    acceptCommand(state, {
      ...fixtureCommand(state.context),
      command_id: `019a8700-0000-7000-8000-${(++seq).toString().padStart(12, '0')}`,
      base_view_version: state.view_version,
      action,
    });
  }

  submit({ type: 'enqueue_construction', dimension: 'observatory' });
  if (route.withDefense) {
    submit({ type: 'enqueue_construction', dimension: 'planetary_defense' });
    submit({ type: 'enqueue_construction', dimension: 'power_plant', unit_mass_t: 20 });
    submit({ type: 'enqueue_construction', dimension: 'workshop', unit_mass_t: 20 });
  }
  submit({ type: 'enqueue_construction', dimension: 'world_up' });

  const years = [
    0,
    30,
    150,
    route.launchYear - 1,
    route.launchYear,
    route.launchYear + 40,
    route.launchYear + 43.999,
    route.launchYear + 44,
    route.launchYear + 200,
    1500,
    2000,
  ];
  const frames = years.map(year => {
    advanceToRealSeconds(state, year * 60);
    if (year === route.launchYear && !state.extinction.extinct) {
      submit({ type: 'dispatch_expedition', target_node_id: 'B' });
      submit({ type: 'enqueue_construction', dimension: 'observatory', unit_mass_t: 45 });
    }
    const snapshot = projectSeat(state);
    return { t_sim_s: snapshot.t_sim_s, view_version: snapshot.view_version, snapshot };
  });

  const timeline = timelineSchema.parse({
    schema_version: SCHEMA_VERSION,
    ...state.context,
    kappa_t: KAPPA_T,
    initial_snapshot,
    frames,
  });
  await writeFile(resolve(output, route.file + '.json'), JSON.stringify(timeline, null, 2) + '\n');
  console.log(route.file);
  console.table(
    frames.map(frame => {
      const t = frame.snapshot['self.telemetry'];
      const death = frame.snapshot['extinction.report'];
      return {
        sim_year: Number((frame.t_sim_s / 31_557_600).toFixed(2)),
        K: t.k_value?.toFixed(4) ?? '—',
        obs_tier: t.observatory_tier,
        deflect: t.can_deflect,
        worlds: t.n_worlds,
        stars: t.controlled_node_count,
        SDI: t.sdi_total.toFixed(1) + '%',
        points: t.evo_points_avail.toFixed(3),
        status: death.extinct ? death.cause : 'alive',
      };
    }),
  );
  console.log(`Exported seat-only timeline to ${output}/${route.file}.json`);
}
