const { labelKey } = require('./scoring');

const grounds = [
  [['Dubai International Cricket Stadium', 'Dubai International Stadium', 'Dubai Sports City Cricket Stadium'], 25.04667, 55.21889, 'https://en.wikipedia.org/wiki/Dubai_International_Cricket_Stadium'],
  [['Sharjah Cricket Stadium', 'Sharjah Cricket Ground'], 25.33083, 55.42083, 'https://en.wikipedia.org/wiki/Sharjah_Cricket_Stadium'],
  [['Sheikh Zayed Cricket Stadium', 'Zayed Cricket Stadium', 'Sheikh Zayed Stadium'], 24.39639, 54.54056, 'https://en.wikipedia.org/wiki/Sheikh_Zayed_Cricket_Stadium'],
  [['Gymkhana Club Ground', 'Nairobi Gymkhana Club', 'Nairobi Gymkhana Club Ground'], -1.27, 36.82736, 'https://en.wikipedia.org/wiki/Gymkhana_Club_Ground'],
  [['Windsor Park, Roseau, Dominica', 'Windsor Park, Roseau'], 15.30194, -61.38417, 'https://sportscafe.in/cricket/stadiums/windsor-park-335'],
  [['Saxton Oval', 'Saxton Field'], -41.33095, 173.21284, 'https://mapcarta.com/W141591288'],
  [['Optus Stadium', 'Perth Stadium'], -31.95111, 115.88917, 'https://en.wikipedia.org/wiki/Perth_Stadium'],
  [['Rawalpindi Cricket Stadium'], 33.65139, 73.07611, 'https://en.wikipedia.org/wiki/Rawalpindi_Cricket_Stadium'],
  [['Tribhuvan University International Cricket Ground', 'TU International Cricket Ground', 'TU Cricket Ground'], 27.67806, 85.29056, 'https://en.wikipedia.org/wiki/Tribhuvan_University_International_Cricket_Ground'],
  [['Mulpani International Cricket Ground', 'Upper Mulpani Cricket Ground'], 27.71858, 85.39139, 'https://en.wikipedia.org/wiki/Mulpani_International_Cricket_Ground'],
  [['Al Amerat Cricket Ground (Ministry Turf 1)', 'Al Amerat Cricket Ground Oman Cricket (Ministry Turf 1)', 'Oman Cricket Academy Ground'], 23.48806, 58.49389, 'https://en.wikipedia.org/wiki/Oman_Cricket_Academy_Ground'],
  [['Wankhede Stadium'], 18.93889, 72.82583, 'https://en.wikipedia.org/wiki/Wankhede_Stadium'],
  [['Sydney Cricket Ground'], -33.89167, 151.22472, 'https://en.wikipedia.org/wiki/Sydney_Cricket_Ground'],
  [['Melbourne Cricket Ground'], -37.82, 144.98333, 'https://en.wikipedia.org/wiki/Melbourne_Cricket_Ground'],
];

const places = new Map(grounds.flatMap(([names, latitude, longitude, source]) => names.map(name =>
  [labelKey(name), { latitude, longitude, source, names }])));
places.set('gelephu international cricket ground', {
  latitude: 26.86, longitude: 90.4838, area: 'Gelephu', names: ['Gelephu International Cricket Ground'],
  source: 'https://service.unece.org/trade/locode/bt.htm',
});

function venueLocation(venue) {
  if (typeof venue !== 'string') return null;
  // Use known stadium names or explicit aliases. Some names (for example Windsor Park)
  // require the locality to distinguish them from other venues.
  const key = labelKey(venue);
  return places.get(key) || places.get(labelKey(venue.split(',')[0])) || null;
}

function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

module.exports = { venueLocation, validCoordinates };
