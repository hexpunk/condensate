import { expect, test } from 'vitest';
import { edgesOf, ngramsOf, tokenizePhrases } from '../web/tokenize.ts';

const cases: [string, string[][]][] = [
  ["Tom Clancy's Rainbow Six® Siege X", [['Tom', "Clancy's", 'Rainbow', 'Six', 'Siege', 'X']]],
  ['Half-Life 2: Episode Two', [['Half', 'Life', '2', 'Episode', 'Two']]],
  ['S.T.A.L.K.E.R.: Shadow of Chernobyl', [['S.T.A.L.K.E.R', 'Shadow', 'of', 'Chernobyl']]],
  ['E.T. vs E.T', [['E.T', 'vs', 'E.T']]],
  ['Assassin’s Creed™', [["Assassin's", 'Creed']]],
  ['NieR:Automata™', [['NieR', 'Automata']]],
  ['Civilization IV®: Warlords', [['Civilization', 'IV', 'Warlords']]],
  ['Tokyo Re:Connect Prologue', [['Tokyo', 'Re:Connect', 'Prologue']]],
  ['Death end re;Quest 2', [['Death', 'end', 're;Quest', '2']]],
  ['Re:Re:Re:Respawn', [['Re:Re:Re:Respawn']]],
  ['Re: Gals Panic', [['Re', 'Gals', 'Panic']]],
  ['MORE:Fun', [['MORE', 'Fun']]],
  ['TOKYO GHOUL:re', [['TOKYO', 'GHOUL', 're']]],
  ['SPORT1 Live : Duel', [['SPORT1', 'Live', 'Duel']]],
  ['4:12 AM', [['4:12', 'AM']]],
  ['Memory 2:Prologue', [['Memory', '2', 'Prologue']]],
  ['Warhammer 40,000: Rogue Trader', [['Warhammer', '40,000', 'Rogue', 'Trader']]],
  ['Spurdo :D', [['Spurdo', ':D']]],
  ['Get Tilted! :)', [['Get', 'Tilted', ':)']]],
  ['Emily is Away <3', [['Emily', 'is', 'Away', '<3']]],
  ['Hearts <30 (Demo) :Dawn', [['Hearts'], ['30'], ['Demo'], ['Dawn']]],
  ['Papers, Please', [['Papers', 'Please']]],
  ['Ys VIII -Lacrimosa- of DANA', [['Ys', 'VIII'], ['Lacrimosa'], ['of', 'DANA']]],
  ['Dungeons & Dragons', [['Dungeons', '&', 'Dragons']]],
  ['Tool v2.0', [['Tool', 'v2.0']]],
  ['东方 Project', [['东方', 'Project']]],
  ['!!!', []],
];

const texts = (ngrams: string[][]) => ngrams.map((ngram) => ngram.join(' '));

test('lists n-grams within phrases', () => {
  expect(texts(ngramsOf(tokenizePhrases('Half-Life (Source)')))).toStrictEqual([
    'Half',
    'Half Life',
    'Life',
    'Source',
  ]);
});

test('lists the n-grams at the start and end of a name', () => {
  expect(texts(edgesOf(tokenizePhrases('Half-Life (Source)')))).toStrictEqual([
    '_START_ Half',
    'Source _END_',
    '_START_ Half Life',
  ]);
  expect(edgesOf(tokenizePhrases('!!!'))).toStrictEqual([]);
});

test.each(cases)('tokenizes %s', (name, expected) => {
  expect(tokenizePhrases(name)).toStrictEqual(expected);
});
