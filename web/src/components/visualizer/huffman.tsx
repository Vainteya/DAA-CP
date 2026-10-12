// Huffman coding, one merge at a time.
//
// The steps follow the engine's own record of its run: the counts it took,
// each pair it popped from its priority queue, the tree that resulted and the
// codes it read off it. The picture at each step is the forest of trees still
// in the queue, lightest first, which is exactly what the next merge chooses
// from.

import type { HuffmanTrace } from '../../lib/types';
import { ByteStrip, plural, symbolLabel, type VisualStep } from './common';

type TraceNode = HuffmanTrace['nodes'][number];

interface Placed {
  id: number;
  x: number;
  y: number;
}

const LEVEL_HEIGHT = 58;
const LEAF_SPACING = 46;
const NODE_RADIUS = 16;
const TREE_GAP = 22;

/** Lays out a forest: leaves left to right in tree order, parents centred over children. */
function layoutForest(nodes: TraceNode[], roots: number[]) {
  const placed = new Map<number, Placed>();
  let cursor = NODE_RADIUS + 8;
  let deepest = 0;

  const place = (id: number, depth: number): number => {
    const node = nodes[id];
    deepest = Math.max(deepest, depth);
    let x: number;
    if (node.leaf) {
      x = cursor;
      cursor += LEAF_SPACING;
    } else {
      const left = place(node.left, depth + 1);
      const right = place(node.right, depth + 1);
      x = (left + right) / 2;
    }
    placed.set(id, { id, x, y: NODE_RADIUS + 8 + depth * LEVEL_HEIGHT });
    return x;
  };

  for (const root of roots) {
    place(root, 0);
    cursor += TREE_GAP;
  }
  return {
    placed,
    width: Math.max(cursor - TREE_GAP - LEAF_SPACING + NODE_RADIUS * 2 + 16, 120),
    // Leaves carry their symbol underneath, so leave room for it.
    height: NODE_RADIUS * 2 + 16 + deepest * LEVEL_HEIGHT + 22,
  };
}

