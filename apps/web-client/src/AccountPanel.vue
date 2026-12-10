<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { RequestError } from '@stars/client-core';
import type { AccountProfile } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import { exportLocalCivilizationSnapshot, readJson } from './transport.js';
import {
  UiCheckbox,
  UiField,
  UiInput,
  UiSegmented,
  type UiSegmentOption,
} from './ui/index.js';

const props = defineProps<{
  account: boolean;
  profile?: AccountProfile;
  isRemoteOnline: boolean;
  isLocalSeat?: boolean;
  hasLocalSave?: boolean;
  connecting: boolean;
  blocked: boolean;
  googleEnabled: boolean;
  passwordEnabled: boolean;
  emailVerificationRequired: boolean;
  turnstileSiteKey?: string;
  developmentEnabled: boolean;
  locale: Locale;
  authError?: TranslationKey;
  authNotice?: TranslationKey;
  requestError: string;
  t: (key: TranslationKey) => string;
}>();

const emit = defineEmits<{
  authenticated: [profile?: AccountProfile];
  profileUpdated: [profile: AccountProfile];
  localImported: [];
  resetLocal: [];
  signInGoogle: [];
  linkGoogle: [];
  signOut: [];
  allSessionsRevoked: [];
  accountDeleted: [];
  connectDev: [token: string];
  disconnectDev: [];
}>();

const authMode = ref<'login' | 'register'>('login');
const resetMode = ref(false);
const resetCode = ref('');
const resetNewPassword = ref('');
const resetCodeBusy = ref(false);
const resetCodeCooldown = ref(0);
let resetCodeTimer: number | undefined;
const authModeOptions = computed<UiSegmentOption<'login' | 'register'>[]>(() => [
  { value: 'login', label: props.t('accountTabSignIn') },
  { value: 'register', label: props.t('accountTabRegister') },
]);

// Login / Register state
const email = ref('');
const verificationCode = ref('');
const codeBusy = ref(false);
const codeCooldown = ref(0);
let codeTimer: number | undefined;
const password = ref('');
const remember = ref(true);
const displayName = ref('');
const callsign = ref('');
const importLocalOnRegister = ref(true);
const confirmResetLocal = ref(false);
const confirmImportLocal = ref(false);
const importLocalBusy = ref(false);
const importLocalNotice = ref<TranslationKey>();
const importLocalError = ref<TranslationKey>();
const formBusy = ref(false);
const formError = ref<TranslationKey>();
const formNotice = ref<TranslationKey>();

function startCodeCooldown(seconds: number) {
  window.clearInterval(codeTimer);
  codeCooldown.value = Math.max(0, Math.ceil(seconds));
  if (codeCooldown.value <= 0) return;
  codeTimer = window.setInterval(() => {
    codeCooldown.value = Math.max(0, codeCooldown.value - 1);
    if (codeCooldown.value <= 0) window.clearInterval(codeTimer);
  }, 1000);
}

function startResetCodeCooldown(seconds: number) {
  window.clearInterval(resetCodeTimer);
  resetCodeCooldown.value = Math.max(0, Math.ceil(seconds));
  if (resetCodeCooldown.value <= 0) return;
  resetCodeTimer = window.setInterval(() => {
    resetCodeCooldown.value = Math.max(0, resetCodeCooldown.value - 1);
    if (resetCodeCooldown.value <= 0) window.clearInterval(resetCodeTimer);
  }, 1000);
}

// Email change state
const newEmail = ref('');
const emailChangeCode = ref('');
const emailChangePassword = ref('');
const emailChangeCodeBusy = ref(false);
const emailChangeCooldown = ref(0);
let emailChangeTimer: number | undefined;
const emailChangeBusy = ref(false);
const emailChangeNotice = ref<TranslationKey>();
const emailChangeError = ref<TranslationKey>();

function startEmailChangeCooldown(seconds: number) {
  window.clearInterval(emailChangeTimer);
  emailChangeCooldown.value = Math.max(0, Math.ceil(seconds));
  if (emailChangeCooldown.value <= 0) return;
  emailChangeTimer = window.setInterval(() => {
    emailChangeCooldown.value = Math.max(0, emailChangeCooldown.value - 1);
    if (emailChangeCooldown.value <= 0) window.clearInterval(emailChangeTimer);
  }, 1000);
}

