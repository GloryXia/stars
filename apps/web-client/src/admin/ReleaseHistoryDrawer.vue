<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Download, Refresh, RefreshLeft } from '@element-plus/icons-vue';
import type { GameplayModule, ReleaseHistoryEntry } from '@stars/contracts';
import {
  diffJsonPaths,
  formatDiffValue,
  formatIsoTime,
  type AdminApiClient,
  type DiffItem,
} from './admin-api.js';

const props = defineProps<{
  open: boolean;
  module: GameplayModule;
  moduleTitle: string;
  currentRevision: number;
  currentCatalog: unknown;
  draftCatalog: unknown;
  api: AdminApiClient;
}>();

const emit = defineEmits<{
  close: [];
  rolledBack: [payload: { revision: number; catalog: unknown; from: number }];
  importedDraft: [catalog: unknown];
  notify: [message: string, tone?: 'info' | 'ok' | 'err'];
}>();

const tab = ref<'history' | 'draft_diff' | 'json'>('history');
const loading = ref(false);
const busyRollback = ref(false);
const history = ref<ReleaseHistoryEntry[]>([]);
const selectedRev = ref<number | null>(null);
const selectedCatalog = ref<unknown>(null);
const selectedPublishedAt = ref<string | null>(null);
const loadingRev = ref(false);
const importText = ref('');
const importError = ref('');

const draftDiffs = computed<DiffItem[]>(() => diffJsonPaths(props.currentCatalog, props.draftCatalog));
const revisionDiffs = computed<DiffItem[]>(() => {
  if (selectedRev.value === null || selectedCatalog.value === null) return [];
  return diffJsonPaths(props.currentCatalog, selectedCatalog.value);
});

const historyWithBaseline = computed(() => [
  ...history.value.map(h => ({ revision: h.revision, published_at: h.published_at, baseline: false })),
  { revision: 0, published_at: null as string | null, baseline: true },
]);

function diffTagType(kind: DiffItem['kind']) {
  if (kind === 'added') return 'success';
  if (kind === 'removed') return 'danger';
  return 'warning';
}

function diffKindLabel(kind: DiffItem['kind']) {
  if (kind === 'added') return '新增';
  if (kind === 'removed') return '删除';
  return '修改';
}

async function loadHistory() {
  loading.value = true;
  try {
    history.value = await props.api.getHistory(props.module, 50);
    if (history.value.length > 0) {
      await inspectRevision(history.value[0]!.revision);
    } else {
      await inspectRevision(0);
    }
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '加载版本历史失败', 'err');
  } finally {
    loading.value = false;
  }
}

async function inspectRevision(rev: number) {
  selectedRev.value = rev;
  loadingRev.value = true;
  try {
    const res = await props.api.getRevision(props.module, rev);
    selectedCatalog.value = res.catalog;
    selectedPublishedAt.value = res.published_at;
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '读取版本内容失败', 'err');
  } finally {
    loadingRev.value = false;
  }
}

async function doRollback(targetRevision: number) {
  if (busyRollback.value) return;
  busyRollback.value = true;
  try {
    const res = await props.api.rollback(props.module, props.currentRevision, targetRevision);
    emit('rolledBack', { revision: res.revision, catalog: res.catalog, from: targetRevision });
    emit('notify', `已回滚至 v${targetRevision}（生成新版本 v${res.revision}）。`, 'ok');
    await loadHistory();
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '回滚失败', 'err');
  } finally {
    busyRollback.value = false;
  }
}

