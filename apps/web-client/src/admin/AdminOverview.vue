<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { DataAnalysis, Document, Location, Refresh, Right, User } from '@element-plus/icons-vue';
import type { AdminOverview, GameplayModule } from '@stars/contracts';
import { formatIsoTime, type AdminApiClient } from './admin-api.js';

const props = defineProps<{
  api: AdminApiClient;
}>();

const emit = defineEmits<{
  navigate: [section: 'mechanics' | 'hazards' | 'phenomena' | 'crises' | 'enums' | 'exploration' | 'ops'];
  notify: [message: string, tone?: 'info' | 'ok' | 'err'];
}>();

const loading = ref(false);
const overview = ref<AdminOverview | null>(null);

const moduleMeta: Record<GameplayModule, { title: string; desc: string; target: 'mechanics' | 'hazards' | 'phenomena' | 'crises' | 'enums' | 'exploration'; tagType: '' | 'success' | 'warning' | 'primary' | 'danger' }> = {
  mechanics: {
    title: '机制数值中心',
    desc: '热发布调整建设设施、远征货运、亚光速推进阶梯、稳定度 SDI、和平射电信标与戴森云核心参数。',
    target: 'mechanics',
    tagType: 'primary',
  },
  hazards: {
    title: '天灾与灾后恢复',
    desc: '配置外源天体灾害（撞击/风暴/超新星/GRB/磁星/飞掠/分子云）、灾后抢修、指挥核移交及自定义天灾目录。',
    target: 'hazards',
    tagType: 'danger',
  },
  phenomena: {
    title: '深空多信使事件',
    desc: '在固定光锥与望远镜物理法则之上，扩展深空引力波/射电/红外/中微子观测源目录。',
    target: 'phenomena',
    tagType: 'primary',
  },
  crises: {
    title: '内源危机与大过滤器',
    desc: '校准文明社会学分裂阈值、重型护盾门槛与按能级涌现的自定义文明内源危机目录。',
    target: 'crises',
    tagType: 'warning',
  },
  enums: {
    title: '枚举与文案字典',
    desc: '集中纳管全游戏核心枚举、中英文名称与说明、启用开关及 i18n 动态覆盖。',
    target: 'enums',
    tagType: 'success',
  },
  exploration: {
    title: '星系调查目录',
    desc: '配置调查地点、发现日志、中英文文案、母星系/外星系概率与远古遗迹判定。',
    target: 'exploration',
    tagType: 'warning',
  },
};

const moduleRows = computed(() => {
  if (!overview.value) return [];
  return overview.value.modules.map(m => ({
    ...m,
    title: moduleMeta[m.module].title,
    desc: moduleMeta[m.module].desc,
    target: moduleMeta[m.module].target,
    tagType: moduleMeta[m.module].tagType,
  }));
});

const funnelStats = computed(() => {
  const d7 = overview.value?.funnel?.last_7d ?? {};
  const d30 = overview.value?.funnel?.last_30d ?? {};
  const g7 = (k: string) => d7[k] ?? 0;
  const g30 = (k: string) => d30[k] ?? 0;
  const pct = (num: number, den: number) => (den > 0 ? `${((100 * num) / den).toFixed(1)}%` : '—');
  const sub7 = g7('first_obs_submit_transit') + g7('first_obs_submit_dust');
  const sub30 = g30('first_obs_submit_transit') + g30('first_obs_submit_dust');
  return {
    rows: [
      { label: '免注册本地开局进入', k7: g7('app_enter_local'), k30: g30('app_enter_local'), note: '直入 /app/ 本地席位' },
      { label: '5 分钟首测弹窗曝光', k7: g7('first_obs_open'), k30: g30('first_obs_open'), note: '前任光变曲线预测任务' },
      { label: '提交首测判断（凌日 / 尘埃）', k7: sub7, k30: sub30, note: `7日完成率 ${pct(sub7, g7('first_obs_open'))} · 30日 ${pct(sub30, g30('first_obs_open'))}` },
      { label: '首测判断命中或精准证伪', k7: g7('first_obs_hit'), k30: g30('first_obs_hit'), note: `7日准确率 ${pct(g7('first_obs_hit'), sub7)} · 30日 ${pct(g30('first_obs_hit'), sub30)}` },
      { label: '首测直接跳过 / 稍后研判', k7: g7('first_obs_skip'), k30: g30('first_obs_skip'), note: `7日跳过率 ${pct(g7('first_obs_skip'), g7('first_obs_open'))}` },
      { label: '测光假阳性证伪与分类提交', k7: g7('photometry_classify'), k30: g30('photometry_classify'), note: '天文台深度研判动作' },
      { label: '远征回执黑障盲区押注', k7: g7('blackout_wager'), k30: g30('blackout_wager'), note: '防卫备件 vs. 盲发补给舱' },
      { label: '打开 / 导出可分享光信卡', k7: g7('light_letter_share'), k30: g30('light_letter_share'), note: '社区自传播动作' },
      { label: '本地游客转正云端席位', k7: g7('local_to_cloud_convert'), k30: g30('local_to_cloud_convert'), note: '导入本地进度至正式账号' },
      { label: '次日回访核对（UTC 跨日）', k7: g7('return_day2'), k30: g30('return_day2'), note: '零隐私本地跨日计数' },
    ],
  };
});

