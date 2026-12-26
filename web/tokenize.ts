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

/** A smiley standing alone, like :) or ;-P, or a <3. */
export const SMILEY = /(?<!\S)(?:[:;=]['-]?[()DPpOo3/\\|]|<3)(?!\S)/u;

/**
 * In order: an acronym (S.T.A.L.K.E.R), a word with inner apostrophes or number punctuation
 * (Don't, 40,000, v2.0, 3:33) or a leading "Re:" (Re:Legend, Re;Birth), an ampersand, or a
 * separator that ends a phrase.
 * Hyphens only end a phrase when they touch a space: "Half-Life" is one phrase, "Ys -Origin-" is two.
 */
const WORD_OR_SEPARATOR =
  /(?<acronym>(?:\p{L}\.)+\p{L}(?![\p{L}\p{M}\p{N}]))|(?<word>(?:(?<![\p{L}\p{M}\p{N}])(?:[Rr][Ee][:;])+)?[\p{L}\p{M}\p{N}]+(?:(?:'|(?<=\p{N})[.,:](?=\p{N}))[\p{L}\p{M}\p{N}]+)*)|(?<and>&)|(?<separator>[;|/\\()[\]{}<>~•·・–—―「」『』【】]|(?<=\s)-|-(?=\s))/u;
const LEXER = new RegExp(`${SMILEY.source}|${WORD_OR_SEPARATOR.source}`, 'gu');

const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });

/** Splits text into phrases, each a list of case-preserved tokens. N-grams never cross phrases. */
export function tokenizePhrases(text: string): string[][] {
  const normalized = text
    .replace(TRADEMARKS, ' ')
    .replace(ACUTE, "'")
    .split(FRACTIONS)
    .map((part, i) => (i % 2 === 1 ? part : part.normalize('NFKC')))
    .join('')
    .replace(APOSTROPHES, "'");
  const phrases: string[][] = [[]];
  for (const match of normalized.matchAll(LEXER)) {
    const groups = match.groups ?? {};
    if (groups['separator'] !== undefined) {
      phrases.push([]);
    } else if (UNSPACED_SCRIPT.test(match[0])) {
      for (const part of segmenter.segment(match[0])) {
        if (part.isWordLike) {
          phrases.at(-1)?.push(part.segment);
        }
      }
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
  return tokens.filter((token) => token !== null).filter((token) => !isEdge(token));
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
export function tokenize(text: string): string[] {
  return tokenizePhrases(text).flat();
}

export function fold(text: string): string {
  return text.toLowerCase();
}
