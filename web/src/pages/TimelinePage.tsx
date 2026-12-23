import { For, Show, createMemo, createSignal } from 'solid-js';
import { softDeleteLogEntry } from '../db/repository';
import { formatEntryTimestamp } from '../domain/time';
import {
  URGE_TARGET_LABELS,
  getEntryDisplayLabel,
  isPornRelapse,
  type LogEntry,
  type Tag,
  type TagCategory,
} from '../domain/types';
import { IconClock, IconEdit, IconPlus, IconTrash } from '../components/Icons';
import { useToast } from '../components/ToastContext';

export interface TimelinePageProps {
  categories: TagCategory[];
  tags: Tag[];
  entries: LogEntry[];
  onEditEntry: (entry: LogEntry) => void;
  onNewEntry: () => void;
}

type TimelineFilter = 'all' | 'urge' | 'porn' | 'masturbation' | 'sex' | 'check_in';

const TIMELINE_FILTERS: ReadonlyArray<{ id: TimelineFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'urge', label: 'Urges' },
  { id: 'porn', label: 'Porn' },
  { id: 'masturbation', label: 'Masturbation' },
  { id: 'sex', label: 'Sex' },
  { id: 'check_in', label: 'Check-ins' },
];

function entryBadgeClass(entry: LogEntry): string {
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

export function TimelinePage(props: TimelinePageProps) {
  const toast = useToast();
  const [typeFilter, setTypeFilter] = createSignal<TimelineFilter>('all');
  const [query, setQuery] = createSignal('');

  const tagMap = createMemo(() => new Map(props.tags.map((t) => [t.id, t])));
  const catMap = createMemo(() => new Map(props.categories.map((c) => [c.id, c])));

  const filteredEntries = createMemo(() => {
    const q = query().trim().toLowerCase();
    const tFilter = typeFilter();
    const tMap = tagMap();

    return props.entries
      .filter((e) => {
        if (e.deletedAt !== null) return false;
        if (tFilter === 'porn' && !isPornRelapse(e)) return false;
        if (tFilter === 'masturbation' && !(e.entryType === 'solo' && e.masturbated === true)) {
          return false;
        }
        if (
          (tFilter === 'urge' || tFilter === 'sex' || tFilter === 'check_in') &&
          e.entryType !== tFilter
        ) {
          return false;
        }
        if (q) {
          const inThoughts = (e.thoughts ?? '').toLowerCase().includes(q);
          const inTags = e.tagIds.some((id) =>
            (tMap.get(id)?.label ?? '').toLowerCase().includes(q),
          );
          if (!inThoughts && !inTags) return false;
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
            Chronological log of urges, solo/porn events, sex, check-ins, tags, and reflections.
          </p>
        </div>

        <button
          type="button"
          onClick={props.onNewEntry}
          class="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-105"
        >
          <IconPlus size={16} />
          Log entry
        </button>
      </div>

      <div class="cadence-card grid gap-3 rounded-2xl p-3.5 sm:grid-cols-[1fr_auto]">
        <div class="flex flex-wrap gap-1 rounded-xl border border-border bg-surface-subtle p-1">
          <For each={TIMELINE_FILTERS}>
            {(f) => (
              <button
                type="button"
                onClick={() => setTypeFilter(f.id)}
                class={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  typeFilter() === f.id
                    ? 'bg-surface-raised text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {f.label}
              </button>
            )}
          </For>
        </div>

        <input
          type="search"
          placeholder="Search notes or tags..."
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          class="rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none sm:w-56"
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
              Log an entry from the Streak screen or adjust your filters to see past events here.
            </p>
          </div>
        }
      >
        <div class="space-y-3">
          <For each={filteredEntries()}>
            {(entry) => {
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
                        class={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase ${entryBadgeClass(entry)}`}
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
                      <Show when={entry.energy !== null}>
                        <span class="rounded-md border border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                          Energy {entry.energy}/5
                        </span>
                      </Show>
                      <Show when={entry.horniness !== null}>
                        <span class="rounded-md border border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                          {entry.entryType === 'sex' ? 'Enjoyment' : 'Horniness'}{' '}
                          {entry.horniness}/5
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
                            title={
                              isMuted
                                ? 'Archived tag preserved for historical context'
                                : undefined
                            }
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
