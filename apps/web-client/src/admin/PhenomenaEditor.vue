<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Clock, Delete, Plus, Refresh, RefreshLeft, Search, Upload } from '@element-plus/icons-vue';
import {
  DEFAULT_PHENOMENA_CATALOG,
  phenomenaCatalogSchema,
  phenomenaReleaseSchema,
  type CosmicPhenomenon,
  type PhenomenaCatalog,
  type PhenomenaRelease,
} from '@stars/contracts';
import { diffJsonPaths, type AdminApiClient } from './admin-api.js';
import ReleaseHistoryDrawer from './ReleaseHistoryDrawer.vue';

const props = defineProps<{ api: AdminApiClient }>();
const emit = defineEmits<{
  notify: [message: string, tone?: 'info' | 'ok' | 'err'];
  published: [revision: number];
}>();

const liveRelease = ref<PhenomenaRelease | null>(null);
const draft = ref<PhenomenaCatalog | null>(null);
const selectedIdx = ref(0);
const query = ref('');
const busy = ref(false);
const historyOpen = ref(false);

const pendingDiffCount = computed(() =>
  liveRelease.value && draft.value ? diffJsonPaths(liveRelease.value.catalog, draft.value).length : 0,
);

const visibleIndices = computed<number[]>(() => {
  if (!draft.value) return [];
  const q = query.value.trim().toLowerCase();
  return draft.value.events
    .map((ev, idx) => ({ ev, idx }))
    .filter(({ ev }) => !q || ev.id.toLowerCase().includes(q) || ev.name['zh-CN'].toLowerCase().includes(q) || ev.name.en.toLowerCase().includes(q))
    .map(({ idx }) => idx);
});

const selected = computed<CosmicPhenomenon | undefined>(() => draft.value?.events[selectedIdx.value]);

function syncMessengerForBand(ev: CosmicPhenomenon) {
  if (ev.band === 'neutrino') {
    ev.messenger = 'neutrino';
    ev.extinction_per_ly = 0;
  } else if (ev.band === 'gw') {
    ev.messenger = 'gw';
    ev.extinction_per_ly = 0;
  } else {
    ev.messenger = 'em';
  }
}

function addPhenomenon() {
  if (!draft.value) return;
  const n = draft.value.events.length + 1;
  draft.value.events.push({
    id: `deep_source_${n}`,
    enabled: true,
    name: { 'zh-CN': `深空多信使源 ${n}`, en: `Deep-Sky Source ${n}` },
    description: {
      'zh-CN': '按真实光锥到达时间与望远镜物理公式自动结算的深空天体观测源。',
      en: 'A deep-sky astrophysical source evaluated strictly under fixed light-cone and telescope physics.',
    },
    category: 'frb',
    band: 'radio',
    messenger: 'em',
    distance_ly: 60,
    theta_deg: 90,
    phi_deg: 0,
    emit_start_yr: 0,
    emit_duration_yr: null,
    pre_epoch: true,
    source_strength: 0.02,
    extinction_per_ly: 0.0002,
  });
  selectedIdx.value = draft.value.events.length - 1;
}

function removePhenomenon(idx: number) {
  if (!draft.value) return;
  draft.value.events.splice(idx, 1);
  selectedIdx.value = Math.max(0, Math.min(selectedIdx.value, draft.value.events.length - 1));
}

function resetAll() {
  draft.value = structuredClone(DEFAULT_PHENOMENA_CATALOG);
  selectedIdx.value = 0;
  emit('notify', '已将深空多信使目录草稿重置为内置样本（尚未发布）。', 'info');
}

