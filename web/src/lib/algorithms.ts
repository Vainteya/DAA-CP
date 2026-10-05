// Fixed facts about the three algorithms: display name, colour and the
// educational material shown on the Algorithms and Comparison pages.
//
// Nothing here is a measurement. Every number the dashboard shows about a
// *file* comes from the API; this module only holds what is true of the
// algorithms themselves — their complexity, what they exploit, where they
// struggle — which is the same whatever file you upload.

import type { AlgorithmId } from './types';

export interface AlgorithmProfile {
  id: AlgorithmId;
  name: string;
  /** CSS custom property holding this algorithm's colour, defined in styles.css. */
  colourVariable: string;
  tagline: string;
  family: string;
  published: string;
  /** What the algorithm exploits to save space. */
  exploits: string;
  howItWorks: string[];
  strengths: string[];
  limitations: string[];
  timeComplexity: string;
  spaceComplexity: string;
  /** How this project implements it, so the measurements can be interpreted. */
  implementationNotes: string[];
}

export const ALGORITHM_ORDER: AlgorithmId[] = ['huffman', 'lzw', 'lz77'];

export const ALGORITHM_PROFILES: Record<AlgorithmId, AlgorithmProfile> = {
  huffman: {
    id: 'huffman',
    name: 'Huffman coding',
    colourVariable: '--series-huffman',
    tagline: 'Short codes for common bytes, long codes for rare ones.',
    family: 'Entropy coding',
    published: 'David Huffman, 1952',
    exploits: 'Uneven frequency of individual byte values.',
    howItWorks: [
      'Count how often each of the 256 byte values appears in the file.',
      'Make every value that appears into a leaf node weighted by its count.',
      'Repeatedly merge the two lowest-weight nodes into a parent until one tree is left. This greedy merge is what makes the result provably optimal for those counts.',
      'The path from the root to a leaf is that byte value’s code: left is 0, right is 1. Frequent bytes end up near the root and so get short codes.',
      'Write the tree into the file so the decoder can rebuild it, then replace every byte with its code.',
    ],
    strengths: [
      'Provably the best possible code when each byte is treated on its own.',
      'Fast, predictable, and uses memory proportional to the alphabet rather than the file.',
      'Never much worse than the original size: the overhead is the stored tree.',
    ],
    limitations: [
      'Blind to repetition. "abcabcabc" has an even byte distribution, so Huffman saves almost nothing on it even though it is extremely predictable.',
      'Needs two passes over the data, or a stored table, because the counts have to be known before encoding starts.',
      'Cannot use fewer than one bit per byte, so it has a hard floor at the file’s order-0 entropy.',
    ],
    timeComplexity: 'O(n + k log k) for n bytes over an alphabet of k symbols',
    spaceComplexity: 'O(k) — the tree and code table, independent of file size',
    implementationNotes: [
      'The tree is stored as a pre-order bit walk: a 0 bit for an internal node, a 1 bit plus eight bits of symbol for a leaf. That costs about 10 bits per distinct byte value, so at most around 320 bytes.',
      'Decoding walks the tree bit by bit rather than using a canonical code table, which avoids the overflow a 255-bit code would cause in table arithmetic.',
      'A file containing one repeated byte has a single-leaf tree and no payload bits at all; the stored length alone says what to emit.',
    ],
  },
  lzw: {
    id: 'lzw',
    name: 'LZW',
    colourVariable: '--series-lzw',
    tagline: 'Builds a dictionary of repeated strings as it reads.',
    family: 'Dictionary coding',
    published: 'Welch, 1984, from Lempel and Ziv, 1978',
    exploits: 'Repeated multi-byte sequences, anywhere in the file.',
    howItWorks: [
      'Start with a dictionary holding all 256 single-byte strings, identical on both sides.',
      'Read input while it still matches a dictionary entry, taking the longest match.',
      'Output the code for that match, then add the match plus the next byte to the dictionary as a new entry.',
      'Both sides grow the dictionary by the same rule, so it is never transmitted — the decoder rediscovers it from the codes alone.',
      'Codes start at 9 bits and widen as the dictionary grows, up to 16 bits.',
    ],
    strengths: [
      'Finds repetition without being told to look for it, and needs no second pass.',
      'Sends no dictionary, so a file full of repeated phrases costs almost nothing extra.',
      'Gets steadily better as it reads, because later text can reuse everything learned earlier.',
    ],
    limitations: [
      'Slow to warm up. Early output uses 9 bits to say what one byte said, so short files can grow.',
      'A full dictionary has to be reset or frozen, and both choices cost ratio.',
      'Random data defeats it entirely: nothing repeats, so every 8-bit byte becomes a 9-bit-or-wider code.',
    ],
    timeComplexity: 'O(n) expected, with hash-table dictionary lookups',
    spaceComplexity: 'O(dictionary size) — up to 65,536 entries at 16-bit codes',
    implementationNotes: [
      'Code 256 is reserved to mean "clear the dictionary"; real entries start at 257.',
      'The decoder’s dictionary always lags the encoder’s by one entry, so it derives the width of each code from how many codes it has read rather than from its own dictionary size. That is the subtlety most LZW bugs come from.',
      'When the dictionary fills, it is reset rather than frozen, which keeps it relevant to the part of a large file currently being read.',
    ],
  },
  lz77: {
    id: 'lz77',
    name: 'LZ77',
    colourVariable: '--series-lz77',
    tagline: 'Points back at an earlier copy instead of repeating it.',
    family: 'Dictionary coding (sliding window)',
    published: 'Lempel and Ziv, 1977',
    exploits: 'Repeated sequences within a recent window of the file.',
    howItWorks: [
      'Keep a window over the bytes just read — here the previous 32 KB.',
      'At each position, look back through the window for the longest sequence that matches what comes next.',
      'If the match is at least three bytes, write a reference: how far back, and how long.',
      'Otherwise write the byte itself as a literal, because a reference would cost more than it saves.',
      'A one-bit flag before each token says which of the two follows.',
    ],
    strengths: [
      'Usually the best ratio of the three on text, source code and other naturally repetitive data.',
      'A single token can stand in for hundreds of bytes, so long runs collapse almost to nothing.',
      'Decompression is very fast: it only copies bytes, with no dictionary or tree to maintain.',
      'This is the family behind ZIP, gzip and PNG, which is why it is the one to beat.',
    ],
    limitations: [
      'Compression is the slowest of the three, because every position involves a search.',
      'Repetition further back than the window is invisible, however obvious it looks to a reader.',
      'Costs 24 bits per reference, so data with only short, scattered matches gains little.',
    ],
    timeComplexity: 'O(n x chain depth) — bounded here, so effectively linear',
    spaceComplexity: 'O(n) — a four-byte hash-chain link per input byte',
    implementationNotes: [
      'Literals cost 9 bits (1 flag + 8 data); matches cost 24 bits (1 flag + 15-bit distance + 8-bit length), covering 3 to 258 bytes.',
      'Writing literals rather than a (distance, length, next byte) triple for every position is the LZSS refinement. Without it, data with little repetition inflates badly, which is why every practical LZ77 implementation uses it.',
      'Matches are found through a hash table over three-byte sequences, with the search cut off after 128 candidates so a highly repetitive file cannot make compression quadratic.',
    ],
  },
};

export function getProfile(id: AlgorithmId): AlgorithmProfile {
  return ALGORITHM_PROFILES[id];
}

export function getAlgorithmName(id: AlgorithmId): string {
  return ALGORITHM_PROFILES[id]?.name ?? id;
}

/** `var(--series-lz77)`, for inline styles and chart fills. */
export function getAlgorithmColour(id: AlgorithmId): string {
  return `var(${ALGORITHM_PROFILES[id]?.colourVariable ?? '--accent'})`;
}

/** Keeps a list of results in the fixed algorithm order, whatever order the API returned. */
export function inAlgorithmOrder<T extends { id: AlgorithmId }>(items: T[]): T[] {
  return [...items].sort(
    (first, second) => ALGORITHM_ORDER.indexOf(first.id) - ALGORITHM_ORDER.indexOf(second.id),
  );
}
