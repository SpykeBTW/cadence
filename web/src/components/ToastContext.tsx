import { For, Show, createContext, createSignal, useContext } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { IconX } from './Icons';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
  tone?: 'accent' | 'muted';
}

export interface ToastItem {
  id: number;
  message: string;
  detail?: string;
  actions?: ToastAction[];
}

interface ToastContextValue {
  push: (opts: Omit<ToastItem, 'id'> & { durationMs?: number }) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue>();

export function ToastProvider(props: { children: JSX.Element }) {
  const [toasts, setToasts] = createSignal<ToastItem[]>([]);
  let nextId = 1;
  const timers = new Map<number, number>();

  const dismiss = (id: number) => {
    const t = timers.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timers.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  };

  const push: ToastContextValue['push'] = (opts) => {
    const id = nextId++;
    const item: ToastItem = {
      id,
      message: opts.message,
      detail: opts.detail,
      actions: opts.actions,
    };
    setToasts((prev) => [...prev.slice(-2), item]);
    const duration = opts.durationMs ?? 5500;
    if (duration > 0) {
      const handle = window.setTimeout(() => dismiss(id), duration);
      timers.set(id, handle);
    }
    return id;
  };

  return (
    <ToastContext value={{ push, dismiss }}>
      {props.children}
      <div
        class="pointer-events-none fixed inset-x-4 bottom-20 z-50 flex flex-col items-end gap-2 lg:inset-x-auto lg:right-6 lg:bottom-6 lg:w-96"
        aria-live="polite"
      >
        <For each={toasts()}>
          {(toast) => (
            <div class="cadence-card pointer-events-auto flex w-full items-start justify-between gap-3 rounded-xl px-4 py-3 text-sm">
              <div class="min-w-0 flex-1">
                <p class="font-medium text-ink">{toast.message}</p>
                <Show when={toast.detail}>
                  <p class="mt-0.5 text-xs text-ink-muted">{toast.detail}</p>
                </Show>
                <Show when={toast.actions && toast.actions.length > 0}>
                  <div class="mt-2.5 flex flex-wrap items-center gap-2">
                    <For each={toast.actions}>
                      {(action) => (
                        <button
                          type="button"
                          onClick={async () => {
                            await action.onClick();
                            dismiss(toast.id);
                          }}
                          class={
                            action.tone === 'muted'
                              ? 'rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-ink-muted transition hover:bg-surface-raised hover:text-ink'
                              : 'rounded-lg bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent transition hover:brightness-110'
                          }
                        >
                          {action.label}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(toast.id)}
                class="rounded-md p-1 text-ink-faint transition hover:bg-surface-raised hover:text-ink"
              >
                <IconX size={15} />
              </button>
            </div>
          )}
        </For>
      </div>
    </ToastContext>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