// Multi-device session state
const activeSessions = ref<number>();
const logoutAllBusy = ref(false);
const sessionError = ref<TranslationKey>();

async function refreshSessionCount() {
  if (!props.account) {
    activeSessions.value = undefined;
    return;
  }
  try {
    const res = await readJson('/api/account/sessions') as { active_count?: number } | null;
    if (typeof res?.active_count === 'number') activeSessions.value = res.active_count;
  } catch {
    // Non-critical session count badge
  }
}

watch(() => props.account, () => {
  void refreshSessionCount();
}, { immediate: true });

onBeforeUnmount(() => {
  window.clearInterval(codeTimer);
  window.clearInterval(resetCodeTimer);
  window.clearInterval(emailChangeTimer);
});

// Profile edit state
const editDisplayName = ref('');
const editCallsign = ref('');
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

// Delete account state
const showDeletePanel = ref(false);
const deleteConfirmText = ref('');
const deletePassword = ref('');
const deleteBusy = ref(false);
const deleteError = ref<TranslationKey>();

// Dev token state
const devToken = ref('');

// Cloudflare Turnstile state for verification-code endpoints
interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}
const regTurnstileEl = ref<HTMLElement | null>(null);
const resetTurnstileEl = ref<HTMLElement | null>(null);
const regTurnstileToken = ref('');
const resetTurnstileToken = ref('');
let regTurnstileWidgetId: string | undefined;
let resetTurnstileWidgetId: string | undefined;
let turnstileLoadPromise: Promise<TurnstileApi | undefined> | undefined;

