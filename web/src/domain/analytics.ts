import { DAY_MS, type Habit, type LogEntry, type Tag, type TagCategory, type TimeRangeKey } from './types';

export interface DailyFrequencyPoint {
  dateKey: string; // YYYY-MM-DD in local timezone
  label: string;   // e.g. "Dec 04"
  urges: number;
  relapses: number;
  total: number;
  rollingAvg7d: number;
}

export interface TagConversionRow {
  tagId: string;
  label: string;
  color: string | null;
  isDeleted: boolean;
  urges: number;
  relapses: number;
  total: number;
  /** Bounded [0, 1] via relapses / (urges + relapses). */
  conversionRate: number;
  /** True when sample size n < 3 so UI visually dims low-confidence spikes. */
  isLowSample: boolean;
}

export interface CategoryConversionGroup {
  categoryId: string;
  categoryName: string;
  isDeleted: boolean;
  rows: TagConversionRow[];
}

export interface HabitAnalyticsSummary {
  totalUrges: number;
  totalRelapses: number;
  totalEvents: number;
  overallConversionRate: number | null;
  avgIntensity: number | null;
}

export function getRangeStartMs(range: TimeRangeKey, habit: Habit, nowMs: number = Date.now()): number {
  if (range === '30d') return nowMs - 29 * DAY_MS;
  if (range === '90d') return nowMs - 89 * DAY_MS;
  return habit.startedAt;
}

export function toLocalDateKey(utcMs: number, timeZone?: string): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date(utcMs));
  } catch {
    const d = new Date(utcMs);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}

function formatDateKeyLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * Filter entries to a single selected habit and time range, excluding soft-deleted rows.
 */
export function filterHabitEntriesInRange(
  habit: Habit,
  entries: ReadonlyArray<LogEntry>,
  range: TimeRangeKey,
  nowMs: number = Date.now(),
): LogEntry[] {
  const startMs = range === 'all' ? 0 : getRangeStartMs(range, habit, nowMs);
  return entries.filter(
    (e) => e.deletedAt === null && e.habitId === habit.id && e.occurredAt >= startMs && e.occurredAt <= nowMs,
  );
}

export function computeAnalyticsSummary(entries: ReadonlyArray<LogEntry>): HabitAnalyticsSummary {
  let totalUrges = 0;
  let totalRelapses = 0;
  let intensitySum = 0;
  let intensityCount = 0;

  for (const e of entries) {
    if (e.entryType === 'urge') totalUrges += 1;
    else totalRelapses += 1;
    if (e.intensity !== null) {
      intensitySum += e.intensity;
      intensityCount += 1;
    }
  }

  const totalEvents = totalUrges + totalRelapses;
  return {
    totalUrges,
    totalRelapses,
    totalEvents,
    overallConversionRate: totalEvents > 0 ? totalRelapses / totalEvents : null,
    avgIntensity: intensityCount > 0 ? intensitySum / intensityCount : null,
  };
}

/**
 * Computes daily frequency bars (urges & relapses) plus a 7-day rolling average
 * of total logged events across the selected range for a single habit.
 */
