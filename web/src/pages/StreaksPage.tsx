import { For, Show, createMemo, createSignal } from 'solid-js';
import { computeHabitStreaks, formatDurationCompact } from '../domain/streaks';
import { DAY_MS, type Habit, type LogEntry } from '../domain/types';
import { IconArchive, IconBarChart, IconEdit, IconPlus } from '../components/Icons';

export interface StreaksPageProps {
  habits: Habit[];
  entries: LogEntry[];
  nowMs: number;
  onAddHabit: () => void;
  onEditHabit: (habit: Habit) => void;
  onQuickUrge: (habit: Habit) => void;
  onQuickRelapse: (habit: Habit, currentStreakMs: number) => void;
  onOpenAnalytics: (habitId: string) => void;
}

export function StreaksPage(props: StreaksPageProps) {
  const [showArchived, setShowArchived] = createSignal(false);

  const visibleHabits = createMemo(() =>
    props.habits.filter((h) => h.deletedAt === null),
  );

  const activeHabits = createMemo(() =>
    visibleHabits()
      .filter((h) => h.archivedAt === null)
      .sort((a, b) => a.createdAt - b.createdAt),
  );

  const archivedHabits = createMemo(() =>
    visibleHabits()
      .filter((h) => h.archivedAt !== null)
      .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0)),
  );

  const entriesByHabit = createMemo(() => {
    const map = new Map<string, LogEntry[]>();
    for (const e of props.entries) {
      if (e.deletedAt !== null) continue;
      const list = map.get(e.habitId) ?? [];
      list.push(e);
      map.set(e.habitId, list);
    }
    return map;
  });

  const renderHabitCard = (habit: Habit) => {
    const habitEntries = () => entriesByHabit().get(habit.id) ?? [];
    const streak = createMemo(() =>
      computeHabitStreaks(habit, habitEntries(), props.nowMs),
    );
    const recent7d = createMemo(() => {
      const cutoff = props.nowMs - 7 * DAY_MS;
      let urges = 0;
      let relapses = 0;
      for (const e of habitEntries()) {
        if (e.occurredAt < cutoff) continue;
        if (e.entryType === 'urge') urges += 1;
        else relapses += 1;
      }
      return { urges, relapses };
    });

    const isArchived = () => habit.archivedAt !== null;

    return (
      <article class="cadence-card flex flex-col justify-between rounded-2xl p-5 transition hover:border-border-strong">
        <div>
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2.5">
                <span
                  class="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ 'background-color': habit.color }}
                />
                <h2 class="truncate text-base font-semibold tracking-tight text-ink">
                  {habit.name}
                </h2>
                <Show when={isArchived()}>
                  <span class="rounded-md border border-border bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-ink-faint uppercase">
                    Frozen
                  </span>
                </Show>
              </div>
              <Show when={habit.description}>
                <p class="mt-1 line-clamp-2 text-xs text-ink-muted">{habit.description}</p>
              </Show>
            </div>

            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                title="View analytics"
                aria-label={`Analytics for ${habit.name}`}
                onClick={() => props.onOpenAnalytics(habit.id)}
                class="rounded-lg p-1.5 text-ink-faint transition hover:bg-surface-raised hover:text-ink"
              >
                <IconBarChart size={16} />
              </button>
              <button
                type="button"
                title="Edit habit"
                aria-label={`Edit ${habit.name}`}
                onClick={() => props.onEditHabit(habit)}
                class="rounded-lg p-1.5 text-ink-faint transition hover:bg-surface-raised hover:text-ink"
              >
                <IconEdit size={16} />
              </button>
            </div>
          </div>

          <div class="mt-5 flex items-baseline justify-between gap-4">
            <div>
              <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
                {isArchived() ? 'Frozen streak' : 'Current streak'}
              </p>
              <p class="mt-1 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums sm:text-[28px]">
                {formatDurationCompact(streak().currentMs)}
              </p>
            </div>
            <div class="text-right">
              <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
                Longest
              </p>
              <p class="mt-1 font-mono text-sm font-medium text-ink-muted tabular-nums">
                {formatDurationCompact(streak().longestMs)}
              </p>
            </div>
          </div>

          <div class="mt-4 flex items-center gap-4 border-t border-border/70 pt-3 text-xs text-ink-muted">
            <span>
              Last 7d:{' '}
              <strong class="font-mono font-medium text-urge tabular-nums">
                {recent7d().urges}
              </strong>{' '}
              {recent7d().urges === 1 ? 'urge' : 'urges'}
            </span>
            <span class="text-border-strong">·</span>
            <span>
              <strong class="font-mono font-medium text-relapse tabular-nums">
                {recent7d().relapses}
              </strong>{' '}
              {recent7d().relapses === 1 ? 'relapse' : 'relapses'}
            </span>
          </div>
        </div>

        <Show when={!isArchived()}>
          <div class="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              id={`quick-urge-${habit.id}`}
              onClick={() => props.onQuickUrge(habit)}
              class="rounded-xl border border-urge/25 bg-urge-soft/80 px-3.5 py-2.5 text-xs font-semibold text-urge transition hover:bg-urge-soft active:scale-[0.99]"
            >
              Log Urge
            </button>
            <button
              type="button"
              id={`quick-relapse-${habit.id}`}
              onClick={() => props.onQuickRelapse(habit, streak().currentMs)}
              class="rounded-xl border border-relapse/25 bg-relapse-soft/70 px-3.5 py-2.5 text-xs font-semibold text-relapse transition hover:bg-relapse-soft active:scale-[0.99]"
            >
              Log Relapse
            </button>
          </div>
        </Show>
      </article>
    );
  };

  return (
    <section class="space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">Streaks</h1>
          <p class="mt-1 text-sm text-ink-muted">
            Tap <span class="font-medium text-ink">Log Urge</span> for instant 1-tap capture — add
            context later from your Inbox.
          </p>
        </div>

        <button
          type="button"
          id="new-habit-btn"
          onClick={props.onAddHabit}
          class="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-105"
        >
          <IconPlus size={16} />
          New habit
        </button>
      </div>

      <Show
        when={activeHabits().length > 0}
        fallback={
          <div class="cadence-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center">
            <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <IconPlus size={22} />
            </div>
            <h2 class="mt-4 text-base font-semibold text-ink">Start tracking your first habit</h2>
            <p class="mt-1.5 max-w-md text-sm text-ink-muted">
              Everything stays local in your browser until you connect a self-hosted server. Streaks
              are derived purely from events, so backfilling or fixing a log never drifts.
            </p>
            <button
              type="button"
              onClick={props.onAddHabit}
              class="mt-6 inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-on-accent transition hover:brightness-105"
            >
              <IconPlus size={16} />
              Create first habit
            </button>
          </div>
        }
      >
        <div class="grid gap-4 md:grid-cols-2">
          <For each={activeHabits()}>{(habit) => renderHabitCard(habit)}</For>
        </div>
      </Show>

      <Show when={archivedHabits().length > 0}>
        <div class="pt-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            class="inline-flex items-center gap-2 text-xs font-medium text-ink-muted transition hover:text-ink"
          >
            <IconArchive size={14} />
            {showArchived() ? 'Hide' : 'Show'} archived habits ({archivedHabits().length})
          </button>
          <Show when={showArchived()}>
            <div class="mt-3 grid gap-4 md:grid-cols-2">
              <For each={archivedHabits()}>{(habit) => renderHabitCard(habit)}</For>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  );
}