function loadTurnstileApi(): Promise<TurnstileApi | undefined> {
  if (typeof window === 'undefined') return Promise.resolve(undefined);
  const w = window as unknown as { turnstile?: TurnstileApi };
  if (w.turnstile && typeof w.turnstile.render === 'function') return Promise.resolve(w.turnstile);
  if (!turnstileLoadPromise) {
    turnstileLoadPromise = new Promise(resolve => {
      const existing = document.querySelector('script[data-stars-turnstile]');
      if (existing) {
        existing.addEventListener('load', () => resolve(w.turnstile));
        existing.addEventListener('error', () => resolve(undefined));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.setAttribute('data-stars-turnstile', '1');
      script.onload = () => resolve(w.turnstile);
      script.onerror = () => resolve(undefined);
      document.head.appendChild(script);
    });
  }
  return turnstileLoadPromise;
}

async function mountTurnstile(kind: 'register' | 'reset') {
  const sitekey = props.turnstileSiteKey;
  if (!sitekey) return;
  await nextTick();
  const el = kind === 'register' ? regTurnstileEl.value : resetTurnstileEl.value;
  if (!el) return;
  const existingId = kind === 'register' ? regTurnstileWidgetId : resetTurnstileWidgetId;
  if (existingId) return;
  const api = await loadTurnstileApi();
  if (!api) return;
  const action = kind === 'register' ? 'register_code' : 'reset_code';
  const widgetId = api.render(el, {
    sitekey,
    action,
    theme: 'dark',
    callback: (tok: string) => {
      if (kind === 'register') regTurnstileToken.value = tok;
      else resetTurnstileToken.value = tok;
    },
    'expired-callback': () => {
      if (kind === 'register') regTurnstileToken.value = '';
      else resetTurnstileToken.value = '';
    },
    'error-callback': () => {
      if (kind === 'register') regTurnstileToken.value = '';
      else resetTurnstileToken.value = '';
    },
  });
  if (kind === 'register') regTurnstileWidgetId = widgetId;
  else resetTurnstileWidgetId = widgetId;
}

function resetTurnstile(kind: 'register' | 'reset') {
  const w = typeof window !== 'undefined' ? (window as unknown as { turnstile?: TurnstileApi }) : undefined;
  const widgetId = kind === 'register' ? regTurnstileWidgetId : resetTurnstileWidgetId;
  if (kind === 'register') regTurnstileToken.value = '';
  else resetTurnstileToken.value = '';
  if (widgetId && w?.turnstile?.reset) {
    try { w.turnstile.reset(widgetId); } catch { /* ignore */ }
  }
}

function clearTurnstile(kind: 'register' | 'reset') {
  const w = typeof window !== 'undefined' ? (window as unknown as { turnstile?: TurnstileApi }) : undefined;
  const widgetId = kind === 'register' ? regTurnstileWidgetId : resetTurnstileWidgetId;
  if (widgetId && w?.turnstile?.remove) {
    try { w.turnstile.remove(widgetId); } catch { /* ignore */ }
  }
  if (kind === 'register') { regTurnstileWidgetId = undefined; regTurnstileToken.value = ''; }
  else { resetTurnstileWidgetId = undefined; resetTurnstileToken.value = ''; }
}

watch(
  [() => props.turnstileSiteKey, () => props.passwordEnabled, () => props.emailVerificationRequired, authMode, resetMode],
  ([siteKey, pwEnabled, verifReq, mode, inReset]) => {
    if (siteKey && pwEnabled && verifReq && mode === 'register' && !inReset) {
      void mountTurnstile('register');
    } else {
      clearTurnstile('register');
    }
    if (siteKey && pwEnabled && inReset) {
      void mountTurnstile('reset');
    } else {
      clearTurnstile('reset');
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  clearTurnstile('register');
  clearTurnstile('reset');
});

watch(
  () => props.profile,
  profile => {
    if (!profile) return;
    editDisplayName.value = profile.display_name ?? '';
    editCallsign.value = profile.callsign ?? '';
  },
  { immediate: true },
);

const googleLinked = computed(() => props.profile?.providers.includes('google') ?? false);
const busy = computed(() => props.blocked || formBusy.value || profileBusy.value || passwordBusy.value || emailChangeBusy.value || logoutAllBusy.value || linkBusy.value || deleteBusy.value);

function mapAuthError(error: unknown): TranslationKey {
  if (error instanceof RequestError) {
    switch (error.message) {
      case 'EMAIL_ALREADY_REGISTERED': return 'authErrEmailTaken';
      case 'EMAIL_UNCHANGED': return 'authErrEmailUnchanged';
      case 'ACCOUNT_LOCKED': return 'authErrAccountLocked';
      case 'INVALID_CREDENTIALS': return 'authErrInvalidCredentials';
      case 'WEAK_PASSWORD': return 'authErrWeakPassword';
      case 'INVALID_CURRENT_PASSWORD': return 'authErrWrongCurrentPassword';
      case 'VERIFICATION_CODE_REQUIRED': return 'authErrCodeRequired';
      case 'INVALID_VERIFICATION_CODE': return 'authErrCodeInvalid';
      case 'VERIFICATION_CODE_EXPIRED': return 'authErrCodeExpired';
      case 'VERIFICATION_CODE_LOCKED': return 'authErrCodeLocked';
      case 'VERIFICATION_COOLDOWN': return 'authErrCodeCooldown';
      case 'EMAIL_DELIVERY_UNAVAILABLE': return 'authErrEmailUnavailable';
      case 'EMAIL_SEND_FAILED': return 'authErrEmailSendFailed';
      case 'TURNSTILE_REQUIRED': return 'authErrTurnstileRequired';
      case 'TURNSTILE_FAILED': return 'authErrTurnstileFailed';
      case 'INVALID_LOCAL_SEAT': return 'authErrInvalidLocalSeat';
      case 'TOO_MANY_REQUESTS': return 'authErrTooManyRequests';
      case 'GOOGLE_ALREADY_LINKED': return 'accountLinkConflict';
      case 'CANNOT_UNLINK_LAST_AUTH': return 'accountUnlinkNeedPassword';
      default: break;
    }
  }
  return 'authErrGeneric';
}

async function requestResetCode() {
  if (busy.value || resetCodeBusy.value || resetCodeCooldown.value > 0) return;
  const trimmedEmail = email.value.trim();
  if (!trimmedEmail || !trimmedEmail.includes('@')) {
    formError.value = 'authErrInvalidEmail';
    formNotice.value = undefined;
    return;
  }
  if (props.turnstileSiteKey && !resetTurnstileToken.value) {
    void mountTurnstile('reset');
    formError.value = 'authErrTurnstileRequired';
    formNotice.value = undefined;
    return;
  }
  resetCodeBusy.value = true;
  formError.value = undefined;
  formNotice.value = undefined;
  try {
    const res = await readJson('/api/auth/password/reset/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: trimmedEmail,
        locale: props.locale,
        ...(resetTurnstileToken.value ? { turnstile_token: resetTurnstileToken.value } : {}),
      }),
    }) as { cooldown_s?: number; delivery?: string };
    startResetCodeCooldown(res?.cooldown_s ?? 60);
    formNotice.value = res?.delivery === 'console' ? 'accountCodeSentConsole' : 'accountResetCodeSent';
  } catch (error) {
    formError.value = mapAuthError(error);
  } finally {
    resetCodeBusy.value = false;
    resetTurnstile('reset');
  }
}

