// The routing diagram on the home page: a file goes in, through each method,
// through the round-trip check, and out as a .clab file that Restore can undo.
//
// The layout is a schematic of what the API really does with an upload. The
// moving pulses are decoration with one exception, stated under the diagram:
// once something has been measured, each method's pulse speed is scaled by
// that method's measured compression throughput on the latest run, and the
// numbers on the nodes are that run's numbers. With no run yet, the pulses all
// move at one speed and the nodes say so instead of showing figures.

import { motion, useReducedMotion } from 'framer-motion';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ALGORITHM_ORDER, getAlgorithmColour, getAlgorithmName } from '../../lib/algorithms';
import { formatBytes, formatMilliseconds, formatRatio, formatThroughput, shortenFileName } from '../../lib/format';
import type { AlgorithmId, CompressionRun } from '../../lib/types';
import { SNAPPY_SPRING } from './motion';

const NODE_W = 160;
const NODE_H = 46;
const INPUT = { x: 100, y: 178 };
const VERIFY = { x: 680, y: 178 };
const OUTPUT = { x: 890, y: 118 };
const RESTORE = { x: 890, y: 238 };
const METHOD_X = 410;
const METHOD_Y = [35, 92, 149, 206, 263, 320];

const left = (x: number) => x - NODE_W / 2;
const right = (x: number) => x + NODE_W / 2;

function methodRoute(y: number) {
  const splitX = (right(INPUT.x) + left(METHOD_X)) / 2;
  const joinX = (right(METHOD_X) + left(VERIFY.x)) / 2;
  return `M${right(INPUT.x)} ${INPUT.y} H${splitX} V${y} H${left(METHOD_X)} M${right(METHOD_X)} ${y} H${joinX} V${VERIFY.y} H${left(VERIFY.x)}`;
}

// The pulse rides one continuous path, so it is drawn through the node too.
function methodPulsePath(y: number) {
  const splitX = (right(INPUT.x) + left(METHOD_X)) / 2;
  const joinX = (right(METHOD_X) + left(VERIFY.x)) / 2;
  return `M${right(INPUT.x)} ${INPUT.y} H${splitX} V${y} H${joinX} V${VERIFY.y} H${left(VERIFY.x)}`;
}

const forkX = (right(VERIFY.x) + left(OUTPUT.x)) / 2;
const OUTPUT_ROUTE = `M${right(VERIFY.x)} ${VERIFY.y} H${forkX} V${OUTPUT.y} H${left(OUTPUT.x)}`;
const RESTORE_ROUTE = `M${OUTPUT.x} ${OUTPUT.y + NODE_H / 2} V${RESTORE.y - NODE_H / 2}`;

/** Seconds per trip for each method: real throughput when a run exists, else one shared speed. */
function pulseDurations(run: CompressionRun | null): Record<AlgorithmId, number> {
  const durations = { huffman: 2.4, lzw: 2.4, lz77: 2.4, hybrid: 2.4, adaptive: 2.4, smart: 2.4 };
  if (!run) return durations;
  const measured = run.algorithms.filter(
    (result) => !result.error && result.compressThroughputMBps > 0,
  );
  const fastest = Math.max(0, ...measured.map((result) => result.compressThroughputMBps));
  for (const result of measured) {
    const slowdown = Math.sqrt(fastest / result.compressThroughputMBps);
    durations[result.id] = Math.min(7, Math.max(1.4, 1.6 * slowdown));
  }
  return durations;
}

function Node({
  x,
  y,
  title,
  detail,
  active,
  swatch,
  delay,
}: {
  x: number;
  y: number;
  title: string;
  detail: string;
  active?: boolean;
  swatch?: string;
  delay: number;
}) {
  return (
    <motion.g
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SNAPPY_SPRING, delay }}
    >
      <rect
        className={active ? 'route-node route-node--active' : 'route-node'}
        x={left(x)}
        y={y - NODE_H / 2}
        width={NODE_W}
        height={NODE_H}
      />
      {swatch ? (
        <rect x={left(x)} y={y - NODE_H / 2} width={6} height={NODE_H} fill={swatch} />
      ) : null}
      <text className="route-node__title" x={left(x) + 14} y={y - 3}>
        {title}
      </text>
      <text className="route-node__detail" x={left(x) + 14} y={y + 13}>
        {detail}
      </text>
    </motion.g>
  );
}

