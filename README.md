# CaddyGate

Hybrid **Caddy Docker Reverse Proxy, Coraza OWASP WAF & Web GUI** (`v0.3.0`) combining `caddy-docker-proxy`-style container label auto-discovery with a full-featured single-viewport web interface for proxy hosts, GUI overrides, TLS/DNS-01 certificates, OWASP CRS firewall rules, security middleware, live observability, and zero-downtime Caddy Admin API reconciliation.

## Features

- **Hybrid Config Engine:** Merges Global Settings, Docker `caddy*` labels (`{{upstreams PORT}}`), persistent GUI container overrides, and manual Proxy Hosts into a deterministic Caddyfile.
- **Zero-Downtime Reconciliation:** Dry-run validates via Caddy's `/adapt` endpoint before atomic `/load` reload, with versioned snapshots and 1-click rollback.
- **Docker Container Explorer:** Auto-discovers containers, networks, exposed ports, parsed `caddy*` labels, GUI override editor ("Customize Rules"), and 1-click "Configure Proxy".
- **Coraza WAF & OWASP CRS:** Bundled `coraza-caddy/v2` + OWASP Core Rule Set v4 with custom hot-reloadable `.conf` rule editor (import/export) and built-in OWASP CRS JSON/`.conf` browser.
- **TLS & Certificates:** Automatic HTTPS overview with X.509 expiry & next renewal day tracking, configurable internal CA lifetime (default 90d), encrypted DNS-01 providers (Cloudflare, Route53, DigitalOcean, DuckDNS, Porkbun), and custom PEM certificate upload.
- **Security & Middleware:** Reusable Access Lists (IP allow/deny + bcrypt Basic Auth), path-based routing (`handle` / `handle_path`), load balancing & active health checks, security header presets, HTTP redirects, per-IP rate limiting, and Forward Auth SSO presets (Authelia, Authentik, Tinyauth).
- **Observability & Admin Hardening:** Dashboard metrics scraped from Caddy `/metrics`, Redis-backed 15-minute live SSE JSON access log viewer, Config Studio (backup export/import + snapshot rollback), Argon2id admin auth, scoped `cdk_` API keys, and Audit Log.

## Documentation

- [English User Guide](docs/USER_GUIDE_EN.md)
- [中文使用手冊](docs/USER_GUIDE_ZH.md)
- [Technical Architecture & Scaling Guide](docs/TECH_DOCS.md)

## Quick Start (Docker Compose)

```bash
cd docker
docker compose up -d --build
```

Open **http://localhost:8080** to complete the initial admin setup.

## Local Development

```bash
# 1. Build frontend into internal/ui/dist
cd web && npm install && npm run build

# 2. Run Go unit tests
go test -v ./...

# 3. Build & run locally
go build -o bin/caddygate ./cmd/caddydock
./bin/caddygate
```
