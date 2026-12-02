// Telemetry Flow (module flow, docs/flow.md): the lab the BFF proxies at
// /flow-lab/. The page embeds it and first asks its health endpoint, so a lab that
// is down or starting shows a clear message instead of a JSON error inside
// the frame.

/** Health endpoint of the lab, through the BFF. */
export const FLOW_HEALTH = '/flow-lab/api/health';

/** Frame source for a view: the canvas by default, or the tabbed panels. */
export function flowFrameSrc(view) {
  return view === 'panels' ? '/flow-lab/?view=panels' : '/flow-lab/canvas';
}

/**
 * What to show for the health answer (an HTTP status, or 0 when the request
 * failed): null when the lab is ready, otherwise a title and what to do.
 */
export function flowUnavailable(status) {
  if (status >= 200 && status < 300) return null;
  if (status === 404) {
    return { title: 'Telemetry flow is not turned on for this account', hint: 'Ask the account owner or write to us to turn it on.', retry: false };
  }
  if (status === 401) {
    return { title: 'Your session has ended', hint: 'Sign in again to open telemetry flow.', retry: false };
  }
  if (status === 503 || status === 502 || status === 504) {
    return { title: 'Telemetry flow is starting or unavailable', hint: 'The lab usually comes back within a minute. Try again shortly.', retry: true };
  }
  return { title: 'Telemetry flow could not be reached', hint: 'Check your connection and try again.', retry: true };
}
