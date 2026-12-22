export type EntryType = 'urge' | 'relapse';

export interface TrackerConfig {
  id: 'default';
  startedAt: number;
  reminderNote: string | null;
  clientUpdatedAt: number;
  serverSeq: number | null;
}

export interface TagCategory {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: number;
  clientUpdatedAt: number;
  deletedAt: number | null;
  serverSeq: number | null;
}

export interface Tag {
  id: string;
  categoryId: string;
  label: string;
  color: string | null;
  createdAt: number;
  clientUpdatedAt: number;
  deletedAt: number | null;
  serverSeq: number | null;
}

export interface LogEntry {
  id: string;
  entryType: EntryType;
  occurredAt: number;
  occurredTz: string;
  intensity: number | null;
  tagIds: string[];
  thoughts: string | null;
  isComplete: 0 | 1;
  createdAt: number;
  clientUpdatedAt: number;
  deletedAt: number | null;
  serverSeq: number | null;
}

export type SyncEntityType = 'tracker_config' | 'tag_category' | 'tag' | 'log_entry';

export interface OutboxRecord {
  recordKey: string; // `${entityType}:${id}`
  entityType: SyncEntityType;
  entityId: string;
  updatedAt: number;
}

export interface MetaRecord {
  key: string;
  value: unknown;
}

export type TimeRangeKey = '30d' | '90d' | 'all';

export type ThemePreference = 'dark' | 'light' | 'system';

export const STARTER_TAG_PRESETS: ReadonlyArray<{ category: string; tags: readonly string[] }> = [
  {
    category: 'Mood',
    tags: ['Bored', 'Stressed', 'Lonely', 'Anxious', 'Tired', 'Frustrated', 'Aroused'],
  },
  {
    category: 'Trigger',
    tags: [
      'Social media',
      'Late-night scrolling',
      'Alone at home',
      'Procrastinating',
      "Can't sleep",
      'After conflict',
    ],
  },
  {
    category: 'Location',
    tags: ['Bed', 'Desk', 'Couch', 'Bathroom'],
  },
  {
    category: 'Device',
    tags: ['Phone', 'Laptop', 'Tablet'],
  },
];

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const MINUTE_MS = 60_000;
