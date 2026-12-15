import {
  KAPPA_T,
  SIM_SECONDS_PER_YEAR,
  nearestExpeditionOrigin,
  expeditionTiming,
  freightRoute,
  expeditionSupport,
  expeditionRisk,
  permitsFollowup,
  knownStationProgress,
  propellantPerLyOf,
  resolvePropulsionTier,
  lorentzGamma,
  gmcErosionMultiplier,
  swarmOutput,
  type ExpeditionFailure,
  type PublicCatalog,
  type SeatViewProjection,
} from '@stars/contracts';

export type ProgressStage =
  | ExpeditionFailure
  | 'incomplete'
  | 'unavailable'
  | 'build_world'
  | 'ready'
  | 'scheduled'
  | 'in_flight'
  | 'awaiting_receipt'
  | 'unconfirmed'
  | 'develop_network'
  | 'extinct';

/** Derived only from received seat evidence. No local clock, graphics or hidden simulation state. */
export function progression(
  view: SeatViewProjection | undefined,
  catalog?: PublicCatalog,
): { stage: ProgressStage; canDispatch: boolean } {
  if (!view) return { stage: 'unavailable', canDispatch: false };
  if (view['extinction.report'].extinct) return { stage: 'extinct', canDispatch: false };
  const telemetry = view['self.telemetry'];
  const network = view['self.network'];
  const coreId = telemetry.core_node_id ?? 'A';
  const occupiedTargets = new Set([
    ...network.nodes.filter(node => node.node_id !== coreId).map(node => node.node_id),
    ...network.active_expeditions.filter(route => !permitsFollowup(route.status)).map(route => route.target_node_id),
  ]).size;
  const maxRemoteTargets = catalog
    ? Math.max(1, catalog.length - 1)
    : view['self.exploration']
      ? 3
      : 1;
  const hasRemainingTargets = occupiedTargets < maxRemoteTargets;
  const last =
    network.active_expeditions.filter(e => e.status === 'scheduled' || e.status === 'in_flight' || e.status === 'awaiting_receipt').at(-1) ??
    network.active_expeditions.at(-1);
  if (last) {
    if (last.status === 'confirmed') return { stage: 'develop_network', canDispatch: hasRemainingTargets };
    if (last.status === 'timeout') return { stage: 'unconfirmed', canDispatch: hasRemainingTargets };
    if (permitsFollowup(last.status)) return { stage: last.status, canDispatch: true };
    return { stage: last.status, canDispatch: false };
  }
  if (view['self.exploration'] && telemetry.n_worlds < 2) {
    return { stage: 'build_world', canDispatch: false };
  }
  return { stage: 'ready', canDispatch: true };
}

