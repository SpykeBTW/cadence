import { For, Show, createMemo, createSignal } from 'solid-js';
import {
  exportDatabaseToEnvelope,
  importDatabaseFromEnvelope,
  type ImportMode,
  type ImportSummary,
} from '../db/exportImport';
import { formatDateShort } from '../domain/time';
import type {
  LogEntry,
  OutboxRecord,
  Tag,
  TagCategory,
  ThemePreference,
  TrackerConfig,
} from '../domain/types';
import {
  IconDownload,
  IconEdit,
  IconMonitor,
  IconMoon,
  IconSun,
  IconUpload,
} from '../components/Icons';
import { useToast } from '../components/ToastContext';

export interface SettingsPageProps {
  theme: ThemePreference;
  onChangeTheme: (theme: ThemePreference) => void;
  trackerConfig: TrackerConfig | null;
  onEditBaseline: () => void;
  categories: TagCategory[];
  tags: Tag[];
  entries: LogEntry[];
  outbox: OutboxRecord[];
  storagePersisted: boolean;
}

export function SettingsPage(props: SettingsPageProps) {
  const toast = useToast();
  const [importMode, setImportMode] = createSignal<ImportMode>('merge');
  const [importing, setImporting] = createSignal(false);
  const [lastImport, setLastImport] = createSignal<ImportSummary | null>(null);
  const [importError, setImportError] = createSignal<string | null>(null);
  let fileInputRef: HTMLInputElement | undefined;

  const stats = createMemo(() => {
    const tombstones =
      props.categories.filter((x) => x.deletedAt !== null).length +
      props.tags.filter((x) => x.deletedAt !== null).length +
      props.entries.filter((x) => x.deletedAt !== null).length;
    return {
      categories: props.categories.filter((x) => x.deletedAt === null).length,
      tags: props.tags.filter((x) => x.deletedAt === null).length,
      entries: props.entries.filter((x) => x.deletedAt === null).length,
      tombstones,
    };
  });

  const handleExport = async () => {
    const envelope = await exportDatabaseToEnvelope();
    const json = JSON.stringify(envelope, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cadence-backup-${dateStamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.push({
      message: 'Exported JSON backup',
      detail: 'Includes all active records and soft-delete tombstones (schema v1).',
    });
  };

  const handleImportFile = async (file: File) => {
    setImporting(true);
    setImportError(null);
    setLastImport(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const summary = await importDatabaseFromEnvelope(parsed, importMode());
      setLastImport(summary);
      toast.push({
        message:
          summary.mode === 'replace'
            ? 'Local database replaced from backup'
            : 'Backup merged into local database',
        detail: `${summary.configImported ? 'Baseline updated · ' : ''}${summary.entriesImported} entries imported.`,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse backup file.');
    } finally {
      setImporting(false);
      if (fileInputRef) fileInputRef.value = '';
    }
  };

  const themes: { id: ThemePreference; label: string; icon: typeof IconMoon }[] = [
    { id: 'dark', label: 'Dark', icon: IconMoon },
    { id: 'light', label: 'Light', icon: IconSun },
    { id: 'system', label: 'System', icon: IconMonitor },
  ];

  return (
    <section class="space-y-6">
      <div>
        <h1 class="text-2xl font-semibold tracking-tight text-ink">Settings &amp; Data</h1>
        <p class="mt-1 text-sm text-ink-muted">
          Appearance, portable JSON backups, and local storage status.
        </p>
      </div>

      {/* Recovery Baseline & Reminder */}
      <div class="cadence-card rounded-2xl p-5">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 class="text-base font-semibold text-ink">Recovery baseline &amp; reminder</h2>
            <p class="mt-0.5 text-xs text-ink-muted">
              Start date used for porn-free streak math and your optional personal reminder.
            </p>
          </div>
          <button
            type="button"
            onClick={props.onEditBaseline}
            class="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-raised px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-border-strong"
          >
            <IconEdit size={14} />
            Edit
          </button>
        </div>

        <div class="mt-4 grid gap-3 sm:grid-cols-2">
          <div class="rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5">
            <p class="text-[10px] tracking-wider text-ink-faint uppercase">Porn-free start date</p>
            <p class="mt-0.5 font-mono text-sm font-semibold text-ink tabular-nums">
              {props.trackerConfig ? formatDateShort(props.trackerConfig.startedAt) : '—'}
            </p>
          </div>
          <div class="rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5">
            <p class="text-[10px] tracking-wider text-ink-faint uppercase">Personal reminder</p>
            <p class="mt-0.5 truncate text-xs text-ink-muted">
              {props.trackerConfig?.reminderNote || 'Not set'}
            </p>
          </div>
        </div>
      </div>

      {/* Appearance */}
      <div class="cadence-card rounded-2xl p-5">
        <h2 class="text-base font-semibold text-ink">Appearance</h2>
        <p class="mt-0.5 text-xs text-ink-muted">
          Cadence defaults to a quiet dark palette and can follow your system theme.
        </p>

        <div class="mt-4 inline-grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-surface-subtle p-1">
          <For each={themes}>
            {(item) => {
              const Icon = item.icon;
              return (
                <button
                  type="button"
                  onClick={() => props.onChangeTheme(item.id)}
                  class={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition ${
                    props.theme === item.id
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Icon size={14} />
                  {item.label}
                </button>
              );
            }}
          </For>
        </div>
      </div>

      {/* JSON Export & Import */}
      <div class="cadence-card space-y-5 rounded-2xl p-5">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 class="text-base font-semibold text-ink">JSON Export &amp; Import</h2>
            <p class="mt-0.5 text-xs text-ink-muted">
              Full schema v1 backup including soft-delete tombstones so sync history remains
              lossless.
            </p>
          </div>
          <button
            type="button"
            id="export-json-btn"
            onClick={handleExport}
            class="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-on-accent transition hover:brightness-105"
          >
            <IconDownload size={15} />
            Export JSON backup
          </button>
        </div>

        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div class="rounded-xl border border-border bg-surface-subtle px-3 py-2.5">
            <p class="text-[10px] tracking-wider text-ink-faint uppercase">Categories</p>
            <p class="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
              {stats().categories}
            </p>
          </div>
          <div class="rounded-xl border border-border bg-surface-subtle px-3 py-2.5">
            <p class="text-[10px] tracking-wider text-ink-faint uppercase">Tags</p>
            <p class="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
              {stats().tags}
            </p>
          </div>
          <div class="rounded-xl border border-border bg-surface-subtle px-3 py-2.5">
            <p class="text-[10px] tracking-wider text-ink-faint uppercase">Logs</p>
            <p class="mt-0.5 font-mono text-base font-semibold text-ink tabular-nums">
              {stats().entries}
            </p>
          </div>
          <div class="rounded-xl border border-border bg-surface-subtle px-3 py-2.5">
            <p class="text-[10px] tracking-wider text-ink-faint uppercase">Tombstones</p>
            <p class="mt-0.5 font-mono text-base font-semibold text-ink-muted tabular-nums">
              {stats().tombstones}
            </p>
          </div>
        </div>

        <div class="border-t border-border pt-4">
          <p class="text-xs font-medium text-ink">Restore from JSON backup</p>
          <div class="mt-2.5 grid gap-2.5 sm:grid-cols-2">
            <label
              class={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition ${
                importMode() === 'merge'
                  ? 'border-accent bg-accent-soft/50 text-ink'
                  : 'border-border bg-surface-subtle text-ink-muted'
              }`}
            >
              <input
                type="radio"
                name="import-mode"
                checked={importMode() === 'merge'}
                onChange={() => setImportMode('merge')}
                class="mt-0.5 accent-accent"
              />
              <div>
                <span class="font-semibold text-ink">Merge (LWW by UUID)</span>
                <p class="mt-0.5 text-[11px] text-ink-muted">
                  Adds missing records and updates only if the backup timestamp is newer.
                </p>
              </div>
            </label>

            <label
              class={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition ${
                importMode() === 'replace'
                  ? 'border-relapse bg-relapse-soft/50 text-ink'
                  : 'border-border bg-surface-subtle text-ink-muted'
              }`}
            >
              <input
                type="radio"
                name="import-mode"
                checked={importMode() === 'replace'}
                onChange={() => setImportMode('replace')}
                class="mt-0.5 accent-relapse"
              />
              <div>
                <span class="font-semibold text-ink">Replace local database</span>
                <p class="mt-0.5 text-[11px] text-ink-muted">
                  Clears local data and loads the backup cleanly. Enqueues records for future sync.
                </p>
              </div>
            </label>
          </div>

          <div class="mt-3.5 flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              class="hidden"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) handleImportFile(file);
              }}
            />
            <button
              type="button"
              disabled={importing()}
              onClick={() => fileInputRef?.click()}
              class="inline-flex items-center gap-2 rounded-xl border border-border bg-surface-raised px-4 py-2 text-xs font-medium text-ink transition hover:border-border-strong disabled:opacity-50"
            >
              <IconUpload size={15} />
              {importing() ? 'Importing...' : 'Choose JSON file'}
            </button>
          </div>

          <Show when={importError()}>
            <p class="mt-3 rounded-xl border border-relapse/30 bg-relapse-soft px-3.5 py-2 text-xs text-relapse">
              {importError()}
            </p>
          </Show>

          <Show when={lastImport()}>
            {(s) => (
              <p class="mt-3 rounded-xl border border-accent/30 bg-accent-soft/60 px-3.5 py-2 text-xs text-ink">
                Imported {s().configImported ? 'recovery baseline, ' : ''}
                {s().categoriesImported} categories, {s().tagsImported} tags, and{' '}
                {s().entriesImported} logs
                {s().skippedOlder > 0 ? ` (${s().skippedOlder} older local-beaten rows skipped)` : ''}.
              </p>
            )}
          </Show>
        </div>
      </div>

      {/* Offline Storage & Sync Readiness */}
      <div class="cadence-card rounded-2xl p-5">
        <h2 class="text-base font-semibold text-ink">Offline Storage &amp; Sync Readiness</h2>
        <div class="mt-3 space-y-2 text-xs text-ink-muted">
          <div class="flex items-center justify-between border-b border-border/60 py-2">
            <span>Browser persistent storage</span>
            <span class="font-mono text-ink">
              {props.storagePersisted ? 'Granted' : 'Best-effort'}
            </span>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 py-2">
            <span>Outbox mutations queued for Phase 2 sync</span>
            <span class="font-mono font-medium text-accent tabular-nums">
              {props.outbox.length}
            </span>
          </div>
          <div class="flex items-center justify-between py-2">
            <span>Self-hosted server sync</span>
            <span class="rounded-md border border-border bg-surface-subtle px-2 py-0.5 text-[11px] text-ink-faint">
              Local-only (Phase 1)
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
