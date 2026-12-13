import { getLocalTimezone } from '../domain/time';
import type {
  EntryType,
  Habit,
  LogEntry,
  SyncEntityType,
  Tag,
  TagCategory,
  ThemePreference,
} from '../domain/types';
import { uuidv7 } from '../domain/uuidv7';
import { type CadenceDB, db as defaultDb } from './schema';

function outboxKey(entityType: SyncEntityType, id: string): string {
  return `${entityType}:${id}`;
}

async function enqueueOutbox(
  database: CadenceDB,
  entityType: SyncEntityType,
  entityId: string,
  updatedAt: number,
): Promise<void> {
  await database.outbox.put({
    recordKey: outboxKey(entityType, entityId),
    entityType,
    entityId,
    updatedAt,
  });
}

// ---------------------------------------------------------------------------
// Habits
// ---------------------------------------------------------------------------

export interface CreateHabitInput {
  name: string;
  description?: string | null;
  color: string;
  startedAt?: number;
}

export async function createHabit(
  input: CreateHabitInput,
  database: CadenceDB = defaultDb,
): Promise<Habit> {
  const now = Date.now();
  const habit: Habit = {
    id: uuidv7(now),
    name: input.name.trim(),
    description: input.description?.trim() || null,
    color: input.color,
    startedAt: input.startedAt ?? now,
    archivedAt: null,
    createdAt: now,
    clientUpdatedAt: now,
    deletedAt: null,
    serverSeq: null,
  };

  await database.transaction('rw', database.habits, database.outbox, async () => {
    await database.habits.put(habit);
    await enqueueOutbox(database, 'habit', habit.id, now);
  });
  return habit;
}

export interface UpdateHabitInput {
  name?: string;
  description?: string | null;
  color?: string;
  startedAt?: number;
  archivedAt?: number | null;
}

export async function updateHabit(
  id: string,
  patch: UpdateHabitInput,
  database: CadenceDB = defaultDb,
): Promise<Habit | null> {
  const now = Date.now();
  let updated: Habit | null = null;
  await database.transaction('rw', database.habits, database.outbox, async () => {
    const existing = await database.habits.get(id);
    if (!existing) return;
    updated = {
      ...existing,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      description:
        patch.description !== undefined
          ? patch.description?.trim() || null
          : existing.description,
      color: patch.color !== undefined ? patch.color : existing.color,
      startedAt: patch.startedAt !== undefined ? patch.startedAt : existing.startedAt,
      archivedAt: patch.archivedAt !== undefined ? patch.archivedAt : existing.archivedAt,
      clientUpdatedAt: now,
    };
    await database.habits.put(updated);
    await enqueueOutbox(database, 'habit', id, now);
  });
  return updated;
}

export async function archiveHabit(
  id: string,
  archive: boolean,
  database: CadenceDB = defaultDb,
): Promise<Habit | null> {
  return updateHabit(id, { archivedAt: archive ? Date.now() : null }, database);
}

/**
 * Soft-deletes a habit without cascading deletes to log_entries (Spec §2.3).
 */
export async function softDeleteHabit(
  id: string,
  database: CadenceDB = defaultDb,
): Promise<void> {
  const now = Date.now();
  await database.transaction('rw', database.habits, database.outbox, async () => {
    const existing = await database.habits.get(id);
    if (!existing) return;
    await database.habits.put({
      ...existing,
      deletedAt: now,
      clientUpdatedAt: now,
    });
    await enqueueOutbox(database, 'habit', id, now);
  });
}

// ---------------------------------------------------------------------------
// Tag Categories & Tags
// ---------------------------------------------------------------------------

