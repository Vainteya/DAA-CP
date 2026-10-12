// PDF reports of measured results, for a course report or a viva.
//
// jsPDF is loaded only when someone asks for a PDF, so it adds nothing to the
// dashboard's first load. The charts are drawn as vector lines and rectangles
// from the same numbers the tables print, so they stay sharp when zoomed and
// cannot disagree with the tables.
//
// The PDF is always light: it is meant to be printed. Its series colours are
// the light-mode values from styles.css, and every chart in it has a table
// with the same numbers next to it, as on the site.

import type { jsPDF as JsPdfDocument } from 'jspdf';

import { ALGORITHM_ORDER, getAlgorithmName, inAlgorithmOrder } from './algorithms';
import {
  CLASSIFICATION_LABEL,
  formatMicroseconds,
  formatSizeTick,
  MODEL_LABEL,
  predictMicroseconds,
} from './complexity';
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
import type { AlgorithmId, BenchmarkRun, CompressionRun, GrowthAnalysis } from './types';

/** The light-mode series colours from styles.css, as RGB. */
const SERIES_RGB: Record<AlgorithmId, [number, number, number]> = {
  huffman: [0x2a, 0x78, 0xd6],
  lzw: [0xeb, 0x68, 0x34],
  lz77: [0x1b, 0xaf, 0x7a],
  hybrid: [0xed, 0xa1, 0x00],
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

  /** A legend row of line samples: solid for measured series, dashed for theory. */
  legend(entries: Array<{ label: string; colour: [number, number, number]; dash?: number[] }>): void {
    this.ensureSpace(6);
    let x = PAGE_MARGIN;
    this.doc.setFont('helvetica', 'normal');
    this.doc.setFontSize(8);
    for (const entry of entries) {
      this.doc.setDrawColor(...entry.colour);
      this.doc.setLineWidth(0.7);
      this.doc.setLineDashPattern(entry.dash ?? [], 0);
      this.doc.line(x, this.y + 2, x + 7, this.y + 2);
      this.doc.setLineDashPattern([], 0);
      this.doc.setTextColor(...INK_SECONDARY);
      const label = pdfText(entry.label);
      this.doc.text(label, x + 9, this.y + 3);
      x += 9 + this.doc.getTextWidth(label) + 7;
    }
    this.y += 6;
  }
}

// ---------------------------------------------------------------------------
// Charts

interface ChartSeries {
  label: string;
  colour: [number, number, number];
  points: Array<{ x: number; y: number }>;
  dash?: number[];
  markers?: boolean;
}

/**
 * A line chart on logarithmic x (sizes double at every step) and either
 * logarithmic or linear y. Axis text is in ink, never in a series colour.
 */
function lineChart(
  report: Report,
  {
    series,
    height = 62,
    logY,
    formatX,
    formatY,
    yTicks,
    xTicks,
    yLabel,
  }: {
    series: ChartSeries[];
    height?: number;
    logY: boolean;
    formatX: (value: number) => string;
    formatY: (value: number) => string;
    xTicks: number[];
    yTicks: number[];
    yLabel: string;
  },
): void {
  const doc = report.doc;
  report.ensureSpace(height + 10);
  const left = PAGE_MARGIN + 16;
  const right = PAGE_MARGIN + report.contentWidth - 2;
  // The axis label sits above the plot, clear of the top tick label.
  const labelBaseline = report.y + 2.5;
  const top = report.y + 7;
  const bottom = top + height - 12;

  const xs = xTicks;
  const xMin = Math.log(xs[0]);
  const xMax = Math.log(xs[xs.length - 1]);
  const yMin = logY ? Math.log(yTicks[0]) : yTicks[0];
  const yMax = logY ? Math.log(yTicks[yTicks.length - 1]) : yTicks[yTicks.length - 1];
  const px = (x: number) => left + ((Math.log(x) - xMin) / (xMax - xMin || 1)) * (right - left);
  const py = (y: number) => {
    const value = logY ? Math.log(Math.max(y, 1e-12)) : y;
    const clamped = Math.min(Math.max(value, yMin), yMax);
    return bottom - ((clamped - yMin) / (yMax - yMin || 1)) * (bottom - top);
  };

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.2);
  for (const tick of yTicks) {
    doc.line(left, py(tick), right, py(tick));
    doc.setTextColor(...INK_MUTED);
    doc.text(pdfText(formatY(tick)), left - 1.5, py(tick) + 1, { align: 'right' });
  }
  for (const tick of xTicks) {
    doc.setTextColor(...INK_MUTED);
    doc.text(pdfText(formatX(tick)), px(tick), bottom + 4, { align: 'center' });
  }
  doc.text(pdfText(yLabel), PAGE_MARGIN, labelBaseline);

  for (const entry of series) {
    const points = entry.points.filter((point) => point.x > 0 && Number.isFinite(point.y));
    if (points.length === 0) continue;
    doc.setDrawColor(...entry.colour);
    doc.setLineWidth(entry.dash ? 0.45 : 0.6);
    doc.setLineDashPattern(entry.dash ?? [], 0);
    for (let index = 1; index < points.length; index += 1) {
      doc.line(px(points[index - 1].x), py(points[index - 1].y), px(points[index].x), py(points[index].y));
    }
    doc.setLineDashPattern([], 0);
    if (entry.markers) {
      doc.setFillColor(...entry.colour);
      for (const point of points) doc.circle(px(point.x), py(point.y), 0.65, 'F');
    }
  }
  report.y = bottom + 7;
}

function signedPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return '-';
  return `${fraction >= 0 ? '+' : '-'}${Math.abs(fraction * 100).toFixed(1)}%`;
}

function sizeTicks(sizes: number[]): number[] {
  if (sizes.length <= 8) return sizes;
  // Every other size keeps the labels from overlapping, and the largest is
  // always labelled.
  const ticks = sizes.filter((_, index) => index % 2 === 0);
  if (ticks[ticks.length - 1] !== sizes[sizes.length - 1]) {
    ticks[ticks.length - 1] = sizes[sizes.length - 1];
  }
  return ticks;
}

function decades(values: number[]): number[] {
  const usable = values.filter((value) => Number.isFinite(value) && value > 0);
  const low = 10 ** Math.floor(Math.log10(Math.min(...usable)));
  const high = 10 ** Math.ceil(Math.log10(Math.max(...usable)));
  const ticks: number[] = [];
  for (let tick = low; tick <= high * 1.0001; tick *= 10) ticks.push(tick);
  return ticks.length > 1 ? ticks : [low, low * 10];
}

function linearTicks(values: number[]): number[] {
  const highest = Math.max(...values.filter(Number.isFinite), 1e-9);
  const magnitude = 10 ** Math.floor(Math.log10(highest));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => highest / candidate <= 5)!;
  const ticks: number[] = [];
  for (let tick = 0; tick <= highest + step * 0.999; tick += step) ticks.push(+tick.toPrecision(6));
  return ticks;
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

// ---------------------------------------------------------------------------
// Benchmark report

function directionPoints(run: BenchmarkRun, algorithm: AlgorithmId, direction: 'compress' | 'decompress') {
  return run.points
    .filter((point) => point.algorithm === algorithm)
    .sort((a, b) => a.bytes - b.bytes)
    .map((point) => ({ x: point.bytes, y: point[direction].medianUs }));
}

function fitCurve(analysis: GrowthAnalysis, model: 'n' | 'n log n', sizes: number[]) {
  const fit = analysis.fits.find((candidate) => candidate.model === model);
  if (!fit) return [];
  return sizes
    .filter((size) => size >= analysis.fitFromBytes)
    .map((size) => ({ x: size, y: predictMicroseconds(fit, size) }));
}

