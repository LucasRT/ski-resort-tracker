const UA = 'Mozilla/5.0 (compatible; personal-ski-tracker/1.0)';

export async function get(url, { headers = {}, as = 'json', ...rest } = {}) {
  const res = await fetch(url, {
    ...rest,
    headers: { 'user-agent': UA, ...headers },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    // Never include the URL query here: it can hold an API key, and errors are published.
    throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  }
  return as === 'json' ? res.json() : res.text();
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', ndash: '-', mdash: '-', rsquo: "'" };

/** HTML to plain text, one space between any two elements. */
export function toText(html) {
  return html
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/[\u2012-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function miles(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

export const round1 = (n) => Math.round(n * 10) / 10;

export function isoDate(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
