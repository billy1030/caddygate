package api

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/caddydock/caddydock/internal/auth"
	"github.com/caddydock/caddydock/internal/caddy"
	"github.com/caddydock/caddydock/internal/compiler"
	"github.com/caddydock/caddydock/internal/config"
	"github.com/caddydock/caddydock/internal/docker"
	"github.com/caddydock/caddydock/internal/health"
	"github.com/caddydock/caddydock/internal/logs"
	"github.com/caddydock/caddydock/internal/store"
	"github.com/caddydock/caddydock/internal/ui"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// Server wires HTTP routes for the CaddyDock API and embedded Web GUI.
type Server struct {
	cfg           *config.Config
	store         *store.Store
	auth          *auth.Service
	caddy         *caddy.Client
	docker        *docker.Watcher
	reconciler    *compiler.Reconciler
	logTailer     *logs.Tailer
	healthChecker *health.Checker
	router        *chi.Mux

	loginMu       sync.Mutex
	loginAttempts map[string][]time.Time
}

func NewServer(
	cfg *config.Config,
	st *store.Store,
	authSvc *auth.Service,
	cc *caddy.Client,
	dw *docker.Watcher,
	rec *compiler.Reconciler,
	lt *logs.Tailer,
	hc *health.Checker,
) *Server {
	s := &Server{
		cfg:           cfg,
		store:         st,
		auth:          authSvc,
		caddy:         cc,
		docker:        dw,
		reconciler:    rec,
		logTailer:     lt,
		healthChecker: hc,
		router:        chi.NewRouter(),
		loginAttempts: map[string][]time.Time{},
	}
	s.routes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.router.ServeHTTP(w, r)
}

func (s *Server) routes() {
	r := s.router
	r.Use(middleware.Recoverer)
	r.Use(middleware.RealIP)

	r.Route("/api", func(api chi.Router) {
		api.Get("/health", s.handleHealth)
		api.Post("/auth/setup", s.handleSetup)
		api.Post("/auth/login", s.handleLogin)
		api.Post("/auth/logout", s.handleLogout)

		api.Group(func(priv chi.Router) {
			priv.Use(s.auth.RequireAuth)

			priv.Get("/auth/me", s.handleMe)
			priv.Get("/status", s.handleStatus)
			priv.Get("/system/caddy-info", s.handleCaddyInfo)
			priv.Get("/waf-rules", s.handleListWAFRules)
			priv.Put("/waf-rules/{name}", s.handleUpsertWAFRule)
			priv.Delete("/waf-rules/{name}", s.handleDeleteWAFRule)
			priv.Get("/waf-rules/owasp", s.handleListOWASPRules)
			priv.Get("/waf-rules/owasp/{file}", s.handleGetOWASPRuleFile)

			priv.Get("/hosts", s.handleListHosts)
			priv.Post("/hosts", s.handleCreateHost)
			priv.Put("/hosts/{id}", s.handleUpdateHost)
			priv.Delete("/hosts/{id}", s.handleDeleteHost)
			priv.Get("/hosts/health", s.handleHostsHealth)
			priv.Post("/hosts/health/check", s.handleCheckHostsHealth)

			priv.Get("/docker/containers", s.handleListContainers)
			priv.Post("/docker/refresh", s.handleRefreshDocker)
			priv.Get("/docker/overrides", s.handleListOverrides)
			priv.Put("/docker/overrides", s.handleUpsertOverride)
			priv.Delete("/docker/overrides/{matchKey}", s.handleDeleteOverride)

			priv.Get("/dns-providers", s.handleListDNSProviders)
			priv.Post("/dns-providers", s.handleCreateDNSProvider)
			priv.Delete("/dns-providers/{id}", s.handleDeleteDNSProvider)

			priv.Get("/certs", s.handleListCerts)
			priv.Post("/certs", s.handleCreateCustomCert)
			priv.Delete("/certs/{id}", s.handleDeleteCustomCert)

			priv.Get("/access-lists", s.handleListAccessLists)
			priv.Post("/access-lists", s.handleCreateAccessList)
			priv.Delete("/access-lists/{id}", s.handleDeleteAccessList)

			priv.Get("/settings", s.handleGetSettings)
			priv.Put("/settings", s.handleUpdateSettings)

			priv.Get("/config/preview", s.handleConfigPreview)
			priv.Post("/config/sync", s.handleConfigSync)
			priv.Get("/config/snapshots", s.handleListSnapshots)
			priv.Post("/config/snapshots/{id}/rollback", s.handleRollbackSnapshot)
			priv.Get("/config/export", s.handleExportConfig)
			priv.Post("/config/import", s.handleImportConfig)
			priv.Post("/config/load-sample", s.handleLoadSampleConfig)

			priv.Get("/metrics", s.handleMetrics)
			priv.Get("/logs/recent", s.handleRecentLogs)
			priv.Get("/logs/stream", s.handleStreamLogs)

			priv.Get("/api-keys", s.handleListAPIKeys)
			priv.Post("/api-keys", s.handleCreateAPIKey)
			priv.Delete("/api-keys/{id}", s.handleDeleteAPIKey)
			priv.Get("/audit-logs", s.handleListAuditLogs)
		})
	})

	// Serve embedded React SPA for all other paths
	if assets, err := ui.Assets(); err == nil {
		r.NotFound(spaHandler(assets))
	}
}

