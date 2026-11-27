<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { isQualityPreference, type QualityPreference, type QualityTier } from '@stars/client-core';
import type { PublicCatalog, SeatViewProjection } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';
import { Presentation, type MapMode } from './presentation.js';

const props = defineProps<{
  catalog: PublicCatalog;
  view?: SeatViewProjection;
  selected?: string;
  nowSim: number;
  stargaze?: boolean;
  t: (key: TranslationKey) => string;
}>();

const mode = defineModel<MapMode>('mode', { default: 'bubble' });
const dissRing = defineModel<boolean>('dissRing', { default: true });
const quality = defineModel<QualityPreference>('quality', { default: 'auto' });

const emit = defineEmits<{
  select: [id: string];
  graphicsState: [state: { graphics: boolean; tier: QualityTier; status: TranslationKey }];
}>();

try {
  const saved = localStorage.getItem('stars.quality');
  if (isQualityPreference(saved)) quality.value = saved;
} catch { /* Storage is optional. */ }

const host = useTemplateRef<HTMLDivElement>('host');
const graphics = ref(false);
const tier = ref<QualityTier>('standard');
const status = ref<TranslationKey>('graphicsLoading');
let presentation: Presentation | undefined;

function syncGraphicsState() {
  emit('graphicsState', { graphics: graphics.value, tier: tier.value, status: status.value });
}

function applyQuality() {
  void presentation?.configure(quality.value);
}

function zoom(multiplier: number) {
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
  });
  presentation.setMode(mode.value);
  presentation.setDissipationRing(dissRing.value);
  presentation.setCatalog(props.catalog);
  presentation.update(props.view, props.selected, props.nowSim);
  applyQuality();
});

watch(quality, value => {
  try { localStorage.setItem('stars.quality', value); } catch { /* Storage is optional. */ }
  applyQuality();
});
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

    <div v-if="status === 'graphicsUnavailable'" class="graphics-fallback">
      <p id="renderer-status" role="status">{{ t(status) }}</p>
      <button id="retry-graphics" type="button" @click="applyQuality">{{ t('retryGraphics') }}</button>
    </div>

    <div v-if="!stargaze" class="viewport-footer">
      <p id="map-hint" class="viewport-hint">
        <span>{{ t(mode === 'bubble' ? 'mapHint' : 'skyHint') }}</span>
        <span class="hint-sep">·</span>
        <span id="renderer-status" role="status">{{ t(status) }}</span>
      </p>
      <div class="zoom">
        <button id="zoom-out" type="button" :aria-label="t('zoomOut')" :disabled="!graphics" @click="zoom(1.25)">−</button>
        <button id="zoom-in" type="button" :aria-label="t('zoomIn')" :disabled="!graphics" @click="zoom(0.8)">+</button>
      </div>
    </div>
  </section>
</template>
