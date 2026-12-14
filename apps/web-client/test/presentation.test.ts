import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PresentationProfile } from '@stars/client-core';
import { Presentation } from '../src/presentation.js';

interface FakeElement {
  className: string;
  style: { visibility: string };
  children: FakeElement[];
  append: (...nodes: FakeElement[]) => void;
  remove: () => void;
  replaceChildren: () => void;
}

function makeFakeElement(): FakeElement {
  const el: FakeElement = {
    className: '',
    style: { visibility: '' },
    children: [],
    append(...nodes: FakeElement[]) {
      this.children.push(...nodes);
    },
    remove() {
      // detached by test harness
    },
    replaceChildren() {
      this.children = [];
    },
  };
  return el;
}

interface FakeObservatoryRecord {
  instance: FakeObservatory;
  profile: PresentationProfile;
  onUnavailable: () => void;
  onBudget: (frameMs: number, renderMs: number) => void;
  appliedProfiles: PresentationProfile[];
  renderedNow: number;
  disposed: boolean;
}

const created: FakeObservatoryRecord[] = [];

class FakeObservatory {
  private record: FakeObservatoryRecord;
  constructor(
    _host: HTMLElement,
    _onSelect: (id: string) => void,
    private profile: PresentationProfile,
    onUnavailable: () => void,
    onBudget: (frameMs: number, renderMs: number) => void,
  ) {
    this.record = {
      instance: this,
      profile,
      onUnavailable,
      onBudget,
      appliedProfiles: [],
      renderedNow: 0,
      disposed: false,
    };
    created.push(this.record);
  }
  get antialias(): boolean { return this.profile.antialias; }
  applyProfile(profile: PresentationProfile): void {
    this.profile = profile;
    this.record.profile = profile;
    this.record.appliedProfiles.push(profile);
  }
  renderNow(): void { this.record.renderedNow++; }
  captureCamera() { return { position: [7, 5, 9], target: [2, 0, 0], skyTheta: -12, skyPhi: 20, skyFov: 80, gridStep: 15 }; }
  restoreCamera(): void {}
  setReducedMotion(): void {}
  setLiveClock(): void {}
  setLocale(): void {}
  setMode(): void {}
  setDissipationRing(): void {}
  setCatalog(): void {}
  update(): void {}
  zoom(): void {}
  dispose(): void { this.record.disposed = true; }
}

vi.mock('../src/scene.js', () => ({
  Observatory: FakeObservatory,
}));

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('Presentation seamless quality switching & budget guardrails', () => {
  beforeEach(() => {
    created.length = 0;
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('document', {
      createElement: () => makeFakeElement(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('updates standard -> enhanced -> ultra in-place without tearing down WebGL context', async () => {
    const host = makeFakeElement() as unknown as HTMLElement;
    const presentation = new Presentation(host, () => {}, () => {});
    await presentation.configure('auto');

    expect(created).toHaveLength(1);
    expect(presentation.qualityTier).toBe('standard');
    expect(created[0]!.renderedNow).toBe(1);

    // First healthy budget window upgrades standard -> enhanced in-place (zero context recreation)
    created[0]!.onBudget(16.7, 3);
    await flush();
    expect(presentation.qualityTier).toBe('enhanced');
    expect(created).toHaveLength(1);
    expect(created[0]!.disposed).toBe(false);
    expect(created[0]!.appliedProfiles.map(p => p.tier)).toEqual(['enhanced']);

    // Second healthy window upgrades enhanced -> ultra in-place
    created[0]!.onBudget(16.7, 3);
    await flush();
    expect(presentation.qualityTier).toBe('ultra');
    expect(created).toHaveLength(1);
    expect(created[0]!.appliedProfiles.map(p => p.tier)).toEqual(['enhanced', 'ultra']);

    presentation.dispose();
  });

  it('requires two consecutive slow windows before downgrading and never overrides manual quality', async () => {
    const host = makeFakeElement() as unknown as HTMLElement;
    const presentation = new Presentation(host, () => {}, () => {});

    // Manual quality must not auto-downgrade
    await presentation.configure('ultra');
    expect(presentation.qualityTier).toBe('ultra');
    created[0]!.onBudget(60, 25);
    created[0]!.onBudget(60, 25);
    await flush();
    expect(presentation.qualityTier).toBe('ultra');

    // Auto quality ignores a single transient slow window, then downgrades after two consecutive slow windows
    await presentation.configure('auto');
    expect(presentation.qualityTier).toBe('standard');
    const active = created.at(-1)!;
    active.onBudget(55, 20);
    await flush();
    expect(presentation.qualityTier).toBe('standard');

    active.onBudget(55, 20);
    await flush();
    expect(presentation.qualityTier).toBe('basic');
    // Crossing antialias boundary creates a new Observatory and renders it before disposing the old one
    expect(created).toHaveLength(2);
    expect(created[1]!.renderedNow).toBe(1);
    expect(created[0]!.disposed).toBe(true);

    presentation.dispose();
  });

  it('steps down only one tier on webglcontextlost instead of dropping straight to minimal', async () => {
    const host = makeFakeElement() as unknown as HTMLElement;
    const presentation = new Presentation(host, () => {}, () => {});
    await presentation.configure('ultra');
    expect(presentation.qualityTier).toBe('ultra');

    created[0]!.onUnavailable();
    await flush();
    expect(presentation.qualityTier).toBe('enhanced');
    expect(created).toHaveLength(2);
    expect(created[0]!.disposed).toBe(true);

    presentation.dispose();
  });
});
