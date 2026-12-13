import { For, Show, createMemo, createSignal } from 'solid-js';
import { softDeleteLogEntry } from '../db/repository';
import { formatEntryTimestamp } from '../domain/time';
import type { EntryType, Habit, LogEntry, Tag, TagCategory } from '../domain/types';
import { IconClock, IconEdit, IconPlus, IconTrash } from '../components/Icons';
import { useToast } from '../components/ToastContext';

export interface TimelinePageProps {
  habits: Habit[];
  categories: TagCategory[];
  tags: Tag[];
  entries: LogEntry[];
  onEditEntry: (entry: LogEntry) => void;
  onNewEntry: () => void;
}

export function TimelinePage(props: TimelinePageProps) {
  const toast = useToast();
  const [habitFilter, setHabitFilter] = createSignal<string>('all');
  const [typeFilter, setTypeFilter] = createSignal<'all' | EntryType>('all');
  const [query, setQuery] = createSignal('');

  const validHabits = createMemo(() =>
    props.habits.filter((h) => h.deletedAt === null),
  );
  const habitMap = createMemo(() => new Map(validHabits().map((h) => [h.id, h])));
  const tagMap = createMemo(() => new Map(props.tags.map((t) => [t.id, t])));
  const catMap = createMemo(() => new Map(props.categories.map((c) => [c.id, c])));

  const filteredEntries = createMemo(() => {
    const q = query().trim().toLowerCase();
    const hFilter = habitFilter();
    const tFilter = typeFilter();
    const hMap = habitMap();
    const tMap = tagMap();

    return props.entries
      .filter((e) => {
        if (e.deletedAt !== null) return false;
        if (!hMap.has(e.habitId)) return false;
        if (hFilter !== 'all' && e.habitId !== hFilter) return false;
        if (tFilter !== 'all' && e.entryType !== tFilter) return false;
        if (q) {
          const inThoughts = (e.thoughts ?? '').toLowerCase().includes(q);
          const inTags = e.tagIds.some((id) =>
            (tMap.get(id)?.label ?? '').toLowerCase().includes(q),
          );
          const inHabit = (hMap.get(e.habitId)?.name ?? '').toLowerCase().includes(q);
          if (!inThoughts && !inTags && !inHabit) return false;
        }
        return true;
      })
      .sort((a, b) => b.occurredAt - a.occurredAt);
  });

  const handleDelete = async (entry: LogEntry) => {
    await softDeleteLogEntry(entry.id);
    toast.push({ message: 'Entry deleted' });
  };

  return (
    <section class="space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">Timeline</h1>
          <p class="mt-1 text-sm text-ink-muted">
            Chronological log of all urges, relapses, tags, and reflections.
          </p>
        </div>

        <button
          type="button"
          onClick={props.onNewEntry}
          disabled={validHabits().length === 0}
          class="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-40"
        >
          <IconPlus size={16} />
          Log entry
        </button>
      </div>

      <div class="cadence-card grid gap-3 rounded-2xl p-3.5 sm:grid-cols-3">
        <select
          aria-label="Filter by habit"
          value={habitFilter()}
          onChange={(e) => setHabitFilter(e.currentTarget.value)}
          class="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs font-medium text-ink focus:border-accent focus:outline-none"
        >
          <option value="all">All habits</option>
          <For each={validHabits()}>
            {(h) => (
              <option value={h.id}>
                {h.name}
                {h.archivedAt ? ' (Archived)' : ''}
              </option>
            )}
          </For>
        </select>

        <div class="grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface-subtle p-1">
          <For each={['all', 'urge', 'relapse'] as const}>
            {(t) => (
              <button
                type="button"
                onClick={() => setTypeFilter(t)}
                class={`rounded-lg py-1 text-xs font-medium capitalize transition ${
                  typeFilter() === t
                    ? 'bg-surface-raised text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t === 'all' ? 'All' : `${t}s`}
              </button>
            )}
          </For>
        </div>

        <input
          type="search"
          placeholder="Search notes or tags..."
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          class="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
        />
      </div>

      <Show
        when={filteredEntries().length > 0}
        fallback={
          <div class="cadence-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center">
            <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-raised text-ink-muted">
              <IconClock size={22} />
            </div>
            <h2 class="mt-4 text-base font-semibold text-ink">No matching entries</h2>
            <p class="mt-1.5 max-w-sm text-sm text-ink-muted">
              Log an urge or relapse from Streaks or adjust your filters to see past entries here.
            </p>
          </div>
        }
      >
        <div class="space-y-3">
          <For each={filteredEntries()}>
            {(entry) => {
              const habit = () => habitMap().get(entry.habitId);
              const resolvedTags = () =>
                entry.tagIds
                  .map((id) => {
                    const tag = tagMap().get(id);
                    if (!tag) return null;
                    const cat = catMap().get(tag.categoryId);
                    return {
                      tag,
                      isMuted: tag.deletedAt !== null || !cat || cat.deletedAt !== null,
                    };
                  })
                  .filter((item): item is { tag: Tag; isMuted: boolean } => item !== null);

              return (
                <article class="cadence-card rounded-2xl p-4 transition hover:border-border-strong">
                  <div class="flex items-start justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-2">
                      <span
                        class="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ 'background-color': habit()?.color ?? '#94a3b8' }}
                      />
                      <span class="text-sm font-semibold text-ink">{habit()?.name}</span>
                      <span
                        class={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${
                          entry.entryType === 'urge'
                            ? 'bg-urge-soft text-urge'
                            : 'bg-relapse-soft text-relapse'
                        }`}
                      >
                        {entry.entryType}
                      </span>
                      <Show when={entry.intensity !== null}>
                        <span class="rounded-md border border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                          Intensity {entry.intensity}/5
                        </span>
                      </Show>
                      <Show when={entry.isComplete === 0}>
                        <span class="rounded-md border border-urge/30 bg-urge-soft/50 px-2 py-0.5 text-[10px] font-medium text-urge">
                          Incomplete
                        </span>
                      </Show>
                    </div>

                    <div class="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        aria-label="Edit entry"
                        onClick={() => props.onEditEntry(entry)}
                        class="rounded-lg p-1.5 text-ink-faint transition hover:bg-surface-raised hover:text-ink"
                      >
                        <IconEdit size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete entry"
                        onClick={() => handleDelete(entry)}
                        class="rounded-lg p-1.5 text-ink-faint transition hover:bg-relapse-soft hover:text-relapse"
                      >
                        <IconTrash size={15} />
                      </button>
                    </div>
                  </div>

                  <p class="mt-1 font-mono text-xs text-ink-faint tabular-nums">
                    {formatEntryTimestamp(entry.occurredAt, entry.occurredTz)} · {entry.occurredTz}
                  </p>

                  <Show when={resolvedTags().length > 0}>
                    <div class="mt-3 flex flex-wrap gap-1.5">
                      <For each={resolvedTags()}>
                        {({ tag, isMuted }) => (
                          <span
                            class={
                              isMuted
                                ? 'rounded-lg border border-dashed border-border bg-surface-subtle/60 px-2 py-0.5 text-xs text-ink-faint'
                                : 'rounded-lg border border-border bg-surface-subtle px-2 py-0.5 text-xs text-ink-muted'
                            }
                            title={isMuted ? 'Archived tag preserved for historical context' : undefined}
                          >
                            {tag.label}
                          </span>
                        )}
                      </For>
                    </div>
                  </Show>

                  <Show when={entry.thoughts}>
                    <p class="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-ink-muted">
                      {entry.thoughts}
                    </p>
                  </Show>
                </article>
              );
            }}
          </For>
        </div>
      </Show>
    </section>
  );
}
