import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import {
  createLogEntry,
  softDeleteLogEntry,
  updateLogEntry,
  updateTrackerConfig,
} from '../db/repository';
import { fromDateTimeLocalValue, getLocalTimezone, toDateTimeLocalValue } from '../domain/time';
import {
  URGE_TARGET_LABELS,
  type EntryType,
  type LogEntry,
  type Tag,
  type TagCategory,
  type UrgeTarget,
} from '../domain/types';
import { IconAlert, IconTrash } from './Icons';
import { Modal } from './Modal';
import { useToast } from './ToastContext';

export interface EntryEditorModalProps {
  open: boolean;
  editingEntry: LogEntry | null;
  initialEntryType?: EntryType;
  initialSoloPreset?: 'porn' | 'masturbation';
  startedAt: number;
  categories: TagCategory[];
  tags: Tag[];
  onClose: () => void;
}

const RATING_LEVELS = [1, 2, 3, 4, 5] as const;
const DURATION_PRESETS = [5, 15, 30, 60] as const;
const URGE_TARGETS: readonly UrgeTarget[] = ['porn', 'masturbation', 'both'];

const ENTRY_TYPE_OPTIONS: ReadonlyArray<{ id: EntryType; label: string; activeClass: string }> = [
  { id: 'urge', label: 'Urge', activeClass: 'bg-urge-soft text-urge' },
  { id: 'solo', label: 'Solo / Porn', activeClass: 'bg-solo-soft text-solo' },
  { id: 'sex', label: 'Sex', activeClass: 'bg-sex-soft text-sex' },
  { id: 'check_in', label: 'Check-in', activeClass: 'bg-checkin-soft text-checkin' },
];

