import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type SyncPullResponseDto, type SyncTransport } from '../api/client';
import {
  DEFAULT_TRACKER_CONFIG_ID,
  createLogEntry,
  createTagCategory,
  ensureTrackerConfig,
  updateLogEntry,
} from './repository';
import { CadenceDB } from './schema';
import { runSyncCycle, saveSyncCredentials } from './sync';

function createMockTransport(overrides: Partial<SyncTransport> = {}): SyncTransport {
  return {
    login: vi.fn(),
    logout: vi.fn(),
    listSessions: vi.fn(),
    revokeSession: vi.fn(),
    pushSync: vi.fn(async () => ({ server_seq: 1, accepted: [], conflicts: [] })),
    pullSync: vi.fn(async () => ({
      tracker_config: null,
      tag_categories: [],
      tags: [],
      log_entries: [],
      next_cursor: 0,
      has_more: false,
    })),
    exportServerBackup: vi.fn(),
    ...overrides,
  };
}

describe('Dexie sync engine', () => {
  let testDb: CadenceDB;

  beforeEach(async () => {
    testDb = new CadenceDB(`cadence_sync_test_${Math.random().toString(36).slice(2)}`);
    await saveSyncCredentials(
      {
        serverUrl: 'https://cadence.example',
        token: 'tok-123',
        sessionId: 'sess-1',
        deviceName: 'Test Device',
      },
      testDb,
    );
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('pushes outbox before pulling multiple pages and advances lastServerSeq', async () => {
    const order: string[] = [];
    await ensureTrackerConfig(testDb);
    const cat = await createTagCategory('Mood', testDb);
    expect((await testDb.outbox.toArray()).length).toBe(2);

    const page1: SyncPullResponseDto = {
      tracker_config: null,
      tag_categories: [
        {
          id: 'cat-remote-1',
          name: 'Remote 1',
          sort_order: 1,
          created_at: 1000,
          client_updated_at: 1000,
          deleted_at: null,
          server_seq: 10,
        },
      ],
      tags: [],
      log_entries: [],
      next_cursor: 10,
      has_more: true,
    };

    const page2: SyncPullResponseDto = {
      tracker_config: null,
      tag_categories: [],
      tags: [],
      log_entries: [
        {
          id: 'entry-remote-1',
          entry_type: 'urge',
          occurred_at: 2000,
          occurred_tz: 'UTC',
          urge_target: 'porn',
          watched_porn: null,
          masturbated: null,
          orgasmed: null,
          duration_minutes: null,
          energy: 3,
          horniness: 4,
          tag_ids: [],
          thoughts: 'Remote note',
          is_complete: true,
          created_at: 2000,
          client_updated_at: 2000,
          deleted_at: null,
          server_seq: 11,
        },
      ],
      next_cursor: 11,
      has_more: false,
    };

    const transport = createMockTransport({
      pushSync: vi.fn(async (_url, _token, batch) => {
        order.push('push');
        expect(batch.tracker_config?.client_updated_at).toBe(0);
        expect(batch.tag_categories?.[0].id).toBe(cat.id);
        return {
          server_seq: 5,
          accepted: ['tracker_config:default', cat.id],
          conflicts: [],
        };
      }),
      pullSync: vi.fn(async (_url, _token, since) => {
        order.push(`pull:${since}`);
        return since === 0 ? page1 : page2;
      }),
    });

    const result = await runSyncCycle(testDb, transport);
    expect(result.status).toBe('ok');
    expect(result.pushed).toBe(2);
    expect(result.pulled).toBe(2);
    expect(result.lastServerSeq).toBe(11);
    expect(order).toEqual(['push', 'pull:0', 'pull:10']);
    expect(await testDb.outbox.toArray()).toHaveLength(0);
    expect((await testDb.meta.get('lastServerSeq'))?.value).toBe(11);
    expect((await testDb.tagCategories.get('cat-remote-1'))?.name).toBe('Remote 1');
    const remoteEntry = await testDb.logEntries.get('entry-remote-1');
    expect(remoteEntry?.thoughts).toBe('Remote note');
    expect(remoteEntry?.urgeTarget).toBe('porn');
    expect(remoteEntry?.energy).toBe(3);
    expect(remoteEntry?.horniness).toBe(4);
  });

  it('preserves in-flight outbox edits made while pushSync is awaiting', async () => {
    const entry = await createLogEntry({ entryType: 'urge', thoughts: 'v1' }, testDb);

    const transport = createMockTransport({
      pushSync: vi.fn(async () => {
        // Simulate user editing the same entry during the network request
        await new Promise((resolve) => setTimeout(resolve, 10));
        await updateLogEntry(entry.id, { thoughts: 'v2 in-flight' }, testDb);
        return { server_seq: 1, accepted: [entry.id], conflicts: [] };
      }),
    });

    const result = await runSyncCycle(testDb, transport);
    expect(result.status).toBe('ok');

    // Outbox entry must still exist because updatedAt changed during push
    const remaining = await testDb.outbox.toArray();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].entityId).toBe(entry.id);
    expect((await testDb.logEntries.get(entry.id))?.thoughts).toBe('v2 in-flight');
  });

  it('applies LWW conflict winner and reports overwritten non-empty thoughts', async () => {
    await ensureTrackerConfig(testDb);
    const entry = await createLogEntry(
      { entryType: 'urge', thoughts: 'My local reflection text' },
      testDb,
    );

    const transport = createMockTransport({
      pushSync: vi.fn(async () => ({
        server_seq: 12,
        accepted: [],
        conflicts: [
          {
            entity_type: 'tracker_config' as const,
            server_record: {
              started_at: 1_700_000_000_000,
              reminder_note: 'Server baseline',
              client_updated_at: 9999999999999,
              server_seq: 11,
            },
          },
          {
            entity_type: 'log_entry' as const,
            server_record: {
              id: entry.id,
              entry_type: 'urge' as const,
              occurred_at: entry.occurredAt,
              occurred_tz: entry.occurredTz,
              urge_target: 'both' as const,
              watched_porn: null,
              masturbated: null,
              orgasmed: null,
              duration_minutes: null,
              energy: 2,
              horniness: 4,
              tag_ids: [],
              thoughts: 'Newer server reflection',
              is_complete: true,
              created_at: entry.createdAt,
              client_updated_at: entry.clientUpdatedAt + 5000,
              deleted_at: null,
              server_seq: 12,
            },
          },
        ],
      })),
    });

    const result = await runSyncCycle(testDb, transport);
    expect(result.status).toBe('ok');
    expect(result.conflictsApplied).toBe(2);
    expect((await testDb.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID))?.reminderNote).toBe(
      'Server baseline',
    );
    expect((await testDb.logEntries.get(entry.id))?.thoughts).toBe('Newer server reflection');
    expect(result.overwrittenThoughts).toEqual([
      {
        entryId: entry.id,
        occurredAt: entry.occurredAt,
        overwrittenThoughts: 'My local reflection text',
      },
    ]);
  });

  it('handles 401 and 426 gracefully without erasing local data or outbox', async () => {
    const entry = await createLogEntry({ entryType: 'urge', thoughts: 'Keep me safe' }, testDb);

    const t401 = createMockTransport({
      pushSync: vi.fn(async () => {
        throw new ApiError(401, 'unauthorized', 'Revoked session');
      }),
    });
    const r401 = await runSyncCycle(testDb, t401);
    expect(r401.status).toBe('auth_expired');
    expect(await testDb.outbox.toArray()).toHaveLength(1);
    expect((await testDb.logEntries.get(entry.id))?.thoughts).toBe('Keep me safe');

    const t426 = createMockTransport({
      pushSync: vi.fn(async () => {
        throw new ApiError(426, 'sync_protocol_mismatch', 'Upgrade required');
      }),
    });
    const r426 = await runSyncCycle(testDb, t426);
    expect(r426.status).toBe('upgrade_required');
    expect(await testDb.outbox.toArray()).toHaveLength(1);
  });
});
