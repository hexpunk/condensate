import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflections } from '../web/inflect.ts';
import { parseTerm, splitQuery } from '../web/parse.ts';

const word = (...tokens: string[]) => ({ type: 'ngram', tokens, inflect: null });

test('splits on commas outside brackets', () => {
  assert.deepEqual(splitQuery(' a , [40,000],b  c,,a'), ['a', '[40,000]', 'b c']);
});

test('reads operators and precedence', () => {
  assert.deepEqual(parseTerm('a + b / c'), {
    type: 'binary',
    op: '+',
    left: word('a'),
    right: { type: 'binary', op: '/', left: word('b'), right: word('c') },
  });
  assert.deepEqual(parseTerm('(War - World War)'), {
    type: 'binary',
    op: '-',
    left: word('War'),
    right: word('World', 'War'),
  });
});

test('tells wildcards from multiplication', () => {
  assert.deepEqual(parseTerm('The *'), { type: 'wildcard', tokens: ['The', null] });
  assert.deepEqual(parseTerm('* 2'), { type: 'wildcard', tokens: [null, '2'] });
  assert.deepEqual(parseTerm('(Goat * 10)'), { type: 'scale', left: word('Goat'), factor: 10 });
});

test('guesses when symbols are text', () => {
  assert.deepEqual(parseTerm('Half-Life'), word('Half', 'Life'));
  assert.deepEqual(parseTerm('C++'), word('C'));
  assert.deepEqual(parseTerm('[and/or]'), word('and', 'or'));
});

test('explains what it cannot search', () => {
  assert.throws(() => parseTerm('one two three'), /one or two words/);
  assert.throws(() => parseTerm('* *'), /only one \*/);
  assert.throws(() => parseTerm('* run_INF'), /cannot be combined/);
  assert.throws(() => parseTerm('run_VERB'), /part-of-speech/);
  assert.throws(() => parseTerm('(a + b'), /not closed/);
  assert.throws(() => parseTerm('a +'), /no word/);
});

test('inflects in the case of the word given', async () => {
  const vocabulary = new Set(['craft', 'zombie', 'hop']);
  const frequency = async (w: string) => (vocabulary.has(w) ? 1 : 0);
  assert.deepEqual(await inflections('Crafting', frequency), [
    'Craft',
    'Crafts',
    'Crafted',
    'Crafting',
  ]);
  assert.deepEqual((await inflections('zombies', frequency)).slice(0, 2), ['zombie', 'zombies']);
  assert.ok((await inflections('HOPPING', frequency)).includes('HOPPED'));
  assert.ok((await inflections('wolf', frequency)).includes('wolves'));
  assert.deepEqual((await inflections('King', frequency))[0], 'King');
});
