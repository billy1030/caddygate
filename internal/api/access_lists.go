package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/caddydock/caddydock/internal/store"
	"github.com/go-chi/chi/v5"
	"golang.org/x/crypto/bcrypt"
)

func (s *Server) handleListAccessLists(w http.ResponseWriter, r *http.Request) {
	lists, err := s.store.ListAccessLists(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Strip bcrypt hashes from list response (keep usernames)
	for i := range lists {
		for j := range lists[i].BasicAuthUsers {
			lists[i].BasicAuthUsers[j].PasswordHash = ""
			lists[i].BasicAuthUsers[j].Password = ""
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"access_lists": lists})
}

func (s *Server) handleCreateAccessList(w http.ResponseWriter, r *http.Request) {
	var req store.AccessList
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeErr(w, http.StatusBadRequest, "name is required")
		return
	}

	hashedUsers := make([]store.BasicAuthUser, 0, len(req.BasicAuthUsers))
	for _, u := range req.BasicAuthUsers {
		uname := strings.TrimSpace(u.Username)
		if uname == "" {
			continue
		}
		hash := u.PasswordHash
		if u.Password != "" {
			b, err := bcrypt.GenerateFromPassword([]byte(u.Password), bcrypt.DefaultCost)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, "failed to hash basic auth password")
				return
			}
			hash = string(b)
		}
		if hash == "" {
			writeErr(w, http.StatusBadRequest, "password is required for basic auth user "+uname)
			return
		}
		hashedUsers = append(hashedUsers, store.BasicAuthUser{
			Username:     uname,
			PasswordHash: hash,
		})
	}
	req.BasicAuthUsers = hashedUsers

	created, err := s.store.CreateAccessList(r.Context(), &req)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	for i := range created.BasicAuthUsers {
		created.BasicAuthUsers[i].PasswordHash = ""
	}
	s.recordAudit(r, "access_list.create", created.Name, "Created access list")
	writeJSON(w, http.StatusCreated, map[string]any{"access_list": created})
}

func (s *Server) handleDeleteAccessList(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.DeleteAccessList(r.Context(), id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "access list not found")
			return
		}
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, _ = s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "access_list.delete", id, "Deleted access list")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
