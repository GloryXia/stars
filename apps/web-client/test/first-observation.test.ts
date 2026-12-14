import { describe, expect, it } from 'vitest';
import { GameSession, discoveredCatalogIds } from '@stars/client-core';
import { localSeatImportSchema } from '@stars/contracts';
import { SOLAR_ANALOG_ENV, restoreSimulation, sampleSectorCatalog } from '@stars/sim-core';
import {
  PREDECESSOR_ARCHIVE_END_YR,
  PREDECESSOR_HORIZON_END_YR,
  buildPredecessorScenario,
  evaluatePredecessorDecision,
} from '../src/predecessor-mission.js';
import {
  clearLocalSeat,
  exportLocalSeatSnapshot,
  getPredecessorMissionState,
  localSeatTransport,
  resetLocalSeat,
  submitPredecessorMissionDecision,
} from '../src/local-seat.js';
import { formatLightLetterPlainText } from '../src/light-letter-card.js';

describe('5-minute zero-signup predecessor light-curve prediction & local guest seat inheritance', () => {
  it('generates physically causal periodic-transit and dust-mimic scenarios across 24 seeds and rewards falsification', () => {
    let periodicCount = 0;
    let dustCount = 0;

    for (let i = 0; i < 24; i++) {
      const seed = `first-obs-bench-${i}`;
      const catalog = sampleSectorCatalog(seed, SOLAR_ANALOG_ENV, 10);
      const sc = buildPredecessorScenario(seed, catalog, 'A')!;
      expect(sc).toBeDefined();
      expect(sc.dip1_year).toBeGreaterThan(0.4);
      expect(sc.dip2_year).toBeGreaterThan(sc.dip1_year + 0.8);
      expect(sc.dip2_year).toBeLessThanOrEqual(PREDECESSOR_ARCHIVE_END_YR - 0.15);
      expect(sc.expected_third_year).toBeGreaterThan(PREDECESSOR_ARCHIVE_END_YR + 0.12);
      expect(sc.expected_third_year).toBeLessThan(PREDECESSOR_HORIZON_END_YR - 0.1);

      for (const s of [...sc.archive_samples, ...sc.followup_samples]) {
        expect(s.sample_year).toBeGreaterThanOrEqual(0);
        expect(s.received_year).toBeCloseTo(s.sample_year, 5);
        expect(s.source_year).toBeCloseTo(s.sample_year - sc.distance_ly, 4);
      }

      if (sc.truth_kind === 'periodic_transit') {
        periodicCount++;
        const hit = evaluatePredecessorDecision(sc, {
          kind: 'predict_window',
          center_year: sc.expected_third_year + 0.03,
        });
        expect(hit.outcome).toBe('transit_confirmed');
        expect(hit.accurate).toBe(true);
        expect(hit.bonus_info_points).toBe(3.5);

        const miss = evaluatePredecessorDecision(sc, {
          kind: 'predict_window',
          center_year: Math.min(3.5, sc.expected_third_year + 0.45),
        });
        if (Math.abs(Math.min(3.5, sc.expected_third_year + 0.45) - sc.expected_third_year) > sc.window_half_width_yr) {
          expect(miss.outcome).toBe('window_missed');
          expect(miss.accurate).toBe(false);
        }
      } else {
        dustCount++;
        const ruledOut = evaluatePredecessorDecision(sc, { kind: 'insufficient_evidence_dust' });
        expect(ruledOut.outcome).toBe('dust_falsified_correctly');
        expect(ruledOut.accurate).toBe(true);
        expect(ruledOut.bonus_info_points).toBe(3.5);

        const naiveTrap = evaluatePredecessorDecision(sc, {
          kind: 'predict_window',
          center_year: sc.expected_third_year,
        });
        expect(naiveTrap.outcome).toBe('dust_false_positive_caught');
        expect(naiveTrap.accurate).toBe(false);
      }
    }

    expect(periodicCount).toBeGreaterThan(10);
    expect(dustCount).toBeGreaterThan(3);
  });

  it('boots a zero-signup local guest seat, inherits completed prediction archive & Information points, and exports a cloud-importable v12 snapshot', async () => {
    clearLocalSeat();
    resetLocalSeat();

    let seq = 0;
    const nextUuidV7 = () => `019a8700-0000-7000-8000-${String(++seq).padStart(12, '0')}`;
    const session = new GameSession(localSeatTransport, nextUuidV7);
    expect(await session.connect('__local_civilization_seat__')).toBe(true);

    const initialView = session.state.view!;
    expect(initialView).toBeDefined();
    const { scenario, record } = getPredecessorMissionState();
    expect(scenario).toBeDefined();
    expect(record.completed).toBe(false);

    // Predecessor archive samples already disclose the target neighbor star on the 3D star map at T+0!
    const initialDiscovered = discoveredCatalogIds(initialView, session.state.catalog);
    expect(initialDiscovered.has(scenario!.target.catalog_id)).toBe(true);
    const beforeSamplesCount = initialView['self.dyson']!.samples.length;
    expect(beforeSamplesCount).toBeGreaterThanOrEqual(26);
    const anchorBeforeSubmit = exportLocalSeatSnapshot()!.anchor_real_ms;

    // Submit the accurate astronomical decision and verify live inheritance WITHOUT any clock jump!
    const decision =
      scenario!.truth_kind === 'periodic_transit'
        ? ({ kind: 'predict_window', center_year: scenario!.expected_third_year } as const)
        : ({ kind: 'insufficient_evidence_dust' } as const);
    const evaluation = submitPredecessorMissionDecision(decision)!;
    expect(evaluation.accurate).toBe(true);
    expect(exportLocalSeatSnapshot()!.anchor_real_ms).toBe(anchorBeforeSubmit);

    await session.refresh();
    const afterView = session.state.view!;
    expect(afterView['self.telemetry'].capability_points.information).toBeCloseTo(3.5, 5);
    expect(afterView['self.dyson']!.samples.length).toBeGreaterThan(beforeSamplesCount);

    // Exported local seat passes both localSeatImportSchema and sim-core restoreSimulation invariants
    const exported = exportLocalSeatSnapshot()!;
    expect(localSeatImportSchema.safeParse(exported).success).toBe(true);
    const restored = restoreSimulation(exported.simulation);
    expect(restored.evolution.capability_points.information).toBeCloseTo(3.5, 5);
    expect(restored.photometry?.samples.length).toBe(afterView['self.dyson']!.samples.length);

    clearLocalSeat();
  });

  it('formats shareable causal light-letter postmarks with emission year, receipt year, wager, and unified KAPPA_T signature', () => {
    const card = {
      kind: 'expedition_receipt' as const,
      sector_label: 'S-2140 · G1',
      route_label: 'A (G) → B (K) · 4.00 LY',
      distance_ly: 4,
      launch_year: 0,
      speed_c: 0.1,
      emit_year: 40,
      arrive_year: 44,
      known_evidence: 'T+ 41.2 年处于 4.0 年黑障期；母星库存余 14.0 t。',
      wager_summary: '盲发预置补给舱（12 t）',
      outcome_summary: '已并网 · 盲发补给舱直抵新据点（+18 t 备货，组织 +2.0）',
      quote: '跨越 4.00 光年，这封回执在黑夜里走了 4.0 年才抵达母星。',
    };
    const zhText = formatLightLetterPlainText(card, 'zh-CN');
    const enText = formatLightLetterPlainText(card, 'en');
    expect(zhText).toContain('T+ 40.0 年');
    expect(zhText).toContain('T+ 44.0 年');
    expect(zhText).toContain('κ_t = 525,960');
    expect(enText).toContain('T+ 40.0 yr');
    expect(enText).toContain('T+ 44.0 yr');
    expect(enText).toContain('kappa_t = 525,960');
  });
});
