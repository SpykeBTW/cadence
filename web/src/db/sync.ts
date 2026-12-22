import {
  ApiError,
  type SyncEntityBatchDto,
  type SyncTransport,
  fetchSyncTransport,
  normalizeServerUrl,
} from '../api/client';
import type { LogEntry, OutboxRecord, Tag, TagCategory } from '../domain/types';
import {
  fromLogEntryDto,
  fromTagCategoryDto,
  fromTagDto,
  fromTrackerConfigDto,
  toLogEntryDto,
  toTagCategoryDto,
  toTagDto,
  toTrackerConfigDto,
} from './mappers';
import { DEFAULT_TRACKER_CONFIG_ID, deleteMeta, getMeta, setMeta } from './repository';
import { type CadenceDB, db as defaultDb } from './schema';

const META_SERVER_URL = 'serverUrl';
const META_AUTH_TOKEN = 'authToken';
const META_SESSION_ID = 'sessionId';
const META_DEVICE_NAME = 'deviceName';
const META_LAST_SERVER_SEQ = 'lastServerSeq';
const META_LAST_SYNCED_AT = 'lastSyncedAt';

export const PULL_PAGE_LIMIT = 500;

export interface SyncCredentials {
  serverUrl: string;
  token: string;
  sessionId: string | null;
  deviceName: string | null;
}

export interface OverwrittenThoughtsConflict {
  entryId: string;
  occurredAt: number;
  overwrittenThoughts: string;
}

export type SyncCycleStatus =
  | 'ok'
  | 'unauthenticated'
  | 'auth_expired'
  | 'upgrade_required'
  | 'offline'
  | 'error';

export interface SyncCycleResult {
  status: SyncCycleStatus;
  pushed: number;
  pulled: number;
  conflictsApplied: number;
  lastServerSeq: number;
  lastSyncedAt: number | null;
  overwrittenThoughts: OverwrittenThoughtsConflict[];
  error?: string;
}

export async function getSyncCredentials(
  database: CadenceDB = defaultDb,
): Promise<SyncCredentials | null> {
  const [token, serverUrl, sessionId, deviceName] = await Promise.all([
    getMeta<string | null>(META_AUTH_TOKEN, null, database),
    getMeta<string>(META_SERVER_URL, '', database),
    getMeta<string | null>(META_SESSION_ID, null, database),
    getMeta<string | null>(META_DEVICE_NAME, null, database),
  ]);

  if (!token) return null;
  return { serverUrl, token, sessionId, deviceName };
}

export async function saveSyncCredentials(
  creds: SyncCredentials,
  database: CadenceDB = defaultDb,
): Promise<void> {
  await Promise.all([
    setMeta(META_SERVER_URL, normalizeServerUrl(creds.serverUrl), database),
    setMeta(META_AUTH_TOKEN, creds.token, database),
    setMeta(META_SESSION_ID, creds.sessionId, database),
    setMeta(META_DEVICE_NAME, creds.deviceName, database),
  ]);
}

export async function clearSyncCredentials(database: CadenceDB = defaultDb): Promise<void> {
  await Promise.all([
    deleteMeta(META_AUTH_TOKEN, database),
    deleteMeta(META_SESSION_ID, database),
  ]);
}

export async function getLastSyncedAt(database: CadenceDB = defaultDb): Promise<number | null> {
  return getMeta<number | null>(META_LAST_SYNCED_AT, null, database);
}

export function suggestDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent;
  let browser = 'Browser';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) browser = 'Chrome';
  else if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) browser = 'Safari';

  let os = '';
  if (/iPhone/.test(ua)) os = 'iPhone';
  else if (/iPad/.test(ua)) os = 'iPad';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Windows/.test(ua)) os = 'Windows';
  else if (/Linux/.test(ua)) os = 'Linux';

  return os ? `${browser} on ${os}` : browser;
}

function captureOverwrittenThoughts(
  local: LogEntry | undefined,
  incoming: LogEntry,
): OverwrittenThoughtsConflict | null {
  if (!local) return null;
  const localNote = local.thoughts?.trim() ?? '';
  const serverNote = incoming.thoughts?.trim() ?? '';
  if (localNote.length > 0 && localNote !== serverNote) {
    return {
      entryId: local.id,
      occurredAt: local.occurredAt,
      overwrittenThoughts: localNote,
    };
  }
  return null;
}

/**
 * Execute one full Push-before-Pull delta sync cycle against the self-hosted server (Spec §5.3).
 */
