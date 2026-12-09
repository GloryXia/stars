<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { Refresh, Search, View, WarnTriangleFilled } from '@element-plus/icons-vue';
import {
  SIM_SECONDS_PER_YEAR,
  type AdminReceiptEntry,
  type AdminSeatDetail,
  type AdminSeatSummary,
  type AdminSectorSummary,
  type CustomHazardTemplate,
  type InternalCrisisTemplate,
} from '@stars/contracts';
import { formatIsoTime, type AdminApiClient, type HazardDrillResponse } from './admin-api.js';

const props = defineProps<{
  api: AdminApiClient;
  activeTab: 'seats' | 'sectors' | 'receipts';
}>();

const emit = defineEmits<{
  'update:activeTab': [tab: 'seats' | 'sectors' | 'receipts'];
  notify: [message: string, tone?: 'info' | 'ok' | 'err'];
}>();

const busy = ref(false);

// Seats state
const seatStatus = ref<'all' | 'active' | 'extinct'>('all');
const seatSearch = ref('');
const seatSector = ref('');
const seatsTotal = ref(0);
const seats = ref<AdminSeatSummary[]>([]);
const seatDrawerOpen = ref(false);
const seatDetail = ref<AdminSeatDetail | null>(null);
const loadingDetail = ref(false);
const showRawProjection = ref(false);
const customHazards = ref<CustomHazardTemplate[]>([]);
const customCrises = ref<InternalCrisisTemplate[]>([]);
const drillSelection = ref<string>('impact_warning');
const drillBusy = ref(false);
const lastDrill = ref<HazardDrillResponse | null>(null);

// Sectors state
const sectors = ref<AdminSectorSummary[]>([]);

// Receipts state
const receiptPrincipal = ref('all');
const receiptStatusClass = ref('all');
const receipts = ref<AdminReceiptEntry[]>([]);

function fmtYears(simS: number | null): string {
  if (simS === null) return '—';
  return `${(simS / SIM_SECONDS_PER_YEAR).toFixed(1)} yr`;
}

function shortId(id: string): string {
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

async function loadSeats() {
  busy.value = true;
  try {
    const res = await props.api.listSeats({
      status: seatStatus.value,
      sector: seatSector.value.trim() || undefined,
      q: seatSearch.value.trim() || undefined,
      limit: 50,
    });
    seatsTotal.value = res.total;
    seats.value = res.items;
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '加载席位列表失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function inspectSeat(seat: AdminSeatSummary) {
  seatDrawerOpen.value = true;
  loadingDetail.value = true;
  showRawProjection.value = false;
  lastDrill.value = null;
  seatDetail.value = null;
  try {
    const [detail, hazardsRel, crisesRel] = await Promise.all([
      props.api.getSeatDetail(seat.epoch_id, seat.seat_id),
      props.api.getRelease('hazards').catch(() => null),
      props.api.getRelease('crises').catch(() => null),
    ]);
    seatDetail.value = detail;
    if (hazardsRel) customHazards.value = hazardsRel.catalog.custom_events;
    if (crisesRel) customCrises.value = crisesRel.catalog.custom_crises;
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '加载席位详情失败', 'err');
  } finally {
    loadingDetail.value = false;
  }
}

async function runHazardDrill() {
  if (!seatDetail.value || drillBusy.value) return;
  drillBusy.value = true;
  try {
    const sel = drillSelection.value;
    const { epoch_id, seat_id } = seatDetail.value.seat;
    const res = sel.startsWith('crisis:')
      ? await props.api.triggerSeatCrisis(epoch_id, seat_id, { crisis_id: sel.slice('crisis:'.length) })
      : await props.api.triggerSeatHazard(
          epoch_id,
          seat_id,
          sel.startsWith('custom:')
            ? { target: 'custom' as const, custom_id: sel.slice('custom:'.length) }
            : {
                target: sel as
                  | 'impact_warning'
                  | 'impact_hit'
                  | 'stellar_storm'
                  | 'supernova'
                  | 'grb'
                  | 'magnetar'
                  | 'stellar_flyby'
                  | 'molecular_cloud',
              },
        );
    lastDrill.value = res;
    emit('notify', `${res.detail}（当前 SDI ${res.sdi_total.toFixed(1)}%）`, 'ok');
    seatDetail.value = await props.api.getSeatDetail(epoch_id, seat_id);
    await loadSeats();
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '触发天灾演练失败', 'err');
  } finally {
    drillBusy.value = false;
  }
}

