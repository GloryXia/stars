import {
  SIM_SECONDS_PER_YEAR,
  lorentzGamma,
  type BlackoutWager,
  type PublicCatalog,
  type SeatViewProjection,
} from '@stars/contracts';

export type SpacetimeRangeMode = 'near' | 'deep';
export type SpacetimeSliceMode = 'all' | 'focus';
export type SpacetimeEventCategory = 'stars' | 'expeditions' | 'beacons' | 'wavefronts';

export interface SpacetimeStarWorldline {
  catalog_id: string;
  label: string;
  spectral_type: PublicCatalog[number]['spectral_type'];
  distance_ly: number;
  azimuth_deg: number;
  retarded_year: number;
  is_core: boolean;
  is_focused: boolean;
  status: string;
  latest_report?: {
    emit_year: number;
    arrive_year: number;
  };
}

export interface SpacetimeExpeditionWorldline {
  exp_id: string;
  target_id: string;
  target_label: string;
  origin_r_ly: number;
  target_r_ly: number;
  distance_ly: number;
  speed_c: number;
  lorentz_gamma: number;
  launch_year: number;
  arrive_year: number;
  receipt_year: number;
  coord_flight_years: number;
  proper_ship_years: number;
  status: string;
  /** Causally safe status: never reveals arrival/timeout outcome before receipt_year reaches the core. */
  visible_status: string;
  in_blackout_now: boolean;
  /** True once t_now >= receipt_year (arrival & outcome are inside the observer's past light cone). */
  receipt_confirmed: boolean;
  /** Fraction [0, 1] of the worldline already inside the observer's past light cone (t + r <= t_now). */
  observed_fraction: number;
  observed_r_ly: number;
  observed_year: number;
  /** True when origin -> target is non-radial relative to core, so 1D r projection foreshortens slope. */
  is_non_radial: boolean;
  is_focused: boolean;
  wager?: {
    decided_year: number;
    choice: BlackoutWager['choice'];
    resolved_outcome: BlackoutWager['resolved_outcome'];
  };
}

export interface SpacetimeBeaconRay {
  target_id: string;
  sent_year: number;
  turnaround_year: number;
  return_year: number;
  distance_ly: number;
  /** Physical 1.00c outbound wavefront radius at now_year (clamped to [0, distance_ly]). */
  outbound_front_r_ly: number;
  /** True once t_now >= return_year (echo / silence is inside the past light cone). */
  return_confirmed: boolean;
  status: 'in_flight' | 'civilization_reply' | 'transponder_echo' | 'radar_reflection' | 'silent';
  /** Causally safe status: always 'in_flight' until return_year reaches r=0. */
  visible_status: 'in_flight' | 'civilization_reply' | 'transponder_echo' | 'radar_reflection' | 'silent';
  is_focused: boolean;
}

export interface SpacetimeWavefrontEvent {
  event_id: string;
  kind: 'ranged' | 'bearing' | 'weak';
  messenger_class: 'em' | 'gw' | 'neutrino';
  band: 'ir' | 'radio' | 'nir_laser' | 'neutrino' | 'gw';
  snr_current: number;
  arrive_year: number;
  /** Present only for ranged events where physical source distance is known. */
  distance_ly?: number;
  /** Present only for ranged events where physical source epoch is known. */
  source_year?: number;
  target_node_id?: string;
  azimuth_deg: number;
  echo_kind?: string;
  peer_signal_kind?: 'ping' | 'epitaph';
  is_focused: boolean;
}

export interface MinkowskiDiagramModel {
  now_year: number;
  max_r_ly: number;
  t_min_year: number;
  t_max_year: number;
  focused_star_id?: string;
  focused_star_label?: string;
  focused_azimuth_deg?: number;
  slice_mode: SpacetimeSliceMode;
  stars: SpacetimeStarWorldline[];
  expeditions: SpacetimeExpeditionWorldline[];
  beacons: SpacetimeBeaconRay[];
  wavefronts: SpacetimeWavefrontEvent[];
}

/** Exact past light cone predicate: an event at (r, t) is causally visible at (0, nowYear) iff t + r <= nowYear. */
export function isInsidePastLightCone(rLy: number, tYr: number, nowYear: number): boolean {
  return tYr + Math.max(0, rLy) <= nowYear + 1e-6;
}

