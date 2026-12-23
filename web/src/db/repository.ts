import { getLocalTimezone } from '../domain/time';
import {
  STARTER_TAG_PRESETS,
  type EntryType,
  type LogEntry,
  type SyncEntityType,
  type Tag,
  type TagCategory,
  type ThemePreference,
  type TrackerConfig,
  type UrgeTarget,
} from '../domain/types';
import { uuidv7 } from '../domain/uuidv7';
import { type CadenceDB, db as defaultDb } from './schema';

export const DEFAULT_TRACKER_CONFIG_ID = 'default' as const;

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
// Tracker Config (Singleton)
// ---------------------------------------------------------------------------

export async function ensureTrackerConfig(
  database: CadenceDB = defaultDb,
): Promise<TrackerConfig> {
  const now = Date.now();
  let config!: TrackerConfig;
  await database.transaction('rw', database.trackerConfig, database.outbox, async () => {
    const existing = await database.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID);
    if (existing) {
      config = existing;
      return;
    }
    config = {
      id: DEFAULT_TRACKER_CONFIG_ID,
      startedAt: now,
      reminderNote: null,
      // Use 0 so a brand-new secondary device adopts an existing server baseline via LWW on first sync
      clientUpdatedAt: 0,
      serverSeq: null,
    };
    await database.trackerConfig.put(config);
    await enqueueOutbox(database, 'tracker_config', DEFAULT_TRACKER_CONFIG_ID, 0);
  });
  return config;
}

export interface UpdateTrackerConfigInput {
  startedAt?: number;
  reminderNote?: string | null;
}

export async function updateTrackerConfig(
  patch: UpdateTrackerConfigInput,
  database: CadenceDB = defaultDb,
): Promise<TrackerConfig> {
  const now = Date.now();
  let updated!: TrackerConfig;
  await database.transaction('rw', database.trackerConfig, database.outbox, async () => {
    const existing = (await database.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID)) ?? {
      id: DEFAULT_TRACKER_CONFIG_ID,
      startedAt: now,
      reminderNote: null,
      clientUpdatedAt: now,
      serverSeq: null,
    };
    updated = {
      ...existing,
      startedAt: patch.startedAt !== undefined ? patch.startedAt : existing.startedAt,
      reminderNote:
        patch.reminderNote !== undefined
          ? patch.reminderNote?.trim() || null
          : existing.reminderNote,
      clientUpdatedAt: now,
    };
    await database.trackerConfig.put(updated);
    await enqueueOutbox(database, 'tracker_config', DEFAULT_TRACKER_CONFIG_ID, now);
  });
  return updated;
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

export async function loadStarterTagPresets(
  database: CadenceDB = defaultDb,
): Promise<{ categoriesAdded: number; tagsAdded: number }> {
  const now = Date.now();
  let categoriesAdded = 0;
  let tagsAdded = 0;

  await database.transaction(
    'rw',
    database.tagCategories,
    database.tags,
    database.outbox,
    async () => {
      const existingCats = await database.tagCategories
        .filter((c) => c.deletedAt === null)
        .toArray();
      const existingTags = await database.tags.filter((t) => t.deletedAt === null).toArray();

      const catByNormalizedName = new Map<string, TagCategory>();
      let maxOrder = -1;
      for (const c of existingCats) {
        catByNormalizedName.set(c.name.trim().toLowerCase(), c);
        if (c.sortOrder > maxOrder) maxOrder = c.sortOrder;
      }

      const tagKeysByCat = new Map<string, Set<string>>();
      for (const t of existingTags) {
        const set = tagKeysByCat.get(t.categoryId) ?? new Set<string>();
        set.add(t.label.trim().toLowerCase());
        tagKeysByCat.set(t.categoryId, set);
      }

      for (const preset of STARTER_TAG_PRESETS) {
        const normCat = preset.category.trim().toLowerCase();
        let cat = catByNormalizedName.get(normCat);
        if (!cat) {
          maxOrder += 1;
          cat = {
            id: uuidv7(now),
            name: preset.category,
            sortOrder: maxOrder,
            createdAt: now,
            clientUpdatedAt: now,
            deletedAt: null,
            serverSeq: null,
          };
          await database.tagCategories.put(cat);
          await enqueueOutbox(database, 'tag_category', cat.id, now);
          catByNormalizedName.set(normCat, cat);
          categoriesAdded += 1;
        }

        const existingLabels = tagKeysByCat.get(cat.id) ?? new Set<string>();
        tagKeysByCat.set(cat.id, existingLabels);

        for (const label of preset.tags) {
          const normLabel = label.trim().toLowerCase();
          if (existingLabels.has(normLabel)) continue;
          const tag: Tag = {
            id: uuidv7(now),
            categoryId: cat.id,
            label,
            color: null,
            createdAt: now,
            clientUpdatedAt: now,
            deletedAt: null,
            serverSeq: null,
          };
          await database.tags.put(tag);
          await enqueueOutbox(database, 'tag', tag.id, now);
          existingLabels.add(normLabel);
          tagsAdded += 1;
        }
      }
    },
  );

  return { categoriesAdded, tagsAdded };
}

// ---------------------------------------------------------------------------
// Log Entries
// ---------------------------------------------------------------------------

export interface CreateLogEntryInput {
  entryType: EntryType;
  occurredAt?: number;
  occurredTz?: string;
  urgeTarget?: UrgeTarget | null;
  watchedPorn?: boolean | null;
  masturbated?: boolean | null;
  orgasmed?: boolean | null;
  durationMinutes?: number | null;
  energy?: number | null;
  horniness?: number | null;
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
    entryType: input.entryType,
    occurredAt: input.occurredAt ?? now,
    occurredTz: input.occurredTz ?? getLocalTimezone(),
    urgeTarget: input.urgeTarget ?? null,
    watchedPorn: input.watchedPorn ?? null,
    masturbated: input.masturbated ?? null,
    orgasmed: input.orgasmed ?? null,
    durationMinutes: input.durationMinutes ?? null,
    energy: input.energy ?? null,
    horniness: input.horniness ?? null,
    tagIds: input.tagIds ? Array.from(new Set(input.tagIds)) : [],
    thoughts: input.thoughts?.trim() || null,
    isComplete: input.isComplete ?? (input.entryType === 'check_in' ? 1 : 0),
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
  entryType?: EntryType;
  occurredAt?: number;
  occurredTz?: string;
  urgeTarget?: UrgeTarget | null;
  watchedPorn?: boolean | null;
  masturbated?: boolean | null;
  orgasmed?: boolean | null;
  durationMinutes?: number | null;
  energy?: number | null;
  horniness?: number | null;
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
      entryType: patch.entryType ?? existing.entryType,
      occurredAt: patch.occurredAt ?? existing.occurredAt,
      occurredTz: patch.occurredTz ?? existing.occurredTz,
      urgeTarget: patch.urgeTarget !== undefined ? patch.urgeTarget : existing.urgeTarget,
      watchedPorn: patch.watchedPorn !== undefined ? patch.watchedPorn : existing.watchedPorn,
      masturbated: patch.masturbated !== undefined ? patch.masturbated : existing.masturbated,
      orgasmed: patch.orgasmed !== undefined ? patch.orgasmed : existing.orgasmed,
      durationMinutes:
        patch.durationMinutes !== undefined ? patch.durationMinutes : existing.durationMinutes,
      energy: patch.energy !== undefined ? patch.energy : existing.energy,
      horniness: patch.horniness !== undefined ? patch.horniness : existing.horniness,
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

export async function deleteMeta(key: string, database: CadenceDB = defaultDb): Promise<void> {
  await database.meta.delete(key);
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
