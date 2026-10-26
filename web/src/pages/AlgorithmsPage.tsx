// Algorithms / How it works: the educational content.
//
// This is the one page that is deliberately static, because it explains the
// algorithms rather than reporting on a file. It also documents how this
// project implements each one, so the measurements elsewhere can be read with
// the right caveats.

import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

import { Stagger } from '../components/sys/motion';
import { PageHeader, SysMeta } from '../components/sys/SysMeta';
import { ALGORITHM_ORDER, getAlgorithmColour, getProfile } from '../lib/algorithms';

function AlgorithmSection({ id, index }: { id: (typeof ALGORITHM_ORDER)[number]; index: number }) {
  const profile = getProfile(id);

  return (
    <section
      className="card algorithm-card"
      id={id}
      style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}
    >
      <SysMeta section={`ALGORITHM_${id.toUpperCase()}`} code={`05${index + 2}`} />
      <div className="card__header">
        <div className="algorithm-card__kicker">{profile.family}</div>
        <h2 style={{ marginTop: 4 }}>{profile.name}</h2>
        <p className="page__lede">{profile.tagline}</p>
        <div className="pill-row" style={{ marginTop: 12 }}>
          <span className="pill">{profile.published}</span>
          <span className="pill">Time: {profile.timeComplexity}</span>
          <span className="pill">Space: {profile.spaceComplexity}</span>
        </div>
      </div>

      <div className="prose">
        <h3>How it works</h3>
        <ol className="steps">
          {profile.howItWorks.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>

        <h3>What it is good at</h3>
        <ul>
          {profile.strengths.map((strength) => (
            <li key={strength}>{strength}</li>
          ))}
        </ul>

        <h3>Where it falls down</h3>
        <ul>
          {profile.limitations.map((limitation) => (
            <li key={limitation}>{limitation}</li>
          ))}
        </ul>

        <h3>How this project implements it</h3>
        <ul>
          {profile.implementationNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function AlgorithmsPage() {
  const { hash } = useLocation();

  // The routing diagram on the home page links to a section here by its id.
  useEffect(() => {
    if (!hash) return;
    const timer = window.setTimeout(() => {
      document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [hash]);

  return (
    <Stagger className="stack">
      <PageHeader section="THEORY" code="050" status="REFERENCE" title="How the algorithms work">
        All of them are lossless: the output decompresses to exactly the bytes that went in, and
        this project checks that on every run rather than assuming it. What separates them is the
        kind of redundancy each one can detect.
      </PageHeader>

      <section className="card">
        <SysMeta section="REDUNDANCY" code="051" />
        <div className="card__header">
          <h2>Two different ideas about redundancy</h2>
        </div>
        <div className="prose">
          <p>
            <strong>Entropy coding</strong> asks how surprising each symbol is. If the letter
            &ldquo;e&rdquo; makes up 12% of a document and &ldquo;z&rdquo; makes up 0.07%, then
            spending the same eight bits on both is wasteful. Huffman coding gives frequent
            bytes short codes and rare ones long codes, and provably does so as well as any
            per-symbol code can.
          </p>
          <p>
            <strong>Dictionary coding</strong> asks whether it has seen this before. If a
            document contains the word &ldquo;compression&rdquo; forty times, the second
            occurrence onwards can be a short reference rather than eleven more characters. LZW
            and LZ77 are both dictionary coders; they differ in how they remember what they have
            seen. LZW builds an explicit dictionary of strings it has encountered, while LZ77
            simply points back into the recent past of the file itself.
          </p>
          <p>
            Those two ideas are complementary, not competing, which is why real formats use
            both. gzip and PNG run LZ77 first to collapse repetition, then Huffman over the
            result to squeeze the references and leftover literals. This project runs the three
            separately, to see what each one contributes on its own, and then runs LZ77 followed
            by Huffman as a fourth method, so you can see what chaining them adds.
          </p>
        </div>
      </section>

      {ALGORITHM_ORDER.map((id, index) => (
        <AlgorithmSection key={id} id={id} index={index} />
      ))}

      <section className="card">
        <SysMeta section="ENTROPY_LIMIT" code="056" />
        <div className="card__header">
          <h2>The limit none of them can pass</h2>
        </div>
        <div className="prose">
          <p>
            Shannon&rsquo;s source coding theorem puts a floor under all of this. If you treat a
            file as a stream of independent bytes with known frequencies, the average number of
            bits needed per byte cannot go below the distribution&rsquo;s entropy, which the
            Results page reports for every file you upload. Huffman gets within a fraction of a
            bit of that floor, which is why its average code length and the file entropy are
            almost always nearly equal.
          </p>
          <p>
            The dictionary coders can appear to beat the floor, and this is not a contradiction.
            The entropy figure measures redundancy between individual byte values only; it is
            blind to the fact that &ldquo;the&rdquo; follows &ldquo; &rdquo; far more often than
            chance would suggest. LZW and LZ77 exploit exactly that structure, which is why they
            can compress a repetitive file far past its order-0 entropy.
          </p>
          <p>
            The flip side is that no algorithm can compress every input. There are more possible
            files of a given size than there are shorter files to map them onto, so any lossless
            scheme must make some inputs larger. Uploading a JPEG or a ZIP file demonstrates it
            directly: its bytes are already near-random, so every algorithm adds overhead
            and give you back something slightly bigger than you started with.
          </p>
        </div>
      </section>
    </Stagger>
  );
}
