import * as THREE from 'three';
import { discoveredCatalogIds, type PresentationProfile } from '@stars/client-core';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { color } from '@stars/ui-tokens';
import {
  KAPPA_T,
  SIM_SECONDS_PER_YEAR,
  orbitalPeriod,
  orbitalThermalBounds,
  stellarLuminosity,
  stellarMass,
  type DysonBatch,
  type PublicCatalog,
  type SeatViewProjection,
} from '@stars/contracts';
import type { Locale } from '@stars/i18n';
import { MilkyWaySky } from './milky-way.js';

export type MapMode = 'bubble' | 'celestial' | 'system';
export interface CameraState {
  position: number[];
  target: number[];
  systemPosition?: number[];
  systemTarget?: number[];
  skyTheta: number;
  skyPhi: number;
  skyFov: number;
  gridStep: number;
}
export interface ObservatoryEvent {
  kind: 'receipt' | 'timeout' | 'wavefront';
  label: string;
  nodeId?: string;
  ageYr?: number;
}

interface StarLabelEntry {
  id: string;
  el: HTMLDivElement;
  metaEl: HTMLSpanElement;
  pos: THREE.Vector3;
}

interface RingLabelEntry {
  radius: number;
  el: HTMLSpanElement;
  pos: THREE.Vector3;
}

interface AnimatedGlyph {
  object: THREE.Object3D;
  rotSpeed?: number;
  pulseAmp?: number;
  pulseSpeed?: number;
  phase: number;
  opacityMaterial?: THREE.Material;
  opacityBase?: number;
  opacityAmp?: number;
  opacitySpeed?: number;
  settleStartMs?: number;
}

interface TransitPhoton {
  dot: THREE.Object3D;
  tail: THREE.Line;
  start: THREE.Vector3;
  end: THREE.Vector3;
  distLy: number;
  phase: number;
}

interface CausalEventShell {
  kind: 'beacon_out' | 'beacon_return' | 'blackout_receipt';
  startYear: number;
  endYear: number;
  maxRadiusLy: number;
  group: THREE.Group;
  ringMat: THREE.LineBasicMaterial;
  shellMat: THREE.ShaderMaterial;
  baseOpacity: number;
}

interface SystemPlanetEntry {
  frame: THREE.Group;
  body: THREE.Object3D;
  wake: THREE.Line;
  radiusScene: number;
  radiusAu: number;
  periodYr: number;
  phase0Rad: number;
  settled: boolean;
  labelEntry?: StarLabelEntry;
  worldPos: THREE.Vector3;
}

interface SystemSwarmEntry {
  frame: THREE.Group;
  rotor: THREE.Group;
  batch: DysonBatch;
  periodYr: number;
}

interface TransientEffect {
  kind: 'ripple' | 'trace';
  object: THREE.Object3D;
  material: THREE.LineBasicMaterial;
  startMs: number;
  durationMs: number;
  from?: THREE.Vector3;
  to?: THREE.Vector3;
  billboard?: boolean;
  staticReduced?: boolean;
}

interface ModeTransition {
  targetMode: MapMode;
  startMs: number;
  durationMs: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startLook: THREE.Vector3;
  endLook: THREE.Vector3;
  startFov: number;
  endFov: number;
}

interface FocusGlide {
  startMs: number;
  durationMs: number;
  startTarget: THREE.Vector3;
  endTarget: THREE.Vector3;
}

const DISTANCE_RINGS = [1, 2.5, 4, 6] as const;
const SYSTEM_AU_RINGS = [0.25, 0.5, 1, 2, 4] as const;
const BRIGHT_SPECTRAL = new Set(['O', 'B', 'A', 'F']);

