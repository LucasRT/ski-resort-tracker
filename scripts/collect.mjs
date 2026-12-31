// Refreshes site/data/latest.json. A source that fails keeps its last good data.
//   node scripts/collect.mjs           refresh what is out of date
//   node scripts/collect.mjs --force   refresh all free sources now, and paid ones if out of date
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import * as src from './lib/sources.mjs';

const OUT = new URL('../site/data/latest.json', import.meta.url);
const HOUR = 3600e3;

// How old each part may get. Hotels cost 4 SerpApi searches per mountain and news costs 1.
const PARTS = {
  conditions: 2 * HOUR, forecast: 2 * HOUR, alerts: 2 * HOUR,
  tickets: 20 * HOUR, news: 23 * HOUR, hotels: 6.5 * 24 * HOUR,
};

const force = process.argv.includes('--force');
const mountains = JSON.parse(await readFile(new URL('../config/mountains.json', import.meta.url), 'utf8'));
const previous = await readFile(OUT, 'utf8').then(JSON.parse).catch(() => ({ mountains: [] }));
const env = process.env;
const keys = [env.SERPAPI_KEY && 'serpapi', env.X_BEARER_TOKEN && 'x'].filter(Boolean).join('+');
const now = new Date().toISOString();
let failures = 0;
let successes = 0;

const result = [];
for (const m of mountains) {
  const old = previous.mountains.find((p) => p.id === m.id) ?? {};
  const entry = { id: m.id, name: m.name, place: m.place, lat: m.lat, lon: m.lon, baseFt: m.baseFt, summitFt: m.summitFt, ticketsUrl: m.ticketsUrl };
  for (const [part, maxAge] of Object.entries(PARTS)) {
    const last = old[part];
    const usesKeys = part === 'hotels' || part === 'news';
    const fresh = last?.fetchedAt && !last.error && Date.now() - Date.parse(last.fetchedAt) < maxAge && (!usesKeys || last.keys === keys);
    if (fresh && !(force && !usesKeys)) { entry[part] = last; successes++; continue; }
    try {
      entry[part] = { fetchedAt: now, data: await src[part](m, env), ...(usesKeys && { keys }) };
      successes++;
    } catch (e) {
      const needsKey = e instanceof src.NeedsKey;
      const why = e.name === 'TimeoutError' ? 'timed out' : e.cause?.code ?? e.message;
      entry[part] = { fetchedAt: last?.fetchedAt ?? null, data: last?.data ?? null, keys: last?.keys, error: why, needsKey };
      if (!needsKey) { failures++; console.error(`${m.id} ${part}: ${why}`); }
    }
  }
  result.push(entry);
}

await mkdir(new URL('.', OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify({ generatedAt: now, mountains: result }, null, 1)}\n`);
console.log(`${successes} parts current, ${failures} failed`);
if (!successes) process.exit(1);
