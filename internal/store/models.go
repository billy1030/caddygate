package store

import "time"

// User represents an admin user of CaddyGate.
type User struct {
	ID           string    `json:"id"`
	Username     string    `json:"username"`
	PasswordHash string    `json:"-"`
	Role         string    `json:"role"` // "admin"
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// BasicAuthUser stores a username and bcrypt password hash for Caddy basic_auth.
type BasicAuthUser struct {
	Username     string `json:"username"`
	Password     string `json:"password,omitempty"` // accepted on input only, never persisted
	PasswordHash string `json:"password_hash,omitempty"`
}

// AccessList is a reusable IP allow/deny + HTTP Basic Auth policy attachable to ProxyHosts.
type AccessList struct {
	ID             string          `json:"id"`
	Name           string          `json:"name"`
	AllowedIPs     []string        `json:"allowed_ips"`
	DeniedIPs      []string        `json:"denied_ips"`
	BasicAuthUsers []BasicAuthUser `json:"basic_auth_users"`
	CreatedAt      time.Time       `json:"created_at"`
	UpdatedAt      time.Time       `json:"updated_at"`
}

// PathRoute routes a specific URL path pattern to dedicated upstreams.
type PathRoute struct {
	Path        string   `json:"path"`         // e.g. "/api/*"
	Upstreams   []string `json:"upstreams"`    // e.g. ["backend:8080"]
	StripPrefix bool     `json:"strip_prefix"` // uses handle_path when true
}

// ForwardAuthConfig configures Caddy forward_auth (Authelia, Authentik, Tinyauth, or custom).
type ForwardAuthConfig struct {
	Enabled     bool     `json:"enabled"`
	Preset      string   `json:"preset"` // "authelia", "authentik", "tinyauth", "custom"
	Upstream    string   `json:"upstream"`
	URI         string   `json:"uri"`
	CopyHeaders []string `json:"copy_headers"`
}

// RateLimitConfig configures per-IP request rate limiting.
type RateLimitConfig struct {
	Enabled bool   `json:"enabled"`
	Events  int    `json:"events"` // max requests per window
	Window  string `json:"window"` // e.g. "1m", "10s"
}

// RedirectConfig turns a proxy host into an HTTP redirect (301/302/308).
type RedirectConfig struct {
	Enabled bool   `json:"enabled"`
	Target  string `json:"target"` // e.g. "https://example.com{uri}"
	Code    int    `json:"code"`   // 301, 302, 308
}

// WAFConfig configures Coraza WAF (OWASP CRS) and common PHP/ASP.NET/scanner path blocking.
type WAFConfig struct {
	Mode          string `json:"mode"`           // "", "off", "detect", "block"
	BlockScanners bool   `json:"block_scanners"` // 403 on *.php, *.asp, *.aspx, /.env, /.git, /wp-admin*, etc.
	CustomRules   string `json:"custom_rules,omitempty"`
}

// ProxyHost represents a GUI-managed reverse proxy host (manual or container-backed).
type ProxyHost struct {
	ID                 string             `json:"id"`
	Name               string             `json:"name"`
	Domains            []string           `json:"domains"`
	Upstreams          []string           `json:"upstreams"` // e.g. ["http://app:3000"] or ["192.168.1.10:8080"]
	Enabled            bool               `json:"enabled"`
	TLSMode            string             `json:"tls_mode"` // "auto", "dns", "custom", "internal", "off"
	DNSProviderID      string             `json:"dns_provider_id,omitempty"`
	CustomCertID       string             `json:"custom_cert_id,omitempty"`
	AccessListID       string             `json:"access_list_id,omitempty"`
	SecurityHeaders    bool               `json:"security_headers"`
	LBPolicy           string             `json:"lb_policy,omitempty"`         // "", "round_robin", "least_conn", "ip_hash", "random"
	HealthCheckPath    string             `json:"health_check_path,omitempty"` // e.g. "/healthz"
	PathRoutes         []PathRoute        `json:"path_routes"`
	ForwardAuth        *ForwardAuthConfig `json:"forward_auth,omitempty"`
	RateLimit          *RateLimitConfig   `json:"rate_limit,omitempty"`
	Redirect           *RedirectConfig    `json:"redirect,omitempty"`
	WAF                *WAFConfig         `json:"waf,omitempty"`
	WebSockets         bool               `json:"websockets"`
	InsecureSkipVerify bool               `json:"insecure_skip_verify"`
	PreserveHost       bool               `json:"preserve_host"`
	CustomHeaders      map[string]string  `json:"custom_headers"`
	RawDirectives      string             `json:"raw_directives"` // Advanced escape hatch
	DockerContainer    string             `json:"docker_container,omitempty"`
	CreatedAt          time.Time          `json:"created_at"`
	UpdatedAt          time.Time          `json:"updated_at"`
}

// DockerOverride layers GUI configuration on top of a label-discovered container.
type DockerOverride struct {
	ID                string            `json:"id"`
	MatchKey          string            `json:"match_key"` // Compose "project:service" or container name
	Enabled           bool              `json:"enabled"`
	DisableLabelRoute bool              `json:"disable_label_route"`
	ExtraDomains      []string          `json:"extra_domains"`
	TLSMode           string            `json:"tls_mode"` // "", "auto", "internal", "off"
	CustomHeaders     map[string]string `json:"custom_headers"`
	RawDirectives     string            `json:"raw_directives"`
	CreatedAt         time.Time         `json:"created_at"`
	UpdatedAt         time.Time         `json:"updated_at"`
}

// DNSProvider stores an encrypted DNS-01 challenge provider configuration.
type DNSProvider struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Provider       string            `json:"provider"` // cloudflare, route53, digitalocean, duckdns, porkbun
	CredentialsEnc string            `json:"-"`
	Credentials    map[string]string `json:"credentials,omitempty"`     // only populated on write or internal decrypt
	CredentialKeys []string          `json:"credential_keys,omitempty"` // safe metadata for UI listing
	CreatedAt      time.Time         `json:"created_at"`
	UpdatedAt      time.Time         `json:"updated_at"`
}

