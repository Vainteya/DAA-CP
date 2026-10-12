// CSV exports of measured results, for pasting into a report or a spreadsheet.
//
// Every file is "tidy": one header row, then one row per observation, with the
// unit in the column name. That is the shape a spreadsheet pivot table or a
// plotting library expects, and it means no exported number is ever a
// formatted string such as "1.5 KB" that has to be parsed back.
//
// The values are exactly the ones the API returned. Nothing is recomputed
// here.

import { inAlgorithmOrder } from './algorithms';
import type { CompressionRun } from './types';

type Cell = string | number | boolean | null | undefined;

/**
 * Quotes a field when it needs it. Text that a spreadsheet would read as a
 * formula (a file name starting with "=", say) is prefixed with an apostrophe,
 * so opening the export can never run anything.
 */
function csvField(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let text = value;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(header: string[], rows: Cell[][]): string {
  // CRLF line endings and a byte-order mark are what Excel needs to open a
  // UTF-8 file with non-ASCII names correctly; every other tool accepts them.
  return `﻿${[header, ...rows].map((row) => row.map(csvField).join(',')).join('\r\n')}\r\n`;
}

const RUN_HEADER = [
  'run_id',
  'measured_at',
  'file_name',
  'source',
  'file_bytes',
  'distinct_byte_values',
  'entropy_bits_per_byte',
  'algorithm',
  'algorithm_name',
  'compressed_bytes',
  'compression_ratio',
  'space_saving_percent',
  'compress_ms',
  'decompress_ms',
  'compress_throughput_mb_per_s',
  'decompress_throughput_mb_per_s',
  'compress_repetitions',
  'decompress_repetitions',
  'lossless',
  'recommended',
  'error',
];

function runRows(run: CompressionRun): Cell[][] {
  const source =
    run.source?.kind === 'sample' ? `sample:${run.source.sampleId}:seed=${run.source.seed}` : 'upload';
  return inAlgorithmOrder(run.algorithms).map((result) => [
    run.id,
    run.createdAt,
    run.fileName,
    source,
    run.file.bytes,
    run.file.distinctByteValues,
    run.file.shannonEntropyBitsPerByte,
    result.id,
    result.name,
    result.compressedBytes,
    result.compressionRatio,
    result.spaceSavingPercent,
    result.compressMs,
    result.decompressMs,
    result.compressThroughputMBps,
    result.decompressThroughputMBps,
    result.compressRuns,
    result.decompressRuns,
    result.lossless,
    run.verdict.recommended === result.id,
    result.error ?? '',
  ]);
}

/** One row per algorithm for a single run. */
export function runToCsv(run: CompressionRun): string {
  return toCsv(RUN_HEADER, runRows(run));
}

/** One row per algorithm per run, for the whole history. */
export function historyToCsv(runs: CompressionRun[]): string {
  return toCsv(RUN_HEADER, runs.flatMap(runRows));
}

/** "notes.txt" -> "notes"; used to name exports after the file they describe. */
export function baseName(fileName: string): string {
  const cleaned = fileName.replace(/[\\/:*?"<>|]+/g, '_');
  const dot = cleaned.lastIndexOf('.');
  return dot > 0 ? cleaned.slice(0, dot) : cleaned || 'results';
}

export function csvBlob(text: string): Blob {
  return new Blob([text], { type: 'text/csv;charset=utf-8' });
}