function azimuthDegOf(dx: number, dy: number): number {
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

function normalizeVec3(v: readonly [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-9) return [1, 0, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function angleDegBetween(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return (Math.acos(dot) * 180) / Math.PI;
}

export function buildMinkowskiDiagram(
  view: SeatViewProjection | undefined,
  catalog: PublicCatalog,
  options: {
    nowSimS: number;
    rangeMode: SpacetimeRangeMode;
    selectedStarId?: string;
    sliceMode?: SpacetimeSliceMode;
  },
): MinkowskiDiagramModel {
  const now_year = Math.max(0, options.nowSimS / SIM_SECONDS_PER_YEAR);
  const tel = view?.['self.telemetry'];
  const net = view?.['self.network'];
  const coreId = tel?.core_node_id ?? 'A';
  const coreStar = catalog.find((s) => s.catalog_id === coreId) ?? catalog[0];
  const corePos = coreStar?.local_pos_vec3 ?? [0, 0, 0];

  const selectedStar =
    options.selectedStarId && options.selectedStarId !== coreId
      ? catalog.find((s) => s.catalog_id === options.selectedStarId)
      : undefined;
  const focused_star_id = selectedStar?.catalog_id;
  const focused_star_label = selectedStar?.label;
  const focusedDir = selectedStar
    ? normalizeVec3([
        selectedStar.local_pos_vec3[0] - corePos[0],
        selectedStar.local_pos_vec3[1] - corePos[1],
        selectedStar.local_pos_vec3[2] - corePos[2],
      ])
    : undefined;
  const focused_azimuth_deg = selectedStar
    ? azimuthDegOf(
        selectedStar.local_pos_vec3[0] - corePos[0],
        selectedStar.local_pos_vec3[1] - corePos[1],
      )
    : undefined;
  const slice_mode: SpacetimeSliceMode =
    options.sliceMode === 'focus' && focused_star_id ? 'focus' : 'all';

  const isDirAligned = (dir: readonly [number, number, number], targetId?: string): boolean => {
    if (!focused_star_id) return true;
    if (targetId && targetId === focused_star_id) return true;
    if (!focusedDir) return false;
    return angleDegBetween(dir, focusedDir) <= 18;
  };

  const stars: SpacetimeStarWorldline[] = catalog.map((star) => {
    const is_core = star.catalog_id === coreId;
    const dx = star.local_pos_vec3[0] - corePos[0];
    const dy = star.local_pos_vec3[1] - corePos[1];
    const dz = star.local_pos_vec3[2] - corePos[2];
    const distance_ly = is_core ? 0 : Math.hypot(dx, dy, dz);
    const azimuth_deg = is_core ? 0 : azimuthDegOf(dx, dy);
    const rep = net?.nodes.find((n) => n.node_id === star.catalog_id);
    const repArriveYear = rep ? rep.t_arrive_sim_s / SIM_SECONDS_PER_YEAR : undefined;
    // Strict causality: only surface node reports that have physically arrived at the core.
    const reportArrived = rep !== undefined && !is_core && repArriveYear !== undefined && repArriveYear <= now_year + 1e-6;
    const is_focused = is_core || !focused_star_id || star.catalog_id === focused_star_id;
    return {
      catalog_id: star.catalog_id,
      label: star.label,
      spectral_type: star.spectral_type,
      distance_ly,
      azimuth_deg,
      retarded_year: now_year - distance_ly,
      is_core,
      is_focused,
      status: rep?.last_confirmed_status ?? 'catalog',
      ...(reportArrived && rep
        ? {
            latest_report: {
              emit_year: rep.t_source_sim_s / SIM_SECONDS_PER_YEAR,
              arrive_year: rep.t_arrive_sim_s / SIM_SECONDS_PER_YEAR,
            },
          }
        : {}),
    };
  });

  const expeditions: SpacetimeExpeditionWorldline[] = (net?.active_expeditions ?? [])
    // Only expeditions already launched (or scheduled at/before now) exist in the diagram; future launches stay hidden
    .filter((exp) => exp.t_launch_sim_s / SIM_SECONDS_PER_YEAR <= now_year + 1e-6)
    .map((exp) => {
      const origin_r_ly = Math.hypot(
        exp.origin_local_pos_vec3[0] - corePos[0],
        exp.origin_local_pos_vec3[1] - corePos[1],
        exp.origin_local_pos_vec3[2] - corePos[2],
      );
      const target_r_ly = Math.hypot(
        exp.target_local_pos_vec3[0] - corePos[0],
        exp.target_local_pos_vec3[1] - corePos[1],
        exp.target_local_pos_vec3[2] - corePos[2],
      );
      const distance_ly = Math.hypot(
        exp.target_local_pos_vec3[0] - exp.origin_local_pos_vec3[0],
        exp.target_local_pos_vec3[1] - exp.origin_local_pos_vec3[1],
        exp.target_local_pos_vec3[2] - exp.origin_local_pos_vec3[2],
      );
      const launch_year = exp.t_launch_sim_s / SIM_SECONDS_PER_YEAR;
      const arrive_year = exp.eta_sim_s / SIM_SECONDS_PER_YEAR;
      const receipt_year = arrive_year + target_r_ly;
      const coord_flight_years = Math.max(0, arrive_year - launch_year);
      const gamma = lorentzGamma(exp.speed_c);
      const proper_ship_years = coord_flight_years / gamma;
      const targetStar = catalog.find((s) => s.catalog_id === exp.target_node_id);

      // Intersection of ship worldline (r0 + u*dr, t0 + u*dt) with observer's past light cone (t + r = now_year):
      // (t0 + r0) + u * (dt + dr) = now_year
      const dr = target_r_ly - origin_r_ly;
      const dt = arrive_year - launch_year;
      const denom = dt + dr;
      const rawObsU = denom > 1e-9 ? (now_year - (launch_year + origin_r_ly)) / denom : 1;
      const observed_fraction = Math.max(0, Math.min(1, rawObsU));
      const observed_r_ly = origin_r_ly + observed_fraction * dr;
      const observed_year = launch_year + observed_fraction * dt;

      const receipt_confirmed = now_year >= receipt_year - 1e-6;
      const in_blackout_now = now_year >= arrive_year && !receipt_confirmed;
      // Causally safe status: never spoil timeout/confirmation while still outside the past light cone
      const visible_status = receipt_confirmed
        ? exp.status
        : in_blackout_now
          ? 'awaiting_receipt'
          : 'in_flight';

      const radialSpan = Math.abs(target_r_ly - origin_r_ly);
      const is_non_radial = origin_r_ly > 0.05 && distance_ly > 0.05 && radialSpan < distance_ly * 0.85;
      const is_focused = !focused_star_id || exp.target_node_id === focused_star_id;

      return {
        exp_id: exp.exp_id,
        target_id: exp.target_node_id,
        target_label: targetStar?.label ?? exp.target_node_id,
        origin_r_ly,
        target_r_ly,
        distance_ly,
        speed_c: exp.speed_c,
        lorentz_gamma: gamma,
        launch_year,
        arrive_year,
        receipt_year,
        coord_flight_years,
        proper_ship_years,
        status: exp.status,
        visible_status,
        in_blackout_now,
        receipt_confirmed,
        observed_fraction,
        observed_r_ly,
        observed_year,
        is_non_radial,
        is_focused,
        ...(exp.blackout_wager && exp.blackout_wager.decided_sim_s / SIM_SECONDS_PER_YEAR <= now_year + 1e-6
          ? {
              wager: {
                decided_year: exp.blackout_wager.decided_sim_s / SIM_SECONDS_PER_YEAR,
                choice: exp.blackout_wager.choice,
                resolved_outcome: receipt_confirmed ? exp.blackout_wager.resolved_outcome : 'pending',
              },
            }
          : {}),
      };
    });

  const beacons: SpacetimeBeaconRay[] = (tel?.beacon.outbound_pings ?? [])
    .filter((ping) => ping.sent_sim_s / SIM_SECONDS_PER_YEAR <= now_year + 1e-6)
    .map((ping) => {
      const sent_year = ping.sent_sim_s / SIM_SECONDS_PER_YEAR;
      const return_year = ping.expected_return_sim_s / SIM_SECONDS_PER_YEAR;
      const distance_ly = Math.max(0.1, (return_year - sent_year) * 0.5);
      const turnaround_year = sent_year + distance_ly;
      const outbound_front_r_ly = Math.max(0, Math.min(distance_ly, now_year - sent_year));
      const return_confirmed = now_year >= return_year - 1e-6;
      const visible_status: SpacetimeBeaconRay['visible_status'] = return_confirmed ? ping.status : 'in_flight';
      const is_focused = !focused_star_id || ping.target_id === focused_star_id;
      return {
        target_id: ping.target_id,
        sent_year,
        turnaround_year,
        return_year,
        distance_ly,
        outbound_front_r_ly,
        return_confirmed,
        status: ping.status,
        visible_status,
        is_focused,
      };
    });

  const wavefronts: SpacetimeWavefrontEvent[] = (view?.['lightcone.wavefronts'] ?? [])
    .filter((wf) => wf.t_arrive_sim_s / SIM_SECONDS_PER_YEAR <= now_year + 1e-6)
    .map((wf) => {
      const arrive_year = wf.t_arrive_sim_s / SIM_SECONDS_PER_YEAR;
      if (wf.kind === 'ranged') {
        const dx = wf.local_pos_vec3[0] - corePos[0];
        const dy = wf.local_pos_vec3[1] - corePos[1];
        const dz = wf.local_pos_vec3[2] - corePos[2];
        const distance_ly = Math.hypot(dx, dy, dz);
        const dir = normalizeVec3([dx, dy, dz]);
        return {
          event_id: wf.event_id,
          kind: 'ranged' as const,
          messenger_class: wf.messenger_class,
          band: wf.band,
          snr_current: wf.snr_current,
          arrive_year,
          distance_ly,
          source_year: wf.t_source_sim_s / SIM_SECONDS_PER_YEAR,
          target_node_id: wf.target_node_id,
          azimuth_deg: azimuthDegOf(dx, dy),
          ...(wf.echo_kind ? { echo_kind: wf.echo_kind } : {}),
          ...(wf.peer_signal ? { peer_signal_kind: wf.peer_signal.kind } : {}),
          is_focused: isDirAligned(dir, wf.target_node_id),
        };
      }
      const rawDir = wf.kind === 'bearing' ? wf.local_dir_vec3 : wf.coarse_dir_vec3;
      const dir = normalizeVec3(rawDir);
      return {
        event_id: wf.event_id,
        kind: wf.kind,
        messenger_class: wf.messenger_class,
        band: wf.band,
        snr_current: wf.snr_current,
        arrive_year,
        azimuth_deg: azimuthDegOf(dir[0], dir[1]),
        ...(wf.kind === 'bearing' && wf.echo_kind ? { echo_kind: wf.echo_kind } : {}),
        ...(wf.peer_signal ? { peer_signal_kind: wf.peer_signal.kind } : {}),
        is_focused: isDirAligned(dir),
      };
    });

  const focusedStarDist = selectedStar
    ? Math.hypot(
        selectedStar.local_pos_vec3[0] - corePos[0],
        selectedStar.local_pos_vec3[1] - corePos[1],
        selectedStar.local_pos_vec3[2] - corePos[2],
      )
    : 0;
  const rangedWfMaxR = wavefronts.reduce((acc, w) => Math.max(acc, w.distance_ly ?? 0), 0);
  const maxStarR =
    slice_mode === 'focus' && focusedStarDist > 0
      ? Math.max(5.5, focusedStarDist * 1.2)
      : Math.max(5.5, ...stars.map((s) => s.distance_ly), ...expeditions.map((e) => e.target_r_ly));
  const maxBeaconR = Math.max(40, ...beacons.map((b) => b.distance_ly), rangedWfMaxR, maxStarR);
  const max_r_ly =
    options.rangeMode === 'near'
      ? Math.min(24, Math.max(6, Math.ceil(maxStarR * 1.12)))
      : Math.min(260, Math.max(45, Math.ceil(maxBeaconR * 1.1)));

  // Keep a wide enough ct window to display active expedition launch -> receipt arcs and +-45 deg cones cleanly.
  const activeExp =
    (focused_star_id ? expeditions.find((e) => e.target_id === focused_star_id) : undefined) ?? expeditions.at(-1);
  let tSpan = Math.max(max_r_ly * 2.4, 24);
  if (options.rangeMode === 'near' && activeExp && now_year - activeExp.launch_year <= 75) {
    tSpan = Math.max(tSpan, activeExp.receipt_year - activeExp.launch_year + 10);
  }
  const pastShare = 0.62;
  const rawMin = now_year - tSpan * pastShare;
  const t_min_year = rawMin < -max_r_ly ? -max_r_ly : rawMin;
  const t_max_year = t_min_year + tSpan;

  return {
    now_year,
    max_r_ly,
    t_min_year,
    t_max_year,
    ...(focused_star_id ? { focused_star_id, focused_star_label, focused_azimuth_deg } : {}),
    slice_mode,
    stars,
    expeditions,
    beacons,
    wavefronts,
  };
}
