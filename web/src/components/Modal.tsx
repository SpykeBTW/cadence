import { Show, createEffect } from 'solid-js';
import { Portal, type JSX } from '@solidjs/web';
import { IconX } from './Icons';

export interface ModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidthClass?: string;
  children: JSX.Element;
}

export function Modal(props: ModalProps) {
  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') props.onClose();
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    },
  );

  return (
    <Show when={props.open}>
      <Portal>
        <div
          class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={props.title}
          onClick={(e) => {
            if (e.target === e.currentTarget) props.onClose();
          }}
        >
          <div
            class={`cadence-card flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl ${props.maxWidthClass ?? 'sm:max-w-lg'}`}
          >
            <div class="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
              <div class="min-w-0">
                <h2 class="text-base font-semibold tracking-tight text-ink">{props.title}</h2>
                <Show when={props.subtitle}>
                  <p class="mt-0.5 text-xs text-ink-muted">{props.subtitle}</p>
                </Show>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => props.onClose()}
                class="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-raised hover:text-ink"
              >
                <IconX size={18} />
              </button>
            </div>
            <div class="overflow-y-auto px-5 py-4">{props.children}</div>
          </div>
        </div>
      </Portal>
    </Show>
  );
}
