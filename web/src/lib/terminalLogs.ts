// Lines for the TERMINAL.SYS panels, built only from real state.
//
// The run log is a readout of one measured run: every size, ratio and timing
// in it is a field of that run as the API returned it, formatted the same way
// as the table on the Results page. The status log describes what the API
// reported about itself and what the dashboard is doing right now; it never
// shows progress it cannot know (the engine does not report a percentage, so
// no percentage is shown).

import type { TerminalLine } from '../components/sys/TerminalPanel';
import { getAlgorithmName, inAlgorithmOrder } from './algorithms';
import type { HealthReport } from './api';
import {
  formatBits,
  formatBytes,
  formatMilliseconds,
  formatNumber,
  formatPercent,
  formatRatio,
} from './format';
import type { CompressionRun } from './types';

const TAGS: Record<string, string> = {
  huffman: 'HUFFMAN',
  lzw: 'LZW    ',
  lz77: 'LZ77   ',
  hybrid: 'LZ77+HF',
  adaptive: 'ADAPTIV',
  smart: 'SMART  ',
};

export function runLogLines(run: CompressionRun): TerminalLine[] {
  const lines: TerminalLine[] = [
    { text: `$ clab-engine measure "${run.fileName}"`, tone: 'command' },
    {
      text: `  file     ${formatNumber(run.file.bytes)} bytes · ${formatNumber(run.file.distinctByteValues)} distinct values · entropy ${formatBits(run.file.shannonEntropyBitsPerByte)}/byte`,
      tone: 'dim',
    },
  ];

  const prediction = run.prediction;
  if (prediction) {
    lines.push({
      text: `  predict  ${getAlgorithmName(prediction.predicted)}  (${formatPercent(prediction.repeatRate * 100)} repeats, made in ${formatMilliseconds(prediction.predictMs)} before measuring)`,
      tone: 'dim',
    });
  }

  for (const result of inAlgorithmOrder(run.algorithms)) {
    const tag = `[${TAGS[result.id] ?? result.id}]`;
    if (result.error) {
      lines.push({ text: `  ${tag} FAILED  ${result.error}`, tone: 'error' });
      continue;
    }
    lines.push({
      text: `  ${tag} ${formatBytes(result.originalBytes)} -> ${formatBytes(result.compressedBytes)}  ratio ${formatRatio(result.compressionRatio)}  saved ${formatPercent(result.spaceSavingPercent)}  ${formatMilliseconds(result.compressMs)}`,
    });
    lines.push({
      text: `           round trip ${result.lossless ? 'OK, byte for byte' : 'MISMATCH'}`,
      tone: result.lossless ? 'ok' : 'error',
    });
  }

  lines.push({
    text: `  verdict  ${getAlgorithmName(run.verdict.recommended)}  (best ratio: ${getAlgorithmName(run.verdict.bestByRatio)}, fastest: ${getAlgorithmName(run.verdict.bestBySpeed)})`,
    tone: 'accent',
  });
  if (prediction) {
    lines.push({
      text: `  check    prediction ${prediction.correct ? 'RIGHT' : 'WRONG'}: smallest single method was ${getAlgorithmName(prediction.actualBest)}`,
      tone: prediction.correct ? 'ok' : 'error',
    });
    lines.push({
      text: `  adaptive ${prediction.adaptiveHelped ? 'beat' : 'did not beat'} ${getAlgorithmName(prediction.actualBest)} (${prediction.adaptiveSavingBytes >= 0 ? formatNumber(prediction.adaptiveSavingBytes) + ' bytes smaller' : formatNumber(-prediction.adaptiveSavingBytes) + ' bytes larger'})`,
      tone: prediction.adaptiveHelped ? 'ok' : 'dim',
    });
    if (prediction.smartSavingBytes !== undefined) {
      const smart = run.algorithms.find((result) => result.id === 'smart');
      lines.push({
        text: `  smart    ${prediction.smartHelped ? 'beat' : 'did not beat'} ${getAlgorithmName(prediction.actualBest)} (${prediction.smartSavingBytes >= 0 ? formatNumber(prediction.smartSavingBytes) + ' bytes smaller' : formatNumber(-prediction.smartSavingBytes) + ' bytes larger'}) in ${formatNumber(smart?.details.parts ?? 0)} part(s)`,
        tone: prediction.smartHelped ? 'ok' : 'dim',
      });
    }
  }
  lines.push({ text: `$ engine ${run.engineVersion} · done`, tone: 'command' });
  return lines;
}

export function statusLogLines({
  health,
  runCount,
  uploading,
  uploadingFileName,
  uploadError,
}: {
  health: HealthReport | null;
  runCount: number;
  uploading: boolean;
  uploadingFileName: string | null;
  uploadError: string | null;
}): TerminalLine[] {
  const lines: TerminalLine[] = [{ text: '$ clab status', tone: 'command' }];

  if (!health) {
    lines.push({ text: '  api      waiting for the server to answer', tone: 'dim' });
  } else {
    lines.push({
      text: `  engine   ${health.engineBuilt ? `built, version ${health.engineVersion ?? 'unknown'}` : 'NOT BUILT (run npm run build:engine)'}`,
      tone: health.engineBuilt ? 'ok' : 'error',
    });
    lines.push({
      text: `  methods  ${health.algorithms.map(getAlgorithmName).join(', ')}`,
      tone: 'dim',
    });
    lines.push({ text: `  limit    ${formatBytes(health.maxUploadBytes)} per upload`, tone: 'dim' });
  }
  lines.push({ text: `  history  ${formatNumber(runCount)} measured ${runCount === 1 ? 'run' : 'runs'}`, tone: 'dim' });

  if (uploading && uploadingFileName) {
    lines.push({ text: `$ clab-engine measure "${uploadingFileName}"`, tone: 'command' });
    lines.push({
      text: '  running every method, then decompressing each output to check it',
      tone: 'accent',
    });
  } else if (uploadError) {
    lines.push({ text: `  error    ${uploadError}`, tone: 'error' });
  } else {
    lines.push({ text: '  ready    choose a file or a sample to start a run', tone: 'ok' });
  }
  return lines;
}
