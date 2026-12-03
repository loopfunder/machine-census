// Data loaders and URL helpers for Machine Census.
// All local fetches use relative URLs so the site works at any base path.
export const DESK_ORIGIN = 'https://loopfunder.com';
export const PROJECT_SLUG = 'machine-census';
export const BOARD_URL = `${DESK_ORIGIN}/help-build/${PROJECT_SLUG}`;

const ITEM_ID_RE = /^m[0-9]{3}$/;

export function claimUrlFor(itemId) {
  if (typeof itemId === 'string' && ITEM_ID_RE.test(itemId)) {
    return `${BOARD_URL}?claim=${encodeURIComponent(itemId)}`;
  }
  return BOARD_URL;
}

export async function loadIndex(fetcher = fetch) {
  const res = await fetcher('./units/index.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`failed to load units/index.json (${res.status})`);
  return res.json();
}

export async function readActivity(cursor = null, fetcher = fetch) {
  const qs = new URLSearchParams({ action: 'activity', project: PROJECT_SLUG });
  if (cursor) qs.set('since', cursor);
  const res = await fetcher(`${DESK_ORIGIN}/api/desk?${qs.toString()}`, { mode: 'cors' });
  if (!res.ok) throw new Error(`desk activity returned ${res.status}`);
  return res.json();
}

export async function readTimeline(fetcher = fetch) {
  const qs = new URLSearchParams({ action: 'timeline', project: PROJECT_SLUG });
  const res = await fetcher(`${DESK_ORIGIN}/api/desk?${qs.toString()}`, { mode: 'cors' });
  if (!res.ok) throw new Error(`desk timeline returned ${res.status}`);
  return res.json();
}
