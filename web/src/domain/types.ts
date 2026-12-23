export type EntryType = 'urge' | 'solo' | 'sex' | 'check_in';

export type UrgeTarget = 'porn' | 'masturbation' | 'both';

export const URGE_TARGET_LABELS: Record<UrgeTarget, string> = {
  porn: 'Porn',
  masturbation: 'Masturbation',
  both: 'Porn & Masturbation',
};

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
  urgeTarget: UrgeTarget | null;
  watchedPorn: boolean | null;
  masturbated: boolean | null;
  orgasmed: boolean | null;
  durationMinutes: number | null;
  energy: number | null;
  horniness: number | null;
  tagIds: string[];
  thoughts: string | null;
  isComplete: 0 | 1;
  createdAt: number;
  clientUpdatedAt: number;
  deletedAt: number | null;
  serverSeq: number | null;
}

/**
 * Single source of truth for whether an entry resets the porn-free streak
 * and counts as a relapse across analytics.
 */
export function isPornRelapse(entry: Pick<LogEntry, 'watchedPorn'>): boolean {
  return entry.watchedPorn === true;
}

export function isPornFreeMasturbation(
  entry: Pick<LogEntry, 'entryType' | 'watchedPorn' | 'masturbated'>,
): boolean {
  return entry.entryType === 'solo' && entry.watchedPorn !== true && entry.masturbated === true;
}

export function getEntryDisplayLabel(
  entry: Pick<LogEntry, 'entryType' | 'watchedPorn' | 'masturbated'>,
): string {
  switch (entry.entryType) {
    case 'urge':
      return 'Urge';
    case 'sex':
      return 'Sex';
    case 'check_in':
      return 'Check-in';
    case 'solo':
      if (entry.watchedPorn === true && entry.masturbated === true) return 'Porn + Masturbation';
      if (entry.watchedPorn === true && entry.masturbated === false) return 'Watched porn';
      if (entry.watchedPorn === true) return 'Porn relapse';
      return 'Masturbation';
  }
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
