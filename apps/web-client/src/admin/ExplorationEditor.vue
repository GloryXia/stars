<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Clock, Delete, Plus, Refresh, Search, Upload } from '@element-plus/icons-vue';
import {
  SURVEY_WEIGHT_TOTAL,
  surveyCatalogSchema,
  surveyReleaseSchema,
  type SurveyCatalog,
  type SurveyRelease,
} from '@stars/contracts';
import { diffJsonPaths, type AdminApiClient } from './admin-api.js';
import ReleaseHistoryDrawer from './ReleaseHistoryDrawer.vue';

const props = defineProps<{
  api: AdminApiClient;
}>();

const emit = defineEmits<{
  notify: [message: string, tone?: 'info' | 'ok' | 'err'];
  published: [revision: number];
}>();

const liveRelease = ref<SurveyRelease | null>(null);
const draft = ref<SurveyCatalog | null>(null);
const selected = ref(0);
const search = ref('');
const busy = ref(false);
const historyOpen = ref(false);

const locales = ['zh-CN', 'en'] as const;
const regions = ['home', 'away'] as const;
const regionLabel = { home: '母星系', away: '外星系' };
const language = { 'zh-CN': '中文', en: '英文' };
const emptyText = () => ({ 'zh-CN': '', en: '' });
const emptyOutcome = () => ({ id: '', name: emptyText(), description: emptyText(), ancient_ruin: false, home: 0, away: 0 });
const percent = (weight: number) => Number((weight / (SURVEY_WEIGHT_TOTAL / 100)).toFixed(5));

function chance(weight: number) {
  if (!weight) return '不会发现';
  return '平均约 ' + (SURVEY_WEIGHT_TOTAL / weight).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' 次调查出现一次';
}

function setWeightNumber(val: number | undefined, outcome: ReturnType<typeof emptyOutcome>, region: typeof regions[number]) {
  outcome[region] = typeof val === 'number' && Number.isFinite(val)
    ? Math.min(SURVEY_WEIGHT_TOTAL, Math.max(0, Math.round(val * (SURVEY_WEIGHT_TOTAL / 100))))
    : 0;
}

function siteTotal(site: SurveyCatalog['sites'][number], region: typeof regions[number]) {
  return site.outcomes.reduce((n, o) => n + o[region], 0);
}

function rebalanceLastOutcome(site: SurveyCatalog['sites'][number], region: typeof regions[number]) {
  if (site.outcomes.length === 0) return;
  const others = site.outcomes.slice(0, -1).reduce((n, o) => n + o[region], 0);
  site.outcomes[site.outcomes.length - 1]![region] = Math.max(0, SURVEY_WEIGHT_TOTAL - others);
}

const pendingDiffCount = computed(() => {
  if (!liveRelease.value || !draft.value) return 0;
  return diffJsonPaths(liveRelease.value.catalog, draft.value).length;
});

const visibleSiteIndices = computed<number[]>(() => {
  if (!draft.value) return [];
  const q = search.value.trim().toLowerCase();
  return draft.value.sites
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => !q || s.id.toLowerCase().includes(q) || s.name['zh-CN'].toLowerCase().includes(q) || s.name.en.toLowerCase().includes(q))
    .map(({ idx }) => idx);
});

const activeSite = computed(() => draft.value?.sites[selected.value]);

function addSite() {
  if (!draft.value) return;
  draft.value.sites.push({
    id: '',
    name: emptyText(),
    outcomes: [{ ...emptyOutcome(), home: SURVEY_WEIGHT_TOTAL, away: SURVEY_WEIGHT_TOTAL }],
  });
  selected.value = draft.value.sites.length - 1;
}

function removeSite() {
  if (!draft.value || draft.value.sites.length <= 1) return;
  draft.value.sites.splice(selected.value, 1);
  selected.value = Math.max(0, selected.value - 1);
}

async function load() {
  busy.value = true;
  try {
    const rel = await props.api.getRelease('exploration');
    liveRelease.value = rel;
    draft.value = structuredClone(rel.catalog);
    selected.value = Math.min(selected.value, draft.value.sites.length - 1);
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '载入星系调查配置失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function publish() {
  if (!liveRelease.value || !draft.value || busy.value) return;
  const payload: SurveyRelease = { revision: liveRelease.value.revision, catalog: draft.value };
  const valid = surveyReleaseSchema.safeParse(payload);
  if (!valid.success) {
    const issue = valid.error.issues[0]!;
    emit('notify', `${issue.path.join(' / ')} · ${issue.message}`, 'err');
    return;
  }
  busy.value = true;
  try {
    const published = await props.api.publishRelease('exploration', valid.data);
    liveRelease.value = published;
    draft.value = structuredClone(published.catalog);
    selected.value = Math.min(selected.value, draft.value.sites.length - 1);
    emit('published', published.revision);
    emit('notify', `星系调查配置已发布至 v${published.revision}，新调查将使用此版本。`, 'ok');
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '发布星系调查配置失败', 'err');
  } finally {
    busy.value = false;
  }
}

