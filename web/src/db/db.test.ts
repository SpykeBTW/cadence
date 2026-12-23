import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STARTER_TAG_PRESETS } from '../domain/types';
import { exportDatabaseToEnvelope, importDatabaseFromEnvelope } from './exportImport';
import {
  DEFAULT_TRACKER_CONFIG_ID,
  createLogEntry,
  createTag,
  createTagCategory,
  ensureTrackerConfig,
  loadStarterTagPresets,
  softDeleteLogEntry,
  updateTrackerConfig,
} from './repository';
import Dexie from 'dexie';
import { CadenceDB } from './schema';

describe('Dexie repository, outbox, and JSON export/import', () => {
  let testDb: CadenceDB;

  beforeEach(() => {
    testDb = new CadenceDB(`cadence_test_${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('coalesces rapid tracker_config edits into a single outbox row', async () => {
    await ensureTrackerConfig(testDb);
    await updateTrackerConfig({ reminderNote: 'Stay focused' }, testDb);

    const outboxRows = await testDb.outbox.toArray();
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0].recordKey).toBe('tracker_config:default');
    expect((await testDb.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID))?.reminderNote).toBe(
      'Stay focused',
    );
  });

  it('loads starter recovery tag presets idempotently without duplicates', async () => {
    const first = await loadStarterTagPresets(testDb);
    const expectedTags = STARTER_TAG_PRESETS.reduce((sum, g) => sum + g.tags.length, 0);
    expect(first.categoriesAdded).toBe(STARTER_TAG_PRESETS.length);
    expect(first.tagsAdded).toBe(expectedTags);

    const second = await loadStarterTagPresets(testDb);
    expect(second.categoriesAdded).toBe(0);
    expect(second.tagsAdded).toBe(0);

    const categories = await testDb.tagCategories.toArray();
    expect(categories.map((c) => c.name)).toEqual(['Mood', 'Trigger', 'Location', 'Device']);
  });

  it('exports v2 tombstones with new fields and supports Merge (LWW) and Replace import modes', async () => {
    const config = await updateTrackerConfig({ reminderNote: 'Original note' }, testDb);
    const cat = await createTagCategory('Mood', testDb);
    const tag = await createTag(cat.id, 'Tired', null, testDb);
    const entry = await createLogEntry(
      {
        entryType: 'solo',
        watchedPorn: true,
        masturbated: true,
        orgasmed: false,
        durationMinutes: 35,
        energy: 2,
        horniness: 5,
        tagIds: [tag.id],
      },
      testDb,
    );
    await softDeleteLogEntry(entry.id, testDb);

    const backup = await exportDatabaseToEnvelope(testDb);
    expect(backup.schema_version).toBe(2);
    expect(backup.data.tracker_config?.reminder_note).toBe('Original note');
    expect(backup.data.log_entries).toHaveLength(1);
    expect(backup.data.log_entries?.[0].deleted_at).not.toBeNull();
    expect(backup.data.log_entries?.[0].entry_type).toBe('solo');
    expect(backup.data.log_entries?.[0].watched_porn).toBe(true);
    expect(backup.data.log_entries?.[0].masturbated).toBe(true);
    expect(backup.data.log_entries?.[0].orgasmed).toBe(false);
    expect(backup.data.log_entries?.[0].duration_minutes).toBe(35);
    expect(backup.data.log_entries?.[0].energy).toBe(2);
    expect(backup.data.log_entries?.[0].horniness).toBe(5);

    // Import into a second DB with Merge mode
    const db2 = new CadenceDB(`cadence_test_merge_${Math.random().toString(36).slice(2)}`);
    try {
      const mergeRes = await importDatabaseFromEnvelope(backup, 'merge', db2);
      expect(mergeRes.configImported).toBe(true);
      expect(mergeRes.categoriesImported).toBe(1);
      expect(mergeRes.tagsImported).toBe(1);
      expect(mergeRes.entriesImported).toBe(1);
      expect((await db2.outbox.toArray()).length).toBe(4);

      // Update config in db2 so it is newer, then re-import older backup -> should skip
      const newerConfig = await updateTrackerConfig({ reminderNote: 'Newer note' }, db2);
      expect(newerConfig.clientUpdatedAt).toBeGreaterThanOrEqual(config.clientUpdatedAt);
      const olderBackup = structuredClone(backup);
      olderBackup.data.tracker_config!.client_updated_at = newerConfig.clientUpdatedAt - 5000;

      const secondMerge = await importDatabaseFromEnvelope(olderBackup, 'merge', db2);
      expect(secondMerge.skippedOlder).toBe(1);
      expect((await db2.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID))?.reminderNote).toBe(
        'Newer note',
      );

      // Replace mode wipes newer local data and resets lastServerSeq = 0
      await db2.meta.put({ key: 'lastServerSeq', value: 42 });
      const replaceRes = await importDatabaseFromEnvelope(olderBackup, 'replace', db2);
      expect(replaceRes.configImported).toBe(true);
      expect((await db2.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID))?.reminderNote).toBe(
        'Original note',
      );
      expect((await db2.meta.get('lastServerSeq'))?.value).toBe(0);
    } finally {
      await db2.delete();
    }
  });

  it('imports legacy v1 backup envelopes converting relapse to solo + watchedPorn and intensity to horniness', async () => {
    const legacyV1 = {
      schema_version: 1,
      exported_at: 1_700_000_000_000,
      data: {
        tracker_config: null,
        tag_categories: [],
        tags: [],
        log_entries: [
          {
            id: 'legacy-relapse-1',
            entry_type: 'relapse',
            occurred_at: 1_700_000_000_000,
            occurred_tz: 'UTC',
            intensity: 4,
            tag_ids: [],
            thoughts: 'Old relapse entry',
            is_complete: true,
            created_at: 1_700_000_000_000,
            client_updated_at: 1_700_000_000_000,
            deleted_at: null,
          },
          {
            id: 'legacy-urge-1',
            entry_type: 'urge',
            occurred_at: 1_700_000_010_000,
            occurred_tz: 'UTC',
            intensity: 3,
            tag_ids: [],
            thoughts: null,
            is_complete: false,
            created_at: 1_700_000_010_000,
            client_updated_at: 1_700_000_010_000,
            deleted_at: null,
          },
        ],
      },
    };

    const res = await importDatabaseFromEnvelope(legacyV1, 'merge', testDb);
    expect(res.entriesImported).toBe(2);

    const relapse = await testDb.logEntries.get('legacy-relapse-1');
    expect(relapse?.entryType).toBe('solo');
    expect(relapse?.watchedPorn).toBe(true);
    expect(relapse?.masturbated).toBeNull();
    expect(relapse?.horniness).toBe(4);
    expect((relapse as unknown as Record<string, unknown>)?.intensity).toBeUndefined();

    const urge = await testDb.logEntries.get('legacy-urge-1');
    expect(urge?.entryType).toBe('urge');
    expect(urge?.watchedPorn).toBeNull();
    expect(urge?.horniness).toBe(3);
  });

  it('upgrades Dexie v2 logEntries to v3 cleanly', async () => {
    const dbName = `cadence_upgrade_${Math.random().toString(36).slice(2)}`;
    const v2 = new Dexie(dbName);
    v2.version(2).stores({
      trackerConfig: 'id',
      tagCategories: 'id, sortOrder, deletedAt',
      tags: 'id, categoryId, deletedAt',
      logEntries: 'id, entryType, occurredAt, isComplete, deletedAt, *tagIds',
      outbox: 'recordKey, entityType, updatedAt',
      meta: 'key',
    });
    await v2.table('logEntries').bulkPut([
      {
        id: 'old-rel',
        entryType: 'relapse',
        occurredAt: 1000,
        occurredTz: 'UTC',
        intensity: 5,
        tagIds: [],
        thoughts: null,
        isComplete: 1,
        createdAt: 1000,
        clientUpdatedAt: 1000,
        deletedAt: null,
        serverSeq: null,
      },
      {
        id: 'old-urge',
        entryType: 'urge',
        occurredAt: 2000,
        occurredTz: 'UTC',
        intensity: 2,
        tagIds: [],
        thoughts: null,
        isComplete: 0,
        createdAt: 2000,
        clientUpdatedAt: 2000,
        deletedAt: null,
        serverSeq: null,
      },
    ]);
    v2.close();

    const upgraded = new CadenceDB(dbName);
    try {
      await upgraded.open();
      const rel = await upgraded.logEntries.get('old-rel');
      expect(rel?.entryType).toBe('solo');
      expect(rel?.watchedPorn).toBe(true);
      expect(rel?.masturbated).toBeNull();
      expect(rel?.horniness).toBe(5);
      expect((rel as unknown as Record<string, unknown>)?.intensity).toBeUndefined();

      const urge = await upgraded.logEntries.get('old-urge');
      expect(urge?.entryType).toBe('urge');
      expect(urge?.watchedPorn).toBeNull();
      expect(urge?.horniness).toBe(2);
    } finally {
      await upgraded.delete();
    }
  });
});
