import { END, isEdge, MAX_N, SMILEY, START, tokenize } from './tokenize.ts';

export type Expr =
  | { type: 'ngram'; tokens: string[]; inflect: number | null }
  | { type: 'wildcard'; tokens: (string | null)[] }
  | { type: 'scale'; left: Expr; factor: number }
  | { type: 'binary'; op: '+' | '-' | '/'; left: Expr; right: Expr };

export class QueryError extends Error {}

interface Lexeme {
  kind: 'op' | 'text' | 'literal';
  value: string;
}

const POS_TAG = /(^|[^_])_(NOUN|PROPN|VERB|ADJ|ADV|PRON|DET|ADP|NUM|CONJ|PRT|ROOT|START|END)_?$/;

/** Splits a query on commas, leaving commas inside [brackets] alone. */
export function splitQuery(content: string): string[] {
  const terms: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of content) {
    if (char === ',' && depth === 0) {
      terms.push(current);
      current = '';
      continue;
    }
    if (char === '[') {
      depth++;
    } else if (char === ']') {
      depth = Math.max(0, depth - 1);
    }
    current += char;
  }
  terms.push(current);
  return [
    ...new Set(terms.map((term) => term.trim().replace(/\s+/g, ' ')).filter((term) => term !== '')),
  ];
}

function lex(term: string): Lexeme[] {
  const lexemes: Lexeme[] = [];
  // A hyphen is only an operator when it stands alone, so "Half-Life" stays a phrase.
  const syntax = /\[([^\]]*)\]|([()+/*]|(?<=^|[\s)\]])-(?=$|[\s([]))|([^\s()+/*[\]]+)/;
  // Smileys come first, because some contain operators.
  const pattern = new RegExp(`(${SMILEY.source})|${syntax.source}`, 'gu');
  for (const match of term.matchAll(pattern)) {
    const [, smiley, literal = smiley, op, text] = match;
    if (literal !== undefined) {
      lexemes.push({ kind: 'literal', value: literal });
    } else if (op !== undefined) {
      lexemes.push({ kind: 'op', value: op });
    } else if (text !== undefined) {
      lexemes.push({ kind: 'text', value: text });
    }
  }
  return lexemes;
}

/** Checks that _START_ and _END_ are in the right place and that the number of words is indexed. */
function checkPhrase(tokens: (string | null)[]): void {
  const edges = tokens.filter(isEdge).length;
  if (edges > 1) {
    throw new QueryError('only one _START_ or _END_ is allowed per phrase');
  }
  if (edges === 1 && tokens[0] !== START && tokens.at(-1) !== END) {
    throw new QueryError('_START_ goes before the words, and _END_ after them');
  }
  const length = tokens.length - edges;
  if (length === 0) {
    throw new QueryError('there is no word to search for');
  }
  if (length > MAX_N) {
    throw new QueryError('only phrases of one or two words are indexed');
  }
}

class Parser {
  readonly lexemes: Lexeme[];
  position = 0;

  constructor(lexemes: Lexeme[]) {
    this.lexemes = lexemes;
  }

  op(): string | null {
    const lexeme = this.lexemes[this.position];
    return lexeme?.kind === 'op' ? lexeme.value : null;
  }

  sum(): Expr {
    let left = this.product();
    for (let op = this.op(); op === '+' || op === '-'; op = this.op()) {
      this.position++;
      left = { type: 'binary', op, left, right: this.product() };
    }
    return left;
  }

  product(): Expr {
    let left = this.atom();
    for (let op = this.op(); op === '/' || op === '*'; op = this.op()) {
      this.position++;
      if (op === '/') {
        left = { type: 'binary', op, left, right: this.atom() };
      } else {
        const factor = this.numberAt(this.position);
        if (factor === null) {
          throw new QueryError('* can only multiply by a number');
        }
        this.position++;
        left = { type: 'scale', left, factor };
      }
    }
    return left;
  }

  numberAt(position: number): number | null {
    const lexeme = this.lexemes[position];
    return lexeme?.kind === 'text' && /^\d*\.?\d+$/.test(lexeme.value)
      ? Number(lexeme.value)
      : null;
  }

  atom(): Expr {
    if (this.op() === '(') {
      this.position++;
      const inner = this.sum();
      if (this.op() !== ')') {
        throw new QueryError('a parenthesis is not closed');
      }
      this.position++;
      return inner;
    }
    return this.phrase();
  }

  phrase(): Expr {
    const tokens: (string | null)[] = [];
    let inflect: number | null = null;
    for (;;) {
      const lexeme = this.lexemes[this.position];
      if (lexeme?.kind === 'literal') {
        tokens.push(...tokenize(lexeme.value));
      } else if (lexeme?.kind === 'text' && isEdge(lexeme.value)) {
        tokens.push(lexeme.value);
      } else if (lexeme?.kind === 'text') {
        let { value } = lexeme;
        if (value.includes(START) || value.includes(END)) {
          throw new QueryError('_START_ and _END_ need a space between them and the words');
        }
        if (POS_TAG.test(value)) {
          throw new QueryError('part-of-speech tags are not supported');
        }
        const hasInflection = value.endsWith('_INF');
        if (hasInflection) {
          value = value.slice(0, -'_INF'.length);
        }
        tokens.push(...tokenize(value));
        if (hasInflection) {
          if (inflect !== null) {
            throw new QueryError('only one _INF is allowed per phrase');
          }
          if (tokens.every(isEdge)) {
            throw new QueryError('_INF goes right after a word');
          }
          inflect = tokens.length - 1;
        }
      } else if (
        this.op() === '*' &&
        !(tokens.some((token) => !isEdge(token)) && this.numberAt(this.position + 1) !== null)
      ) {
        // After a word or wildcard, "* 1000" is multiplication. Any other * is a wildcard.
        tokens.push(null);
      } else {
        break;
      }
      this.position++;
    }
    checkPhrase(tokens);
    const words = tokens.filter((token) => token !== null);
    if (words.length === tokens.length) {
      return { type: 'ngram', tokens: words, inflect };
    }
    if (inflect !== null) {
      throw new QueryError('* and _INF cannot be combined in one phrase');
    }
    return { type: 'wildcard', tokens };
  }
}

export function parseTerm(term: string): Expr {
  const parser = new Parser(lex(term));
  try {
    const expr = parser.sum();
    if (parser.position < parser.lexemes.length) {
      throw new QueryError('an operator is missing or out of place');
    }
    return expr;
  } catch (error) {
    // Like Google, guess whether symbols are operators. "C++" has them attached and doesn't
    // parse as arithmetic, so search the text instead.
    if (error instanceof QueryError && /[+/]/.test(term) && !/[()[\]*_]|\s[+/]|[+/]\s/.test(term)) {
      return new Parser([{ kind: 'literal', value: term }]).phrase();
    }
    throw error;
  }
}
