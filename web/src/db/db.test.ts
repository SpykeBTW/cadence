import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportDatabaseToEnvelope, importDatabaseFromEnvelope } from './exportImport';
import {
  createHabit,
  createLogEntry,
  createTag,
  createTagCategory,
  softDeleteLogEntry,
  updateHabit,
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

  it('coalesces rapid edits into a single outbox row per entity', async () => {
    const h = await createHabit({ name: 'Smoking', color: '#2dd4bf' }, testDb);
    await updateHabit(h.id, { name: 'Nicotine' }, testDb);

    const outboxRows = await testDb.outbox.toArray();
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0].recordKey).toBe(`habit:${h.id}`);
  });

  it('exports tombstones and supports Merge (LWW) and Replace import modes', async () => {
    const h = await createHabit({ name: 'Sugar', color: '#e0a526' }, testDb);
    const cat = await createTagCategory('Mood', testDb);
    const tag = await createTag(cat.id, 'Tired', null, testDb);
    const entry = await createLogEntry(
      { habitId: h.id, entryType: 'urge', tagIds: [tag.id] },
      testDb,
    );
    await softDeleteLogEntry(entry.id, testDb);

    const backup = await exportDatabaseToEnvelope(testDb);
    expect(backup.schema_version).toBe(1);
    expect(backup.data.log_entries).toHaveLength(1);
    expect(backup.data.log_entries?.[0].deleted_at).not.toBeNull();

    // Import into a second DB with Merge mode
    const db2 = new CadenceDB(`cadence_test_merge_${Math.random().toString(36).slice(2)}`);
    try {
      const mergeRes = await importDatabaseFromEnvelope(backup, 'merge', db2);
      expect(mergeRes.habitsImported).toBe(1);
      expect(mergeRes.categoriesImported).toBe(1);
      expect(mergeRes.tagsImported).toBe(1);
      expect(mergeRes.entriesImported).toBe(1);
      expect((await db2.outbox.toArray()).length).toBe(4);

      // Update habit in db2 so it is newer, then re-import older backup -> should skip
      const newerHabit = await updateHabit(h.id, { name: 'Refined Sugar' }, db2);
      expect(newerHabit?.clientUpdatedAt).toBeGreaterThanOrEqual(h.clientUpdatedAt);
      // Force backup habit timestamp to be strictly older
      const olderBackup = structuredClone(backup);
      olderBackup.data.habits![0].client_updated_at = (newerHabit?.clientUpdatedAt ?? 0) - 5000;

      const secondMerge = await importDatabaseFromEnvelope(olderBackup, 'merge', db2);
      expect(secondMerge.skippedOlder).toBe(1);
      expect((await db2.habits.get(h.id))?.name).toBe('Refined Sugar');

      // Replace mode wipes newer local data and resets lastServerSeq = 0
      await db2.meta.put({ key: 'lastServerSeq', value: 42 });
      const replaceRes = await importDatabaseFromEnvelope(olderBackup, 'replace', db2);
      expect(replaceRes.habitsImported).toBe(1);
      expect((await db2.habits.get(h.id))?.name).toBe('Sugar');
      expect((await db2.meta.get('lastServerSeq'))?.value).toBe(0);
    } finally {
      await db2.delete();
    }
  });
});
