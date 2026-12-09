<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  Collection,
  Compass,
  Document,
  Expand,
  Fold,
  Key,
  Link,
  Location,
  Lock,
  Monitor,
  Odometer,
  Operation,
  Setting,
  Star,
  SwitchButton,
  User,
  WarnTriangleFilled,
} from '@element-plus/icons-vue';
import { AdminApiClient } from './admin/admin-api.js';
import AdminOverview from './admin/AdminOverview.vue';
import MechanicsEditor from './admin/MechanicsEditor.vue';
import EnumRegistryEditor from './admin/EnumRegistryEditor.vue';
import ExplorationEditor from './admin/ExplorationEditor.vue';
import HazardsEditor from './admin/HazardsEditor.vue';
import PhenomenaEditor from './admin/PhenomenaEditor.vue';
import CrisesEditor from './admin/CrisesEditor.vue';
import MilkyWayLawsView from './admin/MilkyWayLawsView.vue';
import OperationsMonitor from './admin/OperationsMonitor.vue';

export type AdminRoute =
  | 'overview'
  | 'laws'
  | 'mechanics'
  | 'hazards'
  | 'phenomena'
  | 'crises'
  | 'enums'
  | 'exploration'
  | 'ops-seats'
  | 'ops-sectors'
  | 'ops-receipts';

const token = ref('');
const authenticated = ref(false);
const activeRoute = ref<AdminRoute>('overview');
const isCollapse = ref(false);
const busyLogin = ref(false);

const apiBase = (import.meta.env.VITE_ADMIN_API_BASE as string | undefined)?.trim() ?? '';
const gameClientUrl = (import.meta.env.VITE_GAME_CLIENT_URL as string | undefined)?.trim() ?? '';
const currentHost = typeof window !== 'undefined' ? window.location.host : '';
const api = new AdminApiClient(() => token.value, apiBase);

const breadcrumbs = computed<string[]>(() => {
  switch (activeRoute.value) {
    case 'overview': return ['控制台总览'];
    case 'laws': return ['客观宇宙基准', '银河物理法则（只读）'];
    case 'mechanics': return ['玩法配置管理', '机制数值中心'];
    case 'hazards': return ['玩法配置管理', '天灾与灾后恢复'];
    case 'phenomena': return ['玩法配置管理', '深空多信使事件'];
    case 'crises': return ['玩法配置管理', '内源危机与大过滤器'];
    case 'enums': return ['玩法配置管理', '枚举与文案字典'];
    case 'exploration': return ['玩法配置管理', '星系调查目录'];
    case 'ops-seats': return ['运行态与监控', '玩家席位管理'];
    case 'ops-sectors': return ['运行态与监控', '星域分布统计'];
    case 'ops-receipts': return ['运行态与监控', '指令回执审计'];
  }
});

const opsTab = computed<'seats' | 'sectors' | 'receipts'>(() => {
  if (activeRoute.value === 'ops-sectors') return 'sectors';
  if (activeRoute.value === 'ops-receipts') return 'receipts';
  return 'seats';
});

function notify(message: string, tone: 'info' | 'ok' | 'err' = 'info') {
  if (tone === 'ok') ElMessage.success(message);
  else if (tone === 'err') ElMessage.error(message);
  else ElMessage.info(message);
}

function handleNavigate(target: 'mechanics' | 'hazards' | 'phenomena' | 'crises' | 'enums' | 'exploration' | 'ops') {
  activeRoute.value = target === 'ops' ? 'ops-seats' : target;
}

function handleMenuSelect(index: string) {
  activeRoute.value = index as AdminRoute;
}

function handleOpsTabChange(tab: 'seats' | 'sectors' | 'receipts') {
  activeRoute.value = tab === 'seats' ? 'ops-seats' : tab === 'sectors' ? 'ops-sectors' : 'ops-receipts';
}

async function login() {
  if (busyLogin.value || !token.value.trim()) return;
  busyLogin.value = true;
  try {
    await api.listModules();
    authenticated.value = true;
    activeRoute.value = 'overview';
    notify('已通过管理令牌验证，欢迎进入《光锥之外》后台管理系统。', 'ok');
  } catch (err) {
    authenticated.value = false;
    notify(err instanceof Error ? err.message : '无法连接管理服务', 'err');
  } finally {
    busyLogin.value = false;
  }
}

function logout() {
  token.value = '';
  authenticated.value = false;
  activeRoute.value = 'overview';
  notify('已退出管理会话。', 'info');
}
</script>

