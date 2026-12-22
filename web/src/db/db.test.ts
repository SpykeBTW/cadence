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

  it('exports tombstones and supports Merge (LWW) and Replace import modes', async () => {
    const config = await updateTrackerConfig({ reminderNote: 'Original note' }, testDb);
    const cat = await createTagCategory('Mood', testDb);
    const tag = await createTag(cat.id, 'Tired', null, testDb);
    const entry = await createLogEntry({ entryType: 'urge', tagIds: [tag.id] }, testDb);
    await softDeleteLogEntry(entry.id, testDb);

    const backup = await exportDatabaseToEnvelope(testDb);
    expect(backup.schema_version).toBe(1);
    expect(backup.data.tracker_config?.reminder_note).toBe('Original note');
    expect(backup.data.log_entries).toHaveLength(1);
    expect(backup.data.log_entries?.[0].deleted_at).not.toBeNull();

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
});
