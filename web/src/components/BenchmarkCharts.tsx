// Charts for the complexity benchmark.
//
// Each algorithm gets its own pair of panels rather than one crowded chart:
//
//   - Time against input size, both axes logarithmic, with the fitted O(n)
//     and O(n log n) curves drawn over the measurements. On log-log axes any
//     power law is a straight line whose slope is its exponent, so a line
//     parallel to the O(n) curve is linear growth.
//   - Time per byte against input size. This is where n and n log n actually
//     look different: linear time is a flat line, n log n rises steadily. Over
//     1 KB to 10 MB the two time curves nearly coincide on the first panel, so
//     without this one the comparison with theory would be invisible.
//
// Measured series wear the algorithm's colour; theory is drawn in neutral ink
// with a dash pattern, so it never reads as a fifth algorithm. Every value is
// also in the measurement table on the page.

import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import { decadeTicks, formatMicroseconds, formatSizeTick, predictMicroseconds } from '../lib/complexity';
import type { AlgorithmId, BenchmarkPoint, GrowthAnalysis, TreeAnalysis, TreePoint } from '../lib/types';
import { axisStyle, AlgorithmLegend, ChartFrame, CHART_GRID, niceCeiling, TooltipCard } from './chart-parts';

const THEORY_LINEAR = { stroke: 'var(--text-secondary)', dash: '6 4' };
const THEORY_NLOGN = { stroke: 'var(--text-muted)', dash: '2 3' };

/** A legend of line samples, for charts whose series differ by dash rather than colour alone. */
export function LineLegend({
  entries,
}: {
  entries: Array<{ label: string; colour: string; dash?: string; marker?: boolean }>;
}) {
  return (
    <div className="legend">
      {entries.map((entry) => (
        <span key={entry.label} className="series-key">
          <svg width="22" height="10" aria-hidden="true">
            <line
              x1="1"
              x2="21"
              y1="5"
              y2="5"
              stroke={entry.colour}
              strokeWidth="2"
              strokeDasharray={entry.dash}
              strokeLinecap="round"
            />
            {entry.marker ? <circle cx="11" cy="5" r="3" fill={entry.colour} /> : null}
          </svg>
          {entry.label}
        </span>
      ))}
    </div>
  );
}

function sizeTicks(sizes: number[]): number[] {
  if (sizes.length <= 7) return sizes;
  const ticks = sizes.filter((_, index) => index % 2 === 0);
  ticks[ticks.length - 1] = sizes[sizes.length - 1];
  return [...new Set(ticks)];
}

interface GrowthRow {
  bytes: number;
  measured?: number;
  linear?: number;
  nLogN?: number;
}

