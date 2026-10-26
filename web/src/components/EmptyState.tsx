// Shown wherever a page needs real measurements and none exist yet.
//
// Every page that charts data has one of these, because the alternative is a
// sample chart, and a sample chart on a page about real results is a lie the
// reader has no way to detect.

import { Link } from 'react-router-dom';

import { ScrambleText } from './sys/ScrambleText';

export function EmptyState({
  title,
  body,
  actionLabel = 'Compress a file',
  actionTo = '/compress',
}: {
  title: string;
  body: string;
  actionLabel?: string;
  actionTo?: string;
}) {
  return (
    <div className="empty">
      <div className="empty__title">{title}</div>
      <p className="empty__body">{body}</p>
      <Link className="button" to={actionTo}>
        <ScrambleText text={actionLabel} />
      </Link>
    </div>
  );
}

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="empty" aria-live="polite">
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 10,
          color: 'var(--text-secondary)',
        }}
      >
        <span className="spinner" aria-hidden="true" />
        {label}
      </div>
    </div>
  );
}

export function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="notice notice--error" role="alert">
      <span className="notice__icon" aria-hidden="true">
        !
      </span>
      <span>{message}</span>
    </div>
  );
}
