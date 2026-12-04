<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Clock, Refresh, RefreshLeft, Upload } from '@element-plus/icons-vue';
import {
  DEFAULT_MECHANICS,
  mechanicsConfigSchema,
  mechanicsReleaseSchema,
  type MechanicsConfig,
  type MechanicsRelease,
  type RayType,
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
  { key: 'construction', label: '建设与基础设施', desc: '设施基准吨位、主网抢修备件、4 级科技基础工期与构件消耗。' },
  { key: 'expedition', label: '远征与货运', desc: '货舱上限、年产能、参考载荷及每光年舰船损毁/建站风险率。' },
  { key: 'stability', label: '稳定度 SDI', desc: '自毁泊松时钟拐点、危机触发阈值与延迟/冲击指数衰减周期。' },
  { key: 'hazards', label: '天灾 B1–B4', desc: 'B1a 撞击基准频次、基础预警窗口、撞击损耗与 B4 参考通量。' },
  { key: 'stealth', label: '隐匿与热沉', desc: '绝热热沉容量、主动排热倍率、过载速率、磁暴压制时长及电磁可见度。' },
  { key: 'operations', label: '信标与打击', desc: '8 类信标/打击启用开关、解锁等级、冷却年数、热反冲及成就窗口。' },
  { key: 'sentinel', label: 'L1 哨兵', desc: '离线设防宽限期、槽位冷却、高 SDI 触发线与热沉自动排热触发线。' },
  { key: 'dyson', label: '戴森云热力学', desc: '恒星光度并网换算、轨道带高、簇角宽及安全轨道/散热下限。' },
];

