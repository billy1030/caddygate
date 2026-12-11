# CaddyGate Technical Architecture & Scaling Guide (`v0.3.0`)

This document describes CaddyGate's internal architecture, data flow, security design, and a tiered engineering playbook for scaling throughput from a single Docker host to multi-node high availability.

---

## 1. System Architecture

```mermaid
flowchart TB
    Client["External / LAN Clients (HTTP/2 & HTTP/3)"] -->|"Ports 80 / 443 / 443 udp"| Caddy

    subgraph Container["CaddyGate Container"]
        Caddy["Caddy v2.11.9 (xcaddy + DNS-01 + RateLimit + Coraza WAF)"]
        AdminAPI["Caddy Admin API (127.0.0.1:2019)"]
        UI["Embedded React + Vite + Tailwind SPA (go:embed)"]
        API["Go Backend HTTP API + SSE (:8080)"]
        Compiler["Deterministic Config Compiler & Reconciler"]
        Health["Upstream TCP/HTTP Health Checker (15s)"]
        Tailer["JSON Access Log Tailer"]
        DockerW["Docker Engine Event & Label Watcher"]
        SQLite[("SQLite WAL DB (/data/caddygate/caddygate.db)")]
        WAFRules["Custom WAF Rules (/data/caddygate/waf-rules/*.conf)"]
    end

    Redis[("Redis (caddygate-redis:6379)\n15-min ZSET Rolling Access Logs")]
    DockerSock["Docker Engine Socket / socket-proxy"]
    Upstreams["Docker Containers & External IP Upstreams"]

    Admin["Admin Browser / CI"] -->|":8080"| UI --> API
    API <--> SQLite
    API <--> WAFRules
    DockerSock --> DockerW --> Compiler
    SQLite --> Compiler
    WAFRules --> Compiler
    Compiler -->|"1. POST /adapt\n2. POST /load"| AdminAPI --> Caddy
    Caddy -->|"Reverse Proxy"| Upstreams
    Health -->|"TCP/HTTP Probe"| Upstreams
    Caddy -->|"JSON access.log"| Tailer --> Redis
    Tailer -->|"SSE /api/logs/stream"| UI
```

---

## 2. Codebase Module Map

| Path | Responsibility |
|---|---|
| `cmd/caddygate/main.go` | Process entrypoint, CLI `--seed-sample` flag, optional Caddy subprocess supervisor, startup wiring |
| `internal/config/config.go` | Environment config, version string, AES-256-GCM encryption/decryption |
| `internal/store/` | Pure-Go SQLite (`modernc.org/sqlite`, WAL mode), schema migrations, models, full-set sample seeder |
| `internal/auth/auth.go` | Argon2id password hashing, JWT HTTP-only cookie sessions, `cdk_` SHA-256 bearer API keys |
| `internal/docker/watcher.go` | Docker SDK event watcher, `caddy*` label parser (`{{upstreams PORT}}`), Windows pipe fallback |
| `internal/caddy/` | Caddy Admin API client (`/adapt`, `/load`, `/config`), Prometheus `/metrics` scraper |
| `internal/compiler/compiler.go` | Deterministic Caddyfile compiler (Global + PKI + Docker Labels + Overrides + GUI Hosts + WAF + Access Lists) |
| `internal/health/checker.go` | Concurrent 15s TCP/HTTP upstream probe & Docker container state cross-reference |
| `internal/logs/tailer.go` | Structured JSON `access.log` tailer, Redis ZSET 15m rolling store (with memory fallback), SSE broadcaster |
| `internal/api/` | REST API handlers: Hosts, Docker, Certs/DNS-01 (with X.509 renewal calculator), Access Lists, WAF Rules, OWASP CRS JSON Inspector, Snapshots, Audit Logs |
| `web/src/` | React 19 + TypeScript + Tailwind v4 single-viewport SPA embedded into Go binary |
| `docker/Dockerfile` | 4-stage build: Node UI → Go backend → `xcaddy` (DNS-01 + RateLimit + Coraza WAF) → Alpine runtime |

---

## 3. Security & Storage Design

- **Admin Passwords:** Hashed with **Argon2id** (`m=64MB, t=1, p=4`); login endpoint rate-limited per IP (10 attempts / 5 min).
- **API Keys:** `cdk_<48-hex>` generated via `crypto/rand`; only SHA-256 hash stored in SQLite; plaintext displayed once.
- **Secrets at Rest:** DNS-01 provider tokens and uploaded custom TLS private keys are encrypted with **AES-256-GCM** using a key persisted at `0600`. Secrets are automatically redacted in Caddyfile previews and snapshots (`REDACTED` / `$2a$10$REDACTED_BCRYPT_HASH`), while `/adapt` validation runs against the unredacted live config.
- **WAF / Attack Protection:**
  - **Built-in OWASP Core Rule Set (`coraza-coreruleset/v4 v4.25.0`)** embedded inside Caddy via `coraza-caddy/v2`.
  - **Hot-reload custom rules:** `/data/caddygate/waf-rules/*.conf` validated via Caddy `/adapt` before applying, with automatic file rollback on syntax error.
