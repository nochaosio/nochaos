// The left menu in the member's own order (drag and drop, Alt+arrows).
// The saved order holds ids only: a page or group added later shows up at
// the end of its list, one removed is dropped. Pure, tested.

/** list sorted by the ids in order (by key), unknown ones after, in their own order. */
export function applyOrder(list, order, key) {
  if (!Array.isArray(order) || order.length === 0) return list;
  const pos = new Map(order.map((id, i) => [id, i]));
  return list
    .map((x, i) => [x, pos.has(key(x)) ? pos.get(key(x)) : order.length + i])
    .sort((a, b) => a[1] - b[1])
    .map(([x]) => x);
}

/** ids with the one at from moved to index to. */
export function moveId(ids, from, to) {
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return ids;
  const out = [...ids];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

/** Whether a saved order changes anything (for the Reset button). */
export function isCustom(order) {
  return !!order && ((order.groups?.length || 0) > 0 || Object.values(order.items || {}).some((l) => l?.length));
}
