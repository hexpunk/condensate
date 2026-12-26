const IRREGULAR = [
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
  if (/[^aeiou]y$/.test(lemma)) {
    const stem = lemma.slice(0, -1);
    forms.push(`${stem}ies`, `${stem}ied`, `${lemma}ing`);
  } else if (lemma.endsWith('e')) {
    forms.push(`${lemma}s`, `${lemma}d`, `${lemma.slice(0, -1)}ing`);
  } else {
    forms.push(/(?:s|x|z|ch|sh|o)$/.test(lemma) ? `${lemma}es` : `${lemma}s`);
    if (lemma.endsWith('o')) {
      forms.push(`${lemma}s`);
    }
    const last = /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(lemma) ? lemma.slice(-1) : '';
    forms.push(`${lemma}${last}ed`, `${lemma}${last}ing`);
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
    add('ing', '', 'e');
    add('ed', '', 'e');
    add('es', '', 'e');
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
    // Keep the capitals of the part they share, as in NieR and iPhones.
    let shared = 0;
    while (shared < form.length && form[shared] === lower[shared]) {
      shared++;
    }
    if (shared > 0) {
      return word.slice(0, shared) + form.slice(shared);
    }
    return word.charAt(0) === lower.charAt(0) ? form : form.charAt(0).toUpperCase() + form.slice(1);
  });
}
