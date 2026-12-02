// Formulas between the queries of a panel (A / B * 100), computed in the
// browser on the series the queries answered. Pure, tested in formula.test.js.

/** Parses a formula into a tree; throws an Error with a short message. */
export function parseFormula(text = '') {
  const s = String(text);
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i += 1; };
  const expr = () => {
    let left = term();
    for (;;) {
      ws();
      const c = s[i];
      if (c !== '+' && c !== '-') return left;
      i += 1;
      left = { op: c, a: left, b: term() };
    }
  };
  const term = () => {
    let left = unary();
    for (;;) {
      ws();
      const c = s[i];
      if (c !== '*' && c !== '/') return left;
      i += 1;
      left = { op: c, a: left, b: unary() };
    }
  };
  const unary = () => {
    ws();
    if (s[i] === '-') { i += 1; return { op: 'neg', a: unary() }; }
    return atom();
  };
  const atom = () => {
    ws();
    const c = s[i];
    if (c === '(') {
      i += 1;
      const e = expr();
      ws();
      if (s[i] !== ')') throw new Error('missing )');
      i += 1;
      return e;
    }
    const n = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (n) { i += n[0].length; return { num: Number(n[0]) }; }
    if (c && /[A-Z]/.test(c)) { i += 1; return { ref: c }; }
    throw new Error(c ? `unexpected "${c}" at ${i + 1}` : 'the formula ends too early');
  };
  const tree = expr();
  ws();
  if (i < s.length) throw new Error(`unexpected "${s[i]}" at ${i + 1}`);
  return tree;
}

/** Query letters a formula uses. */
export function formulaRefs(tree, out = new Set()) {
  if (!tree) return out;
  if (tree.ref) out.add(tree.ref);
  formulaRefs(tree.a, out);
  formulaRefs(tree.b, out);
  return out;
}

/** Value of a tree with the letters' values; null when any is missing or on division by zero. */
export function evalTree(tree, vals) {
  if ('num' in tree) return tree.num;
  if (tree.ref) return Number.isFinite(vals[tree.ref]) ? vals[tree.ref] : null;
  const a = evalTree(tree.a, vals);
  if (a === null) return null;
  if (tree.op === 'neg') return -a;
  const b = evalTree(tree.b, vals);
  if (b === null) return null;
  switch (tree.op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    default: return b === 0 ? null : a / b;
  }
}

/** Checks a formula against the letters of the panel; returns an error text or ''. */
export function formulaError(text, refs = []) {
  if (!String(text).trim()) return '';
  try {
    const used = formulaRefs(parseFormula(text));
    const missing = [...used].filter((r) => !refs.includes(r));
    if (missing.length) return `no query ${missing.join(', ')}`;
    if (!used.size) return 'use at least one query letter';
    return '';
  } catch (e) {
    return e.message;
  }
}

/**
 * Series of a formula over the series of each query (inputs: {A: [series]}).
 * Series are paired by name; a query with a single series is used with every
 * series of the others (A / B where B is a total). Points are paired by time.
 */
export function evalFormula(text, inputs = {}, name = '') {
  const tree = parseFormula(text);
  const refs = [...formulaRefs(tree)];
  if (refs.some((r) => !inputs[r] || inputs[r].length === 0)) return [];
  const multi = refs.find((r) => inputs[r].length > 1);
  const keys = multi ? inputs[multi].map((s) => s.name) : [null];
  const out = [];
  for (const key of keys) {
    const pick = {};
    let ok = true;
    for (const r of refs) {
      const list = inputs[r];
      const s = list.length === 1 ? list[0] : list.find((x) => x.name === key);
      if (!s) { ok = false; break; }
      pick[r] = new Map(s.points.map(([t, v]) => [t, v]));
    }
    if (!ok) continue;
    const times = [...pick[refs[0]].keys()].sort((a, b) => a - b);
    const points = [];
    for (const t of times) {
      const vals = {};
      for (const r of refs) vals[r] = pick[r].get(t);
      const v = evalTree(tree, vals);
      if (v !== null && Number.isFinite(v)) points.push([t, v]);
    }
    const base = key ?? (name || String(text).trim());
    out.push({ name: key !== null && name ? `${key} ${name}` : base, labels: multi ? inputs[multi].find((s) => s.name === key)?.labels : undefined, points });
  }
  return out;
}