async function submitPasswordReset() {
  if (busy.value) return;
  const code = resetCode.value.trim();
  if (!/^\d{6}$/.test(code)) {
    formError.value = code ? 'authErrCodeInvalid' : 'authErrCodeRequired';
    formNotice.value = undefined;
    return;
  }
  formBusy.value = true;
  formError.value = undefined;
  formNotice.value = undefined;
  try {
    await readJson('/api/auth/password/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.value.trim(),
        verification_code: code,
        new_password: resetNewPassword.value,
      }),
    });
    resetCode.value = '';
    resetNewPassword.value = '';
    resetMode.value = false;
    authMode.value = 'login';
    formNotice.value = 'accountResetSuccess';
  } catch (error) {
    formError.value = mapAuthError(error);
  } finally {
    formBusy.value = false;
  }
}

async function requestEmailChangeCode() {
  if (busy.value || emailChangeCodeBusy.value || emailChangeCooldown.value > 0) return;
  const trimmedEmail = newEmail.value.trim();
  if (!trimmedEmail || !trimmedEmail.includes('@')) {
    emailChangeError.value = 'authErrInvalidEmail';
    emailChangeNotice.value = undefined;
    return;
  }
  emailChangeCodeBusy.value = true;
  emailChangeError.value = undefined;
  emailChangeNotice.value = undefined;
  try {
    const res = await readJson('/api/account/email/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        new_email: trimmedEmail,
        locale: props.locale,
      }),
    }) as { cooldown_s?: number; delivery?: string };
    startEmailChangeCooldown(res?.cooldown_s ?? 60);
    emailChangeNotice.value = res?.delivery === 'console' ? 'accountCodeSentConsole' : 'accountCodeSent';
  } catch (error) {
    emailChangeError.value = mapAuthError(error);
  } finally {
    emailChangeCodeBusy.value = false;
  }
}

async function submitEmailChange() {
  if (busy.value) return;
  const code = emailChangeCode.value.trim();
  if (!/^\d{6}$/.test(code)) {
    emailChangeError.value = code ? 'authErrCodeInvalid' : 'authErrCodeRequired';
    emailChangeNotice.value = undefined;
    return;
  }
  emailChangeBusy.value = true;
  emailChangeError.value = undefined;
  emailChangeNotice.value = undefined;
  try {
    const res = await readJson('/api/account/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        new_email: newEmail.value.trim(),
        verification_code: code,
        ...(props.profile?.has_password ? { current_password: emailChangePassword.value } : {}),
      }),
    }) as { profile: AccountProfile };
    newEmail.value = '';
    emailChangeCode.value = '';
    emailChangePassword.value = '';
    emailChangeNotice.value = 'accountEmailUpdated';
    emit('profileUpdated', res.profile);
  } catch (error) {
    emailChangeError.value = mapAuthError(error);
  } finally {
    emailChangeBusy.value = false;
  }
}

async function submitLogoutAll() {
  if (busy.value) return;
  logoutAllBusy.value = true;
  sessionError.value = undefined;
  try {
    await readJson('/api/account/logout-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ include_current: true }),
    });
    emit('allSessionsRevoked');
  } catch (error) {
    sessionError.value = mapAuthError(error);
  } finally {
    logoutAllBusy.value = false;
  }
}

