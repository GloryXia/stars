<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RequestError } from '@stars/client-core';
import type { AccountProfile, BirthZone } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';
import {
  clearLocalCivilization,
  exportLocalCivilizationSnapshot,
  readJson,
} from './transport.js';
import {
  UiCheckbox,
  UiField,
  UiInput,
  UiSegmented,
  UiSelect,
  type UiSegmentOption,
  type UiSelectOption,
} from './ui/index.js';

const props = defineProps<{
  account: boolean;
  profile?: AccountProfile;
  isRemoteOnline: boolean;
  connecting: boolean;
  blocked: boolean;
  googleEnabled: boolean;
  passwordEnabled: boolean;
  developmentEnabled: boolean;
  hasLocalSave: boolean;
  authError?: TranslationKey;
  authNotice?: TranslationKey;
  requestError: string;
  t: (key: TranslationKey) => string;
}>();

const emit = defineEmits<{
  authenticated: [profile?: AccountProfile];
  profileUpdated: [profile: AccountProfile];
  seatImported: [];
  signInGoogle: [];
  linkGoogle: [];
  signOut: [];
  accountDeleted: [];
  resetLocal: [];
  connectDev: [token: string];
  disconnectDev: [];
}>();

const authMode = ref<'login' | 'register'>('login');
const authModeOptions = computed<UiSegmentOption<'login' | 'register'>[]>(() => [
  { value: 'login', label: props.t('accountTabSignIn') },
  { value: 'register', label: props.t('accountTabRegister') },
]);

const birthZoneOptions = computed<UiSelectOption<BirthZone>[]>(() => [
  { value: 'spiral_arm', label: props.t('birthZoneSpiral') },
  { value: 'inner_frontier', label: props.t('birthZoneInner') },
  { value: 'outer_halo', label: props.t('birthZoneOuter') },
]);

// Login / Register state
const email = ref('');
const password = ref('');
const remember = ref(true);
const displayName = ref('');
const callsign = ref('');
const birthZone = ref<BirthZone>('spiral_arm');
const migrateLocal = ref(true);
const formBusy = ref(false);
const formError = ref<TranslationKey>();
const formNotice = ref<TranslationKey>();

// Profile edit state
const editDisplayName = ref('');
const editCallsign = ref('');
const editBirthZone = ref<BirthZone>('spiral_arm');
const profileBusy = ref(false);
const profileNotice = ref<TranslationKey>();
const profileError = ref<TranslationKey>();

// Password change state
const currentPassword = ref('');
const newPassword = ref('');
const passwordBusy = ref(false);
const passwordNotice = ref<TranslationKey>();
const passwordError = ref<TranslationKey>();

// Google link/unlink state
const linkBusy = ref(false);
const linkError = ref<TranslationKey>();

// Local save import / reset state
const confirmLocalReset = ref(false);
const confirmImport = ref(false);
const importBusy = ref(false);
const importNotice = ref<TranslationKey>();
const importError = ref<TranslationKey>();

// Delete account state
const showDeletePanel = ref(false);
const deleteConfirmText = ref('');
const deletePassword = ref('');
const deleteBusy = ref(false);
const deleteError = ref<TranslationKey>();

// Dev token state
const devToken = ref('');

watch(
  () => props.profile,
  profile => {
    if (!profile) return;
    editDisplayName.value = profile.display_name ?? '';
    editCallsign.value = profile.callsign ?? '';
    editBirthZone.value = profile.birth_zone;
  },
  { immediate: true },
);

const googleLinked = computed(() => props.profile?.providers.includes('google') ?? false);
const busy = computed(() => props.blocked || formBusy.value || profileBusy.value || passwordBusy.value || linkBusy.value || importBusy.value || deleteBusy.value);

function mapAuthError(error: unknown): TranslationKey {
  if (error instanceof RequestError) {
    switch (error.message) {
      case 'EMAIL_ALREADY_REGISTERED': return 'authErrEmailTaken';
      case 'INVALID_CREDENTIALS': return 'authErrInvalidCredentials';
      case 'WEAK_PASSWORD': return 'authErrWeakPassword';
      case 'INVALID_CURRENT_PASSWORD': return 'authErrWrongCurrentPassword';
      case 'INVALID_LOCAL_SEAT': return 'authErrInvalidLocalSeat';
      case 'TOO_MANY_REQUESTS': return 'authErrTooManyRequests';
      case 'GOOGLE_ALREADY_LINKED': return 'accountLinkConflict';
      case 'CANNOT_UNLINK_LAST_AUTH': return 'accountUnlinkNeedPassword';
      default: break;
    }
  }
  return 'authErrGeneric';
}

