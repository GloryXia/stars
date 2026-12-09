import {
  adminReleaseSchemas,
  type AdminCrisisDrillRequest,
  type AdminHazardDrillRequest,
  type AdminOverview,
  type AdminReceiptEntry,
  type AdminSeatDetail,
  type AdminSeatSummary,
  type AdminSectorSummary,
  type CrisesRelease,
  type EnumRegistryRelease,
  type GameplayModule,
  type HazardsRelease,
  type MechanicsRelease,
  type ModuleSummary,
  type PhenomenaRelease,
  type ReleaseHistoryEntry,
  type SurveyRelease,
} from '@stars/contracts';

export type ModuleReleaseByKind = {
  exploration: SurveyRelease;
  mechanics: MechanicsRelease;
  enums: EnumRegistryRelease;
  hazards: HazardsRelease;
  phenomena: PhenomenaRelease;
  crises: CrisesRelease;
};

export interface HazardDrillResponse {
  triggered: string;
  detail: string;
  view_version: number;
  t_sim_s: number;
  sdi_total: number;
  main_grid_online: boolean;
  repair_remaining_sim_s: number | null;
  extinct: boolean;
}

export interface DiffItem {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  before: unknown;
  after: unknown;
}

export function diffJsonPaths(before: unknown, after: unknown, prefix = ''): DiffItem[] {
  if (Object.is(before, after)) return [];
  if (
    before === null || after === null ||
    typeof before !== 'object' || typeof after !== 'object' ||
    Array.isArray(before) !== Array.isArray(after)
  ) {
    return [{ path: prefix || '(root)', kind: 'changed', before, after }];
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length);
    const diffs: DiffItem[] = [];
    for (let i = 0; i < maxLen; i++) {
      const p = prefix ? `${prefix}[${i}]` : `[${i}]`;
      if (i >= before.length) diffs.push({ path: p, kind: 'added', before: undefined, after: after[i] });
      else if (i >= after.length) diffs.push({ path: p, kind: 'removed', before: before[i], after: undefined });
      else diffs.push(...diffJsonPaths(before[i], after[i], p));
    }
    return diffs;
  }
  const bObj = before as Record<string, unknown>;
  const aObj = after as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(bObj), ...Object.keys(aObj)])).sort();
  const diffs: DiffItem[] = [];
  for (const key of keys) {
    const p = prefix ? `${prefix}.${key}` : key;
    const hasB = Object.hasOwn(bObj, key);
    const hasA = Object.hasOwn(aObj, key);
    if (!hasB && hasA) diffs.push({ path: p, kind: 'added', before: undefined, after: aObj[key] });
    else if (hasB && !hasA) diffs.push({ path: p, kind: 'removed', before: bObj[key], after: undefined });
    else diffs.push(...diffJsonPaths(bObj[key], aObj[key], p));
  }
  return diffs;
}

export function formatDiffValue(value: unknown): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return String(value);
  const json = JSON.stringify(value);
  return json.length > 140 ? `${json.slice(0, 140)}…` : json;
}

export class AdminApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

