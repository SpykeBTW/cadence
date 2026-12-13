import {
  For,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from 'solid-js';
import { EntryEditorModal } from './components/EntryEditorModal';
import { HabitModal } from './components/HabitModal';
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
import { RelapseConfirmModal } from './components/RelapseConfirmModal';
import { ToastProvider, useToast } from './components/ToastContext';
import { useLiveQuery } from './db/liveQuery';
import {
  createLogEntry,
  getThemePreference,
  setThemePreference,
  softDeleteLogEntry,
} from './db/repository';
import { db, requestPersistentStorage } from './db/schema';
import type { Habit, LogEntry, ThemePreference } from './domain/types';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { InboxPage } from './pages/InboxPage';
import { SettingsPage } from './pages/SettingsPage';
import { StreaksPage } from './pages/StreaksPage';
import { TagsPage } from './pages/TagsPage';
import { TimelinePage } from './pages/TimelinePage';

type NavTab = 'streaks' | 'inbox' | 'timeline' | 'analytics' | 'tags' | 'settings';

function CadenceShell() {
  const toast = useToast();

  // Live Dexie tables
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const categories = useLiveQuery(() => db.tagCategories.toArray(), []);
  const tags = useLiveQuery(() => db.tags.toArray(), []);
  const entries = useLiveQuery(() => db.logEntries.toArray(), []);
  const outbox = useLiveQuery(() => db.outbox.toArray(), []);

  // Navigation & live clock
  const [activeTab, setActiveTab] = createSignal<NavTab>('streaks');
  const [nowMs, setNowMs] = createSignal(Date.now());
  const [selectedAnalyticsHabitId, setSelectedAnalyticsHabitId] = createSignal<string | null>(null);

  // Theme & persistence
  const [theme, setTheme] = createSignal<ThemePreference>('dark');
  const [systemDark, setSystemDark] = createSignal(
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );
  const [storagePersisted, setStoragePersisted] = createSignal(false);

  // Modals
  const [habitModalOpen, setHabitModalOpen] = createSignal(false);
  const [editingHabit, setEditingHabit] = createSignal<Habit | null>(null);
  const [entryModalOpen, setEntryModalOpen] = createSignal(false);
  const [editingEntry, setEditingEntry] = createSignal<LogEntry | null>(null);
  const [relapsePrompt, setRelapsePrompt] = createSignal<{
    habit: Habit;
    currentStreakMs: number;
  } | null>(null);

  // Live 1s streak clock
  const clockInterval = window.setInterval(() => setNowMs(Date.now()), 1000);
  onCleanup(() => window.clearInterval(clockInterval));

  // Initial storage persistence & saved theme load
  createEffect(
    () => undefined,
    () => {
      void getThemePreference().then((saved) => setTheme(saved));
      void requestPersistentStorage().then((granted) => setStoragePersisted(granted));

      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
  );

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

  // Incomplete logs badge count (excludes entries of soft-deleted habits)
  const incompleteCount = createMemo(() => {
    const activeHabitIds = new Set(
      habits()
        .filter((h) => h.deletedAt === null)
        .map((h) => h.id),
    );
    return entries().filter(
      (e) => e.deletedAt === null && e.isComplete === 0 && activeHabitIds.has(e.habitId),
    ).length;
  });

  const hasVisibleHabits = createMemo(() =>
    habits().some((h) => h.deletedAt === null),
  );

  const handleQuickUrge = async (habit: Habit) => {
    const entry = await createLogEntry({
      habitId: habit.id,
      entryType: 'urge',
      isComplete: 0,
    });
    toast.push({
      message: `Logged urge for ${habit.name}`,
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

  const handleConfirmRelapse = async (habit: Habit, occurredAt: number) => {
    const entry = await createLogEntry({
      habitId: habit.id,
      entryType: 'relapse',
      occurredAt,
      isComplete: 0,
    });
    setRelapsePrompt(null);
    toast.push({
      message: `Logged relapse for ${habit.name}`,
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

  const openNewHabit = () => {
    setEditingHabit(null);
    setHabitModalOpen(true);
  };

  const openEditHabit = (habit: Habit) => {
    setEditingHabit(habit);
    setHabitModalOpen(true);
  };

  const openNewEntry = () => {
    setEditingEntry(null);
    setEntryModalOpen(true);
  };

  const openEditEntry = (entry: LogEntry) => {
    setEditingEntry(entry);
    setEntryModalOpen(true);
  };

  const navItems: { id: NavTab; label: string; icon: typeof IconActivity }[] = [
    { id: 'streaks', label: 'Streaks', icon: IconActivity },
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
            <p class="text-[11px] text-ink-faint">Local-first journal</p>
          </div>
        </div>

        <div class="px-3.5 pb-3">
          <button
            type="button"
            id="sidebar-log-btn"
            disabled={!hasVisibleHabits()}
            onClick={openNewEntry}
            class="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface-raised px-3.5 py-2 text-xs font-semibold text-ink transition hover:border-border-strong disabled:opacity-40"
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
          <p class="mt-0.5">IndexedDB · Offline-ready</p>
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
          disabled={!hasVisibleHabits()}
          onClick={openNewEntry}
          class="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-raised px-3 py-1.5 text-xs font-semibold text-ink disabled:opacity-40"
        >
          <IconPlus size={14} />
          Log
        </button>
      </header>

      {/* Main Content Area */}
      <main class="mx-auto max-w-5xl px-4 pt-6 pb-24 sm:px-6 lg:ml-60 lg:px-10 lg:py-9">
        <Switch>
          <Match when={activeTab() === 'streaks'}>
            <StreaksPage
              habits={habits()}
              entries={entries()}
              nowMs={nowMs()}
              onAddHabit={openNewHabit}
              onEditHabit={openEditHabit}
              onQuickUrge={handleQuickUrge}
              onQuickRelapse={(habit, currentStreakMs) =>
                setRelapsePrompt({ habit, currentStreakMs })
              }
              onOpenAnalytics={(habitId) => {
                setSelectedAnalyticsHabitId(habitId);
                setActiveTab('analytics');
              }}
            />
          </Match>

          <Match when={activeTab() === 'inbox'}>
            <InboxPage
              habits={habits()}
              entries={entries()}
              nowMs={nowMs()}
              onEditEntry={openEditEntry}
            />
          </Match>

          <Match when={activeTab() === 'timeline'}>
            <TimelinePage
              habits={habits()}
              categories={categories()}
              tags={tags()}
              entries={entries()}
              onEditEntry={openEditEntry}
              onNewEntry={openNewEntry}
            />
          </Match>

          <Match when={activeTab() === 'analytics'}>
            <AnalyticsPage
              habits={habits()}
              categories={categories()}
              tags={tags()}
              entries={entries()}
              nowMs={nowMs()}
              selectedHabitId={selectedAnalyticsHabitId()}
              onSelectHabit={(id) => setSelectedAnalyticsHabitId(id)}
              isDark={isDark()}
            />
          </Match>

          <Match when={activeTab() === 'tags'}>
            <TagsPage categories={categories()} tags={tags()} />
          </Match>

          <Match when={activeTab() === 'settings'}>
            <SettingsPage
              theme={theme()}
              onChangeTheme={handleChangeTheme}
              habits={habits()}
              categories={categories()}
              tags={tags()}
              entries={entries()}
              outbox={outbox()}
              storagePersisted={storagePersisted()}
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
      <HabitModal
        open={habitModalOpen()}
        editingHabit={editingHabit()}
        onClose={() => setHabitModalOpen(false)}
      />

      <RelapseConfirmModal
        habit={relapsePrompt()?.habit ?? null}
        currentStreakMs={relapsePrompt()?.currentStreakMs ?? 0}
        onCancel={() => setRelapsePrompt(null)}
        onConfirm={handleConfirmRelapse}
      />

      <EntryEditorModal
        open={entryModalOpen()}
        editingEntry={editingEntry()}
        habits={habits()}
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
