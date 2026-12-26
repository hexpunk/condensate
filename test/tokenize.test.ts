import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tokenizePhrases } from '../web/tokenize.ts';

const cases: [string, string[][]][] = [
  ["Tom Clancy's Rainbow Six® Siege X", [['Tom', "Clancy's", 'Rainbow', 'Six', 'Siege', 'X']]],
  [
    'Half-Life 2: Episode Two',
    [
      ['Half', 'Life', '2'],
      ['Episode', 'Two'],
    ],
  ],
  ['S.T.A.L.K.E.R.: Shadow of Chernobyl', [['S.T.A.L.K.E.R'], ['Shadow', 'of', 'Chernobyl']]],
  ['E.T. vs E.T', [['E.T', 'vs', 'E.T']]],
  ['Assassin’s Creed™', [["Assassin's", 'Creed']]],
  ['NieR:Automata™', [['NieR'], ['Automata']]],
  [
    'Warhammer 40,000: Rogue Trader',
    [
      ['Warhammer', '40,000'],
      ['Rogue', 'Trader'],
    ],
  ],
  ['Papers, Please', [['Papers', 'Please']]],
  ['Ys VIII -Lacrimosa- of DANA', [['Ys', 'VIII'], ['Lacrimosa'], ['of', 'DANA']]],
  ['Dungeons & Dragons', [['Dungeons', '&', 'Dragons']]],
  ['Tool v2.0', [['Tool', 'v2.0']]],
  ['东方 Project', [['东方', 'Project']]],
  ['!!!', []],
];

for (const [name, expected] of cases) {
  test(`tokenizes ${name}`, () => {
    assert.deepEqual(tokenizePhrases(name), expected);
  });
}