export class AdminApiClient {
  private readonly baseUrl: string;
  constructor(private getToken: () => string, baseUrl = '') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${this.getToken()}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    const body = await response.json().catch(() => null) as { error?: { code?: string; issues?: Array<{ path?: (string | number)[]; message?: string }> } } | null;
    if (!response.ok) {
      const code = body?.error?.code;
      if (response.status === 401) throw new AdminApiError('无法验证管理令牌，请检查 GAME_ADMIN_TOKEN。', 401, code);
      if (response.status === 409) throw new AdminApiError('线上已有更新版本，请先重新载入再合并发布。', 409, code);
      if (response.status === 400 && body?.error?.issues?.[0]) {
        const issue = body.error.issues[0];
        throw new AdminApiError(`${(issue.path ?? []).join('.')} · ${issue.message ?? '校验失败'}`, 400, code);
      }
      throw new AdminApiError(`请求失败（HTTP ${response.status}${code ? ` · ${code}` : ''}）`, response.status, code);
    }
    return body as T;
  }

  async listModules(): Promise<ModuleSummary[]> {
    const res = await this.request<{ modules: ModuleSummary[] }>('/api/admin/gameplay/modules');
    return res.modules;
  }

  async getRelease<M extends GameplayModule>(module: M): Promise<ModuleReleaseByKind[M]> {
    const raw = await this.request<unknown>(`/api/admin/gameplay/${module}`);
    return adminReleaseSchemas[module].parse(raw) as ModuleReleaseByKind[M];
  }

  async publishRelease<M extends GameplayModule>(
    module: M,
    release: ModuleReleaseByKind[M],
  ): Promise<ModuleReleaseByKind[M]> {
    const parsed = adminReleaseSchemas[module].safeParse(release);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw new AdminApiError(`${issue.path.join(' / ')} · ${issue.message}`, 400, 'INVALID_CATALOG');
    }
    const raw = await this.request<unknown>(`/api/admin/gameplay/${module}`, {
      method: 'PUT',
      body: JSON.stringify(parsed.data),
    });
    return adminReleaseSchemas[module].parse(raw) as ModuleReleaseByKind[M];
  }

  async getHistory(module: GameplayModule, limit = 50): Promise<ReleaseHistoryEntry[]> {
    const res = await this.request<{ history: ReleaseHistoryEntry[] }>(`/api/admin/gameplay/${module}/history?limit=${limit}`);
    return res.history;
  }

  async getRevision<M extends GameplayModule>(
    module: M,
    revision: number,
  ): Promise<ModuleReleaseByKind[M] & { published_at: string | null }> {
    const raw = await this.request<Record<string, unknown>>(`/api/admin/gameplay/${module}/revisions/${revision}`);
    const published_at = typeof raw.published_at === 'string' ? raw.published_at : null;
    const release = adminReleaseSchemas[module].parse({ revision: raw.revision, catalog: raw.catalog }) as ModuleReleaseByKind[M];
    return { ...release, published_at };
  }

  async rollback<M extends GameplayModule>(
    module: M,
    expected_revision: number,
    target_revision: number,
  ): Promise<ModuleReleaseByKind[M]> {
    const raw = await this.request<Record<string, unknown>>(`/api/admin/gameplay/${module}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ expected_revision, target_revision }),
    });
    return adminReleaseSchemas[module].parse({ revision: raw.revision, catalog: raw.catalog }) as ModuleReleaseByKind[M];
  }

  async getOverview(): Promise<AdminOverview> {
    return this.request<AdminOverview>('/api/admin/ops/overview');
  }

  async listSeats(params: { status?: string; sector?: string; q?: string; limit?: number; offset?: number } = {}): Promise<{
    total: number;
    limit: number;
    offset: number;
    items: AdminSeatSummary[];
  }> {
    const query = new URLSearchParams();
    if (params.status && params.status !== 'all') query.set('status', params.status);
    if (params.sector) query.set('sector', params.sector);
    if (params.q) query.set('q', params.q);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.offset) query.set('offset', String(params.offset));
    const qs = query.toString();
    return this.request(`/api/admin/ops/seats${qs ? `?${qs}` : ''}`);
  }

  async getSeatDetail(epochId: string, seatId: string): Promise<AdminSeatDetail> {
    return this.request<AdminSeatDetail>(`/api/admin/ops/seats/${epochId}/${seatId}`);
  }

  async triggerSeatHazard(
    epochId: string,
    seatId: string,
    payload: AdminHazardDrillRequest,
  ): Promise<HazardDrillResponse> {
    return this.request<HazardDrillResponse>(`/api/admin/ops/seats/${epochId}/${seatId}/trigger-hazard`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async triggerSeatCrisis(
    epochId: string,
    seatId: string,
    payload: AdminCrisisDrillRequest,
  ): Promise<HazardDrillResponse> {
    return this.request<HazardDrillResponse>(`/api/admin/ops/seats/${epochId}/${seatId}/trigger-crisis`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async listSectors(): Promise<AdminSectorSummary[]> {
    const res = await this.request<{ items: AdminSectorSummary[] }>('/api/admin/ops/sectors');
    return res.items;
  }

  async listReceipts(params: { limit?: number; principal?: string; status_class?: string } = {}): Promise<AdminReceiptEntry[]> {
    const query = new URLSearchParams();
    if (params.limit) query.set('limit', String(params.limit));
    if (params.principal && params.principal !== 'all') query.set('principal', params.principal);
    if (params.status_class && params.status_class !== 'all') query.set('status_class', params.status_class);
    const qs = query.toString();
    const res = await this.request<{ items: AdminReceiptEntry[] }>(`/api/admin/ops/receipts${qs ? `?${qs}` : ''}`);
    return res.items;
  }
}

export function formatIsoTime(iso: string | null | undefined): string {
  if (!iso) return '未发布（内置基线）';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}
