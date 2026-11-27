<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { QUALITY_TIERS, isQualityPreference, type QualityPreference, type QualityTier } from '@stars/client-core';
import { SIM_SECONDS_PER_YEAR, type PublicCatalog, type SeatViewProjection } from '@stars/contracts';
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
const emit = defineEmits<{ select: [id: string]; toggleStargaze: [] }>();
const labels: Record<QualityPreference, TranslationKey> = {
  auto: 'qualityAuto', minimal: 'qualityMinimal', low: 'qualityLow', basic: 'qualityBasic',
  standard: 'qualityStandard', enhanced: 'qualityEnhanced', ultra: 'qualityUltra',
};
const options = ['auto', ...QUALITY_TIERS] as const;
const quality = ref<QualityPreference>('auto');
try {
  const saved = localStorage.getItem('stars.quality');
  if (isQualityPreference(saved)) quality.value = saved;
} catch { /* Storage is optional. */ }

const host = useTemplateRef<HTMLDivElement>('host');
const mode = ref<MapMode>('bubble');
const dissRing = ref(true);
const graphics = ref(false);
const tier = ref<QualityTier>('standard');
const status = ref<TranslationKey>('graphicsLoading');
let presentation: Presentation | undefined;

function applyQuality() {
  void presentation?.configure(quality.value);
}

onMounted(() => {
  presentation = new Presentation(host.value!, id => emit('select', id), () => {
    if (!presentation) return;
    graphics.value = presentation.graphics;
    tier.value = presentation.qualityTier;
    status.value = presentation.statusKey;
  });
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
  <section class="observatory" aria-label="Observatory"
    :data-quality="tier" :data-presentation="graphics ? 'graphics' : 'unavailable'">
    <div id="map" ref="host"></div>
    <div class="map-top">
      <span class="eyebrow">{{ t('foundation') }}</span>
      <div class="segment">
        <button id="bubble" :aria-pressed="mode === 'bubble'" :disabled="!graphics" @click="mode = 'bubble'">{{ t('bubble') }}</button>
        <button id="celestial" :aria-pressed="mode === 'celestial'" :disabled="!graphics" @click="mode = 'celestial'">{{ t('celestial') }}</button>
        <button v-if="mode === 'bubble'" type="button" :aria-pressed="dissRing" :disabled="!graphics" @click="dissRing = !dissRing">{{ t('toggleDissRing') }}</button>
        <button type="button" :aria-pressed="!!stargaze" @click="emit('toggleStargaze')">{{ t(stargaze ? 'exitStargaze' : 'stargazeMode') }}</button>
      </div>
    </div>
    <div class="clock">
      <span>{{ t('time') }}</span>
      <strong id="sim-time">T+ {{ (nowSim / SIM_SECONDS_PER_YEAR).toFixed(2) }} YR</strong>
      <p>{{ t('scale') }}</p>
    </div>
    <div class="map-bottom">
      <p id="map-hint">{{ t(mode === 'bubble' ? 'mapHint' : 'skyHint') }}</p>
      <div class="zoom">
        <button id="zoom-out" :aria-label="t('zoomOut')" :disabled="!graphics" @click="presentation?.zoom(1.25)">−</button>
        <button id="zoom-in" :aria-label="t('zoomIn')" :disabled="!graphics" @click="presentation?.zoom(.8)">+</button>
      </div>
    </div>
    <label class="quality">
      <span>{{ t('quality') }}</span>
      <select id="quality" v-model="quality">
        <option v-for="option in options" :key="option" :value="option">{{ t(labels[option]) }}</option>
      </select>
    </label>
    <p id="renderer-status" role="status">{{ t(status) }}</p>
    <button v-if="status === 'graphicsUnavailable'" id="retry-graphics" class="retry-graphics" @click="applyQuality">{{ t('retryGraphics') }}</button>
  </section>
</template>
