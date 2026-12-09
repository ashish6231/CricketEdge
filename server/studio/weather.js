const { validCoordinates, venueLocation } = require('./venues');

const license = 'https://creativecommons.org/licenses/by/4.0/';
const source = { name: 'MET Norway Locationforecast', url: 'https://api.met.no/weatherapi/locationforecast/2.0/documentation', license };
const inflight = new Map();

function finite(value) {
  return Number.isFinite(value) ? value : null;
}

function estimateDewPoint(temp, humidity) {
  if (temp == null || humidity == null || humidity <= 0 || humidity > 100) return null;
  const gamma = Math.log(humidity / 100) + (17.625 * temp) / (243.04 + temp);
  return Math.round(243.04 * gamma / (17.625 - gamma) * 10) / 10;
}

async function loadForecast(prisma, key) {
  const cached = await prisma.studioWeather.findUnique({ where: { key } });
  if (cached && +cached.expiresAt > Date.now()) return cached;
  const [latitude, longitude] = key.split(',');
  const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/compact');
  url.search = new URLSearchParams({ lat: latitude, lon: longitude });
  const headers = { 'User-Agent': process.env.MET_USER_AGENT || 'CricEdgeStudio/1.0 https://www.cricedge.in' };
  if (cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
    const now = new Date();
    const expires = Date.parse(res.headers.get('expires') || '');
    const expiresAt = new Date(expires > +now ? expires : +now + 30 * 60 * 1000);
    if (res.status === 304 && cached) {
      return await prisma.studioWeather.update({ where: { key }, data: { expiresAt } });
    }
    if (!res.ok) return cached;
    const forecast = (await res.json()).properties?.timeseries;
    if (!Array.isArray(forecast) || !forecast.length) return cached;
    const data = { forecast, fetchedAt: now, expiresAt, lastModified: res.headers.get('last-modified') };
    return await prisma.studioWeather.upsert({ where: { key }, create: { key, ...data }, update: data });
  } catch {
    return cached;
  }
}

function forecastForTime(entries, time) {
  const index = entries.findLastIndex(entry => Date.parse(entry.time) <= time);
  const at = index >= 0 ? entries[index] : entries[0];
  if (!at?.data?.instant?.details) return null;
  const periodHours = at.data.next_1_hours ? 1 : at.data.next_6_hours ? 6 : 0;
  const from = Date.parse(at.time);
  if (from - time > 60 * 60 * 1000 || time - from >= (periodHours || 1) * 3600000) return null;
  return { at, periodHours, index: Math.max(0, index) };
}

async function weatherForFixture(prisma, fixture) {
  const unavailable = reason => ({ status: 'unavailable', reason, source });
  const location = venueLocation(fixture.venue);
  const { latitude: lat, longitude: lon } = validCoordinates(fixture.latitude, fixture.longitude) ? fixture : location || {};
  if (!validCoordinates(lat, lon)) return unavailable(fixture.venue ? 'Coordinates for this ground are pending verification.' : 'The fixture feed has not confirmed a venue yet.');
  const live = fixture.status === 'live';
  const now = Date.now();
  const target = live ? Math.max(+fixture.startAt, now) : +fixture.startAt;
  if (['cancelled', 'postponed', 'completed'].includes(fixture.status) || !Number.isFinite(target) || target < now - 60 * 60 * 1000 || target > now + 10 * 86_400_000) {
    return unavailable('The match is outside the forecast window.');
  }
  const key = lat.toFixed(4) + ',' + lon.toFixed(4);
  if (!inflight.has(key)) inflight.set(key, loadForecast(prisma, key).finally(() => inflight.delete(key)));
  const cache = await inflight.get(key);
  if (!cache || now - +cache.fetchedAt > 24 * 60 * 60 * 1000) return unavailable('No recent venue forecast is available.');
  const entries = cache.forecast;
  const slot = forecastForTime(entries, target);
  if (!slot) return unavailable('No forecast covers the relevant match time.');
  const { at, periodHours } = slot;
  const hourly = at.data.next_1_hours;
  const details = at.data.instant.details;
  const precipitation = hourly || at.data.next_6_hours;
  const matchingLocation = location && Math.abs(lat - location.latitude) < 0.0002 && Math.abs(lon - location.longitude) < 0.0002 ? location : null;
  const temperature = finite(details.air_temperature);
  const humidity = finite(details.relative_humidity);
  const reportedDew = finite(details.dew_point_temperature);
  const dewPoint = reportedDew ?? estimateDewPoint(temperature, humidity);
  return {
    status: +cache.expiresAt > Date.now() ? 'available' : 'stale',
    asOf: cache.fetchedAt.toISOString(), time: at.time, target: new Date(target).toISOString(), live, periodHours, temperature, humidity,
    wind: finite(details.wind_speed), cloud: finite(details.cloud_area_fraction),
    precipitation: finite(precipitation?.details?.precipitation_amount),
    dewPoint, estimatedDewPoint: reportedDew === null && dewPoint !== null,
    dewPossibility: temperature !== null && dewPoint !== null ? temperature - dewPoint <= 2 : null,
    venueSource: matchingLocation?.source || null, area: matchingLocation?.area || null,
    timeline: entries.slice(slot.index, slot.index + 6).flatMap(entry => {
      const next = entry.data.next_1_hours || entry.data.next_6_hours;
      const weather = entry.data.instant?.details;
      return weather ? [{ time: entry.time, temperature: finite(weather.air_temperature),
        precipitation: finite(next?.details?.precipitation_amount), periodHours: entry.data.next_1_hours ? 1 : next ? 6 : 0 }] : [];
    }),
    source,
  };
}

module.exports = { weatherForFixture, forecastForTime };
