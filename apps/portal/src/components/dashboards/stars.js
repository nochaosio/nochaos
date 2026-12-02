// Favorite dashboards: stored per person by the API (PUT/DELETE
// /api/dashboards/{id}/star). Where the server cannot keep them (an older
// API, or a shared read-only user) they stay in this browser.

import { api, ApiError } from '../../api.js';

const KEY = 'oop.dashboards.stars';

function local() {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); }
}

function saveLocal(set) {
  try { localStorage.setItem(KEY, JSON.stringify([...set])); } catch { /* private mode */ }
}

/** Whether a dashboard (list item or full board) is a favorite. */
export function isStarred(d) {
  return !!d?.starred || local().has(d?.id);
}

/** Stars or unstars a dashboard. */
export async function toggleStar(id, on) {
  const set = local();
  try {
    await api.starDashboard(id, on);
    set.delete(id);
  } catch (e) {
    if (!(e instanceof ApiError) || ![403, 404, 405].includes(e.status)) throw e;
    if (on) set.add(id); else set.delete(id);
  }
  saveLocal(set);
}
