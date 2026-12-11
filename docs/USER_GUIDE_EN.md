# CaddyGate User Guide

**CaddyGate** is an all-in-one **Caddy Docker Reverse Proxy, Coraza Firewall (WAF) & Web GUI** that combines `caddy-docker-proxy`-style Docker container label auto-discovery with a clean single-viewport web dashboard for managing proxy hosts, container overrides, automatic HTTPS/DNS-01 certificates, OWASP WAF firewall rules, access lists, live client health checks, and Redis-backed live logs.

---

## 0. How It Works (Simple Analogy & Flow)

Think of **CaddyGate** like a **Smart Hotel Front Desk**:
- **Docker containers / External servers** = **Rooms** inside (or outside) the hotel.
- **Caddy** = **The Receptionist** at the front door who sends visitors to the right room with an automatic HTTPS lock.
- **CaddyGate (Web GUI)** = **The Receptionist's Tablet** where you click buttons instead of hand-writing config files—and it automatically spots new Docker containers wearing `caddy*` labels!

```text
1. Visitor opens https://app.local
        ↓
2. Caddy (Front Desk) checks the rules built by CaddyGate
        ↓
3. CaddyGate combines:
     • Auto-detected Docker containers with caddy* labels (e.g., whoami)
     • Hosts, redirects & security rules configured in the Web GUI (localhost:8080)
        ↓
4. Caddy enforces security policies (Access List / Rate Limit / Forward Auth)
        ↓
5. Caddy forwards the request to the target container or external IP:
     • https://app.local/         →  sample-web:80
     • https://app.local/api/*    →  sample-api:5678
     • https://www.app.local/     →  301 Redirect to https://app.local/
```

---

## 1. Quick Start & Deployment

### Docker Compose Deployment (Recommended — All-in-One)
Runs **Caddy + Coraza WAF + CaddyGate** alongside Redis (for 15-minute access log retention) and 3 sample test containers (`whoami`, `sample-web`, `sample-api`) grouped under the **`caddygate`** stack:

```bash
git clone https://github.com/billy1030/caddygate.git
cd caddygate/docker
docker compose up -d --build
```

- **Web GUI:** `http://localhost:8080`
- **Reverse Proxy Ports:** `8088` → `80` (HTTP, change to `80:80` if port 80 is free), `443` (HTTPS / HTTP3)
- **Sample Direct Test Ports:** `sample-web` (`http://localhost:8081`), `sample-api` (`http://localhost:5678`)

#### Testing Sample Domains Locally
Add this line to your `hosts` file (`C:\Windows\System32\drivers\etc\hosts` on Windows, or `/etc/hosts` on Linux/macOS):
```text
127.0.0.1 app.local www.app.local web.local api.local whoami.local
```
Then open:
- `https://app.local/` → Nginx welcome page (`sample-web:80`)
- `https://app.local/api/test` → `{"service":"sample-api","status":"ok"}` (`sample-api:5678`)
- `https://www.app.local/` → `301` redirect to `https://app.local/`
- `https://whoami.local/` → Auto-discovered container info (`whoami:80`)

> **Security Tip:** Instead of mounting `/var/run/docker.sock` directly, you can connect CaddyGate to `tecnativa/docker-socket-proxy` by setting `DOCKER_HOST=tcp://socket-proxy:2375`.

---

## 2. First-Run Setup & Login

1. Open **`http://localhost:8080`** in your browser.
2. On first launch, CaddyGate displays the **Create Admin Account** screen (there is no hardcoded default password).
3. Enter your desired **Username** (≥ 3 characters) and **Password** (≥ 8 characters).
4. Click **Create Admin Account** to create the account (hashed with Argon2id) and sign in automatically.

---

## 3. Navigation & Features

### 3.1 Dashboard
- Displays real-time KPIs: **Active Proxy Sites**, **Docker Containers**, **HTTP Responses**, and **Upstream Health**.
- Shows an **HTTP Response Breakdown** bar (`2xx` / `3xx` / `4xx` / `5xx`) scraped from Caddy's `/metrics` endpoint.
- Lists the **Recent Activity** feed from the Audit Log.

### 3.2 Proxy Hosts & Live Client UP/DOWN Detection
Manage reverse proxy routes for Docker containers, LAN devices, or external services:

- **Live Client Status Column:** Automatically probes every host's upstream(s) every **15 seconds** (TCP dial, or HTTP `GET` if a Health Check URI is configured) and cross-references live Docker container state (`running` / `exited`):
  - `UP · Xms` — All upstreams reachable.
  - `DEGRADED` — Some upstreams reachable, others unreachable.
  - `DOWN` — All upstreams unreachable (hover over the badge to view the exact error).
  - `REDIRECT` / `DISABLED` — Non-proxying or paused host.
- **Test Connections:** Run an immediate health probe on all hosts.
- **Load Demo Setup:** One-click loader that populates a full-set demo configuration (5 proxy hosts, 1 Access List, 1 Docker Override, Global Settings).
- **Add Website / App:** Create a new reverse proxy or redirect host. Every section also includes a **Search & Sort bar** for quick filtering.

