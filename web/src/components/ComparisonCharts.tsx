// Aggregate charts across every run in the history.
//
// A single file tells you which algorithm won once. These charts are where the
// pattern shows up: that LZ77 tends to win on text, that Huffman tracks the
// file's entropy closely, and that everything collapses towards 1x as entropy
// approaches 8 bits per byte. All of it comes from runs the user performed —
// with no history there is nothing to draw, which is what the empty states on
// the page are for.

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  ReferenceLine,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';

import {
  ALGORITHM_ORDER,
  CLASSIC_ALGORITHMS,
  getAlgorithmColour,
  getAlgorithmName,
} from '../lib/algorithms';
import { formatBits, formatBytes, formatNumber, formatRatio } from '../lib/format';
import type { AlgorithmId, CompressionRun } from '../lib/types';
import {
  axisStyle,
  AlgorithmLegend,
  ChartFrame,
  CHART_GRID,
  niceCeiling,
  ratioLogAxis,
  TooltipCard,
} from './chart-parts';

export interface AlgorithmSummary {
  id: AlgorithmId;
  name: string;
  colour: string;
  runs: number;
  wins: number;
  bestRatioWins: number;
  speedWins: number;
  averageRatio: number;
  bestRatio: number;
  worstRatio: number;
  averageThroughput: number;
  expansions: number;
}

/**
 * Collapses the history into one row per algorithm. Runs saved before the
 * hybrid existed have no result for it, so each row counts only the runs that
 * include that algorithm, and an algorithm with none is left out.
 */
export function summariseRuns(runs: CompressionRun[]): AlgorithmSummary[] {
  return ALGORITHM_ORDER.map((id) => {
    const results = runs
      .map((run) => run.algorithms.find((algorithm) => algorithm.id === id))
      .filter((result): result is NonNullable<typeof result> => result !== undefined && !result.error);

    const ratios = results.map((result) => result.compressionRatio);
    const throughputs = results.map((result) => result.compressThroughputMBps);
    const mean = (values: number[]) =>
      values.length === 0 ? 0 : values.reduce((total, value) => total + value, 0) / values.length;

    return {
      id,
      name: getAlgorithmName(id),
      colour: getAlgorithmColour(id),
      runs: results.length,
      wins: runs.filter((run) => run.verdict.recommended === id).length,
      bestRatioWins: runs.filter((run) => run.verdict.bestByRatio === id).length,
      speedWins: runs.filter((run) => run.verdict.bestBySpeed === id).length,
      averageRatio: mean(ratios),
      bestRatio: ratios.length === 0 ? 0 : Math.max(...ratios),
      worstRatio: ratios.length === 0 ? 0 : Math.min(...ratios),
      averageThroughput: mean(throughputs),
      expansions: results.filter((result) => result.compressedBytes > result.originalBytes).length,
    };
  }).filter((summary) => summary.runs > 0);
}

