import { describe, expect, it } from 'vitest';
import {
  LAUNCH_SURVEY,
  SURVEY_WEIGHT_TOTAL,
  stellarSystemProfile,
  surveySystemDividends,
  type SurveySite,
} from '@stars/contracts';
import {
  acceptCommand,
  advanceToRealSeconds,
  createCivilization,
  createSimulation,
  fixtureCommand,
  projectSeat,
  restoreSimulation,
  type SimulationState,
} from './index.js';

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

  it('computes astrophysical system profiles and boosts station photometry SNR from completed surveys without mutating growth RNG', () => {
    const gProfile = stellarSystemProfile({ catalog_id: 'A', spectral_type: 'G', local_pos_vec3: [0, 0, 0] });
    expect(gProfile.teff_k).toBe(5780);
    expect(gProfile.radius_solar).toBeCloseTo(1.0, 2);
    expect(gProfile.hz_inner_au).toBeCloseTo(0.95, 2);
    expect(gProfile.hz_outer_au).toBeCloseTo(1.67, 2);
    expect(gProfile.snow_line_au).toBeCloseTo(2.7, 2);
    expect(gProfile.hz_tidally_locked).toBe(false);

    const mProfile = stellarSystemProfile({ catalog_id: 'M-1', spectral_type: 'M', local_pos_vec3: [3.1, -1.2, 0.4] });
    expect(mProfile.teff_k).toBe(3200);
    expect(mProfile.hz_outer_au).toBeLessThan(0.4);
    expect(mProfile.hz_tidally_locked).toBe(true);

    expect(surveySystemDividends([], 'A').observatory_snr_mult).toBe(1);
    const ruinDiv = surveySystemDividends(
      [
        { node_id: 'A', site: 'debris_belt', finding: 'ancient_array', t_analyzed_sim_s: 10 },
        { node_id: 'A', site: 'ice_ocean', finding: 'single_cells', t_analyzed_sim_s: 20 },
      ],
      'A',
      { catalog_id: 'A', spectral_type: 'G' },
    );
    expect(ruinDiv.has_ancient_ruin).toBe(true);
    expect(ruinDiv.has_biosignature_baseline).toBe(true);
    expect(ruinDiv.observatory_snr_mult).toBeCloseTo(1.27, 2);

    // Compare station photometry noise sigma with vs. without completed system surveys
    const unsurveyed = createCivilization({
      seed: 'survey-snr-check',
      instability: false,
      humanReference: true,
      evolution: { facilities: { observatory: 20 } },
    });
    const surveyed = createCivilization({
      seed: 'survey-snr-check',
      instability: false,
      humanReference: true,
      evolution: { facilities: { observatory: 20 } },
    });
    acceptCommand(surveyed, survey(surveyed, 'ice_ocean', 1));
    acceptCommand(surveyed, survey(surveyed, 'dry_basin', 2));

    const startPlan = {
      type: 'observe_star' as const,
      station: 'A',
      target: 'B',
      interval_years: 0.1,
      count: 3,
      band: 'optical' as const,
    };
    acceptCommand(unsurveyed, {
      ...fixtureCommand(),
      base_view_version: unsurveyed.view_version,
      command_id: '019a8700-0000-7000-8000-000000000091',
      action: startPlan,
    });
    acceptCommand(surveyed, {
      ...fixtureCommand(),
      base_view_version: surveyed.view_version,
      command_id: '019a8700-0000-7000-8000-000000000091',
      action: startPlan,
    });
    advanceToRealSeconds(unsurveyed, 60);
    advanceToRealSeconds(surveyed, 60);

    const sigmaBase = projectSeat(unsurveyed)['self.dyson']!.samples[0]!.sigma;
    const sigmaCalibrated = projectSeat(surveyed)['self.dyson']!.samples[0]!.sigma;
    expect(sigmaCalibrated).toBeLessThan(sigmaBase * 0.9);
  });
});
