<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Clock, Refresh, RefreshLeft, Upload } from '@element-plus/icons-vue';
import {
  DEFAULT_MECHANICS,
  mechanicsConfigSchema,
  mechanicsReleaseSchema,
  type MechanicsConfig,
  type MechanicsRelease,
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

type DomainKey = keyof MechanicsConfig;

const domains: Array<{ key: DomainKey; label: string; desc: string }> = [
  { key: 'construction', label: '建设与基础设施', desc: '能源/工坊基准吨位、观测台/防卫基准吨位、扩建世界耗材工期与主网抢修速度。' },
  { key: 'expedition', label: '远征与货运', desc: '单库存上限、空间能力扩容系数、年产构件速率、参考载荷及每光年航行/建站风险率。' },
  { key: 'stability', label: '稳定度与自治护航', desc: 'SDI 风险拐点（38%）、危机触发阈值、延迟/冲击衰减周期与过载自动转自治阈值。' },
  { key: 'hazards', label: '宇宙天灾', desc: '小天体撞击频次、基础预警窗口、撞击/磁暴 SDI 冲击及近邻超新星参考通量。' },
  { key: 'beacon', label: '和平射电信标', desc: '1.00c 光速问候信标发射冷却时间（模拟年）。' },
  { key: 'dyson', label: '戴森云热力学', desc: '恒星光度并网换算、轨道带高、簇角宽及锁定热力学下限。' },
  { key: 'propulsion', label: '亚光速推进范式', desc: '随空间与能源能力解锁更高亚光速巡航阶梯（严格 < c），并联动分子云星际介质冲刷损耗。' },
];

const liveRelease = ref<MechanicsRelease | null>(null);
const draft = ref<MechanicsConfig | null>(null);
const activeDomain = ref<DomainKey>('construction');
const busy = ref(false);
const historyOpen = ref(false);

const pendingDiffCount = computed(() => {
  if (!liveRelease.value || !draft.value) return 0;
  return diffJsonPaths(liveRelease.value.catalog, draft.value).length;
});

function domainDiffCount(key: DomainKey): number {
  if (!liveRelease.value || !draft.value) return 0;
  return diffJsonPaths(liveRelease.value.catalog[key], draft.value[key]).length;
}

function isModified(section: DomainKey, field: string, value: unknown): boolean {
  const def = (DEFAULT_MECHANICS[section] as Record<string, unknown>)[field];
  return JSON.stringify(def) !== JSON.stringify(value);
}

async function load() {
  busy.value = true;
  try {
    const rel = await props.api.getRelease('mechanics');
    liveRelease.value = rel;
    draft.value = structuredClone(rel.catalog);
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '载入机制配置失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function publish() {
  if (!liveRelease.value || !draft.value || busy.value) return;
  const payload: MechanicsRelease = { revision: liveRelease.value.revision, catalog: draft.value };
  const valid = mechanicsReleaseSchema.safeParse(payload);
  if (!valid.success) {
    const issue = valid.error.issues[0]!;
    emit('notify', `校验未通过：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  busy.value = true;
  try {
    const published = await props.api.publishRelease('mechanics', valid.data);
    liveRelease.value = published;
    draft.value = structuredClone(published.catalog);
    emit('published', published.revision);
    emit('notify', `机制参数已发布至 v${published.revision}，服务端实时生效。`, 'ok');
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '发布机制参数失败', 'err');
  } finally {
    busy.value = false;
  }
}

function resetDomain(key: DomainKey) {
  if (!draft.value) return;
  (draft.value as Record<string, unknown>)[key] = structuredClone(DEFAULT_MECHANICS[key]);
  emit('notify', `已将「${domains.find(d => d.key === key)?.label}」恢复为出厂默认值（尚未发布）。`, 'info');
}

function resetAll() {
  draft.value = structuredClone(DEFAULT_MECHANICS);
  emit('notify', '已将全部机制草稿恢复为内置默认参数（尚未发布）。', 'info');
}

function onRolledBack(payload: { revision: number; catalog: unknown }) {
  const parsed = mechanicsConfigSchema.parse(payload.catalog);
  liveRelease.value = { revision: payload.revision, catalog: structuredClone(parsed) };
  draft.value = structuredClone(parsed);
  emit('published', payload.revision);
}

function onImportedDraft(raw: unknown) {
  const parsed = mechanicsConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    emit('notify', `导入校验失败：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  draft.value = parsed.data;
  historyOpen.value = false;
  emit('notify', '已导入 JSON 到草稿，请核对后点击发布。', 'ok');
}

onMounted(() => { void load(); });
</script>

<template>
  <div class="page-stack" v-loading="busy && !draft">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <div class="title-badges">
            <h2>机制数值中心</h2>
            <el-tag v-if="liveRelease" type="primary" effect="light" size="small" class="mono">线上 v{{ liveRelease.revision }}</el-tag>
            <el-tag v-if="pendingDiffCount > 0" type="warning" effect="dark" size="small">未发布改动 {{ pendingDiffCount }} 项</el-tag>
          </div>
          <p>发布后立即热生效于服务端仿真核与指令校验；未发布时自动回退内置默认基线。</p>
        </div>
        <div class="toolbar-actions">
          <el-button :icon="Clock" :disabled="busy || !liveRelease" @click="historyOpen = true">版本历史 / Diff</el-button>
          <el-button :icon="Refresh" :disabled="busy" @click="load">重新载入</el-button>
          <el-popconfirm title="确认将全部 6 个分类草稿重置为出厂默认？" @confirm="resetAll">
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

    <el-tabs v-if="draft" v-model="activeDomain" type="border-card" class="mech-tabs">
      <el-tab-pane v-for="d in domains" :key="d.key" :name="d.key">
        <template #label>
          <span class="tab-label">
            <span>{{ d.label }}</span>
            <el-tag v-if="domainDiffCount(d.key) > 0" size="small" type="warning" round effect="dark" class="tab-badge">
              {{ domainDiffCount(d.key) }}
            </el-tag>
          </span>
        </template>

        <div class="pane-head">
          <span class="pane-desc">{{ d.desc }}</span>
          <el-button size="small" plain :icon="RefreshLeft" @click="resetDomain(d.key)">恢复本类默认</el-button>
        </div>

        <!-- 1. Construction -->
        <el-form v-if="d.key === 'construction'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label>
                  <span>生产设施基准吨位 (t) <code class="field-key">facility_reference_t</code></span>
                  <el-tag v-if="isModified('construction', 'facility_reference_t', draft.construction.facility_reference_t)" size="small" type="warning">已改动</el-tag>
                </template>
                <el-input-number v-model="draft.construction.facility_reference_t" :min="1" :max="1000" :step="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.facility_reference_t }} t · 能源站/工坊默认扩建规模</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label>
                  <span>仪器设施基准吨位 (t) <code class="field-key">instrument_reference_t</code></span>
                  <el-tag v-if="isModified('construction', 'instrument_reference_t', draft.construction.instrument_reference_t)" size="small" type="warning">已改动</el-tag>
                </template>
                <el-input-number v-model="draft.construction.instrument_reference_t" :min="1" :max="1000" :step="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.instrument_reference_t }} t · 深空观测台/行星防卫阵列启建门槛</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label>
                  <span>扩建栖居世界耗材 (t) <code class="field-key">world_up_materials_t</code></span>
                </template>
                <el-input-number v-model="draft.construction.world_up_materials_t" :min="1" :max="1000" :step="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.world_up_materials_t }} t</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label><span>扩建栖居世界工期 (模拟年) <code class="field-key">world_up_years</code></span></template>
                <el-input-number v-model="draft.construction.world_up_years" :min="1" :max="1000" :step="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.world_up_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label><span>撞击主网抢修耗材 (t) <code class="field-key">grid_parts_per_impact_t</code></span></template>
                <el-input-number v-model="draft.construction.grid_parts_per_impact_t" :min="0" :max="500" :step="0.5" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.grid_parts_per_impact_t }} t</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label><span>缺料抢修折算工期 (年/t) <code class="field-key">rebuild_years_per_t</code></span></template>
                <el-input-number v-model="draft.construction.rebuild_years_per_t" :min="0.05" :max="100" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.rebuild_years_per_t }} 年/吨</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="启用单行星表壳资源边界">
                <el-switch v-model="draft.construction.planetary_depletion_enabled" active-text="已启用（扩建轨道工业解锁）" inactive-text="关闭" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="单行星易采表壳储量门槛 (t)">
                <el-input-number v-model="draft.construction.crustal_reserve_t" :disabled="!draft.construction.planetary_depletion_enabled" :min="20" :max="10000" controls-position="right" style="width: 100%" />
                <div class="field-help">单世界总装机超此值后开采效率衰减 · 默认 {{ DEFAULT_MECHANICS.construction.crustal_reserve_t }} t</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="单行星开采衰减下限比例">
                <el-input-number v-model="draft.construction.depletion_floor_ratio" :disabled="!draft.construction.planetary_depletion_enabled" :min="0.1" :max="1" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">推进 world_up (≥2 世界) 后立即恢复 100% · 默认 {{ DEFAULT_MECHANICS.construction.depletion_floor_ratio }}</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 2. Expedition -->
        <el-form v-else-if="d.key === 'expedition'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="母星基础构件仓上限 (t)">
                <el-input-number v-model="draft.expedition.freight_capacity_t" :min="1" :max="10000" controls-position="right" style="width: 100%" />
                <div class="field-help">freight_capacity_t · 默认 {{ DEFAULT_MECHANICS.expedition.freight_capacity_t }} t</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="每点「空间」能力扩容 (t)">
                <el-input-number v-model="draft.expedition.space_capacity_per_point_t" :min="0" :max="500" :step="0.5" controls-position="right" style="width: 100%" />
                <div class="field-help">space_capacity_per_point_t · 默认 +{{ DEFAULT_MECHANICS.expedition.space_capacity_per_point_t }} t/点</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="标准工坊年产构件 (t/yr)">
                <el-input-number v-model="draft.expedition.freight_t_per_year" :min="0.01" :max="1000" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">freight_t_per_year · 默认 {{ DEFAULT_MECHANICS.expedition.freight_t_per_year }} t/年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="标准建站参考载荷 (t)">
                <el-input-number v-model="draft.expedition.reference_payload_t" :min="1" :max="1000" controls-position="right" style="width: 100%" />
                <div class="field-help">reference_payload_t · 默认 {{ DEFAULT_MECHANICS.expedition.reference_payload_t }} t</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="舰船每光年损毁基准率">
                <el-input-number v-model="draft.expedition.ship_loss_rate_per_ly" :min="0" :max="1" :step="0.001" :precision="4" controls-position="right" style="width: 100%" />
                <div class="field-help">ship_loss_rate_per_ly · 默认 {{ DEFAULT_MECHANICS.expedition.ship_loss_rate_per_ly }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="建站每光年风险基准率">
                <el-input-number v-model="draft.expedition.work_hazard_rate_per_ly" :min="0" :max="1" :step="0.001" :precision="4" controls-position="right" style="width: 100%" />
                <div class="field-help">work_hazard_rate_per_ly · 默认 {{ DEFAULT_MECHANICS.expedition.work_hazard_rate_per_ly }}</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 3. Stability -->
        <el-form v-else-if="d.key === 'stability'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="6">
              <el-form-item label="拐点处致命基准年率">
                <el-input-number v-model="draft.stability.fatal_low_rate" :min="0" :max="1" :step="0.0001" :precision="5" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.fatal_low_rate }}（拐点以下为 0）</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="SDI 风险拐点（0–1）">
                <el-input-number v-model="draft.stability.fatal_knee_sdi" :min="0.05" :max="0.95" :step="0.01" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.fatal_knee_sdi }}（38% 刻度线）</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="高 SDI 二次加速系数">
                <el-input-number v-model="draft.stability.fatal_high_coeff" :min="0" :max="10" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.fatal_high_coeff }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="过载自动转自治阈值 (%)">
                <el-input-number v-model="draft.stability.auto_detach_sdi_threshold" :min="10" :max="100" :step="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.auto_detach_sdi_threshold }}%</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="内源危机触发阈值（0–1）">
                <el-input-number v-model="draft.stability.crisis_threshold_sdi" :min="0.05" :max="0.99" :step="0.01" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.crisis_threshold_sdi }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="危机相对致命率倍数">
                <el-input-number v-model="draft.stability.crisis_multiplier" :min="0" :max="20" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.crisis_multiplier }}×</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="延迟张力记忆周期 (年)">
                <el-input-number v-model="draft.stability.lag_decay_years" :min="1" :max="1000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.lag_decay_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="6">
              <el-form-item label="短期冲击衰减周期 (年)">
                <el-input-number v-model="draft.stability.pulse_decay_years" :min="1" :max="1000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stability.pulse_decay_years }} 年</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 4. Hazards -->
        <el-form v-else-if="d.key === 'hazards'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="小天体撞击基准频次 (/千年)">
                <el-input-number v-model="draft.hazards.impact_rate_per_1000yr" :min="0" :max="100" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.impact_rate_per_1000yr }} 次/千年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="撞击基础预警窗口 (模拟年)">
                <el-input-number v-model="draft.hazards.impact_base_warning_years" :min="1" :max="500" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.impact_base_warning_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="近邻超新星参考电离通量 (J/m²) [客观物理只读]">
                <el-input-number :model-value="DEFAULT_MECHANICS.hazards.supernova_fluence_ref_j_m2" disabled controls-position="right" style="width: 100%" />
                <div class="field-help">客观天体物理常量（1.0e5 J/m² @ 25 ly），已锁定不可修改</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="撞击基准 SDI 冲击脉冲">
                <el-input-number v-model="draft.hazards.impact_sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.impact_sdi_pulse_base }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="恒星磁暴基准 SDI 冲击脉冲">
                <el-input-number v-model="draft.hazards.storm_sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.storm_sdi_pulse_base }}</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 5. Beacon -->
        <el-form v-else-if="d.key === 'beacon'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="12">
              <el-form-item label="1.00c 问候信标冷却时长 (模拟年)">
                <el-input-number v-model="draft.beacon.ping_cooldown_years" :min="0" :max="1000" :step="0.5" :precision="1" controls-position="right" style="width: 100%" />
                <div class="field-help">ping_cooldown_years · 默认 {{ DEFAULT_MECHANICS.beacon.ping_cooldown_years }} 模拟年</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 6. Dyson -->
        <el-form v-else-if="d.key === 'dyson'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="太阳光度并网换算系数">
                <el-input-number v-model="draft.dyson.grid_units_per_solar_luminosity" :min="1" :max="10000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.dyson.grid_units_per_solar_luminosity }} 单位 / L☉</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="采光环带有效纬高">
                <el-input-number v-model="draft.dyson.belt_height" :min="0.02" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.dyson.belt_height }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="集群半角宽（圈数）">
                <el-input-number v-model="draft.dyson.arc_width" :min="0.01" :max="0.5" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.dyson.arc_width }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="最低安全轨道下限 (AU) [热力学只读]">
                <el-input-number :model-value="DEFAULT_MECHANICS.dyson.min_orbit_au_floor" disabled controls-position="right" style="width: 100%" />
                <div class="field-help">基于 1,200 K 结构黑体平衡极限计算，已锁定不可修改</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="被动散热温度下限 (K) [热力学只读]">
                <el-input-number :model-value="DEFAULT_MECHANICS.dyson.min_radiator_k_floor" disabled controls-position="right" style="width: 100%" />
                <div class="field-help">多层遮阳被动热平衡物理底线（40 K），已锁定不可修改</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 7. Sublight Propulsion -->
        <el-form v-else label-position="top">
          <el-row :gutter="18" style="margin-bottom: 12px">
            <el-col :xs="24" :md="12">
              <el-form-item label="启用多级亚光速推进演进（关闭则恒定 0.10c）">
                <el-switch v-model="draft.propulsion.enabled" active-text="已启用" inactive-text="锁死基线 0.10c" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="分子云穿越介质侵蚀敏感度">
                <el-input-number v-model="draft.propulsion.gmc_erosion_sensitivity" :min="0" :max="1000" :step="10" controls-position="right" style="width: 100%" />
                <div class="field-help">分子云穿越时船损倍率 = min(6, 1 + Δ消光 × 敏感度) · 默认 {{ DEFAULT_MECHANICS.propulsion.gmc_erosion_sensitivity }}</div>
              </el-form-item>
            </el-col>
          </el-row>
          <el-table :data="draft.propulsion.tiers" border stripe size="small">
            <el-table-column prop="id" label="推进范式" width="165">
              <template #default="{ row }"><code>{{ row.id }}</code></template>
            </el-table-column>
            <el-table-column label="巡航速度 (v/c, 严格 < c)" width="175">
              <template #default="{ row }">
                <el-input-number v-model="row.speed_c" :min="0.02" :max="0.85" :step="0.01" :precision="2" size="small" controls-position="right" style="width: 100%" />
              </template>
            </el-table-column>
            <el-table-column label="所需「空间」能力点" width="160">
              <template #default="{ row }">
                <el-input-number v-model="row.min_space_points" :min="0" :max="10000" size="small" controls-position="right" style="width: 100%" />
              </template>
            </el-table-column>
            <el-table-column label="所需「能源」能力点" width="160">
              <template #default="{ row }">
                <el-input-number v-model="row.min_energy_points" :min="0" :max="10000" size="small" controls-position="right" style="width: 100%" />
              </template>
            </el-table-column>
            <el-table-column label="高速星际介质冲刷倍率">
              <template #default="{ row }">
                <el-input-number v-model="row.ism_erosion_mult" :min="0.5" :max="10" :step="0.05" :precision="2" size="small" controls-position="right" style="width: 100%" />
              </template>
            </el-table-column>
          </el-table>
        </el-form>
      </el-tab-pane>
    </el-tabs>

    <ReleaseHistoryDrawer
      v-if="liveRelease && draft"
      :open="historyOpen"
      module="mechanics"
      module-title="机制数值中心"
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
.tab-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tab-badge {
  height: 18px;
  line-height: 16px;
  padding: 0 6px;
}
.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  margin-bottom: 16px;
  border-bottom: 1px solid #ebeef5;
  flex-wrap: wrap;
}
.pane-desc {
  font-size: 13px;
  color: #6b7280;
}
.field-key {
  font-size: 11px;
  color: #64748b;
  background: #f1f5f9;
  padding: 1px 5px;
  border-radius: 4px;
  margin-left: 4px;
}
.field-help {
  font-size: 12px;
  color: #6b7280;
  line-height: 1.4;
  margin-top: 4px;
}
</style>
