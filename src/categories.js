// Kategorierna som spelarna kan rösta på. Nyckeln matchar filnamnet i questions/.
const CATEGORIES = [
  { key: 'musik', name: 'Musik', emoji: '🎵', color: '#e84393' },
  { key: 'historia', name: 'Historia', emoji: '🏛️', color: '#b9770e' },
  { key: 'vetenskap', name: 'Vetenskap', emoji: '🔬', color: '#0984e3' },
  { key: 'noje', name: 'Nöje', emoji: '🎬', color: '#6c5ce7' },
  { key: 'nyheter', name: 'Aktuella nyheter', emoji: '📰', color: '#636e72' },
  { key: 'logotyper', name: 'Företagslogotyper', emoji: '🏷️', color: '#00b894' },
  { key: 'kandisar', name: 'Kända personer', emoji: '⭐', color: '#fdcb6e' },
  { key: 'sport', name: 'Sport', emoji: '⚽', color: '#d63031' },
];

const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);

// Kategorierna i spelläget Musikquiz. Frågorna gäller artist, låttitel, andra låtar och land (aldrig årtal).
const MUSIC_CATEGORIES = [
  { key: 'musik-pop', name: 'Pop', emoji: '🎤', color: '#e84393' },
  { key: 'musik-hardrock', name: 'Hårdrock', emoji: '🤘', color: '#57606f' },
  // years: låtarna i kategorin är släppta inom dessa år (frågebanken testas mot det).
  { key: 'musik-70', name: '70-tal', emoji: '🕺', color: '#e17055', years: [1970, 1979] },
  { key: 'musik-80', name: '80-tal', emoji: '📼', color: '#6c5ce7', years: [1980, 1989] },
  { key: 'musik-90', name: '90-tal', emoji: '💿', color: '#0984e3', years: [1990, 1999] },
  { key: 'musik-00', name: '2000-tal', emoji: '📱', color: '#00b894', years: [2000, 2009] },
  { key: 'musik-nya', name: 'Nya superhits', emoji: '🔥', color: '#d63031', years: [2010, null] },
  { key: 'musik-gamla', name: 'Gamla superhits', emoji: '📻', color: '#b9770e', years: [null, 2009] },
];

const MODES = {
  fragesport: { key: 'fragesport', name: 'Frågesport', categories: CATEGORIES },
  musik: { key: 'musik', name: 'Musikquiz', categories: MUSIC_CATEGORIES },
};

const ALL_CATEGORIES = [...CATEGORIES, ...MUSIC_CATEGORIES];
const ALL_CATEGORY_KEYS = ALL_CATEGORIES.map((c) => c.key);

const categoryKeysFor = (mode) => (MODES[mode] || MODES.fragesport).categories.map((c) => c.key);
const isMusicCategory = (key) => key === 'musik' || key.startsWith('musik-');
const yearRangeFor = (key) => {
  const c = ALL_CATEGORIES.find((x) => x.key === key);
  return c && c.years ? c.years : [null, null];
};

// Svårighetsgrader för en fråga. "varierande" är bara ett val inför spelet.
const QUESTION_DIFFICULTIES = ['latt', 'medel', 'svar'];

const DIFFICULTIES = [
  { key: 'latt', name: 'Lätt' },
  { key: 'medel', name: 'Medel' },
  { key: 'svar', name: 'Svår' },
  { key: 'varierande', name: 'Varierande' },
];

const DIFFICULTY_KEYS = DIFFICULTIES.map((d) => d.key);

module.exports = {
  CATEGORIES,
  CATEGORY_KEYS,
  MUSIC_CATEGORIES,
  MODES,
  ALL_CATEGORIES,
  ALL_CATEGORY_KEYS,
  categoryKeysFor,
  isMusicCategory,
  yearRangeFor,
  QUESTION_DIFFICULTIES,
  DIFFICULTIES,
  DIFFICULTY_KEYS,
};
