import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import type { EChartsCoreOption } from 'echarts/core';
import { EChart } from '../components/EChart';
import {
  HEATMAP_DAYS,
  HEATMAP_HOURS,
  type HeatmapMode,
  computeAnalyticsSummary,
  computeConversionByCategory,
  computeFrequencyTrend,
  computeStateTrend,
  computeWeekdayHourHeatmap,
  filterEntriesInRange,
} from '../domain/analytics';
import { computeStreaks, formatDurationCompact } from '../domain/streaks';
import { getLocalTimezone } from '../domain/time';
import type { LogEntry, Tag, TagCategory, TimeRangeKey } from '../domain/types';

export interface AnalyticsPageProps {
  startedAt: number;
  categories: TagCategory[];
  tags: Tag[];
  entries: LogEntry[];
  nowMs: number;
  isDark: boolean;
}

const TIME_RANGES: { key: TimeRangeKey; label: string }[] = [
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
  { key: 'all', label: 'All time' },
];

const HEATMAP_MODES: { key: HeatmapMode; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'urge', label: 'Urges' },
  { key: 'relapse', label: 'Relapses' },
];

export function AnalyticsPage(props: AnalyticsPageProps) {
  const [range, setRange] = createSignal<TimeRangeKey>('30d');
  const [selectedCategoryId, setSelectedCategoryId] = createSignal<string | null>(null);
  const [heatmapMode, setHeatmapMode] = createSignal<HeatmapMode>('all');

  const activeEntries = createMemo(() =>
    props.entries.filter((e) => e.deletedAt === null),
  );

  const scopedEntries = createMemo(() =>
    filterEntriesInRange(props.entries, range(), props.startedAt, props.nowMs),
  );

  const streaks = createMemo(() =>
    computeStreaks(props.startedAt, activeEntries(), props.nowMs),
  );

  const summary = createMemo(() => computeAnalyticsSummary(scopedEntries()));

  const frequencyPoints = createMemo(() =>
    computeFrequencyTrend(
      props.startedAt,
      props.entries,
      range(),
      props.nowMs,
      getLocalTimezone(),
    ),
  );

  const stateTrendPoints = createMemo(() =>
    computeStateTrend(
      props.startedAt,
      props.entries,
      range(),
      props.nowMs,
      getLocalTimezone(),
    ),
  );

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

  const heatmapData = createMemo(() =>
    computeWeekdayHourHeatmap(scopedEntries(), heatmapMode()),
  );

  const chartPalette = createMemo(() =>
    props.isDark
      ? {
          ink: '#edf1f7',
          muted: '#8f9bb0',
          grid: '#232a37',
          cellEmpty: '#181e28',
          cellBorder: '#0d1015',
          tooltipBg: '#1c222d',
          tooltipBorder: '#323c4e',
          urge: '#e0a526',
          relapse: '#e06c65',
          accent: '#2dd4bf',
          energy: '#60a5fa',
          sex: '#34d399',
          lowSample: 'rgba(143, 155, 176, 0.38)',
        }
      : {
          ink: '#171b22',
          muted: '#556070',
          grid: '#e1e4de',
          cellEmpty: '#eff1ed',
          cellBorder: '#ffffff',
          tooltipBg: '#ffffff',
          tooltipBorder: '#c8cdc4',
          urge: '#c9850c',
          relapse: '#be4842',
          accent: '#0f766e',
          energy: '#2563eb',
          sex: '#15803d',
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
          const sampleNote = row.isLowSample
            ? '<br/><span style="opacity:0.7">Low sample (n &lt; 3)</span>'
            : '';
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

  const heatmapChartOption = createMemo<EChartsCoreOption>(() => {
    const data = heatmapData();
    const mode = heatmapMode();
    const pal = chartPalette();

    const highColors =
      mode === 'relapse'
        ? props.isDark
          ? [pal.cellEmpty, '#6b2c2a', '#b34b46', pal.relapse]
          : [pal.cellEmpty, '#f3d1cf', '#d97c77', pal.relapse]
        : mode === 'urge'
          ? props.isDark
            ? [pal.cellEmpty, '#5f4412', '#b07e19', pal.urge]
            : [pal.cellEmpty, '#f7e5bc', '#deac3c', pal.urge]
          : props.isDark
            ? [pal.cellEmpty, '#124e48', '#1f9d8f', pal.accent]
            : [pal.cellEmpty, '#cbeee9', '#38a89d', pal.accent];

    const seriesData = data.cells.map((cell) => [cell.hour, cell.dayIndex, cell.value]);

    return {
      animationDuration: 300,
      tooltip: {
        position: 'top',
        backgroundColor: pal.tooltipBg,
        borderColor: pal.tooltipBorder,
        textStyle: { color: pal.ink, fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { value?: [number, number, number] };
          const [hour, dayIndex] = p.value ?? [0, 0, 0];
          const cell = data.cells[dayIndex * 24 + hour];
          if (!cell) return '';
          const dayLabel = HEATMAP_DAYS[dayIndex];
          const hStr = HEATMAP_HOURS[hour];
          const total = cell.urges + cell.relapses;
          return `<strong>${dayLabel} · ${hStr}:00–${hStr}:59</strong><br/>Urges: <b>${cell.urges}</b> · Relapses: <b>${cell.relapses}</b><br/>Total: ${total}`;
        },
      },
      grid: { left: 42, right: 14, top: 10, bottom: 48 },
      xAxis: {
        type: 'category',
        data: [...HEATMAP_HOURS],
        splitArea: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: pal.muted, fontSize: 10, interval: 1 },
      },
      yAxis: {
        type: 'category',
        data: [...HEATMAP_DAYS],
        inverse: true,
        splitArea: { show: false },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: pal.muted, fontSize: 11 },
      },
      visualMap: {
        min: 0,
        max: Math.max(1, data.maxValue),
        orient: 'horizontal',
        left: 'center',
        bottom: 2,
        itemWidth: 10,
        itemHeight: 110,
        text: ['More', '0'],
        textStyle: { color: pal.muted, fontSize: 10 },
        inRange: {
          color: highColors,
        },
      },
      series: [
        {
          name: 'Events',
          type: 'heatmap',
          data: seriesData,
          itemStyle: {
            borderColor: pal.cellBorder,
            borderWidth: 2,
            borderRadius: 4,
          },
          emphasis: {
            itemStyle: {
              borderColor: pal.ink,
              borderWidth: 1.5,
            },
          },
        },
      ],
    };
  });

  const stateTrendChartOption = createMemo<EChartsCoreOption>(() => {
    const pts = stateTrendPoints();
    const pal = chartPalette();
    const hasSexPoints = pts.some((p) => p.avgSexEnjoyment !== null);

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
        min: 1,
        max: 5,
        interval: 1,
        splitLine: { lineStyle: { color: pal.grid, type: 'dashed' } },
        axisLabel: { color: pal.muted, fontSize: 11 },
      },
      series: [
        {
          name: 'Energy',
          type: 'line',
          connectNulls: true,
          smooth: 0.3,
          symbolSize: 6,
          lineStyle: { color: pal.energy, width: 2 },
          itemStyle: { color: pal.energy },
          data: pts.map((p) => p.avgEnergy),
        },
        {
          name: 'Horniness',
          type: 'line',
          connectNulls: true,
          smooth: 0.3,
          symbolSize: 6,
          lineStyle: { color: pal.urge, width: 2 },
          itemStyle: { color: pal.urge },
          data: pts.map((p) => p.avgHorniness),
        },
        ...(hasSexPoints
          ? [
              {
                name: 'Sex enjoyment',
                type: 'line',
                connectNulls: true,
                showSymbol: true,
                symbolSize: 8,
                lineStyle: { color: pal.sex, width: 1.5, type: 'dashed' },
                itemStyle: { color: pal.sex },
                data: pts.map((p) => p.avgSexEnjoyment),
              },
            ]
          : []),
      ],
    };
  });

  return (
    <section class="space-y-6">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">Analytics</h1>
          <p class="mt-1 text-sm text-ink-muted">
            Porn recovery trends and trigger conversion rates computed locally.
          </p>
        </div>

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

      <div class="space-y-5">
        {/* Compact KPI Strip */}
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="cadence-card rounded-2xl p-4">
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Current porn-free streak
            </p>
            <p class="mt-1.5 font-mono text-lg font-semibold text-ink tabular-nums">
              {formatDurationCompact(streaks().currentMs)}
            </p>
          </div>
          <div class="cadence-card rounded-2xl p-4">
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Longest streak
            </p>
            <p class="mt-1.5 font-mono text-lg font-semibold text-accent tabular-nums">
              {formatDurationCompact(streaks().longestMs)}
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
            <p class="mt-0.5 text-[11px] text-ink-faint">urges / porn relapses</p>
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
            <p class="mt-0.5 text-[11px] text-ink-faint">porn relapses / urges+relapses</p>
          </div>
        </div>

        {/* Porn Breakdown & Context Summary */}
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="cadence-card rounded-2xl p-4">
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Porn breakdown
            </p>
            <p class="mt-1.5 font-mono text-sm font-semibold text-ink tabular-nums">
              {summary().pornWatchOnlyCount} watch · {summary().pornMasturbationCount} w/ mast.
            </p>
            <Show when={summary().pornUnspecifiedCount > 0}>
              <p class="mt-0.5 text-[11px] text-ink-faint">
                +{summary().pornUnspecifiedCount} unspecified
              </p>
            </Show>
          </div>
          <div class="cadence-card rounded-2xl p-4">
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Masturbation (no porn)
            </p>
            <p class="mt-1.5 font-mono text-lg font-semibold text-solo tabular-nums">
              {summary().pornFreeMasturbationCount}
            </p>
            <p class="mt-0.5 text-[11px] text-ink-faint">does not reset streak</p>
          </div>
          <div class="cadence-card rounded-2xl p-4">
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Sex context
            </p>
            <p class="mt-1.5 font-mono text-lg font-semibold text-sex tabular-nums">
              {summary().totalSex}
            </p>
            <p class="mt-0.5 text-[11px] text-ink-faint">
              {summary().avgSexEnjoyment !== null
                ? `avg ${summary().avgSexEnjoyment!.toFixed(1)}/5 · `
                : ''}
              {summary().sexOrgasmCount} orgasm{summary().sexOrgasmCount === 1 ? '' : 's'}
            </p>
          </div>
          <div class="cadence-card rounded-2xl p-4">
            <p class="text-[11px] font-medium tracking-wider text-ink-faint uppercase">
              Check-ins &amp; state
            </p>
            <p class="mt-1.5 font-mono text-lg font-semibold text-checkin tabular-nums">
              {summary().totalCheckIns}
            </p>
            <p class="mt-0.5 text-[11px] text-ink-faint">
              {summary().avgEnergy !== null ? `E ${summary().avgEnergy!.toFixed(1)}` : 'E —'} ·{' '}
              {summary().avgBaselineHorniness !== null
                ? `H ${summary().avgBaselineHorniness!.toFixed(1)}`
                : 'H —'}
            </p>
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
                Daily urges and relapses over time, showing long-term progress beyond any single
                reset.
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
                Share of tagged events ending in relapse (relapses / total). Muted bars have fewer
                than 3 events.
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
                No tagged entries in this time range yet. Attach tags when completing logs in your
                Inbox to uncover high-risk triggers.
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

        {/* Chart 3: Day-of-Week × Hour-of-Day Heatmap */}
        <div class="cadence-card rounded-2xl p-5">
          <div class="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 class="text-base font-semibold tracking-tight text-ink">
                High-risk time windows (Day × Hour)
              </h2>
              <p class="mt-0.5 text-xs text-ink-muted">
                Resolved in each entry&apos;s recorded local timezone so travel and DST remain
                accurate.
              </p>
            </div>

            <div class="inline-flex rounded-xl border border-border bg-surface-subtle p-1">
              <For each={HEATMAP_MODES}>
                {(m) => (
                  <button
                    type="button"
                    onClick={() => setHeatmapMode(m.key)}
                    class={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      heatmapMode() === m.key
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {m.label}
                  </button>
                )}
              </For>
            </div>
          </div>

          <Show
            when={heatmapData().totalMatched > 0}
            fallback={
              <div class="rounded-xl border border-dashed border-border px-4 py-10 text-center text-xs text-ink-faint">
                No matching events in this time range yet. Log urges or relapses to reveal recurring
                day and hour windows.
              </div>
            }
          >
            <Show when={heatmapData().peakCell}>
              {(peak) => (
                <p class="mb-3 text-xs text-ink-muted">
                  Peak window:{' '}
                  <span class="font-mono font-semibold text-ink">
                    {HEATMAP_DAYS[peak().dayIndex]} {HEATMAP_HOURS[peak().hour]}:00–
                    {HEATMAP_HOURS[peak().hour]}:59
                  </span>{' '}
                  <span class="text-ink-faint">
                    ({peak().value} {peak().value === 1 ? 'event' : 'events'})
                  </span>
                </p>
              )}
            </Show>
            <EChart option={heatmapChartOption()} height="270px" />
          </Show>
        </div>
        {/* Chart 4: Energy & Horniness Trend */}
        <Show when={stateTrendPoints().length > 0}>
          <div class="cadence-card rounded-2xl p-5">
            <div class="mb-4">
              <h2 class="text-base font-semibold tracking-tight text-ink">
                Energy &amp; horniness trend
              </h2>
              <p class="mt-0.5 text-xs text-ink-muted">
                Daily averages across check-ins and event ratings. Sex enjoyment is plotted
                separately from baseline horniness.
              </p>
            </div>
            <EChart option={stateTrendChartOption()} height="240px" />
          </div>
        </Show>
      </div>
    </section>
  );
}
