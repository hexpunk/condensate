/** The longest n-gram that is indexed. */
export const MAX_N = 2;

/** Stand for the start and end of a name in 2-grams. Real words never contain underscores. */
export const START = '_START_';
export const END = '_END_';

/** N-grams are kept and measured by length, except that those with START or END are separate. */
export const KINDS = ['1', '2', 'edge'] as const;
export type Kind = (typeof KINDS)[number];

const TRADEMARKS = /[™®©℠]/g;
const APOSTROPHES = /[‘’ʼ`´]/g;

/**
 * In order: an acronym (S.T.A.L.K.E.R), a word with inner apostrophes or decimal points
 * (Don't, 40,000, v2.0), an ampersand, or a separator that ends a phrase.
 * Hyphens only end a phrase when they touch a space: "Half-Life" is one phrase, "Ys -Origin-" is two.
 */
const LEXER =
  /(?<acronym>(?:\p{L}\.)+\p{L}(?![\p{L}\p{M}\p{N}]))|(?<word>[\p{L}\p{M}\p{N}]+(?:(?:'|(?<=\p{N})[.,](?=\p{N}))[\p{L}\p{M}\p{N}]+)*)|(?<and>&)|(?<separator>[:;|/\\()[\]{}<>~•·・–—―「」『』【】]|(?<=\s)-|-(?=\s))/gu;

const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });

/** Splits text into phrases, each a list of case-preserved tokens. N-grams never cross phrases. */
export function tokenizePhrases(text: string): string[][] {
  const normalized = text.replace(TRADEMARKS, ' ').normalize('NFKC').replace(APOSTROPHES, "'");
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

export function kindOf(tokens: (string | null)[]): Kind {
  if (tokens.some(isEdge)) {
    return 'edge';
  }
  return tokens.length === 1 ? '1' : '2';
}

/** Lists the n-grams of a name, as tokens, with repeats. */
export function ngramsOf(phrases: string[][]): string[][] {
  const first = phrases[0]?.[0];
  const last = phrases.at(-1)?.at(-1);
  const edges =
    first === undefined || last === undefined
      ? []
      : [
          [START, first],
          [last, END],
        ];
  const inside = phrases.flatMap((phrase) =>
    phrase.flatMap((_, i) =>
      Array.from({ length: Math.min(MAX_N, phrase.length - i) }, (_, extra) =>
        phrase.slice(i, i + extra + 1),
      ),
    ),
  );
  return [...inside, ...edges];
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
