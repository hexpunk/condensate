import { expect, test } from 'vitest';
import { inflections } from '../web/inflect.ts';
import { readTerm, splitQuery } from '../web/parse.ts';
import type { Expr } from '../web/parse.ts';

const word = (...tokens: string[]): Expr => ({ type: 'ngram', tokens, inflect: null });
const wildcard = (...tokens: (string | null)[]): Expr => ({ type: 'wildcard', tokens });

test.each([
  // The engine drops repeats.
  [' a , [40,000],b  c,,a', ['a', '[40,000]', 'b c', 'a']],
  ['Warhammer 40,000, Goat', ['Warhammer 40,000', 'Goat']],
  ['1,000,000 Zombies,2, 3', ['1,000,000 Zombies', '2', '3']],
  ['[Cat, Dog', ['[Cat', 'Dog']],
  // Only the term with an unclosed [ is split as if it had no brackets.
  ['[a,b], [c', ['[a,b]', '[c']],
  ['[a,b], [c, d', ['[a,b]', '[c', 'd']],
  ['x [c, d', ['x [c', 'd']],
  ['[a, b] [c, d', ['[a, b] [c', 'd']],
  ['[a, [b, c', ['[a', '[b', 'c']],
  ['Zombie，Escape', ['Zombie', 'Escape']],
  // A bracket ends at the first ], as the lexer reads it.
  ['[Goat, [VR], Cat', ['[Goat, [VR]', 'Cat']],
  ['[a [b, c] d, e]', ['[a [b, c] d', 'e]']],
])('splits "%s" on commas outside brackets and numbers', (content, terms) => {
  expect(splitQuery(content)).toStrictEqual(terms);
});

const searches: [string, Expr][] = [
  // Operators and precedence
  [
    'a + b / c',
    {
      type: 'binary',
      op: '+',
      left: word('a'),
      right: { type: 'binary', op: '/', left: word('b'), right: word('c') },
    },
  ],
  [
    '(War - World War)',
    { type: 'binary', op: '-', left: word('War'), right: word('World', 'War') },
  ],
  // Wildcards and multiplication
  ['The *', wildcard('The', null)],
  ['* *', wildcard(null, null)],
  ['* 2', wildcard(null, '2')],
  ['(Goat * 10)', { type: 'scale', left: word('Goat'), factor: 10 }],
  ['(Goat * 1,000)', { type: 'scale', left: word('Goat'), factor: 1000 }],
  ['(* Simulator)', wildcard(null, 'Simulator')],
  ['*Simulator', wildcard(null, 'Simulator')],
  ['(Goat*)', wildcard('Goat', null)],
  // Symbols that are text
  ['Half-Life', word('Half', 'Life')],
  ['C++', word('C')],
  ['[C++]', word('C')],
  ['C++ Simulator', word('C', 'Simulator')],
  ['HTR+ Slot', word('HTR', 'Slot')],
  ['Cave Story+ _END_', word('Cave', 'Story', '_END_')],
  ['(Cat+Cats)', word('Cat', 'Cats')],
  ['Gal*Gun', word('Gal', 'Gun')],
  ['[Half]-Life', word('Half', 'Life')],
  ['*-Origin', wildcard(null, 'Origin')],
  // Operators need a typed space on each side
  ['(Goat*10)', word('Goat', '10')],
  ['2*3', word('2', '3')],
  ['HOPE -™', word('HOPE')],
  ['HOPE -®', word('HOPE')],
  // Letters that are only a space and accents once normalized are ignored too, like ™ and ¨.
  ['Cat \u037A', word('Cat')],
  ['Cat -\u037A', word('Cat')],
  ['[Cat \u037A]', word('Cat')],
  ['Cat \uFC5E', word('Cat')],
  ['Cat \u00A8', word('Cat')],
  ['Goat\u3000+\u3000Cat', { type: 'binary', op: '+', left: word('Goat'), right: word('Cat') }],
  ['神 々', word('神', '々')],
  ['-Origin-', word('Origin')],
  ['Warhammer 40,000', word('Warhammer', '40,000')],
  ['（Cat ＋ Cats）', { type: 'binary', op: '+', left: word('Cat'), right: word('Cats') }],
  ['½ Life', word('½', 'Life')],
  // Smileys
  ['10mg :)', word('10mg', ':)')],
  ['[:)]', word(':)')],
  ['* :D', wildcard(null, ':D')],
  ['([:)] + [:D])', { type: 'binary', op: '+', left: word(':)'), right: word(':D') }],
  // Inflections
  ['Craft _INF', { type: 'ngram', tokens: ['Craft'], inflect: 0 }],
  ['_START_ Craft_INF', { type: 'ngram', tokens: ['_START_', 'Craft'], inflect: 1 }],
  ['Craft_INF!', { type: 'ngram', tokens: ['Craft'], inflect: 0 }],
  ['[Craft_INF Simulator]', { type: 'ngram', tokens: ['Craft', 'Simulator'], inflect: 0 }],
  // The start and end of a name
  ['_START_ The', word('_START_', 'The')],
  ['Escape Room _END_', word('Escape', 'Room', '_END_')],
  ['_START_ [Warhammer 40,000]', word('_START_', 'Warhammer', '40,000')],
  ['[_START_ The]', word('_START_', 'The')],
  ['[Escape Room _END_]', word('Escape', 'Room', '_END_')],
  ['* _END_', wildcard(null, '_END_')],
  ['_START_ * *', wildcard('_START_', null, null)],
  ['_START_ * 2', wildcard('_START_', null, '2')],
  ['(_START_ Goat * 2)', { type: 'scale', left: word('_START_', 'Goat'), factor: 2 }],
];

