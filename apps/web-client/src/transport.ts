import { RequestError, type ClientTransport } from '@stars/client-core';
import type { LocalSeatImport } from '@stars/contracts';
import type { PredecessorDecision, PredecessorEvaluation } from './predecessor-mission.js';
import type { PredecessorMissionRecord } from './local-seat.js';
import type { PredecessorScenario } from './predecessor-mission.js';

export const LOCAL_SEAT_TOKEN = '__local_civilization_seat__';

export async function readJson(url: string, init?: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      credentials: 'include',
      ...init,
      signal: controller.signal,
    });
    if (response.status === 204) return null;
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
      throw new RequestError(typeof code === 'string' ? code : `HTTP ${response.status}`, response.status);
    }
    return body;
  } finally {
    clearTimeout(timeout);
  }
}

export const webTransport: ClientTransport = {
  request: (path, request) => readJson(path, {
    method: request.method,
    headers: {
      ...(request.token === undefined ? {} : { Authorization: `Bearer ${request.token}` }),
      ...(request.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(request.body ? { body: request.body } : {}),
  }),
};

let localModulePromise: Promise<typeof import('./local-seat.js')> | undefined;
function loadLocalModule() {
  localModulePromise ??= import('./local-seat.js');
  return localModulePromise;
}

export async function resetLocalCivilization(): Promise<void> {
  const mod = await loadLocalModule();
  mod.resetLocalSeat();
}

export async function exportLocalCivilizationSnapshot(): Promise<LocalSeatImport | undefined> {
  const mod = await loadLocalModule();
  return mod.exportLocalSeatSnapshot();
}

export async function hasLocalCivilizationSave(): Promise<boolean> {
  const mod = await loadLocalModule();
  return mod.hasStoredLocalSeat();
}

export async function clearLocalCivilization(): Promise<void> {
  const mod = await loadLocalModule();
  mod.clearLocalSeat();
}

export async function readLocalPredecessorMission(): Promise<{
  scenario: PredecessorScenario | undefined;
  record: PredecessorMissionRecord;
}> {
  const mod = await loadLocalModule();
  return mod.getPredecessorMissionState();
}

export async function submitLocalPredecessorDecision(
  decision: PredecessorDecision,
): Promise<PredecessorEvaluation | undefined> {
  const mod = await loadLocalModule();
  return mod.submitPredecessorMissionDecision(decision);
}

export const gameTransport: ClientTransport = {
  async request(path, request) {
    if (request.token === LOCAL_SEAT_TOKEN) {
      const mod = await loadLocalModule();
      return mod.localSeatTransport.request(path, request);
    }
    return webTransport.request(path, request);
  },
};

export function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let timestamp = BigInt(Date.now());
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(timestamp & 255n);
    timestamp >>= 8n;
  }
  bytes[6] = (bytes[6]! & 15) | 112;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
