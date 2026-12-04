<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { DataAnalysis, Document, Location, Refresh, Right, User } from '@element-plus/icons-vue';
import type { AdminOverview, GameplayModule } from '@stars/contracts';
import { formatIsoTime, type AdminApiClient } from './admin-api.js';

const props = defineProps<{
  api: AdminApiClient;
}>();

const emit = defineEmits<{
  navigate: [section: 'mechanics' | 'enums' | 'exploration' | 'ops'];
  notify: [message: string, tone?: 'info' | 'ok' | 'err'];
}>();

const loading = ref(false);
const overview = ref<AdminOverview | null>(null);

const moduleMeta: Record<GameplayModule, { title: string; desc: string; target: 'mechanics' | 'enums' | 'exploration'; tagType: '' | 'success' | 'warning' | 'primary' }> = {
  mechanics: {
    title: '机制数值中心',
    desc: '热发布调整建设、远征、SDI、天灾、隐匿热沉、定向打击、L1 哨兵与戴森云核心参数。',
    target: 'mechanics',
    tagType: 'primary',
  },
  enums: {
    title: '枚举与文案字典',
    desc: '集中纳管全游戏 16 组核心枚举、中英文名称与说明、启用开关及 i18n 动态覆盖。',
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
