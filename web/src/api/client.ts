import type { components } from './generated';

export const SYNC_PROTOCOL_VERSION = 2;

export type ErrorResponseDto = components['schemas']['ErrorResponse'];
export type LoginResponseDto = components['schemas']['LoginResponse'];
export type SessionInfoDto = components['schemas']['SessionInfo'];
export type SyncEntityBatchDto = components['schemas']['SyncEntityBatch'];
export type SyncConflictDto = components['schemas']['SyncConflict'];
export type SyncPushResponseDto = components['schemas']['SyncPushResponse'];
export type SyncPullResponseDto = components['schemas']['SyncPullResponse'];
export type ExportEnvelopeDto = components['schemas']['ExportEnvelope'];

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface SyncTransport {
  login(serverUrl: string, password: string, deviceName: string): Promise<LoginResponseDto>;
  logout(serverUrl: string, token: string): Promise<void>;
  listSessions(serverUrl: string, token: string): Promise<SessionInfoDto[]>;
  revokeSession(serverUrl: string, token: string, sessionId: string): Promise<void>;
  pushSync(
    serverUrl: string,
    token: string,
    batch: SyncEntityBatchDto,
  ): Promise<SyncPushResponseDto>;
  pullSync(
    serverUrl: string,
    token: string,
    since: number,
    limit: number,
  ): Promise<SyncPullResponseDto>;
  exportServerBackup(serverUrl: string, token: string): Promise<ExportEnvelopeDto>;
}

export function normalizeServerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

async function requestJson<T>(
  serverUrl: string,
  path: string,
  init: RequestInit,
  expectNoContent = false,
): Promise<T> {
  const base = normalizeServerUrl(serverUrl);
  const url = `${base}${path}`;

  const response = await fetch(url, init);

  if (!response.ok) {
    let code = `http_${response.status}`;
    let message = response.statusText || `Request failed with status ${response.status}`;
    try {
      const body = (await response.json()) as Partial<ErrorResponseDto>;
      if (typeof body.error === 'string' && body.error) code = body.error;
      if (typeof body.message === 'string' && body.message) message = body.message;
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(response.status, code, message);
  }

  if (expectNoContent || response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const fetchSyncTransport: SyncTransport = {
  login(serverUrl, password, deviceName) {
    return requestJson<LoginResponseDto>(serverUrl, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, device_name: deviceName }),
    });
  },

  logout(serverUrl, token) {
    return requestJson<void>(
      serverUrl,
      '/api/auth/logout',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      },
      true,
    );
  },

  listSessions(serverUrl, token) {
    return requestJson<SessionInfoDto[]>(serverUrl, '/api/auth/sessions', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
  },

  revokeSession(serverUrl, token, sessionId) {
    return requestJson<void>(
      serverUrl,
      `/api/auth/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      },
      true,
    );
  },

  pushSync(serverUrl, token, batch) {
    return requestJson<SyncPushResponseDto>(serverUrl, '/api/sync/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Sync-Protocol': String(SYNC_PROTOCOL_VERSION),
      },
      body: JSON.stringify(batch),
    });
  },

  pullSync(serverUrl, token, since, limit) {
    const qs = new URLSearchParams({
      since: String(since),
      limit: String(limit),
    });
    return requestJson<SyncPullResponseDto>(serverUrl, `/api/sync/pull?${qs.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Sync-Protocol': String(SYNC_PROTOCOL_VERSION),
      },
    });
  },

  exportServerBackup(serverUrl, token) {
    return requestJson<ExportEnvelopeDto>(serverUrl, '/api/export', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
  },
};
