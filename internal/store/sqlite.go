package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	_ "modernc.org/sqlite"
)

var ErrNotFound = errors.New("not found")

// Store wraps the SQLite database connection.
type Store struct {
	db *sql.DB
}

// Open opens (or creates) the SQLite database in dataDir and runs migrations.
func Open(dataDir string) (*Store, error) {
	dbPath := filepath.Join(dataDir, "caddygate.db")
	legacyPath := filepath.Join(dataDir, "caddydock.db")
	// Seamlessly migrate legacy caddydock.db -> caddygate.db preserving existing users & hosts
	if _, err := os.Stat(dbPath); os.IsNotExist(err) {
		if _, err2 := os.Stat(legacyPath); err2 == nil {
			_ = os.Rename(legacyPath, dbPath)
			_ = os.Rename(legacyPath+"-wal", dbPath+"-wal")
			_ = os.Rename(legacyPath+"-shm", dbPath+"-shm")
		}
	}
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)", dbPath)
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	db.SetMaxOpenConns(1) // SQLite works best with single writer conn in WAL mode

	s := &Store{db: db}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite: %w", err)
	}
	return s, nil
}

// Close closes the database connection.
func (s *Store) Close() error {
	return s.db.Close()
}

func (s *Store) migrate() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS users (
			id TEXT PRIMARY KEY,
			username TEXT UNIQUE NOT NULL,
			password_hash TEXT NOT NULL,
			role TEXT NOT NULL DEFAULT 'admin',
			created_at DATETIME NOT NULL,
			updated_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS proxy_hosts (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			domains_json TEXT NOT NULL,
			upstreams_json TEXT NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			tls_mode TEXT NOT NULL DEFAULT 'auto',
			dns_provider_id TEXT NOT NULL DEFAULT '',
			custom_cert_id TEXT NOT NULL DEFAULT '',
			websockets INTEGER NOT NULL DEFAULT 1,
			insecure_skip_verify INTEGER NOT NULL DEFAULT 0,
			preserve_host INTEGER NOT NULL DEFAULT 0,
			custom_headers_json TEXT NOT NULL DEFAULT '{}',
			raw_directives TEXT NOT NULL DEFAULT '',
			docker_container TEXT NOT NULL DEFAULT '',
			created_at DATETIME NOT NULL,
			updated_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS docker_overrides (
			id TEXT PRIMARY KEY,
			match_key TEXT UNIQUE NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			disable_label_route INTEGER NOT NULL DEFAULT 0,
			extra_domains_json TEXT NOT NULL DEFAULT '[]',
			tls_mode TEXT NOT NULL DEFAULT '',
			custom_headers_json TEXT NOT NULL DEFAULT '{}',
			raw_directives TEXT NOT NULL DEFAULT '',
			created_at DATETIME NOT NULL,
			updated_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS dns_providers (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			provider TEXT NOT NULL,
			credentials_enc TEXT NOT NULL,
			credential_keys_json TEXT NOT NULL DEFAULT '[]',
			created_at DATETIME NOT NULL,
			updated_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS custom_certs (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			domains_json TEXT NOT NULL DEFAULT '[]',
			issuer TEXT NOT NULL DEFAULT '',
			not_after DATETIME NOT NULL,
			cert_pem TEXT NOT NULL,
			key_pem_enc TEXT NOT NULL,
			cert_path TEXT NOT NULL,
			key_path TEXT NOT NULL,
			created_at DATETIME NOT NULL,
			updated_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS access_lists (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			allowed_ips_json TEXT NOT NULL DEFAULT '[]',
			denied_ips_json TEXT NOT NULL DEFAULT '[]',
			basic_auth_json TEXT NOT NULL DEFAULT '[]',
			created_at DATETIME NOT NULL,
			updated_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS global_settings (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			acme_email TEXT NOT NULL DEFAULT '',
			acme_staging INTEGER NOT NULL DEFAULT 0,
			auto_https TEXT NOT NULL DEFAULT '',
			default_dns_provider_id TEXT NOT NULL DEFAULT '',
			access_log_path TEXT NOT NULL DEFAULT '',
			extra_global_conf TEXT NOT NULL DEFAULT ''
		);`,
		`INSERT OR IGNORE INTO global_settings (id) VALUES (1);`,
		`CREATE TABLE IF NOT EXISTS config_snapshots (
			id TEXT PRIMARY KEY,
			caddyfile TEXT NOT NULL,
			trigger_source TEXT NOT NULL,
			applied INTEGER NOT NULL DEFAULT 0,
			error_msg TEXT NOT NULL DEFAULT '',
			created_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS api_keys (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			prefix TEXT NOT NULL,
			key_hash TEXT UNIQUE NOT NULL,
			last_used_at DATETIME,
			created_at DATETIME NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS audit_logs (
			id TEXT PRIMARY KEY,
			actor TEXT NOT NULL,
			action TEXT NOT NULL,
			target TEXT NOT NULL,
			details TEXT NOT NULL DEFAULT '',
			created_at DATETIME NOT NULL
		);`,
	}

	for _, stmt := range stmts {
		if _, err := s.db.Exec(stmt); err != nil {
			return err
		}
	}

	// Safe idempotent column additions for upgrading Phase 1/2 databases
	alterStmts := []string{
		`ALTER TABLE proxy_hosts ADD COLUMN dns_provider_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN custom_cert_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN access_list_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN security_headers INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE proxy_hosts ADD COLUMN lb_policy TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN health_check_path TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN path_routes_json TEXT NOT NULL DEFAULT '[]'`,
		`ALTER TABLE proxy_hosts ADD COLUMN forward_auth_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN rate_limit_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN redirect_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE proxy_hosts ADD COLUMN waf_json TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE global_settings ADD COLUMN default_dns_provider_id TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE global_settings ADD COLUMN internal_cert_lifetime TEXT NOT NULL DEFAULT '90d'`,
	}
	for _, stmt := range alterStmts {
		if _, err := s.db.Exec(stmt); err != nil && !strings.Contains(err.Error(), "duplicate column name") {
			return err
		}
	}

	// Migrate legacy sample host/override names from CaddyDock -> CaddyGate
	_, _ = s.db.Exec(`UPDATE proxy_hosts SET name = REPLACE(name, 'CaddyDock', 'CaddyGate') WHERE name LIKE '%CaddyDock%'`)
	_, _ = s.db.Exec(`UPDATE proxy_hosts SET custom_headers_json = REPLACE(custom_headers_json, 'CaddyDock', 'CaddyGate') WHERE custom_headers_json LIKE '%CaddyDock%'`)
	_, _ = s.db.Exec(`UPDATE docker_overrides SET match_key = 'caddygate:whoami' WHERE match_key = 'caddydock:whoami'`)
	_, _ = s.db.Exec(`UPDATE docker_overrides SET custom_headers_json = REPLACE(custom_headers_json, 'CaddyDock', 'CaddyGate') WHERE custom_headers_json LIKE '%CaddyDock%'`)

	return nil
}

// --- Users ---

func (s *Store) CountUsers(ctx context.Context) (int, error) {
	var count int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&count)
	return count, err
}

func (s *Store) CreateUser(ctx context.Context, username, passwordHash, role string) (*User, error) {
	now := time.Now().UTC()
	u := &User{
		ID:           uuid.NewString(),
		Username:     username,
		PasswordHash: passwordHash,
		Role:         role,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
		u.ID, u.Username, u.PasswordHash, u.Role, u.CreatedAt, u.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return u, nil
}

func (s *Store) GetUserByUsername(ctx context.Context, username string) (*User, error) {
	u := &User{}
	err := s.db.QueryRowContext(ctx,
		`SELECT id, username, password_hash, role, created_at, updated_at FROM users WHERE username = ?`,
		username,
	).Scan(&u.ID, &u.Username, &u.PasswordHash, &u.Role, &u.CreatedAt, &u.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return u, err
}

func (s *Store) GetUserByID(ctx context.Context, id string) (*User, error) {
	u := &User{}
	err := s.db.QueryRowContext(ctx,
		`SELECT id, username, password_hash, role, created_at, updated_at FROM users WHERE id = ?`,
		id,
	).Scan(&u.ID, &u.Username, &u.PasswordHash, &u.Role, &u.CreatedAt, &u.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return u, err
}

// --- Proxy Hosts ---

func (s *Store) ListProxyHosts(ctx context.Context) ([]ProxyHost, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, name, domains_json, upstreams_json, enabled, tls_mode,
		       dns_provider_id, custom_cert_id, access_list_id, security_headers,
		       lb_policy, health_check_path, path_routes_json, forward_auth_json,
		       rate_limit_json, redirect_json, waf_json, websockets,
		       insecure_skip_verify, preserve_host, custom_headers_json, raw_directives,
		       docker_container, created_at, updated_at
		FROM proxy_hosts ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	hosts := make([]ProxyHost, 0)
	for rows.Next() {
		h, err := scanProxyHost(rows)
		if err != nil {
			return nil, err
		}
		hosts = append(hosts, *h)
	}
	return hosts, rows.Err()
}

func (s *Store) GetProxyHost(ctx context.Context, id string) (*ProxyHost, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, name, domains_json, upstreams_json, enabled, tls_mode,
		       dns_provider_id, custom_cert_id, access_list_id, security_headers,
		       lb_policy, health_check_path, path_routes_json, forward_auth_json,
		       rate_limit_json, redirect_json, waf_json, websockets,
		       insecure_skip_verify, preserve_host, custom_headers_json, raw_directives,
		       docker_container, created_at, updated_at
		FROM proxy_hosts WHERE id = ?
	`, id)
	h, err := scanProxyHost(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return h, err
}

func (s *Store) CreateProxyHost(ctx context.Context, h *ProxyHost) (*ProxyHost, error) {
	now := time.Now().UTC()
	h.ID = uuid.NewString()
	h.CreatedAt = now
	h.UpdatedAt = now
	if h.TLSMode == "" {
		h.TLSMode = "auto"
	}
	if h.CustomHeaders == nil {
		h.CustomHeaders = map[string]string{}
	}
	if h.PathRoutes == nil {
		h.PathRoutes = []PathRoute{}
	}

	domainsJSON, _ := json.Marshal(h.Domains)
	upstreamsJSON, _ := json.Marshal(h.Upstreams)
	headersJSON, _ := json.Marshal(h.CustomHeaders)
	pathRoutesJSON, _ := json.Marshal(h.PathRoutes)
	forwardAuthJSON := marshalOptionalJSON(h.ForwardAuth)
	rateLimitJSON := marshalOptionalJSON(h.RateLimit)
	redirectJSON := marshalOptionalJSON(h.Redirect)
	wafJSON := marshalOptionalJSON(h.WAF)

	_, err := s.db.ExecContext(ctx, `
		INSERT INTO proxy_hosts (
			id, name, domains_json, upstreams_json, enabled, tls_mode,
			dns_provider_id, custom_cert_id, access_list_id, security_headers,
			lb_policy, health_check_path, path_routes_json, forward_auth_json,
			rate_limit_json, redirect_json, waf_json, websockets,
			insecure_skip_verify, preserve_host, custom_headers_json, raw_directives,
			docker_container, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`,
		h.ID, h.Name, string(domainsJSON), string(upstreamsJSON), boolToInt(h.Enabled),
		h.TLSMode, h.DNSProviderID, h.CustomCertID, h.AccessListID, boolToInt(h.SecurityHeaders),
		h.LBPolicy, h.HealthCheckPath, string(pathRoutesJSON), forwardAuthJSON,
		rateLimitJSON, redirectJSON, wafJSON, boolToInt(h.WebSockets),
		boolToInt(h.InsecureSkipVerify), boolToInt(h.PreserveHost), string(headersJSON),
		h.RawDirectives, h.DockerContainer, h.CreatedAt, h.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return h, nil
}

func (s *Store) UpdateProxyHost(ctx context.Context, h *ProxyHost) (*ProxyHost, error) {
	h.UpdatedAt = time.Now().UTC()
	if h.TLSMode == "" {
		h.TLSMode = "auto"
	}
	if h.CustomHeaders == nil {
		h.CustomHeaders = map[string]string{}
	}
	if h.PathRoutes == nil {
		h.PathRoutes = []PathRoute{}
	}

	domainsJSON, _ := json.Marshal(h.Domains)
	upstreamsJSON, _ := json.Marshal(h.Upstreams)
	headersJSON, _ := json.Marshal(h.CustomHeaders)
	pathRoutesJSON, _ := json.Marshal(h.PathRoutes)
	forwardAuthJSON := marshalOptionalJSON(h.ForwardAuth)
	rateLimitJSON := marshalOptionalJSON(h.RateLimit)
	redirectJSON := marshalOptionalJSON(h.Redirect)
	wafJSON := marshalOptionalJSON(h.WAF)

	res, err := s.db.ExecContext(ctx, `
		UPDATE proxy_hosts SET
			name = ?, domains_json = ?, upstreams_json = ?, enabled = ?, tls_mode = ?,
			dns_provider_id = ?, custom_cert_id = ?, access_list_id = ?, security_headers = ?,
			lb_policy = ?, health_check_path = ?, path_routes_json = ?, forward_auth_json = ?,
			rate_limit_json = ?, redirect_json = ?, waf_json = ?, websockets = ?,
			insecure_skip_verify = ?, preserve_host = ?,
			custom_headers_json = ?, raw_directives = ?, docker_container = ?, updated_at = ?
		WHERE id = ?
	`,
		h.Name, string(domainsJSON), string(upstreamsJSON), boolToInt(h.Enabled),
		h.TLSMode, h.DNSProviderID, h.CustomCertID, h.AccessListID, boolToInt(h.SecurityHeaders),
		h.LBPolicy, h.HealthCheckPath, string(pathRoutesJSON), forwardAuthJSON,
		rateLimitJSON, redirectJSON, wafJSON, boolToInt(h.WebSockets),
		boolToInt(h.InsecureSkipVerify), boolToInt(h.PreserveHost), string(headersJSON),
		h.RawDirectives, h.DockerContainer, h.UpdatedAt, h.ID,
	)
	if err != nil {
		return nil, err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return nil, ErrNotFound
	}
	return s.GetProxyHost(ctx, h.ID)
}

func (s *Store) DeleteProxyHost(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM proxy_hosts WHERE id = ?`, id)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	return nil
}

// --- Docker Overrides ---

func (s *Store) ListDockerOverrides(ctx context.Context) ([]DockerOverride, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, match_key, enabled, disable_label_route, extra_domains_json,
		       tls_mode, custom_headers_json, raw_directives, created_at, updated_at
		FROM docker_overrides ORDER BY match_key ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]DockerOverride, 0)
	for rows.Next() {
		var o DockerOverride
		var enabled, disableLabel int
		var extraDomainsJSON, headersJSON string
		if err := rows.Scan(
			&o.ID, &o.MatchKey, &enabled, &disableLabel, &extraDomainsJSON,
			&o.TLSMode, &headersJSON, &o.RawDirectives, &o.CreatedAt, &o.UpdatedAt,
		); err != nil {
			return nil, err
		}
		o.Enabled = enabled == 1
		o.DisableLabelRoute = disableLabel == 1
		_ = json.Unmarshal([]byte(extraDomainsJSON), &o.ExtraDomains)
		_ = json.Unmarshal([]byte(headersJSON), &o.CustomHeaders)
		if o.ExtraDomains == nil {
			o.ExtraDomains = []string{}
		}
		if o.CustomHeaders == nil {
			o.CustomHeaders = map[string]string{}
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

func (s *Store) UpsertDockerOverride(ctx context.Context, o *DockerOverride) (*DockerOverride, error) {
	now := time.Now().UTC()
	if o.ID == "" {
		o.ID = uuid.NewString()
	}
	if o.ExtraDomains == nil {
		o.ExtraDomains = []string{}
	}
	if o.CustomHeaders == nil {
		o.CustomHeaders = map[string]string{}
	}
	extraDomainsJSON, _ := json.Marshal(o.ExtraDomains)
	headersJSON, _ := json.Marshal(o.CustomHeaders)

	_, err := s.db.ExecContext(ctx, `
		INSERT INTO docker_overrides (
			id, match_key, enabled, disable_label_route, extra_domains_json,
			tls_mode, custom_headers_json, raw_directives, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(match_key) DO UPDATE SET
			enabled = excluded.enabled,
			disable_label_route = excluded.disable_label_route,
			extra_domains_json = excluded.extra_domains_json,
			tls_mode = excluded.tls_mode,
			custom_headers_json = excluded.custom_headers_json,
			raw_directives = excluded.raw_directives,
			updated_at = excluded.updated_at
	`,
		o.ID, o.MatchKey, boolToInt(o.Enabled), boolToInt(o.DisableLabelRoute),
		string(extraDomainsJSON), o.TLSMode, string(headersJSON), o.RawDirectives, now, now,
	)
	if err != nil {
		return nil, err
	}
	o.UpdatedAt = now
	return o, nil
}

func (s *Store) DeleteDockerOverride(ctx context.Context, matchKey string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM docker_overrides WHERE match_key = ?`, matchKey)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	return nil
}

// --- DNS Providers ---

func (s *Store) ListDNSProviders(ctx context.Context) ([]DNSProvider, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, name, provider, credentials_enc, credential_keys_json, created_at, updated_at
		FROM dns_providers ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]DNSProvider, 0)
	for rows.Next() {
		var p DNSProvider
		var keysJSON string
		if err := rows.Scan(&p.ID, &p.Name, &p.Provider, &p.CredentialsEnc, &keysJSON, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(keysJSON), &p.CredentialKeys)
		if p.CredentialKeys == nil {
			p.CredentialKeys = []string{}
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) CreateDNSProvider(ctx context.Context, p *DNSProvider) (*DNSProvider, error) {
	now := time.Now().UTC()
	p.ID = uuid.NewString()
	p.CreatedAt = now
	p.UpdatedAt = now
	keysJSON, _ := json.Marshal(p.CredentialKeys)

	_, err := s.db.ExecContext(ctx, `
		INSERT INTO dns_providers (id, name, provider, credentials_enc, credential_keys_json, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`, p.ID, p.Name, p.Provider, p.CredentialsEnc, string(keysJSON), p.CreatedAt, p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return p, nil
}

func (s *Store) DeleteDNSProvider(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM dns_providers WHERE id = ?`, id)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	return nil
}

// --- Custom Certificates ---

func (s *Store) ListCustomCerts(ctx context.Context) ([]CustomCert, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, name, domains_json, issuer, not_after, cert_pem, key_pem_enc, cert_path, key_path, created_at, updated_at
		FROM custom_certs ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]CustomCert, 0)
	for rows.Next() {
		var c CustomCert
		var domainsJSON string
		if err := rows.Scan(
			&c.ID, &c.Name, &domainsJSON, &c.Issuer, &c.NotAfter,
			&c.CertPEM, &c.KeyPEMEnc, &c.CertPath, &c.KeyPath, &c.CreatedAt, &c.UpdatedAt,
		); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(domainsJSON), &c.Domains)
		if c.Domains == nil {
			c.Domains = []string{}
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) CreateCustomCert(ctx context.Context, c *CustomCert) (*CustomCert, error) {
	now := time.Now().UTC()
	if c.ID == "" {
		c.ID = uuid.NewString()
	}
	c.CreatedAt = now
	c.UpdatedAt = now
	domainsJSON, _ := json.Marshal(c.Domains)

	_, err := s.db.ExecContext(ctx, `
		INSERT INTO custom_certs (
			id, name, domains_json, issuer, not_after, cert_pem, key_pem_enc, cert_path, key_path, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, c.ID, c.Name, string(domainsJSON), c.Issuer, c.NotAfter, c.CertPEM, c.KeyPEMEnc, c.CertPath, c.KeyPath, c.CreatedAt, c.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return c, nil
}

func (s *Store) GetCustomCert(ctx context.Context, id string) (*CustomCert, error) {
	var c CustomCert
	var domainsJSON string
	err := s.db.QueryRowContext(ctx, `
		SELECT id, name, domains_json, issuer, not_after, cert_pem, key_pem_enc, cert_path, key_path, created_at, updated_at
		FROM custom_certs WHERE id = ?
	`, id).Scan(
		&c.ID, &c.Name, &domainsJSON, &c.Issuer, &c.NotAfter,
		&c.CertPEM, &c.KeyPEMEnc, &c.CertPath, &c.KeyPath, &c.CreatedAt, &c.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal([]byte(domainsJSON), &c.Domains)
	return &c, nil
}

func (s *Store) DeleteCustomCert(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM custom_certs WHERE id = ?`, id)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	return nil
}

// --- Global Settings ---

func (s *Store) GetGlobalSettings(ctx context.Context) (*GlobalSettings, error) {
	gs := &GlobalSettings{}
	var staging int
	err := s.db.QueryRowContext(ctx, `
		SELECT acme_email, acme_staging, auto_https, default_dns_provider_id, internal_cert_lifetime, access_log_path, extra_global_conf
		FROM global_settings WHERE id = 1
	`).Scan(&gs.ACMEEmail, &staging, &gs.AutoHTTPS, &gs.DefaultDNSProviderID, &gs.InternalCertLifetime, &gs.AccessLogPath, &gs.ExtraGlobalConf)
	if err != nil {
		return nil, err
	}
	gs.ACMEStaging = staging == 1
	if gs.InternalCertLifetime == "" {
		gs.InternalCertLifetime = "90d"
	}
	return gs, nil
}

func (s *Store) UpdateGlobalSettings(ctx context.Context, gs *GlobalSettings) (*GlobalSettings, error) {
	if gs.InternalCertLifetime == "" {
		gs.InternalCertLifetime = "90d"
	}
	_, err := s.db.ExecContext(ctx, `
		UPDATE global_settings SET
			acme_email = ?, acme_staging = ?, auto_https = ?,
			default_dns_provider_id = ?, internal_cert_lifetime = ?, access_log_path = ?, extra_global_conf = ?
		WHERE id = 1
	`, gs.ACMEEmail, boolToInt(gs.ACMEStaging), gs.AutoHTTPS, gs.DefaultDNSProviderID, gs.InternalCertLifetime, gs.AccessLogPath, gs.ExtraGlobalConf)
	if err != nil {
		return nil, err
	}
	return gs, nil
}

// --- Config Snapshots ---

func (s *Store) SaveSnapshot(ctx context.Context, snap *ConfigSnapshot) (*ConfigSnapshot, error) {
	snap.ID = uuid.NewString()
	snap.CreatedAt = time.Now().UTC()
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO config_snapshots (id, caddyfile, trigger_source, applied, error_msg, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`, snap.ID, snap.Caddyfile, snap.Trigger, boolToInt(snap.Applied), snap.ErrorMsg, snap.CreatedAt)
	if err != nil {
		return nil, err
	}
	return snap, nil
}

func (s *Store) ListSnapshots(ctx context.Context, limit int) ([]ConfigSnapshot, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, caddyfile, trigger_source, applied, error_msg, created_at
		FROM config_snapshots ORDER BY created_at DESC LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ConfigSnapshot, 0)
	for rows.Next() {
		var snap ConfigSnapshot
		var applied int
		if err := rows.Scan(&snap.ID, &snap.Caddyfile, &snap.Trigger, &applied, &snap.ErrorMsg, &snap.CreatedAt); err != nil {
			return nil, err
		}
		snap.Applied = applied == 1
		out = append(out, snap)
	}
	return out, rows.Err()
}

func (s *Store) GetSnapshot(ctx context.Context, id string) (*ConfigSnapshot, error) {
	var snap ConfigSnapshot
	var applied int
	err := s.db.QueryRowContext(ctx, `
		SELECT id, caddyfile, trigger_source, applied, error_msg, created_at
		FROM config_snapshots WHERE id = ?
	`, id).Scan(&snap.ID, &snap.Caddyfile, &snap.Trigger, &applied, &snap.ErrorMsg, &snap.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	snap.Applied = applied == 1
	return &snap, nil
}

// --- API Keys ---

func (s *Store) ListAPIKeys(ctx context.Context) ([]APIKey, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, name, prefix, key_hash, last_used_at, created_at
		FROM api_keys ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]APIKey, 0)
	for rows.Next() {
		var k APIKey
		var lastUsed sql.NullTime
		if err := rows.Scan(&k.ID, &k.Name, &k.Prefix, &k.KeyHash, &lastUsed, &k.CreatedAt); err != nil {
			return nil, err
		}
		if lastUsed.Valid {
			t := lastUsed.Time
			k.LastUsedAt = &t
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (s *Store) CreateAPIKey(ctx context.Context, name, prefix, keyHash string) (*APIKey, error) {
	k := &APIKey{
		ID:        uuid.NewString(),
		Name:      name,
		Prefix:    prefix,
		KeyHash:   keyHash,
		CreatedAt: time.Now().UTC(),
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO api_keys (id, name, prefix, key_hash, created_at) VALUES (?, ?, ?, ?, ?)
	`, k.ID, k.Name, k.Prefix, k.KeyHash, k.CreatedAt)
	if err != nil {
		return nil, err
	}
	return k, nil
}

func (s *Store) GetAPIKeyByHash(ctx context.Context, keyHash string) (*APIKey, error) {
	var k APIKey
	var lastUsed sql.NullTime
	err := s.db.QueryRowContext(ctx, `
		SELECT id, name, prefix, key_hash, last_used_at, created_at
		FROM api_keys WHERE key_hash = ?
	`, keyHash).Scan(&k.ID, &k.Name, &k.Prefix, &k.KeyHash, &lastUsed, &k.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	_, _ = s.db.ExecContext(ctx, `UPDATE api_keys SET last_used_at = ? WHERE id = ?`, now, k.ID)
	k.LastUsedAt = &now
	return &k, nil
}

func (s *Store) DeleteAPIKey(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM api_keys WHERE id = ?`, id)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	return nil
}

// --- Audit Logs ---

func (s *Store) AddAuditEntry(ctx context.Context, actor, action, target, details string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO audit_logs (id, actor, action, target, details, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`, uuid.NewString(), actor, action, target, details, time.Now().UTC())
	return err
}

func (s *Store) ListAuditLogs(ctx context.Context, limit int) ([]AuditEntry, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, actor, action, target, details, created_at
		FROM audit_logs ORDER BY created_at DESC LIMIT ?
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]AuditEntry, 0)
	for rows.Next() {
		var e AuditEntry
		if err := rows.Scan(&e.ID, &e.Actor, &e.Action, &e.Target, &e.Details, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// --- Helpers ---

type scanner interface {
	Scan(dest ...any) error
}

func scanProxyHost(sc scanner) (*ProxyHost, error) {
	var h ProxyHost
	var domainsJSON, upstreamsJSON, headersJSON string
	var pathRoutesJSON, forwardAuthJSON, rateLimitJSON, redirectJSON, wafJSON string
	var enabled, secHeaders, websockets, insecureSkip, preserveHost int

	err := sc.Scan(
		&h.ID, &h.Name, &domainsJSON, &upstreamsJSON, &enabled, &h.TLSMode,
		&h.DNSProviderID, &h.CustomCertID, &h.AccessListID, &secHeaders,
		&h.LBPolicy, &h.HealthCheckPath, &pathRoutesJSON, &forwardAuthJSON,
		&rateLimitJSON, &redirectJSON, &wafJSON, &websockets, &insecureSkip, &preserveHost,
		&headersJSON, &h.RawDirectives, &h.DockerContainer, &h.CreatedAt, &h.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	h.Enabled = enabled == 1
	h.SecurityHeaders = secHeaders == 1
	h.WebSockets = websockets == 1
	h.InsecureSkipVerify = insecureSkip == 1
	h.PreserveHost = preserveHost == 1
	_ = json.Unmarshal([]byte(domainsJSON), &h.Domains)
	_ = json.Unmarshal([]byte(upstreamsJSON), &h.Upstreams)
	_ = json.Unmarshal([]byte(headersJSON), &h.CustomHeaders)
	_ = json.Unmarshal([]byte(pathRoutesJSON), &h.PathRoutes)
	if forwardAuthJSON != "" {
		var fa ForwardAuthConfig
		if json.Unmarshal([]byte(forwardAuthJSON), &fa) == nil {
			h.ForwardAuth = &fa
		}
	}
	if rateLimitJSON != "" {
		var rl RateLimitConfig
		if json.Unmarshal([]byte(rateLimitJSON), &rl) == nil {
			h.RateLimit = &rl
		}
	}
	if redirectJSON != "" {
		var rd RedirectConfig
		if json.Unmarshal([]byte(redirectJSON), &rd) == nil {
			h.Redirect = &rd
		}
	}
	if wafJSON != "" {
		var wf WAFConfig
		if json.Unmarshal([]byte(wafJSON), &wf) == nil {
			h.WAF = &wf
		}
	}
	if h.Domains == nil {
		h.Domains = []string{}
	}
	if h.Upstreams == nil {
		h.Upstreams = []string{}
	}
	if h.CustomHeaders == nil {
		h.CustomHeaders = map[string]string{}
	}
	if h.PathRoutes == nil {
		h.PathRoutes = []PathRoute{}
	}
	return &h, nil
}

func marshalOptionalJSON(v any) string {
	if v == nil {
		return ""
	}
	b, err := json.Marshal(v)
	if err != nil || string(b) == "null" {
		return ""
	}
	return string(b)
}

// --- Access Lists ---

func (s *Store) ListAccessLists(ctx context.Context) ([]AccessList, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, name, allowed_ips_json, denied_ips_json, basic_auth_json, created_at, updated_at
		FROM access_lists ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]AccessList, 0)
	for rows.Next() {
		var al AccessList
		var allowJSON, denyJSON, authJSON string
		if err := rows.Scan(&al.ID, &al.Name, &allowJSON, &denyJSON, &authJSON, &al.CreatedAt, &al.UpdatedAt); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(allowJSON), &al.AllowedIPs)
		_ = json.Unmarshal([]byte(denyJSON), &al.DeniedIPs)
		_ = json.Unmarshal([]byte(authJSON), &al.BasicAuthUsers)
		if al.AllowedIPs == nil {
			al.AllowedIPs = []string{}
		}
		if al.DeniedIPs == nil {
			al.DeniedIPs = []string{}
		}
		if al.BasicAuthUsers == nil {
			al.BasicAuthUsers = []BasicAuthUser{}
		}
		out = append(out, al)
	}
	return out, rows.Err()
}

func (s *Store) CreateAccessList(ctx context.Context, al *AccessList) (*AccessList, error) {
	now := time.Now().UTC()
	al.ID = uuid.NewString()
	al.CreatedAt = now
	al.UpdatedAt = now
	if al.AllowedIPs == nil {
		al.AllowedIPs = []string{}
	}
	if al.DeniedIPs == nil {
		al.DeniedIPs = []string{}
	}
	if al.BasicAuthUsers == nil {
		al.BasicAuthUsers = []BasicAuthUser{}
	}

	allowJSON, _ := json.Marshal(al.AllowedIPs)
	denyJSON, _ := json.Marshal(al.DeniedIPs)
	authJSON, _ := json.Marshal(al.BasicAuthUsers)

	_, err := s.db.ExecContext(ctx, `
		INSERT INTO access_lists (id, name, allowed_ips_json, denied_ips_json, basic_auth_json, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`, al.ID, al.Name, string(allowJSON), string(denyJSON), string(authJSON), al.CreatedAt, al.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return al, nil
}

func (s *Store) DeleteAccessList(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM access_lists WHERE id = ?`, id)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return ErrNotFound
	}
	return nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
