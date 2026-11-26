import { KAPPA_T, SIM_SECONDS_PER_YEAR, TIER_TWO_REQUIREMENTS, TIER_THREE_REQUIREMENTS, nearestExpeditionOrigin, expeditionTiming, freightRoute, expeditionSupport, expeditionRisk, permitsFollowup, knownStationProgress, type ExpeditionFailure, type PublicCatalog, type SeatCommandEnvelope, type SeatViewProjection } from '@stars/contracts';

export type ProgressStage=ExpeditionFailure|'incomplete'|'relay_only'|'unavailable'|'build_world'|'research_persistence'|'ready'|'scheduled'|'in_flight'|'awaiting_receipt'|'unconfirmed'|'develop_network'|'extinct';
/** Derived only from received seat evidence. No local clock, graphics or hidden simulation state. */
export function progression(view:SeatViewProjection|undefined):{stage:ProgressStage; canDispatch:boolean}{
  if(!view)return {stage:'unavailable',canDispatch:false};
  if(view['extinction.report'].extinct)return {stage:'extinct',canDispatch:false};
  const telemetry=view['self.telemetry'],network=view['self.network'];
  const occupiedTargets=new Set([
    ...network.nodes.filter(node=>node.node_id!=='A').map(node=>node.node_id),
    ...network.active_expeditions.filter(route=>!permitsFollowup(route.status)).map(route=>route.target_node_id),
  ]).size;
  const maxRemoteTargets=network.freight_draws ? 3 : 1;
  const hasRemainingTargets=occupiedTargets<maxRemoteTargets;
  const last=network.active_expeditions.filter(expedition=>expedition.status==='scheduled'||expedition.status==='in_flight'||expedition.status==='awaiting_receipt').at(-1)
    ?? network.active_expeditions.at(-1);
  if(last){
    if(last.status==='confirmed')return {stage:'develop_network',canDispatch:hasRemainingTargets};
    if(last.status==='timeout')return {stage:'unconfirmed',canDispatch:hasRemainingTargets};
    if(permitsFollowup(last.status))return {stage:last.status,canDispatch:true};
    return {stage:last.status,canDispatch:false};
  }
  // Tier 2 legacy protocol fixtures are already unlocked by the server.
  if(network.freight_draws || telemetry.k_tier===1){
    if(telemetry.n_worlds<2)return {stage:'build_world',canDispatch:false};
    if(telemetry.tech_levels_5.persist<1)return {stage:'research_persistence',canDispatch:false};
  }
  return {stage:'ready',canDispatch:true};
}

/** Preview a route from the same disclosed stars and confirmed nodes the server uses. */
export function expeditionRoute(view: SeatViewProjection | undefined, catalog: PublicCatalog, targetId: string, requestedPayload?: number) {
  if (!view || view['extinction.report'].extinct || targetId==='A') return;
  const telemetry=view['self.telemetry'], network=view['self.network'];
  if ((network.freight_draws || telemetry.k_tier===1) && (telemetry.n_worlds<2 || telemetry.tech_levels_5.persist<1)) return;
  if (!network.freight_draws && telemetry.k_tier===1 && targetId!=='B') return;
  const attempts = network.active_expeditions.filter(route=>route.target_node_id===targetId);
  if (attempts.some(route=>!permitsFollowup(route.status))) return;
  const progress = knownStationProgress(attempts);
  if (network.nodes.some(node=>node.node_id===targetId)) return;
  const core=catalog.find(star=>star.catalog_id==='A'), target=catalog.find(star=>star.catalog_id===targetId);
  if (!core || !target) return;
  const activeIds=network.nodes.filter(node=>node.last_confirmed_status==='confirmed').map(node=>node.node_id);
  const freight=network.freight_draws && freightRoute(catalog,target,network.nodes,network.freight_draws,view.t_sim_s,
    network.home_freight?.stock,{requestedPayload,remainders:network.freight_remainders,stationAccess:network.station_access});
  const origin=freight?.origin ?? nearestExpeditionOrigin(catalog,target,activeIds);
  if (!origin) return;
  const timing = freight?.timing ?? expeditionTiming(core, origin, target);
  const loadedPayload = freight && (freight.load.shortage > 0 ? 0 : freight.load.payload);
  const support = expeditionSupport(telemetry.pi_productivity.total,loadedPayload,
    origin.catalog_id==='A' ? telemetry.capability_points?.industry : 0);
  return {
    origin, target, progress, load:freight?.load, distanceLy: timing.distanceLy, risk: expeditionRisk(timing.distanceLy, support, progress),
    receiptMinutes: timing.receiptYears * SIM_SECONDS_PER_YEAR / KAPPA_T / 60,
    exceedsSyncRadius:telemetry.r_sync_ly!==null && timing.returnDistanceLy>telemetry.r_sync_ly,
  };
}

