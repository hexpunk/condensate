const IRREGULAR = [
  ['bad', 'worse', 'worst'],
  ['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being'],
  ['become', 'becomes', 'became', 'becoming'],
  ['break', 'breaks', 'broke', 'broken', 'breaking'],
  ['build', 'builds', 'built', 'building', 'buildings'],
  ['child', 'children'],
  ['come', 'comes', 'came', 'coming'],
  ['die', 'dies', 'died', 'dying'],
  ['do', 'does', 'did', 'done', 'doing'],
  ['drive', 'drives', 'drove', 'driven', 'driving'],
  ['elf', 'elves'],
  ['fall', 'falls', 'fell', 'fallen', 'falling'],
  ['fight', 'fights', 'fought', 'fighting'],
  ['find', 'finds', 'found', 'finding'],
  ['fly', 'flies', 'flew', 'flown', 'flying'],
  ['foot', 'feet'],
  ['forget', 'forgets', 'forgot', 'forgotten', 'forgetting'],
  ['get', 'gets', 'got', 'gotten', 'getting'],
  ['give', 'gives', 'gave', 'given', 'giving'],
  ['go', 'goes', 'went', 'gone', 'going'],
  ['good', 'goods', 'better', 'best'],
  ['have', 'has', 'had', 'having'],
  ['hide', 'hides', 'hid', 'hidden', 'hiding'],
  ['keep', 'keeps', 'kept', 'keeping'],
  ['knife', 'knives'],
  ['leave', 'leaves', 'left', 'leaving'],
  ['life', 'lives'],
  ['lose', 'loses', 'lost', 'losing'],
  ['make', 'makes', 'made', 'making'],
  ['man', 'men'],
  ['mouse', 'mice'],
  ['rise', 'rises', 'rose', 'risen', 'rising'],
  ['run', 'runs', 'ran', 'running'],
  ['see', 'sees', 'saw', 'seen', 'seeing'],
  ['shoot', 'shoots', 'shot', 'shooting'],
  ['sleep', 'sleeps', 'slept', 'sleeping'],
  ['steal', 'steals', 'stole', 'stolen', 'stealing'],
  ['take', 'takes', 'took', 'taken', 'taking'],
  ['tell', 'tells', 'told', 'telling'],
  ['thief', 'thieves'],
  ['tooth', 'teeth'],
  ['win', 'wins', 'won', 'winning'],
  ['wolf', 'wolves'],
  ['woman', 'women'],
  ['write', 'writes', 'wrote', 'written', 'writing'],
];
const IRREGULAR_BY_FORM = new Map(
  IRREGULAR.flatMap((forms) => forms.map((form) => [form, forms] as const)),
);

/** Only these get -er and -est. Otherwise a hunter would be a form of "hunt", and a forest of "for". */
const ADJECTIVES = new Set(
  `
    angry big black bold brave bright cheap close cold cool crazy creepy cruel cute dark deadly
    deep dirty dry dumb early easy evil fair fancy fast fat fierce fine fit funny grand great
    greedy green grim happy hard harsh heavy high holy hot huge hungry kind large late lazy little
    lonely long loud low lucky mad mean mighty nasty near new nice noble odd old pale poor pretty
    proud pure quick quiet rare rich sad safe scary sharp short sick silly simple slow small smart
    soft spooky steep strong stupid sunny sweet tall thick thin tiny tough true ugly
    unlucky warm weak weird wet white wide wild wise young
  `
    .trim()
    .split(/\s+/),
);

/** Words that look inflected but aren't. */
const BASE_WORDS = new Set([
  'during',
  'evening',
  'morning',
  'news',
  'nothing',
  'something',
  'anything',
  'everything',
  'wedding',
]);

function regularForms(lemma: string): string[] {
  const forms = [lemma];
  /** What -er and -est go on, as in happi-er, larg-er and bigg-er. */
  let comparative: string;
  if (/[^aeiou]y$/.test(lemma)) {
    const stem = lemma.slice(0, -1);
    forms.push(`${stem}ies`, `${stem}ied`, `${lemma}ing`);
    comparative = `${stem}i`;
  } else if (lemma.endsWith('e')) {
    // The e goes before -ing, except after another vowel: free-ing, canoe-ing, dye-ing, but l-ying.
    const ing = lemma.endsWith('ie')
      ? `${lemma.slice(0, -2)}ying`
      : /[eoy]e$/.test(lemma)
        ? `${lemma}ing`
        : `${lemma.slice(0, -1)}ing`;
    forms.push(`${lemma}s`, `${lemma}d`, ing);
    comparative = lemma.slice(0, -1);
  } else {
    forms.push(/(?:s|x|z|ch|sh|o)$/.test(lemma) ? `${lemma}es` : `${lemma}s`);
    if (lemma.endsWith('o')) {
      forms.push(`${lemma}s`);
    }
    const last = /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(lemma) ? lemma.slice(-1) : '';
    forms.push(`${lemma}${last}ed`, `${lemma}${last}ing`);
    comparative = `${lemma}${last}`;
  }
  if (ADJECTIVES.has(lemma)) {
    forms.push(`${comparative}er`, `${comparative}est`);
  }
  return forms;
}

function possibleLemmas(word: string): string[] {
  const stems: string[] = [];
  const add = (ending: string, ...replacements: string[]): void => {
    if (word.endsWith(ending)) {
      const stem = word.slice(0, -ending.length);
      stems.push(...replacements.map((replacement) => stem + replacement));
      if (/([^aeiou])\1$/.test(stem)) {
        stems.push(stem.slice(0, -1));
      }
    }
  };
  if (!BASE_WORDS.has(word)) {
    add('ies', 'y');
    add('ied', 'y');
    add('ying', 'ie');
    add('ing', '', 'e');
    add('ed', '', 'e');
    add('es', '', 'e');
    add('ier', 'y');
    add('iest', 'y');
    add('er', '', 'e');
    add('est', '', 'e');
    add('s', '');
  }
  return stems.filter(
    (stem) => stem.length >= 3 && /[aeiouy]/.test(stem) && regularForms(stem).includes(word),
  );
}

/**
 * Lists the English inflections of a word, in the word's own letter case.
 * `frequency` says how common a lower-case word is, and picks between possible base forms.
 */
export async function inflections(
  word: string,
  frequency: (word: string) => Promise<number>,
): Promise<string[]> {
  const lower = word.toLowerCase();
  let forms = IRREGULAR_BY_FORM.get(lower);
  if (!forms) {
    let best = lower;
    let bestFrequency = 0;
    const lemmas = possibleLemmas(lower);
    const counts = await Promise.all(lemmas.map(frequency));
    for (const [i, lemma] of lemmas.entries()) {
      const count = counts[i] ?? 0;
      if (count > bestFrequency) {
        best = lemma;
        bestFrequency = count;
      }
    }
    forms = regularForms(best);
  }
  return forms.map((form) => {
    if (word === lower) {
      return form;
    }
    if (word.length > 1 && word === word.toUpperCase()) {
      return form.toUpperCase();
    }
    // Keep the capitals of the part they share, as in NieR and iPhones. A capital can lower-case to
    // more than one character, as İ does, so the word is read a character at a time.
    let kept = '';
    let shared = 0;
    for (const char of word) {
      const low = char.toLowerCase();
      if (!form.startsWith(low, shared)) {
        break;
      }
      kept += char;
      shared += low.length;
    }
    if (shared > 0) {
      return kept + form.slice(shared);
    }
    return word.charAt(0) === lower.charAt(0) ? form : form.charAt(0).toUpperCase() + form.slice(1);
  });
}
