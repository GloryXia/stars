<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Clock, Delete, Plus, Refresh, RefreshLeft, Search, Upload } from '@element-plus/icons-vue';
import {
  DEFAULT_CRISES_CATALOG,
  crisesCatalogSchema,
  crisesReleaseSchema,
  type CrisesCatalog,
  type CrisesRelease,
  type InternalCrisisTemplate,
} from '@stars/contracts';
import { diffJsonPaths, type AdminApiClient } from './admin-api.js';
import ReleaseHistoryDrawer from './ReleaseHistoryDrawer.vue';

const props = defineProps<{ api: AdminApiClient }>();
const emit = defineEmits<{
  notify: [message: string, tone?: 'info' | 'ok' | 'err'];
  published: [revision: number];
}>();

const liveRelease = ref<CrisesRelease | null>(null);
const draft = ref<CrisesCatalog | null>(null);
const activeTab = ref<'sociology' | 'custom_crises'>('sociology');
const selectedIdx = ref(0);
const query = ref('');
const busy = ref(false);
const historyOpen = ref(false);

const pendingDiffCount = computed(() =>
  liveRelease.value && draft.value ? diffJsonPaths(liveRelease.value.catalog, draft.value).length : 0,
);

function sectionDiffCount(key: keyof CrisesCatalog): number {
  if (!liveRelease.value || !draft.value) return 0;
  return diffJsonPaths(liveRelease.value.catalog[key], draft.value[key]).length;
}

const visibleIndices = computed<number[]>(() => {
  if (!draft.value) return [];
  const q = query.value.trim().toLowerCase();
  return draft.value.custom_crises
    .map((cr, idx) => ({ cr, idx }))
    .filter(({ cr }) => !q || cr.id.toLowerCase().includes(q) || cr.name['zh-CN'].toLowerCase().includes(q) || cr.name.en.toLowerCase().includes(q))
    .map(({ idx }) => idx);
});

const selected = computed<InternalCrisisTemplate | undefined>(() => draft.value?.custom_crises[selectedIdx.value]);

function addCrisis() {
  if (!draft.value) return;
  const n = draft.value.custom_crises.length + 1;
  draft.value.custom_crises.push({
    id: `internal_crisis_${n}`,
    enabled: true,
    name: { 'zh-CN': `文明内源危机 ${n}`, en: `Internal Crisis ${n}` },
    description: {
      'zh-CN': '文明内部结构在高能级演化期出现显著张力，社会稳定度与基础设施承压。',
      en: 'Internal civilizational tensions surge during high-energy expansion, straining stability and infrastructure.',
    },
    category: 'political',
    severity: 'major',
    rate_per_1000yr: 0.25,
    min_interval_years: 35,
    conditions: {
      min_k: 0.65,
      max_k: 3,
      min_sdi_percent: 25,
      min_worlds: 1,
      min_stars: 1,
      min_info_points: 0,
    },
    effects: {
      sdi_pulse: 0.08,
      k_drop: 0.01,
      interrupt_grid: false,
      repair_years: 0,
      parts_required_t: 0,
      detach_furthest_node: false,
    },
  });
  selectedIdx.value = draft.value.custom_crises.length - 1;
}

function removeCrisis(idx: number) {
  if (!draft.value) return;
  draft.value.custom_crises.splice(idx, 1);
  selectedIdx.value = Math.max(0, Math.min(selectedIdx.value, draft.value.custom_crises.length - 1));
}

function resetAll() {
  draft.value = structuredClone(DEFAULT_CRISES_CATALOG);
  selectedIdx.value = 0;
  emit('notify', '已将文明内源危机与社会学模型草稿重置为默认（尚未发布）。', 'info');
}