export async function createTagCategory(
  name: string,
  database: CadenceDB = defaultDb,
): Promise<TagCategory> {
  const now = Date.now();
  const existing = await database.tagCategories.filter((c) => c.deletedAt === null).toArray();
  const maxOrder = existing.reduce((max, c) => Math.max(max, c.sortOrder), -1);

  const category: TagCategory = {
    id: uuidv7(now),
    name: name.trim(),
    sortOrder: maxOrder + 1,
    createdAt: now,
    clientUpdatedAt: now,
    deletedAt: null,
    serverSeq: null,
  };

  await database.transaction('rw', database.tagCategories, database.outbox, async () => {
    await database.tagCategories.put(category);
    await enqueueOutbox(database, 'tag_category', category.id, now);
  });
  return category;
}

export async function renameTagCategory(
  id: string,
  name: string,
  database: CadenceDB = defaultDb,
): Promise<void> {
  const now = Date.now();
  await database.transaction('rw', database.tagCategories, database.outbox, async () => {
    const existing = await database.tagCategories.get(id);
    if (!existing) return;
    await database.tagCategories.put({
      ...existing,
      name: name.trim(),
      clientUpdatedAt: now,
    });
    await enqueueOutbox(database, 'tag_category', id, now);
  });
}

export async function reorderTagCategories(
  orderedIds: string[],
  database: CadenceDB = defaultDb,
): Promise<void> {
  const now = Date.now();
  await database.transaction('rw', database.tagCategories, database.outbox, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      const cat = await database.tagCategories.get(orderedIds[i]);
      if (cat && cat.sortOrder !== i) {
        await database.tagCategories.put({
          ...cat,
          sortOrder: i,
          clientUpdatedAt: now,
        });
        await enqueueOutbox(database, 'tag_category', cat.id, now);
      }
    }
  });
}

export async function softDeleteTagCategory(
  id: string,
  database: CadenceDB = defaultDb,
): Promise<void> {
  const now = Date.now();
  await database.transaction('rw', database.tagCategories, database.outbox, async () => {
    const existing = await database.tagCategories.get(id);
    if (!existing) return;
    await database.tagCategories.put({
      ...existing,
      deletedAt: now,
      clientUpdatedAt: now,
    });
    await enqueueOutbox(database, 'tag_category', id, now);
  });
}

export async function createTag(
  categoryId: string,
  label: string,
  color: string | null = null,
  database: CadenceDB = defaultDb,
): Promise<Tag> {
  const now = Date.now();
  const tag: Tag = {
    id: uuidv7(now),
    categoryId,
    label: label.trim(),
    color,
    createdAt: now,
    clientUpdatedAt: now,
    deletedAt: null,
    serverSeq: null,
  };

  await database.transaction('rw', database.tags, database.outbox, async () => {
    await database.tags.put(tag);
    await enqueueOutbox(database, 'tag', tag.id, now);
  });
  return tag;
}

export async function renameTag(
  id: string,
  label: string,
  database: CadenceDB = defaultDb,
): Promise<void> {
  const now = Date.now();
  await database.transaction('rw', database.tags, database.outbox, async () => {
    const existing = await database.tags.get(id);
    if (!existing) return;
    await database.tags.put({
      ...existing,
      label: label.trim(),
      clientUpdatedAt: now,
    });
    await enqueueOutbox(database, 'tag', id, now);
  });
}

export async function softDeleteTag(id: string, database: CadenceDB = defaultDb): Promise<void> {
  const now = Date.now();
  await database.transaction('rw', database.tags, database.outbox, async () => {
    const existing = await database.tags.get(id);
    if (!existing) return;
    await database.tags.put({
      ...existing,
      deletedAt: now,
      clientUpdatedAt: now,
    });
    await enqueueOutbox(database, 'tag', id, now);
  });
}

// ---------------------------------------------------------------------------
// Log Entries
// ---------------------------------------------------------------------------

export interface CreateLogEntryInput {
  habitId: string;
  entryType: EntryType;
  occurredAt?: number;
  occurredTz?: string;
  intensity?: number | null;
  tagIds?: string[];
  thoughts?: string | null;
  isComplete?: 0 | 1;
}