async function refresh() {
  loading.value = true;
  try {
    overview.value = await props.api.getOverview();
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '载入总览失败', 'err');
  } finally {
    loading.value = false;
  }
}

onMounted(() => { void refresh(); });
defineExpose({ refresh });
</script>

<template>
  <div class="page-stack" v-loading="loading">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <h2>控制台总览</h2>
          <p>实时汇聚全服文明运行规模与各玩法配置模块的线上发布状态。</p>
        </div>
        <div class="toolbar-actions">
          <el-button :icon="Refresh" :loading="loading" @click="refresh">刷新数据</el-button>
          <el-button type="primary" plain @click="emit('navigate', 'ops')">
            运行态监控
            <el-icon class="el-icon--right"><Right /></el-icon>
          </el-button>
        </div>
      </div>
    </el-card>

    <el-row v-if="overview" :gutter="16">
      <el-col :xs="24" :sm="12" :lg="6">
        <el-card shadow="never" class="kpi-card">
          <div class="kpi-inner">
            <div>
              <el-statistic title="活跃文明世代" :value="overview.counts.active_generations" />
              <span class="kpi-sub">已归档灭绝 {{ overview.counts.extinct_generations }} 代</span>
            </div>
            <div class="kpi-icon blue"><el-icon :size="22"><DataAnalysis /></el-icon></div>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="24" :sm="12" :lg="6">
        <el-card shadow="never" class="kpi-card">
          <div class="kpi-inner">
            <div>
              <el-statistic title="玩家席位 / 账号" :value="overview.counts.seats" />
              <span class="kpi-sub">注册账号 {{ overview.counts.accounts }} · 纪元 {{ overview.counts.epochs }}</span>
            </div>
            <div class="kpi-icon green"><el-icon :size="22"><User /></el-icon></div>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="24" :sm="12" :lg="6">
        <el-card shadow="never" class="kpi-card">
          <div class="kpi-inner">
            <div>
              <el-statistic title="占用星域数" :value="overview.counts.sectors_in_use" />
              <span class="kpi-sub">银河系 9,999 编号星域</span>
            </div>
            <div class="kpi-icon purple"><el-icon :size="22"><Location /></el-icon></div>
          </div>
        </el-card>
      </el-col>
      <el-col :xs="24" :sm="12" :lg="6">
        <el-card shadow="never" class="kpi-card">
          <div class="kpi-inner">
            <div>
              <el-statistic title="近 24 小时指令" :value="overview.counts.receipts_24h" />
              <span class="kpi-sub">累计回执 {{ overview.counts.receipts_total }} 条</span>
            </div>
            <div class="kpi-icon orange"><el-icon :size="22"><Document /></el-icon></div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <el-card shadow="never">
      <template #header>
        <div class="card-header">
          <span class="card-title">玩法配置发布状态</span>
          <el-tag type="info" effect="plain" size="small">PostgreSQL · gameplay_releases</el-tag>
        </div>
      </template>

      <el-table :data="moduleRows" stripe style="width: 100%">
        <el-table-column prop="title" label="配置模块" width="180">
          <template #default="{ row }">
            <strong>{{ row.title }}</strong>
          </template>
        </el-table-column>
        <el-table-column prop="module" label="模块标识" width="140">
          <template #default="{ row }">
            <el-tag :type="row.tagType" effect="light" size="small" class="mono">{{ row.module }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="desc" label="管理职责" min-width="260" />
        <el-table-column label="线上版本" width="110" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.current_revision > 0 ? 'success' : 'info'" class="mono">
              v{{ row.current_revision }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="total_revisions" label="累计发布" width="100" align="center" />
        <el-table-column label="最近发布时间" width="190">
          <template #default="{ row }">
            <span class="time-cell">{{ formatIsoTime(row.published_at) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="130" fixed="right" align="center">
          <template #default="{ row }">
            <el-button type="primary" link @click="emit('navigate', row.target)">进入管理 →</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card v-if="overview" shadow="never">
      <template #header>
        <div class="card-header">
          <span class="card-title">首局漏斗与次日回访统计（零隐私日聚合）</span>
          <el-tag type="success" effect="plain" size="small">PostgreSQL · funnel_daily_counts</el-tag>
        </div>
      </template>

      <el-table :data="funnelStats.rows" stripe size="small" style="width: 100%">
        <el-table-column prop="label" label="漏斗指标" min-width="220">
          <template #default="{ row }">
            <strong>{{ row.label }}</strong>
          </template>
        </el-table-column>
        <el-table-column prop="k7" label="近 7 天" width="110" align="center" />
        <el-table-column prop="k30" label="近 30 天" width="110" align="center" />
        <el-table-column prop="note" label="转化率 / 说明" min-width="240" />
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>
.kpi-card {
  margin-bottom: 4px;
}
.kpi-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.kpi-sub {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  color: #6b7280;
}
.kpi-icon {
  width: 46px;
  height: 46px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.kpi-icon.blue { background: #e6f4ff; color: #1677ff; }
.kpi-icon.green { background: #f0fdf4; color: #16a34a; }
.kpi-icon.purple { background: #f5f3ff; color: #7c3aed; }
.kpi-icon.orange { background: #fff7ed; color: #ea580c; }
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.card-title {
  font-weight: 600;
  font-size: 15px;
  color: #111827;
}
.time-cell {
  font-size: 12px;
  color: #6b7280;
}
</style>
