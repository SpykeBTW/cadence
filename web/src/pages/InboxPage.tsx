import { For, Show, createMemo } from 'solid-js';
import { markLogEntryComplete, softDeleteLogEntry } from '../db/repository';
import { formatEntryTimestamp, formatRelativeTime } from '../domain/time';
import {
  URGE_TARGET_LABELS,
  getEntryDisplayLabel,
  isPornRelapse,
  type LogEntry,
} from '../domain/types';

function inboxBadgeClass(entry: LogEntry): string {
  if (isPornRelapse(entry)) return 'bg-relapse-soft text-relapse';
  switch (entry.entryType) {
    case 'urge':
      return 'bg-urge-soft text-urge';
    case 'solo':
      return 'bg-solo-soft text-solo';
    case 'sex':
      return 'bg-sex-soft text-sex';
    case 'check_in':
      return 'bg-checkin-soft text-checkin';
  }
}
import { IconCheck, IconEdit, IconInbox, IconTrash } from '../components/Icons';
import { useToast } from '../components/ToastContext';

export interface InboxPageProps {
  entries: LogEntry[];
  nowMs: number;
  onEditEntry: (entry: LogEntry) => void;
}

export function InboxPage(props: InboxPageProps) {
  const toast = useToast();

  const incompleteEntries = createMemo(() =>
    props.entries
      .filter((e) => e.deletedAt === null && e.isComplete === 0)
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
          Quick-logged entries waiting for optional tags, details, or reflection.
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
              Every logged entry has been reviewed. Quick-logs captured from the Streak screen will
              land here automatically.
            </p>
          </div>
        }
      >
        <div class="space-y-3">
          <For each={incompleteEntries()}>
            {(entry) => (
              <article class="cadence-card flex flex-col justify-between gap-4 rounded-2xl p-4 sm:flex-row sm:items-center">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${inboxBadgeClass(entry)}`}
                    >
                      {getEntryDisplayLabel(entry)}
                    </span>
                    <Show when={entry.entryType === 'urge' && entry.urgeTarget}>
                      {(target) => (
                        <span class="rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-[11px] text-ink-muted">
                          {URGE_TARGET_LABELS[target()]}
                        </span>
                      )}
                    </Show>
                    <Show when={entry.orgasmed === true}>
                      <span class="rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-[11px] text-ink-muted">
                        Orgasm
                      </span>
                    </Show>
                    <Show when={entry.durationMinutes !== null}>
                      <span class="rounded-md border border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                        {entry.durationMinutes}m
                      </span>
                    </Show>
                    <span class="font-mono text-xs text-ink-muted tabular-nums">
                      {formatEntryTimestamp(entry.occurredAt, entry.occurredTz)}
                    </span>
                  </div>
                  <p class="mt-1.5 font-mono text-xs text-ink-faint tabular-nums">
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
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
