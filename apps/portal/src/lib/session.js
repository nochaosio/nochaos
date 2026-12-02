// Session bootstrap (/api/me). Only a 401 means "no session": a 5xx, a
// timeout or a network error during a deploy or a blip must not send a
// logged-in person to the login screen (issue #56). Those are retried.

/** True when the error means the session is gone (or never existed). */
export function isSignedOut(err) {
  return err?.status === 401;
}

/** Wait before retry number `attempt` (0-based): 1 s, 2 s, 4 s, 8 s, then 15 s. */
export function retryDelay(attempt) {
  return Math.min(1000 * 2 ** attempt, 15000);
}
