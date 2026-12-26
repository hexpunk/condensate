import { expect, test } from 'vitest';
import { inflections } from '../web/inflect.ts';
import { parseTerm, splitQuery } from '../web/parse.ts';

const word = (...tokens: string[]) => ({ type: 'ngram', tokens, inflect: null });

test('splits on commas outside brackets', () => {
  expect(splitQuery(' a , [40,000],b  c,,a')).toStrictEqual(['a', '[40,000]', 'b c']);
});

test('reads operators and precedence', () => {
  expect(parseTerm('a + b / c')).toStrictEqual({
    type: 'binary',
    op: '+',
    left: word('a'),
    right: { type: 'binary', op: '/', left: word('b'), right: word('c') },
  });
  expect(parseTerm('(War - World War)')).toStrictEqual({
    type: 'binary',
    op: '-',
    left: word('War'),
    right: word('World', 'War'),
  });
});

test('tells wildcards from multiplication', () => {
  expect(parseTerm('The *')).toStrictEqual({ type: 'wildcard', tokens: ['The', null] });
  expect(parseTerm('* *')).toStrictEqual({ type: 'wildcard', tokens: [null, null] });
  expect(parseTerm('* 2')).toStrictEqual({ type: 'wildcard', tokens: [null, '2'] });
  expect(parseTerm('(Goat * 10)')).toStrictEqual({ type: 'scale', left: word('Goat'), factor: 10 });
});

test('guesses when symbols are text', () => {
  expect(parseTerm('Half-Life')).toStrictEqual(word('Half', 'Life'));
  expect(parseTerm('C++')).toStrictEqual(word('C'));
  expect(parseTerm('[and/or]')).toStrictEqual(word('and', 'or'));
});

test('explains what it cannot search', () => {
  expect(() => parseTerm('one two three')).toThrow(/one or two words/);
  expect(() => parseTerm('* run_INF')).toThrow(/cannot be combined/);
  expect(() => parseTerm('run_VERB')).toThrow(/part-of-speech/);
  expect(() => parseTerm('(a + b')).toThrow(/not closed/);
  expect(() => parseTerm('a +')).toThrow(/no word/);
});

test('reads smileys as words', () => {
  expect(parseTerm('10mg :)')).toMatchObject({ type: 'ngram', tokens: ['10mg', ':)'] });
  expect(parseTerm('[:)]')).toMatchObject({ type: 'ngram', tokens: [':)'] });
  expect(parseTerm('* :D')).toMatchObject({ type: 'wildcard', tokens: [null, ':D'] });
  expect(parseTerm('([:)] + [:D])')).toMatchObject({ type: 'binary', op: '+' });
});

test('reads the start and end of a name', () => {
  expect(parseTerm('_START_ The')).toStrictEqual({
    type: 'ngram',
    tokens: ['_START_', 'The'],
    inflect: null,
  });
  expect(parseTerm('* _END_')).toStrictEqual({ type: 'wildcard', tokens: [null, '_END_'] });
  expect(parseTerm('_START_ Craft_INF')).toMatchObject({ inflect: 1 });
  expect(parseTerm('Escape Room _END_')).toMatchObject({ tokens: ['Escape', 'Room', '_END_'] });
  expect(parseTerm('_START_ * *')).toMatchObject({ tokens: ['_START_', null, null] });
  for (const misplaced of ['The _START_', '_END_ The', 'A _START_ B']) {
    expect(() => parseTerm(misplaced), misplaced).toThrow(/goes before/);
  }
  expect(parseTerm('_START_ [Warhammer 40,000]')).toMatchObject({
    tokens: ['_START_', 'Warhammer', '40,000'],
  });
  expect(() => parseTerm('_START_ The _END_')).toThrow(/only one/);
  expect(() => parseTerm('_START_')).toThrow(/no word/);
  expect(() => parseTerm('_START_ A B C')).toThrow(/one or two words/);
  expect(() => parseTerm('fish_NOUN')).toThrow(/not supported/);
});

test('inflects in the case of the word given', async () => {
  const vocabulary = new Set(['craft', 'zombie', 'hop']);
  const frequency = async (w: string) => (vocabulary.has(w) ? 1 : 0);
  expect(await inflections('Crafting', frequency)).toStrictEqual([
    'Craft',
    'Crafts',
    'Crafted',
    'Crafting',
  ]);
  expect((await inflections('zombies', frequency)).slice(0, 2)).toStrictEqual([
    'zombie',
    'zombies',
  ]);
  expect(await inflections('HOPPING', frequency)).toContain('HOPPED');
  expect(await inflections('wolf', frequency)).toContain('wolves');
  expect((await inflections('King', frequency))[0]).toBe('King');
});
