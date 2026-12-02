package alerts

import "time"

type State string

const (
	OK      State = "ok"
	Pending State = "pending"
	Firing  State = "firing"
	NoData  State = "nodata"
	Error   State = "error"
)

// Status is the persisted state of one rule.
type Status struct {
	State    State     `json:"state"`
	Since    time.Time `json:"since"`
	Value    *float64  `json:"value"`
	Message  string    `json:"message"`
	LastEval time.Time `json:"last_eval"`
	// LastNotifiedAt: when the current incident was last announced (nil
	// when it was not, and always nil in ok). Kept by Store.Save, not Next.
	LastNotifiedAt *time.Time `json:"last_notified_at,omitempty"`
}

// Result is the outcome of one evaluation.
type Result struct {
	Value   float64
	HasData bool
	Err     error
	// Message explains a value that a number alone does not (slo rules: which
	// burn-rate alert and over which windows); optional.
	Message string
}

// Notification transitions (the outbox's transition column and the
// "transition" of the webhook body). Test is sent by the API only.
const (
	TransitionFiring      = "firing"
	TransitionResolved    = "resolved"
	TransitionNoData      = "nodata"
	TransitionError       = "error"
	TransitionStillFiring = "still_firing"
)

// Notification decides what, if anything, a saved evaluation announces. It
// is pure so every branch is unit tested; Store.Save applies mutes and
// channels on top.
//   - firing: the rule starts firing (if it notifies firing);
//   - still_firing: it keeps firing and RenotifyEveryS passed since the last
//     announcement (or since it started firing, when none is recorded);
//   - nodata: data stopped coming in a rule that had it (from ok or pending,
//     not on the first evaluation: a new rule, an edited one or a heartbeat
//     whose job never ran is not an incident);
//   - error: the evaluation fails (if it notifies error);
//   - resolved: back to ok from firing (if it notifies firing; also for rules
//     that started firing before announcements were recorded), or from any
//     state whose incident was announced.
func Notification(r *Rule, prev *Status, next Status) string {
	from := OK
	var last *time.Time
	if prev != nil {
		from, last = prev.State, prev.LastNotifiedAt
	}
	if from == next.State {
		if next.State != Firing || r.RenotifyEveryS <= 0 || !r.Notifies(NotifyFiring) {
			return ""
		}
		since := next.Since
		if last != nil {
			since = *last
		}
		if next.LastEval.Sub(since) >= time.Duration(r.RenotifyEveryS)*time.Second {
			return TransitionStillFiring
		}
		return ""
	}
	switch next.State {
	case Firing:
		if r.Notifies(NotifyFiring) {
			return TransitionFiring
		}
	case NoData:
		if prev != nil && (from == OK || from == Pending) && r.Notifies(NotifyNoData) {
			return TransitionNoData
		}
	case Error:
		if r.Notifies(NotifyError) {
			return TransitionError
		}
	case OK:
		if last != nil || (from == Firing && r.Notifies(NotifyFiring)) {
			return TransitionResolved
		}
	}
	return ""
}

// Next is the state machine. It is pure so every transition is unit tested:
//   - a query error moves to "error" and never pretends to be ok;
//   - no data is "nodata" (not a breach, not a recovery from firing);
//   - a breach goes ok -> pending -> firing once it lasted ForS;
//   - a non-breach from pending/firing/nodata/error goes back to ok.
func Next(r *Rule, prev Status, res Result, now time.Time) Status {
	next := Status{State: prev.State, Since: prev.Since, LastEval: now}
	if prev.Since.IsZero() {
		next.Since = now
	}
	set := func(s State) {
		if next.State != s {
			next.State = s
			next.Since = now
		}
	}
	switch {
	case res.Err != nil:
		set(Error)
		next.Message = truncate(res.Err.Error(), 300)
		return next
	case !res.HasData:
		if prev.State == Firing {
			// Keep firing: missing data must not silently resolve an incident.
			next.Message = "no data in the last window"
			v := res.Value
			next.Value = &v
			return next
		}
		set(NoData)
		return next
	}
	v := res.Value
	next.Value = &v
	next.Message = res.Message
	if r.Breached(v) {
		switch prev.State {
		case Firing:
		case Pending:
			if now.Sub(prev.Since) >= time.Duration(r.ForS)*time.Second {
				set(Firing)
			}
		default:
			if r.ForS == 0 {
				set(Firing)
			} else {
				set(Pending)
			}
		}
		return next
	}
	set(OK)
	return next
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}
