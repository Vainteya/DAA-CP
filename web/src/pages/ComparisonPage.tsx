// Algorithm Comparison: the three algorithms side by side, both as fixed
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

export function ComparisonPage() {
  const { runs, loading } = useRuns();
  const summaries = summariseRuns(runs);

  return (
    <div className="stack">
      <header className="page__header">
        <h1>Algorithm comparison</h1>
        <p className="page__lede">
          All three algorithms are lossless and all three are fast, so the comparison is really
          about which kind of redundancy each one can see. Huffman looks at how often each byte
          value occurs and nothing else; LZW and LZ77 look for repeated sequences and ignore
          byte frequencies entirely.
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

            <div className="card">
              <div className="card__header">
                <h3>The same numbers as a table</h3>
                <p className="card__note">
                  Averaged over the {formatNumber(runs.length)}{' '}
                  {runs.length === 1 ? 'file' : 'files'} in your history.
                </p>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Algorithm</th>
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
