// Hotel names and map brand names that belong to each loyalty program.
export const CHAINS = {
  hyatt: { name: 'Hyatt', re: /\bhyatt\b|\bandaz\b|thompson hotel|alila\b|miraval|joie de vivre|\bdream hotel|caption by/i },
  hilton: { name: 'Hilton', re: /\bhilton\b|\bhampton (inn|by)|homewood suites|home2 suites|\bdoubletree\b|embassy suites|\btru by|curio collection|tapestry collection|waldorf astoria|\bconrad\b|canopy by|spark by|livsmart|\bgraduate\b.*hotel|tempo by/i },
  marriott: { name: 'Marriott', re: /\bmarriott\b|\bcourtyard\b(?! (motel|cottages))|fairfield (inn|by)|residence inn|springhill suites|towneplace|\bsheraton\b|\bwestin\b|\baloft\b|four points|autograph collection|tribute portfolio|ritz-carlton|\bthe st\.? regis\b|le m[eé]ridien|\bw hotel|delta hotels|renaissance .*hotel|\bac hotel|\bmoxy\b|element by|luxury collection|gaylord|city express by/i },
  ihg: { name: 'IHG', re: /\bihg\b|holiday inn|crowne plaza|intercontinental|staybridge|candlewood|hotel indigo|\bkimpton\b|even hotel|avid hotel|\bvoco\b|garner\b.*hotel|atwell suites|regent hotel/i },
};

// Left their chain, but maps still list the old name. Lake Placid's Crowne Plaza became the independent Grandview in December 2026.
const LEFT = /crowne plaza lake placid|grandview lake placid/i;

export function chainOf(...names) {
  const s = names.filter(Boolean).join(' | ');
  if (LEFT.test(s)) return null;
  return Object.keys(CHAINS).find((id) => CHAINS[id].re.test(s)) ?? null;
}

/** The matched wording, such as "hampton inn". Tells two neighbouring hotels of one chain apart. */
export const subBrand = (chain, ...names) => names.filter(Boolean).join(' | ').match(CHAINS[chain].re)[0].toLowerCase();
