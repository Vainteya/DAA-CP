// PDF reports of measured results, for a course report or a viva.
//
// jsPDF is loaded only when someone asks for a PDF, so it adds nothing to the
// dashboard's first load. The bar chart is drawn as vector rectangles
// from the same numbers the tables print, so they stay sharp when zoomed and
// cannot disagree with the tables.
//
// The PDF is always light: it is meant to be printed. Its series colours are
// the light-mode values from styles.css, and its chart has a table with the
// same numbers next to it, as on the site.

import type { jsPDF as JsPdfDocument } from 'jspdf';

import { getAlgorithmName, inAlgorithmOrder } from './algorithms';
import {
  formatBits,
  formatBytes,
  formatDetailValue,
  formatMilliseconds,
  formatNumber,
  formatPercent,
  formatRatio,
  formatThroughput,
  formatTimestamp,
  humaniseKey,
} from './format';
import type { AlgorithmId, CompressionRun } from './types';

/** The light-mode series colours from styles.css, as RGB. */
const SERIES_RGB: Record<AlgorithmId, [number, number, number]> = {
  huffman: [0x2a, 0x5b, 0xd7],
  lzw: [0x0a, 0x0a, 0x0a],
  lz77: [0x12, 0x9c, 0x69],
  hybrid: [0xd9, 0x9a, 0x00],
  adaptive: [0x7a, 0x4f, 0xd8],
  smart: [0xc0, 0x30, 0x6b],
};

const INK: [number, number, number] = [0x0b, 0x0b, 0x0b];
const INK_SECONDARY: [number, number, number] = [0x52, 0x51, 0x4e];
const INK_MUTED: [number, number, number] = [0x78, 0x77, 0x6f];
const GRID: [number, number, number] = [0xe2, 0xe2, 0xdd];

const PAGE_MARGIN = 16;

/**
 * The PDF's built-in fonts cover Windows-1252 only. Typographic punctuation
 * is mapped to plain equivalents and anything else outside that set becomes
 * "?", rather than the garbage a missing glyph would print.
 */
function pdfText(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/×/g, 'x')
    .replace(/≈/g, '~')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/…/g, '...')
    .replace(/µ/g, 'u')
    .replace(/²/g, '^2')
    .replace(/[^\x20-\x7e\xa0-\xff\n]/g, '?');
}

async function createDocument(): Promise<JsPdfDocument> {
  const { jsPDF } = await import('jspdf');
  return new jsPDF({ unit: 'mm', format: 'a4' });
}

interface Column {
  header: string;
  width: number;
  align?: 'left' | 'right';
}

/** A cursor down the page, with the few layout primitives the reports need. */
class Report {
  readonly doc: JsPdfDocument;
  y = PAGE_MARGIN;
  readonly width: number;
  readonly height: number;

  constructor(doc: JsPdfDocument) {
    this.doc = doc;
    this.width = doc.internal.pageSize.getWidth();
    this.height = doc.internal.pageSize.getHeight();
  }

  get contentWidth(): number {
    return this.width - PAGE_MARGIN * 2;
  }

  ensureSpace(height: number): void {
    if (this.y + height > this.height - PAGE_MARGIN) {
      this.doc.addPage();
      this.y = PAGE_MARGIN;
    }
  }

  title(text: string, subtitle: string): void {
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(17);
    this.doc.setTextColor(...INK);
    const lines = this.doc.splitTextToSize(pdfText(text), this.contentWidth) as string[];
    this.doc.text(lines, PAGE_MARGIN, this.y + 6);
    this.y += 6 + lines.length * 7;
    this.paragraph(subtitle, { size: 9, colour: INK_MUTED });
    this.y += 2;
  }

  heading(text: string): void {
    this.ensureSpace(14);
    this.y += 3;
    this.doc.setFont('helvetica', 'bold');
    this.doc.setFontSize(12);
    this.doc.setTextColor(...INK);
    this.doc.text(pdfText(text), PAGE_MARGIN, this.y + 4);
    this.y += 8;
  }