async function requestVerificationCode() {
  if (busy.value || codeBusy.value || codeCooldown.value > 0) return;
  const trimmedEmail = email.value.trim();
  if (!trimmedEmail || !trimmedEmail.includes('@')) {
    formError.value = 'authErrInvalidEmail';
    formNotice.value = undefined;
    return;
  }
  if (props.turnstileSiteKey && !regTurnstileToken.value) {
    void mountTurnstile('register');
    formError.value = 'authErrTurnstileRequired';
    formNotice.value = undefined;
    return;
  }
  codeBusy.value = true;
  formError.value = undefined;
  formNotice.value = undefined;
  try {
    const res = await readJson('/api/auth/register/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: trimmedEmail,
        locale: props.locale,
        ...(regTurnstileToken.value ? { turnstile_token: regTurnstileToken.value } : {}),
      }),
    }) as { cooldown_s?: number; delivery?: string };
    startCodeCooldown(res?.cooldown_s ?? 60);
    formNotice.value = res?.delivery === 'console' ? 'accountCodeSentConsole' : 'accountCodeSent';
  } catch (error) {
    formError.value = mapAuthError(error);
  } finally {
    codeBusy.value = false;
    resetTurnstile('register');
  }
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
  const code = verificationCode.value.trim();
  if (props.emailVerificationRequired && !/^\d{6}$/.test(code)) {
    formError.value = code ? 'authErrCodeInvalid' : 'authErrCodeRequired';
    formNotice.value = undefined;
    return;
  }
  formBusy.value = true;
  formError.value = undefined;
  formNotice.value = undefined;
  try {
    const localSeat =
      importLocalOnRegister.value && props.hasLocalSave ? await exportLocalCivilizationSnapshot() : undefined;
    const res = await readJson('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.value.trim(),
        password: password.value,
        ...(props.emailVerificationRequired ? { verification_code: code } : {}),
        display_name: displayName.value.trim(),
        callsign: callsign.value.trim(),
        remember: remember.value,
        ...(localSeat ? { local_seat: localSeat } : {}),
      }),
    }) as { profile?: AccountProfile };
    password.value = '';
    verificationCode.value = '';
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

