// Compression ratio for each algorithm across the files measured so far,
// oldest on the left.
//
// A crosshair finds the file, and one tooltip lists all three algorithms at
// that point, so the pointer never has to land on a particular line. The
// ratios are also in the history table below the chart.

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { ALGORITHM_ORDER, getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import { formatRatio, shortenFileName } from '../lib/format';
import type { AlgorithmId, CompressionRun } from '../lib/types';
import {
  axisStyle,
  AlgorithmLegend,
  ChartFrame,
  CHART_GRID,
  ratioLogAxis,
  TooltipCard,
} from './chart-parts';

type TrendPoint = { position: number; fileName: string } & Partial<Record<AlgorithmId, number>>;

export function HistoryTrendChart({ runs }: { runs: CompressionRun[] }) {
  // The history arrives newest first; a trend reads left to right in time.
  const chronological = [...runs].reverse();

  const points: TrendPoint[] = chronological.map((run, index) => {
    const point: TrendPoint = { position: index + 1, fileName: run.fileName };
    for (const id of ALGORITHM_ORDER) {
      const result = run.algorithms.find((algorithm) => algorithm.id === id);
      if (result && !result.error) point[id] = result.compressionRatio;
    }
    return point;
  });

  const ratioAxis = ratioLogAxis(
    points.flatMap((point) => ALGORITHM_ORDER.map((id) => point[id] ?? 0)),
  );

  return (
    <ChartFrame
      title="Compression ratio by file"
      subtitle="Oldest file on the left. The scale is logarithmic, because one very repetitive file can reach 80x while everything else sits near 1x."
      legend={<AlgorithmLegend ids={[...ALGORITHM_ORDER]} />}
    >
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={points} margin={{ top: 8, right: 16, bottom: 24, left: 4 }}>
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis
            dataKey="position"
            allowDecimals={false}
            label={{
              value: 'File, in the order you compressed them',
              position: 'insideBottom',
              offset: -14,
              fill: 'var(--text-muted)',
              fontSize: 11,
            }}
            {...axisStyle}
          />
          <YAxis
            scale="log"
            domain={ratioAxis.domain}
            ticks={ratioAxis.ticks}
            allowDataOverflow
            tickFormatter={(value: number) => `${value}x`}
            width={48}
            {...axisStyle}
          />
          <ReferenceLine
            y={1}
            stroke="var(--text-muted)"
            strokeWidth={1}
            label={{
              value: 'break-even',
              position: 'insideBottomRight',
              fill: 'var(--text-muted)',
              fontSize: 11,
            }}
          />
          <Tooltip
            cursor={{ stroke: 'var(--border-strong)', strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as TrendPoint;
              return (
                <TooltipCard
                  heading={shortenFileName(point.fileName)}
                  entries={ALGORITHM_ORDER.filter((id) => point[id] !== undefined).map((id) => ({
                    id,
                    name: getAlgorithmName(id),
                    value: formatRatio(point[id] as number),
                    colour: getAlgorithmColour(id),
                  }))}
                />
              );
            }}
          />
          {ALGORITHM_ORDER.map((id) => (
            <Line
              key={id}
              type="linear"
              dataKey={id}
              name={getAlgorithmName(id)}
              stroke={getAlgorithmColour(id)}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              /* A surface ring keeps a dot legible where the three lines cross. */
              dot={{
                r: 4,
                fill: getAlgorithmColour(id),
                strokeWidth: 2,
                stroke: 'var(--surface-card)',
              }}
              activeDot={{
                r: 5,
                fill: getAlgorithmColour(id),
                strokeWidth: 2,
                stroke: 'var(--surface-card)',
              }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
