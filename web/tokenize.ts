const TRADEMARKS = /[™®©℠]/g;
const APOSTROPHES = /[‘’ʼ`´]/g;

/**
 * In order: an acronym (S.T.A.L.K.E.R), a word with inner apostrophes or decimal points
 * (Don't, 40,000, v2.0), an ampersand, or a separator that ends a phrase.
 * Hyphens only end a phrase when they touch a space: "Half-Life" is one phrase, "Ys -Origin-" is two.
 */
const LEXER =
  /(?<acronym>(?:\p{L}\.){2,}(?:\p{L}(?![\p{L}\p{M}\p{N}]))?)|(?<word>[\p{L}\p{M}\p{N}]+(?:(?:'|(?<=\p{N})[.,](?=\p{N}))[\p{L}\p{M}\p{N}]+)*)|(?<and>&)|(?<separator>[:;|/\\()[\]{}<>~•·・–—―「」『』【】]|(?<=\s)-|-(?=\s))/gu;

const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });

/** Splits text into phrases, each a list of case-preserved tokens. N-grams never cross phrases. */
export function tokenizePhrases(text: string): string[][] {
  const normalized = text.replace(TRADEMARKS, ' ').normalize('NFKC').replace(APOSTROPHES, "'");
  const phrases: string[][] = [];
  let phrase: string[] = [];
  for (const match of normalized.matchAll(LEXER)) {
    const groups = match.groups ?? {};
    if (groups['separator'] !== undefined) {
      if (phrase.length > 0) {
        phrases.push(phrase);
        phrase = [];
      }
    } else if (groups['acronym'] !== undefined) {
      phrase.push(groups['acronym'].replace(/\.$/, ''));
    } else if (UNSPACED_SCRIPT.test(match[0])) {
      for (const part of segmenter.segment(match[0])) {
        if (part.isWordLike) {
          phrase.push(part.segment);
        }
      }
    } else {
      phrase.push(match[0]);
    }
  }
  if (phrase.length > 0) {
    phrases.push(phrase);
  }
  return phrases;
}

/** Tokenizes a search term with the same rules, as a single phrase. */
export function tokenize(text: string): string[] {
  return tokenizePhrases(text).flat();
}

export function fold(text: string): string {
  return text.toLowerCase();
}
