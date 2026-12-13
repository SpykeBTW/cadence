import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import {
  createLogEntry,
  softDeleteLogEntry,
  updateHabit,
  updateLogEntry,
} from '../db/repository';
import { fromDateTimeLocalValue, getLocalTimezone, toDateTimeLocalValue } from '../domain/time';
import type { EntryType, Habit, LogEntry, Tag, TagCategory } from '../domain/types';
import { IconAlert, IconTrash } from './Icons';
import { Modal } from './Modal';
import { useToast } from './ToastContext';

export interface EntryEditorModalProps {
  open: boolean;
  editingEntry: LogEntry | null;
  defaultHabitId?: string | null;
  habits: Habit[];
  categories: TagCategory[];
  tags: Tag[];
  onClose: () => void;
}

const INTENSITY_LEVELS = [1, 2, 3, 4, 5] as const;

export function EntryEditorModal(props: EntryEditorModalProps) {
  const toast = useToast();
  const [habitId, setHabitId] = createSignal('');
  const [entryType, setEntryType] = createSignal<EntryType>('urge');
  const [occurredInput, setOccurredInput] = createSignal('');
  const [intensity, setIntensity] = createSignal<number | null>(null);
  const [selectedTags, setSelectedTags] = createSignal<string[]>([]);
  const [thoughts, setThoughts] = createSignal('');
  const [moveBaselineEarlier, setMoveBaselineEarlier] = createSignal(false);
  const [saving, setSaving] = createSignal(false);

  const activeHabits = createMemo(() =>
    props.habits.filter((h) => h.deletedAt === null),
  );

  const activeCategories = createMemo(() =>
    props.categories
      .filter((c) => c.deletedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder),
  );

  const tagsByCategory = createMemo(() => {
    const map = new Map<string, Tag[]>();
    for (const t of props.tags) {
      if (t.deletedAt !== null) continue;
      const list = map.get(t.categoryId) ?? [];
      list.push(t);
      map.set(t.categoryId, list);
    }
    return map;
  });

  // Preserve soft-deleted tags already attached to an existing historical entry (Spec §2.3)
  const attachedDeletedTags = createMemo(() => {
    const selected = new Set(selectedTags());
    const catMap = new Map(props.categories.map((c) => [c.id, c]));
    return props.tags.filter((t) => {
      if (!selected.has(t.id)) return false;
      const cat = catMap.get(t.categoryId);
      return t.deletedAt !== null || !cat || cat.deletedAt !== null;
    });
  });

  createEffect(
    () => ({ open: props.open, entry: props.editingEntry, defHabit: props.defaultHabitId }),
    ({ open, entry, defHabit }) => {
      if (!open) return;
      setMoveBaselineEarlier(false);
      if (entry) {
        setHabitId(entry.habitId);
        setEntryType(entry.entryType);
        setOccurredInput(toDateTimeLocalValue(entry.occurredAt));
        setIntensity(entry.intensity);
        setSelectedTags([...entry.tagIds]);
        setThoughts(entry.thoughts ?? '');
      } else {
        const firstActive = activeHabits().find((h) => h.archivedAt === null) ?? activeHabits()[0];
        setHabitId(defHabit || firstActive?.id || '');
        setEntryType('urge');
        setOccurredInput(toDateTimeLocalValue(Date.now()));
        setIntensity(null);
        setSelectedTags([]);
        setThoughts('');
      }
    },
  );

  const selectedHabit = createMemo(() =>
    activeHabits().find((h) => h.id === habitId()) ?? null,
  );

  const isRelapseBeforeBaseline = createMemo(() => {
    const h = selectedHabit();
    if (!h || entryType() !== 'relapse') return false;
    const ts = fromDateTimeLocalValue(occurredInput());
    return ts < h.startedAt;
  });

  const toggleTag = (id: string) => {
    setSelectedTags((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSave = async (e: SubmitEvent) => {
    e.preventDefault();
    if (!habitId() || saving()) return;
    setSaving(true);
    try {
      const occurredAt = fromDateTimeLocalValue(occurredInput());
      const h = selectedHabit();

      if (h && isRelapseBeforeBaseline() && moveBaselineEarlier()) {
        await updateHabit(h.id, { startedAt: occurredAt });
      }

      if (props.editingEntry) {
        await updateLogEntry(props.editingEntry.id, {
          habitId: habitId(),
          entryType: entryType(),
          occurredAt,
          intensity: intensity(),
          tagIds: selectedTags(),
          thoughts: thoughts() || null,
          isComplete: 1,
        });
        toast.push({ message: 'Log entry updated' });
      } else {
        await createLogEntry({
          habitId: habitId(),
          entryType: entryType(),
          occurredAt,
          occurredTz: getLocalTimezone(),
          intensity: intensity(),
          tagIds: selectedTags(),
          thoughts: thoughts() || null,
          isComplete: 1,
        });
        toast.push({
          message: entryType() === 'urge' ? 'Logged urge with details' : 'Logged relapse with details',
        });
      }
      props.onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const entry = props.editingEntry;
    if (!entry) return;
    await softDeleteLogEntry(entry.id);
    toast.push({ message: 'Entry deleted' });
    props.onClose();
  };

  return (
    <Modal
      open={props.open}
      title={props.editingEntry ? 'Complete / edit log' : 'Log entry'}
      subtitle="Saving marks this entry complete — all reflection fields are optional."
      onClose={props.onClose}
      maxWidthClass="sm:max-w-xl"
    >
      <form onSubmit={handleSave} class="space-y-5">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label for="entry-habit-select" class="block text-xs font-medium text-ink-muted">
              Habit
            </label>
            <select
              id="entry-habit-select"
              required
              value={habitId()}
              onChange={(e) => setHabitId(e.currentTarget.value)}
              class="mt-1.5 w-full rounded-xl border border-border bg-surface-subtle px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
            >
              <For each={activeHabits()}>
                {(h) => (
                  <option value={h.id}>
                    {h.name}
                    {h.archivedAt ? ' (Archived)' : ''}
                  </option>
                )}
              </For>
            </select>
          </div>

          <div>
            <span class="block text-xs font-medium text-ink-muted">Type</span>
            <div class="mt-1.5 grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface-subtle p-1">
              <button
                type="button"
                onClick={() => setEntryType('urge')}
                class={`rounded-lg py-1.5 text-xs font-semibold transition ${
                  entryType() === 'urge'
                    ? 'bg-urge-soft text-urge'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Urge
              </button>
              <button
                type="button"
                onClick={() => setEntryType('relapse')}
                class={`rounded-lg py-1.5 text-xs font-semibold transition ${
                  entryType() === 'relapse'
                    ? 'bg-relapse-soft text-relapse'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Relapse
              </button>
            </div>
          </div>
        </div>

        <div>
          <label for="entry-when-input" class="block text-xs font-medium text-ink-muted">
            Occurred at{' '}
            <span class="font-mono text-[11px] text-ink-faint">
              ({props.editingEntry?.occurredTz ?? getLocalTimezone()})
            </span>
          </label>
          <input
            id="entry-when-input"
            type="datetime-local"
            required
            value={occurredInput()}
            onInput={(e) => setOccurredInput(e.currentTarget.value)}
            class="mt-1.5 w-full rounded-xl border border-border bg-surface-subtle px-3.5 py-2 text-sm text-ink tabular-nums focus:border-accent focus:outline-none"
          />

          <Show when={isRelapseBeforeBaseline()}>
            <div class="mt-2.5 flex items-start gap-2.5 rounded-xl border border-urge/30 bg-urge-soft/60 px-3 py-2.5 text-xs text-ink">
              <IconAlert size={15} class="mt-0.5 shrink-0 text-urge" />
              <div class="space-y-1.5">
                <p>
                  This timestamp is earlier than the habit's start date, so it won't affect streak
                  calculations unless you move the baseline back.
                </p>
                <label class="inline-flex cursor-pointer items-center gap-2 font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={moveBaselineEarlier()}
                    onChange={(e) => setMoveBaselineEarlier(e.currentTarget.checked)}
                    class="rounded border-border accent-accent"
                  />
                  Also move habit start date back to this time
                </label>
              </div>
            </div>
          </Show>
        </div>

        <div>
          <div class="flex items-center justify-between">
            <span class="text-xs font-medium text-ink-muted">
              Intensity <span class="text-ink-faint">(1–5, optional)</span>
            </span>
            <Show when={intensity() !== null}>
              <button
                type="button"
                onClick={() => setIntensity(null)}
                class="text-xs text-ink-faint hover:text-ink"
              >
                Clear
              </button>
            </Show>
          </div>
          <div class="mt-2 grid grid-cols-5 gap-2">
            <For each={INTENSITY_LEVELS}>
              {(lvl) => (
                <button
                  type="button"
                  onClick={() => setIntensity((prev) => (prev === lvl ? null : lvl))}
                  class={`rounded-xl border py-2 font-mono text-sm font-semibold tabular-nums transition ${
                    intensity() === lvl
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  {lvl}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="space-y-3">
          <span class="block text-xs font-medium text-ink-muted">Tags</span>
          <Show
            when={activeCategories().length > 0}
            fallback={
              <p class="rounded-xl border border-dashed border-border px-3.5 py-3 text-xs text-ink-faint">
                No tag categories yet. Create categories (like Place, Mood, or Context) in the Tags
                view whenever you're ready.
              </p>
            }
          >
            <div class="space-y-3">
              <For each={activeCategories()}>
                {(cat) => {
                  const catTags = () => tagsByCategory().get(cat.id) ?? [];
                  return (
                    <Show when={catTags().length > 0}>
                      <div>
                        <p class="mb-1.5 text-[11px] font-semibold tracking-wider text-ink-faint uppercase">
                          {cat.name}
                        </p>
                        <div class="flex flex-wrap gap-1.5">
                          <For each={catTags()}>
                            {(tag) => {
                              const active = () => selectedTags().includes(tag.id);
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleTag(tag.id)}
                                  class={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                                    active()
                                      ? 'border-accent bg-accent-soft text-accent'
                                      : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                                  }`}
                                >
                                  {tag.label}
                                </button>
                              );
                            }}
                          </For>
                        </div>
                      </div>
                    </Show>
                  );
                }}
              </For>
            </div>
          </Show>

          <Show when={attachedDeletedTags().length > 0}>
            <div>
              <p class="mb-1.5 text-[11px] font-semibold tracking-wider text-ink-faint uppercase">
                Archived tags on this entry
              </p>
              <div class="flex flex-wrap gap-1.5">
                <For each={attachedDeletedTags()}>
                  {(tag) => (
                    <button
                      type="button"
                      title="Archived tag (click to detach)"
                      onClick={() => toggleTag(tag.id)}
                      class="rounded-lg border border-dashed border-border px-2.5 py-1 text-xs text-ink-faint line-through transition hover:text-ink"
                    >
                      {tag.label}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
        </div>

        <div>
          <label for="entry-thoughts-input" class="block text-xs font-medium text-ink-muted">
            Thoughts / reflection <span class="text-ink-faint">(optional)</span>
          </label>
          <textarea
            id="entry-thoughts-input"
            rows={4}
            placeholder="What led up to this moment? What helped or what would you try next time?"
            value={thoughts()}
            onInput={(e) => setThoughts(e.currentTarget.value)}
            class="mt-1.5 w-full rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        </div>

        <div class="sticky -bottom-4 -mx-5 flex items-center justify-between gap-2 border-t border-border bg-surface px-5 py-3.5">
          <Show when={props.editingEntry} fallback={<span />}>
            <button
              type="button"
              onClick={handleDelete}
              class="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-relapse transition hover:bg-relapse-soft"
            >
              <IconTrash size={14} />
              Delete
            </button>
          </Show>

          <div class="flex items-center gap-2">
            <button
              type="button"
              onClick={props.onClose}
              class="rounded-xl border border-border px-4 py-2 text-sm font-medium text-ink-muted transition hover:bg-surface-raised hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving() || !habitId()}
              class="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-50"
            >
              {props.editingEntry ? 'Save & mark complete' : 'Save entry'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
