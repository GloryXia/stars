<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { isQualityPreference, type QualityPreference, type QualityTier } from '@stars/client-core';
import type { PublicCatalog, SeatViewProjection } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import { Presentation, type MapMode, type ObservatoryEvent } from './presentation.js';

const props = withDefaults(defineProps<{
  catalog: PublicCatalog;
  view?: SeatViewProjection;
  selected?: string;
  nowSim: number;
  liveClock?: boolean;
  stargaze?: boolean;
  reducedMotion?: boolean;
  warpEntry?: boolean;
  locale?: Locale;
  t: (key: TranslationKey) => string;
}>(), {
  liveClock: true,
});

const mode = defineModel<MapMode>('mode', { default: 'bubble' });
const dissRing = defineModel<boolean>('dissRing', { default: true });
const quality = defineModel<QualityPreference>('quality', { default: 'auto' });

const emit = defineEmits<{
  select: [id: string];
  graphicsState: [state: { graphics: boolean; tier: QualityTier; status: TranslationKey }];
  observatoryEvent: [event: ObservatoryEvent];
}>();

try {
  const saved = localStorage.getItem('stars.quality');
  if (isQualityPreference(saved)) quality.value = saved;
} catch { /* Storage is optional. */ }

const host = useTemplateRef<HTMLDivElement>('host');
const graphics = ref(false);
const tier = ref<QualityTier>('standard');
const status = ref<TranslationKey>('graphicsLoading');
const hasInteracted = ref(false);
const layersOpen = ref(false);
let presentation: Presentation | undefined;

// SDI thermal film grain opacity: grain = 0.02 + 0.06 * smoothstep(0.38, 1.0, SDI)
const grainOpacity = computed(() => {
  const sdi = (props.view?.['self.telemetry']?.sdi_total ?? 0) / 100;
  const x = Math.max(0, Math.min(1, (sdi - 0.38) / (1.0 - 0.38)));
  const smooth = x * x * (3 - 2 * x);
  return (0.02 + 0.06 * smooth).toFixed(4);
});

function syncGraphicsState() {
  emit('graphicsState', { graphics: graphics.value, tier: tier.value, status: status.value });
}

function applyQuality() {
  void presentation?.configure(quality.value);
}

function zoom(multiplier: number) {
  hasInteracted.value = true;
  presentation?.zoom(multiplier);
}

defineExpose({ zoom, retry: applyQuality });

onMounted(() => {
  presentation = new Presentation(host.value!, id => emit('select', id), () => {
    if (!presentation) return;
    graphics.value = presentation.graphics;
    tier.value = presentation.qualityTier;
    status.value = presentation.statusKey;
    syncGraphicsState();
  }, () => {
    hasInteracted.value = true;
  }, event => {
    emit('observatoryEvent', event);
  });
  presentation.setReducedMotion(Boolean(props.reducedMotion));
  presentation.setLiveClock(props.liveClock);
  presentation.setLocale(props.locale ?? 'zh-CN');
  presentation.setMode(mode.value);
  presentation.setDissipationRing(dissRing.value);
  presentation.setCatalog(props.catalog);
  presentation.update(props.view, props.selected, props.nowSim);
  if (props.warpEntry) presentation.triggerWarpEntry();
  applyQuality();
});

watch(quality, value => {
  try { localStorage.setItem('stars.quality', value); } catch { /* Storage is optional. */ }
  applyQuality();
});
watch(() => props.reducedMotion, value => {
  if (value !== undefined) presentation?.setReducedMotion(value);
});
watch(() => props.liveClock, value => {
  presentation?.setLiveClock(value);
});
watch(() => props.locale, value => { if (value) presentation?.setLocale(value); });
watch(mode, value => presentation?.setMode(value));
watch(dissRing, value => presentation?.setDissipationRing(value));
watch(() => props.catalog, value => presentation?.setCatalog(value));
watch(() => [props.view, props.selected, props.nowSim] as const,
  ([view, selected, nowSim]) => presentation?.update(view, selected, nowSim));
onBeforeUnmount(() => {
  presentation?.dispose();
  presentation = undefined;
});
</script>

