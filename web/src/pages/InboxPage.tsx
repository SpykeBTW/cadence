import { For, Show, createMemo } from 'solid-js';
import { markLogEntryComplete, softDeleteLogEntry } from '../db/repository';
import { formatEntryTimestamp, formatRelativeTime } from '../domain/time';
import type { Habit, LogEntry } from '../domain/types';
import { IconCheck, IconEdit, IconInbox, IconTrash } from '../components/Icons';
import { useToast } from '../components/ToastContext';

export interface InboxPageProps {
  habits: Habit[];
  entries: LogEntry[];
  nowMs: number;
  onEditEntry: (entry: LogEntry) => void;
}

export function InboxPage(props: InboxPageProps) {
  const toast = useToast();

  const habitMap = createMemo(() => {
    const map = new Map<string, Habit>();
    for (const h of props.habits) {
      if (h.deletedAt === null) map.set(h.id, h);
    }
    return map;
  });

  const incompleteEntries = createMemo(() =>
    props.entries
      .filter(
        (e) =>
          e.deletedAt === null &&
          e.isComplete === 0 &&
          habitMap().has(e.habitId),
      )
      .sort((a, b) => b.occurredAt - a.occurredAt),
  );

  const handleMarkComplete = async (entry: LogEntry) => {
    await markLogEntryComplete(entry.id);
    toast.push({ message: 'Marked complete' });
  };

  const handleDelete = async (entry: LogEntry) => {
    await softDeleteLogEntry(entry.id);
    toast.push({ message: 'Entry removed' });
  };

  return (
    <section class="space-y-6">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight text-ink">Incomplete logs</h1>
        <p class="mt-1 text-sm text-ink-muted">
          Quick-logged urges and relapses waiting for optional tags, intensity, or reflection.
        </p>
      </div>

      <Show
        when={incompleteEntries().length > 0}
        fallback={
          <div class="cadence-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center">
            <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
              <IconInbox size={22} />
            </div>
            <h2 class="mt-4 text-base font-semibold text-ink">Inbox clear</h2>
            <p class="mt-1.5 max-w-sm text-sm text-ink-muted">
              Every logged entry has been reviewed. Quick-logs captured from the Streaks screen will
              land here automatically.
            </p>
          </div>
        }
      >
        <div class="space-y-3">
          <For each={incompleteEntries()}>
            {(entry) => {
              const habit = () => habitMap().get(entry.habitId);
              return (
                <article class="cadence-card flex flex-col justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-center">
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span
                        class="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ 'background-color': habit()?.color ?? '#94a3b8' }}
                      />
                      <span class="font-medium text-ink">{habit()?.name ?? 'Unknown habit'}</span>
                      <span
                        class={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${
                          entry.entryType === 'urge'
                            ? 'bg-urge-soft text-urge'
                            : 'bg-relapse-soft text-relapse'
                        }`}
                      >
                        {entry.entryType}
                      </span>
                    </div>
                    <p class="mt-1.5 font-mono text-xs text-ink-muted tabular-nums">
                      {formatEntryTimestamp(entry.occurredAt, entry.occurredTz)} ·{' '}
                      {formatRelativeTime(entry.occurredAt, props.nowMs)} · {entry.occurredTz}
                    </p>
                  </div>

                  <div class="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => props.onEditEntry(entry)}
                      class="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-on-accent transition hover:brightness-105"
                    >
                      <IconEdit size={14} />
                      Add details
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMarkComplete(entry)}
                      class="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-medium text-ink-muted transition hover:bg-surface-raised hover:text-ink"
                    >
                      <IconCheck size={14} />
                      Mark complete
                    </button>
                    <button
                      type="button"
                      title="Delete entry"
                      aria-label="Delete entry"
                      onClick={() => handleDelete(entry)}
                      class="rounded-xl p-2 text-ink-faint transition hover:bg-relapse-soft hover:text-relapse"
                    >
                      <IconTrash size={15} />
                    </button>
                  </div>
                </article>
              );
            }}
          </For>
        </div>
      </Show>
    </section>
  );
}