<template>
  <!-- Login View -->
  <div v-if="!authenticated" class="login-page">
    <el-card class="login-card" shadow="always">
      <div class="login-brand">
        <div class="brand-mark">光</div>
        <div>
          <h1>《光锥之外》后台管理系统</h1>
          <p>Beyond the Lightcone · Admin Console</p>
        </div>
      </div>

      <el-alert
        v-if="currentHost"
        :title="`当前管理端主机：${currentHost}`"
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 20px"
      />

      <el-form label-position="top" @submit.prevent="login">
        <el-form-item label="管理令牌（GAME_ADMIN_TOKEN）" required>
          <el-input
            v-model="token"
            type="password"
            size="large"
            show-password
            autocomplete="off"
            placeholder="请输入至少 32 位服务端管理令牌"
            :prefix-icon="Key"
            @keyup.enter="login"
          />
        </el-form-item>
        <p class="login-hint">
          令牌仅保存在当前浏览器页面内存中，刷新或退出后自动清除。
        </p>
        <el-button
          type="primary"
          size="large"
          :loading="busyLogin"
          style="width: 100%; margin-top: 8px"
          native-type="submit"
        >
          {{ busyLogin ? '正在验证令牌…' : '进入后台管理系统' }}
        </el-button>
      </el-form>
    </el-card>
  </div>

  <!-- Mainstream Admin Layout: Left Dark Sidebar + Right Header & Content -->
  <el-container v-else class="admin-layout">
    <el-aside :width="isCollapse ? '64px' : '232px'" class="admin-aside">
      <div class="aside-logo" :class="{ collapsed: isCollapse }">
        <span class="logo-badge">光</span>
        <div v-show="!isCollapse" class="logo-text">
          <strong>光锥之外</strong>
          <span>管理后台</span>
        </div>
      </div>

      <el-menu
        :default-active="activeRoute"
        :default-openeds="['config', 'ops']"
        :collapse="isCollapse"
        :collapse-transition="false"
        background-color="#001529"
        text-color="#b7c3d0"
        active-text-color="#ffffff"
        class="admin-menu"
        @select="handleMenuSelect"
      >
        <el-menu-item index="overview">
          <el-icon><Odometer /></el-icon>
          <template #title>控制台总览</template>
        </el-menu-item>

        <el-menu-item index="laws">
          <el-icon><Lock /></el-icon>
          <template #title>银河物理法则（只读）</template>
        </el-menu-item>

        <el-sub-menu index="config">
          <template #title>
            <el-icon><Setting /></el-icon>
            <span>玩法配置管理</span>
          </template>
          <el-menu-item index="mechanics">
            <el-icon><Operation /></el-icon>
            <template #title>机制数值中心</template>
          </el-menu-item>
          <el-menu-item index="hazards">
            <el-icon><WarnTriangleFilled /></el-icon>
            <template #title>天灾与灾后恢复</template>
          </el-menu-item>
          <el-menu-item index="phenomena">
            <el-icon><Star /></el-icon>
            <template #title>深空多信使事件</template>
          </el-menu-item>
          <el-menu-item index="crises">
            <el-icon><WarnTriangleFilled /></el-icon>
            <template #title>内源危机与大过滤器</template>
          </el-menu-item>
          <el-menu-item index="enums">
            <el-icon><Collection /></el-icon>
            <template #title>枚举与文案字典</template>
          </el-menu-item>
          <el-menu-item index="exploration">
            <el-icon><Compass /></el-icon>
            <template #title>星系调查目录</template>
          </el-menu-item>
        </el-sub-menu>

        <el-sub-menu index="ops">
          <template #title>
            <el-icon><Monitor /></el-icon>
            <span>运行态与监控</span>
          </template>
          <el-menu-item index="ops-seats">
            <el-icon><User /></el-icon>
            <template #title>玩家席位管理</template>
          </el-menu-item>
          <el-menu-item index="ops-sectors">
            <el-icon><Location /></el-icon>
            <template #title>星域分布统计</template>
          </el-menu-item>
          <el-menu-item index="ops-receipts">
            <el-icon><Document /></el-icon>
            <template #title>指令回执审计</template>
          </el-menu-item>
        </el-sub-menu>
      </el-menu>
    </el-aside>

    <el-container class="admin-right">
      <el-header class="admin-header" height="56px">
        <div class="header-left">
          <el-button
            text
            class="collapse-btn"
            :aria-label="isCollapse ? '展开菜单' : '折叠菜单'"
            @click="isCollapse = !isCollapse"
          >
            <el-icon :size="18">
              <Expand v-if="isCollapse" />
              <Fold v-else />
            </el-icon>
          </el-button>
          <el-breadcrumb separator="/">
            <el-breadcrumb-item>后台管理</el-breadcrumb-item>
            <el-breadcrumb-item v-for="crumb in breadcrumbs" :key="crumb">{{ crumb }}</el-breadcrumb-item>
          </el-breadcrumb>
        </div>

        <div class="header-right">
          <el-tag v-if="currentHost" size="small" effect="plain" type="info">{{ currentHost }}</el-tag>
          <el-button
            v-if="gameClientUrl"
            tag="a"
            :href="gameClientUrl"
            target="_blank"
            rel="noopener noreferrer"
            size="small"
            :icon="Link"
          >
            打开游戏端
          </el-button>
          <el-tag size="small" type="success" effect="light">管理员已认证</el-tag>
          <el-button size="small" plain :icon="SwitchButton" @click="logout">退出管理</el-button>
        </div>
      </el-header>

      <el-main class="admin-main">
        <AdminOverview
          v-if="activeRoute === 'overview'"
          :api="api"
          @navigate="handleNavigate"
          @notify="notify"
        />
        <MilkyWayLawsView
          v-else-if="activeRoute === 'laws'"
        />
        <MechanicsEditor
          v-else-if="activeRoute === 'mechanics'"
          :api="api"
          @notify="notify"
        />
        <HazardsEditor
          v-else-if="activeRoute === 'hazards'"
          :api="api"
          @notify="notify"
        />
        <PhenomenaEditor
          v-else-if="activeRoute === 'phenomena'"
          :api="api"
          @notify="notify"
        />
        <CrisesEditor
          v-else-if="activeRoute === 'crises'"
          :api="api"
          @notify="notify"
        />
        <EnumRegistryEditor
          v-else-if="activeRoute === 'enums'"
          :api="api"
          @notify="notify"
        />
        <ExplorationEditor
          v-else-if="activeRoute === 'exploration'"
          :api="api"
          @notify="notify"
        />
        <OperationsMonitor
          v-else
          :api="api"
          :active-tab="opsTab"
          @update:active-tab="handleOpsTabChange"
          @notify="notify"
        />
      </el-main>
    </el-container>
  </el-container>