export function coordinationControls(view:SeatViewProjection|undefined,nodeId:string|undefined):{canDetach:boolean;canSync:boolean}{
  if(!view||view['extinction.report'].extinct||!nodeId||nodeId==='A')return {canDetach:false,canSync:false};
  const network=view['self.network'];
  const status=network.nodes.find(node=>node.node_id===nodeId)?.last_confirmed_status;
  const pending=network.pending_frontier_requests.some(request=>request.target_node_id===nodeId&&request.status==='pending');
  return {canDetach:status==='confirmed',canSync:status==='detached_autonomous'&&!pending};
}

export const STARTER_PLAN_ID = 'first-expedition';
export const HOME_DEFENSE_PLAN_ID = 'home-impact-preparation';

/** Offer a common starting plan without replacing a player's saved work. */
export function starterPlan(view: SeatViewProjection | undefined, template:typeof STARTER_PLAN_ID|typeof HOME_DEFENSE_PLAN_ID=STARTER_PLAN_ID): Extract<SeatCommandEnvelope['action'], {type:'configure_allocation_plan'}> | undefined {
  if (!view || view['extinction.report'].extinct) return;
  const telemetry = view['self.telemetry'];
  if ((telemetry.k_tier !== undefined && telemetry.k_tier !== 1) || telemetry.allocation_plan.items.length) return;
  if (template===HOME_DEFENSE_PLAN_ID) {
    if (!telemetry.progression_model || !view['hazards.b1']?.enabled || (telemetry.tech_levels_5.obs>=1 && telemetry.tech_levels_5.strike>=1)) return;
    return {type:'configure_allocation_plan',enabled:true,template_id:template,
      items:[{dimension:'obs',target_level:1},{dimension:'strike',target_level:1}]};
  }
  if (telemetry.n_worlds >= 2 && telemetry.tech_levels_5.persist >= 2) return;
  return {
    type: 'configure_allocation_plan', enabled: true, template_id: STARTER_PLAN_ID,
    items: [{ dimension: 'world_up', target_level: 2 }, { dimension: 'persist', target_level: 2 }],
  };
}

export type TierUpgradeStage = 'awaiting_network' | 'awaiting_growth' | 'ready' | 'queued' | 'building' | 'complete';

export function tierUpgradeStage(view: SeatViewProjection | undefined, target: 2 | 3): TierUpgradeStage | undefined {
  if (!view || view['extinction.report'].extinct) return;
  const telemetry = view['self.telemetry'];
  if (telemetry.k_tier === undefined) return;
  if (telemetry.k_tier >= target) return 'complete';
  if (telemetry.k_tier !== target-1) return;
  if (telemetry.active_construction?.dimension === 'k_tier_up') return 'building';
  if (telemetry.build_queue.some(item => item.dimension === 'k_tier_up')) return 'queued';
  const requirements=target===2?TIER_TWO_REQUIREMENTS:TIER_THREE_REQUIREMENTS;
  if (telemetry.n_eff_stars < requirements.confirmedStars) return 'awaiting_network';
  return telemetry.k_value >= requirements.minimumK ? 'ready' : 'awaiting_growth';
}

export function tierTwoStage(view: SeatViewProjection | undefined) { return tierUpgradeStage(view,2); }
