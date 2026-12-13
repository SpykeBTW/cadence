export type EntryType = 'urge' | 'relapse';

export interface Habit {
  id: string;
  name: string;
  description: string | null;
  color: string;
  startedAt: number;
  archivedAt: number | null;
  createdAt: number;
  clientUpdatedAt: number;
  deletedAt: number | null;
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
  habitId: string;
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

export type SyncEntityType = 'habit' | 'tag_category' | 'tag' | 'log_entry';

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

export const HABIT_COLOR_SWATCHES = [
  { name: 'Seafoam', hex: '#2dd4bf' },
  { name: 'Sky', hex: '#38bdf8' },
  { name: 'Sage', hex: '#4ade80' },
  { name: 'Amber', hex: '#e0a526' },
  { name: 'Terracotta', hex: '#ea7c4e' },
  { name: 'Coral', hex: '#e06c65' },
  { name: 'Ocean', hex: '#0ea5e9' },
  { name: 'Slate', hex: '#94a3b8' },
] as const;

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const MINUTE_MS = 60_000;