export async function runSyncCycle(
  database: CadenceDB = defaultDb,
  transport: SyncTransport = fetchSyncTransport,
): Promise<SyncCycleResult> {
  const creds = await getSyncCredentials(database);
  const currentSeq = await getMeta<number>(META_LAST_SERVER_SEQ, 0, database);
  const prevSyncedAt = await getMeta<number | null>(META_LAST_SYNCED_AT, null, database);

  if (!creds) {
    return {
      status: 'unauthenticated',
      pushed: 0,
      pulled: 0,
      conflictsApplied: 0,
      lastServerSeq: currentSeq,
      lastSyncedAt: prevSyncedAt,
      overwrittenThoughts: [],
    };
  }

  let pushed = 0;
  let pulled = 0;
  let conflictsApplied = 0;
  let lastServerSeq = currentSeq;
  const overwrittenThoughts: OverwrittenThoughtsConflict[] = [];

  try {
    // -----------------------------------------------------------------------
    // 1. Push snapshot of local outbox
    // -----------------------------------------------------------------------
    const snapshot = await database.outbox.toArray();
    if (snapshot.length > 0) {
      const snapshotByKey = new Map<string, OutboxRecord>(
        snapshot.map((rec) => [rec.recordKey, rec]),
      );

      const batch: SyncEntityBatchDto = {
        tracker_config: null,
        tag_categories: [],
        tags: [],
        log_entries: [],
      };

      const catIds: string[] = [];
      const tagIds: string[] = [];
      const entryIds: string[] = [];
      let needsConfig = false;

      for (const rec of snapshot) {
        if (rec.entityType === 'tracker_config') needsConfig = true;
        else if (rec.entityType === 'tag_category') catIds.push(rec.entityId);
        else if (rec.entityType === 'tag') tagIds.push(rec.entityId);
        else if (rec.entityType === 'log_entry') entryIds.push(rec.entityId);
      }

      const [cfg, cats, tags, entries] = await Promise.all([
        needsConfig ? database.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID) : Promise.resolve(undefined),
        catIds.length > 0 ? database.tagCategories.bulkGet(catIds) : Promise.resolve([] as (TagCategory | undefined)[]),
        tagIds.length > 0 ? database.tags.bulkGet(tagIds) : Promise.resolve([] as (Tag | undefined)[]),
        entryIds.length > 0 ? database.logEntries.bulkGet(entryIds) : Promise.resolve([] as (LogEntry | undefined)[]),
      ]);

      if (cfg) batch.tracker_config = toTrackerConfigDto(cfg);
      batch.tag_categories = cats.flatMap((x) => (x ? [toTagCategoryDto(x)] : []));
      batch.tags = tags.flatMap((x) => (x ? [toTagDto(x)] : []));
      batch.log_entries = entries.flatMap((x) => (x ? [toLogEntryDto(x)] : []));

      const pushResponse = await transport.pushSync(creds.serverUrl, creds.token, batch);
      pushed = pushResponse.accepted.length;

      await database.transaction(
        'rw',
        [
          database.trackerConfig,
          database.tagCategories,
          database.tags,
          database.logEntries,
          database.outbox,
        ],
        async () => {
          // Apply winning server conflict rows (skip if a newer local edit happened during push)
          for (const conflict of pushResponse.conflicts) {
            if (conflict.entity_type === 'tracker_config') {
              const key = `tracker_config:${DEFAULT_TRACKER_CONFIG_ID}`;
              const snap = snapshotByKey.get(key);
              const curOutbox = await database.outbox.get(key);
              if (snap && curOutbox && curOutbox.updatedAt !== snap.updatedAt) continue;
              await database.trackerConfig.put(fromTrackerConfigDto(conflict.server_record));
              conflictsApplied += 1;
            } else if (conflict.entity_type === 'tag_category') {
              const key = `tag_category:${conflict.server_record.id}`;
              const snap = snapshotByKey.get(key);
              const curOutbox = await database.outbox.get(key);
              if (snap && curOutbox && curOutbox.updatedAt !== snap.updatedAt) continue;
              await database.tagCategories.put(fromTagCategoryDto(conflict.server_record));
              conflictsApplied += 1;
            } else if (conflict.entity_type === 'tag') {
              const key = `tag:${conflict.server_record.id}`;
              const snap = snapshotByKey.get(key);
              const curOutbox = await database.outbox.get(key);
              if (snap && curOutbox && curOutbox.updatedAt !== snap.updatedAt) continue;
              await database.tags.put(fromTagDto(conflict.server_record));
              conflictsApplied += 1;
            } else if (conflict.entity_type === 'log_entry') {
              const key = `log_entry:${conflict.server_record.id}`;
              const snap = snapshotByKey.get(key);
              const curOutbox = await database.outbox.get(key);
              if (snap && curOutbox && curOutbox.updatedAt !== snap.updatedAt) continue;
              const incoming = fromLogEntryDto(conflict.server_record);
              const local = await database.logEntries.get(incoming.id);
              const noteConflict = captureOverwrittenThoughts(local, incoming);
              if (noteConflict) overwrittenThoughts.push(noteConflict);
              await database.logEntries.put(incoming);
              conflictsApplied += 1;
            }
          }

          // Delete only outbox rows whose updatedAt still matches the pushed snapshot
          for (const snap of snapshot) {
            const cur = await database.outbox.get(snap.recordKey);
            if (cur && cur.updatedAt === snap.updatedAt) {
              await database.outbox.delete(snap.recordKey);
            }
          }
        },
      );
    }

    // -----------------------------------------------------------------------
    // 2. Pull delta pages until caught up
    // -----------------------------------------------------------------------
    let hasMore = true;
    while (hasMore) {
      const prevCursor = lastServerSeq;
      const page = await transport.pullSync(
        creds.serverUrl,
        creds.token,
        prevCursor,
        PULL_PAGE_LIMIT,
      );

      await database.transaction(
        'rw',
        [
          database.trackerConfig,
          database.tagCategories,
          database.tags,
          database.logEntries,
          database.outbox,
          database.meta,
        ],
        async () => {
          if (page.tracker_config) {
            const pending = await database.outbox.get(`tracker_config:${DEFAULT_TRACKER_CONFIG_ID}`);
            if (!pending) {
              await database.trackerConfig.put(fromTrackerConfigDto(page.tracker_config));
              pulled += 1;
            }
          }

          for (const catDto of page.tag_categories) {
            const pending = await database.outbox.get(`tag_category:${catDto.id}`);
            if (!pending) {
              await database.tagCategories.put(fromTagCategoryDto(catDto));
              pulled += 1;
            }
          }

          for (const tagDto of page.tags) {
            const pending = await database.outbox.get(`tag:${tagDto.id}`);
            if (!pending) {
              await database.tags.put(fromTagDto(tagDto));
              pulled += 1;
            }
          }

          for (const entryDto of page.log_entries) {
            const pending = await database.outbox.get(`log_entry:${entryDto.id}`);
            if (!pending) {
              const incoming = fromLogEntryDto(entryDto);
              const local = await database.logEntries.get(incoming.id);
              const noteConflict = captureOverwrittenThoughts(local, incoming);
              if (noteConflict) overwrittenThoughts.push(noteConflict);
              await database.logEntries.put(incoming);
              pulled += 1;
            }
          }

          lastServerSeq = page.next_cursor;
          await database.meta.put({ key: META_LAST_SERVER_SEQ, value: lastServerSeq });
        },
      );

      hasMore = page.has_more;
      // Defensive guard against stalling on a buggy cursor response
      if (
        hasMore &&
        page.next_cursor <= prevCursor &&
        page.log_entries.length === 0 &&
        page.tags.length === 0 &&
        page.tag_categories.length === 0 &&
        !page.tracker_config
      ) {
        break;
      }
    }

    const syncedAt = Date.now();
    await setMeta(META_LAST_SYNCED_AT, syncedAt, database);

    return {
      status: 'ok',
      pushed,
      pulled,
      conflictsApplied,
      lastServerSeq,
      lastSyncedAt: syncedAt,
      overwrittenThoughts,
    };
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 401) {
        return {
          status: 'auth_expired',
          pushed,
          pulled,
          conflictsApplied,
          lastServerSeq,
          lastSyncedAt: prevSyncedAt,
          overwrittenThoughts,
          error: err.message,
        };
      }
      if (err.status === 426) {
        return {
          status: 'upgrade_required',
          pushed,
          pulled,
          conflictsApplied,
          lastServerSeq,
          lastSyncedAt: prevSyncedAt,
          overwrittenThoughts,
          error: err.message,
        };
      }
      return {
        status: 'error',
        pushed,
        pulled,
        conflictsApplied,
        lastServerSeq,
        lastSyncedAt: prevSyncedAt,
        overwrittenThoughts,
        error: err.message,
      };
    }

    return {
      status: 'offline',
      pushed,
      pulled,
      conflictsApplied,
      lastServerSeq,
      lastSyncedAt: prevSyncedAt,
      overwrittenThoughts,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
