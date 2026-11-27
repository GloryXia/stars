import { SURVEY_WEIGHT_TOTAL, type SurveyCatalog, type SurveyRelease } from '@stars/contracts';
import { SimError } from './errors.js';
import { hashSeed, uniform } from './growth.js';
import type { SimulationState } from './index.js';

// The command core keeps the survey data delivered with each successful expedition receipt.
export function surveySystems(state: SimulationState): string[] {
  const base = state.core_node_id && state.core_node_id !== 'A' ? ['A', state.core_node_id] : ['A'];
  if (state.station_access) return [...new Set([...base,...Object.entries(state.station_access).filter(([,access])=>access.survey_received).map(([node])=>node)])];
  return [...new Set([...base, ...state.expeditions.filter(({route}) => route.status === 'confirmed').map(({route}) => route.target_node_id)])];
}

export function analyzeSurvey(state: SimulationState, nodeId: string, site: string, release: SurveyRelease, expectedRevision?: number): void {
  if (state.mode !== 'frontier' || !state.evolution.growth || !surveySystems(state).includes(nodeId)) {
    throw new SimError('SURVEY_DATA_UNAVAILABLE', 409);
  }
  if (state.survey_journal.some(record => record.node_id === nodeId && record.site === site)) {
    throw new SimError('SITE_ALREADY_ANALYZED', 409);
  }
  if (expectedRevision !== undefined && expectedRevision !== release.revision) throw new SimError('SURVEY_CATALOG_CHANGED', 409);
  const definition = release.catalog.sites.find(item => item.id === site);
  if (!definition) throw new SimError('SURVEY_SITE_UNAVAILABLE', 409);
  const seed = JSON.stringify(['survey-v1', state.evolution.growth.seed, nodeId, site]);
  const roll = Math.floor(SURVEY_WEIGHT_TOTAL * uniform({rng_state: hashSeed(seed)}));
  // Each system has one archaeological percentile across sites and catalog editions.
  const systemSeed = JSON.stringify(['ruin-presence-v1', state.evolution.growth.seed, nodeId]);
  const archaeology = Math.floor(SURVEY_WEIGHT_TOTAL * uniform({rng_state:hashSeed(systemSeed)}));
  const outcome = surveyOutcome(definition.outcomes, nodeId, roll, archaeology);
  state.survey_journal.push({
    node_id: nodeId, site, finding: outcome.id, t_analyzed_sim_s: state.t_sim_ms / 1000,
    edition: {revision: release.revision, ancient_ruin: outcome.ancient_ruin, site_name: {...definition.name}, name: {...outcome.name}, description: {...outcome.description}},
  });
}

export function surveyOutcome(outcomes: SurveyCatalog['sites'][number]['outcomes'], nodeId: string, siteRoll: number, systemRoll: number) {
  const region = nodeId === 'A' ? 'home' : 'away';
  const ruinWeight = outcomes.reduce((sum,item) => sum + (item.ancient_ruin ? item[region] : 0), 0);
  const hasRuins = systemRoll < ruinWeight;
  const poolWeight = hasRuins ? ruinWeight : SURVEY_WEIGHT_TOTAL - ruinWeight;
  const roll = Math.floor(siteRoll * poolWeight / SURVEY_WEIGHT_TOTAL);
  let cumulative = 0;
  const outcome = outcomes.find(item => {
    if (item.ancient_ruin !== hasRuins) return false;
    cumulative += item[region];
    return roll < cumulative;
  });
  if (!outcome) throw new Error('Invalid survey probability distribution');
  return outcome;
}
