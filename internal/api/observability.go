package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/billy1030/caddygate/internal/auth"
	"github.com/billy1030/caddygate/internal/store"
	"github.com/go-chi/chi/v5"
)

func (s *Server) recordAudit(r *http.Request, action, target, details string) {
	actor := "system"
	if claims := auth.ClaimsFromContext(r.Context()); claims != nil {
		actor = claims.Username
	}
	_ = s.store.AddAuditEntry(r.Context(), actor, action, target, details)
}

// --- Metrics ---

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"metrics": s.caddy.GetMetrics(r.Context()),
	})
}

// --- Live Access Logs ---

func (s *Server) handleRecentLogs(w http.ResponseWriter, r *http.Request) {
	if s.logTailer == nil {
		writeJSON(w, http.StatusOK, map[string]any{"entries": []any{}, "log_path": "", "storage": "memory", "retention_minutes": 15})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"entries":           s.logTailer.Recent(200),
		"log_path":          s.logTailer.Path(),
		"storage":           s.logTailer.StorageBackend(),
		"retention_minutes": s.logTailer.RetentionMinutes(),
	})
}

func (s *Server) handleStreamLogs(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok || s.logTailer == nil {
		writeErr(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	flusher.Flush()

	ch := s.logTailer.Subscribe()
	defer s.logTailer.Unsubscribe(ch)

	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-keepalive.C:
			_, _ = fmt.Fprint(w, ": keepalive\n\n")
			flusher.Flush()
		case entry, open := <-ch:
			if !open {
				return
			}
			b, err := json.Marshal(entry)
			if err != nil {
				continue
			}
			_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
			flusher.Flush()
		}
	}
}

// --- Config Snapshot Rollback & Backup Export / Import ---

func (s *Server) handleRollbackSnapshot(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	snap, err := s.store.GetSnapshot(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "snapshot not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}

	if strings.Contains(snap.Caddyfile, "REDACTED_BCRYPT_HASH") || strings.Contains(snap.Caddyfile, " REDACTED") {
		writeErr(w, http.StatusUnprocessableEntity, "cannot roll back snapshot containing redacted secrets; edit hosts/DNS providers directly and click Apply Now")
		return
	}

	if err := s.caddy.Load(r.Context(), snap.Caddyfile); err != nil {
		writeErr(w, http.StatusUnprocessableEntity, "rollback failed: "+err.Error())
		return
	}

	_, _ = s.store.SaveSnapshot(r.Context(), &store.ConfigSnapshot{
		Caddyfile: snap.Caddyfile,
		Trigger:   "rollback",
		Applied:   true,
	})
	s.recordAudit(r, "config.rollback", snap.ID, "Rolled back Caddyfile to snapshot "+snap.ID[:8])
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "caddyfile": snap.Caddyfile})
}

type configBackup struct {
	Version        string                 `json:"version"`
	ExportedAt     time.Time              `json:"exported_at"`
	GlobalSettings *store.GlobalSettings  `json:"global_settings"`
	AccessLists    []store.AccessList     `json:"access_lists"`
	ProxyHosts     []store.ProxyHost      `json:"proxy_hosts"`
	Overrides      []store.DockerOverride `json:"docker_overrides"`
}

func (s *Server) handleExportConfig(w http.ResponseWriter, r *http.Request) {
	gs, _ := s.store.GetGlobalSettings(r.Context())
	als, _ := s.store.ListAccessLists(r.Context())
	hosts, _ := s.store.ListProxyHosts(r.Context())
	overrides, _ := s.store.ListDockerOverrides(r.Context())

	backup := configBackup{
		Version:        "2",
		ExportedAt:     time.Now().UTC(),
		GlobalSettings: gs,
		AccessLists:    als,
		ProxyHosts:     hosts,
		Overrides:      overrides,
	}
	s.recordAudit(r, "config.export", "backup", fmt.Sprintf("Exported %d hosts, %d access lists, %d overrides", len(hosts), len(als), len(overrides)))
	writeJSON(w, http.StatusOK, backup)
}

func (s *Server) handleImportConfig(w http.ResponseWriter, r *http.Request) {
	var backup configBackup
	if err := json.NewDecoder(r.Body).Decode(&backup); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid backup JSON")
		return
	}

	if backup.GlobalSettings != nil {
		_, _ = s.store.UpdateGlobalSettings(r.Context(), backup.GlobalSettings)
	}

	// Import Access Lists (deduplicated by Name) and track oldID -> newID mapping
	alIDMap := map[string]string{}
	existingALs, _ := s.store.ListAccessLists(r.Context())
	existingALByName := map[string]string{}
	for _, al := range existingALs {
		existingALByName[al.Name] = al.ID
	}
	for _, al := range backup.AccessLists {
		if exID, ok := existingALByName[al.Name]; ok {
			alIDMap[al.ID] = exID
			continue
		}
		alCopy := al
		if created, err := s.store.CreateAccessList(r.Context(), &alCopy); err == nil {
			alIDMap[al.ID] = created.ID
			existingALByName[created.Name] = created.ID
		}
	}

	// Import Proxy Hosts (deduplicated by Name)
	existingHosts, _ := s.store.ListProxyHosts(r.Context())
	existingNames := map[string]bool{}
	for _, h := range existingHosts {
		existingNames[h.Name] = true
	}

	importedHosts := 0
	for _, h := range backup.ProxyHosts {
		if existingNames[h.Name] {
			continue
		}
		hCopy := h
		if mappedAL, ok := alIDMap[hCopy.AccessListID]; ok {
			hCopy.AccessListID = mappedAL
		}
		if _, err := s.store.CreateProxyHost(r.Context(), &hCopy); err == nil {
			importedHosts++
			existingNames[hCopy.Name] = true
		}
	}
	for _, ov := range backup.Overrides {
		ovCopy := ov
		_, _ = s.store.UpsertDockerOverride(r.Context(), &ovCopy)
	}

	_, syncErr := s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "config.import", "backup", fmt.Sprintf("Imported %d new proxy hosts", importedHosts))

	resp := map[string]any{"ok": true, "imported_hosts": importedHosts}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- API Keys ---

