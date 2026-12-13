import { describe, expect, it } from 'vitest';
import { computeConversionByCategory, computeFrequencyTrend } from './analytics';
import { computeHabitStreaks, formatDurationCompact } from './streaks';
import { DAY_MS, HOUR_MS, type Habit, type LogEntry, type Tag, type TagCategory } from './types';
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

describe('computeHabitStreaks', () => {
  const base = 1_760_000_000_000;

  it('derives current and longest streaks cleanly with no relapses', () => {
    const stats = computeHabitStreaks(
      { startedAt: base, archivedAt: null },
      [],
      base + 5 * DAY_MS + 3 * HOUR_MS,
    );
    expect(stats.currentMs).toBe(5 * DAY_MS + 3 * HOUR_MS);
    expect(stats.longestMs).toBe(5 * DAY_MS + 3 * HOUR_MS);
    expect(stats.relapseCount).toBe(0);
    expect(stats.isFrozen).toBe(false);
    expect(formatDurationCompact(stats.currentMs)).toBe('5d 3h 0m');
  });

  it('ignores urges, soft-deleted relapses, and relapses before startedAt', () => {
    const now = base + 20 * DAY_MS;
    const entries = [
      // Before startedAt -> ignored
      { entryType: 'relapse' as const, occurredAt: base - 2 * DAY_MS, deletedAt: null },
      // Soft-deleted -> ignored
      { entryType: 'relapse' as const, occurredAt: base + 18 * DAY_MS, deletedAt: now - 1000 },
      // Urge -> does not break streak
      { entryType: 'urge' as const, occurredAt: base + 15 * DAY_MS, deletedAt: null },
      // Valid relapse at day 12 -> longest is 12d, current is 8d
      { entryType: 'relapse' as const, occurredAt: base + 12 * DAY_MS, deletedAt: null },
    ];

    const stats = computeHabitStreaks({ startedAt: base, archivedAt: null }, entries, now);
    expect(stats.relapseCount).toBe(1);
    expect(stats.longestMs).toBe(12 * DAY_MS);
    expect(stats.currentMs).toBe(8 * DAY_MS);
  });

  it('freezes current streak at archivedAt when a habit is archived', () => {
    const archivedAt = base + 10 * DAY_MS;
    const now = base + 30 * DAY_MS;
    const entries = [
      { entryType: 'relapse' as const, occurredAt: base + 4 * DAY_MS, deletedAt: null },
    ];

    const stats = computeHabitStreaks({ startedAt: base, archivedAt }, entries, now);
    expect(stats.isFrozen).toBe(true);
    expect(stats.currentMs).toBe(6 * DAY_MS);
    expect(stats.longestMs).toBe(6 * DAY_MS);
  });
});

describe('analytics', () => {
  const now = Date.UTC(2026, 11, 12, 12, 0, 0);
  const habit: Habit = {
    id: 'h1',
    name: 'Late-night scrolling',
    description: null,
    color: '#2dd4bf',
    startedAt: now - 20 * DAY_MS,
    archivedAt: null,
    createdAt: now - 20 * DAY_MS,
    clientUpdatedAt: now - 20 * DAY_MS,
    deletedAt: null,
    serverSeq: null,
  };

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
    entryType: 'urge' | 'relapse',
    daysAgo: number,
    tagIds: string[],
    habitId = 'h1',
  ): LogEntry => ({
    id,
    habitId,
    entryType,
    occurredAt: now - daysAgo * DAY_MS,
    occurredTz: 'UTC',
    intensity: 3,
    tagIds,
    thoughts: null,
    isComplete: 1,
    createdAt: now - daysAgo * DAY_MS,
    clientUpdatedAt: now - daysAgo * DAY_MS,
    deletedAt: null,
    serverSeq: null,
  });

  it('computes bounded relapses / (urges + relapses) and preserves soft-deleted tags', () => {
    const entries: LogEntry[] = [
      mkEntry('e1', 'urge', 5, ['t1']),
      mkEntry('e2', 'urge', 4, ['t1']),
      mkEntry('e3', 'urge', 3, ['t1']),
      mkEntry('e4', 'relapse', 2, ['t1']),
      // Tag t2 has 0 urges and 1 relapse -> 100% (no divide by zero) & low sample
      mkEntry('e5', 'relapse', 1, ['t2']),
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
  });

  it('scopes frequency trend strictly to one habit and computes 7d rolling average', () => {
    const entries: LogEntry[] = [
      mkEntry('e1', 'urge', 1, ['t1'], 'h1'),
      mkEntry('e2', 'relapse', 1, ['t1'], 'h1'),
      mkEntry('e3', 'urge', 0, ['t1'], 'h1'),
      mkEntry('other', 'relapse', 0, ['t1'], 'h2'), // different habit -> excluded
    ];

    const points = computeFrequencyTrend(habit, entries, '30d', now, 'UTC');
    expect(points).toHaveLength(30);
    const last = points[points.length - 1];
    expect(last.urges).toBe(1);
    expect(last.relapses).toBe(0);
    expect(last.rollingAvg7d).toBeCloseTo(3 / 7, 2);
  });
});
