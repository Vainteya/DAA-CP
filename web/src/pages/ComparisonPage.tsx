// Algorithm Comparison: the algorithms side by side, both as fixed
// properties and as what they actually achieved across every file measured.
//
// The top half is true whatever you upload. The bottom half is drawn entirely
// from the history, so it is empty until there is something in it.

import { EmptyState, LoadingState } from '../components/EmptyState';
import {
  AverageRatioChart,
  RatioVersusEntropyChart,
  summariseRuns,
  WinCountChart,
} from '../components/ComparisonCharts';
import { ALGORITHM_ORDER, getAlgorithmColour, getProfile } from '../lib/algorithms';
import { formatNumber, formatRatio, formatThroughput } from '../lib/format';
import { useRuns } from '../lib/RunsProvider';
import type { AlgorithmId, CompressionRun } from '../lib/types';

function PropertiesTable() {
  const rows: Array<{ label: string; read: (id: (typeof ALGORITHM_ORDER)[number]) => string }> = [
    { label: 'Family', read: (id) => getProfile(id).family },
    { label: 'Published', read: (id) => getProfile(id).published },
    { label: 'Exploits', read: (id) => getProfile(id).exploits },
    { label: 'Time complexity', read: (id) => getProfile(id).timeComplexity },
    { label: 'Space complexity', read: (id) => getProfile(id).spaceComplexity },
  ];

  return (
    <div className="table-wrap">
      <table>
        <caption>
          Properties of the algorithms themselves. These do not depend on the file.
        </caption>
        <thead>
          <tr>
            <th scope="col" />
            {ALGORITHM_ORDER.map((id) => (
              <th scope="col" key={id}>
                <span
                  className="series-key"
                  style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}
                >
                  <span className="series-key__swatch" aria-hidden="true" />
                  {getProfile(id).name}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row" style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>
                {row.label}
              </th>
              {ALGORITHM_ORDER.map((id) => (
                <td key={id} style={{ whiteSpace: 'normal' }}>
                  {row.read(id)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TradeOffs() {
  return (
    <div className="grid-three">
      {ALGORITHM_ORDER.map((id) => {
        const profile = getProfile(id);
        return (
          <article
            className="card algorithm-card"
            key={id}
            style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}
          >
            <h3>{profile.name}</h3>
            <h4 style={{ marginTop: 14, fontSize: '0.82rem', color: 'var(--good)' }}>
              Where it wins
            </h4>
            <ul className="prose" style={{ paddingLeft: 18, marginTop: 6 }}>
              {profile.strengths.map((strength) => (
                <li key={strength}>{strength}</li>
              ))}
            </ul>
            <h4 style={{ marginTop: 14, fontSize: '0.82rem', color: 'var(--warning)' }}>
              Where it struggles
            </h4>
            <ul className="prose" style={{ paddingLeft: 18, marginTop: 6 }}>
              {profile.limitations.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
          </article>
        );
      })}
    </div>
  );
}

/**
 * How often the hybrid beat both of its stages, counted from the runs, so the
 * page states the record as it is, including the files where it lost.
 */
function describeHybridRecord(runs: CompressionRun[]): string {
  let beatBoth = 0;
  const lostTo: string[] = [];
  for (const run of runs) {
    const ratio = (id: AlgorithmId) =>
      run.algorithms.find((result) => result.id === id)?.compressionRatio ?? 0;
    if (ratio('hybrid') > Math.max(ratio('lz77'), ratio('huffman'))) {
      beatBoth += 1;
    } else {
      lostTo.push(run.fileName);
    }
  }
  const total = runs.length;
  const record = `LZ77 + Huffman beat both of its stages on ${formatNumber(beatBoth)} of ${formatNumber(total)} ${total === 1 ? 'file' : 'files'}.`;
  if (lostTo.length === 0) return record;
  const names = [...new Set(lostTo)];
  const examples = names.slice(0, 3).join(', ');
  return `${record} It did not on ${examples}${names.length > 3 ? ' and others' : ''}. That usually means a short file, where the two stored trees cost more than they save, or random or already-compressed data, where neither stage has anything to remove.`;
}

export function ComparisonPage() {
  const { runs, loading } = useRuns();
  const summaries = summariseRuns(runs);
  const hybridRuns = runs.filter((run) =>
    run.algorithms.some((result) => result.id === 'hybrid' && !result.error),
  );

  return (
    <div className="stack">
      <header className="page__header">
        <h1>Algorithm comparison</h1>
        <p className="page__lede">
          All three algorithms are lossless and all three are fast, so the comparison is really
          about which kind of redundancy each one can see. Huffman looks at how often each byte
          value occurs and nothing else; LZW and LZ77 look for repeated sequences and ignore
          byte frequencies entirely. The fourth method, LZ77 + Huffman, chains two of them so
          that both kinds are removed, which is how ZIP and gzip work.
        </p>
      </header>

      <div className="card">
        <div className="card__header">
          <h2>Side by side</h2>
        </div>
        <PropertiesTable />
      </div>

      <section className="stack">
        <h2>Trade-offs</h2>
        <TradeOffs />
      </section>

      <section className="stack">
        <h2>What happened on your files</h2>
        {loading ? (
          <LoadingState label="Loading your results" />
        ) : runs.length === 0 ? (
          <EmptyState
            title="No measurements to compare yet"
            body="These charts are built from files you compress. Upload one and they will fill in; there is no sample data standing in for them."
          />
        ) : (
          <div className="stack">
            <div className="grid-two">
              <div className="card">
                <AverageRatioChart summaries={summaries} />
              </div>
              <div className="card">
                <WinCountChart summaries={summaries} />
              </div>
            </div>

            <div className="card">
              <RatioVersusEntropyChart runs={runs} />
              <p className="card__note" style={{ marginTop: 12 }}>
                Dots towards the right are files whose bytes were already close to random. As
                entropy approaches 8 bits per byte every algorithm converges on 1x, and past
                that point they start costing more than they save — which is why compressing a
                JPEG again does nothing.
              </p>
            </div>

            {hybridRuns.length > 0 ? (
              <div className="card">
                <RatioVersusEntropyChart
                  runs={hybridRuns}
                  ids={['huffman', 'lz77', 'hybrid']}
                  title="Does chaining the two stages pay off?"
                  subtitle="The hybrid against the two algorithms it is made of, on the same files. Where its dots sit above both, each stage removed something the other could not. The ratio scale is logarithmic."
                />
                <p className="card__note" style={{ marginTop: 12 }}>
                  {describeHybridRecord(hybridRuns)}
                </p>
              </div>
            ) : null}

            <div className="card">
              <div className="card__header">
                <h3>The same numbers as a table</h3>
                <p className="card__note">
                  Averaged over the {formatNumber(runs.length)}{' '}
                  {runs.length === 1 ? 'file' : 'files'} in your history.
                  {hybridRuns.length < runs.length
                    ? ' Runs saved before LZ77 + Huffman was added have no result for it, so its row covers fewer files.'
                    : ''}
                </p>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Algorithm</th>
                      <th scope="col" className="numeric">
                        Files
                      </th>
                      <th scope="col" className="numeric">
                        Average ratio
                      </th>
                      <th scope="col" className="numeric">
                        Best
                      </th>
                      <th scope="col" className="numeric">
                        Worst
                      </th>
                      <th scope="col" className="numeric">
                        Average speed
                      </th>
                      <th scope="col" className="numeric">
                        Overall wins
                      </th>
                      <th scope="col" className="numeric">
                        Files it enlarged
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaries.map((summary) => (
                      <tr key={summary.id}>
                        <th
                          scope="row"
                          style={{ fontWeight: 500, color: 'var(--text-primary)' }}
                        >
                          <span
                            className="series-key"
                            style={{ ['--series-colour' as string]: summary.colour }}
                          >
                            <span className="series-key__swatch" aria-hidden="true" />
                            {summary.name}
                          </span>
                        </th>
                        <td className="numeric">{formatNumber(summary.runs)}</td>
                        <td className="numeric">{formatRatio(summary.averageRatio)}</td>
                        <td className="numeric">{formatRatio(summary.bestRatio)}</td>
                        <td className="numeric">{formatRatio(summary.worstRatio)}</td>
                        <td className="numeric">{formatThroughput(summary.averageThroughput)}</td>
                        <td className="numeric">{formatNumber(summary.wins)}</td>
                        <td className="numeric">{formatNumber(summary.expansions)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