#### Creating / Editing a Proxy Host (3 Tabs)
1. **Routing & TLS**
   - **Domains & Upstreams:** Enter one or more domains (`app.example.com`, `*.example.com`) and upstreams (`sample-web:80`, `192.168.1.50:8123`).
   - **HTTP Redirect Mode:** Turn a host into a `301`, `302`, or `308` redirect (e.g., `www.app.local` → `https://app.local{uri}`).
   - **Load Balancing & Health Check:** Choose `round_robin`, `least_conn`, `ip_hash`, or `first`, and set an optional active health check URI (e.g., `/healthz`).
   - **Path-Based Routes:** Route subpaths (e.g., `/api/*` → `sample-api:5678`) with optional prefix stripping (`handle_path`).
   - **TLS Mode:** Choose `Automatic HTTPS (HTTP-01)`, `ACME DNS-01 Challenge`, `Custom PEM Certificate`, `Internal CA` (LAN/self-signed), or `HTTP Only`.
2. **Security & Auth**
   - **Coraza Firewall (WAF):** Enable **Block Attacks (`WAF:ON`)** or **Log Only (`WAF:LOG`)** powered by OWASP Core Rule Set (CRS) to block SQL injection, XSS, PHP/ASP.NET probes, and scanner traffic.
   - **Access List:** Attach a reusable IP allow/deny + HTTP Basic Auth policy.
   - **Security Headers Preset:** One-click HSTS, `X-Frame-Options`, `X-Content-Type-Options`, and `Referrer-Policy`.
   - **Per-IP Rate Limiting:** Limit requests per IP over a time window (e.g., `120` requests per `1m`).
   - **Forward Auth SSO:** 1-click presets for **Authelia**, **Authentik**, **Tinyauth**, or custom forward-auth servers.
3. **Headers & Advanced**
   - Add custom response headers, toggle **WebSockets**, **Preserve Upstream Host**, or **Skip Upstream TLS Verify**, and enter raw Caddyfile directives if needed.

---

### 3.3 Docker Containers (Hybrid Label Discovery + GUI Overrides)
CaddyGate watches the Docker Engine in real time and parses `caddy-docker-proxy`-compatible labels:

```yaml
services:
  whoami:
    image: traefik/whoami
    labels:
      caddy: whoami.local
      caddy.tls: internal
      caddy.reverse_proxy: "{{upstreams 80}}"
```

In the **Docker Containers** tab you can:
- View every container's running state, image, exposed ports, networks, and badge (`Auto-Configured`, `Auto + Custom Rules`, `Not Proxied`, or `Different Docker Network` if it needs to be attached to `caddygate_caddy_net`).
- Click **Customize Rules** on any auto-configured container to inspect its raw `caddy*` labels and layer GUI overrides (extra domains, TLS override, extra directives, or disable the label route) **without restarting the container**.
- Click **Configure Proxy** on any container to pre-fill a new Proxy Host with `containerName:port`.

---

### 3.4 TLS & Certificates
- **Active Domains:** Unified view of every active domain across GUI hosts and Docker labels, displaying TLS mode, issuer, **Next Renew** date (with days remaining), and certificate **Expiry**.
- **DNS-01 Providers:** Add API credentials for **Cloudflare**, **AWS Route53**, **DigitalOcean**, **DuckDNS**, or **Porkbun**. Credentials are encrypted at rest with **AES-256-GCM** and automatically **redacted** in Caddyfile previews and snapshots.
- **Custom PEM Certs:** Paste a PEM certificate and private key; CaddyGate validates the X.509 key pair, extracts SAN domains, issuer, and expiry date, and stores the private key with `0600` permissions.

---

### 3.5 Access Lists
Create reusable security policies combining:
- **Allowed IPs / CIDRs** (whitelist, e.g., `192.168.1.0/24`)
- **Denied IPs / CIDRs** (blocklist)
- **HTTP Basic Auth Users** (passwords hashed with bcrypt)

Attach any Access List to multiple Proxy Hosts from the **Security & Auth** tab of the host editor.

---

### 3.6 Live Logs
- Streams Caddy's structured JSON access logs in real time over Server-Sent Events (SSE).
- Backed by **Redis** with configurable rolling retention (**15 minutes** by default via `CADDYGATE_LOG_RETENTION_MINUTES`), with automatic in-memory fallback if Redis is unavailable.
- Supports **Pause / Resume**, search filtering (by host, URI, IP, method), status class filter (`2xx`, `4xx`, `5xx`), and per-request latency in milliseconds.

---

### 3.7 Config Studio & Snapshots
- **Live Caddyfile / JSON:** View the deterministic compiled **Caddyfile** (with secrets redacted) or toggle **Caddy JSON** validated via Caddy's `/adapt` endpoint.
- **Conflict Detection:** Highlights duplicate domain claims across Docker labels and GUI hosts.
- **Apply Configuration:** Validates via `/adapt` and applies atomically via `/load` (zero-downtime reload).
- **Backup & Restore:** Download the raw `Caddyfile`, **Export Backup** (JSON), or **Import JSON** to restore hosts and settings.
- **Configuration Snapshots:** Browse historical applied/failed configs and click **Rollback** to revert Caddy immediately.