</template>

<style>
html, body, #app {
  margin: 0;
  padding: 0;
  height: 100%;
  background: #f0f2f5;
  color: #1f2937;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
* {
  box-sizing: border-box;
}
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

/* Login Screen */
.login-page {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  background: linear-gradient(135deg, #001529 0%, #0d2b45 55%, #163e5c 100%);
}
.login-card {
  width: min(440px, 100%);
  border-radius: 10px;
}
.login-brand {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 22px;
}
.brand-mark {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: linear-gradient(135deg, #1677ff, #0958d9);
  color: #fff;
  font-size: 20px;
  font-weight: 700;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.login-brand h1 {
  margin: 0;
  font-size: 19px;
  color: #111827;
}
.login-brand p {
  margin: 2px 0 0;
  font-size: 12px;
  color: #6b7280;
}
.login-hint {
  margin: 0 0 12px;
  font-size: 12px;
  color: #6b7280;
}

/* Main Admin Layout */
.admin-layout {
  height: 100vh;
  overflow: hidden;
}
.admin-aside {
  background: #001529;
  transition: width 0.2s ease;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 2px 0 8px rgba(0, 21, 41, 0.16);
  z-index: 10;
}
.aside-logo {
  height: 56px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  flex-shrink: 0;
}
.aside-logo.collapsed {
  justify-content: center;
  padding: 0;
}
.logo-badge {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  background: #1677ff;
  color: #ffffff;
  font-weight: 700;
  font-size: 15px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.logo-text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
  white-space: nowrap;
}
.logo-text strong {
  color: #ffffff;
  font-size: 15px;
  letter-spacing: 0.03em;
}
.logo-text span {
  color: #8c9fb5;
  font-size: 11px;
}
.admin-menu {
  border-right: 0 !important;
  flex: 1;
  overflow-y: auto;
}
.admin-menu .el-menu-item.is-active {
  background-color: #1677ff !important;
}

.admin-right {
  min-width: 0;
  height: 100vh;
  overflow: hidden;
}
.admin-header {
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  gap: 12px;
  flex-shrink: 0;
}
.header-left,
.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
}
.collapse-btn {
  padding: 6px !important;
}
.admin-main {
  background: #f0f2f5;
  padding: 18px 20px 32px;
  overflow-y: auto;
}

/* Shared page utility classes */
.page-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 1480px;
}
.page-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.page-title-block h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #111827;
}
.page-title-block p {
  margin: 4px 0 0;
  font-size: 13px;
  color: #6b7280;
}
.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
</style>