export function PipelineDiagram({ run }: { run: CompressionRun | null }) {
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const [focused, setFocused] = useState<AlgorithmId | null>(null);
  const durations = pulseDurations(run);

  const resultFor = (id: AlgorithmId) => run?.algorithms.find((result) => result.id === id);
  const focusedResult = focused ? resultFor(focused) : undefined;
  const allLossless = run ? run.algorithms.every((result) => !result.error && result.lossless) : null;

  return (
    <figure className="routing" style={{ margin: 0 }}>
      <div className="routing__canvas">
        <svg
          viewBox="0 0 1000 356"
          role="img"
          aria-label="Pipeline: your file goes to Huffman, LZW, LZ77, LZ77 + Huffman, the per-block adaptive codec and the smart codec, each output is decompressed and checked, then saved as a .clab file that the Restore page turns back into the original."
        >
          {ALGORITHM_ORDER.map((id, index) => (
            <path
              key={id}
              d={methodRoute(METHOD_Y[index])}
              className={
                focused === id
                  ? 'route route--active'
                  : focused
                    ? 'route route--dim'
                    : 'route'
              }
            />
          ))}
          <path d={OUTPUT_ROUTE} className="route" />
          <path d={RESTORE_ROUTE} className="route" />

          {!reduceMotion
            ? ALGORITHM_ORDER.map((id, index) => (
                <circle key={`${id}-${durations[id]}`} r={4} className="route-pulse">
                  <animateMotion
                    dur={`${durations[id]}s`}
                    begin={`${index * 0.35}s`}
                    repeatCount="indefinite"
                    path={methodPulsePath(METHOD_Y[index])}
                  />
                </circle>
              ))
            : null}
          {!reduceMotion ? (
            <>
              <circle r={4} className="route-pulse">
                <animateMotion dur="1.6s" begin="0.8s" repeatCount="indefinite" path={OUTPUT_ROUTE} />
              </circle>
              <circle r={4} className="route-pulse">
                <animateMotion dur="1.2s" begin="1.4s" repeatCount="indefinite" path={RESTORE_ROUTE} />
              </circle>
            </>
          ) : null}

          <Node
            x={INPUT.x}
            y={INPUT.y}
            title="INPUT"
            detail={run ? shortenFileName(run.fileName, 18) : 'your file'}
            delay={0}
          />

          {ALGORITHM_ORDER.map((id, index) => {
            const result = resultFor(id);
            const detail = !run
              ? 'not run yet'
              : !result || result.error
                ? 'failed'
                : `${formatRatio(result.compressionRatio)} · ${formatBytes(result.compressedBytes)}`;
            return (
              <g
                key={id}
                className="route-target"
                tabIndex={0}
                role="link"
                aria-label={`${getAlgorithmName(id)}: open how it works`}
                onMouseEnter={() => setFocused(id)}
                onMouseLeave={() => setFocused(null)}
                onFocus={() => setFocused(id)}
                onBlur={() => setFocused(null)}
                onClick={() => navigate(`/algorithms#${id}`)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') navigate(`/algorithms#${id}`);
                }}
              >
                <Node
                  x={METHOD_X}
                  y={METHOD_Y[index]}
                  title={getAlgorithmName(id).toUpperCase()}
                  detail={detail}
                  active={focused === id}
                  swatch={getAlgorithmColour(id)}
                  delay={0.06 + index * 0.05}
                />
              </g>
            );
          })}

          <Node
            x={VERIFY.x}
            y={VERIFY.y}
            title="ROUND-TRIP CHECK"
            detail={
              allLossless === null ? 'decompress + compare' : allLossless ? 'all exact' : 'mismatch found'
            }
            delay={0.32}
          />
          <Node x={OUTPUT.x} y={OUTPUT.y} title="OUTPUT .CLAB" detail="download" delay={0.38} />
          <Node x={RESTORE.x} y={RESTORE.y} title="RESTORE" detail="back to original" delay={0.44} />
        </svg>
      </div>

      <figcaption className="routing__readout">
        {focused ? (
          focusedResult && !focusedResult.error ? (
            <span>
              <strong>{getAlgorithmName(focused)}</strong> on {run?.fileName}:{' '}
              {formatBytes(focusedResult.originalBytes)} to {formatBytes(focusedResult.compressedBytes)},{' '}
              {formatRatio(focusedResult.compressionRatio)}, compressed in{' '}
              {formatMilliseconds(focusedResult.compressMs)} (
              {formatThroughput(focusedResult.compressThroughputMBps)}). Click for how it works.
            </span>
          ) : (
            <span>
              <strong>{getAlgorithmName(focused)}</strong>: nothing measured yet. Click for how it
              works.
            </span>
          )
        ) : run ? (
          <span>
            Node figures are from your latest run, {run.fileName}. Each method&rsquo;s pulse speed
            follows its measured compression speed on that run; the other pulses are decoration.
            Hover a method for details.
          </span>
        ) : (
          <span>
            Schematic only: nothing has been measured yet, so the nodes show no figures and the
            pulses are decoration. Compress a file and this diagram shows its real numbers.
          </span>
        )}
      </figcaption>
    </figure>
  );
}