  paragraph(
    text: string,
    { size = 9.5, colour = INK_SECONDARY, bold = false } = {} as {
      size?: number;
      colour?: [number, number, number];
      bold?: boolean;
    },
  ): void {
    this.doc.setFont('helvetica', bold ? 'bold' : 'normal');
    this.doc.setFontSize(size);
    this.doc.setTextColor(...colour);
    const lines = this.doc.splitTextToSize(pdfText(text), this.contentWidth) as string[];
    const lineHeight = size * 0.45;
    for (const line of lines) {
      this.ensureSpace(lineHeight + 1);
      this.doc.text(line, PAGE_MARGIN, this.y + lineHeight);
      this.y += lineHeight;
    }
    this.y += 2.5;
  }

  /** A table that breaks across pages and repeats its header when it does. */
  table(columns: Column[], rows: string[][], { size = 8.5 } = {}): void {
    const totalWidth = columns.reduce((total, column) => total + column.width, 0);
    const scale = this.contentWidth / totalWidth;
    const widths = columns.map((column) => column.width * scale);
    const lineHeight = size * 0.42;

    const drawRow = (cells: string[], header: boolean) => {
      this.doc.setFont('helvetica', header ? 'bold' : 'normal');
      this.doc.setFontSize(size);
      const wrapped = cells.map(
        (cell, index) => this.doc.splitTextToSize(pdfText(cell), widths[index] - 2) as string[],
      );
      const rowHeight = Math.max(...wrapped.map((lines) => lines.length)) * lineHeight + 2.6;
      return { wrapped, rowHeight };
    };

    const paint = (cells: string[], header: boolean) => {
      const { wrapped, rowHeight } = drawRow(cells, header);
      this.doc.setTextColor(...(header ? INK_SECONDARY : INK));
      let x = PAGE_MARGIN;
      wrapped.forEach((lines, index) => {
        const right = columns[index].align === 'right';
        lines.forEach((line, lineIndex) => {
          const baseline = this.y + 1.3 + lineHeight * (lineIndex + 1) - 0.6;
          if (right) {
            this.doc.text(line, x + widths[index] - 1, baseline, { align: 'right' });
          } else {
            this.doc.text(line, x + 1, baseline);
          }
        });
        x += widths[index];
      });
      this.y += rowHeight;
      this.doc.setDrawColor(...GRID);
      this.doc.setLineWidth(0.2);
      this.doc.line(PAGE_MARGIN, this.y, PAGE_MARGIN + this.contentWidth, this.y);
    };

    const headers = columns.map((column) => column.header);
    const headerHeight = drawRow(headers, true).rowHeight;
    this.ensureSpace(headerHeight + 8);
    paint(headers, true);
    for (const row of rows) {
      const { rowHeight } = drawRow(row, false);
      if (this.y + rowHeight > this.height - PAGE_MARGIN) {
        this.doc.addPage();
        this.y = PAGE_MARGIN;
        paint(headers, true);
      }
      paint(row, false);
    }
    this.y += 4;
  }
}

// ---------------------------------------------------------------------------
// Run report

