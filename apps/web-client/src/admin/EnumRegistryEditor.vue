<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Clock, Delete, Edit, Plus, Refresh, RefreshLeft, Search, Upload } from '@element-plus/icons-vue';
import {
  BUILTIN_ENUM_CODES,
  DEFAULT_ENUM_REGISTRY,
  enumRegistryCatalogSchema,
  enumRegistryReleaseSchema,
  type EnumEntry,
  type EnumGroup,
  type EnumRegistryCatalog,
  type EnumRegistryRelease,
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

const liveRelease = ref<EnumRegistryRelease | null>(null);
const draft = ref<EnumRegistryCatalog | null>(null);
const selectedGroupId = ref('civilization_capabilities');
const groupQuery = ref('');
const itemQuery = ref('');
const statusFilter = ref<'all' | 'enabled' | 'disabled'>('all');
const busy = ref(false);
const historyOpen = ref(false);

// Right drawer for editing a single enum item cleanly
const editDrawerOpen = ref(false);
const editingItem = ref<EnumEntry | null>(null);
const editingTagsText = ref('');

const filteredGroups = computed<EnumGroup[]>(() => {
  if (!draft.value) return [];
  const q = groupQuery.value.trim().toLowerCase();
  if (!q) return draft.value.groups;
  return draft.value.groups.filter(
    g => g.id.toLowerCase().includes(q) || g.label['zh-CN'].toLowerCase().includes(q) || g.label.en.toLowerCase().includes(q),
  );
});

const selectedGroup = computed<EnumGroup | undefined>(() =>
  draft.value?.groups.find(g => g.id === selectedGroupId.value) ?? draft.value?.groups[0],
);

const filteredItems = computed<EnumEntry[]>(() => {
  const grp = selectedGroup.value;
  if (!grp) return [];
  const q = itemQuery.value.trim().toLowerCase();
  return grp.items.filter(item => {
    if (statusFilter.value === 'enabled' && !item.enabled) return false;
    if (statusFilter.value === 'disabled' && item.enabled) return false;
    if (!q) return true;
    return (
      item.code.toLowerCase().includes(q) ||
      item.label['zh-CN'].toLowerCase().includes(q) ||
      item.label.en.toLowerCase().includes(q) ||
      item.tags.some(t => t.toLowerCase().includes(q)) ||
      (item.i18n_key?.toLowerCase().includes(q) ?? false)
    );
  });
});

const pendingDiffCount = computed(() => {
  if (!liveRelease.value || !draft.value) return 0;
  return diffJsonPaths(liveRelease.value.catalog, draft.value).length;
});

function groupDiffCount(groupId: string): number {
  if (!liveRelease.value || !draft.value) return 0;
  const a = liveRelease.value.catalog.groups.find(g => g.id === groupId);
  const b = draft.value.groups.find(g => g.id === groupId);
  return diffJsonPaths(a, b).length;
}

function isBuiltinCode(groupId: string, code: string): boolean {
  return BUILTIN_ENUM_CODES[groupId]?.has(code) ?? false;
}

function openEditor(item: EnumEntry) {
  editingItem.value = item;
  editingTagsText.value = item.tags.join(', ');
  editDrawerOpen.value = true;
}

function syncEditingTags() {
  if (!editingItem.value) return;
  editingItem.value.tags = editingTagsText.value
    .split(/[,，]/)
    .map(s => s.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function addCustomItem() {
  const grp = selectedGroup.value;
  if (!grp || !grp.extensible) return;
  const nextOrder = grp.items.reduce((max, item) => Math.max(max, item.sort_order), 0) + 10;
  const created: EnumEntry = {
    code: `custom_${grp.items.length + 1}`,
    label: { 'zh-CN': '新扩展枚举', en: 'New Custom Enum' },
    description: { 'zh-CN': '请补充中文说明。', en: 'Add English description.' },
    enabled: true,
    sort_order: nextOrder,
    system: false,
    badge_color: '#1677ff',
    tags: ['custom'],
  };
  grp.items.push(created);
  openEditor(created);
}

function removeItem(code: string) {
  const grp = selectedGroup.value;
  if (!grp || isBuiltinCode(grp.id, code)) return;
  const idx = grp.items.findIndex(item => item.code === code);
  if (idx >= 0) grp.items.splice(idx, 1);
  if (editingItem.value?.code === code) {
    editDrawerOpen.value = false;
    editingItem.value = null;
  }
}

function resetGroup(groupId: string) {
  if (!draft.value) return;
  const def = DEFAULT_ENUM_REGISTRY.groups.find(g => g.id === groupId);
  const idx = draft.value.groups.findIndex(g => g.id === groupId);
  if (def && idx >= 0) {
    draft.value.groups[idx] = structuredClone(def);
    emit('notify', `已恢复分组「${def.label['zh-CN']}」为内置默认（尚未发布）。`, 'info');
  }
}

async function load() {
  busy.value = true;
  try {
    const rel = await props.api.getRelease('enums');
    liveRelease.value = rel;
    draft.value = structuredClone(rel.catalog);
    if (!draft.value.groups.some(g => g.id === selectedGroupId.value)) {
      selectedGroupId.value = draft.value.groups[0]?.id ?? 'civilization_capabilities';
    }
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '载入枚举字典失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function publish() {
  if (!liveRelease.value || !draft.value || busy.value) return;
  const payload: EnumRegistryRelease = { revision: liveRelease.value.revision, catalog: draft.value };
  const valid = enumRegistryReleaseSchema.safeParse(payload);
  if (!valid.success) {
    const issue = valid.error.issues[0]!;
    emit('notify', `校验未通过：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  busy.value = true;
  try {
    const published = await props.api.publishRelease('enums', valid.data);
    liveRelease.value = published;
    draft.value = structuredClone(published.catalog);
    emit('published', published.revision);
    emit('notify', `枚举字典已发布至 v${published.revision}，客户端刷新后将自动同步文案与元数据。`, 'ok');
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '发布枚举字典失败', 'err');
  } finally {
    busy.value = false;
  }
}

function onRolledBack(payload: { revision: number; catalog: unknown }) {
  const parsed = enumRegistryCatalogSchema.parse(payload.catalog);
  liveRelease.value = { revision: payload.revision, catalog: structuredClone(parsed) };
  draft.value = structuredClone(parsed);
  emit('published', payload.revision);
}

function onImportedDraft(raw: unknown) {
  const parsed = enumRegistryCatalogSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    emit('notify', `导入校验失败：${issue.path.join('.')} · ${issue.message}`, 'err');
    return;
  }
  draft.value = parsed.data;
  historyOpen.value = false;
  emit('notify', '已导入枚举字典 JSON 到草稿，请核对后发布。', 'ok');
}

onMounted(() => { void load(); });
</script>

<template>
  <div class="page-stack" v-loading="busy && !draft">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <div class="title-badges">
            <h2>枚举与文案字典</h2>
            <el-tag v-if="liveRelease" type="success" effect="light" size="small" class="mono">线上 v{{ liveRelease.revision }}</el-tag>
            <el-tag v-if="pendingDiffCount > 0" type="warning" effect="dark" size="small">未发布改动 {{ pendingDiffCount }} 项</el-tag>
          </div>
          <p>统一管理 16 组游戏枚举、双语名称与说明；带 <code>i18n_key</code> 的条目发布后动态覆盖游戏客户端翻译。</p>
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

    <div v-if="draft" class="enum-split">
      <!-- Left: Group Directory Card -->
      <el-card shadow="never" class="group-card">
        <template #header>
          <div class="card-head">
            <span>枚举分组 ({{ draft.groups.length }})</span>
          </div>
        </template>
        <el-input v-model="groupQuery" clearable placeholder="筛选分组…" :prefix-icon="Search" style="margin-bottom: 10px" />
        <div class="group-list">
          <div
            v-for="g in filteredGroups"
            :key="g.id"
            class="group-item"
            :class="{ active: selectedGroup?.id === g.id }"
            @click="selectedGroupId = g.id"
          >
            <div class="group-row">
              <span class="group-name">{{ g.label['zh-CN'] }}</span>
              <el-tag size="small" type="info" effect="plain">{{ g.items.length }}</el-tag>
            </div>
            <div class="group-row">
              <code class="group-id">{{ g.id }}</code>
              <el-tag v-if="groupDiffCount(g.id) > 0" size="small" type="warning" effect="dark" round>
                {{ groupDiffCount(g.id) }}
              </el-tag>
            </div>
          </div>
        </div>
      </el-card>

      <!-- Right: Enum Table Card -->
      <el-card v-if="selectedGroup" shadow="never" class="table-card">
        <template #header>
          <div class="group-header">
            <div>
              <div class="title-badges">
                <strong style="font-size: 16px">{{ selectedGroup.label['zh-CN'] }}</strong>
                <span class="sub-en">{{ selectedGroup.label.en }}</span>
                <el-tag :type="selectedGroup.extensible ? 'success' : 'info'" size="small" effect="light">
                  {{ selectedGroup.extensible ? '可扩展分组' : '核心协议分组' }}
                </el-tag>
              </div>
              <p class="group-desc">{{ selectedGroup.description['zh-CN'] }}</p>
            </div>
            <div class="toolbar-actions">
              <el-button v-if="selectedGroup.extensible" type="primary" plain size="small" :icon="Plus" @click="addCustomItem">
                新增扩展项
              </el-button>
              <el-popconfirm title="确认恢复本组枚举为内置默认？" @confirm="resetGroup(selectedGroup.id)">
                <template #reference>
                  <el-button size="small" :icon="RefreshLeft">恢复本组默认</el-button>
                </template>
              </el-popconfirm>
            </div>
          </div>
        </template>

        <div class="filter-bar">
          <el-input v-model="itemQuery" clearable placeholder="搜索 code、名称、标签或 i18n_key…" :prefix-icon="Search" style="max-width: 340px" />
          <el-select v-model="statusFilter" style="width: 150px">
            <el-option :label="`全部状态 (${selectedGroup.items.length})`" value="all" />
            <el-option label="仅已启用" value="enabled" />
            <el-option label="仅已停用" value="disabled" />
          </el-select>
        </div>

        <el-table :data="filteredItems" stripe border style="width: 100%">
          <el-table-column label="标识 (code)" width="190">
            <template #default="{ row }">
              <div class="code-cell">
                <span class="color-dot" :style="{ background: row.badge_color ?? '#1677ff' }" />
                <code class="code-val">{{ row.code }}</code>
              </div>
              <div class="code-badges">
                <el-tag v-if="isBuiltinCode(selectedGroup.id, row.code)" size="small" type="info" effect="plain">内置</el-tag>
                <el-tag v-if="row.i18n_key" size="small" type="primary" effect="plain" class="mono">{{ row.i18n_key }}</el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="中英文名称" min-width="200">
            <template #default="{ row }">
              <div><strong>{{ row.label['zh-CN'] }}</strong></div>
              <div class="sub-en">{{ row.label.en }}</div>
            </template>
          </el-table-column>
          <el-table-column label="说明" min-width="220" show-overflow-tooltip>
            <template #default="{ row }">
              <span class="desc-text">{{ row.description['zh-CN'] }}</span>
            </template>
          </el-table-column>
          <el-table-column label="标签" width="150">
            <template #default="{ row }">
              <div class="tag-wrap">
                <el-tag v-for="t in row.tags" :key="t" size="small" effect="plain">{{ t }}</el-tag>
              </div>
            </template>
          </el-table-column>
          <el-table-column prop="sort_order" label="排序" width="76" align="center" />
          <el-table-column label="启用" width="80" align="center">
            <template #default="{ row }">
              <el-switch v-model="row.enabled" size="small" />
            </template>
          </el-table-column>
          <el-table-column label="操作" width="126" fixed="right" align="center">
            <template #default="{ row }">
              <el-button type="primary" link :icon="Edit" @click="openEditor(row)">编辑</el-button>
              <el-popconfirm
                v-if="!isBuiltinCode(selectedGroup.id, row.code)"
                title="确认删除此扩展枚举？"
                @confirm="removeItem(row.code)"
              >
                <template #reference>
                  <el-button type="danger" link :icon="Delete">删除</el-button>
                </template>
              </el-popconfirm>
            </template>
          </el-table-column>
        </el-table>
      </el-card>
    </div>

    <!-- Right Drawer for Editing Selected Enum Entry -->
    <el-drawer
      v-model="editDrawerOpen"
      :title="editingItem ? `编辑枚举项 · ${editingItem.code}` : '编辑枚举项'"
      size="min(540px, 92vw)"
    >
      <el-form v-if="editingItem && selectedGroup" label-position="top">
        <el-form-item label="枚举标识 (code)">
          <el-input
            v-model="editingItem.code"
            :disabled="isBuiltinCode(selectedGroup.id, editingItem.code)"
            placeholder="custom_code"
          />
          <div class="field-help">
            {{ isBuiltinCode(selectedGroup.id, editingItem.code) ? '系统核心内置标识受协议保护，不可修改或删除。' : '自定义扩展标识，仅允许字母、数字与下划线。' }}
          </div>
        </el-form-item>

        <el-row :gutter="14">
          <el-col :span="8">
            <el-form-item label="启用状态">
              <el-switch v-model="editingItem.enabled" active-text="启用" inactive-text="停用" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="排序权重">
              <el-input-number v-model="editingItem.sort_order" :min="0" :max="9999" controls-position="right" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="徽章颜色">
              <el-color-picker v-model="editingItem.badge_color" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-form-item label="中文名称">
          <el-input v-model="editingItem.label['zh-CN']" />
        </el-form-item>
        <el-form-item label="英文名称">
          <el-input v-model="editingItem.label.en" />
        </el-form-item>
        <el-form-item label="中文说明">
          <el-input v-model="editingItem.description['zh-CN']" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item label="英文说明">
          <el-input v-model="editingItem.description.en" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item label="标签（逗号分隔）">
          <el-input v-model="editingTagsText" placeholder="例如：tech, lv1" @change="syncEditingTags" />
        </el-form-item>
        <el-form-item v-if="editingItem.i18n_key" label="客户端 i18n 覆盖键">
          <el-tag type="primary" effect="light" class="mono">{{ editingItem.i18n_key }}</el-tag>
          <div class="field-help">发布后自动通过 /api/gameplay/dictionary 覆盖游戏客户端对应文案。</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button type="primary" @click="syncEditingTags(); editDrawerOpen = false">完成编辑</el-button>
      </template>
    </el-drawer>

    <ReleaseHistoryDrawer
      v-if="liveRelease && draft"
      :open="historyOpen"
      module="enums"
      module-title="枚举与文案字典"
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
.enum-split {
  display: grid;
  grid-template-columns: 268px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.card-head {
  font-weight: 600;
  font-size: 14px;
  color: #111827;
}
.group-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 620px;
  overflow-y: auto;
}
.group-item {
  padding: 9px 11px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  cursor: pointer;
  background: #ffffff;
  transition: border-color 0.15s, background-color 0.15s;
}
.group-item:hover {
  border-color: #93c5fd;
  background: #f8fafc;
}
.group-item.active {
  border-color: #1677ff;
  background: #eff6ff;
}
.group-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.group-name {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
}
.group-id {
  font-size: 11px;
  color: #6b7280;
  margin-top: 3px;
}
.group-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.group-desc {
  margin: 4px 0 0;
  font-size: 13px;
  color: #6b7280;
}
.sub-en {
  font-size: 12px;
  color: #6b7280;
}
.filter-bar {
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.code-cell {
  display: flex;
  align-items: center;
  gap: 7px;
}
.color-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}
.code-val {
  font-size: 12px;
  color: #111827;
}
.code-badges {
  display: flex;
  gap: 4px;
  margin-top: 4px;
  flex-wrap: wrap;
}
.desc-text {
  font-size: 12px;
  color: #4b5563;
}
.tag-wrap {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.field-help {
  font-size: 12px;
  color: #6b7280;
  margin-top: 4px;
}
@media (max-width: 900px) {
  .enum-split { grid-template-columns: 1fr; }
}
</style>
