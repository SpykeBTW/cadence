import { createEffect, createSignal } from 'solid-js';
import { updateTrackerConfig } from '../db/repository';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '../domain/time';
import type { TrackerConfig } from '../domain/types';
import { Modal } from './Modal';
import { useToast } from './ToastContext';

export interface BaselineModalProps {
  open: boolean;
  config: TrackerConfig | null;
  onClose: () => void;
}

export function BaselineModal(props: BaselineModalProps) {
  const toast = useToast();
  const [startedAtInput, setStartedAtInput] = createSignal('');
  const [reminderNote, setReminderNote] = createSignal('');
  const [saving, setSaving] = createSignal(false);

  createEffect(
    () => ({ open: props.open, config: props.config }),
    ({ open, config }) => {
      if (!open) return;
      setStartedAtInput(toDateTimeLocalValue(config?.startedAt ?? Date.now()));
      setReminderNote(config?.reminderNote ?? '');
    },
  );

  const handleSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (saving()) return;
    setSaving(true);
    try {
      const startedAt = fromDateTimeLocalValue(startedAtInput());
      await updateTrackerConfig({
        startedAt,
        reminderNote: reminderNote() || null,
      });
      toast.push({ message: 'Updated recovery baseline' });
      props.onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={props.open}
      title="Recovery baseline & reminder"
      subtitle="Adjust when your porn-free tracking started and an optional personal reminder."
      onClose={props.onClose}
    >
      <form onSubmit={handleSubmit} class="space-y-4">
        <div>
          <label for="baseline-start-input" class="block text-xs font-medium text-ink-muted">
            Porn-free start date
          </label>
          <input
            id="baseline-start-input"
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

        <div>
          <label for="baseline-reminder-input" class="block text-xs font-medium text-ink-muted">
            Personal reminder <span class="text-ink-faint">(optional)</span>
          </label>
          <textarea
            id="baseline-reminder-input"
            rows={3}
            placeholder="Why I'm staying porn-free — shown quietly on your Streak screen..."
            value={reminderNote()}
            onInput={(e) => setReminderNote(e.currentTarget.value)}
            class="mt-1.5 w-full resize-none rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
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
            disabled={saving()}
            class="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-50"
          >
            Save changes
          </button>
        </div>
      </form>
    </Modal>
  );
}
