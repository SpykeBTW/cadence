import { createEffect, createSignal } from 'solid-js';
import { formatDurationCompact } from '../domain/streaks';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '../domain/time';
import { Modal } from './Modal';

export interface RelapseConfirmModalProps {
  open: boolean;
  currentStreakMs: number;
  onCancel: () => void;
  onConfirm: (occurredAt: number) => Promise<void>;
}

/**
 * Lightweight confirmation prompt for 1-tap Relapse logging (Spec §2.4).
 * Prevents accidental streak resets while staying low-friction and non-judgmental.
 */
export function RelapseConfirmModal(props: RelapseConfirmModalProps) {
  const [whenInput, setWhenInput] = createSignal('');
  const [busy, setBusy] = createSignal(false);

  createEffect(
    () => props.open,
    (open) => {
      if (open) setWhenInput(toDateTimeLocalValue(Date.now()));
    },
  );

  const handleConfirm = async () => {
    if (!props.open || busy()) return;
    setBusy(true);
    try {
      const occurredAt = fromDateTimeLocalValue(whenInput());
      await props.onConfirm(occurredAt);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={props.open}
      title="Log relapse"
      subtitle="Saved quickly to your inbox so you can add context whenever you're ready."
      onClose={props.onCancel}
      maxWidthClass="sm:max-w-md"
    >
      <div class="space-y-4">
        <div class="rounded-xl border border-border bg-surface-subtle p-3.5">
          <p class="text-xs leading-relaxed text-ink-muted">
            Your current porn-free streak of{' '}
            <span class="font-mono font-medium text-ink tabular-nums">
              {formatDurationCompact(props.currentStreakMs)}
            </span>{' '}
            will be preserved in your history and longest streak record.
          </p>
        </div>

        <div>
          <label for="relapse-when-input" class="block text-xs font-medium text-ink-muted">
            When did it happen?
          </label>
          <input
            id="relapse-when-input"
            type="datetime-local"
            value={whenInput()}
            onInput={(e) => setWhenInput(e.currentTarget.value)}
            class="mt-1.5 w-full rounded-xl border border-border bg-surface-subtle px-3.5 py-2 text-sm text-ink tabular-nums focus:border-relapse focus:outline-none"
          />
        </div>

        <div class="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={props.onCancel}
            class="rounded-xl border border-border px-4 py-2 text-sm font-medium text-ink-muted transition hover:bg-surface-raised hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy()}
            onClick={handleConfirm}
            class="rounded-xl bg-relapse px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
          >
            Confirm relapse
          </button>
        </div>
      </div>
    </Modal>
  );
}