async function load() {
  busy.value = true;
  try {
    const rel = await props.api.getRelease('crises');
    liveRelease.value = rel;
    draft.value = structuredClone(rel.catalog);
    selectedIdx.value = Math.min(selectedIdx.value, Math.max(0, draft.value.custom_crises.length - 1));
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '载入内源危机配置失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function publish() {
  if (!liveRelease.value || !draft.value || busy.value) return;
  const valid = crisesReleaseSchema.safeParse({ revision: liveRelease.value.revision, catalog: draft.value });
  if (!valid.success) {
    const issue = valid.error.issues[0]!;
    emit('notify', `校验未通过：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  busy.value = true;
  try {
    const published = await props.api.publishRelease('crises', valid.data);
    liveRelease.value = published;
    draft.value = structuredClone(published.catalog);
    emit('published', published.revision);
    emit('notify', `文明内源危机与大过滤器配置已发布至 v${published.revision}。`, 'ok');
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '发布内源危机配置失败', 'err');
  } finally {
    busy.value = false;
  }
}

function onRolledBack(payload: { revision: number; catalog: unknown }) {
  const parsed = crisesCatalogSchema.parse(payload.catalog);
  liveRelease.value = { revision: payload.revision, catalog: structuredClone(parsed) };
  draft.value = structuredClone(parsed);
  selectedIdx.value = 0;
  emit('published', payload.revision);
}

function onImportedDraft(raw: unknown) {
  const parsed = crisesCatalogSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    emit('notify', `导入校验失败：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  draft.value = parsed.data;
  selectedIdx.value = 0;
  historyOpen.value = false;
  emit('notify', '已导入内源危机 JSON 到草稿，请核对后发布。', 'ok');
}

onMounted(() => { void load(); });
</script>

<template>
  <div class="page-stack" v-loading="busy && !draft">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <div class="title-badges">
            <h2>文明内源危机与大过滤器</h2>
            <el-tag v-if="liveRelease" type="warning" effect="light" size="small" class="mono">线上 v{{ liveRelease.revision }}</el-tag>
            <el-tag v-if="pendingDiffCount > 0" type="danger" effect="dark" size="small">未发布改动 {{ pendingDiffCount }} 项</el-tag>
          </div>
          <p>与外源天体灾害对称的文明社会学模型：校准光速延迟分裂容忍度、重型防御自毁拦截门槛，以及按能级涌现的自定义内源大过滤器。</p>
        </div>
        <div class="toolbar-actions">
          <el-button :icon="Clock" :disabled="busy || !liveRelease" @click="historyOpen = true">版本历史 / Diff</el-button>
          <el-button :icon="Refresh" :disabled="busy" @click="load">重新载入</el-button>
          <el-popconfirm title="确认将全部社会学模型与内源危机重置为默认？" @confirm="resetAll">
            <template #reference>
              <el-button :icon="RefreshLeft" :disabled="busy">重置全部</el-button>
            </template>
          </el-popconfirm>
          <el-button type="primary" :icon="Upload" :loading="busy" @click="publish">
            发布至 v{{ (liveRelease?.revision ?? 0) + 1 }}
          </el-button>
        </div>
      </div>
    </el-card>

    <el-tabs v-if="draft" v-model="activeTab" type="border-card">
      <el-tab-pane name="sociology">
        <template #label>
          <span class="tab-label">
            <span>社会学治理与护盾模型</span>
            <el-tag v-if="sectionDiffCount('sociology') > 0" size="small" type="warning" round effect="dark">{{ sectionDiffCount('sociology') }}</el-tag>
          </span>
        </template>
        <el-form label-position="top">
          <el-divider content-position="left">光速延迟治理与星际分裂容忍度（物理光速 1.00c 固定，校准社会组织耐受）</el-divider>
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="基准同步治理半径 (ly)">
                <el-input-number v-model="draft.sociology.sync_radius_base_ly" :min="0.5" :max="50" :step="0.2" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_CRISES_CATALOG.sociology.sync_radius_base_ly }} ly</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="深空通讯对数增益系数">
                <el-input-number v-model="draft.sociology.sync_comms_log_coeff" :min="0" :max="5" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="组织能力扩容分母 (点)">
                <el-input-number v-model="draft.sociology.sync_org_divisor" :min="1" :max="100" :step="1" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="光速滞后张力 SDI 权重">
                <el-input-number v-model="draft.sociology.lag_sdi_weight" :min="0" :max="2" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">内部大过滤器与重型防自毁护盾</el-divider>
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="单星系内卷基准系数">
                <el-input-number v-model="draft.sociology.involution_base_coeff" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="高能集中度风险起算 K">
                <el-input-number v-model="draft.sociology.concentration_k_onset" :min="0.4" :max="1.5" :step="0.02" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="4">
              <el-form-item label="重型护盾防御吨位 (t)">
                <el-input-number v-model="draft.sociology.heavy_shield_min_defense_t" :min="5" :max="500" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="4">
              <el-form-item label="护盾生效重置 SDI">
                <el-input-number v-model="draft.sociology.heavy_shield_reset_sdi" :min="0.05" :max="0.9" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="4">
              <el-form-item label="局部危机 K 损失">
                <el-input-number v-model="draft.sociology.local_crisis_k_loss" :min="0" :max="0.25" :step="0.002" :precision="3" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="自治殖民地物种分化代数">
                <el-input-number v-model="draft.sociology.speciation_generations" :min="5" :max="500" controls-position="right" style="width: 100%" />
                <div class="field-help">脱离光锥同步达此代数后分化为独立分支文明 · 默认 {{ DEFAULT_CRISES_CATALOG.sociology.speciation_generations }} 代</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
      </el-tab-pane>

      <el-tab-pane name="custom_crises">
        <template #label>
          <span class="tab-label">
            <span>自定义内源危机目录 ({{ draft.custom_crises.length }})</span>
            <el-tag v-if="sectionDiffCount('custom_crises') > 0" size="small" type="warning" round effect="dark">{{ sectionDiffCount('custom_crises') }}</el-tag>
          </span>
        </template>

        <div class="split-layout">
          <div class="list-col">
            <div class="col-head">
              <el-input v-model="query" clearable placeholder="搜索内源危机…" :prefix-icon="Search" />
              <el-button type="primary" plain :icon="Plus" @click="addCrisis">新增</el-button>
            </div>
            <el-empty v-if="draft.custom_crises.length === 0" description="暂无自定义内源危机" :image-size="60" />
            <div v-else class="item-list">
              <div
                v-for="idx in visibleIndices"
                :key="idx"
                class="list-item"
                :class="{ active: selectedIdx === idx }"
                @click="selectedIdx = idx"
              >
                <div class="item-row">
                  <strong>{{ draft.custom_crises[idx]!.name['zh-CN'] }}</strong>
                  <el-tag :type="draft.custom_crises[idx]!.enabled ? 'success' : 'info'" size="small">
                    {{ draft.custom_crises[idx]!.enabled ? '启用' : '停用' }}
                  </el-tag>
                </div>
                <div class="item-row">
                  <code class="sub-code">{{ draft.custom_crises[idx]!.id }}</code>
                  <el-tag size="small" effect="plain">{{ draft.custom_crises[idx]!.category }}</el-tag>
                </div>
              </div>
            </div>
          </div>

          <div class="detail-col">
            <el-empty v-if="!selected" description="请在左侧选择或新建内源危机模板" />
            <el-form v-else label-position="top">
              <div class="detail-head">
                <div class="title-badges">
                  <strong>{{ selected.name['zh-CN'] }}</strong>
                  <el-switch v-model="selected.enabled" active-text="启用自动排程" inactive-text="仅演练/停用" />
                </div>
                <el-popconfirm title="确认删除此内源危机模板？" @confirm="removeCrisis(selectedIdx)">
                  <template #reference>
                    <el-button type="danger" plain size="small" :icon="Delete">删除</el-button>
                  </template>
                </el-popconfirm>
              </div>

              <el-row :gutter="14">
                <el-col :xs="24" :md="6">
                  <el-form-item label="标识 (id)"><el-input v-model="selected.id" /></el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="危机分类">
                    <el-select v-model="selected.category" style="width: 100%">
                      <el-option label="生态热平衡 (ecological)" value="ecological" />
                      <el-option label="技术治理 (technological)" value="technological" />
                      <el-option label="政治分裂 (political)" value="political" />
                      <el-option label="经济结构 (economic)" value="economic" />
                    </el-select>
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="频次 (/千年)">
                    <el-input-number v-model="selected.rate_per_1000yr" :min="0" :max="200" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="最短间隔 (年)">
                    <el-input-number v-model="selected.min_interval_years" :min="1" :max="10000" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="24" :md="12"><el-form-item label="中文标题"><el-input v-model="selected.name['zh-CN']" /></el-form-item></el-col>
                <el-col :xs="24" :md="12"><el-form-item label="英文标题"><el-input v-model="selected.name.en" /></el-form-item></el-col>
                <el-col :xs="24" :md="12"><el-form-item label="中文播报"><el-input v-model="selected.description['zh-CN']" type="textarea" :rows="2" /></el-form-item></el-col>
                <el-col :xs="24" :md="12"><el-form-item label="英文播报"><el-input v-model="selected.description.en" type="textarea" :rows="2" /></el-form-item></el-col>
              </el-row>

              <el-divider content-position="left">触发阶段条件</el-divider>
              <el-row :gutter="14">
                <el-col :xs="12" :md="4"><el-form-item label="最低 K"><el-input-number v-model="selected.conditions.min_k" :min="0" :max="3" :step="0.05" :precision="2" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="最高 K"><el-input-number v-model="selected.conditions.max_k" :min="0.1" :max="3" :step="0.05" :precision="2" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="最低 SDI (%)"><el-input-number v-model="selected.conditions.min_sdi_percent" :min="0" :max="100" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="最低世界数"><el-input-number v-model="selected.conditions.min_worlds" :min="1" :max="4" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="最低恒星数"><el-input-number v-model="selected.conditions.min_stars" :min="1" :max="100" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="最低信息点"><el-input-number v-model="selected.conditions.min_info_points" :min="0" :max="10000" controls-position="right" style="width: 100%" /></el-form-item></el-col>
              </el-row>

              <el-divider content-position="left">危机后果（受组织能力减免）</el-divider>
              <el-row :gutter="14">
                <el-col :xs="12" :md="4"><el-form-item label="SDI 冲击"><el-input-number v-model="selected.effects.sdi_pulse" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="K 损失"><el-input-number v-model="selected.effects.k_drop" :min="0" :max="0.5" :step="0.005" :precision="3" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="中断主网"><el-switch v-model="selected.effects.interrupt_grid" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="抢修年数"><el-input-number v-model="selected.effects.repair_years" :disabled="!selected.effects.interrupt_grid" :min="0" :max="500" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="备件 (t)"><el-input-number v-model="selected.effects.parts_required_t" :disabled="!selected.effects.interrupt_grid" :min="0" :max="500" controls-position="right" style="width: 100%" /></el-form-item></el-col>
                <el-col :xs="12" :md="4"><el-form-item label="最远星系独立"><el-switch v-model="selected.effects.detach_furthest_node" /></el-form-item></el-col>
              </el-row>
            </el-form>
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <ReleaseHistoryDrawer
      v-if="liveRelease && draft"
      :open="historyOpen"
      module="crises"
      module-title="文明内源危机与大过滤器"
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
.tab-label { display: inline-flex; align-items: center; gap: 6px; }
.field-help { font-size: 12px; color: #6b7280; margin-top: 4px; }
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
