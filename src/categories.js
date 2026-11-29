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
  QUESTION_DIFFICULTIES,
  DIFFICULTIES,
  DIFFICULTY_KEYS,
};
