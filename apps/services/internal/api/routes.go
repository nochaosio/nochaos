package api

import "net/http"

// routes registers the API on one mux. Each domain adds its routes in its own
// <domain>_routes.go (authRoutes, accountRoutes, usageRoutes, ...), and
// Server.Handler calls them in turn. Only two kinds of route exist: public
// ones (no session, the handler authenticates the caller itself, if at all)
// and authed ones, wrapped in requireSession.
type routes struct {
	mux *http.ServeMux
	s   *Server
	// seen, when set, is told about every registration: the function given
	// to the mux and, for an authed route, the handler requireSession wraps.
	// Only the route table test sets it.
	seen func(pattern string, registered, inner any)
}

// handle registers a public http.Handler.
func (rt routes) handle(pattern string, h http.Handler) {
	if rt.seen != nil {
		rt.seen(pattern, h, nil)
	}
	rt.mux.Handle(pattern, h)
}

// public registers a handler that runs without a session.
func (rt routes) public(pattern string, h func(http.ResponseWriter, *http.Request)) {
	if rt.seen != nil {
		rt.seen(pattern, h, nil)
	}
	rt.mux.HandleFunc(pattern, h)
}

// authed registers a handler that needs a session (or an MCP key): see
// requireSession for the role, module and account checks it runs first.
func (rt routes) authed(pattern string, h func(http.ResponseWriter, *http.Request, Session)) {
	wrapped := rt.s.requireSession(h)
	if rt.seen != nil {
		rt.seen(pattern, wrapped, h)
	}
	rt.mux.HandleFunc(pattern, wrapped)
}

// heavy registers an authed handler that runs an expensive query over the
// tenant's stores: it is also capped in concurrency (limitQueries).
func (rt routes) heavy(pattern string, h func(http.ResponseWriter, *http.Request, Session)) {
	wrapped := rt.s.requireSession(rt.s.limitQueries(h))
	if rt.seen != nil {
		rt.seen(pattern, wrapped, h)
	}
	rt.mux.HandleFunc(pattern, wrapped)
}