/** Preview a route from the same disclosed stars and confirmed nodes the server uses. */
export function expeditionRoute(
  view: SeatViewProjection | undefined,
  catalog: PublicCatalog,
  targetId: string,
  requestedPayload?: number,
) {
  if (!view || view['extinction.report'].extinct) return;
  const telemetry = view['self.telemetry'];
  const network = view['self.network'];
  const coreId = telemetry.core_node_id ?? 'A';
  if (targetId === coreId) return;
  if (view['self.exploration'] && telemetry.n_worlds < 2) return;
  const attempts = network.active_expeditions.filter(route => route.target_node_id === targetId);
  if (attempts.some(route => !permitsFollowup(route.status))) return;
  const progress = knownStationProgress(attempts);
  if (network.nodes.some(node => node.node_id === targetId)) return;
  const core = catalog.find(star => star.catalog_id === coreId);
  const target = catalog.find(star => star.catalog_id === targetId);
  if (!core || !target) return;
  const activeIds = network.nodes.filter(node => node.last_confirmed_status === 'confirmed').map(node => node.node_id);
  const dysonBatches = view['self.dyson']?.batches;
  const dysonWAtHost = (hostId: string) => {
    if (dysonBatches) {
      const hostActive = dysonBatches.filter(b => b.host === hostId && b.end_year === undefined && !b.passive_ruin);
      return hostActive.length > 0 ? swarmOutput(hostActive).power_w : 0;
    }
    return hostId === coreId ? (view['self.dyson']?.intercepted_w ?? telemetry.energy_balance.orbital_intercepted_w ?? 0) : 0;
  };
  const dysonW = dysonWAtHost(coreId);
  const unlockedWithoutDyson = resolvePropulsionTier(
    telemetry.capability_points.space,
    telemetry.capability_points.energy,
  );
  const propulsion = resolvePropulsionTier(
    telemetry.capability_points.space,
    telemetry.capability_points.energy,
    undefined,
    dysonW,
  );
  const gmcExt = (view['hazards.state'].active_regimes ?? []).reduce(
    (sum, r) => sum + r.extinction_delta_per_ly,
    0,
  );
  const freight =
    network.freight_draws &&
    freightRoute(
      catalog,
      target,
      network.nodes,
      network.freight_draws,
      view.t_sim_s,
      network.home_freight.stock,
      {
        requestedPayload,
        remainders: network.freight_remainders,
        coreId,
        speedC: propulsion.speed_c,
        propellantPerLyT: propellantPerLyOf(propulsion),
        payloadMassRatio: propulsion.payload_mass_ratio ?? 0,
        resolveOriginTier: (originId) =>
          resolvePropulsionTier(
            telemetry.capability_points.space,
            telemetry.capability_points.energy,
            undefined,
            dysonWAtHost(originId),
          ),
      },
    );
  const origin = freight?.origin ?? nearestExpeditionOrigin(catalog, target, activeIds);
  if (!origin) return;
  const effectivePropulsion = resolvePropulsionTier(
    telemetry.capability_points.space,
    telemetry.capability_points.energy,
    undefined,
    dysonWAtHost(origin.catalog_id),
  );
  const laserSailNeedsDyson = unlockedWithoutDyson.speed_c > effectivePropulsion.speed_c;
  const shipLossMult = effectivePropulsion.ism_erosion_mult * gmcErosionMultiplier(gmcExt);
  const timing = freight?.timing ?? expeditionTiming(core, origin, target, effectivePropulsion.speed_c);
  const loadedPayload = freight && (freight.load.shortage > 0 ? 0 : freight.load.payload);
  const support = expeditionSupport(
    origin.catalog_id === coreId ? telemetry.pi_productivity.total : 1,
    loadedPayload,
    origin.catalog_id === coreId ? telemetry.capability_points.industry : 0,
  );
  return {
    origin,
    target,
    progress,
    load: freight?.load,
    distanceLy: timing.distanceLy,
    propulsion: effectivePropulsion,
    laserSailNeedsDyson,
    speedC: effectivePropulsion.speed_c,
    lorentzGamma: lorentzGamma(effectivePropulsion.speed_c),
    gmcErosionMult: gmcErosionMultiplier(gmcExt),
    risk: expeditionRisk(timing.distanceLy, support, progress, telemetry.capability_points.space, Math.min(1, 0.01 * shipLossMult)),
    receiptMinutes: (timing.receiptYears * SIM_SECONDS_PER_YEAR) / KAPPA_T / 60,
    exceedsSyncRadius: telemetry.r_sync_ly !== null && timing.returnDistanceLy > telemetry.r_sync_ly,
  };
}

export function coordinationControls(
  view: SeatViewProjection | undefined,
  nodeId: string | undefined,
): { canDetach: boolean; canSync: boolean } {
  if (!view || view['extinction.report'].extinct || !nodeId) return { canDetach: false, canSync: false };
  const coreId = view['self.telemetry'].core_node_id ?? 'A';
  if (nodeId === coreId) return { canDetach: false, canSync: false };
  const network = view['self.network'];
  const node = network.nodes.find(n => n.node_id === nodeId);
  const status = node?.last_confirmed_status;
  const pending = network.pending_frontier_requests.some(req => req.target_node_id === nodeId && req.status === 'pending');
  return {
    canDetach: status === 'confirmed',
    canSync: status === 'detached_autonomous' && !pending,
  };
}

export {
  starApparentMagnitude,
  resolveDiscoveredCatalogIds,
  discoveredCatalogIds,
  discoveredCatalog,
} from '@stars/contracts';
