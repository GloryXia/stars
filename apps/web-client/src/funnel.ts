import type { FunnelEventName } from '@stars/contracts';

const FIRST_VISIT_KEY = 'stars.funnel.firstVisitDay';
const DAY2_SENT_KEY = 'stars.funnel.day2Sent';

function utcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Fire-and-forget zero-PII funnel event ping to the same-origin game server.
 * Silently no-ops when offline or running without a backend server.
 */
export function reportFunnelEvent(event: FunnelEventName): void {
  if (typeof window === 'undefined') return;
  try {
    const payload = JSON.stringify({ event });
    const url = '/api/telemetry/funnel';
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon(url, blob)) return;
    }
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Telemetry must never interrupt gameplay.
  }
}

/** Records a one-time `return_day2` signal when a browser returns on a later UTC day. */
export function reportDay2ReturnIfDue(): void {
  if (typeof window === 'undefined') return;
  try {
    const today = utcDayKey();
    const firstDay = localStorage.getItem(FIRST_VISIT_KEY);
    if (!firstDay) {
      localStorage.setItem(FIRST_VISIT_KEY, today);
      return;
    }
    if (today > firstDay && localStorage.getItem(DAY2_SENT_KEY) !== '1') {
      localStorage.setItem(DAY2_SENT_KEY, '1');
      reportFunnelEvent('return_day2');
    }
  } catch {
    // Storage unavailable.
  }
}
