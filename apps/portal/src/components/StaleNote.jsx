import { ago } from '../format.js';

/** Shown while a page draws a kept answer (useAsync keep) and the fresh one loads. */
export default function StaleNote({ res }) {
  if (!res?.stale || !res.staleAt) return null;
  return <div className="stale-note" role="status"><span className="spinner" />Showing data from {ago(new Date(res.staleAt).toISOString())}, updating</div>;
}
