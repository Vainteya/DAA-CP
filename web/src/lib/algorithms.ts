// Fixed facts about the four methods: display name, colour and the
// educational material shown on the Results and How it works pages.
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

export const ALGORITHM_ORDER: AlgorithmId[] = ['huffman', 'lzw', 'lz77', 'hybrid', 'adaptive', 'smart'];

/** The methods that apply one algorithm to the whole file; the adaptive and smart codecs are judged against these. */
export const SINGLE_METHODS: AlgorithmId[] = ['huffman', 'lzw', 'lz77', 'hybrid'];

/**
 * The three single-stage algorithms. Some charts show only these: the hybrid
 * is a combination of two of them, and a fourth colour on the busiest charts
 * would make the series hard to tell apart.
 */
export const CLASSIC_ALGORITHMS: AlgorithmId[] = ['huffman', 'lzw', 'lz77'];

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
      'Usually the best ratio of the three single-stage algorithms on text, source code and other naturally repetitive data.',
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
  hybrid: {
    id: 'hybrid',
    name: 'LZ77 + Huffman',
    colourVariable: '--series-hybrid',
    tagline: 'Finds the repeats with LZ77, then Huffman-codes what is left.',
    family: 'Two-stage: dictionary coding, then entropy coding',
    published: 'Katz, 1993 (DEFLATE), from the two algorithms above',
    exploits: 'Repetition first, then the uneven frequency of what remains.',
    howItWorks: [
      'Run LZ77 exactly as above. Its output is a list of tokens: literal bytes and (distance, length) references.',
      'Plain LZ77 writes every literal in 9 bits and every match in 24, however common it is. That fixed width is the waste the second stage removes.',
      'Count how often each literal byte and each match length occurs, and build one Huffman tree over them (512 symbols). Build a second tree over match distances, grouped into 30 ranges.',
      'Write both trees, then each token using its Huffman code. A distance is written as its range’s code plus a few raw bits for the exact value inside the range.',
      'The decoder reads the trees, decodes the tokens and copies bytes, just as the LZ77 decoder does.',
    ],
    strengths: [
      'Usually the best ratio of the four on text and logs, because each stage removes a kind of redundancy the other cannot see.',
      'Common literals and short matches get short codes, which is exactly where plain LZ77 spends most of its bits.',
      'This is the design inside ZIP, gzip and PNG, so it shows why those tools chain two stages rather than picking one.',
    ],
    limitations: [
      'Two trees must be stored, a few hundred bytes. On a very short file that overhead can make it lose to plain LZ77 or Huffman.',
      'Inherits LZ77’s 32 KB window, so repetition further back is still invisible. LZW, whose dictionary keeps growing, can beat it on long, highly regular text.',
      'On random or already-compressed data there is nothing for either stage to remove, and it ends up slightly larger, like the others.',
    ],
    timeComplexity: 'O(n) — the LZ77 pass, plus one more pass over its tokens',
    spaceComplexity: 'O(n) — the LZ77 stage’s output and its token list',
    implementationNotes: [
      'Stage 1 is this project’s LZ77 encoder, unchanged. Its tokens are read back out of the stream it wrote, so the hybrid always sees exactly what plain LZ77 produced.',
      'Literals and match lengths share one alphabet, as in DEFLATE, so a single code tells the decoder both whether a match follows and how long it is. That replaces LZ77’s separate flag bit.',
      'Distances use DEFLATE’s grouping: 1 to 4 have a symbol each, and each power-of-two range beyond that is split into two, with the position inside the range sent as extra bits.',
      'Unlike real DEFLATE, the trees are stored directly rather than as canonical code lengths, and the whole file is one block. Both cost a little ratio and keep the format easy to follow.',
    ],
  },
  adaptive: {
    id: 'adaptive',
    name: 'Adaptive',
    colourVariable: '--series-adaptive',
    tagline: 'Cuts the file into 64 KB blocks and uses whichever method suits each block best.',
    family: 'Block-adaptive: a choice of method for each part of the file',
    published: 'This project’s experiment, after the stored and compressed blocks of DEFLATE (Katz, 1993)',
    exploits: 'Files whose parts are different kinds of data, such as text next to an image.',
    howItWorks: [
      'Cut the file into blocks of 64 KB. The last block holds whatever is left over.',
      'Compress each block with all four methods above: Huffman, LZW, LZ77 and LZ77 + Huffman.',
      'Keep whichever output is smallest. If none of them is smaller than the block itself, keep the block as it is ("stored"), so incompressible data costs only a few bytes.',
      'Write a one-byte method number and the length before each block, so the decoder knows which decoder to run on it.',
      'The decoder reads each block’s method, decodes it with that method, and joins the blocks back together.',
    ],
    strengths: [
      'Wins on mixed files, where one fixed method is a poor fit for some parts: text, logs and compressed data side by side.',
      'Never expands incompressible data by more than a few bytes per block, because such blocks are stored.',
      'The choice is made by measuring, not guessing: every block really is compressed four ways.',
    ],
    limitations: [
      'Slowest method here by design: compressing every block four times costs roughly the time of all four methods together.',
      'Each block is compressed on its own, so a match cannot reach back into the previous block and LZW starts each block with a fresh dictionary. On a file that is one kind of data throughout, it usually comes out slightly larger than the best single method.',
      'Block boundaries are fixed every 64 KB, not placed where the data actually changes kind, so a block that straddles two kinds of data gets one method for both.',
    ],
    timeComplexity: 'O(n) — four compressions of every block, so about the sum of the others',
    spaceComplexity: 'O(n) — the output, plus one block’s four candidate outputs at a time',
    implementationNotes: [
      'Each block is compressed with the same encoder functions as the four methods above, unchanged, so the block outputs are exactly what those methods would produce on that block alone.',
      'Ties go to the method listed first, so the same file always gives the same choices.',
      'Each block costs 5 bytes of framing (method and length), and every block’s own stream keeps its header, so each block is checked as it is decoded.',
      'The block map on the Results page shows the method chosen for every block of your file.',
    ],
  },
  smart: {
    id: 'smart',
    name: 'Smart',
    colourVariable: '--series-smart',
    tagline: 'Cuts the file only where the data changes, and runs just the one method a trained model picks for each part.',
    family: 'Content-aware: parts follow the data, one predicted method per part',
    published: 'This project’s experiment. The model is trained on the public Silesia corpus (Deorowicz, 2003) and a set of everyday files',
    exploits: 'Files that change kind partway through, such as an archive of code and images, or a program with data inside it.',
    howItWorks: [
      'Read the file in windows of 16 KB and count how often each byte value appears in each window.',
      'Compare each window with the part built so far. If giving the window its own byte statistics would save at least about 1 KB, the data has changed, so a new part starts there. Otherwise the window joins the part.',
      'For each part, measure four cheap facts (entropy, how much repeats, how much is text, how much is zero bytes) and ask a small decision tree which method to use.',
      'Compress the part with that one method only. If the output is not smaller than the part, store the part as it is instead, which costs no extra work.',
      'Write each part’s method, its length and its compressed length, so the decoder can undo every part with the right method.',
    ],
    strengths: [
      'A file that is one kind of data throughout stays one part, so it does not pay the cost that fixed 64 KB blocks do.',
      'A file that changes kind gets a cut near each change, so each kind of data gets its own Huffman tables.',
      'Runs one method per part instead of four per block, so it is much faster than the adaptive codec.',
      'The model was trained and tested on public files; the Results page also checks every part afterwards against all four methods, so you can see whether the pick was right on your file.',
    ],
    limitations: [
      'The cut is an estimate from byte counts. It does not see the LZ77 history a cut throws away, so now and then a cut makes a file larger, which the training report shows.',
      'Cuts fall on 16 KB window edges, so a cut can be up to 16 KB away from where the data actually changes.',
      'The model is only as good as the files it was trained on. On those files it learned that LZ77 + Huffman, with storing as a fallback, was always the best bet, so in practice the cuts do most of the work.',
    ],
    timeComplexity: 'O(n) — one pass to find the cuts, then one compression of each part',
    spaceComplexity: 'O(n) — the output, plus one part at a time',
    implementationNotes: [
      'The cutting rule compares bits(part + window) with bits(part) + bits(window), where bits is the size of a byte-frequency code for those counts.',
      'The saving needed for a cut (1 KB) was chosen by measuring several settings on the Silesia corpus, then checked on everyday files that played no part in choosing it. scripts/train-predictor.mjs reproduces this, and docs/PREDICTOR_TRAINING.md has its report.',
      'Each part costs 9 bytes of framing (method, length and compressed length), and every part’s own stream keeps its header, so each part is checked as it is decoded.',
      'The part map on the Results page shows every part, what the model picked, and what trying all four methods afterwards found.',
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