function hashStr32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function nextRand(state: { s: number }): number {
  let t = (state.s += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function auToScene(au: number): number {
  return 2.6 * Math.pow(Math.max(0.04, au), 0.62);
}

function dysonAxisVec(lonDeg: number, latDeg: number): THREE.Vector3 {
  const lon = THREE.MathUtils.degToRad(lonDeg % 360);
  const lat = THREE.MathUtils.degToRad(latDeg);
  return new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
}

export class Observatory {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.001, 1000);
  private controls: OrbitControls;
  private stars = new THREE.Group();
  private route = new THREE.Group();
  private grid = new THREE.Group();
  private hoverGroup = new THREE.Group();
  private transientGroup = new THREE.Group();
  private waveShellGroup = new THREE.Group();
  private causalShellGroup = new THREE.Group();
  private sky: MilkyWaySky;
  private catalog: PublicCatalog = [];
  private origin = new THREE.Vector3();
  private mode: MapMode = 'bubble';
  private locale: Locale = 'zh-CN';
  private showDissipation = true;
  private reducedMotion = false;
  private view: SeatViewProjection | undefined;
  private selected: string | undefined;
  private hoveredId: string | undefined;
  private currentSimTime = 0;
  private liveClockEnabled = true;
  private authoritativeSimS = 0;
  private simSyncedPerfMs = 0;
  private lastLiveSimS = 0;
  private simHalted = false;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private press: { x: number; y: number } | undefined;
  private activePointers = new Set<number>();
  private dragged = false;
  private bubblePosition = new THREE.Vector3(7, 5, 9);
  private bubbleTarget = new THREE.Vector3(2, 0, 0);
  private systemPosition = new THREE.Vector3(0, -6.6, 5.0);
  private systemTarget = new THREE.Vector3(0, 0, 0);
  private systemFocusStar: PublicCatalog[number] | undefined;
  private systemDelayLy = 0;
  private systemPlanets: SystemPlanetEntry[] = [];
  private systemSwarms: SystemSwarmEntry[] = [];
  private skyTheta = -12;
  private skyPhi = 20;
  private skyFov = 80;
  private skyPointers = new Map<number, { x: number; y: number }>();
  private skyReadout = document.createElement('div');
  private labelLayer = document.createElement('div');
  private ringLabelLayer = document.createElement('div');
  private hoverTravelLabel = document.createElement('div');
  private hoverMidpoint: THREE.Vector3 | undefined;
  private starLabels: StarLabelEntry[] = [];
  private ringLabels: RingLabelEntry[] = [];
  private billboards: THREE.Object3D[] = [];
  private animatedGlyphs: AnimatedGlyph[] = [];
  private transitPhotons: TransitPhoton[] = [];
  private transientEffects: TransientEffect[] = [];
  private waveShellRings: {
    group: THREE.Group;
    mat: THREE.LineBasicMaterial;
    shellMat: THREE.ShaderMaterial;
    phase: number;
  }[] = [];
  private causalEventShells: CausalEventShell[] = [];
  private emconCavityRing: { line: THREE.Line; mat: THREE.LineDashedMaterial } | undefined;
  private emconStartMs = 0;
  private emconActive = false;
  private selectedAtMs = 0;
  private modeTransition: ModeTransition | undefined;
  private warpArrival: ModeTransition | undefined;
  private warpArrivalRippleFired = false;
  private focusGlide: FocusGlide | undefined;
  private modeFadeTimer: number | undefined;
  private projVec = new THREE.Vector3();
  private tempVec = new THREE.Vector3();
  private gridStep = 15;
  private resize: ResizeObserver;
  private cleanup: () => void;
  private disposed = false;
  private glowTexture: THREE.DataTexture | undefined;

  // Event arrival tracking (for arrival ripple, trace-back beam, and audio chimes)
  private seenSeatKey = '';
  private seenNodeArrivals = new Map<string, number>();
  private seenRequestStatuses = new Map<string, string>();
  private seenWavefrontIds = new Set<string>();
  private initializedEvents = false;

  // Frame-budget sampling state (reset on background/blur/profile switch; ignores long pause gaps)
  private budgetDrawn = 0;
  private budgetPrevious = 0;
  private budgetElapsed = 0;
  private budgetSamples = 0;
  private budgetRenderTime = 0;
  private budgetDraws = 0;
  private budgetWarmup = 120;
  private lastSceneSignature = '';

  get antialias(): boolean {
    return this.profile.antialias;
  }

  private resetBudgetSampling(warmup = 30): void {
    this.budgetPrevious = 0;
    this.budgetElapsed = 0;
    this.budgetSamples = 0;
    this.budgetRenderTime = 0;
    this.budgetDraws = 0;
    this.budgetWarmup = Math.max(this.budgetWarmup, warmup);
  }

  private syncSize(): boolean {
    const { width, height } = this.host.getBoundingClientRect();
    if (!width || !height) return false;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.projectOverlayLabels();
    return true;
  }

  renderNow(): void {
    if (this.disposed) return;
    this.syncSize();
    for (const board of this.billboards) {
      board.quaternion.copy(this.camera.quaternion);
    }
    this.sky.syncToCamera(this.camera.position, this.renderer.getPixelRatio());
    this.renderer.render(this.scene, this.camera);
    this.projectOverlayLabels();
  }

  playWarpEntry(): void {
    if (this.disposed || this.reducedMotion || !this.profile.animateEffects || this.mode !== 'bubble') return;
    this.modeTransition = undefined;
    this.focusGlide = undefined;
    this.warpArrivalRippleFired = false;
    this.controls.enabled = false;
    const startPos = new THREE.Vector3(30, 22, 42);
    const startLook = new THREE.Vector3(0, 0, 0);
    this.warpArrival = {
      targetMode: 'bubble',
      startMs: performance.now(),
      durationMs: 1120,
      startPos,
      endPos: this.bubblePosition.clone(),
      startLook,
      endLook: this.bubbleTarget.clone(),
      startFov: 104,
      endFov: 50,
    };
    this.camera.position.copy(startPos);
    this.camera.fov = 104;
    this.camera.lookAt(startLook);
    this.camera.updateProjectionMatrix();
    this.grid.scale.setScalar(0.16);
  }

  private cancelWarpArrival(): void {
    if (!this.warpArrival) return;
    this.warpArrival = undefined;
    this.grid.scale.setScalar(1);
    this.camera.fov = 50;
    this.camera.updateProjectionMatrix();
    this.controls.enabled = true;
    this.controls.update();
  }

  applyProfile(profile: PresentationProfile): void {
    if (this.disposed) return;
    this.profile = profile;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, profile.maxPixelRatio));
    this.renderer.domElement.dataset.quality = profile.tier;
    if ((profile.glowLayers || profile.trailParticles) && !this.glowTexture) {
      this.glowTexture = this.createGlowTexture();
    }
    this.syncSize();
    this.sky.setProfile(this.renderer, profile);
    this.rebuild();
    this.renderNow();
    this.resetBudgetSampling(120);
  }

  private createGlowTexture(): THREE.DataTexture {
    const size = 64, data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const radius = Math.hypot((x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
        const offset = (y * size + x) * 4;
        data[offset] = data[offset + 1] = data[offset + 2] = 255;
        // Astronomical PSF profile: tight pinpoint core + soft gossamer diffraction halo
        const edgeFade = Math.max(0, 1 - radius);
        const psf = edgeFade * (0.42 * Math.exp(-radius * radius * 22.0) + 0.58 * Math.exp(-radius * radius * 3.8));
        data[offset + 3] = Math.round(Math.min(1, psf) * 255);
      }
    }
    const texture = new THREE.DataTexture(data, size, size);
    texture.needsUpdate = true;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    return texture;
  }

  constructor(
    private host: HTMLElement,
    private onSelect: (id: string) => void,
    private profile: PresentationProfile,
    onUnavailable: () => void,
    onBudget: (frameMs: number, renderMs: number) => void,
    private onInteract?: () => void,
    private onEvent?: (event: ObservatoryEvent) => void,
    initialSeatKey?: string,
  ) {
    this.reducedMotion = !profile.animateEffects;
    this.renderer = new THREE.WebGLRenderer({ antialias: profile.antialias, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, profile.maxPixelRatio));
    this.renderer.setClearColor(color.void0);
    if (profile.glowLayers || profile.trailParticles) this.glowTexture = this.createGlowTexture();
    this.renderer.domElement.dataset.quality = profile.tier;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    host.append(this.renderer.domElement);

    this.labelLayer.className = 'star-labels';
    this.ringLabelLayer.className = 'ring-labels';
    this.skyReadout.className = 'sky-readout';
    this.skyReadout.hidden = true;
    this.hoverTravelLabel.className = 'hover-travel-label';
    this.hoverTravelLabel.hidden = true;
    host.append(this.ringLabelLayer, this.labelLayer, this.hoverTravelLabel, this.skyReadout);

    this.camera.up.set(0, 0, 1);
    this.camera.position.copy(this.bubblePosition);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.bubbleTarget);
    this.controls.enableDamping = false;
    this.controls.enablePan = false;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 40;
    this.sky = new MilkyWaySky(this.renderer, profile, initialSeatKey);
    this.scene.add(this.sky.group, this.grid, this.waveShellGroup, this.causalShellGroup, this.route, this.hoverGroup, this.transientGroup, this.stars);
    this.initWaveShell();
    this.syncSize();

    this.renderer.domElement.addEventListener('wheel', e => {
      this.onInteract?.();
      this.focusGlide = undefined;
      this.modeTransition = undefined;
      this.cancelWarpArrival();
      if (this.mode === 'celestial') {
        e.preventDefault();
        this.zoom(Math.exp(Math.max(-200, Math.min(200, e.deltaY)) * 0.002));
      }
    }, { passive: false });

    this.renderer.domElement.addEventListener('pointerdown', e => {
      this.focusGlide = undefined;
      this.modeTransition = undefined;
      this.cancelWarpArrival();
      this.activePointers.add(e.pointerId);
      if (this.mode === 'celestial') {
        this.skyPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.renderer.domElement.setPointerCapture(e.pointerId);
      }
      if (this.activePointers.size === 1) {
        this.press = { x: e.clientX, y: e.clientY };
        this.dragged = false;
      } else {
        this.dragged = true;
      }
    });

    this.renderer.domElement.addEventListener('pointermove', e => {
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 6) {
        if (!this.dragged) this.onInteract?.();
        this.dragged = true;
      }
      const previous = this.skyPointers.get(e.pointerId);
      if (this.mode === 'celestial' && previous) {
        const other = [...this.skyPointers.entries()].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
          const before = Math.hypot(previous.x - other.x, previous.y - other.y);
          const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (before > 0 && after > 0) this.zoom(before / after);
        } else {
          const scale = this.skyFov / Math.max(1, host.clientHeight);
          this.skyTheta += (e.clientX - previous.x) * scale;
          this.skyPhi += (e.clientY - previous.y) * scale;
          this.updateSkyCamera();
        }
        this.skyPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        return;
      }
      // Star hover raycasting when not actively dragging
      if (!this.activePointers.size && e.pointerType !== 'touch') {
        this.updateHover(e.clientX, e.clientY);
      }
    });

    this.renderer.domElement.addEventListener('pointerleave', () => {
      this.setHovered(undefined);
    });

    this.renderer.domElement.addEventListener('pointerup', e => {
      this.activePointers.delete(e.pointerId);
      this.skyPointers.delete(e.pointerId);
      if (!this.dragged && this.press) {
        const rect = host.getBoundingClientRect();
        this.pointer.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
        this.raycaster.setFromCamera(this.pointer, this.camera);
        const hit = this.raycaster.intersectObjects(this.stars.children).find(h => typeof h.object.userData.catalogId === 'string');
        if (hit) this.onSelect(hit.object.userData.catalogId as string);
      }
      if (!this.activePointers.size) this.press = undefined;
    });

    const cancel = () => {
      this.activePointers.clear();
      this.skyPointers.clear();
      this.press = undefined;
      this.dragged = true;
      this.setHovered(undefined);
    };
    const onVisibilityOrFocus = () => {
      cancel();
      this.resetBudgetSampling(30);
    };
    const onWindowFocus = () => {
      this.resetBudgetSampling(30);
    };
    this.renderer.domElement.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', onVisibilityOrFocus);
    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    this.resize = new ResizeObserver(() => {
      if (this.syncSize()) {
        this.sky.syncToCamera(this.camera.position, this.renderer.getPixelRatio());
        this.renderer.render(this.scene, this.camera);
      }
    });
    this.resize.observe(host);

    const lost = (event: Event) => { event.preventDefault(); if (!this.disposed) onUnavailable(); };
    this.renderer.domElement.addEventListener('webglcontextlost', lost);
    this.cleanup = () => {
      window.removeEventListener('blur', onVisibilityOrFocus);
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      this.renderer.domElement.removeEventListener('webglcontextlost', lost);
    };

    this.renderer.setAnimationLoop(time => {
      if (document.hidden) {
        this.resetBudgetSampling(30);
        return;
      }
      const dt = this.budgetPrevious ? time - this.budgetPrevious : 0;
      this.budgetPrevious = time;
      if (dt > 250) {
        // Ignore background-tab / occluded-window / OS sleep gaps instead of counting them as slow frames.
        this.budgetWarmup = Math.max(this.budgetWarmup, 15);
      } else if (dt > 0) {
        if (this.budgetWarmup > 0) {
          this.budgetWarmup--;
        } else {
          this.budgetElapsed += dt;
          this.budgetSamples++;
        }
      }
      if (this.budgetSamples >= 240) {
        onBudget(
          this.budgetElapsed / this.budgetSamples,
          this.budgetDraws ? this.budgetRenderTime / this.budgetDraws : 0,
        );
        this.budgetElapsed = 0;
        this.budgetSamples = 0;
        this.budgetRenderTime = 0;
        this.budgetDraws = 0;
      }
      if (time - this.budgetDrawn < 1000 / this.profile.maxFps) return;
      this.budgetDrawn = time;

      const bakedSkyFace = this.sky.stepPendingBake(this.renderer);
      if (bakedSkyFace) {
        this.budgetWarmup = Math.max(this.budgetWarmup, 2);
      }

      const begin = performance.now();
      const nowMs = begin;
      const allowMotion = this.profile.animateEffects && !this.reducedMotion;
      const liveSimS = this.liveSimSeconds(nowMs);

      // 0. Relativistic warp deceleration arrival from homepage Milky Way -> home cradle
      if (this.warpArrival) {
        const tr = this.warpArrival;
        const u = Math.min(1, Math.max(0, (nowMs - tr.startMs) / tr.durationMs));
        const ease = 1 - Math.pow(1 - u, 4);
        this.camera.position.lerpVectors(tr.startPos, tr.endPos, ease);
        this.tempVec.lerpVectors(tr.startLook, tr.endLook, ease);
        this.camera.fov = THREE.MathUtils.lerp(tr.startFov, tr.endFov, ease);
        this.camera.lookAt(this.tempVec);
        this.camera.updateProjectionMatrix();
        this.grid.scale.setScalar(0.16 + 0.84 * ease);
        if (!this.warpArrivalRippleFired && u >= 0.72) {
          this.warpArrivalRippleFired = true;
          this.spawnArrivalFx(new THREE.Vector3(0, 0, 0), color.self);
        }
        if (u >= 1) {
          this.warpArrival = undefined;
          this.grid.scale.setScalar(1);
          this.camera.fov = tr.endFov;
          this.camera.position.copy(this.bubblePosition);
          this.controls.target.copy(this.bubbleTarget);
          this.controls.enabled = true;
          this.camera.updateProjectionMatrix();
          this.controls.update();
        }
      } else if (this.modeTransition) {
        // 1. 900 ms camera transition between Network Map <-> Intra-System <-> Celestial Sphere
        const tr = this.modeTransition;
        const u = Math.min(1, (nowMs - tr.startMs) / tr.durationMs);
        const ease = 1 - Math.pow(1 - u, 3);
        this.camera.position.lerpVectors(tr.startPos, tr.endPos, ease);
        this.tempVec.lerpVectors(tr.startLook, tr.endLook, ease);
        this.camera.fov = THREE.MathUtils.lerp(tr.startFov, tr.endFov, ease);
        this.camera.lookAt(this.tempVec);
        this.camera.updateProjectionMatrix();
        if (u >= 1) {
          this.modeTransition = undefined;
          if (this.mode === 'bubble') {
            this.controls.minDistance = 2;
            this.controls.maxDistance = 40;
            this.camera.position.copy(this.bubblePosition);
            this.controls.target.copy(this.bubbleTarget);
            this.controls.enabled = true;
            this.controls.update();
          } else if (this.mode === 'system') {
            this.controls.minDistance = 1.1;
            this.controls.maxDistance = 26;
            this.camera.position.copy(this.systemPosition);
            this.controls.target.copy(this.systemTarget);
            this.controls.enabled = true;
            this.controls.update();
          } else {
            this.updateSkyCamera();
          }
        }
      } else if (this.mode === 'bubble') {
        // 2. Smooth inertial camera target glide on star selection
        if (this.focusGlide) {
          const g = this.focusGlide;
          const u = Math.min(1, (nowMs - g.startMs) / g.durationMs);
          const ease = 1 - Math.pow(1 - u, 3);
          this.controls.target.lerpVectors(g.startTarget, g.endTarget, ease);
          if (u >= 1) this.focusGlide = undefined;
        }
        this.controls.update();
      } else if (this.mode === 'system') {
        this.controls.update();
      }

      // 3. Keep all 3D symbols, reticles, spikes, ripples, and wavefront icons camera-facing
      for (const board of this.billboards) {
        board.quaternion.copy(this.camera.quaternion);
      }

      // 4. Subtle celestial glyph motion (stopped completely under reduced motion)
      if (allowMotion && this.animatedGlyphs.length) {
        const tSec = time * 0.001;
        for (const g of this.animatedGlyphs) {
          if (g.rotSpeed) g.object.rotation.z = tSec * g.rotSpeed + g.phase;
          let scale = 1;
          if (g.pulseAmp && g.pulseSpeed) {
            scale += g.pulseAmp * Math.sin(tSec * g.pulseSpeed + g.phase);
          }
          if (g.settleStartMs !== undefined) {
            const dt = Math.max(0, nowMs - g.settleStartMs);
            if (dt < 260) {
              const p = 1 - dt / 260;
              scale *= 1 + 0.34 * p * p * p;
            }
          }
          if (g.pulseAmp || g.settleStartMs !== undefined) {
            g.object.scale.setScalar(scale);
          }
          if (g.opacityMaterial && g.opacityBase !== undefined && g.opacityAmp !== undefined && g.opacitySpeed !== undefined) {
            g.opacityMaterial.opacity = Math.max(0.05, Math.min(1, g.opacityBase + g.opacityAmp * Math.sin(tSec * g.opacitySpeed + g.phase)));
          }
        }
      }

      // 5. Unified KAPPA_T kinematics: 1.00c wave shell, causal event shells, 1.00c photons, sublight craft, and intra-system Keplerian orbits
      this.updateWaveShell(liveSimS, nowMs, allowMotion);
      this.updateCausalShells(liveSimS, allowMotion);
      this.updateTransitPhotons(liveSimS, allowMotion);
      this.updateExpeditionCraft(liveSimS);
      if (this.mode === 'system') {
        this.updateSystemKinematics(liveSimS);
      }

      // 7. Arrival ripples & trace-back light beams
      this.updateTransientEffects(nowMs);

      this.sky.syncToCamera(this.camera.position, this.renderer.getPixelRatio());
      this.renderer.render(this.scene, this.camera);
      this.projectOverlayLabels();
      if (this.budgetWarmup === 0 && !bakedSkyFace) {
        this.budgetRenderTime += performance.now() - begin;
        this.budgetDraws++;
      }
    });
  }

  private createFresnelShellMaterial(hexColor: string, opacity: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(hexColor) },
        uOpacity: { value: opacity },
      },
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalW = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float ndotv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
          float fresnel = pow(clamp(1.0 - ndotv, 0.0, 1.0), 2.4);
          float alpha = uOpacity * (0.04 + 0.96 * fresnel);
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
  }

  private initWaveShell(): void {
    this.clear(this.waveShellGroup);
    this.waveShellRings = [];
    const circlePts = (r: number) => Array.from({ length: 97 }, (_, i) =>
      new THREE.Vector3(Math.cos(i / 96 * Math.PI * 2) * r, Math.sin(i / 96 * Math.PI * 2) * r, 0));

    for (let i = 0; i < 3; i++) {
      const group = new THREE.Group();
      const mat = new THREE.LineBasicMaterial({ color: color.selfDim, transparent: true, opacity: 0.16, depthWrite: false });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(circlePts(1)), mat);
      const shellMat = this.createFresnelShellMaterial(color.selfDim, 0.09);
      const shellMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), shellMat);
      group.add(line, shellMesh);
      this.waveShellGroup.add(group);
      this.waveShellRings.push({ group, mat, shellMat, phase: i / 3 });
    }

    // Hollow inner silence cavity ring (visible when EMCON / stealth is active)
    const cavityMat = new THREE.LineDashedMaterial({
      color: color.ink3, dashSize: 0.18, gapSize: 0.16, transparent: true, opacity: 0, depthWrite: false,
    });
    const cavityLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(circlePts(1)), cavityMat);
    cavityLine.computeLineDistances();
    cavityLine.visible = false;
    this.waveShellGroup.add(cavityLine);
    this.emconCavityRing = { line: cavityLine, mat: cavityMat };
  }

  private liveSimSeconds(nowPerfMs: number): number {
    if (!this.liveClockEnabled || this.simHalted || !this.view || this.reducedMotion || !this.profile.animateEffects) {
      return this.currentSimTime;
    }
    const elapsedRealS = Math.min(2.5, Math.max(0, (nowPerfMs - this.simSyncedPerfMs) / 1000));
    const targetSimS = this.authoritativeSimS + elapsedRealS * KAPPA_T;
    this.lastLiveSimS = Math.max(this.lastLiveSimS, targetSimS);
    return this.lastLiveSimS;
  }

  private updateWaveShell(liveSimS: number, nowMs: number, allowMotion: boolean): void {
    this.waveShellGroup.visible = this.mode === 'bubble';
    if (!this.waveShellGroup.visible) return;

    const maxR = 6.6;
    const minR = 0.35;
    const spanLy = maxR - minR;
    const liveSimYears = liveSimS / SIM_SECONDS_PER_YEAR;

    for (let i = 0; i < this.waveShellRings.length; i++) {
      const ring = this.waveShellRings[i];
      if (!ring) continue;
      if (!allowMotion) {
        ring.group.visible = i === 0;
        ring.group.scale.setScalar(2.6);
        ring.mat.opacity = this.emconActive ? 0.10 : 0.16;
        ring.shellMat.uniforms.uOpacity!.value = this.emconActive ? 0.05 : 0.09;
        continue;
      }
      ring.group.visible = true;
      // Strict 1.00c expansion: dr / dt_sim = 1.00 LY / simulation year (1.00 LY per 60 real seconds).
      const progressedLy = (((liveSimYears + ring.phase * spanLy) % spanLy) + spanLy) % spanLy;
      const frac = progressedLy / spanLy;
      const r = minR + progressedLy;
      ring.group.scale.setScalar(r);
      const fadeIn = Math.min(1, frac / 0.12);
      const fadeOut = Math.pow(Math.max(0, 1 - frac), 1.35);
      const peak = this.emconActive ? 0.13 : 0.22;
      ring.mat.opacity = peak * fadeIn * fadeOut;
      ring.shellMat.uniforms.uOpacity!.value = (this.emconActive ? 0.06 : 0.13) * fadeIn * fadeOut;
    }

    if (this.emconCavityRing) {
      if (this.emconActive) {
        this.emconCavityRing.line.visible = true;
        const cavityElapsedYr = allowMotion ? (((nowMs - this.emconStartMs) * 0.001) * KAPPA_T) / SIM_SECONDS_PER_YEAR : 2.1;
        const cavityR = Math.min(maxR * 0.86, 0.45 + cavityElapsedYr);
        this.emconCavityRing.line.scale.setScalar(cavityR);
        this.emconCavityRing.mat.opacity = 0.32 * Math.max(0.15, 1 - cavityR / maxR);
      } else {
        this.emconCavityRing.line.visible = false;
      }
    }
  }

  private addCausalEventShell(
    kind: CausalEventShell['kind'],
    center: THREE.Vector3,
    startYear: number,
    endYear: number,
    maxRadiusLy: number,
    hexColor: string,
    baseOpacity: number,
  ): void {
    const group = new THREE.Group();
    group.position.copy(center);
    const ringPts = Array.from({ length: 81 }, (_, i) =>
      new THREE.Vector3(Math.cos((i / 80) * Math.PI * 2), Math.sin((i / 80) * Math.PI * 2), 0),
    );
    const ringMat = new THREE.LineBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const eqRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), ringMat);
    const shellMat = this.createFresnelShellMaterial(hexColor, baseOpacity * 0.65);
    const shellMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), shellMat);
    group.add(eqRing, shellMesh);
    group.visible = false;
    this.causalShellGroup.add(group);
    this.causalEventShells.push({
      kind,
      startYear,
      endYear,
      maxRadiusLy: Math.max(0.25, maxRadiusLy),
      group,
      ringMat,
      shellMat,
      baseOpacity,
    });
  }

  private rebuildCausalShells(): void {
    this.clear(this.causalShellGroup);
    this.causalEventShells = [];
    if (this.mode !== 'bubble' || !this.view) return;

    const tel = this.view['self.telemetry'];
    const net = this.view['self.network'];
    const coreId = tel.core_node_id ?? 'A';

    // 1. In-flight 1.00c beacon ping light shells (outbound from core + neutral projected return from target)
    for (const ping of tel.beacon?.outbound_pings ?? []) {
      const sentYr = ping.sent_sim_s / SIM_SECONDS_PER_YEAR;
      const retYr = ping.expected_return_sim_s / SIM_SECONDS_PER_YEAR;
      const distLy = Math.max(0.2, (retYr - sentYr) * 0.5);
      const turnYr = sentYr + distLy;
      // Cap rendered shell radius to bubble domain (~6.6 ly) so deep-sky pings still expand gracefully across the local bubble
      const visCapLy = Math.min(6.6, distLy);
      this.addCausalEventShell('beacon_out', new THREE.Vector3(0, 0, 0), sentYr, sentYr + visCapLy, visCapLy, color.self, 0.34);

      const targetStar = this.catalog.find((s) => s.catalog_id === ping.target_id);
      if (targetStar && distLy <= 12) {
        const targetPos = this.position(targetStar);
        this.addCausalEventShell('beacon_return', targetPos, turnYr, retYr, Math.min(6.6, distLy), color.selfDim, 0.28);
      }
    }

    // 2. Expedition blackout receipt 1.00c shells (amber sphere expanding from target star toward core during [T_arrive, T_receipt])
    for (const exp of net.active_expeditions ?? []) {
      const arriveYr = exp.eta_sim_s / SIM_SECONDS_PER_YEAR;
      const targetPos = new THREE.Vector3(...exp.target_local_pos_vec3).sub(this.origin);
      const distLy = targetPos.length();
      if (distLy < 0.05) continue;
      const receiptYr = arriveYr + distLy;
      this.addCausalEventShell('blackout_receipt', targetPos, arriveYr, receiptYr, Math.min(6.8, distLy), color.front, 0.42);
    }

    // 3. Focused star line-of-sight past-light-cone beam (links 3D direction with 2D Minkowski focused slice)
    if (this.selected && this.selected !== coreId) {
      const focusStar = this.catalog.find((s) => s.catalog_id === this.selected);
      if (focusStar) {
        const starPos = this.position(focusStar);
        if (starPos.length() > 0.05) {
          this.causalShellGroup.add(this.line([starPos, new THREE.Vector3(0, 0, 0)], color.front, true, 0.55));
          this.addTransitPhoton(starPos, new THREE.Vector3(0, 0, 0), 0.15);
        }
      }
    }

    this.updateCausalShells(this.liveSimSeconds(performance.now()), !this.reducedMotion && this.profile.animateEffects);
  }

  private updateCausalShells(liveSimS: number, allowMotion: boolean): void {
    this.causalShellGroup.visible = this.mode === 'bubble';
    if (!this.causalShellGroup.visible) return;
    const liveYr = liveSimS / SIM_SECONDS_PER_YEAR;

    for (const sh of this.causalEventShells) {
      if (liveYr < sh.startYear || liveYr > sh.endYear) {
        sh.group.visible = false;
        continue;
      }
      const elapsedYr = Math.max(0.06, liveYr - sh.startYear);
      const spanYr = Math.max(0.1, sh.endYear - sh.startYear);
      const frac = Math.min(1, elapsedYr / spanYr);
      const r = Math.min(sh.maxRadiusLy, elapsedYr);
      sh.group.visible = true;
      sh.group.scale.setScalar(r);

      const fadeIn = Math.min(1, frac / 0.12);
      const fadeOut = allowMotion ? Math.pow(Math.max(0.15, 1 - frac * 0.72), 1.1) : 0.75;
      const alpha = sh.baseOpacity * fadeIn * fadeOut;
      sh.ringMat.opacity = alpha;
      sh.shellMat.uniforms.uOpacity!.value = alpha * 0.68;
    }
  }

  private updateTransitPhotons(liveSimS: number, allowMotion: boolean): void {
    const liveSimYears = liveSimS / SIM_SECONDS_PER_YEAR;
    for (const p of this.transitPhotons) {
      // Exact 1.00c traversal: crosses p.distLy light-years in p.distLy simulation years.
      const u = allowMotion ? ((((liveSimYears / p.distLy) + p.phase) % 1) + 1) % 1 : 0.5;
      p.dot.position.lerpVectors(p.start, p.end, u);
      const tailU = Math.max(0, u - 0.09);
      const posAttr = p.tail.geometry.getAttribute('position') as THREE.BufferAttribute;
      const tailPt = this.tempVec.lerpVectors(p.start, p.end, tailU);
      posAttr.setXYZ(0, tailPt.x, tailPt.y, tailPt.z);
      posAttr.setXYZ(1, p.dot.position.x, p.dot.position.y, p.dot.position.z);
      posAttr.needsUpdate = true;
    }
  }

  private updateExpeditionCraft(liveSimS: number): void {
    if (this.mode !== 'bubble') return;
    for (const child of this.route.children) {
      const exp = child.userData.expedition as SeatViewProjection['self.network']['active_expeditions'][number] | undefined;
      if (!exp) continue;
      const denom = Math.max(1, exp.eta_sim_s - exp.t_launch_sim_s);
      const fraction = Math.max(0, Math.min(1, (liveSimS - exp.t_launch_sim_s) / denom));
      const start = new THREE.Vector3(...exp.origin_local_pos_vec3).sub(this.origin);
      const end = new THREE.Vector3(...exp.target_local_pos_vec3).sub(this.origin);
      child.position.copy(start.lerp(end, fraction));
      for (const trail of child.children) trail.scale.setScalar(Math.min(1, fraction * 20));
    }
  }

  private updateSystemKinematics(liveSimS: number): void {
    const obsYear = liveSimS / SIM_SECONDS_PER_YEAR - this.systemDelayLy;
    for (const planet of this.systemPlanets) {
      const angle = planet.phase0Rad + (2 * Math.PI * obsYear) / planet.periodYr;
      const x = Math.cos(angle) * planet.radiusScene;
      const y = Math.sin(angle) * planet.radiusScene;
      planet.body.position.set(x, y, 0);
      planet.wake.rotation.z = angle;
      planet.worldPos.set(x, y, 0).applyMatrix4(planet.frame.matrixWorld);
      if (planet.labelEntry) {
        planet.labelEntry.pos.copy(planet.worldPos);
      }
    }
    for (const sw of this.systemSwarms) {
      const active = obsYear >= sw.batch.online_year && (sw.batch.end_year === undefined || obsYear < sw.batch.end_year);
      sw.frame.visible = active;
      if (active) {
        const turns = sw.batch.plan.phase_deg / 360 + (obsYear - sw.batch.online_year) / sw.periodYr;
        sw.rotor.rotation.z = turns * Math.PI * 2;
      }
    }
    if (this.systemFocusStar && !this.skyReadout.hidden) {
      const isZh = this.locale === 'zh-CN';
      const mass = stellarMass(this.systemFocusStar.spectral_type);
      const tStr = obsYear >= 0 ? `T+ ${obsYear.toFixed(2)}` : `T${obsYear.toFixed(2)}`;
      const delayNote = this.systemDelayLy > 0.005
        ? (isZh ? ` (光程推迟 -${this.systemDelayLy.toFixed(2)} yr)` : ` (retarded -${this.systemDelayLy.toFixed(2)} yr)`)
        : '';
      const text = isZh
        ? `系内视图 · ${this.systemFocusStar.label} (${this.systemFocusStar.spectral_type} · ${mass.toFixed(2)} M☉) · ${tStr} 年${delayNote} · 统一流速 1m = 1yr`
        : `SYSTEM · ${this.systemFocusStar.label} (${this.systemFocusStar.spectral_type} · ${mass.toFixed(2)} M☉) · ${tStr} yr${delayNote} · 1m = 1yr`;
      if (this.skyReadout.textContent !== text) {
        this.skyReadout.textContent = text;
      }
    }
  }

  private updateTransientEffects(nowMs: number): void {
    for (let i = this.transientEffects.length - 1; i >= 0; i--) {
      const fx = this.transientEffects[i];
      if (!fx) continue;
      const u = (nowMs - fx.startMs) / fx.durationMs;
      if (u >= 1) {
        this.transientGroup.remove(fx.object);
        fx.object.traverse(obj => {
          if (obj instanceof THREE.Line) {
            obj.geometry.dispose();
            (obj.material as THREE.Material).dispose();
          }
        });
        this.transientEffects.splice(i, 1);
        continue;
      }
      if (fx.billboard) {
        fx.object.quaternion.copy(this.camera.quaternion);
      }
      if (fx.kind === 'ripple') {
        if (fx.staticReduced) {
          fx.object.scale.setScalar(2.1);
          fx.material.opacity = 0.72 * (1 - u * 0.4);
        } else {
          const ease = 1 - Math.pow(1 - u, 3);
          fx.object.scale.setScalar(0.85 + 2.45 * ease);
          fx.material.opacity = 0.85 * (1 - u);
        }
      } else if (fx.kind === 'trace' && fx.from && fx.to) {
        const line = fx.object as THREE.Line;
        const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
        if (fx.staticReduced) {
          posAttr.setXYZ(0, fx.from.x, fx.from.y, fx.from.z);
          posAttr.setXYZ(1, fx.to.x, fx.to.y, fx.to.z);
          fx.material.opacity = 0.55 * (1 - Math.max(0, (u - 0.7) / 0.3));
        } else {
          // Linear trace-back pulse from receiver back to source star
          const head = Math.min(1, u * 1.25);
          const tail = Math.max(0, u * 1.25 - 0.35);
          const p0 = this.tempVec.lerpVectors(fx.from, fx.to, tail);
          posAttr.setXYZ(0, p0.x, p0.y, p0.z);
          const p1 = new THREE.Vector3().lerpVectors(fx.from, fx.to, head);
          posAttr.setXYZ(1, p1.x, p1.y, p1.z);
          fx.material.opacity = 0.9 * (1 - u * 0.75);
        }
        posAttr.needsUpdate = true;
      }
    }
  }

  private spawnArrivalFx(targetPos: THREE.Vector3, tint: string): void {
    const reduced = this.reducedMotion || !this.profile.animateEffects;
    // 1. Expanding arrival ripple (600 ms) at receiver/core or target
    const rippleMat = new THREE.LineBasicMaterial({ color: tint, transparent: true, opacity: 0.85, depthWrite: false });
    const pts = Array.from({ length: 49 }, (_, i) =>
      new THREE.Vector3(Math.cos(i / 48 * Math.PI * 2) * 0.18, Math.sin(i / 48 * Math.PI * 2) * 0.18, 0));
    const ripple = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), rippleMat);
    ripple.position.copy(targetPos);
    ripple.quaternion.copy(this.camera.quaternion);
    this.transientGroup.add(ripple);
    this.transientEffects.push({
      kind: 'ripple',
      object: ripple,
      material: rippleMat,
      startMs: performance.now(),
      durationMs: 600,
      billboard: true,
      staticReduced: reduced,
    });

    // 2. Trace-back light beam from receiver (origin) back to source star (300 ms normal / 1000 ms reduced)
    if (this.mode === 'bubble' && targetPos.lengthSq() > 0.01) {
      const traceMat = new THREE.LineBasicMaterial({ color: color.front, transparent: true, opacity: 0.85, depthWrite: false });
      const traceGeom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0)]);
      const traceLine = new THREE.Line(traceGeom, traceMat);
      this.transientGroup.add(traceLine);
      this.transientEffects.push({
        kind: 'trace',
        object: traceLine,
        material: traceMat,
        startMs: performance.now(),
        durationMs: reduced ? 1000 : 300,
        from: new THREE.Vector3(0, 0, 0),
        to: targetPos.clone(),
        staticReduced: reduced,
      });
    }
  }

  private updateHover(clientX: number, clientY: number): void {
    const rect = this.host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.stars.children).find(h => typeof h.object.userData.catalogId === 'string');
    this.setHovered(hit ? (hit.object.userData.catalogId as string) : undefined);
  }

  private setHovered(id: string | undefined): void {
    if (this.hoveredId === id) return;
    this.hoveredId = id;
    this.host.style.cursor = id ? 'crosshair' : '';

    // Boost hovered star's spectral halo by +15% and highlight its label
    for (const obj of this.stars.children) {
      if (obj instanceof THREE.Sprite && typeof obj.userData.catalogId === 'string' && typeof obj.userData.baseScale === 'number') {
        const mult = obj.userData.catalogId === id ? 1.15 : 1.0;
        obj.scale.setScalar((obj.userData.baseScale as number) * mult);
      }
    }
    for (const entry of this.starLabels) {
      if (entry.id === id) entry.el.dataset.hovered = 'true';
      else delete entry.el.dataset.hovered;
    }

    this.rebuildHoverPreview();
  }

  private rebuildHoverPreview(): void {
    this.clear(this.hoverGroup);
    this.hoverMidpoint = undefined;
    this.hoverTravelLabel.hidden = true;

    const coreId = this.view?.['self.telemetry'].core_node_id ?? 'A';
    if (this.mode !== 'bubble' || !this.hoveredId || this.hoveredId === coreId) return;
    const item = this.catalog.find(s => s.catalog_id === this.hoveredId);
    if (!item) return;

    const p = this.position(item);
    const distLy = p.length();
    if (distLy < 0.01) return;

    this.hoverGroup.add(this.line([new THREE.Vector3(0, 0, 0), p], color.front, true, 0.44));
    this.hoverMidpoint = p.clone().multiplyScalar(0.5);
    this.hoverTravelLabel.textContent = this.locale === 'zh-CN'
      ? `${distLy.toFixed(1)} 年 · c`
      : `${distLy.toFixed(1)} yr · c`;
    this.hoverTravelLabel.hidden = false;
    this.projectOverlayLabels();
  }

  captureCamera(): CameraState {
    return {
      position: (this.mode === 'bubble' ? this.camera.position : this.bubblePosition).toArray(),
      target: (this.mode === 'bubble' ? this.controls.target : this.bubbleTarget).toArray(),
      systemPosition: (this.mode === 'system' ? this.camera.position : this.systemPosition).toArray(),
      systemTarget: (this.mode === 'system' ? this.controls.target : this.systemTarget).toArray(),
      skyTheta: this.skyTheta, skyPhi: this.skyPhi, skyFov: this.skyFov, gridStep: this.gridStep,
    };
  }

  restoreCamera(state: CameraState): void {
    this.bubblePosition.fromArray(state.position);
    this.bubbleTarget.fromArray(state.target);
    if (state.systemPosition) this.systemPosition.fromArray(state.systemPosition);
    if (state.systemTarget) this.systemTarget.fromArray(state.systemTarget);
    this.skyTheta = state.skyTheta;
    this.skyPhi = state.skyPhi;
    this.skyFov = state.skyFov;
    this.gridStep = state.gridStep;
    this.modeTransition = undefined;
    this.focusGlide = undefined;
    if (this.mode === 'bubble') {
      this.controls.minDistance = 2;
      this.controls.maxDistance = 40;
      this.camera.position.copy(this.bubblePosition);
      this.controls.target.copy(this.bubbleTarget);
      this.controls.update();
    } else if (this.mode === 'system') {
      this.controls.minDistance = 1.1;
      this.controls.maxDistance = 26;
      this.camera.position.copy(this.systemPosition);
      this.controls.target.copy(this.systemTarget);
      this.controls.update();
    } else {
      this.updateSkyCamera();
    }
    this.rebuild();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.clearTimeout(this.modeFadeTimer);
    this.renderer.setAnimationLoop(null);
    this.resize.disconnect();
    this.cleanup();
    this.controls.dispose();
    this.clear(this.stars);
    this.clear(this.route);
    this.clear(this.grid);
    this.clear(this.hoverGroup);
    this.clear(this.transientGroup);
    this.clear(this.waveShellGroup);
    this.clear(this.causalShellGroup);
    this.causalEventShells = [];
    this.sky.dispose();
    this.glowTexture?.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.skyReadout.remove();
    this.labelLayer.remove();
    this.ringLabelLayer.remove();
    this.hoverTravelLabel.remove();
  }

  setCatalog(catalog: PublicCatalog): void {
    this.catalog = catalog;
    const anchor = catalog[0];
    this.origin.fromArray(anchor?.local_pos_vec3 ?? [0, 0, 0]);
    this.rebuild();
  }

  setLocale(locale: Locale): void {
    if (this.locale === locale) return;
    this.locale = locale;
    this.rebuildLabels();
    this.rebuildHoverPreview();
  }

  setDissipationRing(enabled: boolean): void {
    if (this.showDissipation === enabled) return;
    this.showDissipation = enabled;
    this.rebuild();
  }

  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.focusGlide = undefined;
      this.modeTransition = undefined;
    }
  }

  setLiveClock(enabled: boolean): void {
    this.liveClockEnabled = enabled;
    if (!enabled) {
      this.lastLiveSimS = this.currentSimTime;
    }
  }

  private skyLookDir(): THREE.Vector3 {
    const theta = THREE.MathUtils.degToRad(this.skyTheta);
    const phi = THREE.MathUtils.degToRad(this.skyPhi);
    return new THREE.Vector3(Math.cos(phi) * Math.cos(theta), Math.cos(phi) * Math.sin(theta), Math.sin(phi));
  }

  setMode(mode: MapMode): void {
    if (mode === this.mode) return;
    if (this.mode === 'bubble') {
      this.bubblePosition.copy(this.camera.position);
      this.bubbleTarget.copy(this.controls.target);
    } else if (this.mode === 'system') {
      this.systemPosition.copy(this.camera.position);
      this.systemTarget.copy(this.controls.target);
    }

    const startPos = this.camera.position.clone();
    const startFov = this.camera.fov;
    const startLook = (this.mode === 'bubble' || this.mode === 'system')
      ? this.controls.target.clone()
      : this.skyLookDir().multiplyScalar(6);

    this.mode = mode;
    this.focusGlide = undefined;
    this.skyReadout.hidden = mode === 'bubble';
    this.skyPointers.clear();
    this.setHovered(undefined);

    const reduced = this.reducedMotion || !this.profile.animateEffects;
    if (reduced) {
      this.modeTransition = undefined;
      this.controls.enabled = mode === 'bubble' || mode === 'system';
      if (mode === 'bubble') {
        this.controls.minDistance = 2;
        this.controls.maxDistance = 40;
        this.camera.fov = 50;
        this.camera.position.copy(this.bubblePosition);
        this.controls.target.copy(this.bubbleTarget);
        this.controls.update();
      } else if (mode === 'system') {
        this.controls.minDistance = 1.1;
        this.controls.maxDistance = 26;
        this.camera.fov = 46;
        this.camera.position.copy(this.systemPosition);
        this.controls.target.copy(this.systemTarget);
        this.controls.update();
      } else {
        this.updateSkyCamera();
      }
      this.camera.updateProjectionMatrix();
      this.rebuild();
      // 200 ms gentle crossfade under reduced motion
      const el = this.renderer.domElement;
      el.classList.remove('is-mode-fade');
      void el.offsetWidth;
      el.classList.add('is-mode-fade');
      window.clearTimeout(this.modeFadeTimer);
      this.modeFadeTimer = window.setTimeout(() => el.classList.remove('is-mode-fade'), 220);
      return;
    }

    // Smooth 900 ms cubic-out camera transition (§7)
    this.controls.enabled = false;
    const endPos = mode === 'bubble'
      ? this.bubblePosition.clone()
      : mode === 'system'
        ? this.systemPosition.clone()
        : new THREE.Vector3(0, 0, 0);
    const endLook = mode === 'bubble'
      ? this.bubbleTarget.clone()
      : mode === 'system'
        ? this.systemTarget.clone()
        : this.skyLookDir().multiplyScalar(6);
    const endFov = mode === 'bubble' ? 50 : mode === 'system' ? 46 : this.skyFov;
    this.modeTransition = {
      targetMode: mode,
      startMs: performance.now(),
      durationMs: 900,
      startPos,
      endPos,
      startLook,
      endLook,
      startFov,
      endFov,
    };
    if (mode === 'celestial') {
      this.skyReadout.textContent = `θ ${this.skyTheta.toFixed(1)}°  φ ${this.skyPhi >= 0 ? '+' : ''}${this.skyPhi.toFixed(1)}° · FOV ${this.skyFov.toFixed(0)}°`;
    }
    this.rebuild();
  }

  private updateSkyCamera(): void {
    this.skyTheta = ((this.skyTheta % 360) + 360) % 360;
    this.skyPhi = THREE.MathUtils.clamp(this.skyPhi, -89.5, 89.5);
    const dir = this.skyLookDir();
    this.camera.position.set(0, 0, 0);
    this.camera.fov = this.skyFov;
    this.camera.lookAt(dir.x, dir.y, dir.z);
    this.camera.updateProjectionMatrix();
    this.skyReadout.textContent = `θ ${this.skyTheta.toFixed(1)}°  φ ${this.skyPhi >= 0 ? '+' : ''}${this.skyPhi.toFixed(1)}° · FOV ${this.skyFov.toFixed(0)}°`;
  }

  zoom(multiplier: number): void {
    this.focusGlide = undefined;
    this.modeTransition = undefined;
    if (this.mode === 'bubble' || this.mode === 'system') {
      this.controls.enabled = true;
      this.camera.position.sub(this.controls.target).multiplyScalar(multiplier).add(this.controls.target);
      this.controls.update();
    } else {
      this.skyFov = THREE.MathUtils.clamp(this.skyFov * multiplier, 15, 110);
      this.updateSkyCamera();
      const step = this.skyFov > 90 ? 30 : this.skyFov > 35 ? 15 : this.skyFov > 18 ? 5 : 1;
      if (step !== this.gridStep) { this.gridStep = step; this.rebuild(); }
    }
  }

  private detectArrivalEvents(view: SeatViewProjection): void {
    const seatKey = `${view.epoch_id}:${view.seat_id}:${view.civ_gen}`;
    if (seatKey !== this.seenSeatKey) {
      this.seenSeatKey = seatKey;
      this.seenNodeArrivals.clear();
      this.seenRequestStatuses.clear();
      this.seenWavefrontIds.clear();
      this.initializedEvents = false;
    }

    const network = view['self.network'];
    const wavefronts = view['lightcone.wavefronts'] ?? [];
    const coreId = view['self.telemetry'].core_node_id ?? 'A';

    if (!this.initializedEvents) {
      for (const n of network.nodes) this.seenNodeArrivals.set(n.node_id, n.t_arrive_sim_s);
      for (const r of network.pending_frontier_requests) this.seenRequestStatuses.set(r.request_id, r.status);
      for (const w of wavefronts) this.seenWavefrontIds.add(w.event_id);
      this.initializedEvents = true;
      return;
    }

    for (const n of network.nodes) {
      const prev = this.seenNodeArrivals.get(n.node_id);
      if (prev === undefined || n.t_arrive_sim_s > prev) {
        this.seenNodeArrivals.set(n.node_id, n.t_arrive_sim_s);
        if (n.node_id !== coreId) {
          const item = this.catalog.find(s => s.catalog_id === n.node_id);
          const pos = item ? this.position(item) : new THREE.Vector3();
          const ageYr = Math.max(0, (view.t_sim_s - n.t_source_sim_s) / SIM_SECONDS_PER_YEAR);
          this.spawnArrivalFx(pos, color.self);
          this.onEvent?.({
            kind: 'receipt',
            label: item?.label ?? n.node_id,
            nodeId: n.node_id,
            ageYr,
          });
        }
      }
    }

    for (const r of network.pending_frontier_requests) {
      const prev = this.seenRequestStatuses.get(r.request_id);
      if (prev !== r.status) {
        this.seenRequestStatuses.set(r.request_id, r.status);
        if (r.status === 'timeout') {
          const item = this.catalog.find(s => s.catalog_id === r.target_node_id);
          this.onEvent?.({
            kind: 'timeout',
            label: item?.label ?? r.target_node_id ?? '',
            nodeId: r.target_node_id,
          });
        }
      }
    }

    for (const wf of wavefronts) {
      if (!this.seenWavefrontIds.has(wf.event_id)) {
        this.seenWavefrontIds.add(wf.event_id);
        const tint = wf.messenger_class === 'gw' ? color.gw : wf.messenger_class === 'neutrino' ? color.neutrino : color.front;
        this.spawnArrivalFx(new THREE.Vector3(0, 0, 0), tint);
        this.onEvent?.({
          kind: 'wavefront',
          label: wf.messenger_class.toUpperCase(),
        });
      }
    }
  }

  private computeSceneSignature(view: SeatViewProjection | undefined): string {
    if (!view) return `none|${this.selected ?? ''}|${this.mode}|${this.showDissipation ? 1 : 0}|${this.gridStep}`;
    const tel = view['self.telemetry'];
    const net = view['self.network'];
    const coreId = tel.core_node_id ?? 'A';
    const nodeSig = net.nodes.map(n => {
      const item = this.catalog.find(s => s.catalog_id === n.node_id);
      const isCore = n.node_id === coreId;
      const fresh = item ? this.reportFreshness(item, isCore) : { opacity: 1, expired: false };
      return `${n.node_id}:${n.last_confirmed_status}:${n.t_source_sim_s}:${n.t_arrive_sim_s}:${Math.round(fresh.opacity * 40)}:${fresh.expired ? 1 : 0}`;
    }).join(',');
    const linkSig = net.links.map(l =>
      `${l.from_node_id}-${l.to_node_id}:${l.available ? 1 : 0}:${l.valid_until_sim_s < view.t_sim_s ? 1 : 0}`
    ).join(',');
    const reqSig = net.pending_frontier_requests.map(r => `${r.request_id}:${r.target_node_id}:${r.status}`).join(',');
    const expSig = net.active_expeditions.map(e => `${e.target_node_id}:${e.status}:${e.t_launch_sim_s}:${e.eta_sim_s}`).join(',');
    const pingSig = (tel.beacon?.outbound_pings ?? []).map(p => `${p.target_id}:${p.sent_sim_s}:${p.expected_return_sim_s}:${p.status}`).join(',');
    const wfSig = (view['lightcone.wavefronts'] ?? []).map(w => `${w.event_id}:${w.kind}:${w.messenger_class}`).join(',');
    const discSig = [...discoveredCatalogIds(view, this.catalog)].sort().join(',');
    const dysonSig = (view['self.dyson']?.batches ?? [])
      .map(b => `${b.host}:${b.online_year}:${b.end_year ?? ''}:${b.plan.radius_au}:${b.plan.layout}:${b.plan.pole_lon}:${b.plan.pole_lat}:${b.plan.phase_deg}`)
      .join(',');
    const worldsSig = `${tel.n_worlds}:${(tel.sector?.stellar_evolution?.luminosity_multiplier ?? 1).toFixed(3)}`;
    return [
      view.epoch_id, view.seat_id, view.civ_gen, coreId,
      this.selected ?? '', this.mode, this.showDissipation ? 1 : 0, this.gridStep,
      discSig, nodeSig, linkSig, reqSig, expSig, pingSig, wfSig, dysonSig, worldsSig,
    ].join('|');
  }

  private refreshLabelMeta(): void {
    const network = this.view?.['self.network'];
    const coreId = this.view?.['self.telemetry'].core_node_id ?? 'A';
    const isZh = this.locale === 'zh-CN';
    for (const entry of this.starLabels) {
      const item = this.catalog.find(s => s.catalog_id === entry.id);
      if (!item) continue;
      const rel = new THREE.Vector3(...item.local_pos_vec3).sub(this.origin);
      const distLy = rel.length();
      const report = network?.nodes.find(n => n.node_id === item.catalog_id);
      const isCore = item.catalog_id === coreId;
      const { opacity: ageOpacity, expired, ageYr } = this.reportFreshness(item, isCore);
      if (expired && !isCore) entry.el.dataset.expired = 'true';
      else delete entry.el.dataset.expired;
      if (!isCore && report) entry.el.style.opacity = ageOpacity.toFixed(2);
      else entry.el.style.opacity = '';
      const meta = isCore
        ? (isZh ? '摇篮' : 'CRADLE')
        : report
          ? (isZh ? `${distLy.toFixed(2)} LY · ${ageYr.toFixed(1)} 年前` : `${distLy.toFixed(2)} LY · ${ageYr.toFixed(1)} yr ago`)
          : (isZh ? `${distLy.toFixed(2)} LY · ${distLy.toFixed(1)} 年前` : `${distLy.toFixed(2)} LY · ${distLy.toFixed(1)} yr ago`);
      if (entry.metaEl.textContent !== meta) entry.metaEl.textContent = meta;
    }
  }

  update(view: SeatViewProjection | undefined, selected: string | undefined, currentSimTime: number): void {
    if (currentSimTime < this.authoritativeSimS - SIM_SECONDS_PER_YEAR * 0.05 || !view) {
      this.lastLiveSimS = currentSimTime;
    }
    this.currentSimTime = currentSimTime;
    this.authoritativeSimS = currentSimTime;
    this.simSyncedPerfMs = performance.now();
    this.simHalted = Boolean(view?.['extinction.report'].extinct);
    if (!this.liveClockEnabled || this.simHalted) {
      this.lastLiveSimS = currentSimTime;
    }
    if (view) {
      this.sky.setSeatContext(`${view.epoch_id}:${view.seat_id}:${view.civ_gen}`, this.renderer);
      const cid = view['self.telemetry'].core_node_id ?? 'A';
      const anchor = this.catalog.find(s => s.catalog_id === cid) ?? this.catalog[0];
      if (anchor) this.origin.fromArray(anchor.local_pos_vec3);
      this.detectArrivalEvents(view);
    }

    const selectionChanged = this.selected !== selected;
    this.view = view;
    this.selected = selected;

    if (selectionChanged && selected !== undefined) {
      const discovered = discoveredCatalogIds(view, this.catalog);
      this.selectedAtMs = performance.now();
      // Smooth inertial target glide toward selected star in bubble mode
      if (discovered.has(selected) && this.mode === 'bubble' && !this.reducedMotion && this.profile.animateEffects) {
        const item = this.catalog.find(s => s.catalog_id === selected);
        if (item) {
          const starPos = this.position(item);
          const desired = starPos.clone().multiplyScalar(0.45);
          this.focusGlide = {
            startMs: performance.now(),
            durationMs: 520,
            startTarget: this.controls.target.clone(),
            endTarget: desired,
          };
        }
      }
    }

    const nextSig = this.computeSceneSignature(view);
    if (selectionChanged || nextSig !== this.lastSceneSignature) {
      this.rebuild();
    } else if (this.mode !== 'system') {
      this.refreshLabelMeta();
    }
    this.updateExpeditionCraft(this.liveSimSeconds(performance.now()));
    if (this.mode === 'system') {
      this.updateSystemKinematics(this.liveSimSeconds(performance.now()));
    }
  }

  private clear(group: THREE.Group): void {
    for (const child of [...group.children]) {
      child.traverse(object => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(material => material.dispose());
        } else if (object instanceof THREE.Sprite) {
          object.material.dispose();
        }
      });
      group.remove(child);
    }
  }

  private line(points: THREE.Vector3[], tint: string, dashed = false, opacity = 1): THREE.Line {
    const material = dashed
      ? new THREE.LineDashedMaterial({ color: tint, dashSize: 0.14, gapSize: 0.14, transparent: opacity < 1, opacity })
      : new THREE.LineBasicMaterial({ color: tint, transparent: opacity < 1, opacity });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material);
    line.computeLineDistances();
    return line;
  }

  private arc(radius: number, startDeg: number, endDeg: number, steps: number, tint: string, dashed = false, opacity = 1): THREE.Line {
    const start = THREE.MathUtils.degToRad(startDeg);
    const span = THREE.MathUtils.degToRad(endDeg - startDeg);
    const points = Array.from({ length: steps + 1 }, (_, i) => new THREE.Vector3(Math.cos(start + span * i / steps) * radius, Math.sin(start + span * i / steps) * radius, 0));
    return this.line(points, tint, dashed, opacity);
  }

  /** Delicate 4-point optical diffraction spikes for bright catalog stars & cradle core */
  private diffractionSpikes(length: number, tint: string): THREE.Group {
    const group = new THREE.Group();
    const inner = length * 0.42;
    group.add(this.line([new THREE.Vector3(-length, 0, 0), new THREE.Vector3(length, 0, 0)], tint, false, 0.22));
    group.add(this.line([new THREE.Vector3(0, -length, 0), new THREE.Vector3(0, length, 0)], tint, false, 0.22));
    group.add(this.line([new THREE.Vector3(-inner, 0, 0), new THREE.Vector3(inner, 0, 0)], color.front, false, 0.34));
    group.add(this.line([new THREE.Vector3(0, -inner, 0), new THREE.Vector3(0, inner, 0)], color.front, false, 0.34));
    this.billboards.push(group);
    return group;
  }

  /** Computes info-age fade factor per §5.2: opacity = 1 - 0.55 * clamp(age / T_valid, 0, 1) */
  private reportFreshness(item: PublicCatalog[number], isCore: boolean): { opacity: number; expired: boolean; ageYr: number } {
    const rel = new THREE.Vector3(...item.local_pos_vec3).sub(this.origin);
    const distLy = rel.length();
    if (isCore) return { opacity: 1, expired: false, ageYr: 0 };
    const network = this.view?.['self.network'];
    const report = network?.nodes.find(n => n.node_id === item.catalog_id);
    if (!report) return { opacity: 1, expired: false, ageYr: distLy };

    const ageYr = Math.max(distLy, (this.currentSimTime - report.t_source_sim_s) / SIM_SECONDS_PER_YEAR);
    const link = network?.links.find(l =>
      (l.from_node_id === item.catalog_id || l.to_node_id === item.catalog_id));
    const validWindowYr = link
      ? Math.max(8, (link.valid_until_sim_s - report.t_source_sim_s) / SIM_SECONDS_PER_YEAR)
      : Math.max(12, distLy * 3.5);
    const expired = link ? link.valid_until_sim_s < this.currentSimTime : ageYr > validWindowYr;
    const ratio = Math.max(0, Math.min(1, ageYr / Math.max(1, validWindowYr)));
    return { opacity: 1 - 0.55 * ratio, expired, ageYr };
  }

  /**
   * Strict §5.2 certainty node glyph grammar with camera-facing billboarding,
   * info-age fading, and subtle celestial-scale motion.
   */
  private nodeRing(
    radius: number,
    status: string | undefined,
    requestStatus: string | undefined,
    isCore: boolean,
    isSelected: boolean,
    phase: number,
    ageOpacity: number,
    isExpired: boolean,
  ): THREE.Object3D | undefined {
    const group = new THREE.Group();
    let hasGlyph = false;

    if (status === 'confirmed') {
      hasGlyph = true;
      if (isExpired && !isCore) {
        const expiredRing = this.arc(radius, 0, 360, 64, color.ink3, true, Math.max(0.35, 0.72 * ageOpacity));
        group.add(expiredRing);
      } else {
        const innerRing = this.arc(radius, 0, 360, 64, color.self, false, (isCore ? 0.94 : 0.78) * ageOpacity);
        group.add(innerRing);
        this.animatedGlyphs.push({
          object: innerRing,
          pulseAmp: isCore ? 0.038 : 0.025,
          pulseSpeed: isCore ? 1.15 : 0.95,
          phase,
        });

        if (isCore) {
          const dial = new THREE.Group();
          const t0 = radius * 1.08, t1 = radius * 1.42;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            dial.add(this.line([new THREE.Vector3(dx * t0, dy * t0, 0), new THREE.Vector3(dx * t1, dy * t1, 0)], color.self, false, 0.78));
          }
          for (let q = 0; q < 4; q++) {
            dial.add(this.arc(radius * 1.24, q * 90 + 16, q * 90 + 74, 14, color.selfDim, false, 0.56));
          }
          group.add(dial);
          this.animatedGlyphs.push({ object: dial, rotSpeed: -0.22, phase });

          const outerHalo = this.arc(radius * 1.56, 0, 360, 64, color.selfDim, true, 0.30);
          group.add(outerHalo);
          this.animatedGlyphs.push({ object: outerHalo, rotSpeed: 0.09, phase: phase + 1.1 });

          const hy = -radius * 1.82;
          group.add(this.line([
            new THREE.Vector3(-radius * 0.95, hy, 0),
            new THREE.Vector3(radius * 0.95, hy, 0),
          ], color.selfDim, false, 0.68));
          group.add(this.line([
            new THREE.Vector3(0, hy, 0),
            new THREE.Vector3(0, hy + radius * 0.22, 0),
          ], color.self, false, 0.65));
        } else {
          const outerTicks = new THREE.Group();
          outerTicks.add(this.arc(radius * 1.24, 24, 156, 20, color.selfDim, false, 0.45 * ageOpacity));
          outerTicks.add(this.arc(radius * 1.24, 204, 336, 20, color.selfDim, false, 0.45 * ageOpacity));
          group.add(outerTicks);
          this.animatedGlyphs.push({ object: outerTicks, rotSpeed: 0.14, phase });
        }
      }
    } else if (status === 'detached_autonomous') {
      hasGlyph = true;
      const gapped = this.arc(radius, 35, 325, 52, isExpired ? color.ink3 : color.selfDim, isExpired, 0.85 * ageOpacity);
      group.add(gapped);
      this.animatedGlyphs.push({ object: gapped, rotSpeed: -0.07, phase });
    } else if (status === 'destroyed') {
      hasGlyph = true;
      for (let q = 0; q < 4; q++) group.add(this.arc(radius, q * 90 + 12.5, q * 90 + 77.5, 14, color.ink3, false, 0.75 * ageOpacity));
    } else if (requestStatus && requestStatus !== 'confirmed') {
      hasGlyph = true;
      const isTimeout = requestStatus === 'timeout';
      const pending = this.arc(radius, 0, 360, 64, isTimeout ? color.ink3 : color.self, true, isTimeout ? 0.65 : 0.85);
      group.add(pending);
      if (!isTimeout) {
        this.animatedGlyphs.push({
          object: pending,
          rotSpeed: 0.16,
          pulseAmp: 0.03,
          pulseSpeed: Math.PI * 0.5,
          phase,
          opacityMaterial: pending.material as THREE.Material,
          opacityBase: 0.78,
          opacityAmp: 0.16,
          opacitySpeed: Math.PI * 0.5,
        });
      }
    }

    if (isSelected) {
      const selR = hasGlyph ? radius * 1.52 : radius * 1.26;
      hasGlyph = true;
      const reticle = new THREE.Group();
      for (let q = 0; q < 4; q++) {
        reticle.add(this.arc(selR, q * 90 + 18, q * 90 + 72, 14, color.front, false, 0.82));
        const a = THREE.MathUtils.degToRad(q * 90 + 45);
        const ca = Math.cos(a), sa = Math.sin(a);
        reticle.add(this.line([
          new THREE.Vector3(ca * selR * 0.90, sa * selR * 0.90, 0),
          new THREE.Vector3(ca * selR * 1.18, sa * selR * 1.18, 0),
        ], color.self, false, 0.76));
      }
      group.add(reticle);
      this.animatedGlyphs.push({
        object: reticle,
        rotSpeed: 0.30,
        pulseAmp: 0.055,
        pulseSpeed: 2.0,
        phase: 0,
        settleStartMs: this.selectedAtMs,
      });

      const innerPulse = this.arc(selR * 0.78, 0, 360, 48, color.self, true, 0.36);
      group.add(innerPulse);
      this.animatedGlyphs.push({
        object: innerPulse,
        rotSpeed: -0.20,
        pulseAmp: 0.03,
        pulseSpeed: 2.0,
        phase: Math.PI,
        opacityMaterial: innerPulse.material as THREE.Material,
        opacityBase: 0.34,
        opacityAmp: 0.14,
        opacitySpeed: 2.0,
        settleStartMs: this.selectedAtMs,
      });
    }

    if (hasGlyph) {
      this.billboards.push(group);
      return group;
    }
    return undefined;
  }

  private addTransitPhoton(start: THREE.Vector3, end: THREE.Vector3, phaseOffset: number): void {
    const distLy = Math.max(0.25, start.distanceTo(end));
    const crests = Math.max(1, Math.min(4, Math.round(distLy)));
    for (let k = 0; k < crests; k++) {
      const dot = this.glowTexture
        ? new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.glowTexture, color: color.front, transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending,
        }))
        : new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), new THREE.MeshBasicMaterial({ color: color.front }));
      if (dot instanceof THREE.Sprite) dot.scale.setScalar(0.18);
      dot.position.copy(start);

      const tail = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([start.clone(), start.clone()]),
        new THREE.LineBasicMaterial({ color: color.front, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      this.route.add(tail, dot);
      this.transitPhotons.push({
        dot,
        tail,
        start: start.clone(),
        end: end.clone(),
        distLy,
        phase: (phaseOffset + k / crests) % 1,
      });
    }
  }

  private position(item: PublicCatalog[number]): THREE.Vector3 {
    const relative = new THREE.Vector3(...item.local_pos_vec3).sub(this.origin);
    return this.mode === 'celestial' ? relative.normalize().multiplyScalar(8) : relative;
  }

  private rebuildLabels(): void {
    this.labelLayer.replaceChildren();
    this.ringLabelLayer.replaceChildren();
    this.starLabels = [];
    this.ringLabels = [];

    if (this.mode === 'system') {
      this.rebuildSystemLabels();
      this.projectOverlayLabels();
      return;
    }

    const network = this.view?.['self.network'];
    const coreId = this.view?.['self.telemetry'].core_node_id ?? 'A';
    const discoveredIds = discoveredCatalogIds(this.view, this.catalog);
    const isZh = this.locale === 'zh-CN';

    for (const item of this.catalog) {
      if (!discoveredIds.has(item.catalog_id)) continue;
      const p = this.position(item);
      if (this.mode === 'celestial' && p.lengthSq() === 0) continue;
      const rel = new THREE.Vector3(...item.local_pos_vec3).sub(this.origin);
      const distLy = rel.length();
      const report = network?.nodes.find(n => n.node_id === item.catalog_id);
      const status = report?.last_confirmed_status;
      const isCore = item.catalog_id === coreId;
      const { opacity: ageOpacity, expired, ageYr } = this.reportFreshness(item, isCore);

      const el = document.createElement('div');
      el.className = 'star-label';
      if (status === 'confirmed') el.dataset.state = 'confirmed';
      if (this.selected === item.catalog_id) el.dataset.selected = 'true';
      if (this.hoveredId === item.catalog_id) el.dataset.hovered = 'true';
      if (expired && !isCore) el.dataset.expired = 'true';
      if (!isCore && report) el.style.opacity = ageOpacity.toFixed(2);

      let meta = '';
      if (isCore) {
        meta = isZh ? '摇篮' : 'CRADLE';
      } else if (report) {
        meta = isZh
          ? `${distLy.toFixed(2)} LY · ${ageYr.toFixed(1)} 年前`
          : `${distLy.toFixed(2)} LY · ${ageYr.toFixed(1)} yr ago`;
      } else {
        meta = isZh
          ? `${distLy.toFixed(2)} LY · ${distLy.toFixed(1)} 年前`
          : `${distLy.toFixed(2)} LY · ${distLy.toFixed(1)} yr ago`;
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'star-label-name';
      nameSpan.textContent = `${item.label} · ${item.spectral_type}`;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'star-label-meta';
      metaSpan.textContent = meta;
      el.append(nameSpan, metaSpan);

      this.labelLayer.append(el);
      this.starLabels.push({ id: item.catalog_id, el, metaEl: metaSpan, pos: p.clone() });
    }

    if (this.mode === 'bubble') {
      const angle = THREE.MathUtils.degToRad(32);
      for (const r of DISTANCE_RINGS) {
        const el = document.createElement('span');
        el.className = 'ring-label';
        el.textContent = `${Number.isInteger(r) ? r : r.toFixed(1)} LY`;
        this.ringLabelLayer.append(el);
        this.ringLabels.push({
          radius: r,
          el,
          pos: new THREE.Vector3(Math.cos(angle) * r, Math.sin(angle) * r, 0),
        });
      }
    }

    this.projectOverlayLabels();
  }

  private projectOverlayLabels(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;

    for (const entry of this.starLabels) {
      this.projVec.copy(entry.pos).project(this.camera);
      if (this.projVec.z > 1 || this.projVec.z < -1) {
        entry.el.style.visibility = 'hidden';
        continue;
      }
      const x = (this.projVec.x * 0.5 + 0.5) * w;
      const y = (-this.projVec.y * 0.5 + 0.5) * h;
      if (x < -40 || x > w + 40 || y < -20 || y > h + 20) {
        entry.el.style.visibility = 'hidden';
        continue;
      }
      entry.el.style.visibility = 'visible';
      const nearRight = x > w - 132;
      entry.el.classList.toggle('is-above', nearRight);
      entry.el.style.transform = nearRight
        ? `translate3d(${x.toFixed(1)}px, ${(y - 22).toFixed(1)}px, 0) translateX(-50%)`
        : `translate3d(${(x + 12).toFixed(1)}px, ${(y - 8).toFixed(1)}px, 0)`;
    }

    for (const entry of this.ringLabels) {
      this.projVec.copy(entry.pos).project(this.camera);
      if (this.projVec.z > 1 || this.projVec.z < -1) {
        entry.el.style.visibility = 'hidden';
        continue;
      }
      const x = (this.projVec.x * 0.5 + 0.5) * w;
      const y = (-this.projVec.y * 0.5 + 0.5) * h;
      if (x < 0 || x > w || y < 0 || y > h) {
        entry.el.style.visibility = 'hidden';
        continue;
      }
      entry.el.style.visibility = 'visible';
      entry.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }

    if (this.hoverMidpoint && !this.hoverTravelLabel.hidden) {
      this.projVec.copy(this.hoverMidpoint).project(this.camera);
      if (this.projVec.z > 1 || this.projVec.z < -1) {
        this.hoverTravelLabel.style.visibility = 'hidden';
      } else {
        const x = (this.projVec.x * 0.5 + 0.5) * w;
        const y = (-this.projVec.y * 0.5 + 0.5) * h;
        this.hoverTravelLabel.style.visibility = 'visible';
        this.hoverTravelLabel.style.transform = `translate3d(${x.toFixed(1)}px, ${(y - 14).toFixed(1)}px, 0) translateX(-50%)`;
      }
    }
  }

  private rebuildSystemLabels(): void {
    const focus = this.systemFocusStar;
    if (!focus) return;
    const isZh = this.locale === 'zh-CN';
    const coreId = this.view?.['self.telemetry'].core_node_id ?? 'A';
    const isCore = focus.catalog_id === coreId;

    // Host star center label
    const hostEl = document.createElement('div');
    hostEl.className = 'star-label';
    if (isCore) hostEl.dataset.state = 'confirmed';
    const hostName = document.createElement('span');
    hostName.className = 'star-label-name';
    hostName.textContent = `${focus.label} · ${focus.spectral_type}`;
    const hostMeta = document.createElement('span');
    hostMeta.className = 'star-label-meta';
    hostMeta.textContent = isCore
      ? (isZh ? '母恒星 · 0.00 AU' : 'HOST · 0.00 AU')
      : (isZh ? `${this.systemDelayLy.toFixed(2)} LY · 推迟系内视图` : `${this.systemDelayLy.toFixed(2)} LY · RETARDED`);
    hostEl.append(hostName, hostMeta);
    this.labelLayer.append(hostEl);
    this.starLabels.push({ id: focus.catalog_id, el: hostEl, metaEl: hostMeta, pos: new THREE.Vector3(0, 0, 0) });

    // Planet orbital labels (bound dynamically to Keplerian worldPos)
    this.systemPlanets.forEach((planet, idx) => {
      const el = document.createElement('div');
      el.className = 'star-label';
      if (planet.settled) el.dataset.state = 'confirmed';
      else el.style.opacity = '0.62';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'star-label-name';
      nameSpan.textContent = planet.settled
        ? (isZh ? `栖居世界 W${idx + 1}` : `World W${idx + 1}`)
        : (isZh ? `伴星天体 P${idx + 1}` : `Planet P${idx + 1}`);
      const metaSpan = document.createElement('span');
      metaSpan.className = 'star-label-meta';
      metaSpan.textContent = `${planet.radiusAu.toFixed(2)} AU · P=${planet.periodYr.toFixed(2)} yr`;
      el.append(nameSpan, metaSpan);
      this.labelLayer.append(el);
      const entry: StarLabelEntry = { id: `${focus.catalog_id}:W${idx + 1}`, el, metaEl: metaSpan, pos: planet.worldPos.clone() };
      planet.labelEntry = entry;
      this.starLabels.push(entry);
    });

    // AU radial reference ring labels
    const angle = THREE.MathUtils.degToRad(28);
    for (const au of SYSTEM_AU_RINGS) {
      const r = auToScene(au);
      const el = document.createElement('span');
      el.className = 'ring-label';
      el.textContent = `${au} AU`;
      this.ringLabelLayer.append(el);
      this.ringLabels.push({
        radius: r,
        el,
        pos: new THREE.Vector3(Math.cos(angle) * r, Math.sin(angle) * r, 0),
      });
    }
  }

  private rebuildSystem(): void {
    const tel = this.view?.['self.telemetry'];
    const network = this.view?.['self.network'];
    const coreId = tel?.core_node_id ?? 'A';
    const discoveredIds = discoveredCatalogIds(this.view, this.catalog);
    const coreStar = this.catalog.find(s => s.catalog_id === coreId) ?? this.catalog[0];
    const focus =
      (this.selected && discoveredIds.has(this.selected)
        ? this.catalog.find(s => s.catalog_id === this.selected)
        : undefined) ?? coreStar;

    this.systemFocusStar = focus;
    this.systemPlanets = [];
    this.systemSwarms = [];
    if (!focus) return;

    const isCore = focus.catalog_id === coreId;
    this.systemDelayLy = !isCore && coreStar
      ? Math.hypot(
        focus.local_pos_vec3[0] - coreStar.local_pos_vec3[0],
        focus.local_pos_vec3[1] - coreStar.local_pos_vec3[1],
        focus.local_pos_vec3[2] - coreStar.local_pos_vec3[2],
      )
      : 0;

    const massSolar = stellarMass(focus.spectral_type);
    const lumMult = isCore ? (tel?.sector?.stellar_evolution?.luminosity_multiplier ?? 1) : 1;
    const lumSolar = stellarLuminosity(focus.spectral_type) * lumMult;
    const minOrbitAu = orbitalThermalBounds(1, focus.spectral_type).min_orbit_au;
    const hzInAu = 0.95 * Math.sqrt(lumSolar);
    const hzOutAu = 1.37 * Math.sqrt(lumSolar);

    // 1. Ecliptic AU reference grid, 1200 K thermal floor, and Kopparapu habitable zone annulus
    const ringOpacities = [0.34, 0.28, 0.36, 0.22, 0.14] as const;
    SYSTEM_AU_RINGS.forEach((au, idx) => {
      const r = auToScene(au);
      const pts = Array.from({ length: 97 }, (_, i) =>
        new THREE.Vector3(Math.cos((i / 96) * Math.PI * 2) * r, Math.sin((i / 96) * Math.PI * 2) * r, 0));
      this.grid.add(this.line(pts, color.rule, false, ringOpacities[idx] ?? 0.18));
    });
    const maxR = auToScene(5.2);
    this.grid.add(this.line([new THREE.Vector3(-maxR, 0, 0), new THREE.Vector3(maxR, 0, 0)], color.rule, false, 0.13));
    this.grid.add(this.line([new THREE.Vector3(0, -maxR, 0), new THREE.Vector3(0, maxR, 0)], color.rule, false, 0.13));

    const thermalR = auToScene(minOrbitAu);
    this.grid.add(this.arc(thermalR, 0, 360, 80, color.thermal, true, 0.42));

    if (hzOutAu >= 0.05 && hzInAu <= 10) {
      const inR = auToScene(Math.max(0.05, hzInAu));
      const outR = auToScene(Math.min(10, hzOutAu));
      this.grid.add(this.arc(inR, 0, 360, 96, color.selfDim, true, 0.34));
      this.grid.add(this.arc(outR, 0, 360, 96, color.selfDim, true, 0.34));
      const hzBand = new THREE.Mesh(
        new THREE.RingGeometry(inR, outR, 96),
        new THREE.MeshBasicMaterial({
          color: color.self,
          transparent: true,
          opacity: 0.045,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      this.grid.add(hzBand);
    }

    // 2. Central Host Star sphere + coronal PSF glow + diffraction spikes
    const starTint = color.star[focus.spectral_type];
    const starRadii: Record<PublicCatalog[number]['spectral_type'], number> = {
      O: 0.25, B: 0.22, A: 0.19, F: 0.17, G: 0.155, K: 0.14, M: 0.125,
    };
    const starR = starRadii[focus.spectral_type];
    const starMesh = new THREE.Mesh(
      new THREE.SphereGeometry(starR, Math.max(16, this.profile.sphereSegments * 2), Math.max(12, this.profile.sphereSegments)),
      new THREE.MeshBasicMaterial({ color: starTint }),
    );
    starMesh.userData.catalogId = focus.catalog_id;
    this.stars.add(starMesh);

    if (this.glowTexture) {
      for (const [scale, opacity] of [[starR * 7.5, 0.52], [starR * 15, 0.2]] as const) {
        const corona = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.glowTexture, color: starTint, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        corona.scale.setScalar(scale);
        this.stars.add(corona);
      }
    }
    this.stars.add(this.diffractionSpikes(starR * 3.2, starTint));

    // 3. Outer interstellar compass rim (clickable bearings to discovered neighbor stars)
    const compassR = 8.4;
    this.grid.add(this.arc(compassR, 0, 360, 128, color.rule, true, 0.22));
    for (const item of this.catalog) {
      if (item.catalog_id === focus.catalog_id || !discoveredIds.has(item.catalog_id)) continue;
      const dx = item.local_pos_vec3[0] - focus.local_pos_vec3[0];
      const dy = item.local_pos_vec3[1] - focus.local_pos_vec3[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) continue;
      const rimPos = new THREE.Vector3((dx / len) * compassR, (dy / len) * compassR, 0);
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(0.038, 8, 6),
        new THREE.MeshBasicMaterial({ color: color.star[item.spectral_type] }),
      );
      marker.position.copy(rimPos);
      marker.userData.catalogId = item.catalog_id;
      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 8, 6),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.copy(rimPos);
      hit.userData.catalogId = item.catalog_id;
      this.stars.add(marker, hit);
    }

    // 4. Keplerian Planetary Architecture (shown on core & established colonies; zero leak on unvisited stars)
    const report = network?.nodes.find(n => n.node_id === focus.catalog_id);
    const isEstablished =
      isCore ||
      report?.last_confirmed_status === 'confirmed' ||
      report?.last_confirmed_status === 'detached_autonomous';
    const settledCount = isCore ? (tel?.n_worlds ?? 1) : isEstablished ? 1 : 0;

    if (isEstablished) {
      const rng = { s: hashStr32(`intra-system-v1:${focus.catalog_id}:${focus.spectral_type}`) };
      const hzScale = Math.max(0.16, Math.min(4.2, Math.sqrt(lumSolar)));
      const orbitAus = [
        Math.max(minOrbitAu * 1.15, 1.0 * hzScale),
        Math.max(minOrbitAu * 1.35, (1.34 + 0.2 * nextRand(rng)) * hzScale),
        Math.max(minOrbitAu * 1.08, (0.56 + 0.16 * nextRand(rng)) * hzScale),
        Math.max(minOrbitAu * 1.8, (2.4 + 0.85 * nextRand(rng)) * hzScale),
      ];

      orbitAus.forEach((au, idx) => {
        const settled = idx < settledCount;
        const rScene = auToScene(au);
        const periodYr = Math.sqrt((au ** 3) / massSolar);
        const phase0Rad = nextRand(rng) * Math.PI * 2;
        const inclRad = idx === 0 ? 0 : THREE.MathUtils.degToRad((nextRand(rng) - 0.5) * 4.8);
        const nodeRad = nextRand(rng) * Math.PI * 2;

        const frame = new THREE.Group();
        frame.rotation.z = nodeRad;
        frame.rotation.x = inclRad;
        frame.updateMatrixWorld(true);

        const track = this.arc(rScene, 0, 360, 96, settled ? color.selfDim : color.rule, !settled, settled ? 0.45 : 0.24);
        const wake = this.arc(rScene, -54, 0, 24, settled ? color.self : color.ink3, false, settled ? 0.82 : 0.35);

        const bodyGroup = new THREE.Group();
        const planetMesh = new THREE.Mesh(
          new THREE.SphereGeometry(settled ? 0.056 : 0.036, 12, 8),
          new THREE.MeshBasicMaterial({ color: settled ? color.self : color.ink2 }),
        );
        bodyGroup.add(planetMesh);
        if (settled) {
          const haloRing = this.arc(0.11, 0, 360, 32, color.front, false, 0.78);
          this.billboards.push(haloRing);
          bodyGroup.add(haloRing);
        }

        frame.add(track, wake, bodyGroup);
        this.route.add(frame);
        this.systemPlanets.push({
          frame,
          body: bodyGroup,
          wake,
          radiusScene: rScene,
          radiusAu: au,
          periodYr,
          phase0Rad,
          settled,
          worldPos: new THREE.Vector3(),
        });
      });
    }

    // 5. 3D Dyson Swarm Batches (exact orthonormal frame & Keplerian phase matching dyson.ts photometry)
    const hostBatches = (this.view?.['self.dyson']?.batches ?? []).filter(b => b.host === focus.catalog_id);
    for (const batch of hostBatches) {
      const p = batch.plan;
      const rScene = auToScene(p.radius_au);
      const periodYr = orbitalPeriod(p, batch.spectral_type);
      const pole = dysonAxisVec(p.pole_lon, p.pole_lat).normalize();
      const along = dysonAxisVec(p.pole_lon + 90, 0).normalize();
      const across = dysonAxisVec(p.pole_lon + 180, 90 - p.pole_lat).normalize();
      const basisMat = new THREE.Matrix4().makeBasis(along, across, pole);

      const frame = new THREE.Group();
      frame.quaternion.setFromRotationMatrix(basisMat);
      frame.add(this.arc(rScene, 0, 360, 96, color.thermal, true, 0.26));

      const rotor = new THREE.Group();
      const addCollectorCluster = (centerDeg: number, halfSpanDeg: number, nodes: number) => {
        rotor.add(this.arc(rScene, centerDeg - halfSpanDeg, centerDeg + halfSpanDeg, 28, color.front, false, 0.88));
        rotor.add(this.arc(rScene * 1.028, centerDeg - halfSpanDeg * 0.65, centerDeg + halfSpanDeg * 0.65, 20, color.thermal, false, 0.56));
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i < nodes; i++) {
          const deg = nodes === 1 ? centerDeg : centerDeg - halfSpanDeg * 0.85 + (2 * halfSpanDeg * 0.85 * i) / (nodes - 1);
          const rad = THREE.MathUtils.degToRad(deg);
          pts.push(new THREE.Vector3(Math.cos(rad) * rScene, Math.sin(rad) * rScene, 0));
        }
        const collectorDots = new THREE.Points(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.PointsMaterial({
            color: color.front,
            size: 0.075,
            ...(this.glowTexture ? { map: this.glowTexture, blending: THREE.AdditiveBlending } : {}),
            transparent: true,
            opacity: 0.92,
            depthWrite: false,
          }),
        );
        rotor.add(collectorDots);
      };

      if (p.layout === 'ring') {
        rotor.add(this.arc(rScene, 0, 360, 96, color.front, false, 0.72));
        rotor.add(this.arc(rScene * 1.024, 0, 360, 96, color.thermal, true, 0.44));
        const ringPts = Array.from({ length: 24 }, (_, i) => {
          const a = (i / 24) * Math.PI * 2;
          return new THREE.Vector3(Math.cos(a) * rScene, Math.sin(a) * rScene, 0);
        });
        rotor.add(
          new THREE.Points(
            new THREE.BufferGeometry().setFromPoints(ringPts),
            new THREE.PointsMaterial({
              color: color.front,
              size: 0.065,
              ...(this.glowTexture ? { map: this.glowTexture, blending: THREE.AdditiveBlending } : {}),
              transparent: true,
              opacity: 0.88,
              depthWrite: false,
            }),
          ),
        );
      } else if (p.layout === 'clump') {
        addCollectorCluster(0, 43.2, 9);
      } else {
        addCollectorCluster(0, 43.2, 9);
        addCollectorCluster(180, 43.2, 9);
      }

      frame.add(rotor);
      this.route.add(frame);

      // Directional thermal radiator exhaust vector
      const ventDir = dysonAxisVec(p.vent_lon, p.vent_lat).normalize();
      this.route.add(
        this.line(
          [ventDir.clone().multiplyScalar(rScene * 0.88), ventDir.clone().multiplyScalar(rScene * 1.16)],
          color.thermal,
          true,
          0.36,
        ),
      );

      this.systemSwarms.push({ frame, rotor, batch, periodYr });
    }
  }

  private rebuild(): void {
    this.clear(this.stars);
    this.clear(this.route);
    this.clear(this.grid);
    this.billboards = [];
    this.animatedGlyphs = [];
    this.transitPhotons = [];
    this.systemPlanets = [];
    this.systemSwarms = [];
    this.systemFocusStar = undefined;

    if (this.mode === 'system') {
      this.rebuildSystem();
      this.rebuildLabels();
      this.updateSystemKinematics(this.liveSimSeconds(performance.now()));
      for (const board of this.billboards) {
        board.quaternion.copy(this.camera.quaternion);
      }
      this.rebuildHoverPreview();
      this.lastSceneSignature = this.computeSceneSignature(this.view);
      return;
    }
    const network = this.view?.['self.network'];
    const coreId = this.view?.['self.telemetry'].core_node_id ?? 'A';
    const discoveredIds = discoveredCatalogIds(this.view, this.catalog);

    let starIndex = 0;
    for (const item of this.catalog) {
      const phase = starIndex++ * 1.37;
      const p = this.position(item);
      if (this.mode === 'celestial' && p.lengthSq() === 0) continue;

      // Undiscovered neighbor stars remain as faint, unlabeled, unselectable background pinpoints
      // until the civilization upgrades its observatory or completes surveys.
      if (!discoveredIds.has(item.catalog_id)) {
        const dimCore = new THREE.Mesh(
          new THREE.SphereGeometry(this.mode === 'celestial' ? 0.018 : 0.013, 6, 4),
          new THREE.MeshBasicMaterial({ color: color.ink3, transparent: true, opacity: 0.42 }),
        );
        dimCore.position.copy(p);
        this.stars.add(dimCore);

        if (this.glowTexture) {
          const dimGlow = new THREE.Sprite(new THREE.SpriteMaterial({
            map: this.glowTexture, color: color.ink3, transparent: true, opacity: 0.14, depthWrite: false, blending: THREE.AdditiveBlending,
          }));
          dimGlow.position.copy(p);
          dimGlow.scale.setScalar(this.mode === 'celestial' ? 0.24 : 0.16);
          this.stars.add(dimGlow);
        }
        continue;
      }

      const report = network?.nodes.find(n => n.node_id === item.catalog_id);
      const request = network?.pending_frontier_requests.filter(r => r.target_node_id === item.catalog_id).at(-1);
      const status = report?.last_confirmed_status;
      const isCore = item.catalog_id === coreId;
      const confirmed = status === 'confirmed';
      const tint = confirmed ? color.self : status === 'destroyed' ? color.ink3 : color.star[item.spectral_type];
      const { opacity: ageOpacity, expired } = this.reportFreshness(item, isCore);

      // Fine pinpoint stellar core so stars read as crisp optical points
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(this.mode === 'celestial' ? 0.030 : 0.021, this.profile.sphereSegments, Math.max(6, this.profile.sphereSegments / 2)),
        new THREE.MeshBasicMaterial({ color: tint }),
      );
      mesh.position.copy(p);
      mesh.userData.catalogId = item.catalog_id;
      this.stars.add(mesh);

      // Larger invisible hit sphere so clicking/hovering catalog stars remains effortless
      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(this.mode === 'celestial' ? 0.28 : 0.24, 8, 6),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitMesh.position.copy(p);
      hitMesh.userData.catalogId = item.catalog_id;
      this.stars.add(hitMesh);

      // Soft multi-layer spectral halo surrounding the pinpoint core (no vacuum twinkling!)
      const isHovered = this.hoveredId === item.catalog_id;
      for (let layer = 0; layer < this.profile.glowLayers; layer++) {
        const opacity = layer === 0 ? 0.44 : 0.17;
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.glowTexture!, color: tint, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        glow.position.copy(p);
        const baseScale = (this.mode === 'celestial' ? 0.50 : 0.34) * (layer === 0 ? 1.0 : 1.85);
        glow.scale.setScalar(baseScale * (isHovered ? 1.15 : 1.0));
        glow.userData.baseOpacity = opacity;
        glow.userData.baseScale = baseScale;
        glow.userData.catalogId = item.catalog_id;
        this.stars.add(glow);
      }

      // 4-point subtle optical diffraction spikes on brightest catalog stars & cradle core
      if (isCore || BRIGHT_SPECTRAL.has(item.spectral_type)) {
        const spikes = this.diffractionSpikes(this.mode === 'celestial' ? 0.34 : 0.22, tint);
        spikes.position.copy(p);
        this.stars.add(spikes);
      }

      const ring = this.nodeRing(0.17, status, request?.status, isCore, this.selected === item.catalog_id, phase, ageOpacity, expired);
      if (ring) {
        ring.position.copy(p);
        this.stars.add(ring);
      }

      // Depth drop line to reference plane z=0 (§6.2)
      if (this.mode === 'bubble' && Math.abs(p.z) > 0.05) {
        this.grid.add(this.line([p.clone(), new THREE.Vector3(p.x, p.y, 0)], color.rule, false, 0.45));
      }
    }

    if (this.mode === 'bubble') {
      const ringOpacities = [0.42, 0.30, 0.20, 0.12] as const;
      DISTANCE_RINGS.forEach((r, idx) => {
        const points = Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.cos(i / 96 * Math.PI * 2) * r, Math.sin(i / 96 * Math.PI * 2) * r, 0));
        this.grid.add(this.line(points, color.rule, false, ringOpacities[idx] ?? 0.15));
      });
      this.grid.add(this.line([new THREE.Vector3(-6, 0, 0), new THREE.Vector3(6, 0, 0)], color.rule, false, 0.14));
      this.grid.add(this.line([new THREE.Vector3(0, -6, 0), new THREE.Vector3(0, 6, 0)], color.rule, false, 0.14));

      if (this.showDissipation) {
        this.grid.add(this.arc(6.6, 0, 360, 96, color.ink3, true, 0.45));
      }
      const activeIds = new Set(network?.nodes.filter(node => node.last_confirmed_status === 'confirmed').map(node => node.node_id));
      let photonIdx = 0;
      for (const link of network?.links ?? []) {
        if (!link.available || !activeIds.has(link.from_node_id) || !activeIds.has(link.to_node_id)) continue;
        const a = this.catalog.find(s => s.catalog_id === link.from_node_id);
        const b = this.catalog.find(s => s.catalog_id === link.to_node_id);
        if (!a || !b) continue;
        const isExpired = link.valid_until_sim_s < (this.view?.t_sim_s ?? 0);
        this.route.add(this.line([this.position(a), this.position(b)], isExpired ? color.ink3 : color.selfDim, isExpired, isExpired ? 0.45 : 0.85));
      }
      for (const req of network?.pending_frontier_requests ?? []) {
        if (req.status !== 'pending') continue;
        const target = this.catalog.find(s => s.catalog_id === req.target_node_id);
        if (!target) continue;
        const p = this.position(target);
        this.route.add(this.line([new THREE.Vector3(0, 0, 0), p], color.self, true, 0.45));
        this.addTransitPhoton(new THREE.Vector3(0, 0, 0), p, (photonIdx++ * 0.37) % 1);
      }
      for (const exp of network?.active_expeditions ?? []) {
        if (exp.status !== 'in_flight') continue;
        const start = new THREE.Vector3(...exp.origin_local_pos_vec3).sub(this.origin);
        const end = new THREE.Vector3(...exp.target_local_pos_vec3).sub(this.origin);
        this.route.add(this.line([start, end], color.self, true, 0.55));
        this.addTransitPhoton(start, end, (photonIdx++ * 0.29) % 1);
        const craft = new THREE.Mesh(new THREE.OctahedronGeometry(0.08), new THREE.MeshBasicMaterial({ color: color.front }));
        craft.userData.expedition = exp;
        if (this.profile.trailParticles) {
          const direction = end.clone().sub(start).normalize();
          const points = Array.from({ length: this.profile.trailParticles }, (_, index) => direction.clone().multiplyScalar(-0.03 * (index + 1)));
          const trail = new THREE.Points(
            new THREE.BufferGeometry().setFromPoints(points),
            new THREE.PointsMaterial({ color: color.front, size: 0.045, map: this.glowTexture, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }),
          );
          craft.add(trail);
        }
        this.route.add(craft);
      }
      this.rebuildCausalShells();
    } else {
      this.clear(this.causalShellGroup);
      this.causalEventShells = [];
      const point = (longitude: number, latitude: number) => {
        const theta = THREE.MathUtils.degToRad(longitude), phi = THREE.MathUtils.degToRad(latitude);
        return new THREE.Vector3(9 * Math.cos(phi) * Math.cos(theta), 9 * Math.cos(phi) * Math.sin(theta), 9 * Math.sin(phi));
      };
      const addGridLine = (points: THREE.Vector3[], major = false) => {
        const line = this.line(points, color.ink2, false, major ? 0.18 : 0.09);
        this.grid.add(line);
      };
      for (let phi = -90 + this.gridStep; phi < 90; phi += this.gridStep) {
        addGridLine(Array.from({ length: 721 }, (_, i) => point(i / 2, phi)), phi === 0);
      }
      for (let theta = 0; theta < 360; theta += this.gridStep) {
        addGridLine(Array.from({ length: 361 }, (_, i) => point(theta, -90 + i / 2)));
      }
      for (let theta = 0; theta < 360; theta += this.gridStep) {
        addGridLine([point(theta, -0.4), point(theta, 0.4)], true);
      }
    }

    for (const wf of this.view?.['lightcone.wavefronts'] ?? []) {
      const tint = wf.messenger_class === 'gw' ? color.gw : wf.messenger_class === 'neutrino' ? color.neutrino : wf.kind === 'bearing' ? color.front : wf.kind === 'ranged' ? color.thermal : color.selfDim;
      if (wf.kind === 'bearing') {
        const dir = new THREE.Vector3(...wf.local_dir_vec3).normalize();
        const far = this.mode === 'celestial' ? 8 : 6.5;
        this.route.add(this.line([new THREE.Vector3(0, 0, 0), dir.multiplyScalar(far)], tint, true, 0.7));
      } else if (wf.kind === 'ranged') {
        const rel = new THREE.Vector3(...wf.local_pos_vec3).sub(this.origin);
        const pos = this.mode === 'celestial' ? rel.normalize().multiplyScalar(8) : rel.length() > 6.5 ? rel.normalize().multiplyScalar(6.5) : rel;
        const r = this.mode === 'celestial' ? 0.22 : 0.17;
        const board = new THREE.Group();
        board.position.copy(pos);
        const dial = new THREE.Group();
        dial.add(this.arc(r, 0, 360, 32, tint, false, 0.85));
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          dial.add(this.line([new THREE.Vector3(dx * r * 0.72, dy * r * 0.72, 0), new THREE.Vector3(dx * r * 1.25, dy * r * 1.25, 0)], tint, false, 0.75));
        }
        board.add(dial);
        this.billboards.push(board);
        this.animatedGlyphs.push({ object: dial, rotSpeed: -0.24, pulseAmp: 0.045, pulseSpeed: 1.6, phase: pos.length() });
        this.route.add(board);
      } else {
        const dir = new THREE.Vector3(...wf.coarse_dir_vec3).normalize();
        const pos = dir.multiplyScalar(this.mode === 'celestial' ? 8 : 5.8);
        const radius = Math.min(1.2, Math.max(0.22, Math.tan(Math.min(1.1, wf.dir_sigma_rad)) * (this.mode === 'celestial' ? 4 : 2.5)));
        const board = new THREE.Group();
        board.position.copy(pos);
        const cone = this.arc(radius, 0, 360, 48, tint, true, 0.55);
        board.add(cone);
        this.billboards.push(board);
        this.animatedGlyphs.push({
          object: cone,
          rotSpeed: 0.08,
          phase: pos.x + pos.y,
          opacityMaterial: cone.material as THREE.Material,
          opacityBase: 0.48,
          opacityAmp: 0.12,
          opacitySpeed: 1.1,
        });
        this.route.add(board);
      }
    }

    // Orient all billboarded icons immediately before the first frame paints
    for (const board of this.billboards) {
      board.quaternion.copy(this.camera.quaternion);
    }

    this.rebuildLabels();
    this.rebuildHoverPreview();
    this.lastSceneSignature = this.computeSceneSignature(this.view);
  }
}