export function computeFrequencyTrend(
  habit: Habit,
  entries: ReadonlyArray<LogEntry>,
  range: TimeRangeKey,
  nowMs: number = Date.now(),
  displayTz?: string,
): DailyFrequencyPoint[] {
  const filtered = filterHabitEntriesInRange(habit, entries, range, nowMs);

  let earliestMs: number;
  if (range === '30d') {
    earliestMs = nowMs - 29 * DAY_MS;
  } else if (range === '90d') {
    earliestMs = nowMs - 89 * DAY_MS;
  } else {
    const earliestEntry = filtered.reduce(
      (min, e) => (e.occurredAt < min ? e.occurredAt : min),
      habit.startedAt,
    );
    // Cap empty ultra-old spans at 365 days unless entries exist earlier
    earliestMs = Math.min(earliestEntry, nowMs - 13 * DAY_MS);
  }

  const bucketMap = new Map<string, { urges: number; relapses: number }>();
  for (const e of filtered) {
    const key = toLocalDateKey(e.occurredAt, e.occurredTz || displayTz);
    const cur = bucketMap.get(key) ?? { urges: 0, relapses: 0 };
    if (e.entryType === 'urge') cur.urges += 1;
    else cur.relapses += 1;
    bucketMap.set(key, cur);
  }

  // Generate continuous daily keys from earliestMs to nowMs
  const startKey = toLocalDateKey(earliestMs, displayTz);
  const endKey = toLocalDateKey(nowMs, displayTz);

  const [sy, sm, sd] = startKey.split('-').map(Number);
  const [ey, em, ed] = endKey.split('-').map(Number);
  const cursor = new Date(Date.UTC(sy, (sm || 1) - 1, sd || 1));
  const endDate = new Date(Date.UTC(ey, (em || 1) - 1, ed || 1));

  const points: DailyFrequencyPoint[] = [];
  const maxDays = 730;
  let guard = 0;

  while (cursor <= endDate && guard < maxDays) {
    const y = cursor.getUTCFullYear();
    const m = String(cursor.getUTCMonth() + 1).padStart(2, '0');
    const d = String(cursor.getUTCDate()).padStart(2, '0');
    const key = `${y}-${m}-${d}`;
    const counts = bucketMap.get(key) ?? { urges: 0, relapses: 0 };
    points.push({
      dateKey: key,
      label: formatDateKeyLabel(key),
      urges: counts.urges,
      relapses: counts.relapses,
      total: counts.urges + counts.relapses,
      rollingAvg7d: 0,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }

  // Compute trailing 7-day rolling average
  let windowSum = 0;
  for (let i = 0; i < points.length; i++) {
    windowSum += points[i].total;
    if (i >= 7) {
      windowSum -= points[i - 7].total;
    }
    const windowSize = Math.min(i + 1, 7);
    points[i].rollingAvg7d = Number((windowSum / windowSize).toFixed(2));
  }

  return points;
}

/**
 * Urge-to-Relapse Conversion Rate by Tag grouped by tag category (Spec §2.5).
 * Formula: relapses / (urges + relapses) in [0, 1].
 * Preserves soft-deleted tags/categories that appear in historical entries.
 */
export function computeConversionByCategory(
  entries: ReadonlyArray<LogEntry>,
  categories: ReadonlyArray<TagCategory>,
  tags: ReadonlyArray<Tag>,
): CategoryConversionGroup[] {
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const tagById = new Map(tags.map((t) => [t.id, t]));

  const countsByTag = new Map<string, { urges: number; relapses: number }>();

  for (const entry of entries) {
    if (entry.deletedAt !== null) continue;
    // Deduplicate tag IDs per entry just in case
    const uniqueTags = new Set(entry.tagIds);
    for (const tagId of uniqueTags) {
      const cur = countsByTag.get(tagId) ?? { urges: 0, relapses: 0 };
      if (entry.entryType === 'urge') cur.urges += 1;
      else cur.relapses += 1;
      countsByTag.set(tagId, cur);
    }
  }

  const groupsMap = new Map<string, CategoryConversionGroup>();

  for (const [tagId, counts] of countsByTag.entries()) {
    const tag = tagById.get(tagId);
    if (!tag) continue;
    const cat = categoryById.get(tag.categoryId);
    const categoryId = cat ? cat.id : tag.categoryId;
    const categoryName = cat ? cat.name : 'Archived Category';
    const isCatDeleted = cat ? cat.deletedAt !== null : true;

    let group = groupsMap.get(categoryId);
    if (!group) {
      group = {
        categoryId,
        categoryName,
        isDeleted: isCatDeleted,
        rows: [],
      };
      groupsMap.set(categoryId, group);
    }

    const total = counts.urges + counts.relapses;
    group.rows.push({
      tagId: tag.id,
      label: tag.label,
      color: tag.color,
      isDeleted: tag.deletedAt !== null,
      urges: counts.urges,
      relapses: counts.relapses,
      total,
      conversionRate: total > 0 ? counts.relapses / total : 0,
      isLowSample: total < 3,
    });
  }

  // Sort rows: sufficient sample first, then highest conversion rate, then highest total
  for (const group of groupsMap.values()) {
    group.rows.sort((a, b) => {
      if (a.isLowSample !== b.isLowSample) return a.isLowSample ? 1 : -1;
      if (b.conversionRate !== a.conversionRate) return b.conversionRate - a.conversionRate;
      return b.total - a.total;
    });
  }

  return Array.from(groupsMap.values()).sort((a, b) => {
    const ca = categoryById.get(a.categoryId);
    const cb = categoryById.get(b.categoryId);
    if (a.isDeleted !== b.isDeleted) return a.isDeleted ? 1 : -1;
    return (ca?.sortOrder ?? 9999) - (cb?.sortOrder ?? 9999);
  });
}
