const STORE = 'tracked-mountains';
const board = document.getElementById('board');
const picker = document.getElementById('picker');

/** Builds an element. Text from other sites only ever goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}
function link(url, text) {
  const ok = /^https:\/\//.test(url ?? '');
  return ok ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : text;
}
const muted = (...c) => el('p', { className: 'muted' }, ...c);
const money = (n) => (n == null ? '–' : `$${Math.round(n)}`);
const inches = (n) => (n == null ? '–' : `${n}"`);
const day = (iso, opts) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', opts);
const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function section(title, part, body) {
  return el('section', {}, el('h3', {}, title),
    part?.data ? body(part.data) : !part?.needsKey && el('p', {}, 'No data yet. The source could not be read.'),
    part?.needsKey && el('p', {}, part.error),
    part?.error && !part.needsKey && part.data && el('p', { className: 'stale' }, `Could not refresh. Showing data from ${when(part.fetchedAt)}.`));
}

function stats(pairs) {
  return el('dl', { className: 'stats' }, pairs.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', { className: 'big' }, v))));
}

function table(cls, heads, rows) {
  return el('table', { className: cls }, el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows));
}

function snow(d) {
  const base = d.baseIn && (d.baseIn[0] === d.baseIn[1] ? `${d.baseIn[0]}"` : `${d.baseIn[0]}–${d.baseIn[1]}"`);
  return [
    stats([
      ['Last 24 hours', inches(d.snow24In)], ['Last 7 days', inches(d.snow7dIn)], ['Base depth', base ?? '–'],
      ['Lifts open', d.lifts ? `${d.lifts[0]}/${d.lifts[1]}` : '–'], ['Trails open', d.trails ? `${d.trails[0]}/${d.trails[1]}` : '–'],
    ]),
    muted([d.status, d.surface].filter(Boolean).join(', '), '. ', link(d.source.url, d.source.name), d.reportDate && `, resort report of ${d.reportDate}`),
  ];
}

function forecast(d) {
  const known = d.days.filter((x) => x.summitSnowIn != null);
  const total = Math.round(known.reduce((s, x) => s + x.summitSnowIn, 0) * 10) / 10;
  const rain = d.days.some((x) => x.rainIn != null);
  const deg = (n) => (n == null ? '–' : `${n}°`);
  return [
    table('', ['Next 7 days', 'Summit snow', 'Base snow', rain && 'Rain', 'High / low', 'Gusts'].filter(Boolean), d.days.map((x) =>
      el('tr', { className: x.summitSnowIn >= 1 ? 'snowy' : '' },
        el('td', {}, day(x.date, { weekday: 'short', day: 'numeric' })), el('td', {}, inches(x.summitSnowIn)), el('td', {}, inches(x.baseSnowIn)),
        rain && el('td', {}, x.rainIn ? inches(x.rainIn) : '–'), el('td', {}, `${deg(x.highF)} / ${deg(x.lowF)}`), el('td', {}, x.gustMph ?? '–')))),
    muted(`${total}" expected at the summit over ${known.length} days. `, known.length < d.days.length && 'Snow amounts are not forecast further out. ',
      'High is at the base; low and gusts (mph) are at the summit. ', link(d.source.url, d.source.name)),
  ];
}

function tickets(d) {
  const { weekday, weekend } = d.adult;
  const others = d.ages.filter((a) => a.from !== d.adult.from).map((a) => `ages ${a.from}${a.to ? `–${a.to}` : '+'} ${money(a.weekday ?? a.weekend)}`);
  return [
    stats([['Adult weekday', money(weekday)], ['Adult weekend', money(weekend)]]),
    others.length > 0 && muted(`Other ages: ${others.join(', ')}.`),
    muted('List price', d.listed && ` as of ${d.listed}`, ' from ', link(d.source.url, d.source.name), '. ', link(d.buyUrl, 'See the price for your date')),
  ];
}

function hotels(d) {
  const range = d.prices && `${day(d.prices.checkIn, { month: 'short', day: 'numeric' })} to ${day(d.prices.checkOut, { month: 'short', day: 'numeric' })}`;
  return [
    table('hotels', ['Chain', 'Closest hotel', 'Miles', 'Avg night'], d.chains.map((c) => el('tr', {},
      el('td', {}, c.name),
      el('td', {}, c.closest ? ['Yes, ', link(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.closest.name)}%20${c.closest.lat}%2C${c.closest.lon}`, c.closest.name)] : 'No'),
      el('td', {}, c.closest ? c.closest.miles : '–'),
      el('td', {}, money(c.avgPrice))))),
    muted(`Within ${d.radiusMi} miles in a straight line; the drive is longer. `,
      range ? `Average nightly rate across each chain's hotels in range, ${range}. ` : 'Add SERPAPI_KEY to turn on prices. ', link(d.source.url, d.source.name)),
  ];
}

function news(d) {
  if (!d.items.length) return el('p', {}, 'No recent posts mention this mountain.');
  return el('ul', { className: 'feed' }, d.items.map((p) => el('li', {},
    p.title && el('div', {}, link(p.url, p.title)),
    p.text && el('p', {}, p.text),
    muted(p.title ? p.from : link(p.url, p.from), p.when && ` · ${/^\d{4}-/.test(p.when) ? when(p.when) : p.when}`))));
}

function mountain(m) {
  return el('article', {},
    el('header', {}, el('h2', {}, m.name),
      muted(`${m.place}. ${m.baseFt.toLocaleString()} to ${m.summitFt.toLocaleString()} ft`),
      (m.alerts?.data?.items ?? []).map((a) => el('p', { className: 'alert' }, link(m.alerts.data.source.url, a.event), a.ends && ` until ${when(a.ends)}`))),
    section('Snow report', m.conditions, snow),
    section('Forecast', m.forecast, forecast),
    section('Lift tickets', m.tickets, tickets),
    section('Hotels', m.hotels, hotels),
    section('Reddit and X', m.news, news));
}

function readChoice(all) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    if (Array.isArray(saved)) return new Set(saved);
  } catch { /* a blocked or damaged store means the default */ }
  return new Set(all);
}

try {
  const res = await fetch('data/latest.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(res.status);
  const data = await res.json();
  document.getElementById('updated').textContent = `Updated ${when(data.generatedAt)}`;
  const chosen = readChoice(data.mountains.map((m) => m.id));
  const render = () => {
    const shown = data.mountains.filter((m) => chosen.has(m.id));
    board.replaceChildren(...(shown.length ? shown.map(mountain) : [el('p', {}, 'Pick at least one mountain above.')]));
  };
  for (const m of data.mountains) {
    const input = el('input', { type: 'checkbox', checked: chosen.has(m.id) });
    input.addEventListener('change', () => {
      input.checked ? chosen.add(m.id) : chosen.delete(m.id);
      try { localStorage.setItem(STORE, JSON.stringify([...chosen])); } catch { /* the choice lasts until reload */ }
      render();
    });
    picker.append(el('label', {}, input, el('span', {}, m.name)));
  }
  render();
} catch (e) {
  console.error(e);
  board.replaceChildren(el('p', {}, 'The latest reports could not be loaded. Reload the page to try again.'));
}
