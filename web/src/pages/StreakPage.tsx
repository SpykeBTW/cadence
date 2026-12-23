import { Show, createMemo } from 'solid-js';
import { computeStreaks, formatDurationCompact } from '../domain/streaks';
import { formatDateShort } from '../domain/time';
import { DAY_MS, isPornRelapse, type LogEntry, type TrackerConfig } from '../domain/types';
import { IconBarChart, IconEdit, IconInbox } from '../components/Icons';

export interface StreakPageProps {
  config: TrackerConfig | null;
  entries: LogEntry[];
  incompleteCount: number;
  nowMs: number;
  onEditBaseline: () => void;
  onQuickUrge: () => void;
  onQuickRelapse: (currentStreakMs: number) => void;
  onQuickContext: (preset: 'check_in' | 'masturbation' | 'sex') => void;
  onOpenAnalytics: () => void;
  onOpenInbox: () => void;
}

export function StreakPage(props: StreakPageProps) {
  const startedAt = () => props.config?.startedAt ?? props.nowMs;

  const activeEntries = createMemo(() =>
    props.entries.filter((e) => e.deletedAt === null),
  );

  const streak = createMemo(() =>
    computeStreaks(startedAt(), activeEntries(), props.nowMs),
  );

  const recent7d = createMemo(() => {
    const cutoff = props.nowMs - 7 * DAY_MS;
    let urges = 0;
    let relapses = 0;
    for (const e of activeEntries()) {
      if (e.occurredAt < cutoff) continue;
      if (e.entryType === 'urge') urges += 1;
      else if (isPornRelapse(e)) relapses += 1;
    }
    return { urges, relapses };
  });

  return (
    <section class="space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">Porn-free streak</h1>
          <p class="mt-1 text-sm text-ink-muted">
            Started <span class="font-medium text-ink">{formatDateShort(startedAt())}</span> · Tap{' '}
            <span class="font-medium text-ink">Log Urge</span> for instant 1-tap capture.
          </p>
        </div>

        <button
          type="button"
          id="edit-baseline-btn"
          onClick={props.onEditBaseline}
          class="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-border-strong"
        >
          <IconEdit size={14} />
          Edit baseline
        </button>
      </div>

      {/* Hero Streak Card */}
      <article class="cadence-card rounded-2xl p-6 sm:p-8">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Current porn-free streak
            </p>
            <p class="mt-2 font-mono text-4xl font-semibold tracking-tight text-ink tabular-nums sm:text-5xl">
              {formatDurationCompact(streak().currentMs)}
            </p>
          </div>

          <button
            type="button"
            onClick={props.onOpenAnalytics}
            class="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:border-border-strong hover:text-ink"
          >
            <IconBarChart size={14} />
            Analytics
          </button>
        </div>

        <div class="mt-7 grid grid-cols-3 gap-4 border-t border-border/70 pt-5">
          <div>
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Longest streak
            </p>
            <p class="mt-1 font-mono text-base font-semibold text-accent tabular-nums sm:text-lg">
              {formatDurationCompact(streak().longestMs)}
            </p>
          </div>
          <div>
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Last 7d urges
            </p>
            <p class="mt-1 font-mono text-base font-semibold text-urge tabular-nums sm:text-lg">
              {recent7d().urges}
            </p>
          </div>
          <div>
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Last 7d relapses
            </p>
            <p class="mt-1 font-mono text-base font-semibold text-relapse tabular-nums sm:text-lg">
              {recent7d().relapses}
            </p>
          </div>
        </div>

        <div class="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            id="quick-urge-btn"
            onClick={props.onQuickUrge}
            class="rounded-xl border border-urge/25 bg-urge-soft/80 px-4 py-3 text-sm font-semibold text-urge transition hover:bg-urge-soft active:scale-[0.99]"
          >
            Log Urge
          </button>
          <button
            type="button"
            id="quick-relapse-btn"
            onClick={() => props.onQuickRelapse(streak().currentMs)}
            class="rounded-xl border border-relapse/25 bg-relapse-soft/70 px-4 py-3 text-sm font-semibold text-relapse transition hover:bg-relapse-soft active:scale-[0.99]"
          >
            Log Porn
          </button>
        </div>

        <div class="mt-3 grid grid-cols-3 gap-2">
          <button
            type="button"
            id="quick-checkin-btn"
            onClick={() => props.onQuickContext('check_in')}
            class="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium text-ink-muted transition hover:border-checkin/40 hover:bg-checkin-soft/60 hover:text-checkin"
          >
            Check-in
          </button>
          <button
            type="button"
            id="quick-masturbation-btn"
            onClick={() => props.onQuickContext('masturbation')}
            class="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium text-ink-muted transition hover:border-solo/40 hover:bg-solo-soft/60 hover:text-solo"
          >
            Masturbation
          </button>
          <button
            type="button"
            id="quick-sex-btn"
            onClick={() => props.onQuickContext('sex')}
            class="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium text-ink-muted transition hover:border-sex/40 hover:bg-sex-soft/60 hover:text-sex"
          >
            Sex
          </button>
        </div>
      </article>

      {/* Personal Reminder Card */}
      <Show
        when={props.config?.reminderNote}
        fallback={
          <button
            type="button"
            onClick={props.onEditBaseline}
            class="flex w-full items-center justify-between rounded-2xl border border-dashed border-border bg-surface/50 px-5 py-4 text-left text-xs text-ink-faint transition hover:border-border-strong hover:text-ink-muted"
          >
            <span>Add a personal reminder for tough moments</span>
            <span class="font-medium text-accent">Add note</span>
          </button>
        }
      >
        {(note) => (
          <article class="cadence-card rounded-2xl p-5">
            <div class="flex items-start justify-between gap-3">
              <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
                Why I'm staying porn-free
              </p>
              <button
                type="button"
                onClick={props.onEditBaseline}
                class="text-xs font-medium text-ink-faint transition hover:text-ink"
              >
                Edit
              </button>
            </div>
            <p class="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-muted">{note()}</p>
          </article>
        )}
      </Show>

      {/* Subtle Incomplete Inbox Shortcut */}
      <Show when={props.incompleteCount > 0}>
        <button
          type="button"
          onClick={props.onOpenInbox}
          class="cadence-card flex w-full items-center justify-between gap-4 rounded-2xl px-5 py-4 text-left transition hover:border-border-strong"
        >
          <div class="flex items-center gap-3">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-urge-soft text-urge">
              <IconInbox size={17} />
            </div>
            <div>
              <p class="text-sm font-semibold text-ink">
                {props.incompleteCount} incomplete{' '}
                {props.incompleteCount === 1 ? 'entry' : 'entries'} in Inbox
              </p>
              <p class="text-xs text-ink-muted">
                Add optional tags, ratings, or notes whenever you're ready.
              </p>
            </div>
          </div>
          <span class="shrink-0 text-xs font-semibold text-accent">Review</span>
        </button>
      </Show>
    </section>
  );
}
