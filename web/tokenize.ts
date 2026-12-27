/** The longest n-gram that is indexed. */
export const MAX_N = 2;

/** Stand for the start and end of a name in n-grams. Real words never contain underscores. */
export const START = '_START_';
export const END = '_END_';

const TRADEMARKS = /[™®©℠]/g;
/** NFKC would turn this one into a space and a combining accent, so it is replaced before. */
const ACUTE = /´/g;
const APOSTROPHES = /[‘’ʼ`]/g;
/** NFKC would split these into digits and a slash, turning 2½ into 21⁄2, so they skip it. */
const FRACTIONS = /([¼½¾⅐-⅟↉])/u;
/** Ask for emoji or text style, or make a keycap: they change how a character looks, not the word. */
const PRESENTATION = /[\uFE0E\uFE0F\u20E3]/gu;

/** A smiley standing alone, like :) or ;-P, or a <3. */
export const SMILEY = /(?<!\S)(?:[:;=]['-]?[()DPpOo3/\\|]|<3)(?!\S)/u;

/**
 * In order: an acronym (S.T.A.L.K.E.R), a word with inner apostrophes or number punctuation
 * (Don't, 40,000, v2.0, 3:33) or a leading "Re:" (Re:Legend, Re;Birth), an ampersand, or a
 * separator that ends a phrase. Words start with a letter or digit, so stray accents aren't words.
 * Hyphens only end a phrase when they touch a space: "Half-Life" is one phrase, "Ys -Origin-" is two.
 */
const WORD_OR_SEPARATOR =
  /(?<acronym>(?:\p{L}\.)+\p{L}(?![\p{L}\p{M}\p{N}]))|(?<word>(?:(?<![\p{L}\p{M}\p{N}])(?:[Rr][Ee][:;])+)?[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:(?:'|(?<=\p{N})[.,:](?=\p{N}))[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*)|(?<and>&)|(?<separator>[;|/\\()[\]{}<>~•·・–—―「」『』【】〜《》〈〉⟨⟩〔〕〖〗]|(?<=\s)[-‐]|[-‐](?=\s))/u;
const LEXER = new RegExp(`${SMILEY.source}|${WORD_OR_SEPARATOR.source}`, 'gu');

/** Words start with a letter or digit. */
const WORD_START = /^[\p{L}\p{N}]/u;
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });

/** Evens out characters that look alike or mean the same, as in full-width ＡＢＣ or ’. */
function normalize(text: string): string {
  return text
    .replace(TRADEMARKS, ' ')
    .replace(PRESENTATION, '')
    .replace(ACUTE, "'")
    .split(FRACTIONS)
    .map((part, i) => (i % 2 === 1 ? part : part.normalize('NFKC')))
    .join('')
    .replace(APOSTROPHES, "'");
}

/** Whether normalize() would turn a character that isn't a space into one, as with ™ or ¨. */
function becomesSpace(char: string): boolean {
  return !/\s/u.test(char) && /\s/u.test(normalize(char));
}

/**
 * Like normalize(), but leaves alone the characters it would turn into spaces, so that only spaces
 * typed as spaces separate a search's operators. Tokenizing the words still turns them into spaces.
 */
export function normalizeQuery(text: string): string {
  // No ASCII character becomes a space, and most searches are only ASCII.
  if (/^[\0-\x7f]*$/.test(text)) {
    return normalize(text);
  }
  const parts: string[] = [];
  let current = '';
  for (const char of text) {
    if (becomesSpace(char)) {
      parts.push(normalize(current), char);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(normalize(current));
  return parts.join('');
}

/** Splits text into phrases, each a list of case-preserved tokens. N-grams never cross phrases. */
/**
 * How the indexer split each run of letters in an unspaced script that it found in the names. Each
 * browser's segmenter splits some of them another way, so the page splits a search with these.
 */
export type Segments = ReadonlyMap<string, readonly string[]>;

/** Splits a run of letters in an unspaced script into words. */
function segment(run: string): string[] {
  // Words are kept by the same rule as elsewhere, not by the segmenter's isWordLike, which only
  // calls 々 a word after a kanji, so it would drop the one in "A々".
  return [...segmenter.segment(run)]
    .map((part) => part.segment)
    .filter((part) => WORD_START.test(part));
}

/** The runs of letters in text that are in an unspaced script, which segment() splits. */
export function unspacedRuns(text: string): string[] {
  return [...normalize(text).matchAll(LEXER)]
    .filter((match) => match.groups?.['separator'] === undefined)
    .map((match) => match[0])
    .filter((run) => UNSPACED_SCRIPT.test(run));
}

/** Each unspaced run in text, and the words it splits into here. */
export function segmentRuns(text: string): [string, string[]][] {
  return unspacedRuns(text).map((run) => [run, segment(run)]);
}

export function tokenizePhrases(text: string, segments?: Segments): string[][] {
  const phrases: string[][] = [[]];
  for (const match of normalize(text).matchAll(LEXER)) {
    const groups = match.groups ?? {};
    if (groups['separator'] !== undefined) {
      phrases.push([]);
    } else if (UNSPACED_SCRIPT.test(match[0])) {
      phrases.at(-1)?.push(...(segments?.get(match[0]) ?? segment(match[0])));
    } else {
      phrases.at(-1)?.push(match[0]);
    }
  }
  return phrases.filter((phrase) => phrase.length > 0);
}

export function isEdge(token: string | null): boolean {
  return token === START || token === END;
}

/** Lists the n-grams of every length up to MAX_N, as tokens, with repeats. */
export function ngramsOf(phrases: string[][]): string[][] {
  const inner = phrases.flatMap((phrase) =>
    phrase.flatMap((_, i) =>
      Array.from({ length: Math.min(MAX_N, phrase.length - i) }, (_, extra) =>
        phrase.slice(i, i + extra + 1),
      ),
    ),
  );
  return [...inner, ...edgesOf(phrases)];
}

/** The words of a phrase, without wildcards and edges. */
export function wordsOf(tokens: (string | null)[]): string[] {
  return tokens.filter((token): token is string => token !== null && !isEdge(token));
}

/** Lists the n-grams at the start and end of a name, marked with START and END. */
function edgesOf(phrases: string[][]): string[][] {
  const first = phrases[0] ?? [];
  const last = phrases.at(-1) ?? [];
  return Array.from({ length: MAX_N }, (_, i) => i + 1).flatMap((n) => [
    ...(first.length >= n ? [[START, ...first.slice(0, n)]] : []),
    ...(last.length >= n ? [[...last.slice(-n), END]] : []),
  ]);
}

export function hasUnspacedScript(text: string): boolean {
  return UNSPACED_SCRIPT.test(text);
}

/** Tokenizes a search term with the same rules, as a single phrase. */
export function tokenize(text: string, segments?: Segments): string[] {
  return tokenizePhrases(text, segments).flat();
}

export function fold(text: string): string {
  // The Turkish İ lower-cases to i and a combining dot.
  return text.toLowerCase().replace(/i\u0307/g, 'i');
}
