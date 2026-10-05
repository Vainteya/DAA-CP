// How often each byte value occurs in the uploaded file.
//
// This is the chart that explains the results rather than reporting them. A
// file whose bars are tall in a few places has low entropy and gives Huffman
// something to work with; a file whose bars are level across the width has
// high entropy and is where Huffman stalls while the dictionary coders can
// still win on repetition.
//
// One series, so there is no legend: the title says what is plotted.

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { formatBits, formatNumber, formatPercent } from '../lib/format';
import type { FileProfile } from '../lib/types';
import { axisStyle, ChartFrame, CHART_GRID, TooltipCard } from './chart-parts';

/** Prints a byte value as its character when printable, otherwise as hex. */
function describeByte(value: number): string {
  if (value >= 33 && value <= 126) return `'${String.fromCharCode(value)}' (${value})`;
  if (value === 32) return `space (32)`;
  if (value === 10) return `newline (10)`;
  if (value === 13) return `carriage return (13)`;
  if (value === 9) return `tab (9)`;
  return `0x${value.toString(16).padStart(2, '0')} (${value})`;
}

interface Row {
  byteValue: number;
  count: number;
  share: number;
}

export function ByteHistogram({ profile }: { profile: FileProfile }) {
  const rows: Row[] = profile.histogram.map((count, byteValue) => ({
    byteValue,
    count,
    share: profile.bytes > 0 ? (100 * count) / profile.bytes : 0,
  }));

  const mostCommon = [...rows]
    .filter((row) => row.count > 0)
    .sort((first, second) => second.count - first.count)
    .slice(0, 5);

  return (
    <div className="stack">
      <ChartFrame
        title="Byte values in this file"
        subtitle={`${formatNumber(profile.distinctByteValues)} of the 256 possible byte values appear. Entropy ${formatBits(
          profile.shannonEntropyBitsPerByte,
        )} per byte.`}
      >
        <ResponsiveContainer width="100%" height={190}>
          <BarChart data={rows} margin={{ top: 4, right: 8, bottom: 4, left: 4 }}>
            <CartesianGrid vertical={false} stroke={CHART_GRID} />
            <XAxis
              dataKey="byteValue"
              ticks={[0, 32, 64, 96, 128, 160, 192, 224, 255]}
              {...axisStyle}
            />
            <YAxis
              tickFormatter={(value: number) => formatNumber(value)}
              width={56}
              {...axisStyle}
            />
            <Tooltip
              cursor={{ fill: 'var(--surface-sunken)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const row = payload[0].payload as Row;
                return (
                  <TooltipCard
                    heading={describeByte(row.byteValue)}
                    entries={[
                      {
                        id: 'count',
                        name: 'Occurrences',
                        value: formatNumber(row.count),
                        colour: 'var(--accent)',
                      },
                      {
                        id: 'share',
                        name: 'Share of file',
                        value: formatPercent(row.share, 2),
                        colour: 'var(--accent)',
                      },
                    ]}
                  />
                );
              }}
            />
            <Bar dataKey="count" fill="var(--accent)" isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </ChartFrame>

      {/* The table twin for the chart above: the values that matter most, readable without hovering. */}
      {mostCommon.length > 0 ? (
        <div className="table-wrap">
          <table>
            <caption>Most frequent byte values, which get the shortest Huffman codes</caption>
            <thead>
              <tr>
                <th scope="col">Byte value</th>
                <th scope="col" className="numeric">
                  Occurrences
                </th>
                <th scope="col" className="numeric">
                  Share of file
                </th>
              </tr>
            </thead>
            <tbody>
              {mostCommon.map((row) => (
                <tr key={row.byteValue}>
                  <td>{describeByte(row.byteValue)}</td>
                  <td className="numeric">{formatNumber(row.count)}</td>
                  <td className="numeric">{formatPercent(row.share, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