function Forest({
  trace,
  roots,
  highlight,
}: {
  trace: HuffmanTrace;
  roots: number[];
  highlight: number[];
}) {
  const { nodes } = trace;
  const { placed, width, height } = layoutForest(nodes, roots);
  const marked = new Set(highlight);

  return (
    <div className="tree-wrap">
      <svg
        className="tree"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${plural(roots.length, 'tree')} in the priority queue`}
      >
        {[...placed.values()].map(({ id, x, y }) => {
          const node = nodes[id];
          if (node.leaf) return null;
          return [node.left, node.right].map((child, side) => {
            const target = placed.get(child)!;
            const midX = (x + target.x) / 2;
            const midY = (y + target.y) / 2;
            return (
              <g key={`${id}-${child}`}>
                <line
                  x1={x}
                  y1={y}
                  x2={target.x}
                  y2={target.y}
                  className={marked.has(id) && marked.has(child) ? 'tree__edge tree__edge--new' : 'tree__edge'}
                />
                <text x={midX + (side === 0 ? -9 : 9)} y={midY - 2} className="tree__bit" textAnchor="middle">
                  {side}
                </text>
              </g>
            );
          });
        })}
        {[...placed.values()].map(({ id, x, y }) => {
          const node = nodes[id];
          const className = marked.has(id) ? 'tree__node tree__node--new' : 'tree__node';
          return (
            <g key={id} className={className}>
              <circle cx={x} cy={y} r={NODE_RADIUS} />
              <text x={x} y={y + 4} textAnchor="middle" className="tree__weight">
                {node.weight}
              </text>
              {node.leaf ? (
                <text x={x} y={y + NODE_RADIUS + 15} textAnchor="middle" className="tree__symbol">
                  {symbolLabel(node.symbol)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function describeNode(node: TraceNode, nodes: TraceNode[]): string {
  if (node.leaf) return `“${symbolLabel(node.symbol)}” (${node.weight})`;
  // An internal node is named by the symbols under it, which is how people
  // follow the merges on a whiteboard.
  const symbols: string[] = [];
  const walk = (current: TraceNode) => {
    if (current.leaf) symbols.push(symbolLabel(current.symbol));
    else {
      walk(nodes[current.left]);
      walk(nodes[current.right]);
    }
  };
  walk(node);
  return `{${symbols.join('')}} (${node.weight})`;
}

function QueueChips({ trace, queue, taken }: { trace: HuffmanTrace; queue: number[]; taken: number[] }) {
  return (
    <div className="queue">
      <span className="card__note">Priority queue, lightest first:</span>
      {queue.map((id) => (
        <span key={id} className={taken.includes(id) ? 'queue__item queue__item--taken' : 'queue__item'}>
          {describeNode(trace.nodes[id], trace.nodes)}
        </span>
      ))}
    </div>
  );
}

function CodeTable({ trace, showBits }: { trace: HuffmanTrace; showBits: boolean }) {
  const counts = new Map(trace.frequencies.map((entry) => [entry.symbol, entry.count]));
  const rows = [...trace.codes].sort(
    (a, b) => (counts.get(b.symbol) ?? 0) - (counts.get(a.symbol) ?? 0) || a.code.length - b.code.length,
  );
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">Symbol</th>
            <th scope="col" className="numeric">
              Count
            </th>
            <th scope="col">Code</th>
            {showBits ? (
              <th scope="col" className="numeric">
                Bits used
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.symbol}>
              <th scope="row" style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                {symbolLabel(row.symbol)}
              </th>
              <td className="numeric">{counts.get(row.symbol)}</td>
              <td>
                <code>{row.code}</code>
              </td>
              {showBits ? (
                <td className="numeric">
                  {counts.get(row.symbol)} &times; {row.code.length} = {(counts.get(row.symbol) ?? 0) * row.code.length}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function buildHuffmanSteps(trace: HuffmanTrace): VisualStep[] {
  const steps: VisualStep[] = [];
  const { nodes, merges, input } = trace;
  const codeFor = new Map(trace.codes.map((entry) => [entry.symbol, entry.code]));
  const initialQueue = merges.length > 0 ? merges[0].queue : [trace.root];
  const distinct = trace.frequencies.length;

  steps.push({
    title: 'Count every symbol',
    what: `Read the ${plural(input.length, 'byte')} once and count each value: ${plural(distinct, 'distinct symbol')}. Each becomes a one-node tree weighted by its count.`,
    why: 'Huffman coding only looks at how often each symbol occurs, so the counts are all it needs. The trees go into a priority queue keyed by weight, so the lightest is always at the front.',
    view: (
      <>
        <ByteStrip bytes={input} tone={() => undefined} />
        <QueueChips trace={trace} queue={initialQueue} taken={[]} />
        <Forest trace={trace} roots={initialQueue} highlight={[]} />
      </>
    ),
  });

  merges.forEach((merge, index) => {
    const first = nodes[merge.first];
    const second = nodes[merge.second];
    const parent = nodes[merge.parent];
    const after = merges[index + 1]?.queue ?? [trace.root];
    const tie = first.weight === second.weight || (merge.queue[2] !== undefined && nodes[merge.queue[2]].weight === second.weight);
    const remaining = after.length;
    steps.push({
      title: `Merge ${index + 1} of ${merges.length}`,
      what: `Take the two lightest trees, ${describeNode(first, nodes)} and ${describeNode(second, nodes)}, and join them under a new node of weight ${first.weight} + ${second.weight} = ${parent.weight}. ${remaining === 1 ? 'One tree is left: that is the Huffman tree.' : `${plural(remaining, 'tree')} left in the queue.`}`,
      why:
        index === 0
          ? 'The greedy choice: the two rarest symbols should be the deepest leaves, so they get the longest codes. Joining them first puts them one level down, and every later merge pushes them one level deeper.'
          : `A merged tree behaves like one symbol whose count is the sum of its leaves, so the same rule repeats: always join the two lightest.${tie ? ' Where weights tie, either choice gives an equally short output; the engine takes the node created first.' : ''}`,
      view: (
        <>
          <QueueChips trace={trace} queue={merge.queue} taken={[merge.first, merge.second]} />
          <Forest trace={trace} roots={after} highlight={[merge.first, merge.second, merge.parent]} />
        </>
      ),
    });
  });

  const singleLeaf = merges.length === 0;
  steps.push({
    title: 'Read off the codes',
    what: singleLeaf
      ? 'There is only one distinct symbol, so the tree is a single leaf with no branches. The engine gives it the one-bit code 0.'
      : 'Each symbol’s code is its path from the root: 0 for every left branch, 1 for every right one.',
    why: singleLeaf
      ? 'With nothing to tell apart there is no information to send per symbol; the decoder only needs the stored length.'
      : 'Frequent symbols were merged last, so they sit near the root and get short codes. Symbols are only ever at leaves, so no code is the start of another, and the bit stream can be split back into symbols without separators.',
    view: (
      <>
        <Forest trace={trace} roots={[trace.root]} highlight={[]} />
        <CodeTable trace={trace} showBits={false} />
      </>
    ),
  });

  const inputBits = input.length * 8;
  // The engine pads the stored tree to a whole byte before the codes start,
  // and the codes to a whole byte at the end.
  const treeBytes = Math.ceil(trace.treeBits / 8);
  const payloadBytes = trace.compressedBytes - 12 - treeBytes;
  steps.push({
    title: 'Encode the input',
    what: `Replace every byte with its code. The ${plural(input.length, 'byte')} take ${plural(trace.payloadBits, 'bit')} instead of ${inputBits}. With the stored tree (${trace.treeBits} bits) and the 12-byte header, the output is ${plural(trace.compressedBytes, 'byte')}.`,
    why:
      trace.compressedBytes >= input.length
        ? 'The codes themselves saved space, but the decoder needs the tree and the header too, and on an input this short they cost more than the codes saved. On a real file the same overhead is a few hundred bytes against megabytes.'
        : 'The decoder rebuilds the same tree from the stored copy, then walks it bit by bit to turn the codes back into bytes.',
    view: (
      <>
        <div className="encoded">
          {input.map((byte, index) => (
            <span key={index} className="encoded__pair">
              <span className="encoded__symbol">{symbolLabel(byte)}</span>
              <code className="encoded__code">{codeFor.get(byte)}</code>
            </span>
          ))}
        </div>
        <CodeTable trace={trace} showBits />
        <p className="card__note">
          12-byte header (format tag and original length) + {trace.treeBits} tree bits, padded to {treeBytes} bytes +{' '}
          {trace.payloadBits} code bits, padded to {payloadBytes} bytes = {trace.compressedBytes} bytes.
        </p>
      </>
    ),
  });

  return steps;
}
