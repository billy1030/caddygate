package api

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

var validRuleNameRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}\.conf$`)

type wafRuleFile struct {
	Name      string    `json:"name"`
	Size      int64     `json:"size"`
	Content   string    `json:"content"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (s *Server) wafRulesDir() string {
	if s.cfg == nil || s.cfg.DataDir == "" {
		return ""
	}
	return filepath.Join(s.cfg.DataDir, "waf-rules")
}

func sanitizeRuleFilename(raw string) string {
	name := strings.TrimSpace(filepath.Base(raw))
	if name != "" && !strings.HasSuffix(name, ".conf") {
		name += ".conf"
	}
	if !validRuleNameRe.MatchString(name) {
		return ""
	}
	return name
}

func (s *Server) handleListWAFRules(w http.ResponseWriter, r *http.Request) {
	dir := s.wafRulesDir()
	files := make([]wafRuleFile, 0)
	if dir != "" {
		entries, err := os.ReadDir(dir)
		if err == nil {
			for _, ent := range entries {
				if ent.IsDir() || !strings.HasSuffix(ent.Name(), ".conf") {
					continue
				}
				fullPath := filepath.Join(dir, ent.Name())
				info, err := ent.Info()
				if err != nil {
					continue
				}
				content, _ := os.ReadFile(fullPath)
				files = append(files, wafRuleFile{
					Name:      ent.Name(),
					Size:      info.Size(),
					Content:   string(content),
					UpdatedAt: info.ModTime().UTC(),
				})
			}
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Name < files[j].Name })
	writeJSON(w, http.StatusOK, map[string]any{"rules": files})
}

func (s *Server) handleUpsertWAFRule(w http.ResponseWriter, r *http.Request) {
	name := sanitizeRuleFilename(chi.URLParam(r, "name"))
	if name == "" {
		writeErr(w, http.StatusBadRequest, "invalid rule filename (use letters, digits, '-', '_' and end with .conf)")
		return
	}
	var req struct {
		Content string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	dir := s.wafRulesDir()
	if err := os.MkdirAll(dir, 0o750); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to create waf-rules directory")
		return
	}
	fullPath := filepath.Join(dir, name)

	// Save previous content so we can roll back if Caddy/Coraza rejects the syntax
	prevBytes, prevErr := os.ReadFile(fullPath)
	hadPrev := prevErr == nil

	if err := os.WriteFile(fullPath, []byte(req.Content), 0o644); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to write rule file: "+err.Error())
		return
	}

	if _, syncErr := s.reconciler.Sync(r.Context(), "gui", true); syncErr != nil {
		// Roll back invalid rule file
		if hadPrev {
			_ = os.WriteFile(fullPath, prevBytes, 0o644)
		} else {
			_ = os.Remove(fullPath)
		}
		writeErr(w, http.StatusUnprocessableEntity, "rule rejected by Caddy/Coraza: "+syncErr.Error())
		return
	}

	s.recordAudit(r, "waf_rule.save", name, "Saved & applied custom WAF rule file")
	info, _ := os.Stat(fullPath)
	var size int64
	updated := time.Now().UTC()
	if info != nil {
		size = info.Size()
		updated = info.ModTime().UTC()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"rule": wafRuleFile{
			Name:      name,
			Size:      size,
			Content:   req.Content,
			UpdatedAt: updated,
		},
	})
}

func (s *Server) handleDeleteWAFRule(w http.ResponseWriter, r *http.Request) {
	name := sanitizeRuleFilename(chi.URLParam(r, "name"))
	if name == "" {
		writeErr(w, http.StatusBadRequest, "invalid rule filename")
		return
	}
	fullPath := filepath.Join(s.wafRulesDir(), name)
	if err := os.Remove(fullPath); err != nil {
		if os.IsNotExist(err) {
			writeErr(w, http.StatusNotFound, "rule file not found")
			return
		}
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, _ = s.reconciler.Sync(r.Context(), "gui", true)
	s.recordAudit(r, "waf_rule.delete", name, "Deleted custom WAF rule file")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
