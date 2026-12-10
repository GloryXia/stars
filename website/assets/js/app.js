/* 《光锥之外》官网交互脚本：双语切换、观测语法演示、预留接口与环境自检 */
(function () {
  // Integration endpoints (override via window.__STARS_ENDPOINTS__ if deployed across origins)
  window.__STARS_ENDPOINTS__ = window.__STARS_ENDPOINTS__ || {
    apiBase: '',
    authOptions: '/api/auth/options',
    authMe: '/api/account/me',
    authLogout: '/api/auth/logout',
    authOidcGoogle: '/api/auth/google/start',
    authOidcApple: '/api/auth/apple/start',
    authLogin: '/api/auth/login',
    authRegister: '/api/auth/register',
    authRegisterCode: '/api/auth/register/code',
    authResetCode: '/api/auth/password/reset/code',
    authResetPassword: '/api/auth/password/reset',
    wsGateway: 'wss://gateway.beyondlightcone.org/ws',
    webClientDev: 'http://localhost:5173',
    webClientDist: '../app/',
    gameReturnPath: '/app/',
    loginPath: '/login/',
    healthReady: '/health/ready',
    iosAppStore: null,
    iosTestFlight: null,
    androidPlay: null,
    androidApk: null
  };

  function initCleanRoutes() {
    if (!/^https?:$/i.test(window.location.protocol)) return;
    const { pathname, search, hash } = window.location;
    if (/\/index\.html$/i.test(pathname)) {
      const cleanPath = pathname.replace(/index\.html$/i, '') || '/';
      window.history.replaceState(null, '', cleanPath + search + hash);
    }
  }

  function initHeaderAndLang() {
    if (window.StarsI18n) {
      window.StarsI18n.applyTranslations();
    }

    document.querySelectorAll('[data-lang-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (window.StarsI18n) window.StarsI18n.toggleLocale();
      });
    });

    const menuBtn = document.getElementById('menu-toggle');
    const drawer = document.getElementById('mobile-drawer');
    if (menuBtn && drawer) {
      menuBtn.addEventListener('click', () => {
        const open = drawer.classList.toggle('is-open');
        menuBtn.setAttribute('aria-expanded', String(open));
      });
      drawer.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', () => {
          drawer.classList.remove('is-open');
          menuBtn.setAttribute('aria-expanded', 'false');
        });
      });
    }
  }

  function initScrollHeader() {
    const header = document.querySelector('.site-header.is-hero-header');
    if (!header) return;
    const sync = () => {
      header.classList.toggle('is-scrolled', window.scrollY > 80);
    };
    window.addEventListener('scroll', sync, { passive: true });
    sync();
  }

  function initPureSkyToggle() {
    const btn = document.getElementById('pure-sky-btn');
    const exitBtn = document.getElementById('pure-sky-exit');
    const escToast = document.getElementById('pure-sky-toast');
    const hero = document.getElementById('hero-stage');
    if (!btn || !hero || !window.StarsI18n) return;
    const panels = document.querySelectorAll('#hero-stage .hero-content, #hero-stage .hero-foot, #galaxy-delay-svg');
    let toastTimer = null;

    const syncUi = () => {
      const active = hero.classList.contains('is-pure-sky');
      document.body.classList.toggle('is-pure-sky', active);
      btn.setAttribute('aria-pressed', String(active));
      const label = window.StarsI18n.t(active ? 'hero.puresky.exit' : 'hero.puresky');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
      if (exitBtn) {
        const exitLabel = window.StarsI18n.t('hero.puresky.exit');
        exitBtn.hidden = !active;
        exitBtn.setAttribute('aria-label', exitLabel);
        exitBtn.setAttribute('title', exitLabel);
      }
      panels.forEach(panel => { panel.inert = active; });
    };

    const setPureSky = (active) => {
      hero.classList.toggle('is-pure-sky', active);
      syncUi();
      clearTimeout(toastTimer);
      if (escToast) {
        escToast.hidden = !active;
        if (active) {
          toastTimer = setTimeout(() => { escToast.hidden = true; }, 2200);
        }
      }
      document.dispatchEvent(new Event('stars:skychange'));
    };

    btn.addEventListener('click', () => setPureSky(!hero.classList.contains('is-pure-sky')));
    if (exitBtn) exitBtn.addEventListener('click', () => setPureSky(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && hero.classList.contains('is-pure-sky')) {
        setPureSky(false);
      }
    });
    document.addEventListener('stars:localechange', syncUi);
    syncUi();
  }

  function initScaleTip() {
    const wrap = document.getElementById('scale-tip-wrap');
    const btn = document.getElementById('scale-tip-btn');
    const pop = document.getElementById('scale-tip-popover');
    if (!wrap || !btn || !pop) return;

    let pinned = false;
    let hideTimer = null;

    const show = () => {
      clearTimeout(hideTimer);
      pop.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
    };

    const hide = (force) => {
      if (pinned && !force) return;
      clearTimeout(hideTimer);
      pinned = false;
      pop.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    };

    const scheduleHide = () => {
      if (pinned) return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => hide(false), 160);
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (pinned && !pop.hidden) {
        hide(true);
      } else {
        pinned = true;
        show();
      }
    });

    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') show();
    });
    btn.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') scheduleHide();
    });
    pop.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') clearTimeout(hideTimer);
    });
    pop.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') scheduleHide();
    });
    btn.addEventListener('focus', show);
    btn.addEventListener('blur', () => {
      if (!pinned) scheduleHide();
    });

    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) hide(true);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !pop.hidden) hide(true);
    });
    document.addEventListener('stars:skychange', () => hide(true));
  }

  function initGrammarExplorer() {
    const svg = document.getElementById('grammar-svg');
    const logEl = document.getElementById('grammar-log');
    const metaEl = document.getElementById('grammar-meta');
    if (!svg || !logEl || !metaEl) return;

    let stage = 1;
    let view = 'bubble';

    function renderDiagram() {
      const t = window.StarsI18n ? window.StarsI18n.t : (k) => k;
      const isCelestial = view === 'celestial';

      let content = '';
      if (isCelestial) {
        // Spherical graticule lines for Celestial Sphere mode
        content += `
          <g stroke="#24344A" stroke-width="0.9" fill="none" opacity="0.65">
            <ellipse cx="260" cy="85" rx="220" ry="70"/>
            <line x1="20" y1="85" x2="500" y2="85" stroke-dasharray="3 4"/>
            <line x1="260" y1="8" x2="260" y2="162"/>
            <path d="M120 14 Q170 85 120 156"/>
            <path d="M400 14 Q350 85 400 156"/>
          </g>
          <text x="16" y="22" fill="#5C6B7D" font-family="JetBrains Mono, monospace" font-size="10">SKY VIEW · FOV 78°</text>
        `;
      } else {
        // Polar rings for 3D Star Map mode
        content += `
          <g stroke="#24344A" stroke-width="0.9" fill="none" opacity="0.75">
            <ellipse cx="110" cy="105" rx="90" ry="34"/>
            <ellipse cx="110" cy="105" rx="180" ry="64"/>
            <line x1="20" y1="105" x2="490" y2="105"/>
          </g>
          <circle cx="110" cy="105" r="3" fill="#FFF4E8"/>
          <circle cx="110" cy="105" r="11" fill="none" stroke="#6FE3FF" stroke-width="1.3"/>
          <text x="16" y="22" fill="#5C6B7D" font-family="JetBrains Mono, monospace" font-size="10">STAR MAP · 3D VIEW</text>
        `;
      }

      if (stage === 1) {
        if (isCelestial) {
          content += `
            <defs>
              <radialGradient id="mistBlob"><stop offset="0" stop-color="#78C2FF" stop-opacity="0.34"/><stop offset="1" stop-color="#78C2FF" stop-opacity="0"/></radialGradient>
            </defs>
            <ellipse cx="330" cy="70" rx="58" ry="34" fill="url(#mistBlob)" transform="rotate(-18 330 70)"/>
            <circle cx="330" cy="70" r="46" fill="none" stroke="#9AA9BA" stroke-opacity="0.5" stroke-dasharray="3 5"/>
            <text x="330" y="135" text-anchor="middle" fill="#78C2FF" font-family="JetBrains Mono, monospace" font-size="10">FAINT SIGNAL</text>
          `;
        } else {
          content += `
            <path d="M110 105 L430 28 A120 120 0 0 1 452 92 Z" fill="#78C2FF" fill-opacity="0.08" stroke="#78C2FF" stroke-opacity="0.45" stroke-dasharray="3 5"/>
            <text x="355" y="45" fill="#78C2FF" font-family="JetBrains Mono, monospace" font-size="10">ROUGH SECTOR</text>
          `;
        }
        logEl.textContent = t('obs.s1.log');
        metaEl.textContent = t('obs.s1.meta');
      } else if (stage === 2) {
        if (isCelestial) {
          content += `
            <g transform="translate(335,72)" stroke="#EAF2FF" stroke-width="1.3" fill="none">
              <circle r="11"/>
              <circle r="24" stroke="#9AA9BA" stroke-opacity="0.5" stroke-dasharray="2 4"/>
              <line x1="15" y1="0" x2="32" y2="0"/><line x1="-15" y1="0" x2="-32" y2="0"/>
              <line x1="0" y1="15" x2="0" y2="32"/><line x1="0" y1="-15" x2="0" y2="-32"/>
            </g>
            <text x="335" y="124" text-anchor="middle" fill="#EAF2FF" font-family="JetBrains Mono, monospace" font-size="10">DIRECTION LOCKED</text>
          `;
        } else {
          content += `
            <defs>
              <linearGradient id="infRay" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stop-color="#EAF2FF" stop-opacity="0.95"/>
                <stop offset="1" stop-color="#EAF2FF" stop-opacity="0"/>
              </linearGradient>
            </defs>
            <line x1="115" y1="103" x2="480" y2="32" stroke="url(#infRay)" stroke-width="1.6"/>
            <text x="330" y="46" fill="#EAF2FF" font-family="JetBrains Mono, monospace" font-size="10">DIRECTION KNOWN · RANGE UNKNOWN</text>
          `;
        }
        logEl.textContent = t('obs.s2.log');
        metaEl.textContent = t('obs.s2.meta');
      } else {
        if (isCelestial) {
          content += `
            <g transform="translate(335,72)" stroke="#A98BFF" stroke-width="1.2" fill="none">
              <ellipse rx="28" ry="12" transform="rotate(-16)" fill="#A98BFF" fill-opacity="0.08"/>
              <circle r="3" fill="#EAF2FF" stroke="none"/>
              <line x1="-18" y1="0" x2="18" y2="0" stroke="#EAF2FF"/>
              <line x1="0" y1="-18" x2="0" y2="18" stroke="#EAF2FF"/>
            </g>
            <text x="335" y="124" text-anchor="middle" fill="#A98BFF" font-family="JetBrains Mono, monospace" font-size="10">20.3 ± 0.4 LY</text>
          `;
        } else {
          content += `
            <circle cx="84" cy="128" r="2.8" fill="#6FE3FF"/>
            <circle cx="152" cy="82" r="2.8" fill="#6FE3FF"/>
            <line x1="110" y1="105" x2="84" y2="128" stroke="#2C7F99" stroke-width="1"/>
            <line x1="110" y1="105" x2="152" y2="82" stroke="#2C7F99" stroke-width="1"/>
            <line x1="110" y1="105" x2="392" y2="56" stroke="#A98BFF" stroke-opacity="0.45" stroke-dasharray="3 4"/>
            <line x1="84" y1="128" x2="392" y2="56" stroke="#A98BFF" stroke-opacity="0.45" stroke-dasharray="3 4"/>
            <line x1="152" y1="82" x2="392" y2="56" stroke="#A98BFF" stroke-opacity="0.45" stroke-dasharray="3 4"/>
            <g transform="translate(392,56)">
              <ellipse rx="24" ry="10" transform="rotate(-18)" fill="#A98BFF" fill-opacity="0.10" stroke="#A98BFF" stroke-width="1.2"/>
              <circle r="3" fill="#EAF2FF"/>
            </g>
            <text x="392" y="92" text-anchor="middle" fill="#A98BFF" font-family="JetBrains Mono, monospace" font-size="10">POSITION LOCKED · 20.3 LY</text>
          `;
        }
        logEl.textContent = t('obs.s3.log');
        metaEl.textContent = t('obs.s3.meta');
      }

      svg.innerHTML = content;
    }

    document.querySelectorAll('[data-grammar-stage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stage = Number(btn.getAttribute('data-grammar-stage'));
        document.querySelectorAll('[data-grammar-stage]').forEach((b) => {
          b.setAttribute('aria-selected', String(b === btn));
        });
        renderDiagram();
      });
    });

    document.querySelectorAll('[data-grammar-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        view = btn.getAttribute('data-grammar-view') || 'bubble';
        document.querySelectorAll('[data-grammar-view]').forEach((b) => {
          b.setAttribute('aria-selected', String(b === btn));
        });
        renderDiagram();
      });
    });

    document.addEventListener('stars:localechange', renderDiagram);
    renderDiagram();
  }

  function initRelayToggles() {
    document.querySelectorAll('.relay-mode-btn').forEach((btn) => {
      const updateText = () => {
        const mode = btn.getAttribute('data-mode') || 'offline';
        if (window.StarsI18n) {
          btn.textContent = window.StarsI18n.t(mode === 'offline' ? 'off.l1.mode.offline' : 'off.l1.mode.always');
        }
      };
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-mode') === 'offline' ? 'always' : 'offline';
        btn.setAttribute('data-mode', next);
        updateText();
      });
      document.addEventListener('stars:localechange', updateText);
      updateText();
    });
  }

  function setStatus(el, msg, variant) {
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('is-active', 'is-warn');
    if (variant) el.classList.add(variant);
  }

  function resolveApiUrl(path) {
    const base = (window.__STARS_ENDPOINTS__ && window.__STARS_ENDPOINTS__.apiBase) || '';
    if (!base) return path;
    return base.replace(/\/$/, '') + path;
  }

  function sanitizeRelativePath(value, fallback) {
    if (typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\r\n\0]/.test(value)) {
      return value;
    }
    return fallback;
  }

  function resolveGameEntryUrl() {
    const ep = window.__STARS_ENDPOINTS__ || {};
    const fallback = ep.gameReturnPath || '/app/';
    try {
      const next = new URLSearchParams(window.location.search).get('next');
      if (next) return sanitizeRelativePath(next, fallback);
    } catch (_) {}
    try {
      const saved = localStorage.getItem('stars.website.clientUrl');
      if (saved && /^https?:\/\//i.test(saved)) return saved;
    } catch (_) {}
    return fallback;
  }

  function resolveLoginRedirectUrl(nextHref, reason) {
    const ep = window.__STARS_ENDPOINTS__ || {};
    const loginPath = ep.loginPath || '/login/';
    try {
      const loginUrl = new URL(loginPath, window.location.origin);
      const nextUrl = new URL(nextHref || ep.gameReturnPath || '/app/', window.location.href);
      if (nextUrl.origin === window.location.origin) {
        nextUrl.searchParams.delete('entry');
        const cleanNext = sanitizeRelativePath(nextUrl.pathname + nextUrl.search + nextUrl.hash, ep.gameReturnPath || '/app/');
        loginUrl.searchParams.set('next', cleanNext);
      }
      if (reason) loginUrl.searchParams.set('reason', reason);
      return loginUrl.pathname + loginUrl.search + loginUrl.hash;
    } catch (_) {
      return loginPath;
    }
  }

  function isGameEntryLink(link) {
    const href = link && link.getAttribute ? link.getAttribute('href') : '';
    if (!href) return false;
    try {
      const url = new URL(href, window.location.href);
      return url.origin === window.location.origin && (url.pathname === '/app' || url.pathname.startsWith('/app/'));
    } catch (_) {
      return false;
    }
  }

  let authOptionsPromise = null;
  function fetchAuthOptions(forceRefresh) {
    if (forceRefresh || !authOptionsPromise) {
      const ep = window.__STARS_ENDPOINTS__ || {};
      authOptionsPromise = apiJson(ep.authOptions || '/api/auth/options', { method: 'GET' })
        .catch(() => null);
    }
    return authOptionsPromise;
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) authOptionsPromise = null;
  });

  async function apiJson(path, init) {
    const response = await fetch(resolveApiUrl(path), {
      credentials: 'include',
      ...init,
    });
    if (response.status === 204) return null;
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const code = body && body.error && typeof body.error.code === 'string' ? body.error.code : `HTTP_${response.status}`;
      const error = new Error(code);
      error.code = code;
      error.status = response.status;
      error.meta = body && body.error ? body.error : null;
      throw error;
    }
    return body;
  }

  function initAuthPages() {
    const loginStatus = document.getElementById('login-status');
    const regStatus = document.getElementById('register-status');
    if (!loginStatus && !regStatus) return;

    const t = (key, vars) => (window.StarsI18n ? window.StarsI18n.t(key, vars) : key);
    const ep = window.__STARS_ENDPOINTS__ || {};
    const statusTarget = loginStatus || regStatus;
    const googleBtns = Array.from(document.querySelectorAll('[data-oauth-provider="google"]'));
    const codeField = document.getElementById('reg-code-field');
    const codeInput = document.getElementById('reg-code');
    const sendCodeBtn = document.getElementById('reg-send-code-btn');
    let googleAvailable = false;
    let emailVerificationRequired = true;

    const syncCodeFieldVisibility = () => {
      if (codeField) codeField.hidden = !emailVerificationRequired;
      if (codeInput) codeInput.required = emailVerificationRequired;
      if (regStatus && !emailVerificationRequired) {
        const idleKey = regStatus.getAttribute('data-i18n');
        if (idleKey === 'reg.status.idle') {
          regStatus.setAttribute('data-i18n', 'reg.status.idleTrial');
          regStatus.textContent = t('reg.status.idleTrial');
        }
      }
    };

    const applyInitialLoginReason = () => {
      if (!loginStatus) return;
      try {
        const params = new URLSearchParams(window.location.search);
        const reason = params.get('reason');
        const loginFlag = params.get('login');
        if (loginFlag === 'failed' || reason === 'failed') {
          setStatus(loginStatus, t('login.status.failed'), 'is-warn');
        } else if (reason === 'expired') {
          setStatus(loginStatus, t('login.status.expired'), 'is-warn');
        } else if (reason === 'signed_out') {
          setStatus(loginStatus, t('login.status.signedOut'), 'is-active');
        } else if (reason === 'required') {
          setStatus(loginStatus, t('login.status.required'), 'is-active');
        }
      } catch (_) {}
    };
    applyInitialLoginReason();

    let turnstileSiteKey = '';
    let turnstileScriptPromise = null;
    const loadTurnstileApi = () => {
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        return Promise.resolve(window.turnstile);
      }
      if (!turnstileScriptPromise) {
        turnstileScriptPromise = new Promise((resolve, reject) => {
          const existing = document.querySelector('script[data-stars-turnstile]');
          if (existing) {
            existing.addEventListener('load', () => resolve(window.turnstile));
            existing.addEventListener('error', () => reject(new Error('TURNSTILE_LOAD_FAILED')));
            return;
          }
          const s = document.createElement('script');
          s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
          s.async = true;
          s.defer = true;
          s.setAttribute('data-stars-turnstile', '1');
          s.onload = () => resolve(window.turnstile);
          s.onerror = () => reject(new Error('TURNSTILE_LOAD_FAILED'));
          document.head.appendChild(s);
        });
      }
      return turnstileScriptPromise;
    };

    const createTurnstileSlot = (wrapId, hostId, action) => {
      const slot = { token: '', widgetId: null, rendered: false };
      slot.ensure = async () => {
        if (!turnstileSiteKey || slot.rendered) return;
        const wrap = document.getElementById(wrapId);
        const host = document.getElementById(hostId);
        if (!wrap || !host) return;
        wrap.hidden = false;
        try {
          const api = await loadTurnstileApi();
          if (!api || slot.rendered) return;
          slot.rendered = true;
          slot.widgetId = api.render(host, {
            sitekey: turnstileSiteKey,
            action,
            theme: 'dark',
            callback: (tok) => { slot.token = String(tok || ''); },
            'expired-callback': () => { slot.token = ''; },
            'error-callback': () => { slot.token = ''; },
          });
        } catch (_) {}
      };
      slot.reset = () => {
        slot.token = '';
        if (slot.widgetId !== null && window.turnstile && typeof window.turnstile.reset === 'function') {
          try { window.turnstile.reset(slot.widgetId); } catch (_) {}
        }
      };
      return slot;
    };

    const regTurnstile = createTurnstileSlot('reg-turnstile-wrap', 'reg-turnstile', 'register_code');
    const resetTurnstile = createTurnstileSlot('reset-turnstile-wrap', 'reset-turnstile', 'reset_code');

    const probeAuthOptions = async () => {
      try {
        const opts = await fetchAuthOptions(true);
        if (!opts) throw new Error('AUTH_OPTIONS_UNAVAILABLE');
        googleAvailable = Boolean(opts && opts.google === true);
        emailVerificationRequired = opts && typeof opts.email_verification_required === 'boolean'
          ? opts.email_verification_required
          : true;
        turnstileSiteKey = typeof opts.turnstile_site_key === 'string' ? opts.turnstile_site_key : '';
        syncCodeFieldVisibility();
        if (turnstileSiteKey && emailVerificationRequired) {
          void regTurnstile.ensure();
        }
        googleBtns.forEach((btn) => {
          btn.disabled = !googleAvailable;
          btn.setAttribute('aria-disabled', String(!googleAvailable));
          const chip = btn.querySelector('[data-google-chip]');
          if (chip) {
            chip.textContent = googleAvailable ? t('login.googleTag') : t('login.googleUnavailable');
            chip.classList.toggle('chip-pending', !googleAvailable);
          }
        });
        if (opts && opts.resume === true) {
          try {
            const params = new URLSearchParams(window.location.search);
            if (loginStatus && params.get('reason') === 'required' && params.get('next')) {
              window.location.replace(resolveGameEntryUrl());
              return;
            }
          } catch (_) {}
          try {
            const me = await apiJson(ep.authMe || '/api/account/me', { method: 'GET' });
            const p = me && me.profile;
            const name = (p && (p.callsign || p.display_name || p.email)) || 'Observer';
            setStatus(statusTarget, t('login.status.signedIn', { name }), 'is-active');
          } catch (_) {}
        }
      } catch (_) {
        googleAvailable = false;
        googleBtns.forEach((btn) => {
          btn.disabled = true;
          btn.setAttribute('aria-disabled', 'true');
          const chip = btn.querySelector('[data-google-chip]');
          if (chip) {
            chip.textContent = t('login.googleUnavailable');
            chip.classList.add('chip-pending');
          }
        });
        setStatus(statusTarget, t('login.status.offline'), 'is-warn');
      }
    };
    void probeAuthOptions();

    googleBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!googleAvailable) {
          setStatus(statusTarget, t('login.status.oauthUnavailable'), 'is-warn');
          return;
        }
        btn.disabled = true;
        setStatus(statusTarget, t('login.status.oauth', { provider: 'Google' }), 'is-active');
        try {
          const nextReturn = sanitizeRelativePath(resolveGameEntryUrl(), ep.gameReturnPath || '/app/');
          const data = await apiJson(ep.authOidcGoogle || '/api/auth/google/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ return_to: nextReturn }),
          });
          if (data && data.url) {
            window.location.assign(data.url);
            return;
          }
          setStatus(statusTarget, t('login.status.form'), 'is-warn');
        } catch (_) {
          setStatus(statusTarget, t('login.status.offline'), 'is-warn');
        } finally {
          btn.disabled = false;
        }
      });
    });

    const loginForm = document.getElementById('login-form');
    if (loginForm && loginStatus) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = (document.getElementById('login-email')?.value || '').trim();
        const password = document.getElementById('login-pass')?.value || '';
        const remember = Boolean(document.getElementById('login-remember')?.checked);
        if (!email || !email.includes('@') || password.length < 1) {
          setStatus(loginStatus, t('login.status.invalid'), 'is-warn');
          return;
        }
        const submitBtn = loginForm.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        setStatus(loginStatus, t('login.status.submitting'), 'is-active');
        try {
          await apiJson(ep.authLogin || '/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password, remember }),
          });
          setStatus(loginStatus, t('login.status.success'), 'is-active');
          setTimeout(() => { window.location.assign(resolveGameEntryUrl()); }, 450);
        } catch (err) {
          const code = err && err.code;
          if (code === 'INVALID_CREDENTIALS') setStatus(loginStatus, t('login.status.errCreds'), 'is-warn');
          else if (code === 'ACCOUNT_LOCKED') setStatus(loginStatus, t('login.status.errLocked'), 'is-warn');
          else if (code === 'TOO_MANY_REQUESTS') setStatus(loginStatus, t('login.status.errRate'), 'is-warn');
          else if (!err || !err.status) setStatus(loginStatus, t('login.status.offline'), 'is-warn');
          else setStatus(loginStatus, t('login.status.form'), 'is-warn');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });

      const resetForm = document.getElementById('reset-form');
      const openResetBtn = document.getElementById('open-reset-form-btn');
      const backToLoginBtn = document.getElementById('back-to-login-btn');
      const resetSendCodeBtn = document.getElementById('reset-send-code-btn');
      if (resetForm && openResetBtn && backToLoginBtn) {
        let resetCooldown = 0;
        let resetTimer = 0;

        const updateResetBtnLabel = () => {
          if (!resetSendCodeBtn) return;
          if (resetCooldown > 0) {
            resetSendCodeBtn.disabled = true;
            resetSendCodeBtn.textContent = t('reg.code.resend', { sec: resetCooldown });
          } else {
            resetSendCodeBtn.disabled = false;
            resetSendCodeBtn.textContent = t('reg.code.send');
          }
        };

        const startResetCooldown = (seconds) => {
          window.clearInterval(resetTimer);
          resetCooldown = Math.max(0, Math.ceil(seconds));
          updateResetBtnLabel();
          if (resetCooldown <= 0) return;
          resetTimer = window.setInterval(() => {
            resetCooldown = Math.max(0, resetCooldown - 1);
            updateResetBtnLabel();
            if (resetCooldown <= 0) window.clearInterval(resetTimer);
          }, 1000);
        };

        document.addEventListener('stars:localechange', updateResetBtnLabel);

        openResetBtn.addEventListener('click', () => {
          const loginEmail = (document.getElementById('login-email')?.value || '').trim();
          const resetEmailInput = document.getElementById('reset-email');
          if (resetEmailInput && loginEmail && !resetEmailInput.value) resetEmailInput.value = loginEmail;
          loginForm.hidden = true;
          resetForm.hidden = false;
          if (turnstileSiteKey) void resetTurnstile.ensure();
          setStatus(loginStatus, t('login.reset.idle'));
        });

        backToLoginBtn.addEventListener('click', () => {
          resetForm.hidden = true;
          loginForm.hidden = false;
          setStatus(loginStatus, t('login.status.idle'));
        });

        if (resetSendCodeBtn) {
          resetSendCodeBtn.addEventListener('click', async () => {
            if (resetCooldown > 0) return;
            const email = (document.getElementById('reset-email')?.value || '').trim();
            if (!email || !email.includes('@')) {
              setStatus(loginStatus, t('reg.status.errEmailInvalid'), 'is-warn');
              return;
            }
            if (turnstileSiteKey && !resetTurnstile.token) {
              void resetTurnstile.ensure();
              setStatus(loginStatus, t('reg.status.errTurnstileRequired'), 'is-warn');
              return;
            }
            resetSendCodeBtn.disabled = true;
            resetSendCodeBtn.textContent = t('reg.code.sending');
            setStatus(loginStatus, t('reg.status.sendingCode'), 'is-active');
            try {
              const locale = window.StarsI18n && typeof window.StarsI18n.getLocale === 'function'
                ? window.StarsI18n.getLocale()
                : 'zh-CN';
              const body = { email, locale };
              if (resetTurnstile.token) body.turnstile_token = resetTurnstile.token;
              const res = await apiJson(ep.authResetCode || '/api/auth/password/reset/code', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              });
              startResetCooldown((res && res.cooldown_s) || 60);
              setStatus(
                loginStatus,
                res && res.delivery === 'console' ? t('reg.status.codeSentConsole') : t('login.reset.codeSent'),
                'is-active',
              );
            } catch (err) {
              const code = err && err.code;
              if (code === 'TURNSTILE_REQUIRED') setStatus(loginStatus, t('reg.status.errTurnstileRequired'), 'is-warn');
              else if (code === 'TURNSTILE_FAILED') setStatus(loginStatus, t('reg.status.errTurnstileFailed'), 'is-warn');
              else if (code === 'VERIFICATION_COOLDOWN') {
                const waitSec = Number(err && err.meta && err.meta.retry_after_s) || 60;
                startResetCooldown(waitSec);
                setStatus(loginStatus, t('reg.status.errCodeCooldown', { sec: waitSec }), 'is-warn');
              } else if (code === 'EMAIL_DELIVERY_UNAVAILABLE') setStatus(loginStatus, t('reg.status.errMailUnavailable'), 'is-warn');
              else if (code === 'EMAIL_SEND_FAILED') setStatus(loginStatus, t('reg.status.errMailFailed'), 'is-warn');
              else if (code === 'TOO_MANY_REQUESTS') setStatus(loginStatus, t('login.status.errRate'), 'is-warn');
              else if (!err || !err.status) setStatus(loginStatus, t('login.status.offline'), 'is-warn');
              else setStatus(loginStatus, t('login.status.form'), 'is-warn');
              if (resetCooldown <= 0) updateResetBtnLabel();
            } finally {
              resetTurnstile.reset();
            }
          });
        }

        resetForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const email = (document.getElementById('reset-email')?.value || '').trim();
          const verificationCode = (document.getElementById('reset-code')?.value || '').trim();
          const newPassword = document.getElementById('reset-pass')?.value || '';
          if (!email.includes('@') || !/^\d{6}$/.test(verificationCode)) {
            setStatus(loginStatus, t('reg.status.errCodeInvalid'), 'is-warn');
            return;
          }
          if (newPassword.length < 8) {
            setStatus(loginStatus, t('reg.status.errWeakPass'), 'is-warn');
            return;
          }
          const submitBtn = resetForm.querySelector('button[type="submit"]');
          if (submitBtn) submitBtn.disabled = true;
          setStatus(loginStatus, t('login.reset.submitting'), 'is-active');
          try {
            await apiJson(ep.authResetPassword || '/api/auth/password/reset', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email,
                verification_code: verificationCode,
                new_password: newPassword,
              }),
            });
            const loginEmailEl = document.getElementById('login-email');
            if (loginEmailEl) loginEmailEl.value = email;
            resetForm.reset();
            resetForm.hidden = true;
            loginForm.hidden = false;
            setStatus(loginStatus, t('login.reset.success'), 'is-active');
          } catch (err) {
            const code = err && err.code;
            if (code === 'WEAK_PASSWORD') setStatus(loginStatus, t('reg.status.errWeakPass'), 'is-warn');
            else if (code === 'INVALID_VERIFICATION_CODE') setStatus(loginStatus, t('reg.status.errCodeInvalid'), 'is-warn');
            else if (code === 'VERIFICATION_CODE_EXPIRED') setStatus(loginStatus, t('reg.status.errCodeExpired'), 'is-warn');
            else if (code === 'VERIFICATION_CODE_LOCKED') setStatus(loginStatus, t('reg.status.errCodeLocked'), 'is-warn');
            else if (code === 'TOO_MANY_REQUESTS') setStatus(loginStatus, t('login.status.errRate'), 'is-warn');
            else if (!err || !err.status) setStatus(loginStatus, t('login.status.offline'), 'is-warn');
            else setStatus(loginStatus, t('login.status.form'), 'is-warn');
          } finally {
            if (submitBtn) submitBtn.disabled = false;
          }
        });
      }
    }

    const regForm = document.getElementById('register-form');
    if (regForm && regStatus) {
      let cooldownRemaining = 0;
      let cooldownTimer = 0;

      const updateSendBtnLabel = () => {
        if (!sendCodeBtn) return;
        if (cooldownRemaining > 0) {
          sendCodeBtn.disabled = true;
          sendCodeBtn.textContent = t('reg.code.resend', { sec: cooldownRemaining });
        } else {
          sendCodeBtn.disabled = false;
          sendCodeBtn.textContent = t('reg.code.send');
        }
      };

      const startCooldown = (seconds) => {
        window.clearInterval(cooldownTimer);
        cooldownRemaining = Math.max(0, Math.ceil(seconds));
        updateSendBtnLabel();
        if (cooldownRemaining <= 0) return;
        cooldownTimer = window.setInterval(() => {
          cooldownRemaining = Math.max(0, cooldownRemaining - 1);
          updateSendBtnLabel();
          if (cooldownRemaining <= 0) window.clearInterval(cooldownTimer);
        }, 1000);
      };

      document.addEventListener('stars:localechange', updateSendBtnLabel);

      if (sendCodeBtn) {
        sendCodeBtn.addEventListener('click', async () => {
          if (cooldownRemaining > 0) return;
          const email = (document.getElementById('reg-email')?.value || '').trim();
          if (!email || !email.includes('@')) {
            setStatus(regStatus, t('reg.status.errEmailInvalid'), 'is-warn');
            return;
          }
          if (turnstileSiteKey && !regTurnstile.token) {
            void regTurnstile.ensure();
            setStatus(regStatus, t('reg.status.errTurnstileRequired'), 'is-warn');
            return;
          }
          sendCodeBtn.disabled = true;
          sendCodeBtn.textContent = t('reg.code.sending');
          setStatus(regStatus, t('reg.status.sendingCode'), 'is-active');
          try {
            const locale = window.StarsI18n && typeof window.StarsI18n.getLocale === 'function'
              ? window.StarsI18n.getLocale()
              : 'zh-CN';
            const body = { email, locale };
            if (regTurnstile.token) body.turnstile_token = regTurnstile.token;
            const res = await apiJson(ep.authRegisterCode || '/api/auth/register/code', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            });
            startCooldown((res && res.cooldown_s) || 60);
            setStatus(
              regStatus,
              res && res.delivery === 'console' ? t('reg.status.codeSentConsole') : t('reg.status.codeSent'),
              'is-active',
            );
          } catch (err) {
            const code = err && err.code;
            if (code === 'TURNSTILE_REQUIRED') setStatus(regStatus, t('reg.status.errTurnstileRequired'), 'is-warn');
            else if (code === 'TURNSTILE_FAILED') setStatus(regStatus, t('reg.status.errTurnstileFailed'), 'is-warn');
            else if (code === 'EMAIL_ALREADY_REGISTERED') setStatus(regStatus, t('reg.status.errEmailTaken'), 'is-warn');
            else if (code === 'VERIFICATION_COOLDOWN') {
              const waitSec = Number(err && err.meta && err.meta.retry_after_s) || 60;
              startCooldown(waitSec);
              setStatus(regStatus, t('reg.status.errCodeCooldown', { sec: waitSec }), 'is-warn');
            } else if (code === 'EMAIL_DELIVERY_UNAVAILABLE') setStatus(regStatus, t('reg.status.errMailUnavailable'), 'is-warn');
            else if (code === 'EMAIL_SEND_FAILED') setStatus(regStatus, t('reg.status.errMailFailed'), 'is-warn');
            else if (code === 'TOO_MANY_REQUESTS') setStatus(regStatus, t('login.status.errRate'), 'is-warn');
            else if (!err || !err.status) setStatus(regStatus, t('login.status.offline'), 'is-warn');
            else setStatus(regStatus, t('login.status.form'), 'is-warn');
            if (cooldownRemaining <= 0) updateSendBtnLabel();
          } finally {
            regTurnstile.reset();
          }
        });
      }

      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const callsign = (document.getElementById('reg-callsign')?.value || '').trim();
        const email = (document.getElementById('reg-email')?.value || '').trim();
        const verificationCode = (codeInput?.value || '').trim();
        const password = document.getElementById('reg-pass')?.value || '';
        const agree = Boolean(document.getElementById('reg-agree')?.checked);
        if (!email.includes('@') || password.length < 8 || !agree) {
          setStatus(regStatus, t('reg.status.err'), 'is-warn');
          return;
        }
        if (emailVerificationRequired && !/^\d{6}$/.test(verificationCode)) {
          setStatus(regStatus, t('reg.status.errCodeInvalid'), 'is-warn');
          return;
        }
        const submitBtn = regForm.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        setStatus(regStatus, t('reg.status.submitting'), 'is-active');
        try {
          const payload = {
            email,
            password,
            callsign,
            remember: true,
          };
          if (emailVerificationRequired) payload.verification_code = verificationCode;
          await apiJson(ep.authRegister || '/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          setStatus(regStatus, t('reg.status.ok', { callsign: callsign || email }), 'is-active');
          setTimeout(() => { window.location.assign(resolveGameEntryUrl()); }, 500);
        } catch (err) {
          const code = err && err.code;
          if (code === 'EMAIL_ALREADY_REGISTERED') setStatus(regStatus, t('reg.status.errEmailTaken'), 'is-warn');
          else if (code === 'WEAK_PASSWORD') setStatus(regStatus, t('reg.status.errWeakPass'), 'is-warn');
          else if (code === 'VERIFICATION_CODE_REQUIRED' || code === 'INVALID_VERIFICATION_CODE') setStatus(regStatus, t('reg.status.errCodeInvalid'), 'is-warn');
          else if (code === 'VERIFICATION_CODE_EXPIRED') setStatus(regStatus, t('reg.status.errCodeExpired'), 'is-warn');
          else if (code === 'VERIFICATION_CODE_LOCKED') setStatus(regStatus, t('reg.status.errCodeLocked'), 'is-warn');
          else if (code === 'TOO_MANY_REQUESTS') setStatus(regStatus, t('login.status.errRate'), 'is-warn');
          else if (!err || !err.status) setStatus(regStatus, t('login.status.offline'), 'is-warn');
          else setStatus(regStatus, t('login.status.form'), 'is-warn');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  }

  function initPlayPage() {
    const gatewayBtn = document.getElementById('probe-gateway-btn');
    const gatewayStatus = document.getElementById('gateway-status');
    if (gatewayBtn && gatewayStatus) {
      const ep = window.__STARS_ENDPOINTS__ || {};
      const t = (key, vars) => (window.StarsI18n ? window.StarsI18n.t(key, vars) : key);
      const probe = async () => {
        gatewayBtn.disabled = true;
        setStatus(gatewayStatus, t('play.online.status.checking'), 'is-active');
        const started = performance.now();
        try {
          const res = await fetch(resolveApiUrl(ep.healthReady || '/health/ready'), { cache: 'no-store' });
          const latencyMs = Math.max(1, Math.round(performance.now() - started));
          const data = await res.json().catch(() => null);
          if (res.ok && data && data.status === 'ready') {
            setStatus(gatewayStatus, t('play.online.status.ready', { ms: latencyMs }), 'is-active');
          } else {
            setStatus(gatewayStatus, t('play.online.status.degraded'), 'is-warn');
          }
        } catch (_) {
          setStatus(gatewayStatus, t('play.online.status.offline'), 'is-warn');
        } finally {
          gatewayBtn.disabled = false;
        }
      };
      gatewayBtn.addEventListener('click', () => { void probe(); });
      void probe();
    }

    const urlInput = document.getElementById('web-client-url');
    const launchBtn = document.getElementById('launch-web-client');
    if (urlInput && launchBtn) {
      try {
        const saved = localStorage.getItem('stars.website.clientUrl');
        if (saved) urlInput.value = saved;
      } catch (_) {}

      const syncLaunchHref = () => {
        const val = urlInput.value.trim() || window.__STARS_ENDPOINTS__.webClientDev;
        let launchHref = val;
        try {
          const parsed = new URL(val, window.location.href);
          parsed.searchParams.set('entry', 'warp');
          launchHref = parsed.toString();
        } catch (_) {}
        launchBtn.setAttribute('href', launchHref);
        try {
          localStorage.setItem('stars.website.clientUrl', val);
        } catch (_) {}
      };

      urlInput.addEventListener('input', syncLaunchHref);
      document.querySelectorAll('[data-client-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          urlInput.value = btn.getAttribute('data-client-preset') || '';
          syncLaunchHref();
        });
      });
      syncLaunchHref();
    }

    // Real Browser Diagnostics
    const diagWebgl = document.getElementById('diag-webgl2');
    const diagAudio = document.getElementById('diag-audio');
    const diagIdb = document.getElementById('diag-idb');
    const diagView = document.getElementById('diag-viewport');
    if (diagWebgl && diagAudio && diagIdb && diagView) {
      const renderDiag = () => {
        const t = window.StarsI18n ? window.StarsI18n.t : (k) => k;
        let hasWebgl2 = false;
        try {
          const c = document.createElement('canvas');
          hasWebgl2 = Boolean(c.getContext('webgl2'));
        } catch (_) {}

        const hasAudio = Boolean(window.AudioContext || window.webkitAudioContext);
        const hasIdb = Boolean(window.indexedDB);
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const profile = vw < 800 ? 'MOBILE PORTRAIT / COMPACT' : 'DESKTOP WIDESCREEN';

        diagWebgl.textContent = t(hasWebgl2 ? 'play.diag.ok' : 'play.diag.no');
        diagWebgl.className = 'chip ' + (hasWebgl2 ? 'chip-self' : 'chip-alert');

        diagAudio.textContent = t(hasAudio ? 'play.diag.ok' : 'play.diag.no');
        diagAudio.className = 'chip ' + (hasAudio ? 'chip-self' : 'chip-alert');

        diagIdb.textContent = t(hasIdb ? 'play.diag.ok' : 'play.diag.no');
        diagIdb.className = 'chip ' + (hasIdb ? 'chip-self' : 'chip-alert');

        diagView.textContent = `${vw} × ${vh} · ${profile}`;
      };
      renderDiag();
      window.addEventListener('resize', renderDiag, { passive: true });
      document.addEventListener('stars:localechange', renderDiag);
    }
  }

  function initDownloadPage() {
    const dlStatus = document.getElementById('download-status');
    if (!dlStatus) return;
    document.querySelectorAll('[data-download-channel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const channel = btn.getAttribute('data-download-channel') || 'unknown';
        setStatus(dlStatus, window.StarsI18n.t('dl.status.clicked', { channel }), 'is-active');
      });
    });
  }

  function initSectionNavSync() {
    const sections = [
      { hash: '#lightcone', el: document.getElementById('lightcone') },
      { hash: '#origin', el: document.getElementById('origin') },
      { hash: '#cosmos', el: document.getElementById('cosmos') },
      { hash: '#features', el: document.getElementById('features') }
    ].filter((item) => Boolean(item.el));

    if (!sections.length) return;

    const trackedHashes = sections.map((item) => item.hash);
    const navLinks = Array.from(
      document.querySelectorAll('.nav-links a.nav-link, .mobile-drawer-nav a.nav-link')
    ).filter((link) => {
      const href = link.getAttribute('href');
      return link.getAttribute('data-i18n') === 'nav.home' || trackedHashes.includes(href);
    });

    if (!navLinks.length) return;

    let activeKey = '';
    let lockedKey = null;
    let lockTimer = null;
    let rafPending = false;

    const setActiveKey = (targetKey) => {
      if (activeKey === targetKey) return;
      activeKey = targetKey;
      navLinks.forEach((link) => {
        const key = link.getAttribute('data-i18n') === 'nav.home' ? 'home' : link.getAttribute('href');
        if (key === targetKey) {
          link.setAttribute('aria-current', 'page');
        } else {
          link.removeAttribute('aria-current');
        }
      });
    };

    const resolveScrollKey = () => {
      const header = document.querySelector('.site-header');
      const headerHeight = header ? header.offsetHeight : 68;
      const triggerY = headerHeight + Math.min(180, window.innerHeight * 0.24);
      const scrollBottom = window.scrollY + window.innerHeight;
      const docHeight = document.documentElement.scrollHeight;

      if (scrollBottom >= docHeight - 36) {
        const lastSection = sections[sections.length - 1];
        if (lastSection.el.getBoundingClientRect().top < window.innerHeight * 0.85) {
          return lastSection.hash;
        }
      }

      let resolved = 'home';
      for (const section of sections) {
        if (section.el.getBoundingClientRect().top <= triggerY) {
          resolved = section.hash;
        }
      }
      return resolved;
    };

    const syncFromScroll = () => {
      if (lockedKey) return;
      setActiveKey(resolveScrollKey());
    };

    const lockTarget = (targetKey) => {
      lockedKey = targetKey;
      setActiveKey(targetKey);
      if (lockTimer) clearTimeout(lockTimer);
      lockTimer = setTimeout(() => {
        lockedKey = null;
        lockTimer = null;
        syncFromScroll();
      }, 950);
    };

    const scheduleScrollSync = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        syncFromScroll();
      });
    };

    const cancelLockOnManualInput = () => {
      if (!lockedKey) return;
      lockedKey = null;
      if (lockTimer) {
        clearTimeout(lockTimer);
        lockTimer = null;
      }
      scheduleScrollSync();
    };

    document.querySelectorAll('a[href^="#"]').forEach((link) => {
      const href = link.getAttribute('href');
      if (!trackedHashes.includes(href)) return;
      link.addEventListener('click', () => {
        lockTarget(href);
      });
    });

    window.addEventListener('hashchange', () => {
      const hash = window.location.hash;
      if (trackedHashes.includes(hash)) {
        lockTarget(hash);
      } else if (!hash) {
        lockTarget('home');
      }
    });

    window.addEventListener('scroll', scheduleScrollSync, { passive: true });
    window.addEventListener('wheel', cancelLockOnManualInput, { passive: true });
    window.addEventListener('touchmove', cancelLockOnManualInput, { passive: true });

    if (trackedHashes.includes(window.location.hash)) {
      lockTarget(window.location.hash);
    } else {
      syncFromScroll();
    }
  }

  function initScrollReveal() {
    const items = Array.from(document.querySelectorAll('.reveal'));
    if (!items.length) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('is-visible'));
      return;
    }
    const revealVisible = () => {
      const vh = window.innerHeight;
      for (const el of items) {
        if (el.classList.contains('is-visible')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top < vh * 0.96) {
          el.classList.add('is-visible');
        }
      }
    };
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.02, rootMargin: '0px 0px -16px 0px' });

    items.forEach((el) => observer.observe(el));
    window.addEventListener('scroll', revealVisible, { passive: true });
    revealVisible();
  }

  function initWarpNavigation() {
    // 1. Auth-gated simulation entry + outgoing relativistic warp dive
    // Warm up /api/auth/options early so clicks redirect with zero noticeable delay.
    const entryLinks = Array.from(document.querySelectorAll('a[href]')).filter(
      (link) => link.hasAttribute('data-warp-enter') || isGameEntryLink(link),
    );
    if (entryLinks.length > 0 && /^https?:$/i.test(window.location.protocol)) {
      void fetchAuthOptions(false);
    }

    entryLinks.forEach((link) => {
      link.addEventListener('click', async (e) => {
        if (
          e.defaultPrevented ||
          e.button !== 0 ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.altKey ||
          link.target === '_blank'
        ) {
          return;
        }
        const href = link.getAttribute('href');
        if (!href) return;
        const requiresAuth = isGameEntryLink(link);
        const wantsWarp = link.hasAttribute('data-warp-enter')
          && window.StarsGalaxyHero
          && typeof window.StarsGalaxyHero.triggerWarp === 'function';
        if (!requiresAuth && !wantsWarp) return;

        e.preventDefault();
        const drawer = document.getElementById('mobile-drawer');
        if (drawer) drawer.classList.remove('is-open');

        if (requiresAuth && /^https?:$/i.test(window.location.protocol)) {
          let opts = await fetchAuthOptions(false);
          if (!opts) opts = await fetchAuthOptions(true);
          if (!opts || opts.resume !== true) {
            const loginForm = document.getElementById('login-form');
            const loginStatus = document.getElementById('login-status');
            if (loginForm) {
              const t = (key, vars) => (window.StarsI18n ? window.StarsI18n.t(key, vars) : key);
              if (loginStatus) setStatus(loginStatus, t('login.status.required'), 'is-active');
              const emailInput = document.getElementById('login-email');
              if (emailInput) {
                emailInput.focus();
                emailInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }
              return;
            }
            window.location.assign(resolveLoginRedirectUrl(href, 'required'));
            return;
          }
        }

        if (wantsWarp) {
          window.StarsGalaxyHero.triggerWarp(href);
        } else {
          window.location.assign(href);
        }
      });
    });

    // 2. Incoming warp deceleration handoff on /play/ (or any subpage receiving ?entry=warp)
    let isWarpArrival = false;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('entry') === 'warp') {
        isWarpArrival = true;
        url.searchParams.delete('entry');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
      const stamp = Number(sessionStorage.getItem('stars.warpEntry') || '0');
      if (stamp && Date.now() - stamp < 8000 && !document.body.classList.contains('page-home')) {
        isWarpArrival = true;
      }
      if (!document.body.classList.contains('page-home')) {
        sessionStorage.removeItem('stars.warpEntry');
      }
    } catch (_) {}

    if (isWarpArrival && !document.body.classList.contains('page-home')) {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.body.classList.add('is-warp-landing');
      window.__STARS_WARP_ARRIVAL__ = !reduced;
      document.dispatchEvent(new CustomEvent('stars:warparrival', { detail: { reduced } }));
      setTimeout(() => {
        document.body.classList.add('is-warp-settled');
      }, reduced ? 20 : 120);
      setTimeout(() => {
        document.body.classList.remove('is-warp-landing', 'is-warp-settled');
      }, reduced ? 260 : 950);
    }
  }

  function initLiveSvgLengths() {
    document.querySelectorAll('.live-svg .svg-draw').forEach((el) => {
      try {
        if (typeof el.getTotalLength === 'function') {
          const len = Math.ceil(el.getTotalLength());
          el.style.setProperty('--stroke-len', String(len));
        }
      } catch (_) {}
    });
  }

  function initTelemetryCounters() {
    const figures = Array.from(document.querySelectorAll('[data-count-target]'));
    if (!figures.length) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const formatNum = (val, suffix) => {
      const locale = window.StarsI18n ? window.StarsI18n.getLocale() : 'zh-CN';
      const sep = locale === 'en' ? ',' : ' ';
      return String(Math.round(val)).replace(/\B(?=(\d{3})+(?!\d))/g, sep) + (suffix || '');
    };

    const runCount = (el) => {
      if (el.dataset.counted === '1') return;
      el.dataset.counted = '1';
      const targetVal = Number(el.getAttribute('data-count-target') || '0');
      const suffix = el.getAttribute('data-count-suffix') || '';
      if (reduced || !targetVal) {
        el.textContent = formatNum(targetVal, suffix);
        return;
      }
      const startMs = performance.now();
      const durationMs = 680;
      const tick = (now) => {
        const u = Math.min(1, (now - startMs) / durationMs);
        const ease = 1 - Math.pow(1 - u, 3);
        const cur = targetVal * (0.12 + 0.88 * ease);
        el.textContent = formatNum(cur, suffix);
        if (u < 1) requestAnimationFrame(tick);
        else el.textContent = formatNum(targetVal, suffix);
      };
      requestAnimationFrame(tick);
    };

    if (!('IntersectionObserver' in window) || reduced) {
      figures.forEach(runCount);
      return;
    }

    const obs = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          runCount(entry.target);
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.35 });

    figures.forEach((el) => obs.observe(el));
  }

  function initShowcaseSpotlights() {
    const showcase = document.getElementById('observatory-showcase');
    const overlay = document.getElementById('showcase-overlay');
    const box = document.getElementById('showcase-box');
    const leader = document.getElementById('showcase-leader');
    const dot = document.getElementById('showcase-dot');
    if (!showcase || !overlay || !box || !leader || !dot) return;

    const buttons = Array.from(showcase.querySelectorAll('.callout-item[data-callout]'));
    if (!buttons.length) return;

    // Exact 1440×900 coordinates mapped to observatory-preview.webp landmarks
    const TARGETS = {
      '1': { x: 778, y: 326, w: 162, h: 78, anchorX: 180 },
      '2': { x: 964, y: 124, w: 256, h: 152, anchorX: 540 },
      '3': { x: 564, y: 518, w: 230, h: 66, anchorX: 900 },
      '4': { x: 540, y: 828, w: 360, h: 58, anchorX: 1260 }
    };

    let pinnedId = null;

    const activate = (id) => {
      const cfg = id ? TARGETS[id] : null;
      buttons.forEach((b) => {
        const match = b.getAttribute('data-callout') === id;
        b.classList.toggle('is-active', match);
        b.setAttribute('aria-pressed', String(match));
      });
      if (!cfg) {
        showcase.classList.remove('has-spotlight');
        return;
      }
      showcase.classList.add('has-spotlight');
      box.setAttribute('x', String(cfg.x));
      box.setAttribute('y', String(cfg.y));
      box.setAttribute('width', String(cfg.w));
      box.setAttribute('height', String(cfg.h));

      const cx = cfg.x + cfg.w * 0.5;
      const bottomY = cfg.y + cfg.h;
      leader.setAttribute('x1', String(cx));
      leader.setAttribute('y1', String(bottomY));
      leader.setAttribute('x2', String(cfg.anchorX));
      leader.setAttribute('y2', '900');
      dot.setAttribute('cx', String(cx));
      dot.setAttribute('cy', String(bottomY));
    };

    buttons.forEach((btn) => {
      const id = btn.getAttribute('data-callout');
      btn.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse' && !pinnedId) activate(id);
      });
      btn.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse' && !pinnedId) activate(null);
      });
      btn.addEventListener('focus', () => {
        if (!pinnedId) activate(id);
      });
      btn.addEventListener('blur', () => {
        if (!pinnedId) activate(null);
      });
      btn.addEventListener('click', () => {
        pinnedId = pinnedId === id ? null : id;
        activate(pinnedId);
      });
    });

    document.addEventListener('click', (e) => {
      if (pinnedId && !showcase.contains(e.target)) {
        pinnedId = null;
        activate(null);
      }
    });
  }

  function initLightConeExplorer() {
    const deck = document.getElementById('lightcone-deck');
    const svg = document.getElementById('lightcone-svg');
    const eventLine = document.getElementById('lc-event-line');
    const eventHalo = document.getElementById('lc-event-halo');
    const eventRing = document.getElementById('lc-event-ring');
    const eventDot = document.getElementById('lc-event-dot');
    const eventCoord = document.getElementById('lc-event-coord');
    const boostPos = document.getElementById('lc-boost-pos');
    const boostNeg = document.getElementById('lc-boost-neg');
    const futureRing = document.getElementById('lc-future-ring');
    const pastRing = document.getElementById('lc-past-ring');
    const valDxEl = document.getElementById('lc-val-dx');
    const valDtEl = document.getElementById('lc-val-dt');
    const valDs2El = document.getElementById('lc-val-ds2');
    const liveClassEl = document.getElementById('lc-live-class');
    const liveNoteEl = document.getElementById('lc-live-note');
    if (!deck || !svg || !eventLine || !eventDot) return;

    const OX = 260;
    const OY = 210;
    const SCALE = 16; // 16 px = 1 ly (x) = 1 yr (ct) -> exact 45-deg light cone
    const buttons = Array.from(deck.querySelectorAll('.lc-region-item[data-lc-region]'));

    const PRESETS = {
      elsewhere: { dx: 8.5, dt: 2.0 },
      past: { dx: -0.6, dt: -6.6 },
      future: { dx: 1.2, dt: 5.4 },
      now: { dx: 0.0, dt: 0.0 }
    };

    let selectedRegion = 'elsewhere';
    let currentPoint = { ...PRESETS.elsewhere };
    let hovering = false;

    const t = (key, vars) => (window.StarsI18n && typeof window.StarsI18n.t === 'function' ? window.StarsI18n.t(key, vars) : key);

    const fmtSigned = (v) => {
      const rounded = Math.abs(v) < 0.05 ? 0 : v;
      return (rounded >= 0 ? '+' : '−') + Math.abs(rounded).toFixed(1);
    };

    const classifyPoint = (dx, dt) => {
      if (Math.hypot(dx, dt) < 0.72) return 'now';
      const absX = Math.abs(dx);
      const absT = Math.abs(dt);
      if (Math.abs(absX - absT) < 0.48) return 'null';
      if (absX > absT) return 'elsewhere';
      return dt < 0 ? 'past' : 'future';
    };

    const setRegionHighlight = (regionKey) => {
      const normalized = regionKey === 'null' ? 'future' : regionKey;
      deck.dataset.activeRegion = regionKey;
      buttons.forEach((btn) => {
        const match = btn.getAttribute('data-lc-region') === normalized;
        btn.classList.toggle('is-active', match);
        btn.setAttribute('aria-selected', String(match));
      });
    };

    const renderPoint = (dx, dt) => {
      currentPoint = { dx, dt };
      const sx = OX + dx * SCALE;
      const sy = OY - dt * SCALE;
      const ds2 = dx * dx - dt * dt;
      const cls = classifyPoint(dx, dt);

      const accent =
        cls === 'elsewhere' ? '#6FE3FF' :
        cls === 'past' ? '#6FE3FF' :
        cls === 'null' ? '#EAF2FF' :
        '#EAF2FF';

      eventLine.setAttribute('x1', String(OX));
      eventLine.setAttribute('y1', String(OY));
      eventLine.setAttribute('x2', sx.toFixed(1));
      eventLine.setAttribute('y2', sy.toFixed(1));
      eventLine.setAttribute('stroke', accent);
      eventLine.setAttribute('stroke-opacity', cls === 'now' ? '0' : '0.58');

      if (eventHalo) {
        eventHalo.setAttribute('cx', sx.toFixed(1));
        eventHalo.setAttribute('cy', sy.toFixed(1));
      }
      if (eventRing) {
        eventRing.setAttribute('cx', sx.toFixed(1));
        eventRing.setAttribute('cy', sy.toFixed(1));
        eventRing.setAttribute('stroke', accent);
      }
      eventDot.setAttribute('cx', sx.toFixed(1));
      eventDot.setAttribute('cy', sy.toFixed(1));
      eventDot.setAttribute('fill', accent);

      if (eventCoord) {
        let tx = sx;
        let anchor = 'middle';
        if (sx > 410) {
          tx = Math.min(502, sx);
          anchor = 'end';
        } else if (sx < 110) {
          tx = Math.max(18, sx);
          anchor = 'start';
        }
        const ty = sy < 62 ? sy + 20 : sy - 14;
        eventCoord.setAttribute('x', tx.toFixed(1));
        eventCoord.setAttribute('y', ty.toFixed(1));
        eventCoord.setAttribute('text-anchor', anchor);
        eventCoord.setAttribute('fill', accent);
        eventCoord.setAttribute('opacity', cls === 'now' ? '0' : '1');
        eventCoord.textContent = `E (${fmtSigned(dx)} ly, ${fmtSigned(dt)} yr)`;
      }

      // Tilt Lorentz-boosted simultaneity lines cleanly when probing Elsewhere
      if (boostPos && boostNeg) {
        const slope = cls === 'elsewhere' && Math.abs(dx) > 1.2
          ? Math.max(0.26, Math.min(0.52, Math.abs(dt / dx) + 0.16))
          : 0.41;
        const spanX = 212;
        const spanY = spanX * slope;
        boostPos.setAttribute('x1', String(OX - spanX));
        boostPos.setAttribute('y1', (OY + spanY).toFixed(1));
        boostPos.setAttribute('x2', String(OX + spanX));
        boostPos.setAttribute('y2', (OY - spanY).toFixed(1));
        boostNeg.setAttribute('x1', String(OX - spanX));
        boostNeg.setAttribute('y1', (OY - spanY).toFixed(1));
        boostNeg.setAttribute('x2', String(OX + spanX));
        boostNeg.setAttribute('y2', (OY + spanY).toFixed(1));
      }

      const dsSign = Math.abs(ds2) < 0.05 ? '0.0' : (ds2 > 0 ? '+' : '−') + Math.abs(ds2).toFixed(1);
      if (valDxEl) valDxEl.textContent = `${fmtSigned(dx)} ly`;
      if (valDtEl) valDtEl.textContent = `${fmtSigned(dt)} yr`;
      if (valDs2El) valDs2El.textContent = dsSign;

      if (liveClassEl) {
        const keyMap = {
          null: 'lc.live.null',
          past: 'lc.live.past',
          future: 'lc.live.future',
          elsewhere: 'lc.live.elsewhere',
          now: 'lc.live.now'
        };
        liveClassEl.textContent = t(keyMap[cls] || 'lc.live.elsewhere');
      }

      if (liveNoteEl) {
        const absX = Math.abs(dx);
        const absT = Math.abs(dt);
        if (cls === 'elsewhere') {
          const gap = Math.max(0.1, absX - absT).toFixed(1);
          const beta = absX > 0.05 ? Math.min(0.99, absT / absX).toFixed(2) : '0.00';
          liveNoteEl.textContent = t('lc.note.elsewhere', { gap, beta });
        } else if (cls === 'past') {
          const tau = Math.sqrt(Math.max(0, dt * dt - dx * dx)).toFixed(1);
          liveNoteEl.textContent = t('lc.note.past', { tau });
        } else if (cls === 'future') {
          const beta = absT > 0.05 ? Math.min(0.99, absX / absT).toFixed(2) : '0.00';
          liveNoteEl.textContent = t('lc.note.future', { beta });
        } else if (cls === 'null') {
          const dist = Math.max(0.1, (absX + absT) * 0.5).toFixed(1);
          liveNoteEl.textContent = t('lc.note.null', { dist });
        } else {
          liveNoteEl.textContent = t('lc.note.now');
        }
      }

      setRegionHighlight(cls);
    };

    const selectPreset = (regionKey) => {
      if (!PRESETS[regionKey]) return;
      selectedRegion = regionKey;
      renderPoint(PRESETS[regionKey].dx, PRESETS[regionKey].dt);
    };

    buttons.forEach((btn) => {
      const regionKey = btn.getAttribute('data-lc-region');
      btn.addEventListener('click', () => selectPreset(regionKey));
      btn.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse' && !hovering) selectPreset(regionKey);
      });
    });

    const pointerToSpacetime = (e) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const sx = ((e.clientX - rect.left) / rect.width) * 520;
      const sy = ((e.clientY - rect.top) / rect.height) * 420;
      const clampedX = Math.max(36, Math.min(484, sx));
      const clampedY = Math.max(32, Math.min(388, sy));
      return {
        dx: (clampedX - OX) / SCALE,
        dt: (OY - clampedY) / SCALE
      };
    };

    svg.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      hovering = true;
      const pt = pointerToSpacetime(e);
      if (pt) renderPoint(pt.dx, pt.dt);
    });

    svg.addEventListener('pointerleave', () => {
      hovering = false;
      selectPreset(selectedRegion);
    });

    svg.addEventListener('click', (e) => {
      const pt = pointerToSpacetime(e);
      if (!pt) return;
      const cls = classifyPoint(pt.dx, pt.dt);
      selectedRegion = cls === 'null' ? 'future' : cls;
      renderPoint(pt.dx, pt.dt);
    });

    document.addEventListener('stars:localechange', () => {
      renderPoint(currentPoint.dx, currentPoint.dt);
    });

    // Linear 1.00c light-cone wavefront rings (strictly constant slope dx/dt = 1)
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced && futureRing && pastRing) {
      let visible = false;
      let rafId = 0;
      const periodMs = 5400;

      const step = (nowMs) => {
        rafId = 0;
        if (!visible || document.hidden) return;
        const u = (nowMs % periodMs) / periodMs;

        // Future wave ring expanding linearly from (0,0) up to (rx=164, ry=22) at y=46
        const fRx = Math.max(2, 164 * u);
        const fRy = Math.max(0.6, 22 * u);
        const fY = OY - 164 * u;
        const fOp = Math.sin(u * Math.PI) * 0.42;
        futureRing.setAttribute('cy', fY.toFixed(1));
        futureRing.setAttribute('rx', fRx.toFixed(1));
        futureRing.setAttribute('ry', fRy.toFixed(1));
        futureRing.setAttribute('stroke-opacity', fOp.toFixed(3));

        // Past wave ring converging linearly from bottom rim (y=374) into (0,0)
        const pFrac = 1 - u;
        const pRx = Math.max(2, 164 * pFrac);
        const pRy = Math.max(0.6, 22 * pFrac);
        const pY = OY + 164 * pFrac;
        const pOp = Math.sin(u * Math.PI) * 0.36;
        pastRing.setAttribute('cy', pY.toFixed(1));
        pastRing.setAttribute('rx', pRx.toFixed(1));
        pastRing.setAttribute('ry', pRy.toFixed(1));
        pastRing.setAttribute('stroke-opacity', pOp.toFixed(3));

        rafId = requestAnimationFrame(step);
      };

      const start = () => {
        if (!rafId && visible && !document.hidden) rafId = requestAnimationFrame(step);
      };

      if ('IntersectionObserver' in window) {
        new IntersectionObserver((entries) => {
          visible = Boolean(entries[0] && entries[0].isIntersecting);
          if (visible) start();
        }, { threshold: 0.05 }).observe(deck);
      } else {
        visible = true;
        start();
      }
      document.addEventListener('visibilitychange', start);
    }

    selectPreset('elsewhere');
  }

  document.addEventListener('DOMContentLoaded', () => {
    initCleanRoutes();
    initHeaderAndLang();
    initScrollHeader();
    initSectionNavSync();
    initPureSkyToggle();
    initScaleTip();
    initScrollReveal();
    initLiveSvgLengths();
    initLightConeExplorer();
    initTelemetryCounters();
    initShowcaseSpotlights();
    initWarpNavigation();
    initGrammarExplorer();
    initRelayToggles();
    initAuthPages();
    initPlayPage();
    initDownloadPage();
  });
})();
