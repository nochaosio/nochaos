// PromQL silently ignores a `by (...)` label the series do not have: the
// chart looks right but is grouped by the other labels. This finds those
// labels so the explorer can say so. Pure, tested.

/** Labels named in every `by (...)` of a query, in order, without dups. */
export function groupLabels(query) {
  const out = [];
  for (const m of String(query || '').matchAll(/\bby\s*\(([^)]*)\)/gi)) {
    for (const l of m[1].split(',').map((x) => x.trim()).filter(Boolean)) if (!out.includes(l)) out.push(l);
  }
  return out;
}

/** `by` labels no result series carries (empty when there is no result). */
export function missingGroupLabels(query, result) {
  const series = (result || []).map((r) => r?.metric || {});
  if (series.length === 0) return [];
  return groupLabels(query).filter((l) => !series.some((m) => Object.prototype.hasOwnProperty.call(m, l)));
}