// --- Auth & Health Handlers ---

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	count, err := s.store.CountUsers(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":          true,
		"version":     config.Version,
		"needs_setup": count == 0,
	})
}

func (s *Server) handleSetup(w http.ResponseWriter, r *http.Request) {
	count, err := s.store.CountUsers(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if count > 0 {
		writeErr(w, http.StatusConflict, "setup already completed")
		return
	}

	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if len(req.Username) < 3 || len(req.Password) < 8 {
		writeErr(w, http.StatusBadRequest, "username must be >= 3 chars and password >= 8 chars")
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to hash password")
		return
	}
	u, err := s.store.CreateUser(r.Context(), req.Username, hash, "admin")
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	tok, err := s.auth.IssueToken(u)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to issue token")
		return
	}
	s.auth.SetSessionCookie(w, tok)
	writeJSON(w, http.StatusCreated, map[string]any{"user": u})
}

func (s *Server) allowLoginAttempt(remoteAddr string) bool {
	ip := remoteAddr
	if host, _, err := net.SplitHostPort(remoteAddr); err == nil {
		ip = host
	}
	now := time.Now()
	cutoff := now.Add(-5 * time.Minute)

	s.loginMu.Lock()
	defer s.loginMu.Unlock()
	prev := s.loginAttempts[ip]
	kept := prev[:0]
	for _, t := range prev {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= 10 {
		s.loginAttempts[ip] = kept
		return false
	}
	s.loginAttempts[ip] = append(kept, now)
	return true
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if !s.allowLoginAttempt(r.RemoteAddr) {
		writeErr(w, http.StatusTooManyRequests, "too many login attempts; please wait 5 minutes")
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	u, err := s.store.GetUserByUsername(r.Context(), strings.TrimSpace(req.Username))
	if err != nil || !auth.VerifyPassword(req.Password, u.PasswordHash) {
		writeErr(w, http.StatusUnauthorized, "invalid username or password")
		return
	}
	tok, err := s.auth.IssueToken(u)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to issue token")
		return
	}
	s.auth.SetSessionCookie(w, tok)
	writeJSON(w, http.StatusOK, map[string]any{"user": u})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	s.auth.ClearSessionCookie(w)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	if claims == nil {
		writeErr(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if strings.HasPrefix(claims.UserID, "apikey:") {
		writeJSON(w, http.StatusOK, map[string]any{
			"user": map[string]any{
				"id":       claims.UserID,
				"username": claims.Username,
				"role":     claims.Role,
			},
		})
		return
	}
	u, err := s.store.GetUserByID(r.Context(), claims.UserID)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "user not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": u})
}

// --- Status ---

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	hosts, _ := s.store.ListProxyHosts(r.Context())
	dockerSt := docker.Status{Available: false}
	labelRouteCount := 0
	if s.docker != nil {
		dockerSt = s.docker.Status()
		labelRouteCount = len(s.docker.LabelRoutes())
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"version":           config.Version,
		"caddy":             s.caddy.CheckStatus(r.Context()),
		"docker":            dockerSt,
		"reconciler":        s.reconciler.Status(r.Context()),
		"gui_host_count":    len(hosts),
		"label_route_count": labelRouteCount,
	})
}

// --- Proxy Hosts CRUD ---

func (s *Server) handleListHosts(w http.ResponseWriter, r *http.Request) {
	hosts, err := s.store.ListProxyHosts(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"hosts": hosts})
}

func (s *Server) handleCreateHost(w http.ResponseWriter, r *http.Request) {
	var h store.ProxyHost
	if err := json.NewDecoder(r.Body).Decode(&h); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	isRedirect := h.Redirect != nil && h.Redirect.Enabled && strings.TrimSpace(h.Redirect.Target) != ""
	if len(h.Domains) == 0 || (!isRedirect && len(h.Upstreams) == 0 && len(h.PathRoutes) == 0) {
		writeErr(w, http.StatusBadRequest, "at least one domain and one upstream (or redirect/path route) are required")
		return
	}
	if h.Name == "" {
		h.Name = h.Domains[0]
	}

	created, err := s.store.CreateProxyHost(r.Context(), &h)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}

	_, syncErr := s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "host.create", created.Name, strings.Join(created.Domains, ", "))
	resp := map[string]any{"host": created}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusCreated, resp)
}

