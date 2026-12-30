package httpapi

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"csimap/bkapp/internal/auth"
	"csimap/bkapp/internal/calendar"
	"csimap/bkapp/internal/campus"
	"csimap/bkapp/internal/config"
	"csimap/bkapp/internal/issues"
	"csimap/bkapp/internal/push"
	"csimap/bkapp/internal/settings"
	"csimap/bkapp/internal/social"
)

type Server struct {
	handler  http.Handler
	limiters []*rateLimiter
}

func New(
	cfg config.Config,
	logger *slog.Logger,
	site *campus.Campus,
	authService *auth.Service,
	socialService *social.Service,
	pushService *push.Service,
	settingsService *settings.Service,
	issueService *issues.Service,
	semesters *calendar.Service,
	human humanCheck,
) *Server {
	ip := clientIPFunc(cfg.ClientIPHeader)
	general := newRateLimiter(20_000, time.Minute)
	// Tight enough that one IP cannot spray campus inboxes; per-email caps still apply on top.
	codeRequests := newRateLimiter(30, 15*time.Minute)
	codeChecks := newRateLimiter(800, 15*time.Minute)
	accountDataIP := newRateLimiter(4_000, 15*time.Minute)
	wipeUser := newRateLimiter(8, 15*time.Minute)
	exportUser := newRateLimiter(40, 15*time.Minute)
	pushUser := newRateLimiter(40, 15*time.Minute)
	settingsUser := newRateLimiter(60, 15*time.Minute)
	inviteUser := newRateLimiter(30, 15*time.Minute)
	reportUser := newRateLimiter(30, 15*time.Minute)
	friendUser := newRateLimiter(40, 15*time.Minute)
	blockUser := newRateLimiter(40, 15*time.Minute)
	meetupUser := newRateLimiter(30, 15*time.Minute)
	profileUser := newRateLimiter(30, 15*time.Minute)
	sessionUser := newRateLimiter(10, 15*time.Minute)
	undoUser := newRateLimiter(60, 15*time.Minute)
	meetupActionUser := newRateLimiter(120, 15*time.Minute)
	issueUser := newRateLimiter(10, 15*time.Minute)

	a := &authHandlers{
		service:  authService,
		social:   socialService,
		push:     pushService,
		settings: settingsService,
		human:    human,
		clientIP: ip,
		appName:  site.AppName,
		logger:   logger,
		cookie:   sessionCookie(cfg.IsProduction()),
	}
	ph := &pushHandlers{service: pushService, logger: logger}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", handleHealth)
	mux.HandleFunc("GET /v1/places", handlePlaces(site.Places))
	mux.HandleFunc("GET /v1/calendar", handleCalendar(semesters))
	mux.Handle("POST /v1/auth/code", limitRoute(codeRequests, ip, http.HandlerFunc(a.requestCode)))
	mux.Handle("POST /v1/auth/verify", limitRoute(codeChecks, ip, http.HandlerFunc(a.verifyCode)))
	mux.Handle("POST /v1/app/auth/verify", limitRoute(codeChecks, ip, http.HandlerFunc(a.verifyCodeForApp)))
	mux.HandleFunc("POST /v1/auth/signout", a.signOut)
	mux.HandleFunc("POST /v1/auth/signout-all", a.requireUser(limitUser(sessionUser, a.signOutEverywhere)))
	mux.HandleFunc("GET /v1/me", a.requireUser(a.me))
	mux.Handle("GET /v1/me/export", limitRoute(accountDataIP, ip, a.requireUser(limitUser(exportUser, a.exportMe))))
	mux.HandleFunc("PATCH /v1/me", a.requireUser(limitUser(profileUser, a.updateMe)))
	mux.Handle("DELETE /v1/me", limitRoute(accountDataIP, ip, a.requireUser(limitUser(wipeUser, a.deleteMe))))
	mux.HandleFunc("GET /v1/push/config", ph.config)
	mux.Handle("POST /v1/push/subscriptions", limitRoute(accountDataIP, ip, a.requireUser(limitUser(pushUser, ph.save))))
	mux.Handle("DELETE /v1/push/subscriptions", limitRoute(accountDataIP, ip, a.requireUser(ph.remove)))
	mux.Handle("POST /v1/push/app-tokens", limitRoute(accountDataIP, ip, a.requireUser(limitUser(pushUser, ph.saveApp))))
	mux.Handle("DELETE /v1/push/app-tokens", limitRoute(accountDataIP, ip, a.requireUser(ph.removeApp)))
	if settingsService != nil {
		st := &settingsHandlers{service: settingsService, logger: logger}
		mux.Handle("GET /v1/me/settings", limitRoute(accountDataIP, ip, a.requireUser(st.get)))
		mux.Handle("PATCH /v1/me/settings", limitRoute(accountDataIP, ip, a.requireUser(limitUser(settingsUser, st.save))))
	}
	if socialService != nil {
		sh := &socialHandlers{service: socialService, logger: logger}
		mux.HandleFunc("GET /v1/friends", a.requireUser(sh.overview))
		mux.Handle("POST /v1/friends/requests", a.requireUser(limitUser(friendUser, sh.sendRequest)))
		mux.Handle("POST /v1/friends/requests/{username}/accept", a.requireUser(limitUser(friendUser, sh.acceptRequest)))
		mux.HandleFunc("DELETE /v1/friends/requests/{username}", a.requireUser(limitUser(undoUser, sh.removeRequest)))
		mux.HandleFunc("DELETE /v1/friends/{username}", a.requireUser(limitUser(undoUser, sh.unfriend)))
		mux.Handle("POST /v1/blocks", a.requireUser(limitUser(blockUser, sh.block)))
		mux.HandleFunc("DELETE /v1/blocks/{username}", a.requireUser(limitUser(undoUser, sh.unblock)))
		mux.HandleFunc("POST /v1/reports", a.requireUser(limitUser(reportUser, sh.report)))
		mux.HandleFunc("GET /v1/meetups", a.requireUser(sh.listMeetups))
		mux.Handle("POST /v1/meetups", a.requireUser(limitUser(meetupUser, sh.createMeetup)))
		mux.HandleFunc("GET /v1/meetups/public", a.requireUser(sh.listPublicMeetups))
		mux.Handle("POST /v1/meetups/public", a.requireUser(limitUser(meetupUser, sh.createPublicMeetup)))
		mux.HandleFunc("GET /v1/meetups/{id}", a.requireUser(sh.getMeetup))
		mux.Handle("POST /v1/meetups/{id}/join", a.requireUser(limitUser(meetupUser, sh.joinPublicMeetup)))
		mux.HandleFunc("POST /v1/meetups/{id}/respond", a.requireUser(limitUser(meetupActionUser, sh.respond)))
		mux.HandleFunc("POST /v1/meetups/{id}/leave", a.requireUser(limitUser(meetupActionUser, sh.leave)))
		mux.Handle("POST /v1/meetups/{id}/invite", a.requireUser(limitUser(inviteUser, sh.invite)))
		mux.HandleFunc("POST /v1/meetups/{id}/end", a.requireUser(limitUser(meetupActionUser, sh.end)))
		mux.HandleFunc("POST /v1/meetups/{id}/ticket", a.requireUser(limitUser(meetupActionUser, sh.liveTicket)))
	}
	if issueService != nil {
		ih := &issueHandlers{service: issueService, logger: logger}
		mux.Handle("POST /v1/issues", limitRoute(accountDataIP, ip, a.requireUser(limitUser(issueUser, ih.file))))
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})

	handler := chain(mux,
		recoverPanics(logger),
		logRequests(logger),
		securityHeaders(cfg.IsProduction()),
		cors(cfg.AllowedOrigins),
		rateLimit(general, ip),
		sameOriginWrites(cfg.AllowedOrigins),
		limitBody,
	)
	return &Server{handler: handler, limiters: []*rateLimiter{general, codeRequests, codeChecks, accountDataIP, wipeUser, exportUser, pushUser, settingsUser, inviteUser, reportUser, friendUser, blockUser, meetupUser, profileUser, sessionUser, undoUser, meetupActionUser, issueUser}}
}

func (s *Server) Handler() http.Handler {
	return s.handler
}

func (s *Server) StartBackground(stop <-chan struct{}) {
	for _, limiter := range s.limiters {
		limiter.startSweeper(stop)
	}
}

func limitRoute(rl *rateLimiter, ip func(*http.Request) string, next http.Handler) http.Handler {
	return rateLimit(rl, ip)(next)
}

func handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func handlePlaces(list []campus.Place) http.HandlerFunc {
	body, err := json.Marshal(map[string]any{"places": list})
	if err != nil {
		panic(err)
	}
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(body)
	}
}

// Public dates, the same for everyone. A college that does not follow semesters gets an empty list.
func handleCalendar(semesters *calendar.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		terms := []calendar.Term{}
		if semesters != nil {
			terms = semesters.Terms(r.Context())
		}
		body, err := json.Marshal(map[string]any{"terms": terms})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "something went wrong")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "public, max-age=900")
		_, _ = w.Write(body)
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}