/** Time against input size on log-log axes, with the fitted theory curves. */
export function GrowthChart({
  algorithm,
  direction,
  points,
  analysis,
  sizes,
}: {
  algorithm: AlgorithmId;
  direction: 'compress' | 'decompress';
  points: BenchmarkPoint[];
  analysis?: GrowthAnalysis;
  sizes: number[];
}) {
  const colour = getAlgorithmColour(algorithm);
  const linearFit = analysis?.fits.find((fit) => fit.model === 'n');
  const nLogNFit = analysis?.fits.find((fit) => fit.model === 'n log n');
  const measured = new Map(
    points.filter((point) => point.algorithm === algorithm).map((point) => [point.bytes, point[direction].medianUs]),
  );

  const rows: GrowthRow[] = sizes.map((bytes) => {
    const inFit = analysis !== undefined && bytes >= analysis.fitFromBytes;
    return {
      bytes,
      measured: measured.get(bytes),
      linear: inFit && linearFit ? predictMicroseconds(linearFit, bytes) : undefined,
      nLogN: inFit && nLogNFit ? predictMicroseconds(nLogNFit, bytes) : undefined,
    };
  });
  const yAxis = decadeTicks(rows.flatMap((row) => [row.measured ?? NaN, row.linear ?? NaN]));
  const xDomain: [number, number] = [sizes[0] ?? 1024, sizes[sizes.length - 1] ?? 2048];

  return (
    <ChartFrame
      title="Time against input size"
      subtitle="Both axes logarithmic. A line parallel to the O(n) fit is linear growth."
      legend={
        <LineLegend
          entries={[
            { label: 'Measured', colour, marker: true },
            { label: 'Fitted O(n)', colour: THEORY_LINEAR.stroke, dash: THEORY_LINEAR.dash },
            { label: 'Fitted O(n log n)', colour: THEORY_NLOGN.stroke, dash: THEORY_NLOGN.dash },
          ]}
        />
      }
    >
      <ResponsiveContainer width="100%" height={230}>
        <LineChart data={rows} margin={{ top: 6, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={CHART_GRID} />
          <XAxis
            dataKey="bytes"
            type="number"
            scale="log"
            domain={xDomain}
            ticks={sizeTicks(sizes)}
            tickFormatter={formatSizeTick}
            allowDataOverflow
            {...axisStyle}
          />
          <YAxis
            type="number"
            scale="log"
            domain={yAxis.domain}
            ticks={yAxis.ticks}
            tickFormatter={formatMicroseconds}
            allowDataOverflow
            width={58}
            {...axisStyle}
          />
          <Tooltip
            cursor={{ stroke: 'var(--border-strong)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as GrowthRow;
              const entries = [
                { id: 'measured', name: 'Measured', value: formatMicroseconds(row.measured ?? NaN), colour },
              ];
              if (row.linear !== undefined) {
                entries.push({ id: 'linear', name: 'O(n) fit', value: formatMicroseconds(row.linear), colour: THEORY_LINEAR.stroke });
              }
              if (row.nLogN !== undefined) {
                entries.push({ id: 'nlogn', name: 'O(n log n) fit', value: formatMicroseconds(row.nLogN), colour: THEORY_NLOGN.stroke });
              }
              return <TooltipCard heading={formatSizeTick(row.bytes)} entries={entries} />;
            }}
          />
          <Line
            dataKey="linear"
            stroke={THEORY_LINEAR.stroke}
            strokeWidth={1.5}
            strokeDasharray={THEORY_LINEAR.dash}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="nLogN"
            stroke={THEORY_NLOGN.stroke}
            strokeWidth={1.5}
            strokeDasharray={THEORY_NLOGN.dash}
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="measured"
            stroke={colour}
            strokeWidth={2}
            dot={{ r: 3.5, fill: colour, stroke: 'var(--surface-card)', strokeWidth: 1.5 }}
            activeDot={{ r: 5 }}
            connectNulls
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

interface PerByteRow {
  bytes: number;
  measured?: number;
  linear?: number;
  nLogN?: number;
}

/**
 * Nanoseconds per input byte. The O(n) reference is the fitted linear model
 * divided by n, which is flat apart from its fixed cost; the n log n reference
 * starts at the first fitted point and rises by log2(n) / log2(n0), which is
 * what an n log n algorithm's time per byte would do from there.
 */
export function PerByteChart({ algorithm, analysis }: { algorithm: AlgorithmId; analysis: GrowthAnalysis }) {
  const colour = getAlgorithmColour(algorithm);
  const linearFit = analysis.fits.find((fit) => fit.model === 'n');
  const anchor = analysis.nanosecondsPerByte.find((point) => point.bytes >= analysis.fitFromBytes);

  const rows: PerByteRow[] = analysis.nanosecondsPerByte.map((point) => {
    const inFit = point.bytes >= analysis.fitFromBytes;
    return {
      bytes: point.bytes,
      measured: point.value,
      linear: inFit && linearFit ? (predictMicroseconds(linearFit, point.bytes) * 1000) / point.bytes : undefined,
      nLogN:
        inFit && anchor ? (anchor.value * Math.log2(point.bytes)) / Math.log2(anchor.bytes) : undefined,
    };
  });
  const sizes = rows.map((row) => row.bytes);
  const yMax = niceCeiling(Math.max(...rows.flatMap((row) => [row.measured ?? 0, row.nLogN ?? 0])) * 1.05);

  return (
    <ChartFrame
      title="Time per byte"
      subtitle="Flat means linear. An n log n algorithm would rise along the dotted line."
      legend={
        <LineLegend
          entries={[
            { label: 'Measured', colour, marker: true },
            { label: 'O(n) fit', colour: THEORY_LINEAR.stroke, dash: THEORY_LINEAR.dash },
            { label: 'If it were n log n', colour: THEORY_NLOGN.stroke, dash: THEORY_NLOGN.dash },
          ]}
        />
      }
    >
      <ResponsiveContainer width="100%" height={230}>
        <LineChart data={rows} margin={{ top: 6, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={CHART_GRID} />
          <XAxis
            dataKey="bytes"
            type="number"
            scale="log"
            domain={[sizes[0], sizes[sizes.length - 1]]}
            ticks={sizeTicks(sizes)}
            tickFormatter={formatSizeTick}
            allowDataOverflow
            {...axisStyle}
          />
          <YAxis
            type="number"
            domain={[0, yMax]}
            tickFormatter={(value: number) => `${+value.toPrecision(3)} ns`}
            width={58}
            {...axisStyle}
          />
          <Tooltip
            cursor={{ stroke: 'var(--border-strong)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as PerByteRow;
              const entries = [
                { id: 'measured', name: 'Measured', value: `${(row.measured ?? 0).toFixed(2)} ns/byte`, colour },
              ];
              if (row.linear !== undefined) {
                entries.push({ id: 'linear', name: 'O(n) fit', value: `${row.linear.toFixed(2)} ns/byte`, colour: THEORY_LINEAR.stroke });
              }
              if (row.nLogN !== undefined) {
                entries.push({ id: 'nlogn', name: 'If n log n', value: `${row.nLogN.toFixed(2)} ns/byte`, colour: THEORY_NLOGN.stroke });
              }
              return <TooltipCard heading={formatSizeTick(row.bytes)} entries={entries} />;
            }}
          />
          <Line dataKey="linear" stroke={THEORY_LINEAR.stroke} strokeWidth={1.5} strokeDasharray={THEORY_LINEAR.dash} dot={false} activeDot={false} isAnimationActive={false} />
          <Line dataKey="nLogN" stroke={THEORY_NLOGN.stroke} strokeWidth={1.5} strokeDasharray={THEORY_NLOGN.dash} dot={false} activeDot={false} isAnimationActive={false} />
          <Line
            dataKey="measured"
            stroke={colour}
            strokeWidth={2}
            dot={{ r: 3.5, fill: colour, stroke: 'var(--surface-card)', strokeWidth: 1.5 }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

interface TreeRow {
  symbols: number;
  measured: number;
  linear?: number;
  kLogK?: number;
}

/** Huffman tree construction alone, against the number of distinct symbols. */
export function TreeChart({ points, analysis }: { points: TreePoint[]; analysis: TreeAnalysis | null }) {
  const colour = getAlgorithmColour('huffman');
  const linearFit = analysis?.fits.find((fit) => fit.model === 'n');
  const kLogKFit = analysis?.fits.find((fit) => fit.model === 'n log n');
  const rows: TreeRow[] = [...points]
    .sort((a, b) => a.symbols - b.symbols)
    .map((point) => ({
      symbols: point.symbols,
      measured: point.build.medianUs,
      linear: linearFit ? predictMicroseconds(linearFit, point.symbols) : undefined,
      kLogK: kLogKFit ? predictMicroseconds(kLogKFit, point.symbols) : undefined,
    }));
  const yAxis = decadeTicks(rows.map((row) => row.measured));

  return (
    <ChartFrame
      title="Building the Huffman tree"
      subtitle="Time to build the tree alone, against the number of distinct symbols k. Both axes logarithmic."
      legend={
        <LineLegend
          entries={[
            { label: 'Measured', colour, marker: true },
            { label: 'Fitted O(k)', colour: THEORY_LINEAR.stroke, dash: THEORY_LINEAR.dash },
            { label: 'Fitted O(k log k)', colour: THEORY_NLOGN.stroke, dash: THEORY_NLOGN.dash },
          ]}
        />
      }
    >
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={rows} margin={{ top: 6, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={CHART_GRID} />
          <XAxis
            dataKey="symbols"
            type="number"
            scale="log"
            domain={[2, 256]}
            ticks={[2, 4, 8, 16, 32, 64, 128, 256]}
            allowDataOverflow
            {...axisStyle}
          />
          <YAxis
            type="number"
            scale="log"
            domain={yAxis.domain}
            ticks={yAxis.ticks}
            tickFormatter={formatMicroseconds}
            allowDataOverflow
            width={58}
            {...axisStyle}
          />
          <Tooltip
            cursor={{ stroke: 'var(--border-strong)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as TreeRow;
              const entries = [{ id: 'measured', name: 'Measured', value: formatMicroseconds(row.measured), colour }];
              if (row.linear !== undefined) {
                entries.push({ id: 'linear', name: 'O(k) fit', value: formatMicroseconds(row.linear), colour: THEORY_LINEAR.stroke });
              }
              if (row.kLogK !== undefined) {
                entries.push({ id: 'klogk', name: 'O(k log k) fit', value: formatMicroseconds(row.kLogK), colour: THEORY_NLOGN.stroke });
              }
              return <TooltipCard heading={`k = ${row.symbols} symbols`} entries={entries} />;
            }}
          />
          <Line dataKey="linear" stroke={THEORY_LINEAR.stroke} strokeWidth={1.5} strokeDasharray={THEORY_LINEAR.dash} dot={false} activeDot={false} isAnimationActive={false} />
          <Line dataKey="kLogK" stroke={THEORY_NLOGN.stroke} strokeWidth={1.5} strokeDasharray={THEORY_NLOGN.dash} dot={false} activeDot={false} isAnimationActive={false} />
          <Line
            dataKey="measured"
            stroke={colour}
            strokeWidth={2}
            dot={{ r: 3.5, fill: colour, stroke: 'var(--surface-card)', strokeWidth: 1.5 }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

type OverviewRow = { bytes: number } & Partial<Record<AlgorithmId, number>>;

/**
 * Every algorithm on one log-log chart. Used while a benchmark runs, when the
 * points arrive one at a time, and as the overview once it has finished.
 */
export function OverviewChart({
  points,
  algorithms,
  sizes,
  direction,
}: {
  points: BenchmarkPoint[];
  algorithms: AlgorithmId[];
  sizes: number[];
  direction: 'compress' | 'decompress';
}) {
  const rows: OverviewRow[] = sizes.map((bytes) => {
    const row: OverviewRow = { bytes };
    for (const point of points) {
      if (point.bytes === bytes) row[point.algorithm] = point[direction].medianUs;
    }
    return row;
  });
  const yAxis = decadeTicks(points.map((point) => point[direction].medianUs));

  return (
    <ChartFrame
      title={direction === 'compress' ? 'Compression time, all methods' : 'Decompression time, all methods'}
      subtitle="Both axes logarithmic, so parallel lines grow at the same rate and the vertical gap is a constant factor."
      legend={<AlgorithmLegend ids={algorithms} />}
    >
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={rows} margin={{ top: 6, right: 12, bottom: 4, left: 4 }}>
          <CartesianGrid stroke={CHART_GRID} />
          <XAxis
            dataKey="bytes"
            type="number"
            scale="log"
            domain={[sizes[0] ?? 1024, sizes[sizes.length - 1] ?? 2048]}
            ticks={sizeTicks(sizes)}
            tickFormatter={formatSizeTick}
            allowDataOverflow
            {...axisStyle}
          />
          <YAxis
            type="number"
            scale="log"
            domain={yAxis.domain}
            ticks={yAxis.ticks}
            tickFormatter={formatMicroseconds}
            allowDataOverflow
            width={58}
            {...axisStyle}
          />
          <Tooltip
            cursor={{ stroke: 'var(--border-strong)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const row = payload[0].payload as OverviewRow;
              return (
                <TooltipCard
                  heading={formatSizeTick(row.bytes)}
                  entries={algorithms
                    .filter((id) => row[id] !== undefined)
                    .map((id) => ({
                      id,
                      name: getAlgorithmName(id),
                      value: formatMicroseconds(row[id]!),
                      colour: getAlgorithmColour(id),
                    }))}
                />
              );
            }}
          />
          {algorithms.map((id) => (
            <Line
              key={id}
              dataKey={id}
              name={getAlgorithmName(id)}
              stroke={getAlgorithmColour(id)}
              strokeWidth={2}
              dot={{ r: 3, fill: getAlgorithmColour(id), stroke: 'var(--surface-card)', strokeWidth: 1.5 }}
              activeDot={{ r: 5 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
