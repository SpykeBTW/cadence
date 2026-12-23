import {
  For,
  Loading,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onCleanup,
} from 'solid-js';
import { BaselineModal } from './components/BaselineModal';
import { EntryEditorModal } from './components/EntryEditorModal';
import {
  CadenceLogo,
  IconActivity,
  IconBarChart,
  IconClock,
  IconInbox,
  IconPlus,
  IconSettings,
  IconTag,
} from './components/Icons';
import { RelapseConfirmModal, type RelapseConfirmPayload } from './components/RelapseConfirmModal';
import { ToastProvider, useToast } from './components/ToastContext';
import { useLiveQuery } from './db/liveQuery';
import {
  DEFAULT_TRACKER_CONFIG_ID,
  createLogEntry,
  ensureTrackerConfig,
  getThemePreference,
  setThemePreference,
  softDeleteLogEntry,
} from './db/repository';
import { db, requestPersistentStorage } from './db/schema';
import {
  clearSyncCredentials,
  getLastSyncedAt,
  getSyncCredentials,
  runSyncCycle,
  type SyncCredentials,
} from './db/sync';
import type { EntryType, LogEntry, ThemePreference } from './domain/types';
import { InboxPage } from './pages/InboxPage';
import { SettingsPage, type UiSyncStatus } from './pages/SettingsPage';
import { StreakPage } from './pages/StreakPage';
import { TagsPage } from './pages/TagsPage';
import { TimelinePage } from './pages/TimelinePage';

const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage'), { export: 'AnalyticsPage' });

type NavTab = 'streak' | 'inbox' | 'timeline' | 'analytics' | 'tags' | 'settings';