export function EntryEditorModal(props: EntryEditorModalProps) {
  const toast = useToast();
  const [entryType, setEntryType] = createSignal<EntryType>('urge');
  const [occurredInput, setOccurredInput] = createSignal('');
  const [urgeTarget, setUrgeTarget] = createSignal<UrgeTarget | null>(null);
  const [watchedPorn, setWatchedPorn] = createSignal(false);
  const [masturbated, setMasturbated] = createSignal(false);
  const [orgasmed, setOrgasmed] = createSignal<boolean | null>(null);
  const [durationInput, setDurationInput] = createSignal('');
  const [energy, setEnergy] = createSignal<number | null>(null);
  const [horniness, setHorniness] = createSignal<number | null>(null);
  const [selectedTags, setSelectedTags] = createSignal<string[]>([]);
  const [thoughts, setThoughts] = createSignal('');
  const [moveBaselineEarlier, setMoveBaselineEarlier] = createSignal(false);
  const [soloError, setSoloError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);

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
    () => ({
      open: props.open,
      entry: props.editingEntry,
      initialType: props.initialEntryType,
      soloPreset: props.initialSoloPreset,
    }),
    ({ open, entry, initialType, soloPreset }) => {
      if (!open) return;
      setMoveBaselineEarlier(false);
      setSoloError(null);
      if (entry) {
        setEntryType(entry.entryType);
        setOccurredInput(toDateTimeLocalValue(entry.occurredAt));
        setUrgeTarget(entry.urgeTarget);
        setWatchedPorn(entry.watchedPorn === true);
        setMasturbated(entry.masturbated === true);
        setOrgasmed(entry.orgasmed);
        setDurationInput(entry.durationMinutes !== null ? String(entry.durationMinutes) : '');
        setEnergy(entry.energy);
        setHorniness(entry.horniness);
        setSelectedTags([...entry.tagIds]);
        setThoughts(entry.thoughts ?? '');
      } else {
        const nextType = initialType ?? 'urge';
        setEntryType(nextType);
        setOccurredInput(toDateTimeLocalValue(Date.now()));
        setUrgeTarget(null);
        if (nextType === 'solo') {
          setWatchedPorn(soloPreset === 'porn');
          setMasturbated(soloPreset === 'masturbation');
          setOrgasmed(false);
        } else {
          setWatchedPorn(false);
          setMasturbated(false);
          setOrgasmed(null);
        }
        setDurationInput('');
        setEnergy(null);
        setHorniness(null);
        setSelectedTags([]);
        setThoughts('');
      }
    },
  );

  const handleSelectEntryType = (next: EntryType) => {
    setSoloError(null);
    setEntryType(next);
    if (next !== 'urge') setUrgeTarget(null);
    if (next === 'solo') {
      if (orgasmed() === null) setOrgasmed(false);
    } else {
      setWatchedPorn(false);
      setMasturbated(false);
      if (next !== 'sex') setOrgasmed(null);
    }
    if (next === 'urge' || next === 'check_in') setDurationInput('');
  };

  const toggleWatchedPorn = () => {
    setSoloError(null);
    setWatchedPorn((prev) => !prev);
  };

  const toggleMasturbated = () => {
    setSoloError(null);
    const next = !masturbated();
    setMasturbated(next);
    if (!next) setOrgasmed(false);
  };

  const toggleSoloOrgasm = () => {
    const next = orgasmed() !== true;
    setOrgasmed(next);
    if (next) {
      setSoloError(null);
      setMasturbated(true);
    }
  };

  const parsedDuration = createMemo(() => {
    const raw = durationInput().trim();
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 1 ? n : null;
  });

  const isRelapseBeforeBaseline = createMemo(() => {
    if (entryType() !== 'solo' || !watchedPorn()) return false;
    const ts = fromDateTimeLocalValue(occurredInput());
    return ts < props.startedAt;
  });

  const toggleTag = (id: string) => {
    setSelectedTags((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const thoughtsPlaceholder = createMemo(() => {
    switch (entryType()) {
      case 'sex':
        return 'How did it feel? Any context around connection, comfort, or energy?';
      case 'check_in':
        return 'Quick note on how you are feeling right now (optional)...';
      case 'solo':
        return watchedPorn()
          ? 'What led to this? What helped or what will you adjust next time?'
          : 'Optional context or how you felt before and after.';
      default:
        return 'What triggered this urge? What helped or what will you do next?';
    }
  });

  const handleSave = async (e: SubmitEvent) => {
    e.preventDefault();
    if (saving()) return;

    const currentType = entryType();
    if (currentType === 'solo' && !watchedPorn() && !masturbated()) {
      setSoloError('Select at least "Watched porn" or "Masturbated".');
      return;
    }

    setSaving(true);
    try {
      const occurredAt = fromDateTimeLocalValue(occurredInput());

      if (isRelapseBeforeBaseline() && moveBaselineEarlier()) {
        await updateTrackerConfig({ startedAt: occurredAt });
      }

      const payload = {
        entryType: currentType,
        occurredAt,
        urgeTarget: currentType === 'urge' ? urgeTarget() : null,
        watchedPorn: currentType === 'solo' ? watchedPorn() : null,
        masturbated: currentType === 'solo' ? masturbated() : null,
        orgasmed:
          currentType === 'solo'
            ? orgasmed() === true
            : currentType === 'sex'
              ? orgasmed()
              : null,
        durationMinutes:
          currentType === 'solo' || currentType === 'sex' ? parsedDuration() : null,
        energy: energy(),
        horniness: horniness(),
        tagIds: selectedTags(),
        thoughts: thoughts() || null,
        isComplete: 1 as const,
      };

      if (props.editingEntry) {
        await updateLogEntry(props.editingEntry.id, payload);
        toast.push({ message: 'Log entry updated' });
      } else {
        await createLogEntry({
          ...payload,
          occurredTz: getLocalTimezone(),
        });
        toast.push({
          message:
            currentType === 'urge'
              ? 'Logged urge'
              : currentType === 'sex'
                ? 'Logged sex'
                : currentType === 'check_in'
                  ? 'Saved check-in'
                  : watchedPorn()
                    ? 'Logged porn relapse'
                    : 'Logged masturbation',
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

  const renderRatingSelector = (
    label: string,
    value: () => number | null,
    setter: (v: number | null) => void,
    optionalLabel = '(1–5, optional)',
  ) => (
    <div>
      <div class="flex items-center justify-between">
        <span class="text-xs font-medium text-ink-muted">
          {label} <span class="text-ink-faint">{optionalLabel}</span>
        </span>
        <Show when={value() !== null}>
          <button
            type="button"
            onClick={() => setter(null)}
            class="text-xs text-ink-faint hover:text-ink"
          >
            Clear
          </button>
        </Show>
      </div>
      <div class="mt-2 grid grid-cols-5 gap-2">
        <For each={RATING_LEVELS}>
          {(lvl) => (
            <button
              type="button"
              onClick={() => setter(value() === lvl ? null : lvl)}
              class={`rounded-xl border py-2 font-mono text-sm font-semibold tabular-nums transition ${
                value() === lvl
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
  );

  const renderDurationInput = () => (
    <div>
      <label for="entry-duration-input" class="block text-xs font-medium text-ink-muted">
        Duration in minutes <span class="text-ink-faint">(optional)</span>
      </label>
      <div class="mt-1.5 flex flex-wrap items-center gap-2">
        <input
          id="entry-duration-input"
          type="number"
          min="1"
          step="1"
          placeholder="e.g. 20"
          value={durationInput()}
          onInput={(e) => setDurationInput(e.currentTarget.value)}
          class="w-28 rounded-xl border border-border bg-surface-subtle px-3 py-1.5 font-mono text-sm text-ink tabular-nums placeholder:text-ink-faint focus:border-accent focus:outline-none"
        />
        <div class="flex flex-wrap gap-1.5">
          <For each={DURATION_PRESETS}>
            {(mins) => (
              <button
                type="button"
                onClick={() =>
                  setDurationInput((prev) => (prev === String(mins) ? '' : String(mins)))
                }
                class={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium tabular-nums transition ${
                  parsedDuration() === mins
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-border bg-surface-subtle text-ink-muted hover:text-ink'
                }`}
              >
                {mins}m
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  );

  return (
    <Modal
      open={props.open}
      title={props.editingEntry ? 'Complete / edit log' : 'Log entry'}
      subtitle="Saving marks this entry complete — all context fields are optional."
      onClose={props.onClose}
      maxWidthClass="sm:max-w-xl"
    >
      <form onSubmit={handleSave} class="space-y-5">
        <div>
          <span class="block text-xs font-medium text-ink-muted">Type</span>
          <div class="mt-1.5 grid grid-cols-4 gap-1 rounded-xl border border-border bg-surface-subtle p-1">
            <For each={ENTRY_TYPE_OPTIONS}>
              {(opt) => (
                <button
                  type="button"
                  onClick={() => handleSelectEntryType(opt.id)}
                  class={`rounded-lg py-2 text-xs font-semibold transition ${
                    entryType() === opt.id ? opt.activeClass : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              )}
            </For>
          </div>
        </div>

        {/* Check-in highlights Energy & Horniness up front */}
        <Show when={entryType() === 'check_in'}>
          <div class="space-y-4">
            {renderRatingSelector('Energy', energy, setEnergy)}
            {renderRatingSelector('Horniness', horniness, setHorniness)}
          </div>
        </Show>

        {/* Urge-specific controls */}
        <Show when={entryType() === 'urge'}>
          <div>
            <span class="block text-xs font-medium text-ink-muted">
              Urge for <span class="text-ink-faint">(optional)</span>
            </span>
            <div class="mt-1.5 grid grid-cols-3 gap-1.5">
              <For each={URGE_TARGETS}>
                {(target) => (
                  <button
                    type="button"
                    onClick={() => setUrgeTarget((prev) => (prev === target ? null : target))}
                    class={`rounded-xl border px-2.5 py-2 text-xs font-medium transition ${
                      urgeTarget() === target
                        ? 'border-urge bg-urge-soft text-urge'
                        : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                    }`}
                  >
                    {URGE_TARGET_LABELS[target]}
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        {/* Solo / Porn symmetric flags */}
        <Show when={entryType() === 'solo'}>
          <div class="space-y-4">
            <div>
              <span class="block text-xs font-medium text-ink-muted">What happened</span>
              <div class="mt-1.5 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={toggleWatchedPorn}
                  class={`rounded-xl border px-2.5 py-2.5 text-xs font-semibold transition ${
                    watchedPorn()
                      ? 'border-relapse bg-relapse-soft text-relapse'
                      : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  {watchedPorn() ? '✓ ' : ''}Watched porn
                </button>
                <button
                  type="button"
                  onClick={toggleMasturbated}
                  class={`rounded-xl border px-2.5 py-2.5 text-xs font-semibold transition ${
                    masturbated()
                      ? 'border-solo bg-solo-soft text-solo'
                      : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  {masturbated() ? '✓ ' : ''}Masturbated
                </button>
                <button
                  type="button"
                  onClick={toggleSoloOrgasm}
                  class={`rounded-xl border px-2.5 py-2.5 text-xs font-semibold transition ${
                    orgasmed() === true
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  {orgasmed() === true ? '✓ ' : ''}Orgasm
                </button>
              </div>
              <Show when={soloError()}>
                <p class="mt-1.5 text-xs text-relapse">{soloError()}</p>
              </Show>
              <Show when={watchedPorn()}>
                <p class="mt-1.5 text-xs text-relapse/90">
                  Entries with &ldquo;Watched porn&rdquo; reset your porn-free streak.
                </p>
              </Show>
            </div>
            {renderDurationInput()}
          </div>
        </Show>

        {/* Sex-specific controls */}
        <Show when={entryType() === 'sex'}>
          <div class="space-y-4">
            {renderRatingSelector('Enjoyment / Horniness', horniness, setHorniness)}
            <div>
              <span class="block text-xs font-medium text-ink-muted">
                Orgasm <span class="text-ink-faint">(optional)</span>
              </span>
              <div class="mt-1.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOrgasmed((prev) => (prev === true ? null : true))}
                  class={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    orgasmed() === true
                      ? 'border-sex bg-sex-soft text-sex'
                      : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setOrgasmed((prev) => (prev === false ? null : false))}
                  class={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    orgasmed() === false
                      ? 'border-border-strong bg-surface-raised text-ink'
                      : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
                  }`}
                >
                  No
                </button>
              </div>
            </div>
            {renderDurationInput()}
          </div>
        </Show>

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
                  This timestamp is earlier than your recovery start date, so it won&apos;t affect
                  streak calculations unless you move the baseline back.
                </p>
                <label class="inline-flex cursor-pointer items-center gap-2 font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={moveBaselineEarlier()}
                    onChange={(e) => setMoveBaselineEarlier(e.currentTarget.checked)}
                    class="rounded border-border accent-accent"
                  />
                  Also move recovery start date back to this time
                </label>
              </div>
            </div>
          </Show>
        </div>

        {/* Context ratings for non-check-in entries */}
        <Show when={entryType() !== 'check_in'}>
          <div class="space-y-4">
            <Show when={entryType() !== 'sex'}>
              {renderRatingSelector('Horniness', horniness, setHorniness)}
            </Show>
            {renderRatingSelector('Energy', energy, setEnergy)}
          </div>
        </Show>

        {/* Tags are selectable on all entry types (including Mood) */}
        <div class="space-y-3">
          <span class="block text-xs font-medium text-ink-muted">Tags</span>
          <Show
            when={activeCategories().length > 0}
            fallback={
              <p class="rounded-xl border border-dashed border-border px-3.5 py-3 text-xs text-ink-faint">
                No tag categories yet. Load starter recovery tags or create your own categories
                (like Mood, Trigger, Location, or Device) in the Tags view.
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
            placeholder={thoughtsPlaceholder()}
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
              disabled={saving()}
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
