import { get, toText, miles, round1, isoDate, addDays } from './util.mjs';
import { readFileSync } from 'node:fs';
import { CHAINS, chainOf, subBrand } from './chains.mjs';

export const HOTEL_RADIUS_MI = 45;
const HOTELS = JSON.parse(readFileSync(new URL('../../config/hotels.json', import.meta.url), 'utf8'));
const num = (s) => (s == null ? null : Number(String(s).replace(/,/g, '')));

/* ---------- Snow report: OnTheSnow, which gets it from the resort ---------- */

export function parseConditions(html) {
  const t = toText(html);
  const pair = (re) => t.match(re)?.slice(1, 3).map(num) ?? null;
  const lifts = pair(/(\d+) of (\d+) lifts open/i);
  const trails = pair(/(\d+) of (\d+) runs open/i);
  const depth = t.match(/(\d+)(?:-(\d+))?" snow depth/i);
  if (!lifts && !trails && !depth) throw new Error('snow report layout not recognised');
  return {
    status: t.match(/Lift Tickets (Open|Closed|Temporarily Closed)\b/i)?.[1] ?? null,
    reportDate: t.match(/Snow Report Last Updated: (\w{3} \d{1,2})/)?.[1] ?? null,
    baseIn: depth ? [num(depth[1]), num(depth[2] ?? depth[1])] : null,
    lifts, trails,
    snow24In: num(t.match(/(\d+(?:\.\d+)?)" new snow in 24 hr/i)?.[1]),
    snow7dIn: num(t.match(/Last 7 days (\d+(?:\.\d+)?)"/i)?.[1]),
    surface: t.match(/Surface: ([A-Z][a-z]+(?: [A-Z][a-z]+)*?)(?= Updated| Snow Report| \d|$)/)?.[1] ?? null,
  };
}

export async function conditions(m) {
  const url = `https://www.onthesnow.com/${m.onTheSnow}/skireport`;
  return { ...parseConditions(await get(url, { as: 'text' })), source: { name: 'OnTheSnow', url } };
}

/* ---------- Forecast: Open-Meteo, for the base and the summit ---------- */

export function parseForecast([base, summit], today) {
  const days = base.daily.time.map((date, i) => ({
    date,
    baseSnowIn: round1(base.daily.snowfall_sum[i] ?? 0),
    summitSnowIn: round1(summit.daily.snowfall_sum[i] ?? 0),
    rainIn: round1(base.daily.rain_sum[i] ?? 0),
    highF: Math.round(base.daily.temperature_2m_max[i]),
    lowF: Math.round(summit.daily.temperature_2m_min[i]),
    gustMph: Math.round(summit.daily.wind_gusts_10m_max[i]),
  }));
  return { days: days.filter((d) => d.date >= today).slice(0, 7) };
}

async function openMeteo(m) {
  const q = new URLSearchParams({
    latitude: `${m.lat},${m.summitLat}`, longitude: `${m.lon},${m.summitLon}`,
    elevation: `${Math.round(m.baseFt * 0.3048)},${Math.round(m.summitFt * 0.3048)}`,
    daily: 'snowfall_sum,rain_sum,temperature_2m_max,temperature_2m_min,wind_gusts_10m_max',
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch',
    timezone: m.timezone, forecast_days: '7',
  });
  const raw = await get(`https://api.open-meteo.com/v1/forecast?${q}`);
  return { ...parseForecast(raw, isoDate(new Date(), m.timezone)), source: { name: 'Open-Meteo', url: 'https://open-meteo.com/' } };
}

/** National Weather Service grids. They forecast snow amounts for about 3 days only, so later days are null. */
export function parseNwsGrids([base, summit], timeZone, today) {
  const byDay = (series, pick) => {
    const out = {};
    for (const { validTime, value } of series.values) {
      if (value == null) continue;
      const date = isoDate(new Date(validTime.split('/')[0]), timeZone);
      out[date] = date in out ? pick(out[date], value) : value;
    }
    return out;
  };
  const sum = (a, b) => a + b;
  const inch = (mm) => (mm == null ? null : round1(mm / 25.4));
  const f = (c) => (c == null ? null : Math.round(c * 1.8 + 32));
  const p = base.properties, s = summit.properties;
  const baseSnow = byDay(p.snowfallAmount, sum), summitSnow = byDay(s.snowfallAmount, sum);
  const high = byDay(p.maxTemperature, Math.max), low = byDay(s.minTemperature, Math.min), gust = byDay(s.windGust, Math.max);
  return {
    days: Array.from({ length: 7 }, (_, i) => addDays(today, i)).filter((d) => d in high || d in low).map((date) => ({
      date, baseSnowIn: inch(baseSnow[date]), summitSnowIn: inch(summitSnow[date]), rainIn: null,
      highF: f(high[date]), lowF: f(low[date]), gustMph: gust[date] == null ? null : Math.round(gust[date] / 1.609),
    })),
  };
}

async function weatherService(m) {
  const grids = await Promise.all([[m.lat, m.lon], [m.summitLat, m.summitLon]].map(async ([lat, lon]) => {
    const point = await get(`https://api.weather.gov/points/${lat},${lon}`);
    return get(point.properties.forecastGridData);
  }));
  return { ...parseNwsGrids(grids, m.timezone, isoDate(new Date(), m.timezone)), source: { name: 'National Weather Service', url: nwsPage(m) } };
}

/** Open-Meteo limits free use per IP address, and GitHub's machines share theirs, so it can refuse. */
export async function forecast(m) {
  try { return await openMeteo(m); } catch { return weatherService(m); }
}

const nwsPage = (m) => `https://forecast.weather.gov/MapClick.php?lat=${m.lat}&lon=${m.lon}`;

export async function alerts(m) {
  const raw = await get(`https://api.weather.gov/alerts/active?point=${m.lat},${m.lon}`);
  return {
    items: raw.features.map(({ properties: p }) => ({ event: p.event, headline: p.headline, ends: p.ends ?? p.expires })),
    source: { name: 'National Weather Service', url: nwsPage(m) },
  };
}

/* ---------- Lift tickets ---------- */

export function parseTickets(html) {
  const t = toText(html);
  // Only the day ticket table: season pass prices follow it in the same format.
  const block = t.match(/Listed prices in US\$, per person\. Age (.*?)(?:From the resort|Season passes)/)?.[1];
  const single = /^1 day\b/i.test(block ?? '');
  const weekend = /^(?:Weekday )?Weekend\b/i.test(block ?? '');
  const price = (s) => (s && s !== '-' ? num(s.slice(1)) : null);
  const ages = [...(block ?? '').matchAll(/Ages (\d+)(?:-(\d+)|\+)? (\$[\d,.]+|-)(?: (\$[\d,.]+|-))?/g)].map(([, from, to, a, b]) => ({
    from: +from, to: to ? +to : null, weekday: price(a), weekend: single ? price(a) : weekend ? price(b) : null,
  }));
  const adult = ages.find((x) => x.from <= 30 && (x.to ?? 200) >= 30);
  if (!adult?.weekday && !adult?.weekend) throw new Error('ticket price layout not recognised');
  return { adult, ages, listed: t.match(/Provided by the resort, last updated (\w{3} \d{1,2}, \d{4})/)?.[1] ?? null };
}

export async function tickets(m) {
  const url = `https://www.onthesnow.com/${m.onTheSnow}/lift-tickets`;
  return { ...parseTickets(await get(url, { as: 'text' })), source: { name: 'OnTheSnow', url }, buyUrl: m.ticketsUrl };
}

/* ---------- Hotels: locations from Overture Maps, prices from Google Hotels ---------- */

/** Low-confidence places with no brand attached are mostly closed or renamed hotels. */
export function mapHotels(places, m) {
  return places.flatMap((p) => {
    const chain = chainOf(p.name, p.brand);
    if (!chain || (p.confidence < 0.75 && !p.brand)) return [];
    return [{ chain, name: p.name, brand: p.brand, lat: p.lat, lon: p.lon, miles: round1(miles(m, p)), price: null }];
  });
}

export function parseGoogleHotels(raw, m) {
  return (raw.properties ?? []).flatMap((h) => {
    const chain = chainOf(h.name);
    const g = h.gps_coordinates;
    if (!chain || !g) return [];
    const p = { lat: g.latitude, lon: g.longitude };
    return [{ chain, name: h.name, ...p, miles: round1(miles(m, p)), price: h.rate_per_night?.extracted_lowest ?? null }];
  });
}

/** One entry per chain. A hotel can be listed twice, a few hundred yards apart, so near twins are merged. */
export function summariseHotels(mapped, google) {
  const all = [];
  const longestFirst = [...mapped].sort((a, b) => b.name.length - a.name.length);
  for (const h of [...google, ...longestFirst]) {
    const twin = (g) => {
      if (g.chain !== h.chain || miles(g, h) > 0.25) return false;
      const a = subBrand(g.chain, g.name, g.brand), b = subBrand(h.chain, h.name, h.brand);
      return a === b || [a, b].includes(h.chain); // "Hilton" alone is a vague listing of its neighbour
    };
    if (h.miles <= HOTEL_RADIUS_MI && !all.some(twin)) all.push(h);
  }
  return Object.entries(CHAINS).map(([id, { name }]) => {
    const hotels = all.filter((h) => h.chain === id).sort((a, b) => a.miles - b.miles);
    const priced = hotels.filter((h) => h.price != null);
    return {
      id, name, found: hotels.length > 0,
      closest: hotels[0] ?? null,
      avgPrice: priced.length ? Math.round(priced.reduce((s, h) => s + h.price, 0) / priced.length) : null,
      pricedCount: priced.length,
      hotels: hotels.slice(0, 6),
    };
  });
}

export async function hotels(m, env) {
  const mapped = mapHotels(HOTELS.mountains[m.id] ?? [], m);
  const google = [];
  const checkIn = addDays(isoDate(new Date(), m.timezone), 7);
  const checkOut = addDays(checkIn, 7);
  if (env.SERPAPI_KEY) {
    for (const { name } of Object.values(CHAINS)) {
      const q = new URLSearchParams({
        engine: 'google_hotels', q: `${name} hotels near ${m.town}`, check_in_date: checkIn, check_out_date: checkOut,
        adults: '2', currency: 'USD', gl: 'us', hl: 'en', api_key: env.SERPAPI_KEY,
      });
      google.push(...parseGoogleHotels(await get(`https://serpapi.com/search.json?${q}`), m));
    }
  }
  const unique = [...new Map(google.map((h) => [h.name, h])).values()];
  return {
    chains: summariseHotels(mapped, unique), radiusMi: HOTEL_RADIUS_MI,
    prices: env.SERPAPI_KEY ? { checkIn, checkOut } : null,
    source: { name: env.SERPAPI_KEY ? 'Google Hotels and Overture Maps' : 'Overture Maps', url: 'https://overturemaps.org/' },
  };
}

/* ---------- News: Reddit posts through Google, X posts through its API ---------- */

export function parseRedditResults(raw, m) {
  const re = new RegExp(m.newsMatch, 'i');
  return (raw.organic_results ?? [])
    .filter((r) => /^https:\/\/(www\.|old\.)?reddit\.com\/r\/[^/]+\/comments\//.test(r.link) && re.test(`${r.title} ${r.snippet}`))
    .map((r) => ({
      from: `r/${r.link.match(/\/r\/([^/]+)/)[1]}`, title: r.title.replace(/\s*[:|-]\s*(r\/\w+|Reddit).*$/i, ''),
      text: r.snippet ?? '', url: r.link, when: r.date ?? null,
    }));
}

export function parseXResults(raw) {
  const users = new Map((raw.includes?.users ?? []).map((u) => [u.id, u.username]));
  return (raw.data ?? []).map((p) => ({
    from: `@${users.get(p.author_id) ?? 'unknown'}`, title: null, text: p.text,
    url: `https://x.com/i/web/status/${p.id}`, when: p.created_at,
  }));
}

export async function news(m, env) {
  if (!env.SERPAPI_KEY && !env.X_BEARER_TOKEN) throw new NeedsKey('Add SERPAPI_KEY (Reddit) or X_BEARER_TOKEN (X) to turn on the feed.');
  const items = [];
  if (env.SERPAPI_KEY) {
    const q = new URLSearchParams({ engine: 'google', q: `site:reddit.com ${m.newsQuery}`, tbs: 'qdr:m', gl: 'us', hl: 'en', api_key: env.SERPAPI_KEY });
    items.push(...parseRedditResults(await get(`https://serpapi.com/search.json?${q}`), m).slice(0, 8));
  }
  if (env.X_BEARER_TOKEN) {
    const q = new URLSearchParams({
      query: `${m.newsQuery} -is:retweet lang:en`, max_results: '10',
      'tweet.fields': 'created_at,author_id', expansions: 'author_id', 'user.fields': 'username',
    });
    items.push(...parseXResults(await get(`https://api.x.com/2/tweets/search/recent?${q}`, { headers: { authorization: `Bearer ${env.X_BEARER_TOKEN}` } })));
  }
  return { items };
}

export class NeedsKey extends Error {}
