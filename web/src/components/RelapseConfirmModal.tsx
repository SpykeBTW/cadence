import { For, createEffect, createSignal } from 'solid-js';
import { formatDurationCompact } from '../domain/streaks';
import { fromDateTimeLocalValue, toDateTimeLocalValue } from '../domain/time';
import { Modal } from './Modal';

export interface RelapseConfirmPayload {
  occurredAt: number;
  masturbated: boolean;
  orgasmed: boolean;
  durationMinutes: number | null;
}

export interface RelapseConfirmModalProps {
  open: boolean;
  currentStreakMs: number;
  onCancel: () => void;
  onConfirm: (payload: RelapseConfirmPayload) => Promise<void>;
}

const DURATION_PRESETS = [5, 15, 30, 60] as const;

/**
 * Lightweight confirmation prompt for 1-tap porn relapse logging (Spec §2.4).
 * Saves as `entryType: 'solo', watchedPorn: true` with optional quick flags.
 */
export function RelapseConfirmModal(props: RelapseConfirmModalProps) {
  const [whenInput, setWhenInput] = createSignal('');
  const [masturbated, setMasturbated] = createSignal(false);
  const [orgasmed, setOrgasmed] = createSignal(false);
  const [durationMinutes, setDurationMinutes] = createSignal<number | null>(null);
  const [busy, setBusy] = createSignal(false);

  createEffect(
    () => props.open,
    (open) => {
      if (open) {
        setWhenInput(toDateTimeLocalValue(Date.now()));
        setMasturbated(false);
        setOrgasmed(false);
        setDurationMinutes(null);
      }
    },
  );

  const toggleMasturbated = () => {
    const next = !masturbated();
    setMasturbated(next);
    if (!next) setOrgasmed(false);
  };

  const toggleOrgasmed = () => {
    const next = !orgasmed();
    setOrgasmed(next);
    if (next) setMasturbated(true);
  };

  const handleConfirm = async () => {
    if (!props.open || busy()) return;
    setBusy(true);
    try {
      const occurredAt = fromDateTimeLocalValue(whenInput());
      await props.onConfirm({
        occurredAt,
        masturbated: masturbated(),
        orgasmed: orgasmed(),
        durationMinutes: durationMinutes(),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={props.open}
      title="Log porn relapse"
      subtitle="Saved quickly to your inbox so you can add tags or reflection later."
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
          <span class="block text-xs font-medium text-ink-muted">
            Quick details <span class="text-ink-faint">(optional)</span>
          </span>
          <div class="mt-1.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={toggleMasturbated}
              class={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                masturbated()
                  ? 'border-relapse bg-relapse-soft text-relapse'
                  : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
              }`}
            >
              {masturbated() ? '✓ ' : ''}Masturbated
            </button>
            <button
              type="button"
              onClick={toggleOrgasmed}
              class={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                orgasmed()
                  ? 'border-relapse bg-relapse-soft text-relapse'
                  : 'border-border bg-surface-subtle text-ink-muted hover:border-border-strong hover:text-ink'
              }`}
            >
              {orgasmed() ? '✓ ' : ''}Orgasm
            </button>
          </div>
        </div>

        <div>
          <span class="block text-xs font-medium text-ink-muted">
            Duration <span class="text-ink-faint">(optional)</span>
          </span>
          <div class="mt-1.5 flex flex-wrap gap-1.5">
            <For each={DURATION_PRESETS}>
              {(mins) => (
                <button
                  type="button"
                  onClick={() => setDurationMinutes((prev) => (prev === mins ? null : mins))}
                  class={`rounded-lg border px-3 py-1.5 font-mono text-xs font-medium tabular-nums transition ${
                    durationMinutes() === mins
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
            Confirm porn relapse
          </button>
        </div>
      </div>
    </Modal>
  );
}
