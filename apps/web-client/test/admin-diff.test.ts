import { describe, expect, it } from 'vitest';
import { applyTranslationOverrides, clearTranslationOverrides, translate } from '@stars/i18n';
import { diffJsonPaths } from '../src/admin/admin-api.js';

describe('admin diff helper and runtime i18n overrides', () => {
  it('computes structural added, removed, and changed JSON paths', () => {
    const before = { a: 1, b: { x: true, y: 'old' }, list: [10, 20] };
    const after = { a: 1, b: { x: false, z: 'new' }, list: [10, 25, 30] };
    const diffs = diffJsonPaths(before, after);
    expect(diffs).toEqual([
      { path: 'b.x', kind: 'changed', before: true, after: false },
      { path: 'b.y', kind: 'removed', before: 'old', after: undefined },
      { path: 'b.z', kind: 'added', before: undefined, after: 'new' },
      { path: 'list[1]', kind: 'changed', before: 20, after: 25 },
      { path: 'list[2]', kind: 'added', before: undefined, after: 30 },
    ]);
  });

  it('applies and clears dynamic enum translation overrides cleanly', () => {
    const originalZh = translate('zh-CN', 'obs');
    const originalEn = translate('en', 'obs');
    applyTranslationOverrides({
      'zh-CN': { obs: '深空观测阵列' },
      en: { obs: 'Deep-Sky Array' },
    });
    expect(translate('zh-CN', 'obs')).toBe('深空观测阵列');
    expect(translate('en', 'obs')).toBe('Deep-Sky Array');
    clearTranslationOverrides();
    expect(translate('zh-CN', 'obs')).toBe(originalZh);
    expect(translate('en', 'obs')).toBe(originalEn);
  });
});