/** The full benchmark: method, verdict table, a chart per algorithm, every measurement. */
export async function benchmarkReportPdf(run: BenchmarkRun): Promise<Blob> {
  const doc = await createDocument();
  const report = new Report(doc);
  const sizes = [...run.sizes].sort((a, b) => a - b);

  report.title(
    'Complexity benchmark: measured running time against theory',
    `Run ${formatTimestamp(run.createdAt)} by Compression Lab, engine ${run.engineVersion}. Data: generated ${run.dataKind}, seed ${run.seed}, ${sizes.length} sizes from ${formatSizeTick(sizes[0])} to ${formatSizeTick(sizes[sizes.length - 1])}. Total time ${(run.durationMs / 1000).toFixed(1)} s.`,
  );

  report.heading('Method');
  report.paragraph(
    'Every input is a prefix of one generated buffer, so each size is the same kind of data. For each algorithm and size, the engine compresses and decompresses the input and checks the round trip, then times each direction as the median of several trials, each repeating the call enough times to run for at least 20 ms so the clock resolution does not matter. Fits use only sizes from the fit start upwards, where fixed per-call costs no longer dominate. Each model time = a * f(n) + b is fitted by weighted least squares on relative error, and the log-log slope gives a model-free exponent: 1 for linear growth, 2 for quadratic.',
  );

  report.heading('Summary');
  report.table(
    [
      { header: 'Algorithm', width: 28 },
      { header: 'Direction', width: 18 },
      { header: 'Exponent', width: 15, align: 'right' },
      { header: 'Time per byte change', width: 22, align: 'right' },
      { header: 'n log n would give', width: 22, align: 'right' },
      { header: 'Best fit', width: 24 },
      { header: 'Reading', width: 30 },
    ],
    run.analysis.map((analysis) => [
      getAlgorithmName(analysis.algorithm),
      analysis.direction,
      Number.isFinite(analysis.exponent) ? analysis.exponent.toFixed(3) : '-',
      signedPercent(analysis.perByteGrowth - 1),
      signedPercent(analysis.nLogNPerByteGrowth - 1),
      `${MODEL_LABEL[analysis.bestModel]}${analysis.decisiveFit ? '' : ' (not decisive)'}`,
      CLASSIFICATION_LABEL[analysis.classification],
    ]),
  );

  for (const algorithm of run.algorithms) {
    for (const direction of ['compress', 'decompress'] as const) {
      const analysis = run.analysis.find(
        (candidate) => candidate.algorithm === algorithm && candidate.direction === direction,
      );
      if (!analysis) continue;
      // Keep a section's heading, charts and reading on one page.
      report.ensureSpace(150);
      report.heading(`${getAlgorithmName(algorithm)}: ${direction === 'compress' ? 'compression' : 'decompression'}`);
      report.paragraph(`Theory: ${analysis.theory}`, { colour: INK });

      const measured = directionPoints(run, algorithm, direction);
      const linear = fitCurve(analysis, 'n', sizes);
      const nLogN = fitCurve(analysis, 'n log n', sizes);
      report.legend([
        { label: 'Measured', colour: SERIES_RGB[algorithm] },
        { label: 'Fitted O(n)', colour: INK_SECONDARY, dash: [1.6, 1.2] },
        { label: 'Fitted O(n log n)', colour: INK_MUTED, dash: [0.5, 0.9] },
      ]);
      lineChart(report, {
        series: [
          { label: 'Measured', colour: SERIES_RGB[algorithm], points: measured, markers: true },
          { label: 'O(n)', colour: INK_SECONDARY, points: linear, dash: [1.6, 1.2] },
          { label: 'O(n log n)', colour: INK_MUTED, points: nLogN, dash: [0.5, 0.9] },
        ],
        logY: true,
        xTicks: sizeTicks(sizes),
        yTicks: decades(measured.map((point) => point.y)),
        formatX: formatSizeTick,
        formatY: formatMicroseconds,
        yLabel: 'Time (log scale)',
        height: 52,
      });

      // Time per byte, where linear and n log n visibly separate.
      const perByte = analysis.nanosecondsPerByte.map((point) => ({ x: point.bytes, y: point.value }));
      const anchor = perByte.find((point) => point.x >= analysis.fitFromBytes);
      const nLogNReference = anchor
        ? perByte
            .filter((point) => point.x >= analysis.fitFromBytes)
            .map((point) => ({ x: point.x, y: (anchor.y * Math.log2(point.x)) / Math.log2(anchor.x) }))
        : [];
      const linearPerByte = linear.map((point) => ({ x: point.x, y: (point.y * 1000) / point.x }));
      report.legend([
        { label: 'Measured ns per byte', colour: SERIES_RGB[algorithm] },
        { label: 'O(n) fit (flat)', colour: INK_SECONDARY, dash: [1.6, 1.2] },
        { label: 'If it grew as n log n', colour: INK_MUTED, dash: [0.5, 0.9] },
      ]);
      lineChart(report, {
        series: [
          { label: 'Measured', colour: SERIES_RGB[algorithm], points: perByte, markers: true },
          { label: 'O(n)', colour: INK_SECONDARY, points: linearPerByte, dash: [1.6, 1.2] },
          { label: 'n log n', colour: INK_MUTED, points: nLogNReference, dash: [0.5, 0.9] },
        ],
        logY: false,
        xTicks: sizeTicks(sizes),
        yTicks: linearTicks([...perByte, ...nLogNReference].map((point) => point.y)),
        formatX: formatSizeTick,
        formatY: (value) => `${+value.toPrecision(3)}`,
        yLabel: 'Nanoseconds per byte',
        height: 44,
      });
      report.paragraph(analysis.interpretation);
    }
  }

  if (run.treeAnalysis && run.treePoints.length > 0) {
    report.ensureSpace(90);
    report.heading('Huffman tree construction: O(k log k)');
    report.paragraph(`Theory: ${run.treeAnalysis.theory}`, { colour: INK });
    const treeSeries = [...run.treePoints]
      .sort((a, b) => a.symbols - b.symbols)
      .map((point) => ({ x: point.symbols, y: point.build.medianUs }));
    const fitFor = (model: 'n' | 'n log n') => {
      const fit = run.treeAnalysis!.fits.find((candidate) => candidate.model === model);
      return fit ? treeSeries.map((point) => ({ x: point.x, y: predictMicroseconds(fit, point.x) })) : [];
    };
    report.legend([
      { label: 'Measured', colour: SERIES_RGB.huffman },
      { label: 'Fitted O(k)', colour: INK_SECONDARY, dash: [1.6, 1.2] },
      { label: 'Fitted O(k log k)', colour: INK_MUTED, dash: [0.5, 0.9] },
    ]);
    lineChart(report, {
      series: [
        { label: 'Measured', colour: SERIES_RGB.huffman, points: treeSeries, markers: true },
        { label: 'k', colour: INK_SECONDARY, points: fitFor('n'), dash: [1.6, 1.2] },
        { label: 'k log k', colour: INK_MUTED, points: fitFor('n log n'), dash: [0.5, 0.9] },
      ],
      logY: true,
      xTicks: [2, 4, 8, 16, 32, 64, 128, 256],
      yTicks: decades(treeSeries.map((point) => point.y)),
      formatX: (value) => String(value),
      formatY: formatMicroseconds,
      yLabel: 'Tree build time against distinct symbols k (log scales)',
      height: 50,
    });
    report.paragraph(run.treeAnalysis.interpretation);
  }

  report.heading('Fitted models');
  report.table(
    [
      { header: 'Algorithm', width: 26 },
      { header: 'Direction', width: 18 },
      { header: 'Model', width: 18 },
      { header: 'a (us per unit)', width: 24, align: 'right' },
      { header: 'b (us)', width: 18, align: 'right' },
      { header: 'R squared', width: 16, align: 'right' },
      { header: 'Rel. error', width: 16, align: 'right' },
    ],
    run.analysis.flatMap((analysis) =>
      analysis.fits.map((fit) => [
        getAlgorithmName(analysis.algorithm),
        analysis.direction,
        MODEL_LABEL[fit.model] + (fit.model === analysis.bestModel ? ' *' : ''),
        fit.slope.toExponential(3),
        fit.intercept.toFixed(2),
        fit.rSquared.toFixed(5),
        `${(fit.relativeError * 100).toFixed(2)}%`,
      ]),
    ),
  );
  report.paragraph('* best fit. Fits start at the size given in each section and use f(n) = n, n log2 n and n^2.', {
    size: 8,
    colour: INK_MUTED,
  });

  report.heading('Every measurement');
  report.table(
    [
      { header: 'Algorithm', width: 26 },
      { header: 'Size', width: 16, align: 'right' },
      { header: 'Compressed', width: 18, align: 'right' },
      { header: 'Compress (median)', width: 22, align: 'right' },
      { header: 'Decompress (median)', width: 22, align: 'right' },
      { header: 'Trials x passes', width: 22, align: 'right' },
      { header: 'Round trip', width: 14 },
    ],
    [...run.points]
      .sort(
        (a, b) =>
          ALGORITHM_ORDER.indexOf(a.algorithm) - ALGORITHM_ORDER.indexOf(b.algorithm) || a.bytes - b.bytes,
      )
      .map((point) => [
        getAlgorithmName(point.algorithm),
        formatSizeTick(point.bytes),
        formatBytes(point.compressedBytes),
        formatMicroseconds(point.compress.medianUs),
        formatMicroseconds(point.decompress.medianUs),
        `${point.compress.trials} x ${point.compress.passesPerTrial}`,
        point.lossless ? 'exact' : 'MISMATCH',
      ]),
    { size: 7.5 },
  );

  return doc.output('blob');
}