async function submitLogin() {
  if (busy.value) return;
  formBusy.value = true;
  formError.value = undefined;
  formNotice.value = undefined;
  try {
    const res = await readJson('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.value.trim(),
        password: password.value,
        remember: remember.value,
      }),
    }) as { profile?: AccountProfile };
    password.value = '';
    emit('authenticated', res?.profile);
  } catch (error) {
    formError.value = mapAuthError(error);
  } finally {
    formBusy.value = false;
  }
}

async function submitRegister() {
  if (busy.value) return;
  formBusy.value = true;
  formError.value = undefined;
  formNotice.value = undefined;
  try {
    const localSeat = migrateLocal.value ? await exportLocalCivilizationSnapshot() : undefined;
    const res = await readJson('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.value.trim(),
        password: password.value,
        display_name: displayName.value.trim(),
        callsign: callsign.value.trim(),
        birth_zone: birthZone.value,
        remember: remember.value,
        ...(localSeat ? { local_seat: localSeat } : {}),
      }),
    }) as { profile?: AccountProfile };
    if (localSeat) await clearLocalCivilization();
    password.value = '';
    emit('authenticated', res?.profile);
  } catch (error) {
    formError.value = mapAuthError(error);
  } finally {
    formBusy.value = false;
  }
}

async function submitProfile() {
  if (busy.value) return;
  profileBusy.value = true;
  profileError.value = undefined;
  profileNotice.value = undefined;
  try {
    const res = await readJson('/api/account/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        display_name: editDisplayName.value.trim(),
        callsign: editCallsign.value.trim(),
        birth_zone: editBirthZone.value,
      }),
    }) as { profile: AccountProfile };
    profileNotice.value = 'accountProfileSaved';
    emit('profileUpdated', res.profile);
  } catch (error) {
    profileError.value = mapAuthError(error);
  } finally {
    profileBusy.value = false;
  }
}

async function submitPassword() {
  if (busy.value) return;
  passwordBusy.value = true;
  passwordError.value = undefined;
  passwordNotice.value = undefined;
  try {
    await readJson('/api/account/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(props.profile?.has_password ? { current_password: currentPassword.value } : {}),
        new_password: newPassword.value,
      }),
    });
    currentPassword.value = '';
    newPassword.value = '';
    passwordNotice.value = 'accountPasswordUpdated';
    if (props.profile) {
      emit('profileUpdated', { ...props.profile, has_password: true });
    }
  } catch (error) {
    passwordError.value = mapAuthError(error);
  } finally {
    passwordBusy.value = false;
  }
}

async function unlinkGoogle() {
  if (busy.value) return;
  linkBusy.value = true;
  linkError.value = undefined;
  try {
    const res = await readJson('/api/auth/google/link', { method: 'DELETE' }) as { profile: AccountProfile };
    emit('profileUpdated', res.profile);
  } catch (error) {
    linkError.value = mapAuthError(error);
  } finally {
    linkBusy.value = false;
  }
}

async function submitImportLocal() {
  if (busy.value) return;
  importBusy.value = true;
  importError.value = undefined;
  importNotice.value = undefined;
  try {
    const snapshot = await exportLocalCivilizationSnapshot();
    if (!snapshot) {
      importError.value = 'authErrInvalidLocalSeat';
      return;
    }
    await readJson('/api/account/import-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    });
    await clearLocalCivilization();
    confirmImport.value = false;
    importNotice.value = 'accountImportSuccess';
    emit('seatImported');
  } catch (error) {
    importError.value = mapAuthError(error);
  } finally {
    importBusy.value = false;
  }
}

async function submitDeleteAccount() {
  if (busy.value || deleteConfirmText.value.trim() !== 'DELETE') return;
  deleteBusy.value = true;
  deleteError.value = undefined;
  try {
    await readJson('/api/account/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirm: 'DELETE',
        ...(props.profile?.has_password ? { password: deletePassword.value } : {}),
      }),
    });
    deleteConfirmText.value = '';
    deletePassword.value = '';
    showDeletePanel.value = false;
    emit('accountDeleted');
  } catch (error) {
    deleteError.value = mapAuthError(error);
  } finally {
    deleteBusy.value = false;
  }
}

function submitDevConnect() {
  if (!devToken.value.trim() || busy.value) return;
  emit('connectDev', devToken.value);
  devToken.value = '';
}
</script>