async function load() {
  busy.value = true;
  try {
    const rel = await props.api.getRelease('phenomena');
    liveRelease.value = rel;
    draft.value = structuredClone(rel.catalog);
    selectedIdx.value = Math.min(selectedIdx.value, Math.max(0, draft.value.events.length - 1));
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '载入深空多信使目录失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function publish() {
  if (!liveRelease.value || !draft.value || busy.value) return;
  const valid = phenomenaReleaseSchema.safeParse({ revision: liveRelease.value.revision, catalog: draft.value });
  if (!valid.success) {
    const issue = valid.error.issues[0]!;
    emit('notify', `校验未通过：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  busy.value = true;
  try {
    const published = await props.api.publishRelease('phenomena', valid.data);
    liveRelease.value = published;
    draft.value = structuredClone(published.catalog);
    emit('published', published.revision);
    emit('notify', `深空多信使事件目录已发布至 v${published.revision}。`, 'ok');
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '发布深空多信使目录失败', 'err');
  } finally {
    busy.value = false;
  }
}

function onRolledBack(payload: { revision: number; catalog: unknown }) {
  const parsed = phenomenaCatalogSchema.parse(payload.catalog);
  liveRelease.value = { revision: payload.revision, catalog: structuredClone(parsed) };
  draft.value = structuredClone(parsed);
  selectedIdx.value = 0;
  emit('published', payload.revision);
}

function onImportedDraft(raw: unknown) {
  const parsed = phenomenaCatalogSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    emit('notify', `导入校验失败：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  draft.value = parsed.data;
  selectedIdx.value = 0;
  historyOpen.value = false;
  emit('notify', '已导入深空事件 JSON 到草稿，请核对后发布。', 'ok');
}

onMounted(() => { void load(); });
</script>

<template>
  <div class="page-stack" v-loading="busy && !draft">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <div class="title-badges">
            <h2>深空多信使事件目录</h2>
            <el-tag v-if="liveRelease" type="primary" effect="light" size="small" class="mono">线上 v{{ liveRelease.revision }}</el-tag>
            <el-tag v-if="pendingDiffCount > 0" type="warning" effect="dark" size="small">未发布改动 {{ pendingDiffCount }} 项</el-tag>
          </div>
          <p>仅录入源头物理属性（波段、距离、源强与发射时段）；能否探测与何时抵达完全由固定光锥与望远镜物理公式实时结算。</p>
        </div>
        <div class="toolbar-actions">
          <el-button :icon="Clock" :disabled="busy || !liveRelease" @click="historyOpen = true">版本历史 / Diff</el-button>
          <el-button :icon="Refresh" :disabled="busy" @click="load">重新载入</el-button>
          <el-popconfirm title="确认重置为内置深空事件样本？" @confirm="resetAll">
            <template #reference>
              <el-button :icon="RefreshLeft" :disabled="busy">重置默认</el-button>
            </template>
          </el-popconfirm>
          <el-button type="primary" :icon="Upload" :loading="busy" @click="publish">
            发布至 v{{ (liveRelease?.revision ?? 0) + 1 }}
          </el-button>
        </div>
      </div>
    </el-card>

    <el-card v-if="draft" shadow="never">
      <div class="split-layout">
        <div class="list-col">
          <div class="col-head">
            <el-input v-model="query" clearable placeholder="搜索深空源…" :prefix-icon="Search" />
            <el-button type="primary" plain :icon="Plus" @click="addPhenomenon">新增</el-button>
          </div>
          <el-empty v-if="draft.events.length === 0" description="暂无深空事件源" :image-size="60" />
          <div v-else class="item-list">
            <div
              v-for="idx in visibleIndices"
              :key="idx"
              class="list-item"
              :class="{ active: selectedIdx === idx }"
              @click="selectedIdx = idx"
            >
              <div class="item-row">
                <strong>{{ draft.events[idx]!.name['zh-CN'] }}</strong>
                <el-tag :type="draft.events[idx]!.enabled ? 'success' : 'info'" size="small">
                  {{ draft.events[idx]!.enabled ? '启用' : '停用' }}
                </el-tag>
              </div>
              <div class="item-row">
                <code class="sub-code">{{ draft.events[idx]!.id }}</code>
                <el-tag size="small" effect="plain">{{ draft.events[idx]!.band }} · {{ draft.events[idx]!.distance_ly }} ly</el-tag>
              </div>
            </div>
          </div>
        </div>

        <div class="detail-col">
          <el-empty v-if="!selected" description="请在左侧选择一个深空多信使源" />
          <el-form v-else label-position="top">
            <div class="detail-head">
              <div class="title-badges">
                <strong>{{ selected.name['zh-CN'] }}</strong>
                <el-switch v-model="selected.enabled" active-text="启用注入光锥" inactive-text="停用" />
              </div>
              <el-popconfirm title="确认删除该深空多信使源？" @confirm="removePhenomenon(selectedIdx)">
                <template #reference>
                  <el-button type="danger" plain size="small" :icon="Delete">删除</el-button>
                </template>
              </el-popconfirm>
            </div>

            <el-row :gutter="14">
              <el-col :xs="24" :md="8">
                <el-form-item label="标识 (id)"><el-input v-model="selected.id" /></el-form-item>
              </el-col>
              <el-col :xs="12" :md="8">
                <el-form-item label="天体现象分类">
                  <el-select v-model="selected.category" style="width: 100%">
                    <el-option label="双中子星并合 (bns_merger)" value="bns_merger" />
                    <el-option label="快速射电暴 (frb)" value="frb" />
                    <el-option label="脉冲星导航源 (pulsar)" value="pulsar" />
                    <el-option label="红外废热异常 (ir_anomaly)" value="ir_anomaly" />
                    <el-option label="技术特征信号 (technosignature)" value="technosignature" />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :xs="12" :md="8">
                <el-form-item label="观测波段（自动锁定物理信使）">
                  <el-select v-model="selected.band" style="width: 100%" @change="syncMessengerForBand(selected)">
                    <el-option label="射电 (radio · EM)" value="radio" />
                    <el-option label="中远红外 (ir · EM)" value="ir" />
                    <el-option label="近红外激光 (nir_laser · EM)" value="nir_laser" />
                    <el-option label="中微子 (neutrino · T3+)" value="neutrino" />
                    <el-option label="引力波 (gw · 1/d · T3+)" value="gw" />
                  </el-select>
                </el-form-item>
              </el-col>

              <el-col :xs="24" :md="12">
                <el-form-item label="中文名称"><el-input v-model="selected.name['zh-CN']" /></el-form-item>
              </el-col>
              <el-col :xs="24" :md="12">
                <el-form-item label="英文名称"><el-input v-model="selected.name.en" /></el-form-item>
              </el-col>
              <el-col :xs="24" :md="12">
                <el-form-item label="中文观测档案说明"><el-input v-model="selected.description['zh-CN']" type="textarea" :rows="3" /></el-form-item>
              </el-col>
              <el-col :xs="24" :md="12">
                <el-form-item label="英文观测档案说明"><el-input v-model="selected.description.en" type="textarea" :rows="3" /></el-form-item>
              </el-col>
            </el-row>

            <el-divider content-position="left">源头三维坐标与辐射物理参数</el-divider>
            <el-row :gutter="14">
              <el-col :xs="12" :md="6">
                <el-form-item label="距离 (光年)">
                  <el-input-number v-model="selected.distance_ly" :min="5" :max="50000" controls-position="right" style="width: 100%" />
                </el-form-item>
              </el-col>
              <el-col :xs="12" :md="6">
                <el-form-item label="方位角 θ (°)">
                  <el-input-number v-model="selected.theta_deg" :min="0" :max="360" controls-position="right" style="width: 100%" />
                </el-form-item>
              </el-col>
              <el-col :xs="12" :md="6">
                <el-form-item label="仰角 φ (°)">
                  <el-input-number v-model="selected.phi_deg" :min="-90" :max="90" controls-position="right" style="width: 100%" />
                </el-form-item>
              </el-col>
              <el-col :xs="12" :md="6">
                <el-form-item label="参考源强">
                  <el-input-number v-model="selected.source_strength" :min="0.0001" :max="100" :step="0.005" :precision="4" controls-position="right" style="width: 100%" />
                </el-form-item>
              </el-col>
              <el-col :xs="12" :md="6">
                <el-form-item label="纪元前已抵达">
                  <el-switch v-model="selected.pre_epoch" active-text="是（立即可观测）" inactive-text="否（按光速抵达）" />
                </el-form-item>
              </el-col>
              <el-col :xs="12" :md="6">
                <el-form-item label="发射起始年">
                  <el-input-number v-model="selected.emit_start_yr" :min="0" :max="100000" controls-position="right" style="width: 100%" />
                </el-form-item>
              </el-col>
              <el-col :xs="12" :md="6">
                <el-form-item label="星际消光 (/ly · 仅 EM)">
                  <el-input-number
                    v-model="selected.extinction_per_ly"
                    :disabled="selected.messenger !== 'em'"
                    :min="0"
                    :max="0.05"
                    :step="0.0001"
                    :precision="4"
                    controls-position="right"
                    style="width: 100%"
                  />
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>
        </div>
      </div>
    </el-card>

    <ReleaseHistoryDrawer
      v-if="liveRelease && draft"
      :open="historyOpen"
      module="phenomena"
      module-title="深空多信使事件目录"
      :current-revision="liveRelease.revision"
      :current-catalog="liveRelease.catalog"
      :draft-catalog="draft"
      :api="api"
      @close="historyOpen = false"
      @rolled-back="onRolledBack"
      @imported-draft="onImportedDraft"
      @notify="(m, t) => emit('notify', m, t)"
    />
  </div>
</template>

<style scoped>
.title-badges { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.split-layout { display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 18px; align-items: start; }
.col-head { display: flex; gap: 8px; margin-bottom: 10px; }
.item-list { display: flex; flex-direction: column; gap: 8px; max-height: 580px; overflow-y: auto; }
.list-item { padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 6px; cursor: pointer; background: #fff; }
.list-item:hover { border-color: #93c5fd; background: #f8fafc; }
.list-item.active { border-color: #1677ff; background: #eff6ff; }
.item-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
.item-row + .item-row { margin-top: 4px; }
.sub-code { font-size: 11px; color: #6b7280; }
.detail-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 12px; margin-bottom: 14px; border-bottom: 1px solid #ebeef5; flex-wrap: wrap; }
@media (max-width: 900px) { .split-layout { grid-template-columns: 1fr; } }
</style>