// CustomCert stores an uploaded PEM TLS certificate & encrypted private key.
type CustomCert struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Domains   []string  `json:"domains"`
	Issuer    string    `json:"issuer"`
	NotAfter  time.Time `json:"not_after"`
	CertPEM   string    `json:"cert_pem,omitempty"`
	KeyPEMEnc string    `json:"-"`
	CertPath  string    `json:"cert_path"`
	KeyPath   string    `json:"-"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// GlobalSettings stores cluster/instance-wide Caddy settings.
type GlobalSettings struct {
	ACMEEmail            string `json:"acme_email"`
	ACMEStaging          bool   `json:"acme_staging"`
	AutoHTTPS            string `json:"auto_https"` // "", "off", "disable_redirects", "ignore_loaded_certs"
	DefaultDNSProviderID string `json:"default_dns_provider_id,omitempty"`
	InternalCertLifetime string `json:"internal_cert_lifetime"` // e.g. "90d", "60d", "12h"
	AccessLogPath        string `json:"access_log_path"`
	ExtraGlobalConf      string `json:"extra_global_conf"`
}

// ConfigSnapshot records a compiled Caddyfile applied to Caddy for history/rollback.
type ConfigSnapshot struct {
	ID        string    `json:"id"`
	Caddyfile string    `json:"caddyfile"`
	Trigger   string    `json:"trigger"` // "gui", "docker", "startup", "rollback"
	Applied   bool      `json:"applied"`
	ErrorMsg  string    `json:"error_msg,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

// APIKey represents a scoped bearer token for automation/CI access.
type APIKey struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	Prefix     string     `json:"prefix"`
	KeyHash    string     `json:"-"`
	LastUsedAt *time.Time `json:"last_used_at,omitempty"`
	CreatedAt  time.Time  `json:"created_at"`
}

// AuditEntry records an administrative action for accountability.
type AuditEntry struct {
	ID        string    `json:"id"`
	Actor     string    `json:"actor"`
	Action    string    `json:"action"`
	Target    string    `json:"target"`
	Details   string    `json:"details,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}
