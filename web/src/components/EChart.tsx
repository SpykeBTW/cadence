import { createEffect, onCleanup } from 'solid-js';
import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';

echarts.use([
  BarChart,
  LineChart,
  HeatmapChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

export interface EChartProps {
  option: EChartsCoreOption;
  height?: string;
  class?: string;
}

/**
 * Thin Solid 2.0 canvas wrapper for tree-shaken ECharts (`echarts/core`).
 */
export function EChart(props: EChartProps) {
  let containerRef: HTMLDivElement | undefined;
  let instance: echarts.ECharts | null = null;
  let ro: ResizeObserver | null = null;

  onCleanup(() => {
    ro?.disconnect();
    ro = null;
    instance?.dispose();
    instance = null;
  });

  createEffect(
    () => props.option,
    (opt) => {
      if (!containerRef) return;
      if (!instance) {
        instance = echarts.init(containerRef, undefined, { renderer: 'canvas' });
        ro = new ResizeObserver(() => {
          instance?.resize();
        });
        ro.observe(containerRef);
      }
      instance.setOption(opt, { notMerge: true, lazyUpdate: true });
    },
  );

  return (
    <div
      ref={containerRef}
      style={{ height: props.height ?? '280px', width: '100%' }}
      class={props.class}
    />
  );
}