func (s *Server) handleListAPIKeys(w http.ResponseWriter, r *http.Request) {
	keys, err := s.store.ListAPIKeys(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"api_keys": keys})
}

func (s *Server) handleCreateAPIKey(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeErr(w, http.StatusBadRequest, "name is required")
		return
	}
	plaintext, prefix, hash, err := auth.GenerateAPIKey()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to generate key")
		return
	}
	saved, err := s.store.CreateAPIKey(r.Context(), req.Name, prefix, hash)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.recordAudit(r, "apikey.create", saved.Name, "Created API key "+saved.Prefix)
	writeJSON(w, http.StatusCreated, map[string]any{
		"api_key":   saved,
		"plaintext": plaintext, // shown once!
	})
}

func (s *Server) handleDeleteAPIKey(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.DeleteAPIKey(r.Context(), id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "API key not found")
			return
		}
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.recordAudit(r, "apikey.revoke", id, "Revoked API key")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Audit Logs ---

func (s *Server) handleListAuditLogs(w http.ResponseWriter, r *http.Request) {
	entries, err := s.store.ListAuditLogs(r.Context(), 100)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"audit_logs": entries})
}

// --- Client / Upstream Up/Down Health Detection ---

func (s *Server) handleHostsHealth(w http.ResponseWriter, r *http.Request) {
	if s.healthChecker == nil {
		writeJSON(w, http.StatusOK, map[string]any{"health": map[string]any{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"health": s.healthChecker.Snapshot()})
}

func (s *Server) handleCheckHostsHealth(w http.ResponseWriter, r *http.Request) {
	if s.healthChecker == nil {
		writeJSON(w, http.StatusOK, map[string]any{"health": map[string]any{}})
		return
	}
	res, err := s.healthChecker.CheckAll(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"health": res})
}

// --- One-Click Full-Set Sample Config Loader ---

func (s *Server) handleLoadSampleConfig(w http.ResponseWriter, r *http.Request) {
	created, err := s.store.SeedSampleConfig(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, _ = s.reconciler.Sync(r.Context(), "gui", false)
	if s.healthChecker != nil {
		_, _ = s.healthChecker.CheckAll(r.Context())
	}
	s.recordAudit(r, "config.load_sample", "full-set", fmt.Sprintf("Loaded full-set sample config (%d new hosts, 1 access list, 1 docker override)", created))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "created_hosts": created})
}

// --- Caddy Engine, Compiled Plugins & Hot-Reload WAF Rules Info ---

type caddyPluginInfo struct {
	Module  string `json:"module"`
	Version string `json:"version"`
}

func (s *Server) handleCaddyInfo(w http.ResponseWriter, r *http.Request) {
	caddyBin := "caddy"
	if s.cfg != nil && s.cfg.CaddyBin != "" {
		caddyBin = s.cfg.CaddyBin
	}

	caddyVersion := "unavailable"
	if out, err := exec.CommandContext(r.Context(), caddyBin, "version").Output(); err == nil {
		fields := strings.Fields(string(out))
		if len(fields) > 0 {
			caddyVersion = fields[0]
		}
	}

	plugins := make([]caddyPluginInfo, 0)
	if out, err := exec.CommandContext(r.Context(), caddyBin, "build-info").Output(); err == nil {
		for _, line := range strings.Split(string(out), "\n") {
			line = strings.TrimSpace(line)
			if !strings.HasPrefix(line, "dep\t") {
				continue
			}
			parts := strings.Split(line, "\t")
			if len(parts) < 3 {
				continue
			}
			mod, ver := parts[1], parts[2]
			if strings.Contains(mod, "caddy-dns/") ||
				strings.Contains(mod, "coraza") ||
				strings.Contains(mod, "libinjection") ||
				strings.Contains(mod, "ratelimit") ||
				strings.Contains(mod, "crowdsec") {
				plugins = append(plugins, caddyPluginInfo{Module: mod, Version: ver})
			}
		}
	}
	sort.Slice(plugins, func(i, j int) bool { return plugins[i].Module < plugins[j].Module })

	wafDir := ""
	wafFiles := make([]string, 0)
	if s.cfg != nil && s.cfg.DataDir != "" {
		wafDir = filepath.ToSlash(filepath.Join(s.cfg.DataDir, "waf-rules"))
		if matches, err := filepath.Glob(filepath.Join(s.cfg.DataDir, "waf-rules", "*.conf")); err == nil {
			for _, m := range matches {
				wafFiles = append(wafFiles, filepath.Base(m))
			}
			sort.Strings(wafFiles)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"caddy_version":  caddyVersion,
		"plugins":        plugins,
		"waf_rules_dir":  wafDir,
		"waf_rule_files": wafFiles,
	})
}
