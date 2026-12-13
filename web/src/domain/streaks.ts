import { DAY_MS, HOUR_MS, MINUTE_MS, type Habit, type LogEntry } from './types';

export interface StreakStats {
  currentMs: number;
  longestMs: number;
  lastRelapseAt: number | null;
  relapseCount: number;
  isFrozen: boolean;
  effectiveEndAt: number;
}

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/**
 * Pure event-sourced streak derivation (Spec §2.1):
 * - Exact elapsed duration in UTC ms.
 * - Archived habits freeze at `habit.archivedAt`.
 * - Relapses with `occurredAt < habit.startedAt` are ignored.
 * - Soft-deleted entries are ignored.
 */
export function computeHabitStreaks(
  habit: Pick<Habit, 'startedAt' | 'archivedAt'>,
  entries: ReadonlyArray<Pick<LogEntry, 'entryType' | 'occurredAt' | 'deletedAt'>>,
  nowMs: number = Date.now(),
): StreakStats {
  const isFrozen = habit.archivedAt !== null;
  const effectiveEndAt = habit.archivedAt !== null ? habit.archivedAt : nowMs;

  if (effectiveEndAt <= habit.startedAt) {
    return {
      currentMs: 0,
      longestMs: 0,
      lastRelapseAt: null,
      relapseCount: 0,
      isFrozen,
      effectiveEndAt,
    };
  }

  const relapses = entries
    .filter(
      (e) =>
        e.deletedAt === null &&
        e.entryType === 'relapse' &&
        e.occurredAt >= habit.startedAt &&
        e.occurredAt <= effectiveEndAt,
    )
    .map((e) => e.occurredAt)
    .sort((a, b) => a - b);

  if (relapses.length === 0) {
    const duration = effectiveEndAt - habit.startedAt;
    return {
      currentMs: duration,
      longestMs: duration,
      lastRelapseAt: null,
      relapseCount: 0,
      isFrozen,
      effectiveEndAt,
    };
  }

  let longestMs = 0;
  let prev = habit.startedAt;
  for (const r of relapses) {
    const seg = r - prev;
    if (seg > longestMs) longestMs = seg;
    prev = r;
  }

  const currentMs = Math.max(0, effectiveEndAt - relapses[relapses.length - 1]);
  if (currentMs > longestMs) longestMs = currentMs;

  return {
    currentMs,
    longestMs,
    lastRelapseAt: relapses[relapses.length - 1],
    relapseCount: relapses.length,
    isFrozen,
    effectiveEndAt,
  };
}

export function splitDuration(ms: number): DurationParts {
  const clamped = Math.max(0, Math.floor(ms));
  const days = Math.floor(clamped / DAY_MS);
  const hours = Math.floor((clamped % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((clamped % HOUR_MS) / MINUTE_MS);
  const seconds = Math.floor((clamped % MINUTE_MS) / 1000);
  return { days, hours, minutes, seconds };
}

export function formatDurationCompact(ms: number): string {
  const { days, hours, minutes, seconds } = splitDuration(ms);
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatDurationLong(ms: number): string {
  const { days, hours, minutes } = splitDuration(ms);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);
  return parts.join(' ');
}
