import { describe, expect, it } from 'vitest';
import {
  BUILTIN_ENUM_CODES,
  DEFAULT_ENUM_REGISTRY,
  DEFAULT_HAZARDS_CATALOG,
  DEFAULT_MECHANICS,
  LAUNCH_ENUM_REGISTRY,
  LAUNCH_HAZARDS,
  LAUNCH_MECHANICS,
  adminHazardDrillSchema,
  enumRegistryCatalogSchema,
  extractEnumI18nOverrides,
  hazardsCatalogSchema,
  mechanicsConfigSchema,
} from './index.js';

describe('admin mechanics and enum registry contracts', () => {
  it('validates default 6-domain mechanics and rejects invalid bounds', () => {
    expect(mechanicsConfigSchema.parse(DEFAULT_MECHANICS)).toEqual(LAUNCH_MECHANICS.catalog);
    const bad = structuredClone(DEFAULT_MECHANICS);
    bad.stability.fatal_knee_sdi = 1.5;
    expect(mechanicsConfigSchema.safeParse(bad).success).toBe(false);
  });

  it('covers all 9 core enum groups and protects built-in codes', () => {
    expect(DEFAULT_ENUM_REGISTRY.groups.length).toBe(9);
    expect(enumRegistryCatalogSchema.parse(DEFAULT_ENUM_REGISTRY)).toEqual(LAUNCH_ENUM_REGISTRY.catalog);

    // Deleting a built-in code must fail validation.
    const missingBuiltin = structuredClone(DEFAULT_ENUM_REGISTRY);
    const capGroup = missingBuiltin.groups.find(g => g.id === 'civilization_capabilities')!;
    capGroup.items = capGroup.items.filter(i => i.code !== 'energy');
    expect(enumRegistryCatalogSchema.safeParse(missingBuiltin).success).toBe(false);

    // Adding a custom code to a non-extensible group must fail.
    const badExtra = structuredClone(DEFAULT_ENUM_REGISTRY);
    const achGroup = badExtra.groups.find(g => g.id === 'achievements')!;
    achGroup.items.push({
      code: 'custom_ach',
      label: { 'zh-CN': '测试成就', en: 'Test Achievement' },
      description: { 'zh-CN': '测试', en: 'Test' },
      enabled: true,
      sort_order: 99,
      system: false,
      tags: [],
    });
    expect(enumRegistryCatalogSchema.safeParse(badExtra).success).toBe(false);

    // Adding a custom code to an extensible group succeeds.
    const goodExtra = structuredClone(DEFAULT_ENUM_REGISTRY);
    const clueGroup = goodExtra.groups.find(g => g.id === 'galactic_anomaly_clues')!;
    clueGroup.items.push({
      code: 'megastructure_shadow',
      label: { 'zh-CN': '巨构阴影', en: 'Megastructure Shadow' },
      description: { 'zh-CN': '运营新增的异常线索分类。', en: 'Operator-defined anomaly clue.' },
      enabled: true,
      sort_order: 50,
      system: false,
      tags: ['custom'],
    });
    expect(enumRegistryCatalogSchema.safeParse(goodExtra).success).toBe(true);
    expect(BUILTIN_ENUM_CODES.construction_dimensions?.has('observatory')).toBe(true);
  });

  it('extracts bilingual i18n overrides from enum entries', () => {
    const edited = structuredClone(DEFAULT_ENUM_REGISTRY);
    const dimGroup = edited.groups.find(g => g.id === 'construction_dimensions')!;
    const obs = dimGroup.items.find(i => i.code === 'observatory')!;
    obs.label['zh-CN'] = '自定义巡天台';
    obs.label.en = 'Custom Sky Array';

    const overrides = extractEnumI18nOverrides(edited);
    expect(overrides['zh-CN'].observatory).toBe('自定义巡天台');
    expect(overrides.en.observatory).toBe('Custom Sky Array');
  });

  it('validates hazards & recovery catalog, rejects duplicate custom IDs, and validates drill payloads', () => {
    expect(hazardsCatalogSchema.parse(DEFAULT_HAZARDS_CATALOG)).toEqual(LAUNCH_HAZARDS.catalog);
    const dup = structuredClone(DEFAULT_HAZARDS_CATALOG);
    dup.custom_events.push(structuredClone(dup.custom_events[0]!));
    expect(hazardsCatalogSchema.safeParse(dup).success).toBe(false);

    expect(adminHazardDrillSchema.safeParse({ target: 'impact_hit' }).success).toBe(true);
    expect(adminHazardDrillSchema.safeParse({ target: 'custom' }).success).toBe(false);
    expect(adminHazardDrillSchema.safeParse({ target: 'custom', custom_id: 'coronal_grid_surge' }).success).toBe(true);
  });
});
