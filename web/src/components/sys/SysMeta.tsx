// The exposed system-metadata lines: "// SECTION: NAME 001 ... STATUS: X".
//
// They are labels, not readings. Where a status line does claim something
// (the engine being online, how many runs exist), the caller passes it in
// from real state, so the decoration never says something untrue.

import type { ReactNode } from 'react';

import { ScrambleText } from './ScrambleText';

export function SysMeta({
  section,
  code,
  status,
  tone = 'neutral',
}: {
  section: string;
  code: string;
  status?: ReactNode;
  /** 'live' lights the status dot orange; 'down' shows it hollow. */
  tone?: 'neutral' | 'live' | 'down';
}) {
  return (
    <div className="sys-meta">
      <span>
        {'// SECTION: '}
        {section} <span className="sys-meta__code">{code}</span>
      </span>
      {status !== undefined ? (
        <span className={`sys-meta__status sys-meta__status--${tone}`}>
          <span className="sys-meta__dot" aria-hidden="true" />
          STATUS: {status}
        </span>
      ) : null}
    </div>
  );
}

/** Page title block: metadata line, dot-matrix heading, and the lede under it. */
export function PageHeader({
  section,
  code,
  status,
  tone,
  title,
  children,
}: {
  section: string;
  code: string;
  status?: ReactNode;
  tone?: 'neutral' | 'live' | 'down';
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="page__header">
      <SysMeta section={section} code={code} status={status} tone={tone} />
      <h1>
        <ScrambleText text={title} durationMs={700} />
      </h1>
      {children ? <p className="page__lede">{children}</p> : null}
    </header>
  );
}

/** Engine status for metadata lines, read from the API's health report. */
export function engineStatus(health: { status: string; engineBuilt: boolean } | null): {
  label: string;
  tone: 'live' | 'down' | 'neutral';
} {
  if (!health) return { label: 'CONNECTING', tone: 'neutral' };
  if (!health.engineBuilt) return { label: 'ENGINE NOT BUILT', tone: 'down' };
  if (health.status === 'engine-outdated') return { label: 'ENGINE OUTDATED', tone: 'down' };
  return { label: 'ONLINE', tone: 'live' };
}
