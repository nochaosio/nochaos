package api

// authRoutes: sign-in, password reset, email verification and the modules
// a session sees (auth*.go).
func (s *Server) authRoutes(rt routes) {
	// People join by invitation (docs/editions.md). With PublicSignup an
	// API extension serves the sign-up instead.
	if !s.publicSignup() {
		rt.public("POST /api/auth/signup", s.signupClosed)
	}
	rt.public("POST /api/auth/login", s.login)
	rt.public("POST /api/auth/login/mfa", s.loginMFA)
	rt.public("POST /api/auth/logout", s.logout)
	rt.public("POST /api/auth/verify", s.verifyEmail)
	rt.public("POST /api/auth/forgot", s.forgot)
	rt.public("POST /api/auth/reset", s.reset)

	rt.authed("POST /api/auth/verify/resend", s.resendVerification)
	rt.authed("GET /api/features", s.featuresGet)

	// Second factor of the signed-in user (auth_mfa.go, docs/security.md).
	rt.authed("GET /api/auth/mfa", s.mfaStatus)
	rt.authed("POST /api/auth/mfa/enrol", s.mfaEnrol)
	rt.authed("POST /api/auth/mfa/confirm", s.mfaConfirm)
	rt.authed("POST /api/auth/mfa/recovery-codes", s.mfaRecoveryCodes)
	rt.authed("POST /api/auth/mfa/disable", s.mfaDisable)
	// A signed-in user's password change; the default admin's first one
	// (auth_password.go).
	rt.authed("POST /api/auth/password", s.changePassword)
	rt.authed("GET /api/account/security", s.accountSecurityGet)
	rt.authed("PUT /api/account/security", s.accountSecurityPut)
}