/** A one- or two-page report of a single file's results. */
export async function runReportPdf(run: CompressionRun): Promise<Blob> {
  const doc = await createDocument();
  const report = new Report(doc);
  const results = inAlgorithmOrder(run.algorithms);

  const source =
    run.source?.kind === 'sample'
      ? `built-in sample "${run.source.sampleId}", seed ${run.source.seed}`
      : 'uploaded file';
  report.title(
    `Compression results: ${run.fileName}`,
    `Measured ${formatTimestamp(run.createdAt)} by Compression Lab, engine ${run.engineVersion}. Source: ${source}. Every number below was measured by running the algorithms on this file; each result was decompressed and compared byte for byte with the original.`,
  );

  report.heading('The file');
  report.table(
    [
      { header: 'Size', width: 1 },
      { header: 'Distinct byte values', width: 1 },
      { header: 'Entropy', width: 1 },
      { header: 'Entropy floor', width: 1 },
    ],
    [
      [
        `${formatBytes(run.file.bytes)} (${formatNumber(run.file.bytes)} bytes)`,
        `${formatNumber(run.file.distinctByteValues)} of 256`,
        `${formatBits(run.file.shannonEntropyBitsPerByte)} per byte`,
        formatBytes(run.file.entropyFloorBytes),
      ],
    ],
  );

  report.heading('Verdict');
  report.paragraph(
    `Recommended: ${getAlgorithmName(run.verdict.recommended)}. Best ratio: ${getAlgorithmName(run.verdict.bestByRatio)}. Fastest: ${getAlgorithmName(run.verdict.bestBySpeed)}.`,
    { colour: INK, bold: true },
  );
  report.paragraph(run.verdict.summary);

  report.heading('Measurements');
  report.table(
    [
      { header: 'Algorithm', width: 30 },
      { header: 'Compressed', width: 20, align: 'right' },
      { header: 'Ratio', width: 14, align: 'right' },
      { header: 'Saved', width: 14, align: 'right' },
      { header: 'Compress', width: 18, align: 'right' },
      { header: 'Decompress', width: 18, align: 'right' },
      { header: 'Speed', width: 18, align: 'right' },
      { header: 'Round trip', width: 16 },
    ],
    results.map((result) => [
      result.name + (result.id === run.verdict.recommended ? ' (recommended)' : ''),
      formatBytes(result.compressedBytes),
      formatRatio(result.compressionRatio),
      formatPercent(result.spaceSavingPercent),
      formatMilliseconds(result.compressMs),
      formatMilliseconds(result.decompressMs),
      formatThroughput(result.compressThroughputMBps),
      result.error ? 'failed' : result.lossless ? 'exact' : 'MISMATCH',
    ]),
  );

  // Compressed size as horizontal bars against the original, which is the
  // reference every bar is read against.
  report.heading('Compressed size against the original');
  const barArea = report.contentWidth - 46;
  const largest = Math.max(run.file.bytes, ...results.map((result) => result.compressedBytes), 1);
  const rows = [
    { label: 'Original', bytes: run.file.bytes, colour: INK_MUTED },
    ...results.map((result) => ({ label: result.name, bytes: result.compressedBytes, colour: SERIES_RGB[result.id] })),
  ];
  report.ensureSpace(rows.length * 7 + 4);
  doc.setFontSize(8);
  for (const row of rows) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...INK_SECONDARY);
    doc.text(pdfText(row.label), PAGE_MARGIN, report.y + 3.6);
    doc.setFillColor(...row.colour);
    const width = Math.max((row.bytes / largest) * barArea * 0.82, 0.4);
    doc.roundedRect(PAGE_MARGIN + 30, report.y + 0.8, width, 3.6, 0.8, 0.8, 'F');
    doc.setTextColor(...INK);
    doc.text(formatBytes(row.bytes), PAGE_MARGIN + 30 + width + 2, report.y + 3.6);
    report.y += 6.5;
  }
  report.y += 3;

  report.heading('Inside each algorithm');
  for (const result of results) {
    if (result.error) {
      report.paragraph(`${result.name}: ${result.error}`);
      continue;
    }
    const counters = Object.entries(result.details)
      .map(([key, value]) => `${humaniseKey(key).toLowerCase()} ${formatDetailValue(key, value)}`)
      .join(', ');
    report.paragraph(`${result.name}: ${counters}.`);
  }

  report.paragraph(
    `Timings are the mean of repeated passes (shown as repetitions in the CSV export), measured around the engine's compress and decompress calls only. Ratio is original size divided by compressed size; above 1x means the file got smaller.`,
    { size: 8, colour: INK_MUTED },
  );

  return doc.output('blob');
}