function downloadJson() {
  const blob = new Blob([JSON.stringify(props.draftCatalog, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `stars-${props.module}-v${props.currentRevision}-draft.json`;
  a.click();
  URL.revokeObjectURL(url);
  emit('notify', '已导出当前草稿 JSON。', 'ok');
}

function loadDraftToTextarea() {
  importText.value = JSON.stringify(props.draftCatalog, null, 2);
  importError.value = '';
}

function applyImportedJson() {
  importError.value = '';
  try {
    const parsed = JSON.parse(importText.value);
    emit('importedDraft', parsed);
  } catch (err) {
    importError.value = err instanceof Error ? `JSON 解析错误：${err.message}` : '无效 JSON';
  }
}

watch(
  () => [props.open, props.module] as const,
  ([isOpen]) => {
    if (isOpen) {
      tab.value = 'history';
      loadDraftToTextarea();
      void loadHistory();
    }
  },
);
</script>

<template>
  <el-drawer
    :model-value="open"
    :title="`${moduleTitle} · 版本治理与导入导出（线上 v${currentRevision}）`"
    size="min(960px, 94vw)"
    destroy-on-close
    @close="emit('close')"
  >
    <el-tabs v-model="tab" @tab-change="(name: string | number) => name === 'json' && loadDraftToTextarea()">
      <el-tab-pane :label="`版本历史与回滚 (${history.length})`" name="history">
        <div class="history-split">
          <div class="rev-col">
            <div class="col-head">
              <span>发布记录</span>
              <el-button size="small" :icon="Refresh" :loading="loading" @click="loadHistory">刷新</el-button>
            </div>
            <div class="rev-list">
              <div
                v-for="item in historyWithBaseline"
                :key="item.revision"
                class="rev-card"
                :class="{ active: selectedRev === item.revision }"
                @click="inspectRevision(item.revision)"
              >
                <div class="rev-card-top">
                  <strong>{{ item.baseline ? 'v0 · 内置基线' : `v${item.revision}` }}</strong>
                  <el-tag v-if="item.revision === currentRevision" size="small" type="success">当前生效</el-tag>
                </div>
                <span class="rev-time">{{ item.baseline ? '代码出厂默认参数' : formatIsoTime(item.published_at) }}</span>
              </div>
            </div>
          </div>

          <div class="diff-col" v-loading="loadingRev">
            <template v-if="selectedRev !== null">
              <div class="col-head">
                <div>
                  <strong style="font-size: 15px">版本 v{{ selectedRev }}</strong>
                  <span class="rev-time" style="margin-left: 10px">{{ formatIsoTime(selectedPublishedAt) }}</span>
                </div>
                <el-popconfirm
                  :title="`确认将线上配置回滚为 v${selectedRev} 的内容？（将原子生成新版本号 v${currentRevision + 1}）`"
                  confirm-button-text="确认回滚"
                  cancel-button-text="取消"
                  width="280"
                  @confirm="doRollback(selectedRev)"
                >
                  <template #reference>
                    <el-button
                      type="warning"
                      size="small"
                      :icon="RefreshLeft"
                      :loading="busyRollback"
                      :disabled="selectedRev === currentRevision && revisionDiffs.length === 0"
                    >
                      回滚至此版本
                    </el-button>
                  </template>
                </el-popconfirm>
              </div>

              <el-alert
                :title="`相对当前线上版本 v${currentRevision} 共 ${revisionDiffs.length} 处差异（回滚保留历史审计链）`"
                type="info"
                :closable="false"
                style="margin-bottom: 12px"
              />

              <el-empty v-if="revisionDiffs.length === 0" description="与当前线上生效版本完全一致" :image-size="60" />
              <el-table v-else :data="revisionDiffs.slice(0, 150)" size="small" border stripe max-height="460">
                <el-table-column label="类型" width="74" align="center">
                  <template #default="{ row }">
                    <el-tag :type="diffTagType(row.kind)" size="small">{{ diffKindLabel(row.kind) }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column prop="path" label="字段路径" min-width="200">
                  <template #default="{ row }"><code class="path-code">{{ row.path }}</code></template>
                </el-table-column>
                <el-table-column label="线上当前值" min-width="140">
                  <template #default="{ row }"><span class="val-old">{{ formatDiffValue(row.before) }}</span></template>
                </el-table-column>
                <el-table-column label="目标版本值" min-width="140">
                  <template #default="{ row }"><span class="val-new">{{ formatDiffValue(row.after) }}</span></template>
                </el-table-column>
              </el-table>
            </template>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane :label="`草稿变更对比 (${draftDiffs.length})`" name="draft_diff">
        <el-empty v-if="draftDiffs.length === 0" description="当前草稿与线上版本完全一致，无未发布改动" :image-size="72" />
        <el-table v-else :data="draftDiffs.slice(0, 200)" size="small" border stripe max-height="520">
          <el-table-column label="类型" width="74" align="center">
            <template #default="{ row }">
              <el-tag :type="diffTagType(row.kind)" size="small">{{ diffKindLabel(row.kind) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="path" label="字段路径" min-width="220">
            <template #default="{ row }"><code class="path-code">{{ row.path }}</code></template>
          </el-table-column>
          <el-table-column label="线上当前值" min-width="160">
            <template #default="{ row }"><span class="val-old">{{ formatDiffValue(row.before) }}</span></template>
          </el-table-column>
          <el-table-column label="草稿值" min-width="160">
            <template #default="{ row }"><span class="val-new">{{ formatDiffValue(row.after) }}</span></template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane label="JSON 导入 / 导出" name="json">
        <div class="json-toolbar">
          <span class="rev-time">导入后会立即进行 Schema 校验并写入当前草稿（不会自动发布上线）。</span>
          <el-button type="primary" plain size="small" :icon="Download" @click="downloadJson">下载草稿 JSON</el-button>
        </div>
        <el-input
          v-model="importText"
          type="textarea"
          :rows="18"
          class="mono-textarea"
          spellcheck="false"
        />
        <el-alert v-if="importError" :title="importError" type="error" show-icon :closable="false" style="margin-top: 10px" />
        <div class="json-actions">
          <el-button type="primary" @click="applyImportedJson">应用 JSON 到草稿</el-button>
          <el-button @click="loadDraftToTextarea">重置为当前草稿</el-button>
        </div>
      </el-tab-pane>
    </el-tabs>
  </el-drawer>
</template>

<style scoped>
.history-split {
  display: grid;
  grid-template-columns: 230px minmax(0, 1fr);
  gap: 16px;
}
.col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.rev-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 540px;
  overflow-y: auto;
}
.rev-card {
  padding: 10px 12px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  cursor: pointer;
  background: #ffffff;
  transition: border-color 0.15s, background-color 0.15s;
}
.rev-card:hover {
  border-color: #93c5fd;
  background: #f8fafc;
}
.rev-card.active {
  border-color: #1677ff;
  background: #eff6ff;
}
.rev-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.rev-time {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: #6b7280;
}
.path-code {
  font-size: 12px;
  color: #1d4ed8;
  word-break: break-all;
}
.val-old {
  font-size: 12px;
  color: #b91c1c;
  word-break: break-word;
}
.val-new {
  font-size: 12px;
  color: #15803d;
  word-break: break-word;
}
.json-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.mono-textarea :deep(textarea) {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 1.5;
}
.json-actions {
  margin-top: 12px;
  display: flex;
  gap: 10px;
}
@media (max-width: 760px) {
  .history-split { grid-template-columns: 1fr; }
}
</style>
