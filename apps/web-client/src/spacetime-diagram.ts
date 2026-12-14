import {
  SIM_SECONDS_PER_YEAR,
  lorentzGamma,
  type BlackoutWager,
  type PublicCatalog,
  type SeatViewProjection,
} from '@stars/contracts';

export type SpacetimeRangeMode = 'near' | 'deep';

export interface SpacetimeStarWorldline {
  catalog_id: string;
  label: string;
  spectral_type: PublicCatalog[number]['spectral_type'];
  distance_ly: number;
  retarded_year: number;
  is_core: boolean;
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
  in_blackout_now: boolean;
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
  status: 'in_flight' | 'civilization_reply' | 'transponder_echo' | 'radar_reflection' | 'silent';
}

export interface MinkowskiDiagramModel {
  now_year: number;
  max_r_ly: number;
  t_min_year: number;
  t_max_year: number;
  stars: SpacetimeStarWorldline[];
  expeditions: SpacetimeExpeditionWorldline[];
  beacons: SpacetimeBeaconRay[];
}

export function buildMinkowskiDiagram(
  view: SeatViewProjection | undefined,
  catalog: PublicCatalog,
  options: { nowSimS: number; rangeMode: SpacetimeRangeMode },
): MinkowskiDiagramModel {
  const now_year = Math.max(0, options.nowSimS / SIM_SECONDS_PER_YEAR);
  const tel = view?.['self.telemetry'];
  const net = view?.['self.network'];
  const coreId = tel?.core_node_id ?? 'A';
  const coreStar = catalog.find((s) => s.catalog_id === coreId) ?? catalog[0];
  const corePos = coreStar?.local_pos_vec3 ?? [0, 0, 0];

  const stars: SpacetimeStarWorldline[] = catalog.map((star) => {
    const is_core = star.catalog_id === coreId;
    const distance_ly = is_core
      ? 0
      : Math.hypot(
          star.local_pos_vec3[0] - corePos[0],
          star.local_pos_vec3[1] - corePos[1],
          star.local_pos_vec3[2] - corePos[2],
        );
    const rep = net?.nodes.find((n) => n.node_id === star.catalog_id);
    return {
      catalog_id: star.catalog_id,
      label: star.label,
      spectral_type: star.spectral_type,
      distance_ly,
      retarded_year: now_year - distance_ly,
      is_core,
      status: rep?.last_confirmed_status ?? 'catalog',
      ...(rep && !is_core
        ? {
            latest_report: {
              emit_year: rep.t_source_sim_s / SIM_SECONDS_PER_YEAR,
              arrive_year: rep.t_arrive_sim_s / SIM_SECONDS_PER_YEAR,
            },
          }
        : {}),
    };
  });

  const expeditions: SpacetimeExpeditionWorldline[] = (net?.active_expeditions ?? []).map((exp) => {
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
      in_blackout_now: now_year >= arrive_year && now_year < receipt_year,
      ...(exp.blackout_wager
        ? {
            wager: {
              decided_year: exp.blackout_wager.decided_sim_s / SIM_SECONDS_PER_YEAR,
              choice: exp.blackout_wager.choice,
              resolved_outcome: exp.blackout_wager.resolved_outcome,
            },
          }
        : {}),
    };
  });

  const beacons: SpacetimeBeaconRay[] = (tel?.beacon.outbound_pings ?? []).map((ping) => {
    const sent_year = ping.sent_sim_s / SIM_SECONDS_PER_YEAR;
    const return_year = ping.expected_return_sim_s / SIM_SECONDS_PER_YEAR;
    const distance_ly = Math.max(0.1, (return_year - sent_year) * 0.5);
    return {
      target_id: ping.target_id,
      sent_year,
      turnaround_year: sent_year + distance_ly,
      return_year,
      distance_ly,
      status: ping.status,
    };
  });

  const maxStarR = Math.max(5.5, ...stars.map((s) => s.distance_ly), ...expeditions.map((e) => e.target_r_ly));
  const maxBeaconR = Math.max(40, ...beacons.map((b) => b.distance_ly), maxStarR);
  const max_r_ly =
    options.rangeMode === 'near'
      ? Math.min(20, Math.max(6, Math.ceil(maxStarR * 1.12)))
      : Math.min(260, Math.max(45, Math.ceil(maxBeaconR * 1.1)));

  // Keep a wide enough ct window to display active expedition launch -> receipt arcs and +-45 deg cones cleanly.
  const activeExp = expeditions.at(-1);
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
    stars,
    expeditions,
    beacons,
  };
}