export async function createLogEntry(
  input: CreateLogEntryInput,
  database: CadenceDB = defaultDb,
): Promise<LogEntry> {
  const now = Date.now();
  const entry: LogEntry = {
    id: uuidv7(now),
    habitId: input.habitId,
    entryType: input.entryType,
    occurredAt: input.occurredAt ?? now,
    occurredTz: input.occurredTz ?? getLocalTimezone(),
    intensity: input.intensity ?? null,
    tagIds: input.tagIds ? Array.from(new Set(input.tagIds)) : [],
    thoughts: input.thoughts?.trim() || null,
    isComplete: input.isComplete ?? 0,
    createdAt: now,
    clientUpdatedAt: now,
    deletedAt: null,
    serverSeq: null,
  };

  await database.transaction('rw', database.logEntries, database.outbox, async () => {
    await database.logEntries.put(entry);
    await enqueueOutbox(database, 'log_entry', entry.id, now);
  });
  return entry;
}

export interface UpdateLogEntryInput {
  habitId?: string;
  entryType?: EntryType;
  occurredAt?: number;
  occurredTz?: string;
  intensity?: number | null;
  tagIds?: string[];
  thoughts?: string | null;
  isComplete?: 0 | 1;
}

export async function updateLogEntry(
  id: string,
  patch: UpdateLogEntryInput,
  database: CadenceDB = defaultDb,
): Promise<LogEntry | null> {
  const now = Date.now();
  let updated: LogEntry | null = null;
  await database.transaction('rw', database.logEntries, database.outbox, async () => {
    const existing = await database.logEntries.get(id);
    if (!existing) return;
    updated = {
      ...existing,
      habitId: patch.habitId ?? existing.habitId,
      entryType: patch.entryType ?? existing.entryType,
      occurredAt: patch.occurredAt ?? existing.occurredAt,
      occurredTz: patch.occurredTz ?? existing.occurredTz,
      intensity: patch.intensity !== undefined ? patch.intensity : existing.intensity,
      tagIds: patch.tagIds !== undefined ? Array.from(new Set(patch.tagIds)) : existing.tagIds,
      thoughts:
        patch.thoughts !== undefined ? patch.thoughts?.trim() || null : existing.thoughts,
      isComplete: patch.isComplete !== undefined ? patch.isComplete : existing.isComplete,
      clientUpdatedAt: now,
    };
    await database.logEntries.put(updated);
    await enqueueOutbox(database, 'log_entry', id, now);
  });
  return updated;
}

export async function markLogEntryComplete(
  id: string,
  database: CadenceDB = defaultDb,
): Promise<LogEntry | null> {
  return updateLogEntry(id, { isComplete: 1 }, database);
}

export async function softDeleteLogEntry(
  id: string,
  database: CadenceDB = defaultDb,
): Promise<void> {
  const now = Date.now();
  await database.transaction('rw', database.logEntries, database.outbox, async () => {
    const existing = await database.logEntries.get(id);
    if (!existing) return;
    await database.logEntries.put({
      ...existing,
      deletedAt: now,
      clientUpdatedAt: now,
    });
    await enqueueOutbox(database, 'log_entry', id, now);
  });
}

// ---------------------------------------------------------------------------
// Meta Preferences
// ---------------------------------------------------------------------------

export async function getMeta<T>(key: string, fallback: T, database: CadenceDB = defaultDb): Promise<T> {
  const rec = await database.meta.get(key);
  return rec ? (rec.value as T) : fallback;
}

export async function setMeta<T>(key: string, value: T, database: CadenceDB = defaultDb): Promise<void> {
  await database.meta.put({ key, value });
}

export async function getThemePreference(database: CadenceDB = defaultDb): Promise<ThemePreference> {
  return getMeta<ThemePreference>('theme', 'dark', database);
}

export async function setThemePreference(
  theme: ThemePreference,
  database: CadenceDB = defaultDb,
): Promise<void> {
  await setMeta('theme', theme, database);
}
