import { QUALITY_TIERS, nextQuality, presentationProfile, type QualityPreference, type QualityTier } from '@stars/client-core';
import type { PublicCatalog, SeatViewProjection } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import type { CameraState, MapMode, Observatory, ObservatoryEvent } from './scene.js';
export type { MapMode, ObservatoryEvent } from './scene.js';

const STATUS_KEYS: Record<QualityTier, TranslationKey> = {
  minimal: 'graphicsMinimal',
  low: 'graphicsLow',
  basic: 'graphicsBasic',
  standard: 'graphicsStandard',
  enhanced: 'graphicsEnhanced',
  ultra: 'graphicsUltra',
};

const DOWNGRADE_STREAK_REQUIRED = 2;
const RECOVERY_UPGRADE_COOLDOWN_MS = 30_000;
const MAX_CONTEXT_RECOVERY_ATTEMPTS = 2;

/** Owns the lifetime and budget of one 3D scene; no command or simulation authority. */
export class Presentation {
  private scene: Observatory | undefined;
  private mountEl: HTMLDivElement | undefined;
  private revision = 0;
  private catalog: PublicCatalog = [];
  private latest: { view: SeatViewProjection | undefined; selected: string | undefined; time: number } | undefined;
  private mode: MapMode = 'bubble';
  private locale: Locale = 'zh-CN';
  private showDissipation = true;
  private liveClock = true;
  private reducedMotionOverride: boolean | undefined;
  private camera: CameraState | undefined;
  private preference: QualityPreference = 'auto';
  private tier: QualityTier = 'standard';
  private slowStreak = 0;
  private fastStreak = 0;
  private lastDowngradeAt = 0;
  private recoveryAttempts = 0;
  private pendingWarpEntry = false;
  statusKey: TranslationKey = 'graphicsLoading';

  get graphics(): boolean { return !!this.scene; }
  get qualityTier(): QualityTier { return this.tier; }

  constructor(
    private host: HTMLElement,
    private onSelect: (id: string) => void,
    private changed: () => void,
    private onInteract?: () => void,
    private onEvent?: (event: ObservatoryEvent) => void,
  ) {}

  private capabilities() {
    const sysReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    return {
      graphics: true,
      saveData: !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData,
      reducedMotion: this.reducedMotionOverride ?? sysReduced,
    };
  }

  private currentSeatKey(): string | undefined {
    const view = this.latest?.view;
    return view ? `${view.epoch_id}:${view.seat_id}:${view.civ_gen}` : undefined;
  }

  async configure(preference: QualityPreference): Promise<void> {
    this.preference = preference;
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.lastDowngradeAt = 0;
    this.recoveryAttempts = 0;
    await this.configureTier(presentationProfile(preference, this.capabilities()).tier);
  }

  private handleBudgetSample(sourceScene: Observatory, frameMs: number, renderMs: number): void {
    if (this.scene !== sourceScene) return;
    // Respect explicit user quality selection instead of overriding it automatically.
    if (this.preference !== 'auto') return;

    const allowUpgrade = !this.capabilities().saveData;
    const next = nextQuality(this.tier, frameMs, renderMs, allowUpgrade);
    const curIdx = QUALITY_TIERS.indexOf(this.tier);
    const nextIdx = QUALITY_TIERS.indexOf(next);

    if (nextIdx < curIdx) {
      this.fastStreak = 0;
      this.slowStreak++;
      if (this.slowStreak < DOWNGRADE_STREAK_REQUIRED) return;
      this.slowStreak = 0;
      this.lastDowngradeAt = performance.now();
      queueMicrotask(() => { if (this.scene === sourceScene) void this.configureTier(next); });
    } else if (nextIdx > curIdx) {
      this.slowStreak = 0;
      if (this.lastDowngradeAt > 0 && performance.now() - this.lastDowngradeAt < RECOVERY_UPGRADE_COOLDOWN_MS) {
        return;
      }
      this.fastStreak++;
      if (this.lastDowngradeAt > 0 && this.fastStreak < DOWNGRADE_STREAK_REQUIRED) return;
      this.fastStreak = 0;
      queueMicrotask(() => { if (this.scene === sourceScene) void this.configureTier(next); });
    } else {
      this.slowStreak = 0;
      this.fastStreak = 0;
    }
  }

