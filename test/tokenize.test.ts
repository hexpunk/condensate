import { expect, test } from 'vitest';
import { fold, ngramsOf, normalizeQuery, tokenizePhrases, unspacedRuns } from '../web/tokenize.ts';

const cases: [string, string[][]][] = [
  ["Tom Clancy's Rainbow Six® Siege X", [['Tom', "Clancy's", 'Rainbow', 'Six', 'Siege', 'X']]],
  ['Half-Life 2: Episode Two', [['Half', 'Life', '2', 'Episode', 'Two']]],
  ['S.T.A.L.K.E.R.: Shadow of Chernobyl', [['S.T.A.L.K.E.R', 'Shadow', 'of', 'Chernobyl']]],
  ['Assassin’s Creed™', [["Assassin's", 'Creed']]],
  ['Don´t Spill', [["Don't", 'Spill']]],
  ['NieR:Automata™', [['NieR', 'Automata']]],
  ['Tokyo Re:Connect Prologue', [['Tokyo', 'Re:Connect', 'Prologue']]],
  ['Death end re;Quest 2', [['Death', 'end', 're;Quest', '2']]],
  ['Re:Re:Re:Respawn', [['Re:Re:Re:Respawn']]],
  ['Re: Gals Panic', [['Re', 'Gals', 'Panic']]],
  ['MORE:Fun', [['MORE', 'Fun']]],
  ['Memory 2:Prologue', [['Memory', '2', 'Prologue']]],
  ['Warhammer 40,000: Rogue Trader', [['Warhammer', '40,000', 'Rogue', 'Trader']]],
  ['Get Tilted! :)', [['Get', 'Tilted', ':)']]],
  ['Emily is Away <3', [['Emily', 'is', 'Away', '<3']]],
  ['Hearts <30 (Demo) :Dawn', [['Hearts'], ['30'], ['Demo'], ['Dawn']]],
  ['Papers, Please', [['Papers', 'Please']]],
  ['Ys VIII -Lacrimosa- of DANA', [['Ys', 'VIII'], ['Lacrimosa'], ['of', 'DANA']]],
  ['Dungeons & Dragons', [['Dungeons', '&', 'Dragons']]],
  ['Monkey Island 2½', [['Monkey', 'Island', '2½']]],
  ['东方 Project', [['东方', 'Project']]],
  // 々 repeats the character before it, so it's a word wherever it is, though the segmenter only
  // calls it one after another kanji.
  ['神々の', [['神', '々', 'の']]],
  ['々', [['々']]],
  ['A々', [['A', '々']]],
  ['!!!', []],
  ['✈️Velocity Wings✈️', [['Velocity', 'Wings']]],
  ['Count 1️⃣', [['Count', '1']]],
  ['Meme ¯ Supreme', [['Meme', 'Supreme']]],
  ['Alpha 〈Beta〉 ⟨Gamma⟩', [['Alpha'], ['Beta'], ['Gamma']]],
];

const texts = (ngrams: string[][]) => ngrams.map((ngram) => ngram.join(' '));

test('lists n-grams within phrases, and at the start and end of a name', () => {
  expect(texts(ngramsOf(tokenizePhrases('Half-Life (Source)')))).toStrictEqual([
    'Half',
    'Half Life',
    'Life',
    'Source',
    '_START_ Half',
    'Source _END_',
    '_START_ Half Life',
  ]);
  expect(ngramsOf(tokenizePhrases('!!!'))).toStrictEqual([]);
});

test.each(cases)('tokenizes %s', (name, expected) => {
  expect(tokenizePhrases(name)).toStrictEqual(expected);
});

test.each([
  ['İnvasion', 'invasion'],
  ['Masterpıece', 'masterpıece'],
  ['ΠΟΛΙΣ', 'πολις'],
])('folds %s to %s', (word, folded) => {
  expect(fold(word)).toBe(folded);
});

// Text with a ™ in it takes the slow path, which looks at each character, and ASCII text alone takes
// the fast one, so they should agree on every ASCII character.
test('normalizeQuery treats each ASCII character the same in ASCII text and in other text', () => {
  const texts = Array.from({ length: 128 }, (_, code) => `a${String.fromCharCode(code)}b`);
  expect(texts.map((text) => normalizeQuery(`™${text}`))).toStrictEqual(
    texts.map((text) => `™${normalizeQuery(text)}`),
  );
});

test('finds the runs of unspaced scripts, and splits them as told', () => {
  expect(unspacedRuns('東京 Game・カニマン2')).toStrictEqual(['東京', 'カニマン2']);
  const segments = new Map([['ビタミンガール', ['ビタミン', 'ガール']]]);
  expect(tokenizePhrases('ビタミンガール Online', segments)).toStrictEqual([
    ['ビタミン', 'ガール', 'Online'],
  ]);
});