async function submitImportLocalSave() {
  if (busy.value || importLocalBusy.value) return;
  importLocalBusy.value = true;
  importLocalError.value = undefined;
  importLocalNotice.value = undefined;
  try {
    const snapshot = await exportLocalCivilizationSnapshot();
    if (!snapshot) {
      importLocalError.value = 'authErrInvalidLocalSeat';
      return;
    }
    await readJson('/api/account/import-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    });
    confirmImportLocal.value = false;
    importLocalNotice.value = 'accountImportSuccess';
    emit('localImported');
  } catch (error) {
    importLocalError.value = mapAuthError(error);
  } finally {
    importLocalBusy.value = false;
  }
}

function triggerResetLocal() {
  confirmResetLocal.value = false;
  emit('resetLocal');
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
          <span v-if="profile?.email_verified" class="account-chip active">
            {{ t('accountEmailVerified') }}
          </span>
          <span class="account-chip" :class="{ active: profile?.has_password }">
            {{ profile?.has_password ? t('accountPasswordSet') : t('accountPasswordNotSet') }}
          </span>
          <span v-if="googleEnabled || googleLinked" class="account-chip" :class="{ active: googleLinked }">
            {{ googleLinked ? t('accountGoogleLinked') : t('accountGoogleNotLinked') }}
          </span>
          <span v-if="activeSessions !== undefined" class="account-chip">
            {{ t('accountActiveSessions') }}: {{ activeSessions }}
          </span>
        </div>
        <p v-if="authNotice || authError || sessionError" class="status-line" role="status">
          {{ sessionError ? t(sessionError) : authError ? t(authError) : authNotice ? t(authNotice) : '' }}
        </p>
        <div class="coordination-actions">
          <button id="account-logout" type="button" :disabled="busy" @click="emit('signOut')">
            {{ t('accountLogout') }}
          </button>
          <button id="account-logout-all" type="button" :disabled="busy" @click="submitLogoutAll">
            {{ logoutAllBusy ? t('accountSubmitting') : t('accountLogoutAll') }}
          </button>
        </div>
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

        <!-- Email Binding / Change -->
        <div class="account-provider-row">
          <div class="subblock-title">{{ profile?.email ? t('accountChangeEmail') : t('accountBindEmail') }}</div>
          <form id="change-email-form" class="stack-form" @submit.prevent="submitEmailChange">
            <UiField :label="t('accountNewEmail')" for-id="change-email-address">
              <UiInput
                id="change-email-address"
                v-model="newEmail"
                type="email"
                autocomplete="email"
                :placeholder="t('accountEmailPh')"
                required
                :disabled="busy"
              />
            </UiField>
            <UiField :label="t('accountEmailCode')" for-id="change-email-code">
              <div class="account-code-row">
                <UiInput
                  id="change-email-code"
                  v-model="emailChangeCode"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  :maxlength="6"
                  :placeholder="t('accountEmailCodePh')"
                  required
                  :disabled="busy"
                />
                <button
                  id="send-change-email-code"
                  type="button"
                  class="account-code-btn"
                  :disabled="busy || emailChangeCodeBusy || emailChangeCooldown > 0"
                  @click="requestEmailChangeCode"
                >
                  {{ emailChangeCodeBusy ? t('accountSendingCode') : emailChangeCooldown > 0 ? `${t('accountResendCodeIn')} ${emailChangeCooldown}s` : t('accountSendCode') }}
                </button>
              </div>
            </UiField>
            <UiField v-if="profile?.has_password" :label="t('accountCurrentPassword')" for-id="change-email-password">
              <UiInput
                id="change-email-password"
                v-model="emailChangePassword"
                type="password"
                autocomplete="current-password"
                required
                :disabled="busy"
              />
            </UiField>
            <button id="confirm-change-email" type="submit" :disabled="busy">
              {{ emailChangeBusy ? t('accountSubmitting') : t('accountConfirmEmailChange') }}
            </button>
          </form>
          <p v-if="emailChangeError || emailChangeNotice" class="status-line" role="status">
            {{ emailChangeError ? t(emailChangeError) : emailChangeNotice ? t(emailChangeNotice) : '' }}
          </p>
        </div>

        <div v-if="googleEnabled" class="account-provider-row">
          <button
            v-if="!googleLinked"
            id="link-google"
            type="button"
            class="google-oauth-btn"
            :disabled="busy"
            @click="emit('linkGoogle')"
          >
            <svg class="google-oauth-logo" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
            </svg>
            <span>{{ t('accountLinkGoogle') }}</span>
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

      <!-- Migrate Local Browser Save into Signed-in Seat -->
      <div v-if="hasLocalSave" class="subblock stack-form">
        <div class="subblock-title">{{ t('accountImportSection') }}</div>
        <p class="meta-line">{{ t('accountImportDesc') }}</p>
        <div class="coordination-actions">
          <button
            v-if="!confirmImportLocal"
            id="import-local-seat"
            type="button"
            :disabled="busy || importLocalBusy"
            @click="confirmImportLocal = true"
          >
            {{ t('accountImportButton') }}
          </button>
          <template v-else>
            <button
              id="confirm-import-local-seat"
              type="button"
              class="primary"
              :disabled="busy || importLocalBusy"
              @click="submitImportLocalSave"
            >
              {{ importLocalBusy ? t('accountSubmitting') : t('accountImportConfirm') }}
            </button>
            <button type="button" :disabled="busy || importLocalBusy" @click="confirmImportLocal = false">
              {{ t('cancelRestart') }}
            </button>
          </template>
        </div>
        <p v-if="importLocalError || importLocalNotice" class="status-line" role="status">
          {{ importLocalError ? t(importLocalError) : importLocalNotice ? t(importLocalNotice) : '' }}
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
      <div v-if="isLocalSeat" class="subblock stack-form">
        <div class="account-card-head">
          <div class="subblock-title">{{ t('localSandbox') }}</div>
          <span class="account-pill">{{ t('accountGuestBadge') }}</span>
        </div>
        <p class="meta-line">{{ t('localSeatNote') }}</p>
        <div class="coordination-actions">
          <button v-if="!confirmResetLocal" id="reset-local-seat" type="button" :disabled="busy" @click="confirmResetLocal = true">
            {{ t('resetLocalSeat') }}
          </button>
          <template v-else>
            <button id="confirm-reset-local-seat" type="button" class="danger-btn" :disabled="busy" @click="triggerResetLocal">
              {{ t('resetLocalConfirm') }}
            </button>
            <button type="button" :disabled="busy" @click="confirmResetLocal = false">{{ t('cancelRestart') }}</button>
          </template>
        </div>
      </div>

      <div v-if="passwordEnabled || googleEnabled" class="subblock stack-form">
        <UiSegmented
          v-if="passwordEnabled && !resetMode"
          v-model="authMode"
          :options="authModeOptions"
          :aria-label="t('tabAccount')"
          size="sm"
        />

        <!-- Forgot / Reset Password Flow -->
        <form v-if="passwordEnabled && resetMode" id="account-reset-form" class="stack-form" @submit.prevent="submitPasswordReset">
          <div class="account-card-head">
            <div class="subblock-title">{{ t('accountResetTitle') }}</div>
            <button
              id="account-back-to-login"
              type="button"
              class="account-link-btn"
              :disabled="busy"
              @click="resetMode = false; formError = undefined; formNotice = undefined"
            >
              {{ t('accountBackToSignIn') }}
            </button>
          </div>
          <UiField :label="t('accountEmail')" for-id="auth-reset-email">
            <UiInput
              id="auth-reset-email"
              v-model="email"
              type="email"
              autocomplete="email"
              :placeholder="t('accountEmailPh')"
              required
              :disabled="busy"
            />
          </UiField>
          <div v-if="turnstileSiteKey" ref="resetTurnstileEl" style="margin-bottom:4px;"></div>
          <UiField :label="t('accountEmailCode')" for-id="auth-reset-code">
            <div class="account-code-row">
              <UiInput
                id="auth-reset-code"
                v-model="resetCode"
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                :maxlength="6"
                :placeholder="t('accountEmailCodePh')"
                required
                :disabled="busy"
              />
              <button
                id="auth-send-reset-code"
                type="button"
                class="account-code-btn"
                :disabled="busy || resetCodeBusy || resetCodeCooldown > 0"
                @click="requestResetCode"
              >
                {{ resetCodeBusy ? t('accountSendingCode') : resetCodeCooldown > 0 ? `${t('accountResendCodeIn')} ${resetCodeCooldown}s` : t('accountSendCode') }}
              </button>
            </div>
          </UiField>
          <UiField :label="t('accountNewPassword')" for-id="auth-reset-password">
            <UiInput
              id="auth-reset-password"
              v-model="resetNewPassword"
              type="password"
              autocomplete="new-password"
              :placeholder="t('accountPasswordPh')"
              required
              :disabled="busy"
            />
          </UiField>
          <button id="account-reset-submit" type="submit" class="primary" :disabled="busy || connecting">
            {{ formBusy ? t('accountSubmitting') : t('accountResetSubmit') }}
          </button>
        </form>

        <!-- Email / Password Sign-in -->
        <form v-else-if="passwordEnabled && authMode === 'login'" id="account-login-form" class="stack-form" @submit.prevent="submitLogin">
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
          <div class="account-login-meta">
            <UiCheckbox v-model="remember" :label="t('accountRemember')" :disabled="busy" />
            <button
              id="account-forgot-password"
              type="button"
              class="account-link-btn"
              :disabled="busy"
              @click="resetMode = true; formError = undefined; formNotice = undefined"
            >
              {{ t('accountForgotPassword') }}
            </button>
          </div>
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
          <div v-if="emailVerificationRequired && turnstileSiteKey" ref="regTurnstileEl" style="margin-bottom:4px;"></div>
          <UiField v-if="emailVerificationRequired" :label="t('accountEmailCode')" for-id="auth-reg-code">
            <div class="account-code-row">
              <UiInput
                id="auth-reg-code"
                v-model="verificationCode"
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                :maxlength="6"
                :placeholder="t('accountEmailCodePh')"
                required
                :disabled="busy"
              />
              <button
                id="auth-send-code"
                type="button"
                class="account-code-btn"
                :disabled="busy || codeBusy || codeCooldown > 0"
                @click="requestVerificationCode"
              >
                {{ codeBusy ? t('accountSendingCode') : codeCooldown > 0 ? `${t('accountResendCodeIn')} ${codeCooldown}s` : t('accountSendCode') }}
              </button>
            </div>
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
          <div v-if="hasLocalSave" class="stack-form" style="gap:4px;">
            <UiCheckbox v-model="importLocalOnRegister" :label="t('accountMigrateLocal')" :disabled="busy" />
            <p class="meta-line">{{ t('accountMigrateLocalHint') }}</p>
          </div>
          <button id="account-register-submit" type="submit" class="primary" :disabled="busy || connecting">
            {{ formBusy ? t('accountSubmitting') : t('accountSubmitRegister') }}
          </button>
        </form>

        <div v-if="passwordEnabled && googleEnabled" class="account-divider">{{ t('accountOrDivider') }}</div>

        <button
          v-if="googleEnabled"
          id="google-sign-in"
          type="button"
          class="google-oauth-btn"
          :class="{ primary: !passwordEnabled }"
          :disabled="connecting || busy"
          @click="emit('signInGoogle')"
        >
          <svg class="google-oauth-logo" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          <span>{{ t('googleSignIn') }}</span>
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
