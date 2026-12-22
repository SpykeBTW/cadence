import Dexie, { type EntityTable } from 'dexie';
import type {
  LogEntry,
  MetaRecord,
  OutboxRecord,
  Tag,
  TagCategory,
  TrackerConfig,
} from '../domain/types';

export class CadenceDB extends Dexie {
  trackerConfig!: EntityTable<TrackerConfig, 'id'>;
  tagCategories!: EntityTable<TagCategory, 'id'>;
  tags!: EntityTable<Tag, 'id'>;
  logEntries!: EntityTable<LogEntry, 'id'>;
  outbox!: EntityTable<OutboxRecord, 'recordKey'>;
  meta!: EntityTable<MetaRecord, 'key'>;

  constructor(name: string = 'cadence_db') {
    super(name);
    this.version(1).stores({
      habits: 'id, archivedAt, deletedAt',
      tagCategories: 'id, sortOrder, deletedAt',
      tags: 'id, categoryId, deletedAt',
      // *tagIds is a multiEntry index for fast tag-trigger analytics
      logEntries: 'id, habitId, entryType, occurredAt, isComplete, deletedAt, *tagIds',

      // Local-only tables
      outbox: 'recordKey, entityType, updatedAt',
      meta: 'key',
    });
    this.version(2).stores({
      habits: null,
      trackerConfig: 'id',
      tagCategories: 'id, sortOrder, deletedAt',
      tags: 'id, categoryId, deletedAt',
      // *tagIds is a multiEntry index for fast tag-trigger analytics
      logEntries: 'id, entryType, occurredAt, isComplete, deletedAt, *tagIds',

      // Local-only tables
      outbox: 'recordKey, entityType, updatedAt',
      meta: 'key',
    });
  }
}

export const db = new CadenceDB();

/**
 * Request persistent browser storage so IndexedDB is less likely to be evicted.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Non-fatal in unsupported browsers
  }
  return false;
}
