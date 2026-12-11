# CaddyGate

<a href="https://buymeacoffee.com/billy1030" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="50"></a>

An easy-to-use **Web GUI for Caddy Reverse Proxy & Coraza Firewall (WAF)** (`v0.3.0`) — manage Docker apps, automatic HTTPS certificates, and OWASP web attack protection from a single dashboard, with no manual config file editing required.

![CaddyGate Proxy Hosts](docs/screenshots/proxy-hosts-v2.png)

## Screenshots

| Coraza WAF & Built-In OWASP CRS Rules | TLS & Certificates (Expiry & Next Renewal) |
| :---: | :---: |
| ![Coraza WAF & OWASP CRS](docs/screenshots/waf-owasp-crs.jpg) | ![TLS & Certificates](docs/screenshots/tls-certificates.jpg) |

## Key Features

- **Docker Container Auto-Discovery:** Automatically detects running Docker containers, networks, exposed ports, and `caddy*` labels, with 1-click **Configure Proxy** and **Customize Rules** overrides.
- **Coraza WAF & OWASP CRS:** Built-in `coraza-caddy/v2` + OWASP Core Rule Set v4 to block SQL injection, XSS, PHP/ASP.NET probes, and malicious scanners. Includes a live custom `.conf` rule editor (import/export) and built-in OWASP CRS rule browser.
- **Automatic HTTPS & Certificates:** Automatic Let's Encrypt / internal CA HTTPS with X.509 expiry & next renewal day tracking, configurable internal CA lifetime (default 90 days), encrypted DNS-01 providers (Cloudflare, Route53, DigitalOcean, DuckDNS, Porkbun), and custom PEM upload.
- **Access Control & Traffic Routing:** Reusable Access Lists (IP allow/deny + Basic Auth), path-based routing (`/api/*`), load balancing & active health checks, security header presets, HTTP redirects, per-IP rate limiting, and Forward Auth SSO presets (Authelia, Authentik, Tinyauth).
- **Live Observability & Zero-Downtime Reloads:** Real-time dashboard metrics, Redis-backed 15-minute live access log viewer, Config Studio (JSON backup export/import + 1-click snapshot rollback), Argon2id login, API keys, and full Audit Log.

## Docker Installation & Deployment

### Prerequisites

- **Docker** (20.10+) and **Docker Compose** (v2+) installed on Linux, macOS, or Windows (Docker Desktop).
- Ports `443` (HTTPS), `8080` (Web GUI), and `8088` (HTTP — or change to `80:80` in `docker/docker-compose.yml` if port 80 is free).

### Step 1: Clone the Repository

```bash
git clone https://github.com/billy1030/caddygate.git
cd caddygate
```

### Step 2: Review Ports & Environment (Optional)

Open [docker/docker-compose.yml](docker/docker-compose.yml) to customize ports or settings before starting:

- **HTTP port:** Defaults to `8088:80` (change to `80:80` on a dedicated server for Let's Encrypt HTTP-01 challenges).
- **HTTPS port:** `443:443` and `443:443/udp` (HTTP/3).
- **Web GUI port:** `8080:8080` (restrict to LAN/VPN or put behind CaddyGate itself).
- **Log retention:** `CADDYGATE_LOG_RETENTION_MINUTES: "15"` (stored in the bundled Redis container).

### Step 3: Build and Start the Stack

```bash
cd docker
docker compose up -d --build
```

> **Note:** The first build compiles Caddy with DNS-01, rate-limit, and Coraza WAF plugins via `xcaddy` (takes ~3–5 minutes once; subsequent rebuilds use Docker cache and finish in under a minute).

This starts:
- `caddygate` — Caddy reverse proxy + Coraza WAF + Web GUI
- `caddygate-redis` — Redis for 15-minute rolling live access logs
- `whoami`, `sample-web`, `sample-api` — optional demo containers for testing

### Step 4: Complete Initial Setup

1. Open **http://localhost:8080** in your browser.
2. Create your initial admin username and password (minimum 8 characters).
3. Go to **Proxy Hosts** → click **Load Demo Setup** (optional) or **Add Website / App**, or go to **Docker Containers** and click **Configure Proxy** on any detected container.

### Step 5: Connect Other Docker Containers

To let CaddyGate proxy a container from another Compose stack, attach that container to CaddyGate's Docker network:

```bash
docker network connect caddygate_caddy_net <container-name>
```

### Upgrading & Maintenance

```bash
# Pull latest changes and rebuild
git pull
cd docker
docker compose up -d --build

# View live logs
docker logs -f caddygate

# Stop the stack (preserves all data and certificates)
docker compose down
```

### Persistent Data

All configuration, encrypted credentials, and custom WAF rules are persisted on the host in `./data/`:
- `./data/caddygate.db` — SQLite database (hosts, users, settings, snapshots, audit logs)
- `./data/waf-rules/` — Hot-reloadable custom Coraza `.conf` firewall rules
- Docker volumes `caddygate_data` and `caddygate_config` — TLS certificates and Caddy state

## Documentation

- [English User Guide](docs/USER_GUIDE_EN.md)
- [中文使用手冊](docs/USER_GUIDE_ZH.md)
- [Technical Architecture & Scaling Guide](docs/TECH_DOCS.md)
