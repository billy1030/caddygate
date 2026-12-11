package api

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/billy1030/caddygate/internal/store"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

// --- Docker Override Delete ---

func (s *Server) handleDeleteOverride(w http.ResponseWriter, r *http.Request) {
	rawKey := chi.URLParam(r, "matchKey")
	matchKey, err := url.PathUnescape(rawKey)
	if err != nil || matchKey == "" {
		matchKey = rawKey
	}
	if err := s.store.DeleteDockerOverride(r.Context(), matchKey); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "override not found")
			return
		}
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, syncErr := s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "docker.override.delete", matchKey, "Removed container GUI override")
	resp := map[string]any{"ok": true}
	if syncErr != nil {
		resp["sync_warning"] = syncErr.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

// --- DNS-01 Providers ---

func (s *Server) handleListDNSProviders(w http.ResponseWriter, r *http.Request) {
	list, err := s.store.ListDNSProviders(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"providers": list})
}

func (s *Server) handleCreateDNSProvider(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name        string            `json:"name"`
		Provider    string            `json:"provider"`
		Credentials map[string]string `json:"credentials"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Provider = strings.ToLower(strings.TrimSpace(req.Provider))
	if req.Name == "" || req.Provider == "" || len(req.Credentials) == 0 {
		writeErr(w, http.StatusBadRequest, "name, provider, and credentials are required")
		return
	}

	keys := make([]string, 0, len(req.Credentials))
	for k, v := range req.Credentials {
		if strings.TrimSpace(v) != "" {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)

	rawCreds, _ := json.Marshal(req.Credentials)
	enc, err := s.cfg.Encrypt(string(rawCreds))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to encrypt credentials")
		return
	}

	saved, err := s.store.CreateDNSProvider(r.Context(), &store.DNSProvider{
		Name:           req.Name,
		Provider:       req.Provider,
		CredentialsEnc: enc,
		CredentialKeys: keys,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.recordAudit(r, "dns_provider.create", saved.Name, "Provider: "+saved.Provider)
	writeJSON(w, http.StatusCreated, map[string]any{"provider": saved})
}

func (s *Server) handleDeleteDNSProvider(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.store.DeleteDNSProvider(r.Context(), id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "DNS provider not found")
			return
		}
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, _ = s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "dns_provider.delete", id, "Deleted DNS-01 provider")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- Custom Certificates & Domain TLS Overview ---

type domainTLSStatus struct {
	Domain    string     `json:"domain"`
	Source    string     `json:"source"`
	TLSMode   string     `json:"tls_mode"`
	Issuer    string     `json:"issuer,omitempty"`
	Expiry    *time.Time `json:"expiry,omitempty"`
	NextRenew *time.Time `json:"next_renew,omitempty"`
}

type managedCertInfo struct {
	Issuer    string
	NotAfter  time.Time
	NextRenew time.Time
}

// loadCaddyManagedCerts scans Caddy's certificate storage directory and parses active X.509 certs
// to report real issuer, expiry, and next renewal time (Caddy renews at 2/3 of cert lifetime).
func loadCaddyManagedCerts() map[string]managedCertInfo {
	out := map[string]managedCertInfo{}
	xdg := os.Getenv("XDG_DATA_HOME")
	if xdg == "" {
		xdg = "/data"
	}
	root := filepath.Join(xdg, "caddy", "certificates")
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(d.Name(), ".crt") {
			return nil
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		block, _ := pem.Decode(raw)
		if block == nil {
			return nil
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return nil
		}
		lifetime := cert.NotAfter.Sub(cert.NotBefore)
		// Caddy default renewal window is 1/3 before expiry (= 2/3 of lifetime elapsed)
		nextRenew := cert.NotBefore.Add((lifetime * 2) / 3).UTC()
		issuer := cert.Issuer.CommonName
		if issuer == "" && len(cert.Issuer.Organization) > 0 {
			issuer = cert.Issuer.Organization[0]
		}
		info := managedCertInfo{
			Issuer:    issuer,
			NotAfter:  cert.NotAfter.UTC(),
			NextRenew: nextRenew,
		}
		names := append([]string{}, cert.DNSNames...)
		if cert.Subject.CommonName != "" {
			names = append(names, cert.Subject.CommonName)
		}
		for _, n := range names {
			key := strings.ToLower(strings.TrimSpace(n))
			if key == "" {
				continue
			}
			// Keep the newest cert if multiple exist
			if prev, exists := out[key]; !exists || info.NotAfter.After(prev.NotAfter) {
				out[key] = info
			}
		}
		return nil
	})
	return out
}

func (s *Server) handleListCerts(w http.ResponseWriter, r *http.Request) {
	certs, err := s.store.ListCustomCerts(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	certMap := map[string]store.CustomCert{}
	for i := range certs {
		certs[i].CertPEM = "" // omit large PEM body in list response
		certMap[certs[i].ID] = certs[i]
	}

	managedCerts := loadCaddyManagedCerts()
	applyManaged := func(item *domainTLSStatus, domain string) {
		clean := strings.ToLower(strings.TrimPrefix(strings.TrimPrefix(domain, "https://"), "http://"))
		if mc, ok := managedCerts[clean]; ok {
			if mc.Issuer != "" {
				item.Issuer = mc.Issuer
			}
			exp := mc.NotAfter
			ren := mc.NextRenew
			item.Expiry = &exp
			item.NextRenew = &ren
		}
	}

	// Build active domain TLS summary across GUI hosts and Docker label routes
	hosts, _ := s.store.ListProxyHosts(r.Context())
	summary := make([]domainTLSStatus, 0)
	for _, h := range hosts {
		if !h.Enabled {
			continue
		}
		for _, d := range h.Domains {
			item := domainTLSStatus{
				Domain:  d,
				Source:  "GUI: " + h.Name,
				TLSMode: h.TLSMode,
			}
			if h.TLSMode == "custom" {
				if cc, ok := certMap[h.CustomCertID]; ok {
					item.Issuer = cc.Issuer
					t := cc.NotAfter
					item.Expiry = &t
				}
			} else if h.TLSMode == "off" {
				item.Issuer = "TLS Disabled (HTTP)"
			} else {
				if h.TLSMode == "internal" {
					item.Issuer = "Caddy Local Authority"
				} else {
					item.Issuer = "Automatic ACME (Let's Encrypt / ZeroSSL)"
				}
				applyManaged(&item, d)
			}
			summary = append(summary, item)
		}
	}

	if s.docker != nil {
		for _, lr := range s.docker.LabelRoutes() {
			mode := lr.TLS
			if mode == "" {
				mode = "auto"
			}
			for _, d := range lr.Domains {
				item := domainTLSStatus{
					Domain:  d,
					Source:  "Docker: " + lr.ContainerName,
					TLSMode: mode,
					Issuer:  "Managed by Caddy",
				}
				if mode != "off" {
					applyManaged(&item, d)
				}
				summary = append(summary, item)
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"custom_certs":   certs,
		"domain_summary": summary,
	})
}

func (s *Server) handleCreateCustomCert(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name    string `json:"name"`
		CertPEM string `json:"cert_pem"`
		KeyPEM  string `json:"key_pem"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.CertPEM = strings.TrimSpace(req.CertPEM)
	req.KeyPEM = strings.TrimSpace(req.KeyPEM)
	if req.Name == "" || req.CertPEM == "" || req.KeyPEM == "" {
		writeErr(w, http.StatusBadRequest, "name, cert_pem, and key_pem are required")
		return
	}

	// Validate matching cert + private key pair
	if _, err := tls.X509KeyPair([]byte(req.CertPEM), []byte(req.KeyPEM)); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid certificate/key pair: "+err.Error())
		return
	}

	block, _ := pem.Decode([]byte(req.CertPEM))
	if block == nil {
		writeErr(w, http.StatusBadRequest, "failed to decode PEM certificate block")
		return
	}
	parsedCert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "failed to parse X.509 certificate: "+err.Error())
		return
	}

	domains := append([]string{}, parsedCert.DNSNames...)
	if len(domains) == 0 && parsedCert.Subject.CommonName != "" {
		domains = []string{parsedCert.Subject.CommonName}
	}
	issuer := parsedCert.Issuer.CommonName
	if issuer == "" && len(parsedCert.Issuer.Organization) > 0 {
		issuer = parsedCert.Issuer.Organization[0]
	}

	id := uuid.NewString()
	certsDir := filepath.Join(s.cfg.DataDir, "certs")
	if err := os.MkdirAll(certsDir, 0o700); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to create certs directory")
		return
	}
	certPath := filepath.Join(certsDir, id+".crt")
	keyPath := filepath.Join(certsDir, id+".key")
	if err := os.WriteFile(certPath, []byte(req.CertPEM+"\n"), 0o644); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to write cert file")
		return
	}
	if err := os.WriteFile(keyPath, []byte(req.KeyPEM+"\n"), 0o600); err != nil {
		_ = os.Remove(certPath)
		writeErr(w, http.StatusInternalServerError, "failed to write key file")
		return
	}

	keyEnc, err := s.cfg.Encrypt(req.KeyPEM)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to encrypt key")
		return
	}

	saved, err := s.store.CreateCustomCert(r.Context(), &store.CustomCert{
		ID:        id,
		Name:      req.Name,
		Domains:   domains,
		Issuer:    issuer,
		NotAfter:  parsedCert.NotAfter.UTC(),
		CertPEM:   req.CertPEM,
		KeyPEMEnc: keyEnc,
		CertPath:  certPath,
		KeyPath:   keyPath,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	saved.CertPEM = ""
	s.recordAudit(r, "cert.create", saved.Name, strings.Join(saved.Domains, ", "))
	writeJSON(w, http.StatusCreated, map[string]any{"cert": saved})
}

func (s *Server) handleDeleteCustomCert(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	existing, err := s.store.GetCustomCert(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "certificate not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := s.store.DeleteCustomCert(r.Context(), id); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	_ = os.Remove(existing.CertPath)
	_ = os.Remove(existing.KeyPath)
	_, _ = s.reconciler.Sync(r.Context(), "gui", false)
	s.recordAudit(r, "cert.delete", existing.Name, "Deleted custom PEM certificate")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
