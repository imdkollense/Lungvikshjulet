// Vilket land artisterna i musikfrågorna kommer från (questions/artistland.json).
// Nyckeln är huvudartisten med små bokstäver, samma som Game.mainArtist ger.
// Artister där svaret går att diskutera (t.ex. född i ett land men verksam i ett annat) är utelämnade
// med flit, så att landsfrågan bara ställs när svaret är säkert.
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'questions', 'artistland.json');

function loadArtistCountries(file = FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Länder som felaktiga alternativ väljs bland, så att de alltid känns rimliga.
const COMMON_COUNTRIES = ['USA', 'Storbritannien', 'Sverige', 'Kanada', 'Australien', 'Irland', 'Tyskland', 'Frankrike', 'Italien', 'Norge', 'Danmark', 'Nederländerna'];

module.exports = { loadArtistCountries, COMMON_COUNTRIES };
