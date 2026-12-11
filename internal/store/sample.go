package store

import (
	"context"

	"golang.org/x/crypto/bcrypt"
)

// SeedSampleConfig idempotently populates the database with a full-set sample configuration
// (global settings, access list, docker override for whoami, and 5 proxy hosts).
func (s *Store) SeedSampleConfig(ctx context.Context) (int, error) {
	// 1. Global Settings (only set defaults if empty)
	if gs, err := s.GetGlobalSettings(ctx); err == nil && gs.ACMEEmail == "" {
		gs.ACMEEmail = "admin@example.com"
		gs.ACMEStaging = true
		if _, err := s.UpdateGlobalSettings(ctx, gs); err != nil {
			return 0, err
		}
	}

	// 2. Sample Access List (LAN Allowlist + Basic Auth demo/demo1234)
	var accessListID string
	existingALs, err := s.ListAccessLists(ctx)
	if err != nil {
		return 0, err
	}
	for _, al := range existingALs {
		if al.Name == "LAN + Demo Basic Auth" {
			accessListID = al.ID
			break
		}
	}
	if accessListID == "" {
		hash, err := bcrypt.GenerateFromPassword([]byte("demo1234"), bcrypt.DefaultCost)
		if err != nil {
			return 0, err
		}
		createdAL, err := s.CreateAccessList(ctx, &AccessList{
			Name:       "LAN + Demo Basic Auth",
			AllowedIPs: []string{"127.0.0.1/32", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"},
			DeniedIPs:  []string{},
			BasicAuthUsers: []BasicAuthUser{
				{Username: "demo", PasswordHash: string(hash)},
			},
		})
		if err != nil {
			return 0, err
		}
		accessListID = createdAL.ID
	}

	// 3. Sample Docker Override for the label-managed `whoami` container
	if _, err := s.UpsertDockerOverride(ctx, &DockerOverride{
		MatchKey:      "caddygate:whoami",
		Enabled:       true,
		ExtraDomains:  []string{"whoami-alt.local"},
		TLSMode:       "internal",
		CustomHeaders: map[string]string{"X-Override": "CaddyGate-GUI"},
		RawDirectives: "encode gzip zstd",
	}); err != nil {
		return 0, err
	}

	// 4. Full Set of Sample Proxy Hosts (deduplicated by Name)
	existingHosts, err := s.ListProxyHosts(ctx)
	if err != nil {
		return 0, err
	}
	existingNames := map[string]bool{}
	for _, h := range existingHosts {
		existingNames[h.Name] = true
	}

	sampleHosts := []ProxyHost{
		{
			Name:            "Sample Web (Nginx)",
			Domains:         []string{"web.local"},
			Upstreams:       []string{"sample-web:80"},
			Enabled:         true,
			TLSMode:         "internal",
			AccessListID:    accessListID,
			SecurityHeaders: true,
			WebSockets:      true,
			CustomHeaders:   map[string]string{"X-Proxied-By": "CaddyGate"},
			RawDirectives:   "encode gzip zstd",
			DockerContainer: "sample-web",
		},
		{
			Name:            "Full-Stack Demo (Web + /api)",
			Domains:         []string{"app.local"},
			Upstreams:       []string{"sample-web:80"},
			Enabled:         true,
			TLSMode:         "internal",
			SecurityHeaders: true,
			LBPolicy:        "round_robin",
			HealthCheckPath: "/",
			WebSockets:      true,
			PathRoutes: []PathRoute{
				{Path: "/api/*", Upstreams: []string{"sample-api:5678"}, StripPrefix: true},
			},
			RateLimit: &RateLimitConfig{Enabled: true, Events: 120, Window: "1m"},
		},
		{
			Name:            "Sample API Direct",
			Domains:         []string{"api.local"},
			Upstreams:       []string{"sample-api:5678"},
			Enabled:         true,
			TLSMode:         "internal",
			SecurityHeaders: true,
			WebSockets:      true,
			DockerContainer: "sample-api",
		},
		{
			Name:     "WWW Redirect Sample",
			Domains:  []string{"www.app.local"},
			Enabled:  true,
			TLSMode:  "internal",
			Redirect: &RedirectConfig{Enabled: true, Target: "https://app.local{uri}", Code: 301},
		},
		{
			Name:            "CaddyGate Admin (Self-Proxy)",
			Domains:         []string{"proxy.local"},
			Upstreams:       []string{"127.0.0.1:8080"},
			Enabled:         true,
			TLSMode:         "internal",
			SecurityHeaders: true,
			WebSockets:      true,
		},
	}

	created := 0
	for _, h := range sampleHosts {
		if existingNames[h.Name] {
			continue
		}
		hCopy := h
		if _, err := s.CreateProxyHost(ctx, &hCopy); err != nil {
			return created, err
		}
		created++
	}
	return created, nil
}
