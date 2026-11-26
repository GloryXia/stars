import { describe, expect, it } from 'vitest';
import { LAUNCH_SURVEY, SURVEY_WEIGHT_TOTAL, type SurveySite } from '@stars/contracts';
import { acceptCommand, createCivilization, createSimulation, fixtureCommand, projectSeat, restoreSimulation, type SimulationState } from './index.js';

import { surveyOutcome } from './exploration.js';
const SURVEY_SITES = LAUNCH_SURVEY.catalog.sites.map(site => site.id);

function survey(state: SimulationState, site: SurveySite, index = 1) {
  return {
    ...fixtureCommand(), base_view_version: state.view_version,
    command_id: `019a8700-0000-7000-8000-${String(index).padStart(12, '0')}`,
    action: {type: 'analyze_survey' as const, node_id: 'A', site},
  };
}

describe('system surveys', () => {
  it('replays a lost command response and loads a pre-survey save', () => {
    const {survey_journal: _, ...old} = createCivilization({seed: 'survey-archive'});
    const state = restoreSimulation(old);
    const command = survey(state, 'ice_ocean');
    const receipt = acceptCommand(state, command);
    const restored = restoreSimulation(JSON.stringify(state));
    expect(acceptCommand(restored, command)).toEqual(receipt);
    expect(() => acceptCommand(restored, survey(restored, 'ice_ocean', 2))).toThrow('SITE_ALREADY_ANALYZED');
    expect(projectSeat(restored)['self.exploration']?.journal).toHaveLength(1);
    const reference = createSimulation();
    expect(() => acceptCommand(reference, survey(reference, 'ice_ocean'))).toThrow('SURVEY_DATA_UNAVAILABLE');
  });

  it('keeps the same site findings regardless of analysis order and leaves simulation randomness intact', () => {
    function analyze(seed: string, sites: readonly SurveySite[]) {
      const state = createCivilization({seed});
      const originalGrowth = structuredClone(state.evolution.growth);
      sites.forEach((site, i) => acceptCommand(state, survey(state, site, i + 1)));
      expect(state.evolution.growth).toEqual(originalGrowth);
      return state.survey_journal.map(item => item.finding).sort();
    }
    expect(analyze('survey-order', SURVEY_SITES)).toEqual(analyze('survey-order', [...SURVEY_SITES].reverse()));
  });

  it('uses one home ruin slot and 200 frontier slots per ten million debris surveys', () => {
    const debris = LAUNCH_SURVEY.catalog.sites.find(site => site.id === 'debris_belt')!;
    expect(SURVEY_WEIGHT_TOTAL).toBe(10_000_000);
    const draw = (node: string, slot: number) => surveyOutcome(debris.outcomes,node,4999999,slot).id;
    expect(draw('A',0)).toBe('ancient_array');
    expect(draw('A',1)).toBe('impact_fragments');
    for (const node of ['B','C','D']) {
      expect(draw(node,199)).toBe('ancient_array');
      expect(draw(node,200)).toBe('impact_fragments');
    }
    expect(draw('B',SURVEY_WEIGHT_TOTAL-1)).toBe('impact_fragments');
    const secondSite = debris.outcomes.map(o => ({...o,id:'second_' + o.id}));
    for (const siteRoll of [0,5200,SURVEY_WEIGHT_TOTAL-1]) {
      expect(surveyOutcome(secondSite,'A',siteRoll,1).ancient_ruin).toBe(false);
      expect(surveyOutcome(secondSite,'A',siteRoll,0).ancient_ruin).toBe(true);
    }
  });

  it('reads historical ID-only journals and keeps custom findings after a site is retired', () => {
    const state = createCivilization({seed:'legacy-survey'});
    state.survey_journal.push({node_id:'A',site:'debris_belt',finding:'ancient_array',t_analyzed_sim_s:0});
    const release = structuredClone(LAUNCH_SURVEY);
    release.revision = 1;
    const site = release.catalog.sites[0]!;
    site.id = 'ice_ridge';
    const command = survey(state,site.id);
    expect(() => acceptCommand(state,{...command,action:{...command.action,survey_revision:0}},release)).toThrow('SURVEY_CATALOG_CHANGED');
    acceptCommand(state,command,release);
    const archive = projectSeat(restoreSimulation(state),LAUNCH_SURVEY)['self.exploration']!;
    expect(archive.journal[0]?.finding).toBe('ancient_array');
    expect(archive.journal[1]?.edition).toMatchObject({revision:1,site_name:site.name});
    expect(archive.sites?.some(item => item.id === site.id)).toBe(false);
  });
});
