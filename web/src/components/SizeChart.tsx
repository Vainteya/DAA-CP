// How large each algorithm made this file, against the original size.
//
// Horizontal bars because the category labels are words, and a reference line
// at the original size so "did it actually help?" is answerable at a glance:
// a bar short of the line saved space, a bar past it did not.

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { getAlgorithmColour, inAlgorithmOrder } from '../lib/algorithms';
import { formatBytes, formatPercent } from '../lib/format';
import type { AlgorithmResult } from '../lib/types';
import { axisStyle, ChartFrame, CHART_GRID, niceCeiling, TooltipCard } from './chart-parts';

interface Row {
  id: string;
  name: string;
  compressedBytes: number;
  spaceSavingPercent: number;
  colour: string;
}

export function SizeChart({ results }: { results: AlgorithmResult[] }) {
  const rows: Row[] = inAlgorithmOrder(results).map((result) => ({
    id: result.id,
    name: result.name,
    compressedBytes: result.compressedBytes,
    spaceSavingPercent: result.spaceSavingPercent,
    colour: getAlgorithmColour(result.id),
  }));

  const originalBytes = results[0]?.originalBytes ?? 0;
  const widestBar = Math.max(0, ...rows.map((row) => row.compressedBytes));
  // When nothing expanded the file, the original size is the right-hand edge
  // of the plot, so every bar reads directly as a fraction of the whole file
  // and a reference line there would just be the plot border. When something
  // did expand it, the line is inside the plot and worth drawing.
  const somethingExpanded = widestBar > originalBytes;
  const domainMax = somethingExpanded ? niceCeiling(widestBar) : originalBytes;

  return (
    <ChartFrame
      title="Compressed size"
      subtitle={
        somethingExpanded
          ? `Original file: ${formatBytes(originalBytes)}, marked by the line. A bar past it means that algorithm made the file bigger.`
          : `The full width of the chart is the original file, ${formatBytes(originalBytes)}. Every algorithm made it smaller.`
      }
    >
      <ResponsiveContainer width="100%" height={216}>
        <BarChart
          data={rows}
          layout="vertical"
          /* Top margin leaves room for the reference line's label. */
          margin={{ top: 20, right: 76, bottom: 4, left: 4 }}
          barCategoryGap="28%"
        >
          <CartesianGrid horizontal={false} stroke={CHART_GRID} />
          <XAxis
            type="number"
            domain={[0, domainMax]}
            tickFormatter={(value: number) => formatBytes(value)}
            {...axisStyle}
          />
          <YAxis type="category" dataKey="name" width={104} {...axisStyle} />
          {somethingExpanded ? (
            <ReferenceLine
              x={originalBytes}
              stroke="var(--text-muted)"
              strokeWidth={1}
              label={{
                value: 'original size',
                position: 'top',
                fill: 'var(--text-muted)',
                fontSize: 11,
              }}
            />
          ) : null}
          <Tooltip
            cursor={{ fill: 'var(--surface-sunken)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as Row;
              return (
                <TooltipCard
                  heading={row.name}
                  entries={[
                    {
                      id: 'size',
                      name: 'Compressed size',
                      value: formatBytes(row.compressedBytes),
                      colour: row.colour,
                    },
                    {
                      id: 'saving',
                      name: 'Space saved',
                      value: formatPercent(row.spaceSavingPercent),
                      colour: row.colour,
                    },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="compressedBytes" barSize={22} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            {rows.map((row) => (
              <Cell key={row.id} fill={row.colour} />
            ))}
            {/*
              Labelled outside the bar end, so a short bar never clips its own
              value. The label is drawn by hand rather than with the built-in
              positioning: that takes its width from the bar, which wraps
              "3.77 KB" onto two lines whenever the bar is narrower than the
              text.
            */}
            <LabelList
              dataKey="compressedBytes"
              content={({ x, y, width, height, value }) => (
                <text
                  x={Number(x) + Number(width) + 8}
                  y={Number(y) + Number(height) / 2}
                  dominantBaseline="middle"
                  style={{ fill: 'var(--text-secondary)', fontSize: 11 }}
                >
                  {formatBytes(Number(value))}
                </text>
              )}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
