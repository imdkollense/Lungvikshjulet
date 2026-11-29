// Logotyper från Simple Icons (CC0). Varje logga ritas i sin egen färg.
const simpleIcons = require('simple-icons');

function findIcon(slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9]+$/.test(slug)) return null;
  return simpleIcons[`si${slug.charAt(0).toUpperCase()}${slug.slice(1)}`] || null;
}

const logoExists = (slug) => Boolean(findIcon(slug));

function logoSvg(slug) {
  const icon = findIcon(slug);
  if (!icon) return null;
  // Ingen <title>, så att företagsnamnet inte syns om man håller musen över bilden.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#${icon.hex}" d="${icon.path}"/></svg>`;
}

module.exports = { logoExists, logoSvg };