const rayRowsMeta: Array<{ key: RayType; name: string; kind: '信标' | '打击' }> = [
  { key: 'ping', name: '射电 PING (1.00c)', kind: '信标' },
  { key: 'laser', name: '近红外激光 (1.00c)', kind: '信标' },
  { key: 'decoy_probe', name: '亚光速诱饵 (0.25c)', kind: '信标' },
  { key: 'kinetic_pulse', name: '动能脉冲 (0.50c)', kind: '打击' },
  { key: 'rkv', name: '制导 RKV (0.85c)', kind: '打击' },
  { key: 'berserker', name: '狂战机群 (0.25c)', kind: '打击' },
  { key: 'dyson_beam', name: '尼科尔–戴森光束 (1.00c)', kind: '打击' },
  { key: 'induce_grb', name: '诱导超新星 (1.00c)', kind: '打击' },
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
          <p>发布后立即热生效于服务端仿真核与指令校验；未发布时自动回退内置默认基线，兼容旧存档。</p>
        </div>
        <div class="toolbar-actions">
          <el-button :icon="Clock" :disabled="busy || !liveRelease" @click="historyOpen = true">版本历史 / Diff</el-button>
          <el-button :icon="Refresh" :disabled="busy" @click="load">重新载入</el-button>
          <el-popconfirm title="确认将全部 8 个分类草稿重置为出厂默认？" @confirm="resetAll">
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
            <el-col :xs="24" :md="12">
              <el-form-item>
                <template #label>
                  <span>设施基准吨位 (t) <code class="field-key">facility_reference_t</code></span>
                  <el-tag v-if="isModified('construction', 'facility_reference_t', draft.construction.facility_reference_t)" size="small" type="warning">已改动</el-tag>
                </template>
                <el-input-number v-model="draft.construction.facility_reference_t" :min="1" :max="1000" :step="1" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.facility_reference_t }} t · 能源站/工坊新建默认扩建规模与负载基准</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item>
                <template #label>
                  <span>单次撞击主网备件需求 (t) <code class="field-key">grid_parts_per_impact_t</code></span>
                  <el-tag v-if="isModified('construction', 'grid_parts_per_impact_t', draft.construction.grid_parts_per_impact_t)" size="small" type="warning">已改动</el-tag>
                </template>
                <el-input-number v-model="draft.construction.grid_parts_per_impact_t" :min="0" :max="500" :step="0.5" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.grid_parts_per_impact_t }} t · B1a 断电优先动用维修储备</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label><span>初始采矿能源占比 <code class="field-key">base_extraction_share</code></span></template>
                <el-input-number v-model="draft.construction.base_extraction_share" :min="0" :max="1" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.base_extraction_share }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label><span>原料仓容量上限 (t) <code class="field-key">raw_capacity_t</code></span></template>
                <el-input-number v-model="draft.construction.raw_capacity_t" :min="1" :max="10000" :step="5" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.raw_capacity_t }} t</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item>
                <template #label><span>缺件翻修工期 (年/t) <code class="field-key">rebuild_years_per_t</code></span></template>
                <el-input-number v-model="draft.construction.rebuild_years_per_t" :min="0.05" :max="100" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.rebuild_years_per_t }} 年/吨</div>
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">科技 1–4 级工期与耗材曲线</el-divider>
          <el-row :gutter="14">
            <el-col v-for="lv in 4" :key="`ty-${lv}`" :xs="12" :md="6">
              <el-form-item :label="`Lv.${lv} 基础工期（模拟年）`">
                <el-input-number v-model="draft.construction.tech_years[lv - 1]" :min="1" :max="2000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.tech_years[lv - 1] }} 年</div>
              </el-form-item>
            </el-col>
          </el-row>
          <el-row :gutter="14">
            <el-col v-for="lv in 4" :key="`tm-${lv}`" :xs="12" :md="6">
              <el-form-item :label="`Lv.${lv} 构件消耗（吨）`">
                <el-input-number v-model="draft.construction.tech_materials_t[lv - 1]" :min="1" :max="5000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.construction.tech_materials_t[lv - 1] }} t</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 2. Expedition -->
        <el-form v-else-if="d.key === 'expedition'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="货舱最大库存 (t)">
                <el-input-number v-model="draft.expedition.freight_capacity_t" :min="1" :max="10000" controls-position="right" style="width: 100%" />
                <div class="field-help">freight_capacity_t · 默认 {{ DEFAULT_MECHANICS.expedition.freight_capacity_t }} t</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="据点年货运产出 (t/yr)">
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
            <el-col :xs="24" :md="12">
              <el-form-item label="舰船每光年损毁率">
                <el-input-number v-model="draft.expedition.ship_loss_rate_per_ly" :min="0" :max="1" :step="0.001" :precision="4" controls-position="right" style="width: 100%" />
                <div class="field-help">ship_loss_rate_per_ly · 默认 {{ DEFAULT_MECHANICS.expedition.ship_loss_rate_per_ly }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="工程每光年失败基准率">
                <el-input-number v-model="draft.expedition.work_hazard_rate_per_ly" :min="0" :max="1" :step="0.001" :precision="4" controls-position="right" style="width: 100%" />
                <div class="field-help">work_hazard_rate_per_ly · 默认 {{ DEFAULT_MECHANICS.expedition.work_hazard_rate_per_ly }}</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 3. Stability -->
        <el-form v-else-if="d.key === 'stability'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="低 SDI 拐点致命年率">
                <el-input-number v-model="draft.stability.fatal_low_rate" :min="0" :max="1" :step="0.0001" :precision="5" controls-position="right" style="width: 100%" />
                <div class="field-help">fatal_low_rate · 默认 {{ DEFAULT_MECHANICS.stability.fatal_low_rate }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="SDI 风险拐点（0–1）">
                <el-input-number v-model="draft.stability.fatal_knee_sdi" :min="0.05" :max="0.95" :step="0.01" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">fatal_knee_sdi · 默认 {{ DEFAULT_MECHANICS.stability.fatal_knee_sdi }}（38% 刻度线）</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="高 SDI 二次加速系数">
                <el-input-number v-model="draft.stability.fatal_high_coeff" :min="0" :max="10" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">fatal_high_coeff · 默认 {{ DEFAULT_MECHANICS.stability.fatal_high_coeff }}</div>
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
              <el-form-item label="B1a 区域撞击频次 (/千年)">
                <el-input-number v-model="draft.hazards.b1a_rate_per_1000yr" :min="0" :max="100" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.b1a_rate_per_1000yr }} 次/千年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="B1 基础预警窗口 (模拟年)">
                <el-input-number v-model="draft.hazards.b1_base_warning_years" :min="1" :max="500" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.b1_base_warning_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="B4 参考致死通量 (J/m²)">
                <el-input-number v-model="draft.hazards.b4_fluence_ref_j_m2" :min="1000" :max="1e15" :step="1000000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.b4_fluence_ref_j_m2.toExponential(1) }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="B1a 基准 K 值损伤">
                <el-input-number v-model="draft.hazards.b1a_damage_k_base" :min="0" :max="1" :step="0.005" :precision="4" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.b1a_damage_k_base }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="B1a 基准 SDI 冲击脉冲">
                <el-input-number v-model="draft.hazards.b1a_sdi_pulse_base" :min="0" :max="1" :step="0.01" :precision="3" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.hazards.b1a_sdi_pulse_base }}</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 5. Stealth -->
        <el-form v-else-if="d.key === 'stealth'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="8">
              <el-form-item label="热沉满蓄标称年限 (年)">
                <el-input-number v-model="draft.stealth.heat_sink_years" :min="1" :max="5000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stealth.heat_sink_years }} 年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="热沉捕获比例">
                <el-input-number v-model="draft.stealth.heat_sink_fill_frac" :min="0.05" :max="1" :step="0.001" :precision="4" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stealth.heat_sink_fill_frac }}</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="8">
              <el-form-item label="主动排热净倍率">
                <el-input-number v-model="draft.stealth.heat_vent_net_factor" :min="0.1" :max="100" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stealth.heat_vent_net_factor }}×（44.73 年净排）</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="满蓄后过载增速 (百分点/年)">
                <el-input-number v-model="draft.stealth.heat_overload_pct_per_yr" :min="0" :max="100" :step="0.1" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 +{{ DEFAULT_MECHANICS.stealth.heat_overload_pct_per_yr }}%/年</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="B3 磁暴压制隐匿时长 (年)">
                <el-input-number v-model="draft.stealth.suppress_duration_years" :min="0" :max="1000" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.stealth.suppress_duration_years }} 模拟年</div>
              </el-form-item>
            </el-col>
          </el-row>

          <el-divider content-position="left">各姿态电磁 / 红外可见度倍率</el-divider>
          <el-row :gutter="14">
            <el-col :xs="12" :md="8">
              <el-form-item label="EMCON (Lv.1)"><el-input-number v-model="draft.stealth.em_visibility.emcon" :min="0.00001" :max="10" :step="0.01" :precision="4" controls-position="right" style="width: 100%" /></el-form-item>
            </el-col>
            <el-col :xs="12" :md="8">
              <el-form-item label="半球前向 (Lv.2)"><el-input-number v-model="draft.stealth.em_visibility.hemisphere_front" :min="0.00001" :max="10" :step="0.01" :precision="4" controls-position="right" style="width: 100%" /></el-form-item>
            </el-col>
            <el-col :xs="12" :md="8">
              <el-form-item label="半球背向 (Lv.2)"><el-input-number v-model="draft.stealth.em_visibility.hemisphere_back" :min="0.00001" :max="20" :step="0.05" :precision="3" controls-position="right" style="width: 100%" /></el-form-item>
            </el-col>
            <el-col :xs="12" :md="8">
              <el-form-item label="绝热热沉 (Lv.3)"><el-input-number v-model="draft.stealth.em_visibility.heat_sink" :min="0.00001" :max="10" :step="0.001" :precision="4" controls-position="right" style="width: 100%" /></el-form-item>
            </el-col>
            <el-col :xs="12" :md="8">
              <el-form-item label="主动排热 (Lv.3)"><el-input-number v-model="draft.stealth.em_visibility.vent_sink" :min="0.00001" :max="50" :step="0.1" :precision="2" controls-position="right" style="width: 100%" /></el-form-item>
            </el-col>
            <el-col :xs="12" :md="8">
              <el-form-item label="冷尘拟态 (Lv.4)"><el-input-number v-model="draft.stealth.em_visibility.blackbody_mimic" :min="0.000001" :max="10" :step="0.0001" :precision="5" controls-position="right" style="width: 100%" /></el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 6. Operations -->
        <div v-else-if="d.key === 'operations'">
          <el-form label-position="top">
            <el-row :gutter="18">
              <el-col :xs="24" :md="12">
                <el-form-item label="波壳潜伏者达标时长 (模拟年)">
                  <el-input-number v-model="draft.operations.lurk_achievement_years" :min="1" :max="500" controls-position="right" style="width: 100%" />
                  <div class="field-help">默认 {{ DEFAULT_MECHANICS.operations.lurk_achievement_years }} 年</div>
                </el-form-item>
              </el-col>
              <el-col :xs="24" :md="12">
                <el-form-item label="方舟加减速羽流暴露期 (模拟年)">
                  <el-input-number v-model="draft.operations.migration_plume_years" :min="1" :max="200" controls-position="right" style="width: 100%" />
                  <div class="field-help">默认 {{ DEFAULT_MECHANICS.operations.migration_plume_years }} 年</div>
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>

          <el-divider content-position="left">8 类定向信标与相对论打击参数矩阵</el-divider>
          <el-table :data="rayRowsMeta" border stripe style="width: 100%">
            <el-table-column label="载荷类型" min-width="200">
              <template #default="{ row }">
                <strong>{{ row.name }}</strong>
                <div><code class="field-key">{{ row.key }}</code></div>
              </template>
            </el-table-column>
            <el-table-column label="分类" width="90" align="center">
              <template #default="{ row }">
                <el-tag :type="row.kind === '信标' ? 'primary' : 'danger'" size="small">{{ row.kind }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="运行态启用" width="110" align="center">
              <template #default="{ row }">
                <el-switch v-model="draft.operations.rays[row.key as RayType].enabled" />
              </template>
            </el-table-column>
            <el-table-column label="最低科技等级" width="150" align="center">
              <template #default="{ row }">
                <el-input-number v-model="draft.operations.rays[row.key as RayType].min_level" :min="1" :max="4" size="small" controls-position="right" style="width: 105px" />
              </template>
            </el-table-column>
            <el-table-column label="冷却（模拟年）" width="160" align="center">
              <template #default="{ row }">
                <el-input-number v-model="draft.operations.rays[row.key as RayType].cd_years" :min="0" :max="10000" size="small" controls-position="right" style="width: 115px" />
              </template>
            </el-table-column>
            <el-table-column label="热反冲（模拟年）" width="160" align="center">
              <template #default="{ row }">
                <el-input-number v-model="draft.operations.rays[row.key as RayType].recoil_years" :min="0" :max="1000" size="small" controls-position="right" style="width: 115px" />
              </template>
            </el-table-column>
          </el-table>
        </div>

        <!-- 7. Sentinel -->
        <el-form v-else-if="d.key === 'sentinel'" label-position="top">
          <el-row :gutter="18">
            <el-col :xs="24" :md="12">
              <el-form-item label="离线自动设防宽限期 (现实秒)">
                <el-input-number v-model="draft.sentinel.grace_period_real_s" :min="0" :max="3600" controls-position="right" style="width: 100%" />
                <div class="field-help">grace_period_real_s · 默认 {{ DEFAULT_MECHANICS.sentinel.grace_period_real_s }} 秒</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="单槽触发冷却 (现实秒)">
                <el-input-number v-model="draft.sentinel.slot_cooldown_real_s" :min="0" :max="3600" controls-position="right" style="width: 100%" />
                <div class="field-help">slot_cooldown_real_s · 默认 {{ DEFAULT_MECHANICS.sentinel.slot_cooldown_real_s }} 秒</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="高 SDI 哨兵触发阈值 (%)">
                <el-input-number v-model="draft.sentinel.sdi_trigger_threshold" :min="10" :max="100" controls-position="right" style="width: 100%" />
                <div class="field-help">sdi_trigger_threshold · 默认 {{ DEFAULT_MECHANICS.sentinel.sdi_trigger_threshold }}%</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="热沉自动排热触发阈值 (%)">
                <el-input-number v-model="draft.sentinel.heat_sink_trigger_pct" :min="10" :max="100" controls-position="right" style="width: 100%" />
                <div class="field-help">heat_sink_trigger_pct · 默认 {{ DEFAULT_MECHANICS.sentinel.heat_sink_trigger_pct }}%</div>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>

        <!-- 8. Dyson -->
        <el-form v-else label-position="top">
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
              <el-form-item label="最低安全轨道下限 (AU)">
                <el-input-number v-model="draft.dyson.min_orbit_au_floor" :min="0.05" :max="4" :step="0.05" :precision="2" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.dyson.min_orbit_au_floor }} AU</div>
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="被动散热温度下限 (K)">
                <el-input-number v-model="draft.dyson.min_radiator_k_floor" :min="10" :max="300" controls-position="right" style="width: 100%" />
                <div class="field-help">默认 {{ DEFAULT_MECHANICS.dyson.min_radiator_k_floor }} K</div>
              </el-form-item>
            </el-col>
          </el-row>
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
