package compiler

import (
	"strings"
	"testing"

	"github.com/billy1030/caddygate/internal/docker"
	"github.com/billy1030/caddygate/internal/store"
)

func TestCompileHybridAndConflictDetection(t *testing.T) {
	in := CompileInput{
		GlobalSettings: &store.GlobalSettings{
			ACMEEmail:            "admin@example.com",
			ACMEStaging:          true,
			DefaultDNSProviderID: "cf-1",
		},
		DockerRoutes: []docker.LabelRoute{
			{
				ContainerName: "whoami",
				MatchKey:      "stack:whoami",
				Domains:       []string{"whoami.example.com"},
				Upstream:      "whoami:80",
			},
		},
		Overrides: []store.DockerOverride{
			{
				MatchKey:      "stack:whoami",
				Enabled:       true,
				ExtraDomains:  []string{"whoami-alt.example.com"},
				TLSMode:       "internal",
				CustomHeaders: map[string]string{"X-Powered-By": "CaddyGate"},
			},
		},
		ManualHosts: []store.ProxyHost{
			{
				Name:               "Home Assistant",
				Domains:            []string{"ha.local"},
				Upstreams:          []string{"https://192.168.1.50:8123"},
				Enabled:            true,
				TLSMode:            "custom",
				CustomCertID:       "cert-1",
				InsecureSkipVerify: true,
			},
			{
				Name:          "Wildcard App",
				Domains:       []string{"*.apps.example.com"},
				Upstreams:     []string{"app:8080"},
				Enabled:       true,
				TLSMode:       "dns",
				DNSProviderID: "cf-1",
			},
			{
				Name:      "Conflicting Host",
				Domains:   []string{"whoami.example.com"},
				Upstreams: []string{"127.0.0.1:9000"},
				Enabled:   true,
				TLSMode:   "off",
			},
		},
		DNSProviders: map[string]store.DNSProvider{
			"cf-1": {
				ID:          "cf-1",
				Name:        "Cloudflare Main",
				Provider:    "cloudflare",
				Credentials: map[string]string{"api_token": "super-secret-token"},
			},
		},
		CustomCerts: map[string]store.CustomCert{
			"cert-1": {
				ID:       "cert-1",
				Name:     "LAN Cert",
				CertPath: "/data/certs/cert-1.crt",
				KeyPath:  "/data/certs/cert-1.key",
			},
		},
		RedactSecrets: true,
	}

	out := Compile(in)

	if out.SiteCount != 4 {
		t.Fatalf("expected 4 sites, got %d", out.SiteCount)
	}
	if len(out.Conflicts) != 1 {
		t.Fatalf("expected 1 domain conflict, got %d: %v", len(out.Conflicts), out.Conflicts)
	}

	checks := []string{
		"email admin@example.com",
		"acme_ca https://acme-staging-v02.api.letsencrypt.org/directory",
		"acme_dns cloudflare REDACTED",
		"whoami.example.com, whoami-alt.example.com {",
		"tls internal",
		`X-Powered-By "CaddyGate"`,
		"tls /data/certs/cert-1.crt /data/certs/cert-1.key",
		"tls_insecure_skip_verify",
		"dns cloudflare REDACTED",
		"http://whoami.example.com {",
	}
	for _, want := range checks {
		if !strings.Contains(out.Caddyfile, want) {
			t.Errorf("expected Caddyfile to contain %q\nGot:\n%s", want, out.Caddyfile)
		}
	}
	if strings.Contains(out.Caddyfile, "super-secret-token") {
		t.Errorf("expected secret token to be redacted in preview output")
	}

	// Verify unredacted mode includes real token
	in.RedactSecrets = false
	live := Compile(in)
	if !strings.Contains(live.Caddyfile, "dns cloudflare super-secret-token") {
		t.Errorf("expected unredacted Caddyfile to include real token")
	}
}

func TestCompilePhase3MiddlewareAndRouting(t *testing.T) {
	in := CompileInput{
		AccessLists: map[string]store.AccessList{
			"al-1": {
				ID:         "al-1",
				Name:       "Internal Admin",
				AllowedIPs: []string{"192.168.1.0/24"},
				DeniedIPs:  []string{"192.168.1.99"},
				BasicAuthUsers: []store.BasicAuthUser{
					{Username: "ops", PasswordHash: "$2a$10$realhashvalue"},
				},
			},
		},
		ManualHosts: []store.ProxyHost{
			{
				ID:              "host-1234",
				Name:            "Full Stack App",
				Domains:         []string{"app.example.com"},
				Upstreams:       []string{"web1:3000", "web2:3000"},
				Enabled:         true,
				TLSMode:         "auto",
				AccessListID:    "al-1",
				SecurityHeaders: true,
				LBPolicy:        "least_conn",
				HealthCheckPath: "/healthz",
				RateLimit:       &store.RateLimitConfig{Enabled: true, Events: 120, Window: "1m"},
				ForwardAuth: &store.ForwardAuthConfig{
					Enabled:     true,
					Preset:      "authelia",
					Upstream:    "authelia:9091",
					URI:         "/api/authz/forward-auth",
					CopyHeaders: []string{"Remote-User", "Remote-Groups"},
				},
				PathRoutes: []store.PathRoute{
					{Path: "/api/*", Upstreams: []string{"api:8080"}, StripPrefix: true},
				},
				WAF: &store.WAFConfig{
					Mode:          "block",
					BlockScanners: true,
				},
			},
			{
				ID:       "host-redir",
				Name:     "WWW Redirect",
				Domains:  []string{"www.example.com"},
				Enabled:  true,
				TLSMode:  "auto",
				Redirect: &store.RedirectConfig{Enabled: true, Target: "https://app.example.com{uri}", Code: 301},
			},
		},
		RedactSecrets: false,
	}

	out := Compile(in)
	if out.SiteCount != 2 {
		t.Fatalf("expected 2 sites, got %d", out.SiteCount)
	}

	wants := []string{
		"servers {",
		"metrics",
		"@al_denied remote_ip 192.168.1.99",
		"@al_not_allowed not remote_ip 192.168.1.0/24",
		"ops $2a$10$realhashvalue",
		"events 120",
		"window 1m",
		"forward_auth authelia:9091",
		"Strict-Transport-Security",
		"handle_path /api/*",
		"lb_policy least_conn",
		"health_uri /healthz",
		"order coraza_waf first",
		"load_owasp_crs",
		"SecRuleEngine On",
		"@waf_scanners path *.php *.asp *.aspx",
		"redir https://app.example.com{uri} 301",
	}
	for _, w := range wants {
		if !strings.Contains(out.Caddyfile, w) {
			t.Errorf("expected Caddyfile to contain %q\nGot:\n%s", w, out.Caddyfile)
		}
	}
}