test.each(searches)('reads "%s"', (term, expected) => {
  expect(readTerm(term).expr).toStrictEqual(expected);
});

test.each([
  ['_START_The', '_START_ The'],
  ['The_END_', 'The _END_'],
  ['_START_Craft_INF', '_START_ Craft_INF'],
  ['_start_ craft_inf', '_START_ craft_INF'],
  ['Cat _End_', 'Cat _END_'],
  ['Craft_INF_END_', 'Craft_INF _END_'],
  ['_START_*', '_START_ *'],
  ['_START_[40,000]', '_START_ [40,000]'],
  ['[_START_The]', '_START_ The'],
  ['(_START_The + The_END_)', '(_START_ The + The _END_)'],
])('reads "%s" as "%s"', (glued, spaced) => {
  expect(readTerm(glued)).toStrictEqual(readTerm(spaced));
});

test.each([
  ['one two three', /one or two words/],
  ['_START_ A B C', /one or two words/],
  ['a +', /\+ needs a phrase on each side/],
  ['+ a', /\+ needs a phrase on each side/],
  ['(a / )', /\/ needs a phrase on each side/],
  ['()', /parentheses are empty/],
  ['_START_', /no word/],
  ['\u037A', /no word/],
  ['\uFC5E', /no word/],
  // The engine never passes an empty term, but readTerm can still be given one.
  ['', /no word/],
  ['   ', /no word/],
  ['(a + b', /not closed/],
  ['Cat (Dog', /parenthesis is not closed/],
  ['Cat)', /\) has no \(/],
  ['[Cat', /\[ is not closed/],
  ['Cat]', /\] has no \[/],
  ['_START The', /underscore on each side/],
  ['Cat_END', /underscore on each side/],
  ['Cat_INF_INF', /only one _INF/],
  // The first _INF has no word before it, as in "_INF Cat_INF".
  ['_INF_INF', /right after a word/],
  ['_INF Cat_INF', /right after a word/],
  ['[_INF_INF]', /right after a word/],
  ['Cat_INF_INF_INF', /only one _INF/],
  ['Cat_INF \u037A_INF', /only one _INF/],
  ['[Craft_INF Cat_INF]', /only one _INF/],
  ['[Cat_END]', /underscore on each side/],
  ['[START_ Cat]', /underscore on each side/],
  ['STEINS;GATE', /don’t cross/],
  ['Ys -Origin', /don’t cross/],
  ['II – Definitive', /don’t cross/],
  ['Cat|Dog', /don’t cross/],
  ['Garden ~Carmina', /don’t cross/],
  ['オットー・カリウス', /don’t cross/],
  ['_START_ Cat;Dog', /don’t cross/],
  ['run_VERB', /part-of-speech/],
  ['[run_VERB_]', /part-of-speech/],
  ['* run_INF', /cannot be combined/],
  ['_INF Craft', /right after a word/],
  ['_INF Cat;Dog', /right after a word/],
  ['_INF Cat_END', /right after a word/],
  ['_START_ _INF The', /right after a word/],
  ['Craft _END_ _INF', /right after a word/],
  ['Craft_END__INF', /right after a word/],
  ['The _START_', /goes before/],
  ['_END_ The', /goes before/],
  ['A _START_ B', /goes before/],
  ['_START_ The _END_', /only one/],
  ['[and/or]', /don’t cross/],
  ['[Goat (Farm)]', /don’t cross/],
  ['a/b/c/', /To divide, put a space on each side of \//],
  ['Cats/Dogs', /To divide, put a space on each side of \//],
  ['(a)-(b)', /- needs a space on each side/],
  ['(a) +(b)', /\+ needs a space on each side/],
  ['(Cats)/(Dogs)', /\/ needs a space on each side/],
  ['Cats/(Dogs)', /\/ needs a space on each side/],
  ['(Cats)/Dogs', /\/ needs a space on each side/],
  ['Goat* 10', /one or two words/],
  ['(- Cats)', /- needs a space on each side/],
  ['(Cats -(Dogs))', /- needs a space on each side/],
  ['(Cats (Dogs))', /operator is missing/],
  ['(Cats * 2 Dogs)', /operator is missing/],
])('explains why it cannot search for "%s"', (term, message) => {
  expect(() => readTerm(term)).toThrow(message);
});

const vocabulary = new Set(['craft', 'zombie', 'hop', 'strong', 'big', 'scary', 'hunt', 'for']);
const inflect = (text: string) => inflections(text, async (w) => (vocabulary.has(w) ? 1 : 0));

test('lists every inflection of a word', async () => {
  expect(await inflect('Crafting')).toStrictEqual(['Craft', 'Crafts', 'Crafted', 'Crafting']);
});

test.each([
  ['zombies', ['zombie', 'zombies']],
  ['King', ['King']],
  ['NieR', ['NieR', 'NieRs']],
])('starts the inflections of "%s" with %j', async (text, expected) => {
  expect((await inflect(text)).slice(0, expected.length)).toStrictEqual(expected);
});

test.each([
  ['HOPPING', 'HOPPED'],
  ['wolf', 'wolves'],
  ['iPhone', 'iPhones'],
  // İ lower-cases to two characters, which mustn't shift the capitals kept.
  ['İnfly', 'İnflies'],
  ['Went', 'Going'],
  ['strong', 'stronger'],
  ['Strongest', 'Strong'],
  ['big', 'biggest'],
  ['bigger', 'big'],
  ['scariest', 'scary'],
  ['late', 'latest'],
  ['best', 'good'],
  ['good', 'goods'],
  ['goods', 'best'],
])('inflects "%s" to "%s"', async (text, form) => {
  expect(await inflect(text)).toContain(form);
});

test.each([
  ['hunt', 'hunter'],
  ['hunter', 'hunt'],
  ['forest', 'for'],
  ['strange', 'stranger'],
])('does not inflect "%s" to "%s"', async (text, form) => {
  expect(await inflect(text)).not.toContain(form);
});
