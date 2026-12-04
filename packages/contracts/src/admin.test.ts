import { describe, expect, it } from 'vitest';
import {
  BUILTIN_ENUM_CODES,
  DEFAULT_ENUM_REGISTRY,
  DEFAULT_MECHANICS,
  LAUNCH_ENUM_REGISTRY,
  LAUNCH_MECHANICS,
  enumRegistryCatalogSchema,
  extractEnumI18nOverrides,
  mechanicsConfigSchema,
} from './index.js';

describe('admin mechanics and enum registry contracts', () => {
  it('validates default mechanics and rejects invalid bounds', () => {
    expect(mechanicsConfigSchema.parse(DEFAULT_MECHANICS)).toEqual(LAUNCH_MECHANICS.catalog);
    const bad = structuredClone(DEFAULT_MECHANICS);
    bad.stability.fatal_knee_sdi = 1.5;
    expect(mechanicsConfigSchema.safeParse(bad).success).toBe(false);
  });

  it('covers all 16 core enum groups and protects built-in codes', () => {
    expect(DEFAULT_ENUM_REGISTRY.groups.length).toBe(16);
    expect(enumRegistryCatalogSchema.parse(DEFAULT_ENUM_REGISTRY)).toEqual(LAUNCH_ENUM_REGISTRY.catalog);

    // Deleting a built-in code must fail validation.
    const missingBuiltin = structuredClone(DEFAULT_ENUM_REGISTRY);
    const capGroup = missingBuiltin.groups.find(g => g.id === 'civilization_capabilities')!;
    capGroup.items = capGroup.items.filter(i => i.code !== 'energy');
    expect(enumRegistryCatalogSchema.safeParse(missingBuiltin).success).toBe(false);

    // Adding a custom code to a non-extensible group must fail.
    const badExtra = structuredClone(DEFAULT_ENUM_REGISTRY);
    const stealthGroup = badExtra.groups.find(g => g.id === 'stealth_modes')!;
    stealthGroup.items.push({
      code: 'warp_cloak',
      label: { 'zh-CN': '曲速隐身', en: 'Warp Cloak' },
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
    expect(BUILTIN_ENUM_CODES.ray_types?.has('dyson_beam')).toBe(true);
  });

  it('extracts bilingual i18n overrides from enum entries', () => {
    const edited = structuredClone(DEFAULT_ENUM_REGISTRY);
    const rayGroup = edited.groups.find(g => g.id === 'ray_types')!;
    const ping = rayGroup.items.find(i => i.code === 'ping')!;
    ping.label['zh-CN'] = '自定义射电脉冲';
    ping.label.en = 'Custom Radio PING';

    const overrides = extractEnumI18nOverrides(edited);
    expect(overrides['zh-CN'].ray_ping).toBe('自定义射电脉冲');
    expect(overrides.en.ray_ping).toBe('Custom Radio PING');
  });
});
