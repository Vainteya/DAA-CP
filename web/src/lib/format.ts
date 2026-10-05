// Number and date formatting shared by every page, so a byte count or a ratio
// looks the same wherever it appears.

/** 1,536 -> "1.5 KB". Uses binary units, which is what file sizes mean here. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return '-';
  if (bytes < 1024) return `${bytes} B`;

  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value < 10 ? 2 : 1)} ${units[unitIndex]}`;
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '-';
  return value.toLocaleString('en-US');
}

export function formatRatio(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '-';
  // A ratio of 0.998 means the file got bigger, so it must not be rounded to
  // "1.00x" and read as break-even. Below 1, keep enough decimals to show it.
  if (value < 1 && value >= 0.995) return `${value.toFixed(3)}x`;
  return `${value.toFixed(2)}x`;
}

/** Negative values keep their sign, because a codec that expanded a file should say so. */
export function formatPercent(value: number, fractionDigits = 1): string {
  if (!Number.isFinite(value)) return '-';
  return `${value >= 0 ? '' : '-'}${Math.abs(value).toFixed(fractionDigits)}%`;
}

/** Sub-millisecond timings need more decimals than a multi-second one. */
export function formatMilliseconds(value: number): string {
  if (!Number.isFinite(value)) return '-';
  if (value >= 100) return `${value.toFixed(0)} ms`;
  if (value >= 1) return `${value.toFixed(1)} ms`;
  return `${value.toFixed(3)} ms`;
}

export function formatThroughput(value: number): string {
  if (!Number.isFinite(value)) return '-';
  return `${value.toFixed(value < 10 ? 2 : 1)} MB/s`;
}

export function formatBits(value: number): string {
  if (!Number.isFinite(value)) return '-';
  return `${value.toFixed(2)} bits`;
}

export function formatTimestamp(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(isoDate: string): string {
  const then = new Date(isoDate).getTime();
  if (Number.isNaN(then)) return isoDate;

  const secondsAgo = Math.round((Date.now() - then) / 1000);
  if (secondsAgo < 60) return 'just now';
  if (secondsAgo < 3600) return `${Math.floor(secondsAgo / 60)} min ago`;
  if (secondsAgo < 86400) return `${Math.floor(secondsAgo / 3600)} h ago`;
  if (secondsAgo < 604800) return `${Math.floor(secondsAgo / 86400)} d ago`;
  return formatTimestamp(isoDate);
}

/** "report.pdf" -> "report.pdf"; a very long name is shortened in the middle. */
export function shortenFileName(name: string, maxLength = 34): string {
  if (name.length <= maxLength) return name;
  const head = name.slice(0, maxLength - 12);
  const tail = name.slice(-9);
  return `${head}...${tail}`;
}

/** Turns a details key such as "averageMatchLength" into "Average match length". */
export function humaniseKey(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Formats a details value, keeping byte counts and fractions readable. */
export function formatDetailValue(key: string, value: number): string {
  if (!Number.isFinite(value)) return '-';
  // Fractions first: "averageCodeBits" is a bit count but also a fraction, and
  // printing it raw gives six decimal places nobody asked for.
  if (!Number.isInteger(value)) return value.toFixed(2);
  if (/bytes$/i.test(key)) return formatBytes(value);
  return formatNumber(value);
}
