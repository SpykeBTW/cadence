import { describe, expect, it } from 'vitest';
import {
  computeAnalyticsSummary,
  computeConversionByCategory,
  computeFrequencyTrend,
  computeStateTrend,
  computeWeekdayHourHeatmap,
  resolveWeekdayHourInTz,
} from './analytics';
import { computeStreaks, formatDurationCompact } from './streaks';
import {
  DAY_MS,
  HOUR_MS,
  getEntryDisplayLabel,
  isPornFreeMasturbation,
  isPornRelapse,
  type EntryType,
  type LogEntry,
  type Tag,
  type TagCategory,
} from './types';
import { uuidv7 } from './uuidv7';

describe('uuidv7', () => {
  it('generates monotonic RFC 9562 v7 UUIDs even within the same millisecond', () => {
    const fixedTs = 1_760_000_000_000;
    const ids = Array.from({ length: 20 }, () => uuidv7(fixedTs));
    for (let i = 0; i < ids.length; i++) {
      expect(ids[i]).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      if (i > 0) {
        expect(ids[i] > ids[i - 1]).toBe(true);
      }
    }
  });
});

describe('entry helpers', () => {
  it('derives porn relapse, porn-free masturbation, and display labels accurately', () => {
    expect(isPornRelapse({ watchedPorn: true })).toBe(true);
    expect(isPornRelapse({ watchedPorn: false })).toBe(false);
    expect(isPornRelapse({ watchedPorn: null })).toBe(false);

    expect(
      isPornFreeMasturbation({ entryType: 'solo', watchedPorn: false, masturbated: true }),
    ).toBe(true);
    expect(
      isPornFreeMasturbation({ entryType: 'solo', watchedPorn: true, masturbated: true }),
    ).toBe(false);

    expect(
      getEntryDisplayLabel({ entryType: 'solo', watchedPorn: true, masturbated: false }),
    ).toBe('Watched porn');
    expect(
      getEntryDisplayLabel({ entryType: 'solo', watchedPorn: true, masturbated: true }),
    ).toBe('Porn + Masturbation');
    expect(
      getEntryDisplayLabel({ entryType: 'solo', watchedPorn: true, masturbated: null }),
    ).toBe('Porn relapse');
    expect(
      getEntryDisplayLabel({ entryType: 'solo', watchedPorn: false, masturbated: true }),
    ).toBe('Masturbation');
    expect(
      getEntryDisplayLabel({ entryType: 'check_in', watchedPorn: null, masturbated: null }),
    ).toBe('Check-in');
  });
});

describe('computeStreaks', () => {
  const base = 1_760_000_000_000;

  it('derives current and longest streaks cleanly with no relapses', () => {
    const stats = computeStreaks(base, [], base + 5 * DAY_MS + 3 * HOUR_MS);
    expect(stats.currentMs).toBe(5 * DAY_MS + 3 * HOUR_MS);
    expect(stats.longestMs).toBe(5 * DAY_MS + 3 * HOUR_MS);
    expect(stats.relapseCount).toBe(0);
    expect(formatDurationCompact(stats.currentMs)).toBe('5d 3h 0m');
  });

  it('resets only on watchedPorn === true and ignores context events, tombstones, and pre-baseline entries', () => {
    const now = base + 20 * DAY_MS;
    const entries = [
      // Before startedAt -> ignored
      { watchedPorn: true, occurredAt: base - 2 * DAY_MS, deletedAt: null },
      // Soft-deleted -> ignored
      { watchedPorn: true, occurredAt: base + 18 * DAY_MS, deletedAt: now - 1000 },
      // Urge / sex / check-in / porn-free masturbation -> do not break streak
      { watchedPorn: null, occurredAt: base + 15 * DAY_MS, deletedAt: null },
      { watchedPorn: false, occurredAt: base + 16 * DAY_MS, deletedAt: null },
      // Valid porn relapse at day 12 -> longest is 12d, current is 8d
      { watchedPorn: true, occurredAt: base + 12 * DAY_MS, deletedAt: null },
    ];

    const stats = computeStreaks(base, entries, now);
    expect(stats.relapseCount).toBe(1);
    expect(stats.longestMs).toBe(12 * DAY_MS);
    expect(stats.currentMs).toBe(8 * DAY_MS);
  });

  it('ignores relapses occurring after nowMs', () => {
    const now = base + 10 * DAY_MS;
    const entries = [
      { watchedPorn: true, occurredAt: base + 4 * DAY_MS, deletedAt: null },
      { watchedPorn: true, occurredAt: base + 15 * DAY_MS, deletedAt: null },
    ];

    const stats = computeStreaks(base, entries, now);
    expect(stats.relapseCount).toBe(1);
    expect(stats.currentMs).toBe(6 * DAY_MS);
    expect(stats.longestMs).toBe(6 * DAY_MS);
  });
});