func (s *Server) handleUpdateHost(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var h store.ProxyHost
	if err := json.NewDecoder(r.Body).Decode(&h); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	h.ID = id
	isRedirect := h.Redirect != nil && h.Redirect.Enabled && strings.TrimSpace(h.Redirect.Target) != ""
	if len(h.Domains) == 0 || (!isRedirect && len(h.Upstreams) == 0 && len(h.PathRoutes) == 0) {
		writeErr(w, http.StatusBadRequest, "at least one domain and one upstream (or redirect/path route) are required")
		return
	}
	if h.Name == "" {
		h.Name = h.Domains[0]
	}

	updated, err := s.store.UpdateProxyHost(r.Context(), &h)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "proxy host not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}

	_, syncErr := s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "host.update", updated.Name, strings.Join(updated.Domains, ", "))
	resp := map[string]any{"host": updated}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleDeleteHost(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.DeleteProxyHost(r.Context(), id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "proxy host not found")
			return
		}
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, syncErr := s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "host.delete", id, "Deleted proxy host")
	resp := map[string]any{"ok": true}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- Docker Discovery & Overrides ---

func (s *Server) handleListContainers(w http.ResponseWriter, r *http.Request) {
	if s.docker == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"status":     docker.Status{Available: false, Error: "docker integration disabled"},
			"containers": []docker.ContainerInfo{},
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":     s.docker.Status(),
		"containers": s.docker.Containers(),
	})
}

func (s *Server) handleRefreshDocker(w http.ResponseWriter, r *http.Request) {
	if s.docker == nil {
		writeErr(w, http.StatusBadRequest, "docker integration disabled")
		return
	}
	if err := s.docker.Refresh(r.Context()); err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	_, syncErr := s.reconciler.Sync(r.Context(), "docker", false)
	resp := map[string]any{
		"status":     s.docker.Status(),
		"containers": s.docker.Containers(),
	}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleListOverrides(w http.ResponseWriter, r *http.Request) {
	overrides, err := s.store.ListDockerOverrides(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"overrides": overrides})
}

func (s *Server) handleUpsertOverride(w http.ResponseWriter, r *http.Request) {
	var ov store.DockerOverride
	if err := json.NewDecoder(r.Body).Decode(&ov); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	if strings.TrimSpace(ov.MatchKey) == "" {
		writeErr(w, http.StatusBadRequest, "match_key is required")
		return
	}
	saved, err := s.store.UpsertDockerOverride(r.Context(), &ov)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, syncErr := s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "docker.override.upsert", saved.MatchKey, "Updated container GUI override")
	resp := map[string]any{"override": saved}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- Settings ---

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	gs, err := s.store.GetGlobalSettings(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": gs})
}

func (s *Server) handleUpdateSettings(w http.ResponseWriter, r *http.Request) {
	var gs store.GlobalSettings
	if err := json.NewDecoder(r.Body).Decode(&gs); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	updated, err := s.store.UpdateGlobalSettings(r.Context(), &gs)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, syncErr := s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "settings.update", "global", "Updated global Caddy settings")
	resp := map[string]any{"settings": updated}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- Config Preview, Sync & Snapshots ---

func (s *Server) handleConfigPreview(w http.ResponseWriter, r *http.Request) {
	out, err := s.reconciler.Preview(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	resp := map[string]any{
		"caddyfile":  out.Caddyfile,
		"conflicts":  out.Conflicts,
		"site_count": out.SiteCount,
	}
	// Validate using the live unredacted Caddyfile so bcrypt hashes & DNS tokens pass /adapt accurately
	liveOut, liveErr := s.reconciler.PreviewLive(r.Context())
	toValidate := out.Caddyfile
	if liveErr == nil && liveOut != nil {
		toValidate = liveOut.Caddyfile
	}
	if adaptRes, err := s.caddy.Adapt(r.Context(), toValidate); err == nil {
		resp["adapted_json"] = adaptRes.JSON
		resp["valid"] = true
	} else {
		resp["valid"] = false
		resp["validation_error"] = err.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleConfigSync(w http.ResponseWriter, r *http.Request) {
	out, err := s.reconciler.Sync(r.Context(), "gui", true)
	if err != nil {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
			"applied":   false,
			"error":     err.Error(),
			"caddyfile": out.Caddyfile,
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"applied":    true,
		"site_count": out.SiteCount,
		"conflicts":  out.Conflicts,
		"caddyfile":  out.Caddyfile,
	})
}

func (s *Server) handleListSnapshots(w http.ResponseWriter, r *http.Request) {
	snaps, err := s.store.ListSnapshots(r.Context(), 25)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"snapshots": snaps})
}

// --- Helpers ---

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func spaHandler(assets fs.FS) http.HandlerFunc {
	fileServer := http.FileServer(http.FS(assets))
	return func(w http.ResponseWriter, r *http.Request) {
		cleanPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if cleanPath == "" {
			cleanPath = "index.html"
		}
		if f, err := assets.Open(cleanPath); err == nil {
			_ = f.Close()
			fileServer.ServeHTTP(w, r)
			return
		}
		// SPA fallback to index.html
		indexBytes, err := fs.ReadFile(assets, "index.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(indexBytes)
	}
}