export function AverageRatioChart({ summaries }: { summaries: AlgorithmSummary[] }) {
  const domainMax = niceCeiling(Math.max(1.2, ...summaries.map((summary) => summary.averageRatio)));

  return (
    <ChartFrame
      title="Compression ratio across your runs"
      subtitle="Mean across every file you have measured. The line at 1x is where a file came out the same size as it went in."
    >
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={summaries} margin={{ top: 20, right: 8, bottom: 4, left: 4 }} barCategoryGap="30%">
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis dataKey="name" interval={0} {...axisStyle} />
          <YAxis
            domain={[0, domainMax]}
            tickFormatter={(value: number) => `${value}x`}
            width={46}
            {...axisStyle}
          />
          <ReferenceLine y={1} stroke="var(--text-muted)" strokeWidth={1} />
          <Tooltip
            cursor={{ fill: 'var(--surface-sunken)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const summary = payload[0].payload as AlgorithmSummary;
              return (
                <TooltipCard
                  heading={summary.name}
                  entries={[
                    {
                      id: 'average',
                      name: 'Average ratio',
                      value: formatRatio(summary.averageRatio),
                      colour: summary.colour,
                    },
                    {
                      id: 'best',
                      name: 'Best so far',
                      value: formatRatio(summary.bestRatio),
                      colour: summary.colour,
                    },
                    {
                      id: 'worst',
                      name: 'Worst so far',
                      value: formatRatio(summary.worstRatio),
                      colour: summary.colour,
                    },
                    {
                      id: 'runs',
                      name: 'Files measured',
                      value: formatNumber(summary.runs),
                      colour: summary.colour,
                    },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="averageRatio" barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {summaries.map((summary) => (
              <Cell key={summary.id} fill={summary.colour} />
            ))}
            <LabelList
              dataKey="averageRatio"
              position="top"
              offset={7}
              formatter={(value: number) => `${value.toFixed(2)}x`}
              style={{ fill: 'var(--text-secondary)', fontSize: 11 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function WinCountChart({ summaries }: { summaries: AlgorithmSummary[] }) {
  const domainMax = niceCeiling(Math.max(1, ...summaries.map((summary) => summary.wins)));

  return (
    <ChartFrame
      title="Files each algorithm won"
      subtitle="Times an algorithm was the overall recommendation, weighing ratio and speed."
    >
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={summaries} margin={{ top: 20, right: 8, bottom: 4, left: 4 }} barCategoryGap="30%">
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis dataKey="name" interval={0} {...axisStyle} />
          <YAxis domain={[0, domainMax]} allowDecimals={false} width={38} {...axisStyle} />
          <Tooltip
            cursor={{ fill: 'var(--surface-sunken)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const summary = payload[0].payload as AlgorithmSummary;
              return (
                <TooltipCard
                  heading={summary.name}
                  entries={[
                    {
                      id: 'wins',
                      name: 'Overall wins',
                      value: formatNumber(summary.wins),
                      colour: summary.colour,
                    },
                    {
                      id: 'ratio',
                      name: 'Best-ratio wins',
                      value: formatNumber(summary.bestRatioWins),
                      colour: summary.colour,
                    },
                    {
                      id: 'speed',
                      name: 'Fastest wins',
                      value: formatNumber(summary.speedWins),
                      colour: summary.colour,
                    },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="wins" barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {summaries.map((summary) => (
              <Cell key={summary.id} fill={summary.colour} />
            ))}
            <LabelList
              dataKey="wins"
              position="top"
              offset={7}
              style={{ fill: 'var(--text-secondary)', fontSize: 11 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

interface ScatterPoint {
  entropy: number;
  ratio: number;
  fileName: string;
  bytes: number;
  algorithmId: AlgorithmId;
}

/**
 * Compression ratio against the entropy of the file it was measured on.
 *
 * This is the chart that carries the course project's actual finding: ratios
 * fall towards 1x as entropy rises towards 8 bits per byte, and the dictionary
 * coders separate from Huffman exactly where a file repeats itself.
 *
 * It plots at most three algorithms at once. Dots from four series overlap too
 * much for their colours to stay distinguishable, so the page draws the three
 * classic algorithms on one copy and the hybrid against its two stages on
 * another.
 */
export function RatioVersusEntropyChart({
  runs,
  ids = CLASSIC_ALGORITHMS,
  title = 'Compression ratio against file entropy',
  subtitle = 'Each dot is one file. Entropy is how unpredictable its bytes are: 8 bits per byte means no per-byte redundancy is left to exploit. The ratio scale is logarithmic, and the line marks break-even.',
}: {
  runs: CompressionRun[];
  ids?: AlgorithmId[];
  title?: string;
  subtitle?: string;
}) {
  const series = ids.map((id) => ({
    id,
    name: getAlgorithmName(id),
    colour: getAlgorithmColour(id),
    points: runs
      .map((run) => {
        const result = run.algorithms.find((algorithm) => algorithm.id === id);
        if (!result || result.error) return null;
        return {
          entropy: run.file.shannonEntropyBitsPerByte,
          ratio: result.compressionRatio,
          fileName: run.fileName,
          bytes: run.file.bytes,
          algorithmId: id,
        } satisfies ScatterPoint;
      })
      .filter((point): point is ScatterPoint => point !== null),
  }));

  const ratioAxis = ratioLogAxis(series.flatMap((entry) => entry.points.map((point) => point.ratio)));

  return (
    <ChartFrame title={title} subtitle={subtitle} legend={<AlgorithmLegend ids={[...ids]} />}>
      <ResponsiveContainer width="100%" height={300}>
        <ScatterChart margin={{ top: 8, right: 14, bottom: 24, left: 4 }}>
          <CartesianGrid stroke={CHART_GRID} />
          <XAxis
            type="number"
            dataKey="entropy"
            domain={[0, 8]}
            ticks={[0, 1, 2, 3, 4, 5, 6, 7, 8]}
            label={{
              value: 'File entropy (bits per byte)',
              position: 'insideBottom',
              offset: -14,
              fill: 'var(--text-muted)',
              fontSize: 11,
            }}
            {...axisStyle}
          />
          <YAxis
            type="number"
            dataKey="ratio"
            scale="log"
            domain={ratioAxis.domain}
            ticks={ratioAxis.ticks}
            allowDataOverflow
            tickFormatter={(value: number) => `${value}x`}
            width={48}
            {...axisStyle}
          />
          <ReferenceLine y={1} stroke="var(--text-muted)" strokeWidth={1} />
          {/* Gives every dot a hit area larger than the painted mark. */}
          <ZAxis range={[90, 90]} />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as ScatterPoint;
              return (
                <TooltipCard
                  heading={point.fileName}
                  entries={[
                    {
                      id: 'ratio',
                      name: getAlgorithmName(point.algorithmId),
                      value: formatRatio(point.ratio),
                      colour: getAlgorithmColour(point.algorithmId),
                    },
                    {
                      id: 'entropy',
                      name: 'Entropy',
                      value: formatBits(point.entropy),
                      colour: 'var(--text-muted)',
                    },
                    {
                      id: 'size',
                      name: 'File size',
                      value: formatBytes(point.bytes),
                      colour: 'var(--text-muted)',
                    },
                  ]}
                />
              );
            }}
          />
          {series.map((entry) => (
            <Scatter
              key={entry.id}
              name={entry.name}
              data={entry.points}
              fill={entry.colour}
              /* A surface-coloured ring keeps overlapping dots legible. */
              stroke="var(--surface-card)"
              strokeWidth={2}
              isAnimationActive={false}
            />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