describe('analytics', () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const startedAt = now - 20 * DAY_MS;

  const categories: TagCategory[] = [
    {
      id: 'c1',
      name: 'Mood',
      sortOrder: 0,
      createdAt: now,
      clientUpdatedAt: now,
      deletedAt: null,
      serverSeq: null,
    },
  ];

  const tags: Tag[] = [
    {
      id: 't1',
      categoryId: 'c1',
      label: 'Stressed',
      color: null,
      createdAt: now,
      clientUpdatedAt: now,
      deletedAt: null,
      serverSeq: null,
    },
    {
      id: 't2',
      categoryId: 'c1',
      label: 'Old Tag',
      color: null,
      createdAt: now,
      clientUpdatedAt: now,
      deletedAt: now - 1000, // soft-deleted, still preserved in historical charts
      serverSeq: null,
    },
  ];

  const mkEntry = (
    id: string,
    entryType: EntryType,
    daysAgo: number,
    tagIds: string[],
    overrides: Partial<LogEntry> = {},
  ): LogEntry => ({
    id,
    entryType,
    occurredAt: now - daysAgo * DAY_MS,
    occurredTz: 'UTC',
    urgeTarget: null,
    watchedPorn: null,
    masturbated: null,
    orgasmed: null,
    durationMinutes: null,
    energy: null,
    horniness: null,
    tagIds,
    thoughts: null,
    isComplete: 1,
    createdAt: now - daysAgo * DAY_MS,
    clientUpdatedAt: now - daysAgo * DAY_MS,
    deletedAt: null,
    serverSeq: null,
    ...overrides,
  });

  it('computes bounded relapses / (urges + relapses), preserves soft-deleted tags, and excludes context events', () => {
    const entries: LogEntry[] = [
      mkEntry('e1', 'urge', 5, ['t1']),
      mkEntry('e2', 'urge', 4, ['t1']),
      mkEntry('e3', 'urge', 3, ['t1']),
      mkEntry('e4', 'solo', 2, ['t1'], { watchedPorn: true, masturbated: true }),
      // Porn-free masturbation, sex, and check-in must NOT affect conversion rate
      mkEntry('ctx1', 'solo', 2, ['t1'], { watchedPorn: false, masturbated: true }),
      mkEntry('ctx2', 'sex', 2, ['t1'], { horniness: 5, orgasmed: true }),
      mkEntry('ctx3', 'check_in', 2, ['t1'], { energy: 4, horniness: 2 }),
      // Tag t2 has 0 urges and 1 watched-porn-only relapse -> 100% & low sample
      mkEntry('e5', 'solo', 1, ['t2'], { watchedPorn: true, masturbated: false }),
    ];

    const groups = computeConversionByCategory(entries, categories, tags);
    expect(groups).toHaveLength(1);
    const [rowT1, rowT2] = groups[0].rows;
    expect(rowT1.label).toBe('Stressed');
    expect(rowT1.conversionRate).toBeCloseTo(0.25);
    expect(rowT1.isLowSample).toBe(false);

    expect(rowT2.label).toBe('Old Tag');
    expect(rowT2.isDeleted).toBe(true);
    expect(rowT2.conversionRate).toBe(1);
    expect(rowT2.isLowSample).toBe(true);

    const summary = computeAnalyticsSummary(entries);
    expect(summary.totalUrges).toBe(3);
    expect(summary.totalRelapses).toBe(2);
    expect(summary.pornWatchOnlyCount).toBe(1);
    expect(summary.pornMasturbationCount).toBe(1);
    expect(summary.pornFreeMasturbationCount).toBe(1);
    expect(summary.totalSex).toBe(1);
    expect(summary.sexOrgasmCount).toBe(1);
    expect(summary.avgSexEnjoyment).toBe(5);
    expect(summary.totalCheckIns).toBe(1);
    expect(summary.avgEnergy).toBe(4);
    expect(summary.avgBaselineHorniness).toBe(2);
  });

  it('excludes soft-deleted and context entries from 7d rolling average', () => {
    const entries: LogEntry[] = [
      mkEntry('e1', 'urge', 1, ['t1']),
      mkEntry('e2', 'solo', 1, ['t1'], { watchedPorn: true, masturbated: true }),
      mkEntry('e3', 'urge', 0, ['t1']),
      mkEntry('ctx1', 'solo', 0, ['t1'], { watchedPorn: false, masturbated: true }),
      mkEntry('ctx2', 'sex', 0, ['t1'], { horniness: 4 }),
      mkEntry('deleted', 'solo', 0, ['t1'], { watchedPorn: true, deletedAt: now - 500 }),
    ];

    const points = computeFrequencyTrend(startedAt, entries, '30d', now, 'UTC');
    expect(points).toHaveLength(30);
    const last = points[points.length - 1];
    expect(last.urges).toBe(1);
    expect(last.relapses).toBe(0);
    expect(last.pornFreeMasturbation).toBe(1);
    expect(last.sex).toBe(1);
    expect(last.rollingAvg7d).toBeCloseTo(3 / 7, 2);
  });

  it('computes daily energy/horniness trend separating sex enjoyment from baseline horniness', () => {
    const entries: LogEntry[] = [
      mkEntry('s1', 'check_in', 1, [], { energy: 2, horniness: 4 }),
      mkEntry('s2', 'urge', 1, [], { energy: 4, horniness: 2 }),
      mkEntry('s3', 'sex', 1, [], { horniness: 5 }),
      mkEntry('s4', 'check_in', 0, [], { energy: 5 }),
    ];

    const trend = computeStateTrend(startedAt, entries, '30d', now, 'UTC');
    expect(trend).toHaveLength(2);
    expect(trend[0].avgEnergy).toBe(3);
    expect(trend[0].avgHorniness).toBe(3);
    expect(trend[0].avgSexEnjoyment).toBe(5);
    expect(trend[1].avgEnergy).toBe(5);
    expect(trend[1].avgHorniness).toBeNull();
    expect(trend[1].avgSexEnjoyment).toBeNull();
  });

  it('resolves 7x24 heatmap cells in each entry stored IANA timezone and ignores context entries', () => {
    const monUtc0130 = Date.UTC(2026, 11, 14, 1, 30, 0);
    expect(resolveWeekdayHourInTz(monUtc0130, 'UTC')).toEqual({ dayIndex: 0, hour: 1 });
    expect(resolveWeekdayHourInTz(monUtc0130, 'America/New_York')).toEqual({
      dayIndex: 6,
      hour: 20,
    });
    expect(resolveWeekdayHourInTz(monUtc0130, 'Asia/Tokyo')).toEqual({ dayIndex: 0, hour: 10 });

    const summerUtc = Date.UTC(2026, 6, 6, 1, 30, 0);
    expect(resolveWeekdayHourInTz(summerUtc, 'America/New_York')).toEqual({
      dayIndex: 6,
      hour: 21,
    });

    const entries: LogEntry[] = [
      mkEntry('h1', 'urge', 0, [], { occurredAt: monUtc0130, occurredTz: 'UTC' }),
      mkEntry('h2', 'solo', 0, [], {
        occurredAt: monUtc0130,
        occurredTz: 'America/New_York',
        watchedPorn: true,
        masturbated: false,
      }),
      mkEntry('h3', 'solo', 0, [], {
        occurredAt: monUtc0130,
        occurredTz: 'Asia/Tokyo',
        watchedPorn: true,
        deletedAt: now - 10,
      }),
      mkEntry('ctx', 'sex', 0, [], {
        occurredAt: monUtc0130,
        occurredTz: 'Asia/Tokyo',
        horniness: 5,
      }),
    ];

    const allMap = computeWeekdayHourHeatmap(entries, 'all');
    expect(allMap.cells).toHaveLength(168);
    expect(allMap.totalMatched).toBe(2);
    expect(allMap.cells[0 * 24 + 1].urges).toBe(1);
    expect(allMap.cells[6 * 24 + 20].relapses).toBe(1);
    expect(allMap.cells[0 * 24 + 10].value).toBe(0);

    const urgeOnly = computeWeekdayHourHeatmap(entries, 'urge');
    expect(urgeOnly.totalMatched).toBe(1);
    expect(urgeOnly.peakCell).toMatchObject({ dayIndex: 0, hour: 1, value: 1 });

    const relapseOnly = computeWeekdayHourHeatmap(entries, 'relapse');
    expect(relapseOnly.totalMatched).toBe(1);
    expect(relapseOnly.peakCell).toMatchObject({ dayIndex: 6, hour: 20, value: 1 });
  });
});
