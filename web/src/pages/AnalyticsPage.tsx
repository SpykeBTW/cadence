import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import type { EChartsCoreOption } from 'echarts/core';
import { EChart } from '../components/EChart';
import { IconBarChart } from '../components/Icons';
import {
  computeAnalyticsSummary,
  computeConversionByCategory,
  computeFrequencyTrend,
  filterHabitEntriesInRange,
} from '../domain/analytics';
import { computeHabitStreaks, formatDurationCompact } from '../domain/streaks';
import { getLocalTimezone } from '../domain/time';
import type { Habit, LogEntry, Tag, TagCategory, TimeRangeKey } from '../domain/types';

export interface AnalyticsPageProps {
  habits: Habit[];
  categories: TagCategory[];
  tags: Tag[];
  entries: LogEntry[];
  nowMs: number;
  selectedHabitId: string | null;
  onSelectHabit: (habitId: string) => void;
  isDark: boolean;
}

const TIME_RANGES: { key: TimeRangeKey; label: string }[] = [
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
  { key: 'all', label: 'All time' },
];

export function AnalyticsPage(props: AnalyticsPageProps) {
  const [range, setRange] = createSignal<TimeRangeKey>('30d');
  const [selectedCategoryId, setSelectedCategoryId] = createSignal<string | null>(null);

  const visibleHabits = createMemo(() =>
    props.habits
      .filter((h) => h.deletedAt === null)
      .sort((a, b) => {
        if ((a.archivedAt === null) !== (b.archivedAt === null)) {
          return a.archivedAt === null ? -1 : 1;
        }
        return a.createdAt - b.createdAt;
      }),
  );

  const activeHabit = createMemo(() => {
    const list = visibleHabits();
    if (list.length === 0) return null;
    return list.find((h) => h.id === props.selectedHabitId) ?? list[0];
  });

  const habitAllEntries = createMemo(() => {
    const h = activeHabit();
    if (!h) return [];
    return props.entries.filter((e) => e.deletedAt === null && e.habitId === h.id);
  });

  const scopedEntries = createMemo(() => {
    const h = activeHabit();
    if (!h) return [];
    return filterHabitEntriesInRange(h, props.entries, range(), props.nowMs);
  });

  const streaks = createMemo(() => {
    const h = activeHabit();
    if (!h) return null;
    return computeHabitStreaks(h, habitAllEntries(), props.nowMs);
  });

  const summary = createMemo(() => computeAnalyticsSummary(scopedEntries()));

  const frequencyPoints = createMemo(() => {
    const h = activeHabit();
    if (!h) return [];
    return computeFrequencyTrend(h, props.entries, range(), props.nowMs, getLocalTimezone());
  });

  const conversionGroups = createMemo(() =>
    computeConversionByCategory(scopedEntries(), props.categories, props.tags),
  );

  createEffect(
    () => conversionGroups(),
    (groups) => {
      if (groups.length === 0) {
        setSelectedCategoryId(null);
        return;
      }
      const cur = selectedCategoryId();
      if (!cur || !groups.some((g) => g.categoryId === cur)) {
        setSelectedCategoryId(groups[0].categoryId);
      }
    },
  );

  const activeConversionGroup = createMemo(() => {
    const groups = conversionGroups();
    if (groups.length === 0) return null;
    return groups.find((g) => g.categoryId === selectedCategoryId()) ?? groups[0];
  });

  const chartPalette = createMemo(() =>
    props.isDark
      ? {
          ink: '#edf1f7',
          muted: '#8f9bb0',
          grid: '#232a37',
          tooltipBg: '#1c222d',
          tooltipBorder: '#323c4e',
          urge: '#e0a526',
          relapse: '#e06c65',
          accent: '#2dd4bf',
          lowSample: 'rgba(143, 155, 176, 0.38)',
        }
      : {
          ink: '#171b22',
          muted: '#556070',
          grid: '#e1e4de',
          tooltipBg: '#ffffff',
          tooltipBorder: '#c8cdc4',
          urge: '#c9850c',
          relapse: '#be4842',
          accent: '#0f766e',
          lowSample: 'rgba(85, 96, 112, 0.35)',
        },
  );

  const frequencyChartOption = createMemo<EChartsCoreOption>(() => {
    const pts = frequencyPoints();
    const pal = chartPalette();

    return {
      animationDuration: 350,
      tooltip: {
        trigger: 'axis',
        backgroundColor: pal.tooltipBg,
        borderColor: pal.tooltipBorder,
        textStyle: { color: pal.ink, fontSize: 12 },
      },
      legend: {
        top: 0,
        right: 0,
        textStyle: { color: pal.muted, fontSize: 12 },
        itemWidth: 10,
        itemHeight: 10,
      },
      grid: { left: 32, right: 16, top: 38, bottom: 28 },
      xAxis: {
        type: 'category',
        data: pts.map((p) => p.label),
        axisLine: { lineStyle: { color: pal.grid } },
        axisTick: { show: false },
        axisLabel: { color: pal.muted, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: pal.grid, type: 'dashed' } },
        axisLabel: { color: pal.muted, fontSize: 11 },
      },
      series: [
        {
          name: 'Urges',
          type: 'bar',
          stack: 'events',
          barMaxWidth: 18,
          itemStyle: { color: pal.urge, borderRadius: [0, 0, 0, 0] },
          data: pts.map((p) => p.urges),
        },
        {
          name: 'Relapses',
          type: 'bar',
          stack: 'events',
          barMaxWidth: 18,
          itemStyle: { color: pal.relapse, borderRadius: [3, 3, 0, 0] },
          data: pts.map((p) => p.relapses),
        },
        {
          name: '7d rolling avg',
          type: 'line',
          smooth: 0.35,
          showSymbol: false,
          lineStyle: { color: pal.accent, width: 2.2 },
          itemStyle: { color: pal.accent },
          data: pts.map((p) => p.rollingAvg7d),
        },
      ],
    };
  });

  const conversionChartOption = createMemo<EChartsCoreOption>(() => {
    const group = activeConversionGroup();
    const pal = chartPalette();
    if (!group) return {};

    // Reverse for top-down readability in horizontal bar chart
    const rows = [...group.rows].reverse();

    return {
      animationDuration: 350,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: pal.tooltipBg,
        borderColor: pal.tooltipBorder,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const first = arr[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? 0;
          const row = rows[idx];
          if (!row) return '';
          const pct = Math.round(row.conversionRate * 100);
          const sampleNote = row.isLowSample ? '<br/><span style="opacity:0.7">Low sample (n &lt; 3)</span>' : '';
          const archivedNote = row.isDeleted ? ' (archived)' : '';
          return `<strong>${row.label}${archivedNote}</strong><br/>Conversion: <b>${pct}%</b><br/>${row.relapses} relapses / ${row.urges} urges (n=${row.total})${sampleNote}`;
        },
      },
      grid: { left: 118, right: 64, top: 12, bottom: 26 },
      xAxis: {
        type: 'value',
        min: 0,
        max: 100,
        axisLabel: { color: pal.muted, fontSize: 11, formatter: '{value}%' },
        splitLine: { lineStyle: { color: pal.grid, type: 'dashed' } },
      },
      yAxis: {
        type: 'category',
        data: rows.map((r) => (r.isDeleted ? `${r.label} (archived)` : r.label)),
        axisLine: { lineStyle: { color: pal.grid } },
        axisTick: { show: false },
        axisLabel: { color: pal.muted, fontSize: 12, width: 104, overflow: 'truncate' },
      },
      series: [
        {
          name: 'Conversion %',
          type: 'bar',
          barMaxWidth: 20,
          data: rows.map((r) => ({
            value: Math.round(r.conversionRate * 100),
            itemStyle: {
              color: r.isLowSample
                ? pal.lowSample
                : r.conversionRate >= 0.4
                  ? pal.relapse
                  : r.conversionRate > 0
                    ? pal.urge
                    : pal.accent,
              borderRadius: [0, 5, 5, 0],
            },
          })),
          label: {
            show: true,
            position: 'right',
            color: pal.muted,
            fontSize: 11,
            formatter: (params: unknown) => {
              const p = params as { dataIndex?: number; value?: number };
              const row = rows[p.dataIndex ?? 0];
              if (!row) return '';
              return `${p.value ?? 0}% (n=${row.total})`;
            },
          },
        },
      ],
    };
  });

  return (
    <section class="space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">Analytics</h1>
          <p class="mt-1 text-sm text-ink-muted">
            Per-habit frequency trends and trigger conversion rates computed locally.
          </p>
        </div>

        <Show when={visibleHabits().length > 0}>
          <div class="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Select habit for analytics"
              value={activeHabit()?.id ?? ''}
              onChange={(e) => props.onSelectHabit(e.currentTarget.value)}
              class="rounded-xl border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink focus:border-accent focus:outline-none"
            >
              <For each={visibleHabits()}>
                {(h) => (
                  <option value={h.id}>
                    {h.name}
                    {h.archivedAt ? ' (Archived)' : ''}
                  </option>
                )}
              </For>
            </select>

            <div class="inline-flex rounded-xl border border-border bg-surface p-1">
              <For each={TIME_RANGES}>
                {(tr) => (
                  <button
                    type="button"
                    onClick={() => setRange(tr.key)}
                    class={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      range() === tr.key
                        ? 'bg-surface-raised text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {tr.label}
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>

      <Show
        when={activeHabit()}
        fallback={
          <div class="cadence-card flex flex-col items-center justify-center rounded-2xl px-6 py-14 text-center">
            <div class="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-raised text-ink-muted">
              <IconBarChart size={22} />
            </div>
            <h2 class="mt-4 text-base font-semibold text-ink">No habits to analyze yet</h2>
            <p class="mt-1.5 max-w-sm text-sm text-ink-muted">
              Create a habit on the Streaks screen and log a few urges or relapses to see trends and
              trigger conversion rates.
            </p>
          </div>
        }
      >
        {(habit) => (
          <div class="space-y-5">
            {/* Compact KPI Strip */}
            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div class="cadence-card rounded-2xl p-4">
                <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
                  {habit().archivedAt ? 'Frozen streak' : 'Current streak'}
                </p>
                <p class="mt-1.5 font-mono text-lg font-semibold text-ink tabular-nums">
                  {streaks() ? formatDurationCompact(streaks()!.currentMs) : '0s'}
                </p>
              </div>
              <div class="cadence-card rounded-2xl p-4">
                <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
                  Longest streak
                </p>
                <p class="mt-1.5 font-mono text-lg font-semibold text-accent tabular-nums">
                  {streaks() ? formatDurationCompact(streaks()!.longestMs) : '0s'}
                </p>
              </div>
              <div class="cadence-card rounded-2xl p-4">
                <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
                  Events ({range()})
                </p>
                <p class="mt-1.5 font-mono text-lg font-semibold text-ink tabular-nums">
                  <span class="text-urge">{summary().totalUrges}</span>
                  <span class="mx-1 text-xs font-normal text-ink-faint">/</span>
                  <span class="text-relapse">{summary().totalRelapses}</span>
                </p>
                <p class="mt-0.5 text-[11px] text-ink-faint">urges / relapses</p>
              </div>
              <div class="cadence-card rounded-2xl p-4">
                <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
                  Conversion rate
                </p>
                <p class="mt-1.5 font-mono text-lg font-semibold text-ink tabular-nums">
                  {summary().overallConversionRate !== null
                    ? `${Math.round(summary().overallConversionRate! * 100)}%`
                    : '—'}
                </p>
                <p class="mt-0.5 text-[11px] text-ink-faint">relapses / all events</p>
              </div>
            </div>

            {/* Chart 1: Frequency Trend & Rolling Average */}
            <div class="cadence-card rounded-2xl p-5">
              <div class="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 class="text-base font-semibold tracking-tight text-ink">
                    Frequency trend &amp; 7-day rolling average
                  </h2>
                  <p class="mt-0.5 text-xs text-ink-muted">
                    Daily urges and relapses for {habit().name}, showing long-term cadence beyond
                    any single streak reset.
                  </p>
                </div>
              </div>
              <EChart option={frequencyChartOption()} height="280px" />
            </div>

            {/* Chart 2: Urge-to-Relapse Conversion Rate by Tag */}
            <div class="cadence-card rounded-2xl p-5">
              <div class="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 class="text-base font-semibold tracking-tight text-ink">
                    Urge-to-relapse conversion by tag
                  </h2>
                  <p class="mt-0.5 text-xs text-ink-muted">
                    Share of tagged events ending in relapse (relapses / total). Muted bars have
                    fewer than 3 events.
                  </p>
                </div>

                <Show when={conversionGroups().length > 0}>
                  <div class="flex flex-wrap gap-1.5">
                    <For each={conversionGroups()}>
                      {(g) => (
                        <button
                          type="button"
                          onClick={() => setSelectedCategoryId(g.categoryId)}
                          class={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                            activeConversionGroup()?.categoryId === g.categoryId
                              ? 'border-accent bg-accent-soft text-accent'
                              : 'border-border bg-surface-subtle text-ink-muted hover:text-ink'
                          }`}
                        >
                          {g.categoryName}
                          {g.isDeleted ? ' (archived)' : ''}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              <Show
                when={activeConversionGroup()}
                fallback={
                  <div class="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-ink-faint">
                    No tagged entries in this time range yet. Attach tags when completing logs in
                    your Inbox to uncover high-risk triggers.
                  </div>
                }
              >
                {(group) => (
                  <EChart
                    option={conversionChartOption()}
                    height={`${Math.max(180, group().rows.length * 42 + 48)}px`}
                  />
                )}
              </Show>
            </div>
          </div>
        )}
      </Show>
    </section>
  );
}