---

### 3.8 Engine, Plugins & Firewall Rules
Manage the bundled Caddy engine, Coraza WAF rules, and compiled plugins in one place:
- **Custom Rules:** Create, edit, delete, **Import `.conf`**, and **Export All** custom Coraza SecRules stored in `./data/waf-rules/` — changes are validated and hot-reloaded without rebuilding Docker.
- **Built-In OWASP CRS:** Browse, search (by rule ID, PHP, ASP.NET, SQL, XSS, etc.), inspect in **JSON** or **Raw `.conf`**, and download the bundled OWASP Core Rule Set rules.
- **Installed Plugins:** Inspect the compiled Caddy engine and all bundled modules (DNS-01 providers, `caddy-ratelimit`, `coraza-caddy`).
- **Reload Firewall Rules:** Trigger an immediate zero-downtime WAF & Caddy reload.

---

### 3.9 API Keys & Audit Log
- **Scoped API Keys:** Create `cdk_...` bearer tokens (SHA-256 hashed, shown once at creation) for CI/CD scripts and automated backups:
  ```bash
  curl -H "Authorization: Bearer cdk_your_token_here" http://localhost:8080/api/hosts
  ```
- **Audit Log:** Tracks every administrative action (host changes, WAF rule edits, rollbacks, exports/imports, API key creation/revocation) with actor, target, and timestamp.

---

### 3.10 Global Settings
Configure instance-wide Caddy global options:
- **ACME Email** & **Let's Encrypt Staging CA** toggle
- **Auto HTTPS Mode** (`Default`, `disable_redirects`, `off`)
- **Internal CA Certificate Lifetime** (`12h`, `30d`, `60d`, `90d` default, `180d`, `365d` — controls `tls internal` cert expiry and renewal window)
- **Default Global DNS-01 Provider**
- **Extra Global Options**

---

## 4. External IP Address Support

CaddyGate supports external IP addresses in **both** directions:

### 4.1 Proxying *TO* an External IP (LAN Server, NAS, VM, or Public Server)
In **Proxy Hosts → Add Proxy Host**:
- **Domains:** `nas.local` (or `nas.yourdomain.com`)
- **Upstreams:** `192.168.1.50:5000`, `https://192.168.1.50:5001`, or a public IP/URL like `https://203.0.113.20:8443`
- **Recommended options** (under **Headers & Advanced**):
  - Enable **Skip Upstream TLS Verify** if the upstream uses a self-signed HTTPS certificate.
  - Enable **Preserve Upstream Host** if the external upstream validates the `Host` header.
- **Live UP/DOWN Detection** automatically probes external IP upstreams every 15 seconds.

### 4.2 Accessing *FROM* an External / Public IP
- **With a real domain (Recommended):**
  1. Point your domain's DNS `A` record to your server's public IP.
  2. Forward ports **`80`** and **`443`** on your router/firewall to CaddyGate *(or configure an **ACME DNS-01** provider under **TLS & Certificates** for wildcard `*.yourdomain.com` certs without exposing port 80)*.
  3. Set **TLS Mode** to **Automatic HTTPS** so Caddy issues a trusted Let's Encrypt certificate.
- **With a bare IP address (no domain, e.g., `192.168.1.100` or `203.0.113.10`):**
  - Enter the IP in **Domains** and select **Internal CA** (HTTPS) or **HTTP Only** *(Let's Encrypt does not issue public certificates for bare IP addresses)*.

> **Production Security Tip:** When exposed to the internet, bind port `8080` to localhost only (`127.0.0.1:8080:8080` in `docker-compose.yml`) and access the Web GUI via a Caddy HTTPS host protected by an **Access List** (IP allowlist / Basic Auth) or VPN.

---

## 5. Environment Variables Reference

| Variable | Default | Description |
|---|---|---|
| `CADDYGATE_LISTEN` | `:8080` | Web GUI & API listen address |
| `CADDYGATE_DATA_DIR` | `./data` | Directory for SQLite DB, secrets, certs, and logs |
| `CADDYGATE_CADDY_ADMIN` | `http://127.0.0.1:2019` | Caddy Admin API URL |
| `CADDYGATE_MANAGE_CADDY` | `false` (`true` in Docker) | Spawn and supervise Caddy subprocess |
| `CADDYGATE_DOCKER_ENABLED` | `true` | Enable Docker Engine watcher |
| `DOCKER_HOST` | *(auto-detect)* | Override Docker socket/pipe (e.g., `tcp://socket-proxy:2375`) |
| `CADDYGATE_LABEL_PREFIX` | `caddy` | Docker label prefix for auto-discovery |
| `CADDYGATE_REDIS_ADDR` | *(empty — memory fallback)* | Redis address for rolling access logs (e.g., `caddygate-redis:6379`) |
| `CADDYGATE_REDIS_PASSWORD` | *(empty)* | Optional Redis password |
| `CADDYGATE_LOG_RETENTION_MINUTES` | `15` | Rolling live access log retention window in minutes |
| `CADDYGATE_COOKIE_SECURE` | `false` | Set `Secure` flag on session cookies (enable behind HTTPS) |