<template>
  <div class="hud-section">
    <!-- Signed-in Account View -->
    <template v-if="account">
      <div class="subblock stack-form">
        <div class="account-card-head">
          <div>
            <div class="subblock-title">
              {{ profile?.callsign || profile?.display_name || profile?.email || t('onlineSeat') }}
            </div>
            <p v-if="profile?.email" class="meta-line">{{ profile.email }}</p>
          </div>
          <span class="account-pill online">{{ t('accountOnlineBadge') }}</span>
        </div>
        <div class="account-badges">
          <span class="account-chip" :class="{ active: profile?.has_password }">
            {{ profile?.has_password ? t('accountPasswordSet') : t('accountPasswordNotSet') }}
          </span>
          <span v-if="googleEnabled || googleLinked" class="account-chip" :class="{ active: googleLinked }">
            {{ googleLinked ? t('accountGoogleLinked') : t('accountGoogleNotLinked') }}
          </span>
        </div>
        <p v-if="authNotice || authError" class="status-line" role="status">
          {{ authError ? t(authError) : authNotice ? t(authNotice) : '' }}
        </p>
        <button id="account-logout" type="button" :disabled="busy" @click="emit('signOut')">
          {{ t('accountLogout') }}
        </button>
      </div>

      <!-- Profile Editor -->
      <div class="subblock stack-form">
        <div class="subblock-title">{{ t('accountProfileTitle') }}</div>
        <form class="stack-form" @submit.prevent="submitProfile">
          <UiField :label="t('accountCallsign')" for-id="profile-callsign">
            <UiInput
              id="profile-callsign"
              v-model="editCallsign"
              type="text"
              :maxlength="48"
              :placeholder="t('accountCallsignPh')"
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountDisplayName')" for-id="profile-display-name">
            <UiInput
              id="profile-display-name"
              v-model="editDisplayName"
              type="text"
              :maxlength="48"
              :placeholder="t('accountDisplayNamePh')"
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountBirthZone')" for-id="profile-birth-zone">
            <UiSelect
              id="profile-birth-zone"
              v-model="editBirthZone"
              :options="birthZoneOptions"
              :disabled="busy"
            />
          </UiField>
          <button id="save-profile" type="submit" class="primary" :disabled="busy">
            {{ profileBusy ? t('accountSubmitting') : t('accountSaveProfile') }}
          </button>
        </form>
        <p v-if="profileError || profileNotice" class="status-line" role="status">
          {{ profileError ? t(profileError) : profileNotice ? t(profileNotice) : '' }}
        </p>
      </div>

      <!-- Password & Linked Providers -->
      <div class="subblock stack-form">
        <div class="subblock-title">{{ t('accountSecurityTitle') }}</div>
        <form class="stack-form" @submit.prevent="submitPassword">
          <UiField v-if="profile?.has_password" :label="t('accountCurrentPassword')" for-id="current-password">
            <UiInput
              id="current-password"
              v-model="currentPassword"
              type="password"
              autocomplete="current-password"
              required
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountNewPassword')" for-id="new-password">
            <UiInput
              id="new-password"
              v-model="newPassword"
              type="password"
              autocomplete="new-password"
              :placeholder="t('accountPasswordPh')"
              required
              :disabled="busy"
            />
          </UiField>
          <button id="update-password" type="submit" :disabled="busy">
            {{ passwordBusy ? t('accountSubmitting') : profile?.has_password ? t('accountUpdatePassword') : t('accountSetPassword') }}
          </button>
        </form>
        <p v-if="passwordError || passwordNotice" class="status-line" role="status">
          {{ passwordError ? t(passwordError) : passwordNotice ? t(passwordNotice) : '' }}
        </p>

        <div v-if="googleEnabled" class="account-provider-row">
          <button
            v-if="!googleLinked"
            id="link-google"
            type="button"
            :disabled="busy"
            @click="emit('linkGoogle')"
          >
            {{ t('accountLinkGoogle') }}
          </button>
          <button
            v-else
            id="unlink-google"
            type="button"
            :disabled="busy || !profile?.has_password"
            :title="!profile?.has_password ? t('accountUnlinkNeedPassword') : undefined"
            @click="unlinkGoogle"
          >
            {{ t('accountUnlinkGoogle') }}
          </button>
          <p v-if="googleLinked && !profile?.has_password" class="meta-line">{{ t('accountUnlinkNeedPassword') }}</p>
          <p v-if="linkError" class="status-line" role="status">{{ t(linkError) }}</p>
        </div>
      </div>

      <!-- Local Save Migration (if browser still holds a local civilization) -->
      <div v-if="hasLocalSave" class="subblock stack-form">
        <div class="subblock-title">{{ t('accountImportSection') }}</div>
        <p class="meta-line">{{ t('accountImportDesc') }}</p>
        <button v-if="!confirmImport" id="import-local-seat" type="button" :disabled="busy" @click="confirmImport = true">
          {{ t('accountImportButton') }}
        </button>
        <div v-else class="coordination-actions">
          <button id="confirm-import-local" type="button" class="primary" :disabled="busy" @click="submitImportLocal">
            {{ importBusy ? t('accountSubmitting') : t('accountImportConfirm') }}
          </button>
          <button type="button" :disabled="busy" @click="confirmImport = false">{{ t('cancelRestart') }}</button>
        </div>
        <p v-if="importError || importNotice" class="status-line" role="status">
          {{ importError ? t(importError) : importNotice ? t(importNotice) : '' }}
        </p>
      </div>

      <!-- Account Deletion -->
      <div class="subblock stack-form">
        <div class="subblock-title">{{ t('accountDangerTitle') }}</div>
        <p class="meta-line">{{ t('accountDangerDesc') }}</p>
        <button v-if="!showDeletePanel" id="open-delete-account" type="button" class="danger-btn" :disabled="busy" @click="showDeletePanel = true">
          {{ t('accountDangerTitle') }}
        </button>
        <form v-else class="stack-form" @submit.prevent="submitDeleteAccount">
          <UiField v-if="profile?.has_password" :label="t('accountPassword')" for-id="delete-password">
            <UiInput id="delete-password" v-model="deletePassword" type="password" autocomplete="current-password" required :disabled="busy" />
          </UiField>
          <UiField :label="t('accountDeleteConfirmLabel')" for-id="delete-confirm">
            <UiInput id="delete-confirm" v-model="deleteConfirmText" type="text" placeholder="DELETE" required :disabled="busy" />
          </UiField>
          <div class="coordination-actions">
            <button id="confirm-delete-account" type="submit" class="danger-btn" :disabled="busy || deleteConfirmText.trim() !== 'DELETE'">
              {{ deleteBusy ? t('accountSubmitting') : t('accountDeleteButton') }}
            </button>
            <button type="button" :disabled="busy" @click="showDeletePanel = false">{{ t('cancelRestart') }}</button>
          </div>
          <p v-if="deleteError" class="status-line" role="status">{{ t(deleteError) }}</p>
        </form>
      </div>
    </template>

    <!-- Guest / Signed-out View -->
    <template v-else>
      <div v-if="passwordEnabled || googleEnabled" class="subblock stack-form">
        <UiSegmented
          v-if="passwordEnabled"
          v-model="authMode"
          :options="authModeOptions"
          :aria-label="t('tabAccount')"
          size="sm"
        />

        <!-- Email / Password Sign-in -->
        <form v-if="passwordEnabled && authMode === 'login'" id="account-login-form" class="stack-form" @submit.prevent="submitLogin">
          <UiField :label="t('accountEmail')" for-id="auth-login-email">
            <UiInput
              id="auth-login-email"
              v-model="email"
              type="email"
              autocomplete="email"
              :placeholder="t('accountEmailPh')"
              required
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountPassword')" for-id="auth-login-password">
            <UiInput
              id="auth-login-password"
              v-model="password"
              type="password"
              autocomplete="current-password"
              required
              :disabled="busy"
            />
          </UiField>
          <UiCheckbox v-model="remember" :label="t('accountRemember')" :disabled="busy" />
          <button id="account-login-submit" type="submit" class="primary" :disabled="busy || connecting">
            {{ formBusy ? t('accountSubmitting') : t('accountSubmitSignIn') }}
          </button>
        </form>

        <!-- Email / Password Registration -->
        <form v-else-if="passwordEnabled && authMode === 'register'" id="account-register-form" class="stack-form" @submit.prevent="submitRegister">
          <UiField :label="t('accountEmail')" for-id="auth-reg-email">
            <UiInput
              id="auth-reg-email"
              v-model="email"
              type="email"
              autocomplete="email"
              :placeholder="t('accountEmailPh')"
              required
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountPassword')" for-id="auth-reg-password">
            <UiInput
              id="auth-reg-password"
              v-model="password"
              type="password"
              autocomplete="new-password"
              :placeholder="t('accountPasswordPh')"
              required
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountCallsign')" for-id="auth-reg-callsign">
            <UiInput
              id="auth-reg-callsign"
              v-model="callsign"
              type="text"
              :maxlength="48"
              :placeholder="t('accountCallsignPh')"
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountDisplayName')" for-id="auth-reg-display-name">
            <UiInput
              id="auth-reg-display-name"
              v-model="displayName"
              type="text"
              :maxlength="48"
              :placeholder="t('accountDisplayNamePh')"
              :disabled="busy"
            />
          </UiField>
          <UiField :label="t('accountBirthZone')" for-id="auth-reg-zone">
            <UiSelect
              id="auth-reg-zone"
              v-model="birthZone"
              :options="birthZoneOptions"
              :disabled="busy || (migrateLocal && hasLocalSave)"
            />
          </UiField>
          <template v-if="hasLocalSave">
            <UiCheckbox id="auth-migrate-local" v-model="migrateLocal" :label="t('accountMigrateLocal')" :disabled="busy" />
            <p class="meta-line">{{ t('accountMigrateLocalHint') }}</p>
          </template>
          <button id="account-register-submit" type="submit" class="primary" :disabled="busy || connecting">
            {{ formBusy ? t('accountSubmitting') : t('accountSubmitRegister') }}
          </button>
        </form>

        <div v-if="passwordEnabled && googleEnabled" class="account-divider">{{ t('accountOrDivider') }}</div>

        <button
          v-if="googleEnabled"
          id="google-sign-in"
          type="button"
          :class="{ primary: !passwordEnabled }"
          :disabled="connecting || busy"
          @click="emit('signInGoogle')"
        >
          {{ t('googleSignIn') }}
        </button>

        <p v-if="formError || authError || formNotice || authNotice || connecting" class="status-line" role="status">
          {{
            formError ? t(formError)
              : authError ? t(authError)
                : formNotice ? t(formNotice)
                  : authNotice ? t(authNotice)
                    : connecting ? t('connecting') : ''
          }}
        </p>
      </div>

      <div v-else class="subblock stack-form">
        <div class="subblock-title">{{ t('tabAccount') }}</div>
        <p class="meta-line">{{ t('accountServerOffline') }}</p>
        <p v-if="authError" class="status-line" role="status">{{ t(authError) }}</p>
      </div>

      <!-- Local Browser Sandbox Management -->
      <div v-if="!isRemoteOnline" class="subblock stack-form">
        <div class="subblock-title">{{ t('localSandbox') }}</div>
        <p class="meta-line">{{ t('localSeatNote') }}</p>
        <button
          v-if="!confirmLocalReset"
          id="reset-local-seat"
          type="button"
          class="danger-btn"
          :disabled="busy"
          @click="confirmLocalReset = true"
        >
          {{ t('resetLocalSeat') }}
        </button>
        <div v-else class="coordination-actions">
          <button type="button" class="danger-btn" :disabled="busy" @click="confirmLocalReset = false; emit('resetLocal')">
            {{ t('resetLocalConfirm') }}
          </button>
          <button type="button" :disabled="busy" @click="confirmLocalReset = false">{{ t('cancelRestart') }}</button>
        </div>
      </div>

      <!-- Development Fixture Token Connection -->
      <div v-if="developmentEnabled || isRemoteOnline" class="subblock">
        <div class="subblock-title">{{ t('connection') }}</div>
        <form id="connection-form" class="stack-form" @submit.prevent="submitDevConnect">
          <UiField :label="t('token')" for-id="token">
            <UiInput id="token" v-model="devToken" type="password" autocomplete="off" :spellcheck="false" required />
          </UiField>
          <div class="coordination-actions">
            <button id="connect" type="submit" class="primary" :disabled="connecting || busy">{{ t('connect') }}</button>
            <button id="disconnect" type="button" :hidden="!isRemoteOnline && !connecting && !requestError" :disabled="busy" @click="emit('disconnectDev')">
              {{ t('disconnect') }}
            </button>
          </div>
        </form>
        <p class="meta-line">{{ t('connectionHint') }}</p>
        <p v-if="connecting || isRemoteOnline || requestError" id="connection-status" class="status-line" role="status">
          {{ connecting ? t('connecting') : isRemoteOnline ? t('connected') : requestError }}
        </p>
      </div>
    </template>
  </div>
</template>
