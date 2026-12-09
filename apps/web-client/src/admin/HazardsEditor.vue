<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Clock, Delete, Plus, Refresh, RefreshLeft, Search, Upload } from '@element-plus/icons-vue';
import {
  DEFAULT_HAZARDS_CATALOG,
  hazardsCatalogSchema,
  hazardsReleaseSchema,
  type CustomHazardTemplate,
  type HazardsCatalog,
  type HazardsRelease,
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

const spectralOptions = ['O', 'B', 'A', 'F', 'G', 'K', 'M'] as const;

const liveRelease = ref<HazardsRelease | null>(null);
const draft = ref<HazardsCatalog | null>(null);
const activeTab = ref<'impact' | 'storm_sn' | 'extended' | 'recovery' | 'custom'>('impact');
const selectedCustomIdx = ref(0);
const customQuery = ref('');
const busy = ref(false);
const historyOpen = ref(false);

function toggleCustomRegime(tpl: CustomHazardTemplate, enabled: boolean) {
  if (enabled) {
    tpl.effects.regime ??= {
      duration_years: 150,
      impact_rate_mult: 1,
      extinction_delta_per_ly: 0,
      habitat_load_mult: 1,
    };
  } else {
    delete tpl.effects.regime;
  }
}

const pendingDiffCount = computed(() => {
  if (!liveRelease.value || !draft.value) return 0;
  return diffJsonPaths(liveRelease.value.catalog, draft.value).length;
});

function sectionDiffCount(keys: Array<keyof HazardsCatalog>): number {
  if (!liveRelease.value || !draft.value) return 0;
  return keys.reduce((sum, k) => sum + diffJsonPaths(liveRelease.value!.catalog[k], draft.value![k]).length, 0);
}

const visibleCustomIndices = computed<number[]>(() => {
  if (!draft.value) return [];
  const q = customQuery.value.trim().toLowerCase();
  return draft.value.custom_events
    .map((ev, idx) => ({ ev, idx }))
    .filter(({ ev }) => !q || ev.id.toLowerCase().includes(q) || ev.name['zh-CN'].toLowerCase().includes(q) || ev.name.en.toLowerCase().includes(q))
    .map(({ idx }) => idx);
});

const selectedCustom = computed<CustomHazardTemplate | undefined>(() =>
  draft.value?.custom_events[selectedCustomIdx.value],
);

function addCustomHazard() {
  if (!draft.value) return;
  const n = draft.value.custom_events.length + 1;
  draft.value.custom_events.push({
    id: `custom_hazard_${n}`,
    enabled: true,
    name: { 'zh-CN': `自定义天灾 ${n}`, en: `Custom Hazard ${n}` },
    description: {
      'zh-CN': '深空监测到异常天体扰动，母星基础设施与社会稳定度受到波及。',
      en: 'Deep-sky sensors detect an anomalous astrophysical disturbance affecting local infrastructure and stability.',
    },
    severity: 'minor',
    rate_per_1000yr: 0.3,
    min_interval_years: 25,
    conditions: {
      min_k: 0,
      min_worlds: 1,
      min_stars: 1,
      spectral_types: ['O', 'B', 'A', 'F', 'G', 'K', 'M'],
      immune_r_persist: 0,
    },
    effects: {
      interrupt_grid: true,
      repair_years: 8,
      parts_required_t: 5,
      sdi_pulse: 0.05,
      k_drop: 0,
    },
  });
  selectedCustomIdx.value = draft.value.custom_events.length - 1;
}

function removeCustomHazard(idx: number) {
  if (!draft.value) return;
  draft.value.custom_events.splice(idx, 1);
  selectedCustomIdx.value = Math.max(0, Math.min(selectedCustomIdx.value, draft.value.custom_events.length - 1));
}

function resetAll() {
  draft.value = structuredClone(DEFAULT_HAZARDS_CATALOG);
  selectedCustomIdx.value = 0;
  emit('notify', '已将天灾与灾后恢复草稿恢复为出厂默认（尚未发布）。', 'info');
}

async function load() {
  busy.value = true;
  try {
    const rel = await props.api.getRelease('hazards');
    liveRelease.value = rel;
    draft.value = structuredClone(rel.catalog);
    selectedCustomIdx.value = Math.min(selectedCustomIdx.value, Math.max(0, draft.value.custom_events.length - 1));
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '载入天灾与恢复配置失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function publish() {
  if (!liveRelease.value || !draft.value || busy.value) return;
  const payload: HazardsRelease = { revision: liveRelease.value.revision, catalog: draft.value };
  const valid = hazardsReleaseSchema.safeParse(payload);
  if (!valid.success) {
    const issue = valid.error.issues[0]!;
    emit('notify', `校验未通过：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  busy.value = true;
  try {
    const published = await props.api.publishRelease('hazards', valid.data);
    liveRelease.value = published;
    draft.value = structuredClone(published.catalog);
    emit('published', published.revision);
    emit('notify', `天灾与灾后恢复配置已发布至 v${published.revision}，服务端实时生效。`, 'ok');
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '发布天灾配置失败', 'err');
  } finally {
    busy.value = false;
  }
}

function onRolledBack(payload: { revision: number; catalog: unknown }) {
  const parsed = hazardsCatalogSchema.parse(payload.catalog);
  liveRelease.value = { revision: payload.revision, catalog: structuredClone(parsed) };
  draft.value = structuredClone(parsed);
  selectedCustomIdx.value = 0;
  emit('published', payload.revision);
}

function onImportedDraft(raw: unknown) {
  const parsed = hazardsCatalogSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    emit('notify', `导入校验失败：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  draft.value = parsed.data;
  selectedCustomIdx.value = 0;
  historyOpen.value = false;
  emit('notify', '已导入天灾配置 JSON 到草稿，请核对后发布。', 'ok');
}

function severityTagType(sev: CustomHazardTemplate['severity']) {
  if (sev === 'catastrophic') return 'danger';
  if (sev === 'major') return 'warning';
  return 'info';
}

function severityLabel(sev: CustomHazardTemplate['severity']) {
  if (sev === 'catastrophic') return '灾难级';
  if (sev === 'major') return '重大';
  return '轻度';
}

onMounted(() => { void load(); });
</script>

<template>
  <div class="page-stack" v-loading="busy && !draft">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <div class="title-badges">
            <h2>天灾与灾后恢复</h2>
            <el-tag v-if="liveRelease" type="danger" effect="light" size="small" class="mono">线上 v{{ liveRelease.revision }}</el-tag>
            <el-tag v-if="pendingDiffCount > 0" type="warning" effect="dark" size="small">未发布改动 {{ pendingDiffCount }} 项</el-tag>
          </div>
          <p>统一管理小天体撞击、恒星风暴、近邻超新星、母系灾后抢修/指挥核移交，以及可扩展自定义天灾目录。</p>
        </div>
        <div class="toolbar-actions">
          <el-button :icon="Clock" :disabled="busy || !liveRelease" @click="historyOpen = true">版本历史 / Diff</el-button>
          <el-button :icon="Refresh" :disabled="busy" @click="load">重新载入</el-button>
          <el-popconfirm title="确认将天灾与灾后恢复全部重置为出厂默认？" @confirm="resetAll">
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
      <!-- Tab 1: Asteroid Impact -->
      <el-tab-pane name="impact">
        <template #label>
          <span class="tab-label">
            <span>小天体撞击</span>
            <el-tag v-if="sectionDiffCount(['impact']) > 0" size="small" type="warning" round effect="dark">{{ sectionDiffCount(['impact']) }}</el-tag>
          </span>
        </template>
        <el-form label-position="top">
          <el-form-item label="启用小天体撞击灾害">
            <el-switch v-model="draft.impact.enabled" active-text="已启用" inactive-text="已关闭" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="基础撞击频次（次 / 千年）">
                <el-input-number v-model="draft.impact.rate_per_1000yr" :min="0" :max="100" :step="0.02" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.impact.rate_per_1000yr }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="碎屑带指数权重（0–1）">
                <el-input-number v-model="draft.impact.debris_weight" :min="0" :max="1" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">有效频次 = 基础 × [(1 − w) + w × debris_index] · 默认 {{ DEFAULT_HAZARDS_CATALOG.impact.debris_weight }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="基础预警窗口（模拟年）">
                <el-input-number v-model="draft.impact.base_warning_years" :min="1" :max="500" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.impact.base_warning_years }} 年（随信息能力与供电比例缩放）</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="首次撞击保护期（年）">
                <el-input-number v-model="draft.impact.first_min_lead_years" :min="0" :max="500" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.impact.first_min_lead_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="相邻撞击最短间隔（年）">
                <el-input-number v-model="draft.impact.repeat_min_lead_years" :min="0" :max="500" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.impact.repeat_min_lead_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="撞击基础 SDI 冲击（0–1）">
                <el-input-number v-model="draft.impact.sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.impact.sdi_pulse_base }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="完全吸收未覆盖阈值">
                <el-input-number v-model="draft.impact.absorb_uncovered_threshold" :min="0" :max="1" :step="0.005" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">缺口 ≤ 此值判定为「完全吸收」· 默认 {{ DEFAULT_HAZARDS_CATALOG.impact.absorb_uncovered_threshold }}</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
      </el-tab-pane>

      <!-- Tab 2: Stellar Storm & Supernova -->
      <el-tab-pane name="storm_sn">
        <template #label>
          <span class="tab-label">
            <span>恒星风暴与超新星</span>
            <el-tag v-if="sectionDiffCount(['stellar_storm', 'supernova']) > 0" size="small" type="warning" round effect="dark">
              {{ sectionDiffCount(['stellar_storm', 'supernova']) }}
            </el-tag>
          </span>
        </template>
        <el-form label-position="top">
          <el-divider content-position="left">恒星耀斑 / 超级磁暴（B2 / B3）</el-divider>
          <el-form-item label="启用恒星风暴灾害">
            <el-switch v-model="draft.stellar_storm.enabled" active-text="已启用" inactive-text="已关闭" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="环境频次全局倍率">
                <el-input-number v-model="draft.stellar_storm.rate_multiplier" :min="0" :max="50" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">乘以星域 (b2 + b3) 频次 · 默认 1.00×</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="风暴基础 SDI 冲击（0–1）">
                <el-input-number v-model="draft.stellar_storm.sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.stellar_storm.sdi_pulse_base }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="冗余免疫门槛 (r_persist)">
                <el-input-number v-model="draft.stellar_storm.immune_r_persist" :min="0.5" :max="50" :step="0.2" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">文明冗余 ≥ 此值时完全免疫风暴 · 默认 {{ DEFAULT_HAZARDS_CATALOG.stellar_storm.immune_r_persist }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="首次风暴保护期（年）">
                <el-input-number v-model="draft.stellar_storm.first_min_lead_years" :min="0" :max="500" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="相邻风暴最短间隔（年）">
                <el-input-number v-model="draft.stellar_storm.repeat_min_lead_years" :min="0" :max="500" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">近邻超新星 / 伽马暴（B4）</el-divider>
          <el-form-item label="启用近邻超新星辐射波">
            <el-switch v-model="draft.supernova.enabled" active-text="已启用" inactive-text="已关闭" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="超新星频次倍率">
                <el-input-number v-model="draft.supernova.rate_multiplier" :min="0" :max="50" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="前身星扫描半径（光年）[客观物理只读]">
                <el-input-number :model-value="DEFAULT_HAZARDS_CATALOG.supernova.scan_radius_ly" disabled controls-position="right" style="width: 100%" />
                <div class="field-help">银河前身星客观扫描半径 {{ DEFAULT_HAZARDS_CATALOG.supernova.scan_radius_ly }} ly，已锁定</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="非对称喷流概率（0–1）[客观物理只读]">
                <el-input-number :model-value="DEFAULT_HAZARDS_CATALOG.supernova.beamed_probability" disabled :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">超新星非对称喷流物理比例（远距窄喷流已独立为 GRB 机制）</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="参考致死电离通量 (J/m²) [客观物理只读]">
                <el-input-number :model-value="DEFAULT_HAZARDS_CATALOG.supernova.fluence_ref_j_m2" disabled controls-position="right" style="width: 100%" />
                <div class="field-help">生物圈臭氧层灭绝级电离通量 1.0e5 J/m² @ 25 ly，已锁定</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="致死冗余系数">
                <el-input-number v-model="draft.supernova.lethal_r_persist_factor" :min="0.5" :max="50" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">r_persist ≥ 系数 × λ_b4 时幸存 · 默认 {{ DEFAULT_HAZARDS_CATALOG.supernova.lethal_r_persist_factor }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="外围星损毁 SDI 冲击">
                <el-input-number v-model="draft.supernova.remote_loss_sdi_pulse" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.supernova.remote_loss_sdi_pulse }}</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
      </el-tab-pane>

      <!-- Tab 2.5: Extended Real Milky Way Mechanisms (GRB / Magnetar / Flyby / GMC) -->
      <el-tab-pane name="extended">
        <template #label>
          <span class="tab-label">
            <span>扩展银河机制 (GRB/磁星/飞掠/分子云)</span>
            <el-tag
              v-if="sectionDiffCount(['grb', 'magnetar', 'stellar_flyby', 'molecular_cloud']) > 0"
              size="small"
              type="warning"
              round
              effect="dark"
            >
              {{ sectionDiffCount(['grb', 'magnetar', 'stellar_flyby', 'molecular_cloud']) }}
            </el-tag>
          </span>
        </template>
        <el-form label-position="top">
          <el-alert
            title="以下 4 项为基于真实银河天体物理补齐的扩展机制（5° 窄喷流 GRB、磁星巨耀斑、按恒星密度 ρ★ 触发的恒星飞掠彗星雨、按银盘高度触发的分子云穿越）。仅开放机制启停与文明耐受/恢复校准，不改写物理定律。"
            type="info"
            show-icon
            :closable="false"
            style="margin-bottom: 16px"
          />

          <el-divider content-position="left">1. 远距伽马射线暴（GRB · 5° 窄喷流 · 300–4,500 ly）</el-divider>
          <el-form-item label="启用远距 GRB 定向喷流">
            <el-switch v-model="draft.grb.enabled" active-text="已启用" inactive-text="已关闭" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="扫描命中率 (/千年)">
                <el-input-number v-model="draft.grb.rate_per_1000yr" :min="0" :max="10" :step="0.002" :precision="4" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="保护期 (模拟年)">
                <el-input-number v-model="draft.grb.first_min_lead_years" :min="0" :max="2000" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="致死冗余系数">
                <el-input-number v-model="draft.grb.lethal_r_persist_factor" :min="0.5" :max="50" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="幸存冲击 / 远星失守 SDI">
                <el-input-number v-model="draft.grb.sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">2. 磁星巨耀斑（Magnetar Flare · 无预警电网解列）</el-divider>
          <el-form-item label="启用磁星巨耀斑">
            <el-switch v-model="draft.magnetar.enabled" active-text="已启用" inactive-text="已关闭" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="发生频次 (/千年)">
                <el-input-number v-model="draft.magnetar.rate_per_1000yr" :min="0" :max="20" :step="0.005" :precision="3" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="抢修工期 (年)">
                <el-input-number v-model="draft.magnetar.repair_years" :min="0" :max="500" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="免疫冗余门槛 (r_persist)">
                <el-input-number v-model="draft.magnetar.immune_r_persist" :min="0.5" :max="50" :step="0.2" :precision="1" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="基础 SDI 冲击">
                <el-input-number v-model="draft.magnetar.sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">3. 恒星近距飞掠 → 奥尔特云彗星雨（持续环境态）</el-divider>
          <el-form-item label="启用恒星飞掠彗星雨">
            <el-switch v-model="draft.stellar_flyby.enabled" active-text="已启用" inactive-text="已关闭" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="太阳邻域基准频次 (/千年)">
                <el-input-number v-model="draft.stellar_flyby.base_rate_per_1000yr" :min="0" :max="20" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">实际频次自动按当地恒星密度 ρ★/ρ☉ 缩放</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="彗星雨持续时长 (模拟年)">
                <el-input-number v-model="draft.stellar_flyby.shower_duration_years" :min="5" :max="5000" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="期间撞击率放大倍数">
                <el-input-number v-model="draft.stellar_flyby.impact_rate_multiplier" :min="1" :max="50" :step="0.5" :precision="1" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="飞掠 SDI 冲击">
                <el-input-number v-model="draft.stellar_flyby.sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">4. 穿越致密分子云（GMC · 持续星际消光态）</el-divider>
          <el-form-item label="启用分子云穿越">
            <el-switch v-model="draft.molecular_cloud.enabled" active-text="已启用" inactive-text="已关闭" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="银盘基准频次 (/千年)">
                <el-input-number v-model="draft.molecular_cloud.base_rate_per_1000yr" :min="0" :max="20" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">自动按银盘高度 |z| 与旋臂不稳定度缩放</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="穿越持续时长 (模拟年)">
                <el-input-number v-model="draft.molecular_cloud.passage_duration_years" :min="5" :max="5000" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="额外电磁波消光 (+/ly)">
                <el-input-number v-model="draft.molecular_cloud.extinction_delta_per_ly" :min="0" :max="0.1" :step="0.001" :precision="4" controls-position="right" style="width: 100%" />
                <div class="field-help">仅削弱 EM 观测信噪比，不影响中微子与引力波</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="维生负荷倍率 / SDI 冲击">
                <el-input-number v-model="draft.molecular_cloud.habitat_load_multiplier" :min="1" :max="10" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
      </el-tab-pane>

      <!-- Tab 3: Post-Disaster Recovery -->
      <el-tab-pane name="recovery">
        <template #label>
          <span class="tab-label">
            <span>灾后恢复机制</span>
            <el-tag v-if="sectionDiffCount(['recovery']) > 0" size="small" type="warning" round effect="dark">{{ sectionDiffCount(['recovery']) }}</el-tag>
          </span>
        </template>
        <el-form label-position="top">
          <el-divider content-position="left">母系主网受损与抢修恢复</el-divider>
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="基础主网抢修工期（模拟年）">
                <el-input-number v-model="draft.recovery.base_repair_years" :min="0.5" :max="500" :step="0.5" :precision="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.recovery.base_repair_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="单次撞击备件消耗（吨）">
                <el-input-number v-model="draft.recovery.grid_parts_per_impact_t" :min="0" :max="500" :step="0.5" :precision="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.recovery.grid_parts_per_impact_t }} t（自动从通用库存扣除）</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="备件缺口翻修工期（年 / 吨）">
                <el-input-number v-model="draft.recovery.rebuild_years_per_t" :min="0.05" :max="100" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.recovery.rebuild_years_per_t }} 年/吨</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="全局抢修速度倍率">
                <el-input-number v-model="draft.recovery.repair_speed_multiplier" :min="0.05" :max="50" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">乘以工坊/存续能力抢修效率 · 默认 1.00×</div>
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">母星失守 · 指挥核应急移交</el-divider>
          <el-form-item label="允许向幸存远端据点自动移交指挥核">
            <el-switch v-model="draft.recovery.core_handover_enabled" active-text="允许移交续存" inactive-text="关闭（母星毁即灭绝）" />
          </el-form-item>
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="移交后能级 K 损失">
                <el-input-number v-model="draft.recovery.core_handover_k_drop" :min="0" :max="0.5" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.recovery.core_handover_k_drop }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="移交 SDI 脉冲上限（0–1）">
                <el-input-number v-model="draft.recovery.core_handover_sdi_cap" :min="0" :max="1" :step="0.01" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.recovery.core_handover_sdi_cap }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="超新星移交 SDI 系数">
                <el-input-number v-model="draft.recovery.core_handover_sdi_factor" :min="0" :max="5" :step="0.02" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_HAZARDS_CATALOG.recovery.core_handover_sdi_factor }} × λ_b4</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
      </el-tab-pane>

      <!-- Tab 4: Extensible Custom Hazard Catalog -->
      <el-tab-pane name="custom">
        <template #label>
          <span class="tab-label">
            <span>自定义天灾目录 ({{ draft.custom_events.length }})</span>
            <el-tag v-if="sectionDiffCount(['custom_events']) > 0" size="small" type="warning" round effect="dark">
              {{ sectionDiffCount(['custom_events']) }}
            </el-tag>
          </span>
        </template>

        <div class="custom-split">
          <div class="custom-list-col">
            <div class="col-head">
              <el-input v-model="customQuery" clearable placeholder="搜索天灾模板…" :prefix-icon="Search" />
              <el-button type="primary" plain :icon="Plus" @click="addCustomHazard">新增</el-button>
            </div>
            <el-empty v-if="draft.custom_events.length === 0" description="暂无自定义天灾，点击上方新增" :image-size="60" />
            <div v-else class="custom-list">
              <div
                v-for="idx in visibleCustomIndices"
                :key="idx"
                class="custom-item"
                :class="{ active: selectedCustomIdx === idx }"
                @click="selectedCustomIdx = idx"
              >
                <div class="custom-row">
                  <strong>{{ draft.custom_events[idx]!.name['zh-CN'] || '未命名天灾' }}</strong>
                  <el-tag :type="draft.custom_events[idx]!.enabled ? 'success' : 'info'" size="small">
                    {{ draft.custom_events[idx]!.enabled ? '启用' : '停用' }}
                  </el-tag>
                </div>
                <div class="custom-row">
                  <code class="sub-code">{{ draft.custom_events[idx]!.id }}</code>
                  <el-tag :type="severityTagType(draft.custom_events[idx]!.severity)" size="small" effect="plain">
                    {{ severityLabel(draft.custom_events[idx]!.severity) }}
                  </el-tag>
                </div>
              </div>
            </div>
          </div>

          <div class="custom-detail-col">
            <el-empty v-if="!selectedCustom" description="请在左侧选择或新建一个自定义天灾模板" />
            <el-form v-else label-position="top">
              <div class="detail-head">
                <div class="title-badges">
                  <strong>{{ selectedCustom.name['zh-CN'] || '自定义天灾' }}</strong>
                  <el-switch v-model="selectedCustom.enabled" active-text="启用自动排程" inactive-text="仅演练/停用" />
                </div>
                <el-popconfirm title="确认删除此自定义天灾模板？（已发生的历史日志保留原文）" @confirm="removeCustomHazard(selectedCustomIdx)">
                  <template #reference>
                    <el-button type="danger" plain size="small" :icon="Delete">删除模板</el-button>
                  </template>
                </el-popconfirm>
              </div>

              <el-row :gutter="14">
                <el-col :xs="24" :md="8">
                  <el-form-item label="天灾标识 (id)">
                    <el-input v-model="selectedCustom.id" placeholder="coronal_grid_surge" />
                  </el-form-item>
                </el-col>
                <el-col :xs="24" :md="6">
                  <el-form-item label="严重程度">
                    <el-select v-model="selectedCustom.severity" style="width: 100%">
                      <el-option label="轻度 (minor)" value="minor" />
                      <el-option label="重大 (major)" value="major" />
                      <el-option label="灾难级 (catastrophic)" value="catastrophic" />
                    </el-select>
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="5">
                  <el-form-item label="频次 (/千年)">
                    <el-input-number v-model="selectedCustom.rate_per_1000yr" :min="0" :max="500" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="5">
                  <el-form-item label="最短间隔 (年)">
                    <el-input-number v-model="selectedCustom.min_interval_years" :min="1" :max="10000" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>

                <el-col :xs="24" :md="12">
                  <el-form-item label="中文标题"><el-input v-model="selectedCustom.name['zh-CN']" /></el-form-item>
                </el-col>
                <el-col :xs="24" :md="12">
                  <el-form-item label="英文标题"><el-input v-model="selectedCustom.name.en" /></el-form-item>
                </el-col>
                <el-col :xs="24" :md="12">
                  <el-form-item label="中文播报文案"><el-input v-model="selectedCustom.description['zh-CN']" type="textarea" :rows="3" /></el-form-item>
                </el-col>
                <el-col :xs="24" :md="12">
                  <el-form-item label="英文播报文案"><el-input v-model="selectedCustom.description.en" type="textarea" :rows="3" /></el-form-item>
                </el-col>
              </el-row>

              <el-divider content-position="left">前置触发条件与免疫门槛</el-divider>
              <el-row :gutter="14">
                <el-col :xs="12" :md="6">
                  <el-form-item label="最低能级 K"><el-input-number v-model="selectedCustom.conditions.min_k" :min="0" :max="3" :step="0.05" :precision="2" controls-position="right" style="width: 100%" /></el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="最低世界数"><el-input-number v-model="selectedCustom.conditions.min_worlds" :min="1" :max="4" controls-position="right" style="width: 100%" /></el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="最低控制星数"><el-input-number v-model="selectedCustom.conditions.min_stars" :min="1" :max="100" controls-position="right" style="width: 100%" /></el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="免疫冗余 (0=不免疫)"><el-input-number v-model="selectedCustom.conditions.immune_r_persist" :min="0" :max="50" :step="0.5" :precision="1" controls-position="right" style="width: 100%" /></el-form-item>
                </el-col>
                <el-col :span="24">
                  <el-form-item label="适用母星光谱型">
                    <el-checkbox-group v-model="selectedCustom.conditions.spectral_types">
                      <el-checkbox v-for="sp in spectralOptions" :key="sp" :value="sp">{{ sp }} 型</el-checkbox>
                    </el-checkbox-group>
                  </el-form-item>
                </el-col>
              </el-row>

              <el-divider content-position="left">灾害后果与灾后恢复参数</el-divider>
              <el-row :gutter="14">
                <el-col :xs="24" :md="6">
                  <el-form-item label="中断母系主网">
                    <el-switch v-model="selectedCustom.effects.interrupt_grid" active-text="断电抢修" inactive-text="不断电" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="基础抢修工期 (年)">
                    <el-input-number v-model="selectedCustom.effects.repair_years" :disabled="!selectedCustom.effects.interrupt_grid" :min="0" :max="500" :step="1" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="抢修备件消耗 (吨)">
                    <el-input-number v-model="selectedCustom.effects.parts_required_t" :disabled="!selectedCustom.effects.interrupt_grid" :min="0" :max="500" :step="0.5" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="SDI 冲击脉冲 (0–1)">
                    <el-input-number v-model="selectedCustom.effects.sdi_pulse" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="能级 K 损伤 (0–0.5)">
                    <el-input-number v-model="selectedCustom.effects.k_drop" :min="0" :max="0.5" :step="0.005" :precision="3" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
              </el-row>

              <el-divider content-position="left">可选：持续环境态（Environmental Regime）</el-divider>
              <el-form-item label="附带持续性环境窗口">
                <el-switch
                  :model-value="!!selectedCustom.effects.regime"
                  active-text="激活多百年环境态"
                  inactive-text="仅瞬时结算"
                  @update:model-value="(val: string | number | boolean) => toggleCustomRegime(selectedCustom!, Boolean(val))"
                />
              </el-form-item>
              <el-row v-if="selectedCustom.effects.regime" :gutter="14">
                <el-col :xs="12" :md="6">
                  <el-form-item label="持续时长 (年)">
                    <el-input-number v-model="selectedCustom.effects.regime.duration_years" :min="1" :max="5000" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="撞击率倍率">
                    <el-input-number v-model="selectedCustom.effects.regime.impact_rate_mult" :min="0.1" :max="50" :step="0.5" :precision="1" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="额外 EM 消光 (+/ly)">
                    <el-input-number v-model="selectedCustom.effects.regime.extinction_delta_per_ly" :min="0" :max="0.1" :step="0.001" :precision="4" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
                <el-col :xs="12" :md="6">
                  <el-form-item label="维生负荷倍率">
                    <el-input-number v-model="selectedCustom.effects.regime.habitat_load_mult" :min="0.5" :max="10" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
                  </el-form-item>
                </el-col>
              </el-row>
            </el-form>
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <ReleaseHistoryDrawer
      v-if="liveRelease && draft"
      :open="historyOpen"
      module="hazards"
      module-title="天灾与灾后恢复"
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
.field-help { font-size: 12px; color: #6b7280; margin-top: 4px; line-height: 1.4; }
.custom-split {
  display: grid;
  grid-template-columns: 270px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}
.col-head {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}
.custom-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 580px;
  overflow-y: auto;
}
.custom-item {
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  cursor: pointer;
  background: #ffffff;
  transition: border-color 0.15s, background-color 0.15s;
}
.custom-item:hover { border-color: #93c5fd; background: #f8fafc; }
.custom-item.active { border-color: #1677ff; background: #eff6ff; }
.custom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}
.custom-row + .custom-row { margin-top: 4px; }
.sub-code { font-size: 11px; color: #6b7280; }
.detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid #ebeef5;
  flex-wrap: wrap;
}
@media (max-width: 900px) {
  .custom-split { grid-template-columns: 1fr; }
}
</style>