<template>
  <section class="observatory-stage" aria-label="Observatory"
    :data-quality="tier" :data-presentation="graphics ? 'graphics' : 'unavailable'">
    <div id="map" ref="host"></div>

    <!-- SDI Thermal Film Grain Overlay (subtle noise scaling smoothly with SDI >= 38%) -->
    <div class="sdi-grain" :style="{ opacity: grainOpacity }" aria-hidden="true"></div>

    <!-- Celestial Sphere Center Reticle & Telescope FOV Frame -->
    <div v-if="mode === 'celestial' && !stargaze" class="celestial-reticle" aria-hidden="true">
      <svg viewBox="0 0 220 220" width="220" height="220" fill="none">
        <path d="M24 44 V24 H44" stroke="currentColor" stroke-width="1" stroke-opacity="0.32"/>
        <path d="M176 24 H196 V44" stroke="currentColor" stroke-width="1" stroke-opacity="0.32"/>
        <path d="M24 176 V196 H44" stroke="currentColor" stroke-width="1" stroke-opacity="0.32"/>
        <path d="M196 176 V196 H176" stroke="currentColor" stroke-width="1" stroke-opacity="0.32"/>
        <circle cx="110" cy="110" r="22" stroke="currentColor" stroke-width="0.9" stroke-opacity="0.22" stroke-dasharray="2 4"/>
        <line x1="110" y1="76" x2="110" y2="96" stroke="currentColor" stroke-width="1" stroke-opacity="0.42"/>
        <line x1="110" y1="124" x2="110" y2="144" stroke="currentColor" stroke-width="1" stroke-opacity="0.42"/>
        <line x1="76" y1="110" x2="96" y2="110" stroke="currentColor" stroke-width="1" stroke-opacity="0.42"/>
        <line x1="124" y1="110" x2="144" y2="110" stroke="currentColor" stroke-width="1" stroke-opacity="0.42"/>
        <circle cx="110" cy="110" r="1.5" fill="currentColor" fill-opacity="0.45"/>
      </svg>
    </div>

    <div v-if="status === 'graphicsUnavailable'" class="graphics-fallback">
      <p id="renderer-status" role="status">{{ t(status) }}</p>
      <button id="retry-graphics" type="button" @click="applyQuality">{{ t('retryGraphics') }}</button>
    </div>

    <div v-if="!stargaze" class="viewport-footer">
      <p id="map-hint" class="viewport-hint" :class="{ 'is-faded': hasInteracted }">
        <span>{{ t(mode === 'bubble' ? 'mapHint' : mode === 'system' ? 'systemHint' : 'skyHint') }}</span>
      </p>

      <div class="viewport-tools">
        <div v-if="mode === 'bubble'" class="layers-anchor">
          <Transition name="panel-pop">
            <div v-if="layersOpen" class="layers-popover" role="dialog" :aria-label="t('layers')">
              <button id="toggle-diss-ring" type="button" role="switch" class="layer-switch"
                :aria-checked="dissRing" @click="dissRing = !dissRing">
                <span>{{ t('toggleDissRing') }}</span>
                <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
              </button>
            </div>
          </Transition>
          <button type="button" class="tool-btn layers-btn" :aria-expanded="layersOpen" :title="t('layers')"
            @click="layersOpen = !layersOpen">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
              <polygon points="8 2 14.5 5.5 8 9 1.5 5.5"/>
              <polyline points="1.5 8.5 8 12 14.5 8.5"/>
              <polyline points="1.5 11.5 8 15 14.5 11.5"/>
            </svg>
            <span class="layers-btn-label">{{ t('layers') }}</span>
          </button>
        </div>

        <div class="zoom">
          <button id="zoom-out" type="button" class="tool-btn" :aria-label="t('zoomOut')" :disabled="!graphics" @click="zoom(1.25)">−</button>
          <button id="zoom-in" type="button" class="tool-btn" :aria-label="t('zoomIn')" :disabled="!graphics" @click="zoom(0.8)">+</button>
        </div>
      </div>
    </div>
  </section>
</template>