- **Access Log Retention:** Stored in Redis Sorted Set `caddygate:access_logs` (score = Unix ms timestamp), pruned via `ZREMRANGEBYSCORE` to `CADDYGATE_LOG_RETENTION_MINUTES` (default `15` min) with key TTL safety expiry.

---

## 4. High-Throughput & Scaling Playbook

### Tier 1: Immediate Configuration Optimizations (2×–5× Gain)
1. **Apply Coraza WAF (OWASP CRS) Selectively:**
   - Full OWASP CRS regex + body inspection is the single largest CPU consumer per request.
   - Enable **Coraza WAF (`Block`)** on public dynamic web apps and APIs.
   - For static file servers, media streaming, WebSockets, or trusted internal LAN apps, set OWASP CRS to **`Off`** and use only the lightweight **Block common scanner/exploit paths** matcher (`@waf_scanners`).
2. **Scale Backend Upstreams with Load Balancing:**
   - Configure multiple backend targets in **Target App / Server** (e.g. `api-1:5678, api-2:5678, api-3:5678`), select **`least_conn`** or **`round_robin`**, and set an active **Health Check URI** (`/healthz`).
   - Caddy maintains persistent HTTP keep-alive connection pools to upstreams automatically.
3. **Control Logging & Metrics Overhead:**
   - At >2,000 req/sec, synchronous disk writes to `access.log` and Redis ingestion can add measurable latency.
   - Ensure Redis runs with `--save "" --appendonly no --maxmemory 128mb --maxmemory-policy allkeys-lru` (already configured in `docker-compose.yml`).
4. **Keep HTTP/3 (`443/udp`) Open:**
   - Ensure UDP port `443` is forwarded on firewalls/routers to take advantage of QUIC multiplexed streams and 0-RTT reconnects.

---

### Tier 2: Linux Host & Docker Engine Tuning (10k–50k+ req/sec)
1. **Run on Native Linux (Not Docker Desktop VM):**
   - Docker Desktop on Windows/macOS runs inside a virtual machine with virtualized networking and filesystem bridges. Deploying directly on native Linux eliminates VM overhead and typically delivers a **2×–5×** throughput boost.
2. **Use Host Networking on Linux:**
   - In `docker-compose.yml` (Linux only), `network_mode: host` removes Docker NAT and `docker-proxy` userland forwarding overhead.
3. **Raise File Descriptors in `docker-compose.yml`:**
   ```yaml
   services:
     caddygate:
       ulimits:
         nofile:
           soft: 1048576
           hard: 1048576
   ```
4. **Linux Kernel Tuning (`/etc/sysctl.d/99-caddygate.conf`):**
   ```ini
   # Larger TCP listen backlog & ephemeral port pool
   net.core.somaxconn = 65535
   net.ipv4.tcp_max_syn_backlog = 65535
   net.ipv4.ip_local_port_range = 10240 65535
   net.ipv4.tcp_tw_reuse = 1

   # Larger UDP buffers for HTTP/3 (QUIC)
   net.core.rmem_max = 7500000
   net.core.wmem_max = 7500000
   ```
   Apply with: `sudo sysctl --system`

---

### Tier 3: Horizontal Scaling & High Availability (50k+ req/sec)
1. **CDN / Edge Offloading:**
   - Place **Cloudflare** or **Fastly** in front of public domains to absorb static asset caching, DDoS, and volumetric bot scans at the network edge.
2. **Decouple Control Plane (CaddyGate) from Data Plane (Caddy Edge Fleet):**
   - Run **2+ stateless Caddy edge nodes** behind an L4 load balancer (**HAProxy**, **Keepalived/VRRP**, or **Cloud NLB**).
   - Compile Caddy with a shared TLS storage plugin (e.g., `github.com/pberkel/caddy-storage-redis` or S3) so all edge nodes share Let's Encrypt certificates and ACME locks without hitting rate limits.
   - Use CaddyGate as the central control plane pushing validated Caddyfiles to each edge node's Admin API.

---

## 5. Upgrading Caddy, Plugins & OWASP CRS Signatures

Because Caddy plugins and OWASP CRS (`coraza-coreruleset/v4`) are compiled into `/usr/bin/caddy` via `xcaddy`:

- **Upgrade Caddy Core + All Plugins + OWASP CRS:**
  ```bash
  cd docker
  docker compose build --no-cache caddygate
  docker compose up -d caddygate
  ```
- **Hotfix Urgent 0-Day Rules (Zero Rebuild):**
  - Open **Engine & Plugins → Custom Rules → New Rule** (or **Import `.conf`**) to add a Coraza `SecRule` immediately without rebuilding Docker.
- **Inspect Active Versions:**
  - Open **Engine & Plugins** in the Web GUI, or run `docker exec caddygate caddy version` and `docker exec caddygate caddy build-info`.