function CadenceShell() {
  const toast = useToast();

  // Live Dexie tables
  const trackerConfig = useLiveQuery(
    () => db.trackerConfig.get(DEFAULT_TRACKER_CONFIG_ID).then((r) => r ?? null),
    null,
  );
  const categories = useLiveQuery(() => db.tagCategories.toArray(), []);
  const tags = useLiveQuery(() => db.tags.toArray(), []);
  const entries = useLiveQuery(() => db.logEntries.toArray(), []);
  const outbox = useLiveQuery(() => db.outbox.toArray(), []);

  // Navigation & live clock
  const [activeTab, setActiveTab] = createSignal<NavTab>('streak');
  const [nowMs, setNowMs] = createSignal(Date.now());

  // Theme & persistence
  const [theme, setTheme] = createSignal<ThemePreference>('dark');
  const [systemDark, setSystemDark] = createSignal(
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );
  const [storagePersisted, setStoragePersisted] = createSignal(false);

  // Modals
  const [baselineModalOpen, setBaselineModalOpen] = createSignal(false);
  const [entryModalOpen, setEntryModalOpen] = createSignal(false);
  const [editingEntry, setEditingEntry] = createSignal<LogEntry | null>(null);
  const [initialEntryType, setInitialEntryType] = createSignal<EntryType>('urge');
  const [initialSoloPreset, setInitialSoloPreset] = createSignal<'porn' | 'masturbation' | undefined>(
    undefined,
  );
  const [relapsePromptStreakMs, setRelapsePromptStreakMs] = createSignal<number | null>(null);

  // Sync state
  const [syncStatus, setSyncStatus] = createSignal<UiSyncStatus>('local');
  const [lastSyncedAt, setLastSyncedAt] = createSignal<number | null>(null);
  const [lastSyncError, setLastSyncError] = createSignal<string | null>(null);
  const [credentials, setCredentials] = createSignal<SyncCredentials | null>(null);

  let syncInFlight = false;
  let syncQueued = false;
  let syncDebounceTimer: number | undefined;

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.push({ message: 'Copied overwritten note to clipboard', durationMs: 3000 });
    } catch {
      toast.push({
        message: 'Could not copy automatically',
        detail: text.slice(0, 140),
        durationMs: 8000,
      });
    }
  };

  const triggerSync = async () => {
    if (!credentials()) return;
    if (syncInFlight) {
      syncQueued = true;
      return;
    }
    syncInFlight = true;
    setSyncStatus('syncing');
    setLastSyncError(null);

    try {
      const result = await runSyncCycle();
      setLastSyncedAt(result.lastSyncedAt);

      if (result.status === 'ok') {
        setSyncStatus('idle');
      } else if (result.status === 'unauthenticated') {
        setCredentials(null);
        setSyncStatus('local');
      } else {
        setSyncStatus(result.status);
        setLastSyncError(result.error ?? null);
      }

      for (const conflict of result.overwrittenThoughts) {
        toast.push({
          message: 'Sync updated a reflection from another device',
          detail: 'The newer version won. You can copy your previous note.',
          durationMs: 12000,
          actions: [
            {
              label: 'Copy overwritten note',
              onClick: () => copyToClipboard(conflict.overwrittenThoughts),
            },
          ],
        });
      }
    } finally {
      syncInFlight = false;
      if (syncQueued) {
        syncQueued = false;
        void triggerSync();
      }
    }
  };

  const handleSignedIn = async (creds: SyncCredentials) => {
    setCredentials(creds);
    setSyncStatus('idle');
    setLastSyncError(null);
    await triggerSync();
  };

  const handleSignedOut = async () => {
    window.clearTimeout(syncDebounceTimer);
    await clearSyncCredentials();
    setCredentials(null);
    setSyncStatus('local');
    setLastSyncError(null);
  };

  // Live 1s streak clock
  const clockInterval = window.setInterval(() => setNowMs(Date.now()), 1000);
  onCleanup(() => {
    window.clearInterval(clockInterval);
    window.clearTimeout(syncDebounceTimer);
  });

  // Initial config seed, storage persistence, saved theme & sync credentials load
  createEffect(
    () => undefined,
    () => {
      void ensureTrackerConfig();
      void getThemePreference().then((saved) => setTheme(saved));
      void requestPersistentStorage().then((granted) => setStoragePersisted(granted));
      void Promise.all([getSyncCredentials(), getLastSyncedAt()]).then(([creds, syncedAt]) => {
        setLastSyncedAt(syncedAt);
        if (creds) {
          setCredentials(creds);
          setSyncStatus('idle');
          void triggerSync();
        }
      });

      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onThemeChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
      mq.addEventListener('change', onThemeChange);

      const onFocus = () => {
        if (credentials()) void triggerSync();
      };
      const onVisibility = () => {
        if (document.visibilityState === 'visible' && credentials()) void triggerSync();
      };
      const onOnline = () => {
        if (credentials()) void triggerSync();
      };

      window.addEventListener('focus', onFocus);
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('online', onOnline);

      return () => {
        mq.removeEventListener('change', onThemeChange);
        window.removeEventListener('focus', onFocus);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('online', onOnline);
      };
    },
  );

  // Debounced background push when outbox changes while signed in
  const outboxSignature = createMemo(() => {
    const items = outbox();
    let maxUpdated = 0;
    for (const item of items) {
      if (item.updatedAt > maxUpdated) maxUpdated = item.updatedAt;
    }
    return `${items.length}:${maxUpdated}`;
  });

  createEffect(
    () => outboxSignature(),
    () => {
      if (!credentials() || outbox().length === 0) return;
      window.clearTimeout(syncDebounceTimer);
      syncDebounceTimer = window.setTimeout(() => {
        void triggerSync();
      }, 2500);
    },
  );

  const sidebarSyncLabel = createMemo(() => {
    const count = outbox().length;
    const status = syncStatus();
    if (status === 'syncing') return 'Syncing…';
    if (status === 'auth_expired') return 'Sign-in expired';
    if (status === 'upgrade_required') return 'Update required';
    if (status === 'offline') return count > 0 ? `Offline · ${count} queued` : 'Offline';
    if (status === 'error') return 'Sync error';
    if (credentials()) {
      const ts = lastSyncedAt();
      if (!ts) return 'Connected · Pending sync';
      const deltaSec = Math.max(0, Math.round((nowMs() - ts) / 1000));
      if (deltaSec < 60) return 'Synced · just now';
      if (deltaSec < 3600) return `Synced · ${Math.floor(deltaSec / 60)}m ago`;
      return `Synced · ${Math.floor(deltaSec / 3600)}h ago`;
    }
    return 'Local-only · Offline-ready';
  });

  const isDark = createMemo(() => {
    const pref = theme();
    return pref === 'system' ? systemDark() : pref === 'dark';
  });

  createEffect(
    () => isDark(),
    (dark) => {
      document.documentElement.classList.toggle('dark', dark);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', dark ? '#0d1015' : '#f6f6f3');
    },
  );

  const handleChangeTheme = async (next: ThemePreference) => {
    setTheme(next);
    await setThemePreference(next);
  };

  const incompleteCount = createMemo(
    () => entries().filter((e) => e.deletedAt === null && e.isComplete === 0).length,
  );

  const baselineStartedAt = () => trackerConfig()?.startedAt ?? nowMs();

  const handleQuickUrge = async () => {
    const entry = await createLogEntry({
      entryType: 'urge',
      isComplete: 0,
    });
    toast.push({
      message: 'Logged urge',
      detail: 'Saved to your Inbox for optional context later.',
      durationMs: 7000,
      actions: [
        {
          label: 'Add details',
          onClick: () => {
            setEditingEntry(entry);
            setEntryModalOpen(true);
          },
        },
        {
          label: 'Undo',
          tone: 'muted',
          onClick: async () => {
            await softDeleteLogEntry(entry.id);
          },
        },
      ],
    });
  };

  const handleConfirmRelapse = async (payload: RelapseConfirmPayload) => {
    const entry = await createLogEntry({
      entryType: 'solo',
      occurredAt: payload.occurredAt,
      watchedPorn: true,
      masturbated: payload.masturbated,
      orgasmed: payload.orgasmed,
      durationMinutes: payload.durationMinutes,
      isComplete: 0,
    });
    setRelapsePromptStreakMs(null);
    toast.push({
      message: 'Logged porn relapse',
      detail: 'Streak recalculated from events. Add details whenever ready.',
      durationMs: 7000,
      actions: [
        {
          label: 'Add details',
          onClick: () => {
            setEditingEntry(entry);
            setEntryModalOpen(true);
          },
        },
        {
          label: 'Undo',
          tone: 'muted',
          onClick: async () => {
            await softDeleteLogEntry(entry.id);
          },
        },
      ],
    });
  };

  const openNewEntry = (preset?: 'urge' | 'check_in' | 'masturbation' | 'sex') => {
    setEditingEntry(null);
    if (preset === 'masturbation') {
      setInitialEntryType('solo');
      setInitialSoloPreset('masturbation');
    } else if (preset) {
      setInitialEntryType(preset);
      setInitialSoloPreset(undefined);
    } else {
      setInitialEntryType('urge');
      setInitialSoloPreset(undefined);
    }
    setEntryModalOpen(true);
  };

  const openEditEntry = (entry: LogEntry) => {
    setEditingEntry(entry);
    setEntryModalOpen(true);
  };

  const navItems: { id: NavTab; label: string; icon: typeof IconActivity }[] = [
    { id: 'streak', label: 'Streak', icon: IconActivity },
    { id: 'inbox', label: 'Inbox', icon: IconInbox },
    { id: 'timeline', label: 'Timeline', icon: IconClock },
    { id: 'analytics', label: 'Analytics', icon: IconBarChart },
    { id: 'tags', label: 'Tags', icon: IconTag },
    { id: 'settings', label: 'Settings', icon: IconSettings },
  ];

  return (
    <div class="min-h-dvh bg-canvas text-ink">
      {/* Desktop Sidebar */}
      <aside class="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border bg-surface lg:flex">
        <div class="flex items-center gap-3 px-5 py-5">
          <CadenceLogo size={30} />
          <div class="min-w-0">
            <p class="text-sm font-semibold tracking-tight text-ink">Cadence</p>
            <p class="text-[11px] text-ink-faint">Porn recovery journal</p>
          </div>
        </div>

        <div class="px-3.5 pb-3">
          <button
            type="button"
            id="sidebar-log-btn"
            onClick={() => openNewEntry()}
            class="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface-raised px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-border-strong"
          >
            <IconPlus size={15} />
            Log entry
          </button>
        </div>

        <nav class="flex-1 space-y-1 px-3 py-1" aria-label="Primary navigation">
          <For each={navItems}>
            {(item) => {
              const Icon = item.icon;
              const isActive = () => activeTab() === item.id;
              return (
                <button
                  type="button"
                  id={`nav-${item.id}`}
                  onClick={() => setActiveTab(item.id)}
                  class={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    isActive()
                      ? 'bg-surface-raised text-ink'
                      : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
                  }`}
                >
                  <span class="flex items-center gap-3">
                    <Icon size={17} class={isActive() ? 'text-accent' : 'text-ink-faint'} />
                    {item.label}
                  </span>
                  <Show when={item.id === 'inbox' && incompleteCount() > 0}>
                    <span class="rounded-full bg-urge-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-urge tabular-nums">
                      {incompleteCount()}
                    </span>
                  </Show>
                </button>
              );
            }}
          </For>
        </nav>

        <div class="border-t border-border px-5 py-3.5 text-[11px] text-ink-faint">
          <p class="font-mono tabular-nums">
            {outbox().length} {outbox().length === 1 ? 'change' : 'changes'} in outbox
          </p>
          <p class="mt-0.5 truncate">{sidebarSyncLabel()}</p>
        </div>
      </aside>

      {/* Mobile Header */}
      <header class="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-surface/95 px-4 py-3 backdrop-blur-md lg:hidden">
        <div class="flex items-center gap-2.5">
          <CadenceLogo size={26} />
          <span class="text-sm font-semibold tracking-tight text-ink">Cadence</span>
        </div>
        <button
          type="button"
          onClick={() => openNewEntry()}
          class="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-raised px-3 py-1.5 text-xs font-semibold text-ink"
        >
          <IconPlus size={14} />
          Log
        </button>
      </header>

      {/* Main Content Area */}
      <main class="mx-auto max-w-5xl px-4 pt-6 pb-24 sm:px-6 lg:ml-60 lg:px-10 lg:py-9">
        <Switch>
          <Match when={activeTab() === 'streak'}>
            <StreakPage
              config={trackerConfig()}
              entries={entries()}
              incompleteCount={incompleteCount()}
              nowMs={nowMs()}
              onEditBaseline={() => setBaselineModalOpen(true)}
              onQuickUrge={handleQuickUrge}
              onQuickRelapse={(currentStreakMs) => setRelapsePromptStreakMs(currentStreakMs)}
              onQuickContext={(preset) => openNewEntry(preset)}
              onOpenAnalytics={() => setActiveTab('analytics')}
              onOpenInbox={() => setActiveTab('inbox')}
            />
          </Match>

          <Match when={activeTab() === 'inbox'}>
            <InboxPage
              entries={entries()}
              nowMs={nowMs()}
              onEditEntry={openEditEntry}
            />
          </Match>

          <Match when={activeTab() === 'timeline'}>
            <TimelinePage
              categories={categories()}
              tags={tags()}
              entries={entries()}
              onEditEntry={openEditEntry}
              onNewEntry={() => openNewEntry()}
            />
          </Match>

          <Match when={activeTab() === 'analytics'}>
            <Loading
              fallback={
                <div class="cadence-card rounded-2xl p-8 text-center text-sm text-ink-muted">
                  Loading analytics…
                </div>
              }
            >
              <AnalyticsPage
                startedAt={baselineStartedAt()}
                categories={categories()}
                tags={tags()}
                entries={entries()}
                nowMs={nowMs()}
                isDark={isDark()}
              />
            </Loading>
          </Match>

          <Match when={activeTab() === 'tags'}>
            <TagsPage categories={categories()} tags={tags()} />
          </Match>

          <Match when={activeTab() === 'settings'}>
            <SettingsPage
              theme={theme()}
              onChangeTheme={handleChangeTheme}
              trackerConfig={trackerConfig()}
              onEditBaseline={() => setBaselineModalOpen(true)}
              categories={categories()}
              tags={tags()}
              entries={entries()}
              outbox={outbox()}
              storagePersisted={storagePersisted()}
              syncStatus={syncStatus()}
              lastSyncedAt={lastSyncedAt()}
              lastSyncError={lastSyncError()}
              isSignedIn={credentials() !== null}
              currentSessionId={credentials()?.sessionId ?? null}
              serverUrl={credentials()?.serverUrl ?? ''}
              onSyncNow={triggerSync}
              onSignedIn={handleSignedIn}
              onSignedOut={handleSignedOut}
            />
          </Match>
        </Switch>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        class="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-border bg-surface/95 px-1 py-1.5 backdrop-blur-md lg:hidden"
        aria-label="Mobile navigation"
      >
        <For each={navItems}>
          {(item) => {
            const Icon = item.icon;
            const isActive = () => activeTab() === item.id;
            return (
              <button
                type="button"
                onClick={() => setActiveTab(item.id)}
                class={`relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] font-medium transition ${
                  isActive() ? 'text-accent' : 'text-ink-faint hover:text-ink'
                }`}
              >
                <Icon size={17} />
                <span>{item.label}</span>
                <Show when={item.id === 'inbox' && incompleteCount() > 0}>
                  <span class="absolute top-1 right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-urge px-1 font-mono text-[9px] font-bold text-slate-950">
                    {incompleteCount()}
                  </span>
                </Show>
              </button>
            );
          }}
        </For>
      </nav>

      {/* Modals */}
      <BaselineModal
        open={baselineModalOpen()}
        config={trackerConfig()}
        onClose={() => setBaselineModalOpen(false)}
      />

      <RelapseConfirmModal
        open={relapsePromptStreakMs() !== null}
        currentStreakMs={relapsePromptStreakMs() ?? 0}
        onCancel={() => setRelapsePromptStreakMs(null)}
        onConfirm={handleConfirmRelapse}
      />

      <EntryEditorModal
        open={entryModalOpen()}
        editingEntry={editingEntry()}
        initialEntryType={initialEntryType()}
        initialSoloPreset={initialSoloPreset()}
        startedAt={baselineStartedAt()}
        categories={categories()}
        tags={tags()}
        onClose={() => setEntryModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <CadenceShell />
    </ToastProvider>
  );
}