async function loadSectors() {
  busy.value = true;
  try {
    sectors.value = await props.api.listSectors();
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '加载星域统计失败', 'err');
  } finally {
    busy.value = false;
  }
}

async function loadReceipts() {
  busy.value = true;
  try {
    receipts.value = await props.api.listReceipts({
      limit: 60,
      principal: receiptPrincipal.value,
      status_class: receiptStatusClass.value,
    });
  } catch (err) {
    emit('notify', err instanceof Error ? err.message : '加载指令回执失败', 'err');
  } finally {
    busy.value = false;
  }
}

function loadActiveTab(tab: 'seats' | 'sectors' | 'receipts') {
  if (tab === 'seats') void loadSeats();
  else if (tab === 'sectors') void loadSectors();
  else void loadReceipts();
}

function jumpToSectorSeats(sectorId: string) {
  seatSector.value = sectorId;
  seatStatus.value = 'all';
  emit('update:activeTab', 'seats');
  void loadSeats();
}

watch(() => props.activeTab, next => loadActiveTab(next));
onMounted(() => loadActiveTab(props.activeTab));
</script>

<template>
  <div class="page-stack">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <h2>运行态与运维监控</h2>
          <p>只读审计视图，实时检视玩家文明进度、星域占用分布与服务端幂等指令回执流。</p>
        </div>
        <el-radio-group :model-value="activeTab" @update:model-value="(v: string | number | boolean | undefined) => emit('update:activeTab', v as 'seats' | 'sectors' | 'receipts')">
          <el-radio-button value="seats">玩家席位</el-radio-button>
          <el-radio-button value="sectors">星域分布</el-radio-button>
          <el-radio-button value="receipts">指令回执流</el-radio-button>
        </el-radio-group>
      </div>
    </el-card>

    <!-- Tab 1: Seats -->
    <el-card v-if="activeTab === 'seats'" shadow="never" v-loading="busy">
      <el-form :inline="true" class="filter-form" @submit.prevent="loadSeats">
        <el-form-item label="关键词">
          <el-input v-model="seatSearch" clearable placeholder="Seat ID / Account ID / 星域" :prefix-icon="Search" style="width: 240px" />
        </el-form-item>
        <el-form-item label="星域">
          <el-input v-model="seatSector" clearable placeholder="如 SEC-R25-..." style="width: 190px" />
        </el-form-item>
        <el-form-item label="状态">
          <el-select v-model="seatStatus" style="width: 130px">
            <el-option label="全部状态" value="all" />
            <el-option label="仅活跃" value="active" />
            <el-option label="仅灭绝" value="extinct" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :icon="Search" native-type="submit">查询</el-button>
        </el-form-item>
      </el-form>

      <div class="table-meta">共命中 {{ seatsTotal }} 个席位（展示最近更新前 50 条）</div>

      <el-table :data="seats" stripe border style="width: 100%">
        <el-table-column label="席位 / 账号" min-width="190">
          <template #default="{ row }">
            <code :title="row.seat_id">{{ shortId(row.seat_id) }}</code>
            <div class="sub-text" :title="row.account_id">acct: {{ shortId(row.account_id) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="星域" width="175">
          <template #default="{ row }"><code>{{ row.sector_id }}</code></template>
        </el-table-column>
        <el-table-column label="世代 / 状态" width="150">
          <template #default="{ row }">
            <strong class="mono">G{{ row.civ_gen }}</strong>
            <el-tag :type="row.status === 'active' ? 'success' : 'danger'" size="small" style="margin-left: 6px">
              {{ row.status === 'active' ? '活跃' : '灭绝' }}
            </el-tag>
            <div v-if="row.extinction_cause" class="err-sub">{{ row.extinction_cause }}</div>
          </template>
        </el-table-column>
        <el-table-column label="模拟纪年" width="110" align="right">
          <template #default="{ row }"><span class="mono">{{ fmtYears(row.t_sim_s) }}</span></template>
        </el-table-column>
        <el-table-column label="能级 K" width="95" align="right">
          <template #default="{ row }"><span class="mono">{{ row.k_value !== null ? row.k_value.toFixed(3) : '—' }}</span></template>
        </el-table-column>
        <el-table-column label="SDI" width="95" align="right">
          <template #default="{ row }"><span class="mono">{{ row.sdi_total !== null ? `${row.sdi_total.toFixed(1)}%` : '—' }}</span></template>
        </el-table-column>
        <el-table-column label="控制节点" width="95" align="center">
          <template #default="{ row }">{{ row.controlled_nodes ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="最近更新" width="180">
          <template #default="{ row }"><span class="sub-text">{{ formatIsoTime(row.updated_at) }}</span></template>
        </el-table-column>
        <el-table-column label="操作" width="95" fixed="right" align="center">
          <template #default="{ row }">
            <el-button type="primary" link :icon="View" @click="inspectSeat(row)">检视</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- Tab 2: Sectors -->
    <el-card v-else-if="activeTab === 'sectors'" shadow="never" v-loading="busy">
      <template #header>
        <div class="card-head">
          <span>星域占用分布（前 200 星域）</span>
          <el-button size="small" :icon="Refresh" @click="loadSectors">刷新</el-button>
        </div>
      </template>

      <el-table :data="sectors" stripe border style="width: 100%">
        <el-table-column label="星域标识" min-width="190">
          <template #default="{ row }"><code>{{ row.sector_id }}</code></template>
        </el-table-column>
        <el-table-column label="纪元 ID" min-width="170">
          <template #default="{ row }"><code :title="row.epoch_id">{{ shortId(row.epoch_id) }}</code></template>
        </el-table-column>
        <el-table-column prop="active_count" label="活跃世代" width="110" align="center">
          <template #default="{ row }">
            <el-tag type="success" size="small">{{ row.active_count }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="extinct_count" label="灭绝世代" width="110" align="center" />
        <el-table-column prop="total_generations" label="累计世代" width="110" align="center" />
        <el-table-column label="最近活跃" width="190">
          <template #default="{ row }"><span class="sub-text">{{ formatIsoTime(row.latest_updated_at) }}</span></template>
        </el-table-column>
        <el-table-column label="操作" width="120" fixed="right" align="center">
          <template #default="{ row }">
            <el-button type="primary" link @click="jumpToSectorSeats(row.sector_id)">查看席位</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- Tab 3: Receipts -->
    <el-card v-else shadow="never" v-loading="busy">
      <el-form :inline="true" class="filter-form" @submit.prevent="loadReceipts">
        <el-form-item label="操作主体">
          <el-select v-model="receiptPrincipal" style="width: 170px">
            <el-option label="全部主体" value="all" />
            <el-option label="human（玩家）" value="human" />
            <el-option label="l1_reflex（L1 哨兵）" value="l1_reflex" />
            <el-option label="internal_ai" value="internal_ai" />
            <el-option label="external_agent" value="external_agent" />
          </el-select>
        </el-form-item>
        <el-form-item label="HTTP 状态">
          <el-select v-model="receiptStatusClass" style="width: 170px">
            <el-option label="全部状态码" value="all" />
            <el-option label="仅 2xx 成功" value="ok" />
            <el-option label="仅 4xx / 5xx 异常" value="error" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :icon="Refresh" native-type="submit">刷新审计流</el-button>
        </el-form-item>
      </el-form>

      <el-table :data="receipts" stripe border style="width: 100%">
        <el-table-column label="时间" width="175">
          <template #default="{ row }"><span class="sub-text">{{ formatIsoTime(row.created_at) }}</span></template>
        </el-table-column>
        <el-table-column label="状态" width="84" align="center">
          <template #default="{ row }">
            <el-tag :type="row.http_status < 400 ? 'success' : 'danger'" size="small" class="mono">
              {{ row.http_status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="主体" width="125">
          <template #default="{ row }"><el-tag size="small" type="info" effect="plain" class="mono">{{ row.principal_kind }}</el-tag></template>
        </el-table-column>
        <el-table-column label="席位 / 世代" width="185">
          <template #default="{ row }">
            <code :title="row.seat_id">{{ shortId(row.seat_id) }}</code>
            <span class="sub-text"> · G{{ row.civ_gen }}</span>
          </template>
        </el-table-column>
        <el-table-column label="Command ID" width="165">
          <template #default="{ row }"><code :title="row.command_id">{{ shortId(row.command_id) }}</code></template>
        </el-table-column>
        <el-table-column label="返回摘要" min-width="240" show-overflow-tooltip>
          <template #default="{ row }"><code class="sub-text">{{ JSON.stringify(row.result) }}</code></template>
        </el-table-column>
      </el-table>
    </el-card>

    <!-- Seat Detail Drawer -->
    <el-drawer
      v-model="seatDrawerOpen"
      title="玩家席位深度检视"
      size="min(760px, 94vw)"
    >
      <div v-loading="loadingDetail" class="drawer-content">
        <template v-if="seatDetail">
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="Seat ID" :span="2"><code>{{ seatDetail.seat.seat_id }}</code></el-descriptions-item>
            <el-descriptions-item label="Account ID" :span="2"><code>{{ seatDetail.seat.account_id }}</code></el-descriptions-item>
            <el-descriptions-item label="Epoch ID" :span="2"><code>{{ seatDetail.seat.epoch_id }}</code></el-descriptions-item>
            <el-descriptions-item label="星域"><code>{{ seatDetail.seat.sector_id }}</code></el-descriptions-item>
            <el-descriptions-item label="当前世代">
              G{{ seatDetail.seat.civ_gen }}
              <el-tag :type="seatDetail.seat.status === 'active' ? 'success' : 'danger'" size="small" style="margin-left: 6px">
                {{ seatDetail.seat.status }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="能级 K">{{ seatDetail.seat.k_value !== null ? seatDetail.seat.k_value.toFixed(3) : '—' }}</el-descriptions-item>
            <el-descriptions-item label="SDI">{{ seatDetail.seat.sdi_total !== null ? `${seatDetail.seat.sdi_total.toFixed(1)}%` : '—' }}</el-descriptions-item>
          </el-descriptions>

          <el-divider content-position="left">天灾与灾后恢复演练</el-divider>
          <div class="drill-box">
            <div class="drill-controls">
              <el-select v-model="drillSelection" style="flex: 1; min-width: 240px" :disabled="seatDetail.seat.status === 'extinct'">
                <el-option-group label="内置真实银河天灾">
                  <el-option label="小天体撞击预警（10 年后抵达，测试偏转）" value="impact_warning" />
                  <el-option label="小天体直接命中（测试断电与灾后抢修）" value="impact_hit" />
                  <el-option label="恒星耀斑 / 超级磁暴冲击" value="stellar_storm" />
                  <el-option label="近邻超新星辐射波（高危 · 测试移交/灭绝）" value="supernova" />
                  <el-option label="远距伽马射线暴 GRB 窄喷流（高危 · 5° 喷流）" value="grb" />
                  <el-option label="磁星巨耀斑高能闪暴（无预警主网解列）" value="magnetar" />
                  <el-option label="恒星近距飞掠（激活奥尔特云彗星雨持续态）" value="stellar_flyby" />
                  <el-option label="致密分子云穿越（激活星际消光上升持续态）" value="molecular_cloud" />
                </el-option-group>
                <el-option-group v-if="customHazards.length" label="自定义天灾模板">
                  <el-option
                    v-for="ch in customHazards"
                    :key="ch.id"
                    :label="`${ch.name['zh-CN']} (${ch.id})${ch.enabled ? '' : ' [停用]'}`"
                    :value="`custom:${ch.id}`"
                  />
                </el-option-group>
                <el-option-group v-if="customCrises.length" label="文明内源危机模板">
                  <el-option
                    v-for="cr in customCrises"
                    :key="cr.id"
                    :label="`${cr.name['zh-CN']} (${cr.id})${cr.enabled ? '' : ' [停用]'}`"
                    :value="`crisis:${cr.id}`"
                  />
                </el-option-group>
              </el-select>
              <el-popconfirm
                title="确认立即向该活跃席位触发一次天灾演练？此操作会实时写入该席位快照。"
                confirm-button-text="确认触发"
                cancel-button-text="取消"
                width="280"
                @confirm="runHazardDrill"
              >
                <template #reference>
                  <el-button
                    type="warning"
                    :icon="WarnTriangleFilled"
                    :loading="drillBusy"
                    :disabled="seatDetail.seat.status === 'extinct'"
                  >
                    触发演练
                  </el-button>
                </template>
              </el-popconfirm>
            </div>
            <el-alert
              v-if="lastDrill"
              :title="`${lastDrill.detail} · 主网${lastDrill.main_grid_online ? '在线' : '抢修中'}${lastDrill.repair_remaining_sim_s ? `（剩余 ${(lastDrill.repair_remaining_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1)} 模拟年）` : ''} · SDI ${lastDrill.sdi_total.toFixed(1)}%`"
              :type="lastDrill.extinct ? 'error' : 'warning'"
              show-icon
              :closable="false"
              style="margin-top: 10px"
            />
          </div>

          <el-divider content-position="left">世代归档（{{ seatDetail.generations.length }}）</el-divider>
          <el-table :data="seatDetail.generations" size="small" border stripe>
            <el-table-column prop="civ_gen" label="世代" width="70" align="center" />
            <el-table-column label="星域" min-width="150"><template #default="{ row }"><code>{{ row.sector_id }}</code></template></el-table-column>
            <el-table-column label="状态" width="90" align="center">
              <template #default="{ row }">
                <el-tag :type="row.status === 'active' ? 'success' : 'danger'" size="small">{{ row.status }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="view_version" label="视图版本" width="90" align="center" />
            <el-table-column label="更新时间" width="170"><template #default="{ row }">{{ formatIsoTime(row.updated_at) }}</template></el-table-column>
          </el-table>

          <el-divider content-position="left">最近指令回执（{{ seatDetail.recent_receipts.length }}）</el-divider>
          <el-empty v-if="seatDetail.recent_receipts.length === 0" description="暂无指令回执" :image-size="56" />
          <el-table v-else :data="seatDetail.recent_receipts" size="small" border stripe max-height="240">
            <el-table-column label="HTTP" width="76" align="center">
              <template #default="{ row }">
                <el-tag :type="row.http_status < 400 ? 'success' : 'danger'" size="small">{{ row.http_status }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="principal_kind" label="主体" width="110" />
            <el-table-column label="Command ID" min-width="150"><template #default="{ row }"><code>{{ shortId(row.command_id) }}</code></template></el-table-column>
            <el-table-column label="时间" width="170"><template #default="{ row }">{{ formatIsoTime(row.created_at) }}</template></el-table-column>
          </el-table>

          <div v-if="seatDetail.projection" style="margin-top: 16px">
            <el-button size="small" plain @click="showRawProjection = !showRawProjection">
              {{ showRawProjection ? '隐藏只读投影 JSON' : '展开只读投影 JSON' }}
            </el-button>
            <pre v-if="showRawProjection" class="json-pre">{{ JSON.stringify(seatDetail.projection, null, 2) }}</pre>
          </div>
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
}
.filter-form {
  margin-bottom: 6px;
}
.table-meta {
  font-size: 12px;
  color: #6b7280;
  margin-bottom: 10px;
}
.sub-text {
  font-size: 12px;
  color: #6b7280;
}
.err-sub {
  font-size: 11px;
  color: #dc2626;
  margin-top: 2px;
}
.drawer-content {
  min-height: 160px;
}
.drill-box {
  padding: 12px 14px;
  border-radius: 6px;
  border: 1px solid #fde68a;
  background: #fffbeb;
}
.drill-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.json-pre {
  margin-top: 10px;
  padding: 12px;
  background: #0f172a;
  color: #e2e8f0;
  border-radius: 6px;
  font-size: 12px;
  max-height: 360px;
  overflow: auto;
}
</style>
