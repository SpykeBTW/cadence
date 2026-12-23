import {
  DAY_MS,
  isPornFreeMasturbation,
  isPornRelapse,
  type LogEntry,
  type Tag,
  type TagCategory,
  type TimeRangeKey,
} from './types';

export interface DailyFrequencyPoint {
  dateKey: string; // YYYY-MM-DD in local timezone
  label: string;   // e.g. "Dec 04"
  urges: number;
  relapses: number;
  pornFreeMasturbation: number;
  sex: number;
  /** Recovery events only (urges + porn relapses). */
  total: number;
  rollingAvg7d: number;
}

export interface StateTrendPoint {
  dateKey: string;
  label: string;
  avgEnergy: number | null;
  avgHorniness: number | null;
  avgSexEnjoyment: number | null;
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

export interface AnalyticsSummary {
  totalUrges: number;
  totalRelapses: number;
  totalEvents: number;
  overallConversionRate: number | null;
  pornWatchOnlyCount: number;
  pornMasturbationCount: number;
  pornUnspecifiedCount: number;
  pornFreeMasturbationCount: number;
  totalSex: number;
  sexOrgasmCount: number;
  avgSexEnjoyment: number | null;
  totalCheckIns: number;
  avgEnergy: number | null;
  avgBaselineHorniness: number | null;
}

export function getRangeStartMs(range: TimeRangeKey, startedAt: number, nowMs: number = Date.now()): number {
  if (range === '30d') return nowMs - 29 * DAY_MS;
  if (range === '90d') return nowMs - 89 * DAY_MS;
  return startedAt;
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
 * Filter non-deleted entries to the selected time range.
 */
export function filterEntriesInRange(
  entries: ReadonlyArray<LogEntry>,
  range: TimeRangeKey,
  startedAt: number,
  nowMs: number = Date.now(),
): LogEntry[] {
  const startMs = range === 'all' ? 0 : getRangeStartMs(range, startedAt, nowMs);
  return entries.filter(
    (e) => e.deletedAt === null && e.occurredAt >= startMs && e.occurredAt <= nowMs,
  );
}

export function computeAnalyticsSummary(entries: ReadonlyArray<LogEntry>): AnalyticsSummary {
  let totalUrges = 0;
  let totalRelapses = 0;
  let pornWatchOnlyCount = 0;
  let pornMasturbationCount = 0;
  let pornUnspecifiedCount = 0;
  let pornFreeMasturbationCount = 0;
  let totalSex = 0;
  let sexOrgasmCount = 0;
  let sexEnjoymentSum = 0;
  let sexEnjoymentCount = 0;
  let totalCheckIns = 0;
  let energySum = 0;
  let energyCount = 0;
  let baselineHorninessSum = 0;
  let baselineHorninessCount = 0;

  for (const e of entries) {
    if (e.deletedAt !== null) continue;

    if (e.entryType === 'urge') {
      totalUrges += 1;
    } else if (isPornRelapse(e)) {
      totalRelapses += 1;
      if (e.masturbated === false) pornWatchOnlyCount += 1;
      else if (e.masturbated === true) pornMasturbationCount += 1;
      else pornUnspecifiedCount += 1;
    } else if (isPornFreeMasturbation(e)) {
      pornFreeMasturbationCount += 1;
    } else if (e.entryType === 'sex') {
      totalSex += 1;
      if (e.orgasmed === true) sexOrgasmCount += 1;
      if (e.horniness !== null) {
        sexEnjoymentSum += e.horniness;
        sexEnjoymentCount += 1;
      }
    } else if (e.entryType === 'check_in') {
      totalCheckIns += 1;
    }

    if (e.energy !== null) {
      energySum += e.energy;
      energyCount += 1;
    }
    if (e.entryType !== 'sex' && e.horniness !== null) {
      baselineHorninessSum += e.horniness;
      baselineHorninessCount += 1;
    }
  }

  const totalEvents = totalUrges + totalRelapses;
  return {
    totalUrges,
    totalRelapses,
    totalEvents,
    overallConversionRate: totalEvents > 0 ? totalRelapses / totalEvents : null,
    pornWatchOnlyCount,
    pornMasturbationCount,
    pornUnspecifiedCount,
    pornFreeMasturbationCount,
    totalSex,
    sexOrgasmCount,
    avgSexEnjoyment: sexEnjoymentCount > 0 ? sexEnjoymentSum / sexEnjoymentCount : null,
    totalCheckIns,
    avgEnergy: energyCount > 0 ? energySum / energyCount : null,
    avgBaselineHorniness:
      baselineHorninessCount > 0 ? baselineHorninessSum / baselineHorninessCount : null,
  };
}

/**
 * Computes daily frequency bars (urges & porn relapses) plus a 7-day rolling average
 * of recovery events (urges + porn relapses) across the selected range.
 * Context events (`pornFreeMasturbation`, `sex`) are reported separately.
 */
export function computeFrequencyTrend(
  startedAt: number,
  entries: ReadonlyArray<LogEntry>,
  range: TimeRangeKey,
  nowMs: number = Date.now(),
  displayTz?: string,
): DailyFrequencyPoint[] {
  const filtered = filterEntriesInRange(entries, range, startedAt, nowMs);

  let earliestMs: number;
  if (range === '30d') {
    earliestMs = nowMs - 29 * DAY_MS;
  } else if (range === '90d') {
    earliestMs = nowMs - 89 * DAY_MS;
  } else {
    const earliestEntry = filtered.reduce(
      (min, e) => (e.occurredAt < min ? e.occurredAt : min),
      startedAt,
    );
    // Cap empty ultra-old spans at 365 days unless entries exist earlier
    earliestMs = Math.min(earliestEntry, nowMs - 13 * DAY_MS);
  }

  const bucketMap = new Map<
    string,
    { urges: number; relapses: number; pornFreeMasturbation: number; sex: number }
  >();
  for (const e of filtered) {
    const key = toLocalDateKey(e.occurredAt, e.occurredTz || displayTz);
    const cur = bucketMap.get(key) ?? { urges: 0, relapses: 0, pornFreeMasturbation: 0, sex: 0 };
    if (e.entryType === 'urge') {
      cur.urges += 1;
    } else if (isPornRelapse(e)) {
      cur.relapses += 1;
    } else if (isPornFreeMasturbation(e)) {
      cur.pornFreeMasturbation += 1;
    } else if (e.entryType === 'sex') {
      cur.sex += 1;
    }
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
    const counts = bucketMap.get(key) ?? {
      urges: 0,
      relapses: 0,
      pornFreeMasturbation: 0,
      sex: 0,
    };
    points.push({
      dateKey: key,
      label: formatDateKeyLabel(key),
      urges: counts.urges,
      relapses: counts.relapses,
      pornFreeMasturbation: counts.pornFreeMasturbation,
      sex: counts.sex,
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
 * Computes daily average energy, baseline horniness (excluding `sex`), and
 * sex enjoyment (`horniness` on `sex` entries) across the selected range.
 */
export function computeStateTrend(
  startedAt: number,
  entries: ReadonlyArray<LogEntry>,
  range: TimeRangeKey,
  nowMs: number = Date.now(),
  displayTz?: string,
): StateTrendPoint[] {
  const filtered = filterEntriesInRange(entries, range, startedAt, nowMs);

  const buckets = new Map<
    string,
    { eSum: number; eCnt: number; hSum: number; hCnt: number; sSum: number; sCnt: number }
  >();

  for (const e of filtered) {
    const hasEnergy = e.energy !== null;
    const hasHorniness = e.horniness !== null;
    if (!hasEnergy && !hasHorniness) continue;

    const key = toLocalDateKey(e.occurredAt, e.occurredTz || displayTz);
    const cur = buckets.get(key) ?? { eSum: 0, eCnt: 0, hSum: 0, hCnt: 0, sSum: 0, sCnt: 0 };
    if (e.energy !== null) {
      cur.eSum += e.energy;
      cur.eCnt += 1;
    }
    if (e.horniness !== null) {
      if (e.entryType === 'sex') {
        cur.sSum += e.horniness;
        cur.sCnt += 1;
      } else {
        cur.hSum += e.horniness;
        cur.hCnt += 1;
      }
    }
    buckets.set(key, cur);
  }

  if (buckets.size === 0) return [];

  const keys = Array.from(buckets.keys()).sort();
  return keys.map((key) => {
    const b = buckets.get(key)!;
    return {
      dateKey: key,
      label: formatDateKeyLabel(key),
      avgEnergy: b.eCnt > 0 ? Number((b.eSum / b.eCnt).toFixed(2)) : null,
      avgHorniness: b.hCnt > 0 ? Number((b.hSum / b.hCnt).toFixed(2)) : null,
      avgSexEnjoyment: b.sCnt > 0 ? Number((b.sSum / b.sCnt).toFixed(2)) : null,
    };
  });
}

/**
 * Urge-to-Relapse Conversion Rate by Tag grouped by tag category (Spec §2.5).
 * Formula: relapses / (urges + relapses) in [0, 1].
 * Scoped strictly to urges and porn relapses (`isPornRelapse`) so context entries
 * never skew trigger conversion rates.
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
    const isUrge = entry.entryType === 'urge';
    const isRelapse = isPornRelapse(entry);
    if (!isUrge && !isRelapse) continue;
    // Deduplicate tag IDs per entry just in case
    const uniqueTags = new Set(entry.tagIds);
    for (const tagId of uniqueTags) {
      const cur = countsByTag.get(tagId) ?? { urges: 0, relapses: 0 };
      if (isUrge) cur.urges += 1;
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

// ---------------------------------------------------------------------------
// Day-of-Week × Hour-of-Day Heatmap (Phase 2, Spec §2.5)
// ---------------------------------------------------------------------------

export type HeatmapMode = 'all' | 'urge' | 'relapse';

export const HEATMAP_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export const HEATMAP_HOURS: readonly string[] = Array.from({ length: 24 }, (_, h) =>
  String(h).padStart(2, '0'),
);

const WEEKDAY_TO_INDEX: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

export interface HeatmapCell {
  /** 0 = Mon .. 6 = Sun */
  dayIndex: number;
  /** 0..23 */
  hour: number;
  urges: number;
  relapses: number;
  /** Count matching the selected HeatmapMode */
  value: number;
}

export interface HeatmapData {
  cells: HeatmapCell[];
  maxValue: number;
  totalMatched: number;
  peakCell: HeatmapCell | null;
}

/**
 * Resolves a UTC epoch timestamp to local weekday index (Mon=0..Sun=6) and hour (0..23)
 * in the provided IANA timezone so DST transitions and travel stay accurate.
 */
export function resolveWeekdayHourInTz(
  utcMs: number,
  timeZone?: string,
): { dayIndex: number; hour: number } {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || undefined,
      weekday: 'short',
      hour: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(new Date(utcMs));
    const weekdayPart = parts.find((p) => p.type === 'weekday')?.value ?? '';
    const hourPart = parts.find((p) => p.type === 'hour')?.value ?? '0';
    const dayIndex = WEEKDAY_TO_INDEX[weekdayPart];
    const hour = Number.parseInt(hourPart, 10) % 24;
    if (dayIndex !== undefined && Number.isFinite(hour) && hour >= 0 && hour < 24) {
      return { dayIndex, hour };
    }
  } catch {
    // Fallback below on invalid IANA timezone string
  }

  const dt = new Date(utcMs);
  // getUTCDay: 0=Sun..6=Sat -> convert to Mon=0..Sun=6
  const dayIndex = (dt.getUTCDay() + 6) % 7;
  const hour = dt.getUTCHours();
  return { dayIndex, hour };
}

/**
 * Builds a complete 7×24 (168-cell) heatmap resolved in each entry's stored `occurredTz`.
 */
export function computeWeekdayHourHeatmap(
  entries: ReadonlyArray<LogEntry>,
  mode: HeatmapMode = 'all',
): HeatmapData {
  const cells: HeatmapCell[] = [];
  for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
    for (let hour = 0; hour < 24; hour++) {
      cells.push({ dayIndex, hour, urges: 0, relapses: 0, value: 0 });
    }
  }

  for (const entry of entries) {
    if (entry.deletedAt !== null) continue;
    const isUrge = entry.entryType === 'urge';
    const isRelapse = isPornRelapse(entry);
    if (!isUrge && !isRelapse) continue;
    const { dayIndex, hour } = resolveWeekdayHourInTz(entry.occurredAt, entry.occurredTz);
    const cell = cells[dayIndex * 24 + hour];
    if (isUrge) {
      cell.urges += 1;
    } else {
      cell.relapses += 1;
    }
  }

  let maxValue = 0;
  let totalMatched = 0;
  let peakCell: HeatmapCell | null = null;

  for (const cell of cells) {
    cell.value =
      mode === 'urge' ? cell.urges : mode === 'relapse' ? cell.relapses : cell.urges + cell.relapses;
    totalMatched += cell.value;
    if (cell.value > maxValue) {
      maxValue = cell.value;
      peakCell = cell;
    }
  }

  return { cells, maxValue, totalMatched, peakCell };
}
