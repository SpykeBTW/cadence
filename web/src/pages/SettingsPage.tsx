import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import {
  ApiError,
  type SessionInfoDto,
  fetchSyncTransport,
  normalizeServerUrl,
} from '../api/client';
import {
  exportDatabaseToEnvelope,
  importDatabaseFromEnvelope,
  type ImportMode,
  type ImportSummary,
} from '../db/exportImport';
import {
  type SyncCredentials,
  getSyncCredentials,
  saveSyncCredentials,
  suggestDeviceName,
} from '../db/sync';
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
  IconRotateCcw,
  IconSun,
  IconTrash,
  IconUpload,
} from '../components/Icons';
import { useToast } from '../components/ToastContext';

export type UiSyncStatus =
  | 'local'
  | 'idle'
  | 'syncing'
  | 'offline'
  | 'auth_expired'
  | 'upgrade_required'
  | 'error';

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
  syncStatus: UiSyncStatus;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  isSignedIn: boolean;
  currentSessionId: string | null;
  serverUrl: string;
  onSyncNow: () => Promise<void>;
  onSignedIn: (creds: SyncCredentials) => Promise<void>;
  onSignedOut: () => Promise<void>;
}

export function SettingsPage(props: SettingsPageProps) {
  const toast = useToast();
  const [importMode, setImportMode] = createSignal<ImportMode>('merge');
  const [importing, setImporting] = createSignal(false);
  const [lastImport, setLastImport] = createSignal<ImportSummary | null>(null);
  const [importError, setImportError] = createSignal<string | null>(null);
  let fileInputRef: HTMLInputElement | undefined;

  // Sync & Auth form state
  const [serverUrlInput, setServerUrlInput] = createSignal(props.serverUrl);
  const [deviceNameInput, setDeviceNameInput] = createSignal(suggestDeviceName());
  const [passwordInput, setPasswordInput] = createSignal('');
  const [authSubmitting, setAuthSubmitting] = createSignal(false);
  const [authError, setAuthError] = createSignal<string | null>(null);
  const [sessions, setSessions] = createSignal<SessionInfoDto[]>([]);
  const [sessionsLoading, setSessionsLoading] = createSignal(false);
  const [sessionsError, setSessionsError] = createSignal<string | null>(null);

  const loadSessions = async () => {
    const creds = await getSyncCredentials();
    if (!creds) {
      setSessions([]);
      return;
    }
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const list = await fetchSyncTransport.listSessions(creds.serverUrl, creds.token);
      setSessions(list);
    } catch (err) {
      setSessionsError(
        err instanceof Error ? err.message : 'Unable to load active device sessions.',
      );
    } finally {
      setSessionsLoading(false);
    }
  };

  createEffect(
    () => props.isSignedIn,
    (signedIn) => {
      if (signedIn) {
        void loadSessions();
      } else {
        setSessions([]);
      }
    },
  );

  const handleLogin = async (e: SubmitEvent) => {
    e.preventDefault();
    const password = passwordInput();
    const deviceName = deviceNameInput().trim();
    if (!password) {
      setAuthError('Enter your server password.');
      return;
    }
    if (!deviceName) {
      setAuthError('Enter a device name to identify this browser.');
      return;
    }

    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const normalizedUrl = normalizeServerUrl(serverUrlInput());
      const res = await fetchSyncTransport.login(normalizedUrl, password, deviceName);
      const creds: SyncCredentials = {
        serverUrl: normalizedUrl,
        token: res.token,
        sessionId: res.session_id,
        deviceName,
      };
      await saveSyncCredentials(creds);
      setPasswordInput('');
      await props.onSignedIn(creds);
      toast.push({
        message: 'Connected to self-hosted server',
        detail: `Signed in as "${deviceName}".`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) setAuthError('Incorrect password.');
        else if (err.status === 429) setAuthError('Too many attempts. Wait a minute and try again.');
        else if (err.status === 503) setAuthError('Server password (APP_PASSWORD_HASH) is not configured yet.');
        else setAuthError(err.message);
      } else {
        setAuthError(
          err instanceof Error
            ? `Could not reach server: ${err.message}`
            : 'Could not reach server.',
        );
      }
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    const creds = await getSyncCredentials();
    if (creds) {
      try {
        await fetchSyncTransport.logout(creds.serverUrl, creds.token);
      } catch {
        // Offline or already revoked — still clear local credentials safely
      }
    }
    await props.onSignedOut();
    toast.push({
      message: 'Signed out of server sync',
      detail: 'Your local data remains safely stored on this device.',
    });
  };

  const handleRevokeSession = async (session: SessionInfoDto) => {
    const creds = await getSyncCredentials();
    if (!creds) return;
    try {
      await fetchSyncTransport.revokeSession(creds.serverUrl, creds.token, session.id);
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
      toast.push({
        message: `Revoked "${session.device_name}"`,
        detail: 'That device will need to sign in again to sync.',
      });
    } catch (err) {
      setSessionsError(err instanceof Error ? err.message : 'Failed to revoke session.');
    }
  };

  const statusBadge = createMemo(() => {
    switch (props.syncStatus) {
      case 'syncing':
        return { label: 'Syncing…', cls: 'border-accent/40 bg-accent-soft text-accent' };
      case 'idle':
        return { label: 'Connected', cls: 'border-accent/40 bg-accent-soft text-accent' };
      case 'offline':
        return { label: 'Offline', cls: 'border-urge/40 bg-urge-soft text-urge' };
      case 'auth_expired':
        return { label: 'Sign-in expired', cls: 'border-relapse/40 bg-relapse-soft text-relapse' };
      case 'upgrade_required':
        return { label: 'Update required', cls: 'border-urge/40 bg-urge-soft text-urge' };
      case 'error':
        return { label: 'Sync error', cls: 'border-relapse/40 bg-relapse-soft text-relapse' };
      default:
        return { label: 'Local-only', cls: 'border-border bg-surface-subtle text-ink-faint' };
    }
  });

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
      detail: 'Includes all active records and soft-delete tombstones (schema v2).',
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
              Full schema v2 backup (v1 imports supported) including soft-delete tombstones so
              sync history remains lossless.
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

      {/* Self-Hosted Server Sync & Devices */}
      <div class="cadence-card space-y-5 rounded-2xl p-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 class="text-base font-semibold text-ink">Self-Hosted Server Sync &amp; Devices</h2>
            <p class="mt-0.5 text-xs text-ink-muted">
              Sync urges, relapses, tags, and baseline across devices via your Cadence server.
            </p>
          </div>
          <span class={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${statusBadge().cls}`}>
            {statusBadge().label}
          </span>
        </div>

        <Show when={props.syncStatus === 'upgrade_required'}>
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-urge/40 bg-urge-soft px-4 py-3 text-xs text-ink">
            <p>
              This app version uses an outdated sync protocol. Reload to update before syncing.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              class="rounded-lg bg-urge px-3 py-1.5 font-semibold text-slate-950"
            >
              Reload app
            </button>
          </div>
        </Show>

        <div class="space-y-2 text-xs text-ink-muted">
          <div class="flex items-center justify-between border-b border-border/60 py-2">
            <span>Browser persistent storage</span>
            <span class="font-mono text-ink">
              {props.storagePersisted ? 'Granted' : 'Best-effort'}
            </span>
          </div>
          <div class="flex items-center justify-between border-b border-border/60 py-2">
            <span>Outbox mutations queued for sync</span>
            <span class="font-mono font-medium text-accent tabular-nums">
              {props.outbox.length}
            </span>
          </div>
          <div class="flex items-center justify-between py-2">
            <span>Last successful sync</span>
            <span class="font-mono text-ink">
              {props.lastSyncedAt ? new Date(props.lastSyncedAt).toLocaleString() : 'Never'}
            </span>
          </div>
        </div>

        <Show when={props.lastSyncError}>
          <p class="rounded-xl border border-relapse/30 bg-relapse-soft px-3.5 py-2 text-xs text-relapse">
            {props.lastSyncError}
          </p>
        </Show>

        <Show
          when={props.isSignedIn && props.syncStatus !== 'auth_expired'}
          fallback={
            <form onSubmit={handleLogin} class="space-y-3 border-t border-border pt-4">
              <p class="text-xs font-medium text-ink">
                {props.syncStatus === 'auth_expired'
                  ? 'Your session expired or was revoked. Sign in again to resume syncing.'
                  : 'Connect this browser to your self-hosted Cadence server'}
              </p>

              <div class="grid gap-3 sm:grid-cols-2">
                <label class="block text-xs">
                  <span class="text-ink-muted">Server URL (optional)</span>
                  <input
                    type="text"
                    value={serverUrlInput()}
                    onInput={(e) => setServerUrlInput(e.currentTarget.value)}
                    placeholder="Same origin (default)"
                    class="mt-1 w-full rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                  />
                </label>

                <label class="block text-xs">
                  <span class="text-ink-muted">Device name</span>
                  <input
                    type="text"
                    value={deviceNameInput()}
                    onInput={(e) => setDeviceNameInput(e.currentTarget.value)}
                    placeholder="e.g. Pixel 9"
                    class="mt-1 w-full rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                  />
                </label>
              </div>

              <label class="block text-xs">
                <span class="text-ink-muted">Server password</span>
                <input
                  type="password"
                  value={passwordInput()}
                  onInput={(e) => setPasswordInput(e.currentTarget.value)}
                  placeholder="Enter your APP_PASSWORD"
                  autocomplete="current-password"
                  class="mt-1 w-full rounded-xl border border-border bg-surface-subtle px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
              </label>

              <Show when={authError()}>
                <p class="rounded-xl border border-relapse/30 bg-relapse-soft px-3.5 py-2 text-xs text-relapse">
                  {authError()}
                </p>
              </Show>

              <div class="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={authSubmitting()}
                  class="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-50"
                >
                  {authSubmitting() ? 'Connecting…' : 'Connect & sync'}
                </button>
                <span class="text-[11px] text-ink-faint">
                  Local-only data stays intact until you choose to connect.
                </span>
              </div>
            </form>
          }
        >
          <div class="space-y-4 border-t border-border pt-4">
            <div class="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={props.syncStatus === 'syncing'}
                onClick={() => void props.onSyncNow()}
                class="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-on-accent transition hover:brightness-105 disabled:opacity-50"
              >
                <IconRotateCcw size={14} />
                {props.syncStatus === 'syncing' ? 'Syncing…' : 'Sync now'}
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                class="rounded-xl border border-border bg-surface-raised px-4 py-2 text-xs font-medium text-ink transition hover:border-border-strong"
              >
                Sign out
              </button>
            </div>

            <div class="space-y-2.5">
              <div class="flex items-center justify-between">
                <h3 class="text-xs font-semibold tracking-wider text-ink-faint uppercase">
                  Active devices
                </h3>
                <button
                  type="button"
                  disabled={sessionsLoading()}
                  onClick={() => void loadSessions()}
                  class="text-[11px] font-medium text-accent hover:underline disabled:opacity-50"
                >
                  {sessionsLoading() ? 'Refreshing…' : 'Refresh'}
                </button>
              </div>

              <Show when={sessionsError()}>
                <p class="rounded-xl border border-relapse/30 bg-relapse-soft px-3 py-2 text-xs text-relapse">
                  {sessionsError()}
                </p>
              </Show>

              <div class="space-y-2">
                <For each={sessions()}>
                  {(sess) => {
                    const isCurrent = () =>
                      sess.is_current || sess.id === props.currentSessionId;
                    return (
                      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-xs">
                        <div class="min-w-0">
                          <p class="font-medium text-ink">
                            {sess.device_name}
                            <Show when={isCurrent()}>
                              <span class="ml-2 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                                This device
                              </span>
                            </Show>
                          </p>
                          <p class="mt-0.5 text-[11px] text-ink-faint">
                            Last active {new Date(sess.last_used_at).toLocaleString()}
                          </p>
                        </div>
                        <Show when={!isCurrent()}>
                          <button
                            type="button"
                            onClick={() => void handleRevokeSession(sess)}
                            class="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium text-relapse transition hover:bg-relapse-soft"
                          >
                            <IconTrash size={13} />
                            Revoke
                          </button>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </div>
        </Show>
      </div>
    </section>
  );
}
