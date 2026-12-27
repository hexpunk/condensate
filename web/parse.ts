import {
  END,
  isEdge,
  MAX_N,
  normalizeQuery,
  SMILEY,
  START,
  tokenize,
  tokenizePhrases,
} from './tokenize.ts';
import type { Segments } from './tokenize.ts';

export type Expr =
  | { type: 'ngram'; tokens: string[]; inflect: number | null }
  | { type: 'wildcard'; tokens: (string | null)[] }
  | { type: 'scale'; left: Expr; factor: number }
  | { type: 'binary'; op: '+' | '-' | '/'; left: Expr; right: Expr };

export class QueryError extends Error {}

/**
 * A piece of the text of a phrase: words, a marker, or a word that looks like a marker but isn't one,
 * which is an error when the phrase is read. An _INF holds the word before it, which it inflects.
 */
type Part =
  | { kind: 'words'; value: string }
  | { kind: 'edge'; value: string }
  | { kind: 'inflection'; word: string }
  | { kind: 'invalid'; message: string };

interface Lexeme {
  kind: 'op' | 'wildcard' | 'text' | 'literal';
  value: string;
  /** Where it is in the term, brackets included. */
  start: number;
  end: number;
}

/**
 * In order: a smiley, which can contain operators; [text in brackets]; a parenthesis, or an
 * operator with a space on each side; a * touching something, which can only be a wildcard; text;
 * and a bracket on its own. An operator without spaces is text, as in "Half-Life", "Cave Story+",
 * "AC/DC" and "Gal*Gun". One at the start or end has no phrase on that side, which the parser says.
 */
