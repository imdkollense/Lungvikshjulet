const fs = require('fs');
const path = require('path');
const { ALL_CATEGORY_KEYS, QUESTION_DIFFICULTIES, isMusicCategory } = require('./categories');

const QUESTIONS_DIR = path.join(__dirname, '..', 'questions');
const { logoExists } = require('./logos');

// Kontrollerar en fråga och returnerar en lista med fel (tom lista = ok).
function validateQuestion(category, q) {
  const errors = [];
  const where = `${category}/${q && q.id ? q.id : '?'}`;
  if (!q || typeof q !== 'object') return [`${where}: inte ett objekt`];
  if (typeof q.id !== 'string' || !q.id) errors.push(`${where}: saknar id`);
  if (!QUESTION_DIFFICULTIES.includes(q.difficulty)) {
    errors.push(`${where}: ogiltig svårighetsgrad "${q.difficulty}"`);
  }

  if (isMusicCategory(category)) {
    if (typeof q.song !== 'string' || !q.song) errors.push(`${where}: saknar song`);
    if (typeof q.artist !== 'string' || !q.artist) errors.push(`${where}: saknar artist`);
    if (!Number.isInteger(q.year) || q.year < 1900 || q.year > 2100) {
      errors.push(`${where}: ogiltigt år`);
    }
    if (q.spotifyId != null && typeof q.spotifyId !== 'string') {
      errors.push(`${where}: spotifyId måste vara text`);
    }
  } else {
    if (q.person != null) {
      if (typeof q.person !== 'string' || !q.person) errors.push(`${where}: person måste vara en Wikipedia-titel`);
    } else if (q.logo != null) {
      if (!logoExists(q.logo)) errors.push(`${where}: logotypen "${q.logo}" finns inte`);
    } else if (typeof q.question !== 'string' || !q.question) {
      errors.push(`${where}: saknar question`);
    }
    if (!Array.isArray(q.options) || q.options.length !== 4) {
      errors.push(`${where}: måste ha exakt fyra svarsalternativ`);
    } else {
      if (q.options.some((o) => typeof o !== 'string' || !o)) {
        errors.push(`${where}: tomt svarsalternativ`);
      }
      if (new Set(q.options).size !== 4) errors.push(`${where}: dubbla svarsalternativ`);
    }
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) {
      errors.push(`${where}: answer måste vara 0–3`);
    }
  }
  return errors;
}

// Läser alla frågefiler. Kastar ett fel om något är trasigt, så att servern inte startar med dåliga frågor.
function loadQuestions(dir = QUESTIONS_DIR) {
  const bank = {};
  const errors = [];
  for (const category of ALL_CATEGORY_KEYS) {
    const file = path.join(dir, `${category}.json`);
    if (!fs.existsSync(file)) {
      errors.push(`${category}: filen ${file} saknas`);
      bank[category] = [];
      continue;
    }
    let list;
    try {
      list = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      errors.push(`${category}: kunde inte läsa JSON (${err.message})`);
      bank[category] = [];
      continue;
    }
    if (!Array.isArray(list)) {
      errors.push(`${category}: filen måste innehålla en lista`);
      list = [];
    }
    const ids = new Set();
    for (const q of list) {
      errors.push(...validateQuestion(category, q));
      if (q && q.id) {
        if (ids.has(q.id)) errors.push(`${category}/${q.id}: id används flera gånger`);
        ids.add(q.id);
      }
    }
    if (list.length === 0) errors.push(`${category}: inga frågor`);
    bank[category] = list;
  }
  if (errors.length) {
    const err = new Error(`Fel i frågebanken:\n  ${errors.join('\n  ')}`);
    err.details = errors;
    throw err;
  }
  return bank;
}

module.exports = { loadQuestions, validateQuestion, QUESTIONS_DIR };
