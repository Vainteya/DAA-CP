// Compression and decompression throughput, as two charts rather than one.
//
// Plotting both on a single chart would need either a second colour channel
// (which would clash with colour meaning "which algorithm") or two y-scales,
// and a two-scale plot invents a relationship that is not in the data. Two
// panels avoid both.
//
// The panels carry their own scales rather than a shared one. Decompression is
// routinely an order of magnitude faster than compression, so a shared scale
// flattens the compression panel into three bars of near-zero height and the
// question that panel exists to answer — which algorithm compresses fastest —
// stops being readable. Each panel is therefore its own comparison, and the
// subtitles say so, so nobody reads a bar height across the two.

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { getAlgorithmColour, inAlgorithmOrder } from '../lib/algorithms';
import { formatMilliseconds, formatThroughput } from '../lib/format';
import type { AlgorithmResult } from '../lib/types';
import { axisStyle, ChartFrame, CHART_GRID, niceCeiling, TooltipCard } from './chart-parts';

interface Row {
  id: string;
  name: string;
  throughput: number;
  milliseconds: number;
  colour: string;
}

function ThroughputChart({
  title,
  subtitle,
  rows,
}: {
  title: string;
  subtitle: string;
  rows: Row[];
}) {
  const domainMax = niceCeiling(Math.max(...rows.map((row) => row.throughput)));

  return (
    <ChartFrame title={title} subtitle={subtitle}>
      <ResponsiveContainer width="100%" height={210}>
        <BarChart data={rows} margin={{ top: 20, right: 8, bottom: 4, left: 4 }} barCategoryGap="30%">
          <CartesianGrid vertical={false} stroke={CHART_GRID} />
          <XAxis dataKey="name" {...axisStyle} interval={0} />
          <YAxis
            domain={[0, domainMax]}
            tickFormatter={(value: number) => `${value}`}
            width={46}
            {...axisStyle}
          />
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
                      id: 'throughput',
                      name: 'Throughput',
                      value: formatThroughput(row.throughput),
                      colour: row.colour,
                    },
                    {
                      id: 'time',
                      name: 'Time taken',
                      value: formatMilliseconds(row.milliseconds),
                      colour: row.colour,
                    },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="throughput" barSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {rows.map((row) => (
              <Cell key={row.id} fill={row.colour} />
            ))}
            <LabelList
              dataKey="throughput"
              position="top"
              offset={7}
              formatter={(value: number) => value.toFixed(value < 10 ? 1 : 0)}
              style={{ fill: 'var(--text-secondary)', fontSize: 11 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export function SpeedCharts({ results }: { results: AlgorithmResult[] }) {
  const ordered = inAlgorithmOrder(results);

  const toRow = (result: AlgorithmResult, direction: 'compress' | 'decompress'): Row => ({
    id: result.id,
    name: result.name,
    throughput:
      direction === 'compress'
        ? result.compressThroughputMBps
        : result.decompressThroughputMBps,
    milliseconds: direction === 'compress' ? result.compressMs : result.decompressMs,
    colour: getAlgorithmColour(result.id),
  });

  const compressRows = ordered.map((result) => toRow(result, 'compress'));
  const decompressRows = ordered.map((result) => toRow(result, 'decompress'));

  return (
    <div className="stack">
      <div className="grid-two">
        <ThroughputChart
          title="Compression speed"
          subtitle="Megabytes of input per second. Taller is faster."
          rows={compressRows}
        />
        <ThroughputChart
          title="Decompression speed"
          subtitle="Megabytes of output per second. Taller is faster."
          rows={decompressRows}
        />
      </div>
      <p className="card__note">
        Each panel has its own scale, so compare bars within a panel rather than across the two.
        The exact figures for both are in the table below.
      </p>
    </div>
  );
}
