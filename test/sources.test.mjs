import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConditions, parseTickets, parseGoogleHotels, mapHotels, parseNwsGrids, summariseHotels, parseRedditResults, parseForecast } from '../scripts/lib/sources.mjs';
import { chainOf } from '../scripts/lib/chains.mjs';
import { miles } from '../scripts/lib/util.mjs';

const m = { lat: 44, lon: -74, newsMatch: '\\bgore\\b' };

test('reads the snow report', () => {
  const d = parseConditions(`<a>Lift Tickets</a> <b>Open</b> Surface: Packed Powder <i>Snow Report Last Updated: Dec 30</i>
    <p>3" new snow in 24 hr</p> 6-12" snow depth Base 6" 8 of 14 lifts open 20 of 108 runs open · 19% Snow history Last 7 days 14" Reported`);
  assert.deepEqual(d, { status: 'Open', reportDate: 'Dec 30', baseIn: [6, 12], lifts: [8, 14], trails: [20, 108], snow24In: 3, snow7dIn: 14, surface: 'Packed Powder' });
  assert.throws(() => parseConditions('<p>Just a moment...</p>'));
});

const page = (table) => `Season pass, adult $1,259 Listed prices in US$, per person. Age ${table} From the resort Provided by the resort, last updated Dec 10, 2026 Season passes Ages 30-69 $1,259`;
test('reads the three ticket table layouts, never the season pass', () => {
  const adult = (t) => { const { weekday, weekend } = parseTickets(page(t)).adult; return [weekday, weekend]; };
  assert.deepEqual(adult('Weekday Weekend 2 days Ages 4-6 $15 $15 $30 Ages 13-19 $82 $93 $158 $79/day Ages 20-64 $101 $114 $248 Ages 65-69 $82 $93 $130'), [101, 114]);
  assert.deepEqual(adult('1 day Child Ages 0-6 $25 Adult Ages 20-64 $144'), [144, 144]);
  assert.deepEqual(adult('Weekday Child Ages 7-12 $52 Adult Ages 20-64 $76 Senior Ages 65-69 $61'), [76, null]);
  assert.throws(() => parseTickets('Lift Tickets Season passes Ages 30-69 $1,259'));
});

test('weather service grids: sums snow by local day, leaves unforecast days empty', () => {
  const v = (time, value) => ({ validTime: `${time}/PT6H`, value });
  const grid = { properties: {
    snowfallAmount: { values: [v('2027-01-01T18:00:00+00:00', 25.4), v('2027-01-02T00:00:00+00:00', 25.4)] },
    maxTemperature: { values: [v('2027-01-01T12:00:00+00:00', 0), v('2027-01-02T12:00:00+00:00', 0)] },
    minTemperature: { values: [v('2027-01-01T10:00:00+00:00', -10)] }, windGust: { values: [v('2027-01-01T12:00:00+00:00', 16.09)] } } };
  const { days } = parseNwsGrids([grid, grid], 'America/New_York', '2027-01-01');
  assert.deepEqual(days.map((d) => [d.date, d.summitSnowIn, d.highF, d.lowF, d.gustMph]), [['2027-01-01', 2, 32, 14, 10], ['2027-01-02', null, 32, null, null]]);
});

test('maps hotel names to chains', () => {
  assert.equal(chainOf('Hampton Inn & Suites Lake Placid'), 'hilton');
  assert.equal(chainOf('Courtyard by Marriott Lake Placid'), 'marriott');
  assert.equal(chainOf('Holiday Inn Express Kingston'), 'ihg');
  assert.equal(chainOf('Hyatt Place Saratoga'), 'hyatt');
  assert.equal(chainOf('Mirror Lake Inn'), null);
  assert.equal(chainOf('St Regis Falls Scenic Campsite'), null);
});

test('hotels: closest, average and no double counting across sources', () => {
  const mapped = mapHotels([{ lat: 44.1, lon: -74, name: 'Hampton Inn', confidence: 1 }, { lat: 44.05, lon: -74, name: 'DoubleTree', confidence: 0.9 }, { lat: 44.01, lon: -74, name: 'Hilton', confidence: 0.5 }], m);
  const g = parseGoogleHotels({ properties: [
    { name: 'Hampton Inn & Suites', gps_coordinates: { latitude: 44.1005, longitude: -74 }, rate_per_night: { extracted_lowest: 200 } },
    { name: 'Hilton Garden Inn', gps_coordinates: { latitude: 44.2, longitude: -74 }, rate_per_night: { extracted_lowest: 300 } },
    { name: 'Hilton Far Away', gps_coordinates: { latitude: 46, longitude: -74 }, rate_per_night: { extracted_lowest: 900 } }] }, m);
  const [hyatt, hilton] = summariseHotels(mapped, g);
  assert.equal(hyatt.found, false);
  assert.equal(hilton.closest.name, 'DoubleTree');
  assert.equal(hilton.avgPrice, 250);
  assert.equal(hilton.hotels.length, 3);
});

test('reddit: only posts that name the mountain', () => {
  const r = (link, title) => ({ link, title, snippet: '' });
  const out = parseRedditResults({ organic_results: [
    r('https://www.reddit.com/r/icecoast/comments/1/x/', 'Gore today : r/icecoast'),
    r('https://www.reddit.com/r/icecoast/', 'Gore'), r('https://www.reddit.com/r/skiing/comments/2/y/', 'Stowe gear')] }, m);
  assert.deepEqual(out.map((x) => [x.from, x.title]), [['r/icecoast', 'Gore today']]);
});

test('forecast drops past days', () => {
  const daily = { time: ['2026-12-30', '2026-12-31'], snowfall_sum: [1, 2.04], rain_sum: [0, 0], temperature_2m_max: [30, 31], temperature_2m_min: [10, 11], wind_gusts_10m_max: [20, 21] };
  const { days } = parseForecast([{ daily }, { daily }], '2026-12-31');
  assert.deepEqual(days.map((d) => [d.date, d.summitSnowIn]), [['2026-12-31', 2]]);
});

test('distance', () => assert.ok(Math.abs(miles({ lat: 44, lon: -74 }, { lat: 45, lon: -74 }) - 69.1) < 0.2));