const SYNTAX = new RegExp(
  [
    `(${SMILEY.source})`,
    String.raw`\[([^\]]*)\]`,
    String.raw`([()]|(?<=^|\s)[-+/*](?=$|\s))`,
    String.raw`((?<![\p{L}\p{N}])\*|\*(?![\p{L}\p{N}]))`,
    String.raw`((?:[^\s()*[\]]|(?<=[\p{L}\p{N}])\*(?=[\p{L}\p{N}]))+)`,
    String.raw`([[\]])`,
  ].join('|'),
  'gu',
);
/** An operator that touches what is next to it, so it is text, as in "Cats-" or "/Dogs". */
const UNSPACED_OPERATOR = /^[-+/]|[-+/]$/;
/** Operators that can be text, as in C++ or [Cats/], though no word contains them. */
const OPERATOR_SYMBOLS = /[+/*()]/g;
const EDGES = /_START_|_END_/gi;
const INFLECTION = /_INF(?![\p{L}\p{M}\p{N}])/iu;
const POS_TAG = /(^|[^_])_(NOUN|PROPN|VERB|ADJ|ADV|PRON|DET|ADP|NUM|CONJ|PRT|ROOT)_?$/;
/** _START_ or _END_ missing an underscore, as in "_START The" or "Cat_END". */
const BROKEN_EDGE = /(^|[^_])_(START|END)$|^(START|END)_$/i;
const DIGIT = /^\p{N}$/u;

/**
 * Splits on commas, except those between digits, as in 40,000, and those in [brackets] that start
 * before `bracketsEnd`. Brackets end at the first ], as they do in lex(), so they don't nest.
 * Returns where the [ is that's never closed, if one is.
 */
function splitOnCommas(
  chars: string[],
  bracketsEnd = chars.length,
): { terms: string[]; unclosed: number | null } {
  const terms: string[] = [];
  let opened: number | null = null;
  let current = '';
  for (const [i, char] of chars.entries()) {
    const inNumber = DIGIT.test(chars[i - 1] ?? '') && DIGIT.test(chars[i + 1] ?? '');
    if (char === ',' && opened === null && !inNumber) {
      terms.push(current);
      current = '';
      continue;
    }
    if (char === '[' && opened === null && i < bracketsEnd) {
      opened = i;
    } else if (char === ']') {
      opened = null;
    }
    current += char;
  }
  terms.push(current);
  return { terms, unclosed: opened };
}

/** Splits a query into its terms, at commas outside [brackets] and numbers. */
export function splitQuery(content: string): string[] {
  const chars = [...normalizeQuery(content)];
  const bracketed = splitOnCommas(chars);
  // An unclosed [ doesn't swallow the commas after it, though brackets before it still keep theirs.
  // Its own term reports it instead.
  const { terms } =
    bracketed.unclosed === null ? bracketed : splitOnCommas(chars, bracketed.unclosed);
  return terms.map((term) => term.trim().replace(/\s+/g, ' ')).filter((term) => term !== '');
}

/** Explains a word that looks like a marker but isn't one, or returns null. */
function unknownMarker(word: string): string | null {
  if (BROKEN_EDGE.test(word)) {
    return '_START_ and _END_ need an underscore on each side';
  }
  return POS_TAG.test(word) ? 'part-of-speech tags are not supported' : null;
}

/**
 * Reads the markers in a word, or in the text of [brackets], where lex() has spaced out _START_ and
 * _END_. Each word is read alone. Spaces are kept as words with no tokens, so that the text can be
 * pieced back together as typed.
 */
function readParts(text: string): Part[] {
  return text.split(/(\s+)/).flatMap((word): Part[] => {
    if (isEdge(word)) {
      return [{ kind: 'edge', value: word }];
    }
    const message = unknownMarker(word);
    if (message !== null) {
      return [{ kind: 'invalid', message }];
    }
    // Each _INF holds the text before it, back to the last one, and the rest are words.
    const pieces = word.split(INFLECTION);
    const rest = pieces.pop() ?? '';
    return [
      ...pieces.map((before): Part => ({ kind: 'inflection', word: before })),
      { kind: 'words', value: rest },
    ];
  });
}

/** Splits a term into lexemes. Positions are in the returned text, where edges are spaced out. */
function lex(term: string): { text: string; lexemes: Lexeme[] } {
  // The space beside _START_ and _END_ is optional, and so is their capitalization. Spacing them out
  // first makes an operator or smiley beside one work as it does beside a typed space.
  const text = term.replace(EDGES, (edge) => ` ${edge.toUpperCase()} `);
  const lexemes: Lexeme[] = [];
  for (const match of text.matchAll(SYNTAX)) {
    const [whole, smiley, literal = smiley, op, wildcard, word, bracket] = match;
    const place = { start: match.index, end: match.index + whole.length };
    if (literal !== undefined) {
      lexemes.push({ kind: 'literal', value: literal, ...place });
    } else if (op !== undefined) {
      lexemes.push({ kind: 'op', value: op, ...place });
    } else if (wildcard !== undefined) {
      lexemes.push({ kind: 'wildcard', value: wildcard, ...place });
    } else if (word !== undefined) {
      lexemes.push({ kind: 'text', value: word, ...place });
    } else if (bracket === '[') {
      throw new QueryError('a [ is not closed');
    } else if (bracket === ']') {
      throw new QueryError('a ] has no [ before it');
    }
  }
  return { text, lexemes };
}

function checkParentheses(lexemes: Lexeme[]): void {
  let depth = 0;
  for (const { kind, value } of lexemes) {
    if (kind === 'op' && value === '(') {
      depth++;
    } else if (kind === 'op' && value === ')') {
      depth--;
      if (depth < 0) {
        throw new QueryError('a ) has no ( before it');
      }
    }
  }
  if (depth > 0) {
    throw new QueryError('a parenthesis is not closed');
  }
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

/** Writes a part as it was typed, without its marker. */
function spell(part: Part): string {
  if (part.kind === 'words') {
    return part.value;
  }
  if (part.kind === 'inflection') {
    return part.word;
  }
  return part.kind === 'edge' ? ' ' : '';
}

const MAX_FACTOR = 1_000_000;

class Parser {
  readonly text: string;
  readonly lexemes: Lexeme[];
  position = 0;
  /** Symbols that were meant as text but that no word contains, so the search goes without them. */
  readonly ignored = new Set<string>();

  readonly segments: Segments | undefined;

  constructor(text: string, lexemes: Lexeme[], segments?: Segments) {
    this.text = text;
    this.lexemes = lexemes;
    this.segments = segments;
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
        // So that no line, nor a sum of lines, can grow too large for a number.
        if (factor > MAX_FACTOR) {
          throw new QueryError('* can multiply by up to 1,000,000');
        }
        this.position++;
        left = { type: 'scale', left, factor };
      }
    }
    return left;
  }

  numberAt(position: number): number | null {
    const lexeme = this.lexemes[position];
    // Thousands separators are allowed, as in 1,000.
    const value =
      lexeme?.kind === 'text' ? lexeme.value.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '') : '';
    return /^\d*\.?\d+$/.test(value) ? Number(value) : null;
  }

  atom(): Expr {
    if (this.op() === '(') {
      this.position++;
      const inner = this.sum();
      // checkParentheses has made sure each ( has its ), so something else is in the way.
      if (this.op() !== ')') {
        throw this.unexpected();
      }
      this.position++;
      return inner;
    }
    return this.phrase();
  }

  phrase(): Expr {
    const start = this.position;
    const tokens: (string | null)[] = [];
    let inflect: number | null = null;

    const addWords = (text: string): void => {
      const words = tokenize(text, this.segments);
      // Smileys like :) are the only words with these symbols.
      const kept = words.join(' ');
      for (const symbol of text.match(OPERATOR_SYMBOLS) ?? []) {
        if (!kept.includes(symbol)) {
          this.ignored.add(symbol);
        }
      }
      tokens.push(...words);
    };

    // Text in brackets works like any other text, except that it has no operators.
    const addPart = (part: Part): void => {
      if (part.kind === 'invalid') {
        throw new QueryError(part.message);
      }
      if (part.kind === 'edge') {
        tokens.push(part.value);
      } else if (part.kind === 'words') {
        addWords(part.value);
      } else {
        // A second _INF is reported before the word it follows is read.
        if (inflect !== null) {
          throw new QueryError('only one _INF is allowed per phrase');
        }
        addWords(part.word);
        if (tokens.length === 0 || isEdge(tokens.at(-1) ?? null)) {
          throw new QueryError('_INF goes right after a word');
        }
        inflect = tokens.length - 1;
      }
    };

    for (;;) {
      const lexeme = this.lexemes[this.position];
      // An operator alone that touches a parenthesis is text, and isn't part of the phrase.
      if (
        lexeme?.kind === 'literal' ||
        (lexeme?.kind === 'text' && !/^[-+/]$/.test(lexeme.value))
      ) {
        readParts(lexeme.value).forEach(addPart);
      } else if (lexeme?.kind === 'wildcard') {
        tokens.push(null);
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
    if (this.position === start) {
      throw new QueryError(this.missingPhrase());
    }
    this.checkBreaks(start);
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

  /** Explains why there is no phrase where one should be. */
  private missingPhrase(): string {
    const unspaced = this.unspacedOperator();
    if (unspaced !== null) {
      return unspaced;
    }
    const previous = this.lexemes[this.position - 1];
    const next = this.lexemes[this.position];
    const isOp = (lexeme: Lexeme | undefined, value: string) =>
      lexeme?.kind === 'op' && lexeme.value === value;
    if (isOp(previous, '(') && isOp(next, ')')) {
      return 'the parentheses are empty';
    }
    const operator = [previous, next].find(
      (lexeme) => lexeme?.kind === 'op' && lexeme.value !== '(' && lexeme.value !== ')',
    );
    return operator
      ? `${operator.value} needs a phrase on each side`
      : 'there is no word to search for';
  }

  /** Says so when an operator where parsing stopped touches the lexeme beside it, as in "(a)/(b)". */
  private unspacedOperator(): string | null {
    for (const lexeme of [this.lexemes[this.position - 1], this.lexemes[this.position]]) {
      const symbol =
        lexeme?.kind === 'text' ? UNSPACED_OPERATOR.exec(lexeme.value)?.[0] : undefined;
      if (symbol !== undefined) {
        return `${symbol} needs a space on each side to be an operator`;
      }
    }
    return null;
  }

  /** Explains why the lexeme where parsing stopped doesn't fit there. */
  unexpected(): QueryError {
    return new QueryError(this.unspacedOperator() ?? 'an operator is missing or out of place');
  }

  /**
   * Names are split into phrases at symbols like / ; | ~, and n-grams never cross them, so neither
   * can a search. The phrase is checked as typed, since a lexeme alone can hide a break, as in
   * "Ys -Origin", where the hyphen only counts with the space before it.
   */
  private checkBreaks(start: number): void {
    let typed = '';
    let end: number | null = null;
    for (const lexeme of this.lexemes.slice(start, this.position)) {
      if (end !== null) {
        typed += this.text.slice(end, lexeme.start);
      }
      end = lexeme.end;
      // A wildcard stands for a word, and a marker for nothing.
      typed +=
        lexeme.kind === 'op' || lexeme.kind === 'wildcard'
          ? 'x'
          : readParts(lexeme.value).map(spell).join('');
    }
    if (tokenizePhrases(typed, this.segments).length > 1) {
      const divide = typed.includes('/') ? '. To divide, put a space on each side of /' : '';
      throw new QueryError(
        `n-grams don’t cross the symbols that split a name, like / ; | ~ and ( )${divide}`,
      );
    }
  }
}

/** Reads a search term, and lists the symbols in it that are searched without, like the + in C++. */
/** Reads a term, splitting runs of unspaced scripts as `segments` says, if it has them. */
export function readTerm(term: string, segments?: Segments): { expr: Expr; ignored: string[] } {
  const { text, lexemes } = lex(normalizeQuery(term));
  checkParentheses(lexemes);
  const parser = new Parser(text, lexemes, segments);
  const expr = parser.sum();
  if (parser.position < lexemes.length) {
    throw parser.unexpected();
  }
  return { expr, ignored: [...parser.ignored] };
}
