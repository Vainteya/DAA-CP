// Pieces every chart on the site shares: the frame, the legend, the tooltip
// and the axis styling.
//
// Conventions applied throughout, so the charts read as one system:
//   - Colour carries algorithm identity and nothing else. It never encodes
//     rank, so filtering or reordering never repaints a series.
//   - A legend is always present when two or more series are plotted, and
//     every charted value is also in a table on the same page, so nothing is
//     reachable only by hovering.
//   - Gridlines and axes are solid hairlines a single step off the surface.
//   - Text uses text colours, never a series colour, which stays legible for
//     the lighter hues in the palette.

import type { ReactNode } from 'react';

import { getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import type { AlgorithmId } from '../lib/types';

export const CHART_GRID = 'var(--grid)';
export const CHART_AXIS_TEXT = 'var(--text-muted)';

/** Recharts axis props shared by every chart here. */
export const axisStyle = {
  stroke: CHART_GRID,
  tick: { fill: CHART_AXIS_TEXT, fontSize: 11 },
  tickLine: false,
} as const;

export function ChartFrame({
  title,
  subtitle,
  children,
  legend,
}: {
  title: string;
  subtitle?: string;
  legend?: ReactNode;
  children: ReactNode;
}) {
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <figcaption>
        <div className="chart__title">{title}</div>
        {subtitle ? <div className="chart__subtitle">{subtitle}</div> : null}
      </figcaption>
      {legend}
      <div className="chart__body">{children}</div>
    </figure>
  );
}

/** The identity channel that does not depend on telling colours apart. */
export function AlgorithmLegend({ ids }: { ids: AlgorithmId[] }) {
  if (ids.length < 2) return null;
  return (
    <div className="legend">
      {ids.map((id) => (
        <span
          key={id}
          className="series-key"
          style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}
        >
          <span className="series-key__swatch" aria-hidden="true" />
          {getAlgorithmName(id)}
        </span>
      ))}
    </div>
  );
}

export interface TooltipEntry {
  id: string;
  name: string;
  value: string;
  colour: string;
}

/**
 * Tooltip body. The value leads and the series name follows, because by the
 * time someone is hovering they know which series they want and are after the
 * number. Names go in as text nodes, never as markup.
 */
export function TooltipCard({ heading, entries }: { heading: string; entries: TooltipEntry[] }) {
  return (
    <div className="tooltip">
      <div className="tooltip__heading">{heading}</div>
      {entries.map((entry) => (
        <div className="tooltip__row" key={entry.id}>
          <span
            className="tooltip__name"
            style={{ ['--series-colour' as string]: entry.colour }}
          >
            <span className="tooltip__key" aria-hidden="true" />
            {entry.name}
          </span>
          <span className="tooltip__value">{entry.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Rounds an axis maximum up to a clean number so ticks read 0 / 2,000 / 4,000. */
export function niceCeiling(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  // Enough steps that a value like 646 lands on 800 rather than wasting a
  // third of the plot height getting rounded up to 1,000.
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const step = steps.find((candidate) => normalised <= candidate) ?? 10;
  return step * magnitude;
}

const RATIO_TICKS = [0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];

/**
 * A logarithmic axis for compression ratios.
 *
 * Ratios are multiplicative — the step from 1x to 2x is the same achievement
 * as 10x to 20x — and in practice they span two orders of magnitude, because
 * one very repetitive file can reach 80x while everything else sits between
 * 1x and 3x. On a linear axis that single file flattens every other series
 * against the baseline, so the chart stops showing the thing it is for. A log
 * axis keeps all of them readable and puts the 1x break-even line somewhere
 * meaningful.
 */
export function ratioLogAxis(values: number[]): { domain: [number, number]; ticks: number[] } {
  const usable = values.filter((value) => Number.isFinite(value) && value > 0);
  const lowest = usable.length > 0 ? Math.min(...usable, 1) : 0.5;
  const highest = usable.length > 0 ? Math.max(...usable, 2) : 2;

  const lower = [...RATIO_TICKS].reverse().find((tick) => tick <= lowest) ?? RATIO_TICKS[0];
  const upper = RATIO_TICKS.find((tick) => tick >= highest) ?? RATIO_TICKS[RATIO_TICKS.length - 1];

  return {
    domain: [lower, upper],
    ticks: RATIO_TICKS.filter((tick) => tick >= lower && tick <= upper),
  };
}
