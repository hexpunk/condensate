import { expect, test } from 'vitest';
import { fold, ngramsOf, normalizeQuery, tokenizePhrases } from '../web/tokenize.ts';

const cases: [string, string[][]][] = [
  ["Tom Clancy's Rainbow Six® Siege X", [['Tom', "Clancy's", 'Rainbow', 'Six', 'Siege', 'X']]],
  ['Half-Life 2: Episode Two', [['Half', 'Life', '2', 'Episode', 'Two']]],
  ['S.T.A.L.K.E.R.: Shadow of Chernobyl', [['S.T.A.L.K.E.R', 'Shadow', 'of', 'Chernobyl']]],
  ['E.T. vs E.T', [['E.T', 'vs', 'E.T']]],
  ['Assassin’s Creed™', [["Assassin's", 'Creed']]],
  ['Don´t Spill', [["Don't", 'Spill']]],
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
  ['INFECT½', [['INFECT½']]],
  ['Monkey Island 2½', [['Monkey', 'Island', '2½']]],
  ['东方 Project', [['东方', 'Project']]],
  // 々 repeats the character before it, so it's a word wherever it is, though the segmenter only
  // calls it one after another kanji.
  ['神々の', [['神', '々', 'の']]],
  ['人々', [['人々']]],
  ['々', [['々']]],
  ['A々', [['A', '々']]],
  ['々RPG', [['々', 'RPG']]],
  ['Re:々', [['Re', '々']]],
  ['!!!', []],
  ['✈️Velocity Wings✈️', [['Velocity', 'Wings']]],
  ['Road 96 🛣️', [['Road', '96']]],
  ['❤️', []],
  ['Count 1️⃣', [['Count', '1']]],
  ['Meme ¯ Supreme', [['Meme', 'Supreme']]],
  ['Touhou 〜 Unfinished', [['Touhou'], ['Unfinished']]],
  ['FRONT 《Alpha》', [['FRONT'], ['Alpha']]],
  ['Alpha 〈Beta〉 ⟨Gamma⟩', [['Alpha'], ['Beta'], ['Gamma']]],
  ['Guide ‐Planets', [['Guide'], ['Planets']]],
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
  ['EXPERİENCE', 'experience'],
  ['Masterpıece', 'masterpıece'],
  ['ΠΟΛΙΣ', 'πολις'],
])('folds %s to %s', (word, folded) => {
  expect(fold(word)).toBe(folded);
});

// Text with a ™ in it takes the slow path, which looks at each character, and ASCII text alone takes
// the fast one, so they should agree on every ASCII character.
test.each(Array.from({ length: 128 }, (_, code) => [code]))(
  'normalizeQuery treats character %i the same in ASCII text and in other text',
  (code) => {
    const text = `a${String.fromCharCode(code)}b`;
    expect(normalizeQuery(`™${text}`)).toBe(`™${normalizeQuery(text)}`);
  },
);
