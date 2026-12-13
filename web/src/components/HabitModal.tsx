import { For, Show, createEffect, createSignal } from 'solid-js';
import {
  archiveHabit,
  createHabit,
  softDeleteHabit,
  updateHabit,
} from '../db/repository';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '../domain/time';
import { HABIT_COLOR_SWATCHES, type Habit } from '../domain/types';
import { IconArchive, IconTrash } from './Icons';
import { Modal } from './Modal';
import { useToast } from './ToastContext';

export interface HabitModalProps {
  open: boolean;
  editingHabit: Habit | null;
  onClose: () => void;
}

export function HabitModal(props: HabitModalProps) {
  const toast = useToast();
  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [color, setColor] = createSignal<string>(HABIT_COLOR_SWATCHES[0].hex);
  const [startedAtInput, setStartedAtInput] = createSignal('');
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  const [saving, setSaving] = createSignal(false);

  createEffect(
    () => ({ open: props.open, habit: props.editingHabit }),
    ({ open, habit }) => {
      if (!open) return;
      setConfirmDelete(false);
      if (habit) {
        setName(habit.name);
        setDescription(habit.description ?? '');
        setColor(habit.color);
        setStartedAtInput(toDateTimeLocalValue(habit.startedAt));
      } else {
        setName('');
        setDescription('');
        setColor(HABIT_COLOR_SWATCHES[0].hex);
        setStartedAtInput(toDateTimeLocalValue(Date.now()));
      }
    },
  );

  const handleSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    const trimmed = name().trim();
    if (!trimmed || saving()) return;
    setSaving(true);
    try {
      const startedAt = fromDateTimeLocalValue(startedAtInput());
      if (props.editingHabit) {
        await updateHabit(props.editingHabit.id, {
          name: trimmed,
          description: description() || null,
          color: color(),
          startedAt,
        });
        toast.push({ message: `Updated "${trimmed}"` });
      } else {
        await createHabit({
          name: trimmed,
          description: description() || null,
          color: color(),
          startedAt,
        });
        toast.push({ message: `Added "${trimmed}"` });
      }
      props.onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async () => {
    const h = props.editingHabit;
    if (!h) return;
    const willArchive = h.archivedAt === null;
    await archiveHabit(h.id, willArchive);
    toast.push({
      message: willArchive ? `Archived "${h.name}"` : `Restored "${h.name}"`,
      detail: willArchive
        ? 'Streak frozen at archive time. Historical logs remain intact.'
        : 'Streak clock resumed.',
    });
    props.onClose();
  };

  const handleDelete = async () => {
    const h = props.editingHabit;
    if (!h) return;
    await softDeleteHabit(h.id);
    toast.push({ message: `Deleted "${h.name}"` });
    props.onClose();
  };

  return (
    <Modal
      open={props.open}
      title={props.editingHabit ? 'Edit habit' : 'New habit'}
      subtitle={
        props.editingHabit
          ? 'Adjust streak baseline, details, or archive status.'
          : 'Streaks are calculated dynamically from your start date and relapse logs.'
      }
      onClose={props.onClose}
    >
      <form onSubmit={handleSubmit} class="space-y-4">
        <div>
          <label for="habit-name-input" class="block text-xs font-medium text-ink-muted">
            Name
          </label>
          <input
            id="habit-name-input"
            type="text"
            required
            maxlength={80}
            placeholder="e.g., Smoking, Late-night scrolling"
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            class="mt-1.5 w-full rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label for="habit-desc-input" class="block text-xs font-medium text-ink-muted">
            Note <span class="text-ink-faint">(optional)</span>
          </label>
          <textarea
            id="habit-desc-input"
            rows={2}
            placeholder="Personal goal or reminder..."
            value={description()}
            onInput={(e) => setDescription(e.currentTarget.value)}
            class="mt-1.5 w-full resize-none rounded-xl border border-border bg-surface-subtle px-3.5 py-2 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <span class="block text-xs font-medium text-ink-muted">Accent swatch</span>
          <div class="mt-2 flex flex-wrap gap-2">
            <For each={HABIT_COLOR_SWATCHES}>
              {(swatch) => (
                <button
                  type="button"
                  title={swatch.name}
                  aria-label={`Select color ${swatch.name}`}
                  onClick={() => setColor(swatch.hex)}
                  class={`flex h-8 w-8 items-center justify-center rounded-full border transition ${
                    color() === swatch.hex
                      ? 'scale-105 border-ink ring-2 ring-ink/20'
                      : 'border-transparent hover:scale-105'
                  }`}
                  style={{ 'background-color': swatch.hex }}
                />
              )}
            </For>
          </div>
        </div>

        <div>
          <label for="habit-start-input" class="block text-xs font-medium text-ink-muted">
            Streak baseline (started at)
          </label>
          <input
            id="habit-start-input"
            type="datetime-local"
            required
            value={startedAtInput()}
            onInput={(e) => setStartedAtInput(e.currentTarget.value)}
            class="mt-1.5 w-full rounded-xl border border-border bg-surface-subtle px-3.5 py-2 text-sm text-ink tabular-nums focus:border-accent focus:outline-none"
          />
          <p class="mt-1 text-xs text-ink-faint">
            Relapses logged before this timestamp do not affect streak calculations.
          </p>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => props.onClose()}
            class="rounded-xl border border-border px-4 py-2 text-sm font-medium text-ink-muted transition hover:bg-surface-raised hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving() || !name().trim()}
            class="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-50"
          >
            {props.editingHabit ? 'Save changes' : 'Create habit'}
          </button>
        </div>

        <Show when={props.editingHabit}>
          {(habit) => (
            <div class="mt-4 border-t border-border pt-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleArchiveToggle}
                  class="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:bg-surface-raised hover:text-ink"
                >
                  <IconArchive size={14} />
                  {habit().archivedAt ? 'Unarchive habit' : 'Archive & freeze streak'}
                </button>

                <Show
                  when={confirmDelete()}
                  fallback={
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-relapse transition hover:bg-relapse-soft"
                    >
                      <IconTrash size={14} />
                      Delete habit
                    </button>
                  }
                >
                  <div class="flex items-center gap-2">
                    <span class="text-xs text-ink-muted">Confirm?</span>
                    <button
                      type="button"
                      onClick={handleDelete}
                      class="rounded-lg bg-relapse px-3 py-1.5 text-xs font-semibold text-white transition hover:brightness-110"
                    >
                      Yes, delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      class="rounded-lg border border-border px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink"
                    >
                      Keep
                    </button>
                  </div>
                </Show>
              </div>
            </div>
          )}
        </Show>
      </form>
    </Modal>
  );
}