function onRolledBack(payload: { revision: number; catalog: unknown }) {
  const parsed = surveyCatalogSchema.parse(payload.catalog);
  liveRelease.value = { revision: payload.revision, catalog: structuredClone(parsed) };
  draft.value = structuredClone(parsed);
  selected.value = Math.min(selected.value, draft.value.sites.length - 1);
  emit('published', payload.revision);
}

function onImportedDraft(raw: unknown) {
  const parsed = surveyCatalogSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    emit('notify', `导入校验失败：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  draft.value = parsed.data;
  selected.value = 0;
  historyOpen.value = false;
  emit('notify', '已导入星系调查 JSON 到草稿，请核对后发布。', 'ok');
}

onMounted(() => { void load(); });
</script>

<template>
  <div class="page-stack" v-loading="busy && !draft">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <div class="title-badges">
            <h2>星系调查目录</h2>
            <el-tag v-if="liveRelease" type="warning" effect="light" size="small" class="mono">线上 v{{ liveRelease.revision }}</el-tag>
            <el-tag v-if="pendingDiffCount > 0" type="warning" effect="dark" size="small">未发布改动 {{ pendingDiffCount }} 项</el-tag>
          </div>
          <p>每处地点仅调查一次；发布后已揭晓日志永久保留原文。母星系与外星系概率须分别合计 100%。</p>
        </div>
        <div class="toolbar-actions">
          <el-button :icon="Clock" :disabled="busy || !liveRelease" @click="historyOpen = true">版本历史 / Diff</el-button>
          <el-button :icon="Refresh" :disabled="busy" @click="load">重新载入</el-button>
          <el-button type="primary" :icon="Upload" :loading="busy" @click="publish">
            发布至 v{{ (liveRelease?.revision ?? 0) + 1 }}
          </el-button>
        </div>
      </div>
    </el-card>

    <div v-if="draft" class="survey-split">
      <!-- Left Site List -->
      <el-card shadow="never">
        <template #header>
          <div class="card-head">
            <span>调查地点 ({{ draft.sites.length }})</span>
            <el-button type="primary" plain size="small" :icon="Plus" @click="addSite">添加地点</el-button>
          </div>
        </template>
        <el-input v-model="search" clearable placeholder="搜索地点…" :prefix-icon="Search" style="margin-bottom: 10px" />
        <div class="site-list">
          <div
            v-for="idx in visibleSiteIndices"
            :key="idx"
            class="site-item"
            :class="{ active: selected === idx }"
            @click="selected = idx"
          >
            <div class="site-row">
              <strong>{{ draft.sites[idx]!.name['zh-CN'] || '新地点' }}</strong>
              <el-tag size="small" type="info" effect="plain">{{ draft.sites[idx]!.outcomes.length }} 项</el-tag>
            </div>
            <code class="site-id">{{ draft.sites[idx]!.id || '未设置标识' }}</code>
          </div>
        </div>
      </el-card>

      <!-- Right Site Detail Editor -->
      <el-card v-if="activeSite" shadow="never">
        <template #header>
          <div class="card-head">
            <strong>{{ activeSite.name['zh-CN'] || '新调查地点' }}</strong>
            <el-popconfirm title="确认将此地点移出草稿？" @confirm="removeSite">
              <template #reference>
                <el-button type="danger" plain size="small" :icon="Delete" :disabled="draft.sites.length <= 1">
                  移出草稿
                </el-button>
              </template>
            </el-popconfirm>
          </div>
        </template>

        <el-form label-position="top">
          <el-row :gutter="14">
            <el-col :xs="24" :md="8">
              <el-form-item label="地点标识 (id)">
                <el-input v-model="activeSite.id" placeholder="debris_belt" />
              </el-form-item>
            </el-col>
            <el-col v-for="lang in locales" :key="lang" :xs="24" :md="8">
              <el-form-item :label="`${language[lang]}名称`">
                <el-input v-model="activeSite.name[lang]" />
              </el-form-item>
            </el-col>
          </el-row>

          <el-row :gutter="14" style="margin-bottom: 16px">
            <el-col v-for="region in regions" :key="region" :xs="24" :md="12">
              <div class="prob-box" :class="{ ok: siteTotal(activeSite, region) === SURVEY_WEIGHT_TOTAL }">
                <div class="prob-head">
                  <span>{{ regionLabel[region] }}概率合计</span>
                  <div class="prob-right">
                    <strong class="mono">{{ percent(siteTotal(activeSite, region)) }}%</strong>
                    <el-button
                      v-if="siteTotal(activeSite, region) !== SURVEY_WEIGHT_TOTAL"
                      size="small"
                      type="warning"
                      link
                      @click="rebalanceLastOutcome(activeSite, region)"
                    >
                      配平末项至 100%
                    </el-button>
                  </div>
                </div>
                <el-progress
                  :percentage="Math.min(100, percent(siteTotal(activeSite, region)))"
                  :status="siteTotal(activeSite, region) === SURVEY_WEIGHT_TOTAL ? 'success' : 'exception'"
                  :show-text="false"
                  :stroke-width="7"
                />
              </div>
            </el-col>
          </el-row>

          <el-divider content-position="left">发现结果列表（{{ activeSite.outcomes.length }}）</el-divider>

          <div class="outcomes-stack">
            <el-card
              v-for="(outcome, j) in activeSite.outcomes"
              :key="j"
              shadow="never"
              class="outcome-card"
            >
              <template #header>
                <div class="card-head">
                  <div class="title-badges">
                    <strong>{{ outcome.name['zh-CN'] || '新发现' }}</strong>
                    <el-tag v-if="outcome.ancient_ruin" size="small" type="warning">远古文明遗迹</el-tag>
                  </div>
                  <el-button
                    type="danger"
                    link
                    size="small"
                    :icon="Delete"
                    :disabled="activeSite.outcomes.length <= 1"
                    @click="activeSite.outcomes.splice(j, 1)"
                  >
                    移除发现
                  </el-button>
                </div>
              </template>

              <el-row :gutter="14">
                <el-col :xs="24" :md="10">
                  <el-form-item label="发现标识 (id)">
                    <el-input v-model="outcome.id" placeholder="ancient_array" />
                  </el-form-item>
                </el-col>
                <el-col :xs="24" :md="14">
                  <el-form-item label="远古文明遗迹（同一恒星系共用稀有度判定）">
                    <el-switch v-model="outcome.ancient_ruin" active-text="是遗迹" inactive-text="常规发现" />
                  </el-form-item>
                </el-col>
                <el-col v-for="lang in locales" :key="`t-${lang}`" :xs="24" :md="12">
                  <el-form-item :label="`${language[lang]}标题`">
                    <el-input v-model="outcome.name[lang]" />
                  </el-form-item>
                </el-col>
                <el-col v-for="lang in locales" :key="`d-${lang}`" :xs="24" :md="12">
                  <el-form-item :label="`${language[lang]}日志文案`">
                    <el-input v-model="outcome.description[lang]" type="textarea" :rows="3" />
                  </el-form-item>
                </el-col>
                <el-col v-for="region in regions" :key="`r-${region}`" :xs="24" :md="12">
                  <el-form-item :label="`${regionLabel[region]}发现概率（%）`">
                    <el-input-number
                      :model-value="percent(outcome[region])"
                      :min="0"
                      :max="100"
                      :step="0.00001"
                      :precision="5"
                      controls-position="right"
                      style="width: 100%"
                      @update:model-value="(val: number | undefined) => setWeightNumber(val, outcome, region)"
                    />
                    <div class="chance-help">{{ chance(outcome[region]) }}</div>
                  </el-form-item>
                </el-col>
              </el-row>
            </el-card>
          </div>

          <el-button type="primary" plain :icon="Plus" style="margin-top: 14px" @click="activeSite.outcomes.push(emptyOutcome())">
            添加发现结果
          </el-button>
        </el-form>
      </el-card>
    </div>

    <ReleaseHistoryDrawer
      v-if="liveRelease && draft"
      :open="historyOpen"
      module="exploration"
      module-title="星系调查目录"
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
.title-badges {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.survey-split {
  display: grid;
  grid-template-columns: 268px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.site-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.site-item {
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  cursor: pointer;
  background: #ffffff;
  transition: border-color 0.15s, background-color 0.15s;
}
.site-item:hover { border-color: #93c5fd; background: #f8fafc; }
.site-item.active { border-color: #1677ff; background: #eff6ff; }
.site-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 13px;
}
.site-id {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  color: #6b7280;
}
.prob-box {
  padding: 10px 14px;
  border-radius: 6px;
  border: 1px solid #fecaca;
  background: #fef2f2;
}
.prob-box.ok {
  border-color: #bbf7d0;
  background: #f0fdf4;
}
.prob-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 13px;
}
.prob-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.outcomes-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.outcome-card {
  background: #fafafa;
}
.chance-help {
  font-size: 12px;
  color: #6b7280;
  margin-top: 4px;
}
@media (max-width: 900px) {
  .survey-split { grid-template-columns: 1fr; }
}
</style>