  private async configureTier(tier: QualityTier, forceRecreate = false): Promise<void> {
    const revision = ++this.revision;
    const profile = presentationProfile(tier, this.capabilities());

    // Seamless in-place update when the WebGL context antialias attribute matches — zero black flash.
    if (!forceRecreate && this.scene && this.scene.antialias === profile.antialias) {
      this.tier = tier;
      this.scene.applyProfile(profile);
      this.statusKey = STATUS_KEYS[tier];
      this.changed();
      return;
    }

    if (!this.scene) {
      this.tier = tier;
      this.statusKey = 'graphicsLoading';
      this.changed();
    }

    let nextMount: HTMLDivElement | undefined;
    let nextScene: Observatory | undefined;
    try {
      // The 3D module is required for every tier, including the minimum budget.
      const { Observatory } = await import('./scene.js');
      if (revision !== this.revision) return;

      const prevScene = this.scene;
      const prevMount = this.mountEl;
      const savedCamera = prevScene ? prevScene.captureCamera() : this.camera;

      nextMount = document.createElement('div');
      nextMount.className = 'observatory-mount';
      if (prevScene) nextMount.style.visibility = 'hidden';
      this.host.append(nextMount);

      nextScene = new Observatory(
        nextMount,
        this.onSelect,
        profile,
        () => {
          // Leave the WebGL event/frame callback before disposing its renderer.
          const lostScene = nextScene;
          queueMicrotask(() => {
            if (!lostScene || this.scene !== lostScene) return;
            if (this.recoveryAttempts < MAX_CONTEXT_RECOVERY_ATTEMPTS) {
              this.recoveryAttempts++;
              this.slowStreak = 0;
              this.fastStreak = 0;
              this.lastDowngradeAt = performance.now();
              const curIdx = QUALITY_TIERS.indexOf(this.tier);
              const fallback = QUALITY_TIERS[Math.max(0, curIdx - 1)]!;
              void this.configureTier(fallback, true);
            } else {
              this.unavailable();
            }
          });
        },
        (frameMs, renderMs) => {
          if (nextScene) this.handleBudgetSample(nextScene, frameMs, renderMs);
        },
        this.onInteract,
        this.onEvent,
        this.currentSeatKey(),
      );

      nextScene.setReducedMotion(this.capabilities().reducedMotion);
      nextScene.setLiveClock?.(this.liveClock);
      nextScene.setLocale(this.locale);
      nextScene.setMode(this.mode);
      nextScene.setDissipationRing(this.showDissipation);
      nextScene.setCatalog(this.catalog);
      if (savedCamera) nextScene.restoreCamera(savedCamera);
      if (this.latest) nextScene.update(this.latest.view, this.latest.selected, this.latest.time);
      if (this.pendingWarpEntry && !prevScene) {
        this.pendingWarpEntry = false;
        nextScene.playWarpEntry();
      }
      // Paint the first frame synchronously before atomically swapping out the previous canvas.
      nextScene.renderNow();

      nextMount.style.visibility = '';
      this.scene = nextScene;
      this.mountEl = nextMount;
      this.tier = tier;
      this.camera = savedCamera;

      if (prevScene) prevScene.dispose();
      if (prevMount) prevMount.remove();

      this.statusKey = STATUS_KEYS[tier];
      this.changed();
    } catch {
      nextScene?.dispose();
      nextMount?.remove();
      if (revision !== this.revision) return;
      if (tier !== 'minimal') {
        const curIdx = QUALITY_TIERS.indexOf(tier);
        const fallback = QUALITY_TIERS[Math.max(0, curIdx - 1)]!;
        this.lastDowngradeAt = performance.now();
        await this.configureTier(fallback, true);
      } else {
        this.unavailable();
      }
    }
  }

  private clear(): void {
    if (this.scene) this.camera = this.scene.captureCamera();
    this.scene?.dispose();
    this.scene = undefined;
    this.mountEl?.remove();
    this.mountEl = undefined;
    this.host.replaceChildren();
  }

  dispose(): void {
    ++this.revision;
    this.clear();
  }

  private unavailable(): void {
    this.dispose();
    this.statusKey = 'graphicsUnavailable';
    this.changed();
  }

  setCatalog(catalog: PublicCatalog): void { this.catalog = catalog; this.scene?.setCatalog(catalog); }
  setLocale(locale: Locale): void { this.locale = locale; this.scene?.setLocale(locale); }
  setMode(mode: MapMode): void { this.mode = mode; this.scene?.setMode(mode); }
  setDissipationRing(enabled: boolean): void { this.showDissipation = enabled; this.scene?.setDissipationRing(enabled); }
  setLiveClock(enabled: boolean): void { this.liveClock = enabled; this.scene?.setLiveClock?.(enabled); }
  setReducedMotion(enabled: boolean): void { this.reducedMotionOverride = enabled; this.scene?.setReducedMotion(enabled); }
  triggerWarpEntry(): void {
    if (this.scene) {
      this.scene.playWarpEntry();
      this.pendingWarpEntry = false;
    } else {
      this.pendingWarpEntry = true;
    }
  }
  zoom(multiplier: number): void { this.scene?.zoom(multiplier); }
  update(view: SeatViewProjection | undefined, selected: string | undefined, time: number): void {
    this.latest = { view, selected, time };
    this.scene?.update(view, selected, time);
  }
}
