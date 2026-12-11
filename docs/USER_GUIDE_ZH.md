# CaddyGate 使用指南

**CaddyGate** 是一款集 **Caddy Docker 反向代理、Coraza 網站防火牆（WAF）與 Web 網頁管理介面（GUI）** 於一體的解決方案。它同時支援類似 `caddy-docker-proxy` 的 Docker 容器標籤自動發現，以及免捲動超頁的單頁式現代化控制台，輕鬆管理代理主機、容器覆蓋規則、自動 HTTPS/DNS-01 憑證、OWASP 防火牆規則、客戶端存活檢測與 Redis 即時訪問日誌。

---

## 0. 工作原理（极简比喻与 5 步流程）

可以把 **CaddyGate** 想象成一家**智能酒店的前台**：
- **你的 Docker 容器 / 外部服务器** = 酒店里外一个个**房间**。
- **Caddy** = 门口的**前台接待员**，访客输入域名后自动加上 HTTPS 锁并带去对应房间。
- **CaddyGate（Web 界面）** = 前台手里的**触控平板**，不用手写配置文件，点点按钮即可生效，还能自动发现贴着 `caddy*` 标签的新容器！

```text
1. 访客在浏览器打开 https://app.local
        ↓
2. Caddy（前台）查看由 CaddyGate 自动生成的规则
        ↓
3. CaddyGate 会自动合并两部分配置：
     • 自动发现带 caddy* 标签的 Docker 容器（例如 whoami）
     • 你在网页 GUI（localhost:8080）里点选的主机、重定向与安全规则
        ↓
4. Caddy 检查访客权限（IP 白名单 / 密码 / 限流 / Forward Auth）
        ↓
5. Caddy 把请求精准转发到目标容器或外部 IP：
     • https://app.local/         →  sample-web:80
     • https://app.local/api/*    →  sample-api:5678
     • https://www.app.local/     →  301 跳转至 https://app.local/
```

---

## 1. 快速开始与部署

### Docker Compose 一鍵部署（推薦）
在容器中同時啟動 **Caddy + Coraza WAF + CaddyGate**、Redis（保留 15 分鐘即時日誌）以及 3 個測試範例容器（`whoami`、`sample-web`、`sample-api`），在 Docker Desktop 中統一歸類於 **`caddygate`** 分組：

```bash
git clone https://github.com/billy1030/caddygate.git
cd caddygate/docker
docker compose up -d --build
```

- **Web 管理介面：** `http://localhost:8080`
- **反向代理端口：** `8088` → `80`（HTTP，若本機 80 端口空閒可改為 `80:80`）、`443`（HTTPS / HTTP3）
- **範例容器直連端口：** `sample-web`（`http://localhost:8081`）、`sample-api`（`http://localhost:5678`）

#### 本地測試範例域名
在系統的 `hosts` 檔案（Windows 為 `C:\Windows\System32\drivers\etc\hosts`，Linux/macOS 為 `/etc/hosts`）中添加一行：
```text
127.0.0.1 app.local www.app.local web.local api.local whoami.local
```
然後在瀏覽器打開（注意帶 `https://`）：
- `https://app.local/` → Nginx 歡迎頁（`sample-web:80`）
- `https://app.local/api/test` → `{"service":"sample-api","status":"ok"}`（`sample-api:5678`）
- `https://www.app.local/` → 自動 `301` 重定向到 `https://app.local/`
- `https://whoami.local/` → 標籤自動發現的容器資訊（`whoami:80`）

> **安全建議：** 若不希望直接掛載 `/var/run/docker.sock`，可透過設定環境變數 `DOCKER_HOST=tcp://socket-proxy:2375` 連接到 `tecnativa/docker-socket-proxy`。

---

## 2. 首次初始化与登录

1. 在浏览器中打开 **`http://localhost:8080`**。
2. 首次访问时，系统没有硬编码默认密码，而是会进入 **Create Admin Account（创建管理员账户）** 页面。
3. 输入自定义 **用户名**（至少 3 位）和 **密码**（至少 8 位）。
4. 点击 **Create Admin Account**，系统将使用 Argon2id 加密保存密码并自动登录。

---

## 3. 功能模块详解

### 3.1 Dashboard（仪表盘）
- 实时展示核心指标：**活跃代理站点数**、**Docker 容器数**、**HTTP 响应总数**、**上游健康状态**。
- 通过抓取 Caddy `/metrics` 接口，展示 `2xx` / `3xx` / `4xx` / `5xx` 响应状态分布条。
- 展示最近的 **审计操作动态（Recent Activity）**。

### 3.2 Proxy Hosts（代理主机）与客户端 UP/DOWN 实时检测
用于管理 Docker 容器、局域网设备或外部服务的反向代理规则：

- **Client Status（客户端/上游存活状态）列：** 后台每 **15 秒** 自动探测每个代理主机的上游连通性（默认 TCP 探测；若配置了健康检查路径则执行 HTTP `GET` 探测），并关联显示 Docker 容器运行状态（`running` / `exited`）：
  - `UP · Xms` — 所有上游均在线并显示延迟。
  - `DEGRADED` — 部分上游在线、部分离线。
  - `DOWN` — 所有上游均不可达（鼠标悬停在标签上可查看具体错误信息）。
  - `REDIRECT` / `DISABLED` — 重定向主机或已禁用的主机。
- **Test Connections：** 立即手動觸發一次全量健康探測。
- **Load Demo Setup：** 一鍵匯入完整範例配置（包含 5 個代理主機、1 個訪問控制列表、1 個 Docker 覆蓋配置和全局設定）。
- **Add Website / App：** 新增代理或重定向規則。每個分頁均提供**搜尋與排序列**，方便快速篩選。

#### 新建 / 编辑代理主机（3 个标签页）
1. **Routing & TLS（路由与证书）**
   - **域名与上游：** 支持多域名（如 `app.example.com, *.example.com`）与多上游负载均衡（如 `sample-web:80`）。
   - **HTTP Redirect Mode（重定向模式）：** 支持 `301` / `302` / `308` 跳转（如将 `www.app.local` 重定向至 `https://app.local{uri}`）。
   - **负载均衡与健康检查：** 支持 `round_robin`、`least_conn`、`ip_hash`、`first` 策略及主动健康检查路径（如 `/healthz`）。
   - **Path-Based Routes（路径路由）：** 按路径转发到不同后端（例如 `/api/*` → `sample-api:5678`），支持勾选 **Strip** 自动去除路径前缀（生成 `handle_path`）。
   - **TLS 模式：** 支持 `Automatic HTTPS (HTTP-01)`、`ACME DNS-01`（泛域名证书）、`Custom PEM Certificate`（自定义证书）、`Internal CA`（局域网自签证书）或 `HTTP Only`。
2. **Security & Auth（安全與認證）**
   - **Coraza Firewall (WAF)：** 可逐一為主機啟用 **Block Attacks (`WAF:ON`)** 或 **Log Only (`WAF:LOG`)**，內建 OWASP Core Rule Set (CRS) 阻擋 SQL 注入、XSS、PHP/ASP.NET 探測與惡意掃描器。
   - **Access List：** 綁定可復用的 IP 白名單/黑名單 + HTTP Basic Auth 策略。
   - **Security Headers Preset：** 一鍵啟用 HSTS、`X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy` 安全響應頭。
   - **Per-IP Rate Limiting：** 基於客戶端 IP 的限流保護（例如 `1m` 內最多 `120` 次請求）。
   - **Forward Auth SSO：** 內建 **Authelia**、**Authentik**、**Tinyauth** 一鍵預設模板，也支援自訂認證服務。
3. **Headers & Advanced（响应头与高级选项）**
   - 自定义响应头键值对、WebSockets、保留上游 Host、跳过上游 TLS 证书校验，以及原生 Caddyfile 指令扩展框。

---

### 3.3 Docker Containers（容器发现与 GUI 覆盖）
CaddyGate 实时监听 Docker 引擎事件，并原生兼容 `caddy-docker-proxy` 标签语法：

```yaml
services:
  whoami:
    image: traefik/whoami
    labels:
      caddy: whoami.local
      caddy.tls: internal
      caddy.reverse_proxy: "{{upstreams 80}}"
```

在 **Docker Containers** 頁面中可以：
- 查看所有容器的運行狀態、映像檔、暴露端口、所在網路及狀態標籤（`Auto-Configured`、`Auto + Custom Rules`、`Not Proxied`，以及跨網路提示 `Different Docker Network`）。
- 對帶有 `caddy*` 標籤的容器點擊 **Customize Rules**，查看原始標籤並疊加 GUI 覆蓋配置（追加額外域名、強制 TLS 模式、注入額外指令或暫時禁用標籤路由），**無需修改 `docker-compose.yml` 或重啟容器**。
- 對任何容器點擊 **Configure Proxy**，一鍵預填 `容器名:端口` 建立代理主機。

---

### 3.4 TLS & Certificates（憑證與 DNS-01 管理）
- **Active Domains：** 統一總覽所有 GUI 主機和 Docker 標籤域名的 TLS 模式、簽發機構、**下次自動續期日（Next Renew）**與到期時間（Expiry）。
- **DNS-01 Providers：** 支援 **Cloudflare**、**AWS Route53**、**DigitalOcean**、**DuckDNS**、**Porkbun**。API 金鑰使用 **AES-256-GCM 加密儲存**，並在 Caddyfile 預覽和歷史快照中自動脫敏（`REDACTED`）。
- **Custom PEM Certs：** 上傳自訂 PEM 憑證與私鑰，系統自動校驗證書與私鑰是否匹配、解析 SAN 域名、簽發者及過期時間，並以 `0600` 權限安全落盤。

---

### 3.5 Access Lists（可復用訪問控制列表）
建立一次即可綁定到多個代理主機：
- **Allowed IPs / CIDRs：** IP 白名單（如 `192.168.1.0/24`）
- **Denied IPs / CIDRs：** IP 黑名單
- **HTTP Basic Auth Users：** 使用者名稱與密碼（後端自動使用 bcrypt 雜湊儲存）

---

### 3.6 Live Logs（即時訪問日誌）
- 透過 Server-Sent Events (SSE) 即時推送 Caddy 結構化 JSON 訪問日誌。
- 預設整合 **Redis** 滾動保留最近 **15 分鐘** 的訪問日誌（可由 `CADDYGATE_LOG_RETENTION_MINUTES` 調整；若 Redis 不可用會自動回退至記憶體快取）。
- 支援 **暫停 / 恢復**、關鍵字搜尋（域名、URI、客戶端 IP、請求方法）、狀態碼篩選（`2xx` / `4xx` / `5xx`）以及毫秒級延遲顯示。

---

### 3.7 Config Studio（配置工作室與快照回滾）
- **Live Caddyfile / JSON：** 查看合併生成的 **Caddyfile**（敏感金鑰自動脫敏），或切換為經過 Caddy `/adapt` 介面校驗後的 **Caddy JSON**。
- **衝突檢測：** 自動檢測 Docker 標籤與 GUI 主機之間是否存在重複域名衝突。
- **Apply Configuration：** 先透過 `/adapt` 乾跑校驗，通過後透過 `/load` 零停機熱重載。
- **備份與匯入：** 支援下載獨立 `Caddyfile`、匯出完整 JSON 備份（**Export Backup**）或匯入 JSON 備份（**Import JSON**）。
- **Configuration Snapshots（歷史快照）：** 查看每次生效或失敗的配置記錄，並支援一鍵 **Rollback（回滾）**。

---

### 3.8 Engine, Plugins & Firewall Rules（引擎、外掛與防火牆規則）
在單一頁面統一管理 Caddy 引擎、Coraza 防火牆規則與已編譯外掛：
- **Custom Rules（自訂規則）：** 新增、編輯、刪除、**Import `.conf`** 與 **Export All** 匯出 `./data/waf-rules/` 內的自訂 Coraza SecRules，儲存後即時校驗並熱重載，無需重建 Docker 容器。
- **Built-In OWASP CRS（內建 OWASP 規則集）：** 瀏覽、搜尋（依規則 ID、PHP、ASP.NET、SQL、XSS 等關鍵字），並支援切換 **JSON** 或 **Raw `.conf`** 檢視與下載。
- **Installed Plugins（已安裝外掛）：** 檢視內建 Caddy 引擎與所有已編譯模組（DNS-01、限流、`coraza-caddy` 等）。
- **Reload Firewall Rules：** 一鍵零停機重載防火牆規則與 Caddy 配置。

---

### 3.9 API Keys & Audit Log（API 金鑰與審計日誌）
- **Scoped API Keys：** 建立 `cdk_...` Bearer Token（僅在建立時顯示一次，資料庫僅存 SHA-256 雜湊），適用於 CI/CD 自動化呼叫或定時備份：
  ```bash
  curl -H "Authorization: Bearer cdk_你的金鑰" http://localhost:8080/api/hosts
  ```
- **Audit Log：** 完整記錄每次配置變更（代理主機、WAF 規則、快照回滾、匯入匯出、金鑰管理等）的操作者、目標與時間。

---

### 3.10 Global Settings（全局設定）
用於配置 Caddyfile 頂部的全局選項塊：
- **ACME Email** 與 **Let's Encrypt 測試環境（Staging CA）** 開關
- **Auto HTTPS 模式**（預設啟用、禁用自動跳轉或關閉）
- **Internal CA Certificate Lifetime（內部自簽憑證有效期）：** 可選 `12h`、`30d`、`60d`、`90d`（預設）、`180d`、`365d`
- **全局預設 DNS-01 提供商**
- **額外全局配置指令**

---

## 4. 外部 IP 地址支持

CaddyGate 同时支持将流量**转发到外部 IP**以及**通过外部公网 IP 对外提供访问**：

### 4.1 反向代理*到*外部 IP（局域网服务器、NAS、虚拟机或公网服务）
在 **Proxy Hosts → Add Proxy Host** 中填写：
- **Domains（域名）：** `nas.local`（或 `nas.yourdomain.com`）
- **Upstreams（上游地址）：** `192.168.1.50:5000`、`https://192.168.1.50:5001` 或任意公网地址（如 `https://203.0.113.20:8443`）
- **常用选项**（在 **Headers & Advanced** 标签页中）：
  - 若目标外部 IP 使用自签名 HTTPS 证书，请勾选 **Skip Upstream TLS Verify**。
  - 若目标外部服务会校验 `Host` 请求头，请勾选 **Preserve Upstream Host**。
- **UP/DOWN 存活检测** 同样会每 15 秒自动探测外部 IP 的连通性与延迟。

### 4.2 *从*外部 / 公网 IP 访问你的服务
- **使用正式域名（推荐）：**
  1. 将域名的 DNS `A` 记录解析到你的公网 IP。
  2. 在路由器/防火墙上将 **`80`** 和 **`443`** 端口转发到运行 CaddyGate 的主机（若在 **TLS & Certificates** 中配置了 **ACME DNS-01**，则无需开放 80 端口也可签发 `*.yourdomain.com` 泛域名证书）。
  3. 将 **TLS 模式** 设为 **Automatic HTTPS**，Caddy 将自动申请受信任的 Let's Encrypt 证书。
- **直接使用裸 IP 访问（无域名，例如 `192.168.1.100` 或 `203.0.113.10`）：**
  - 在 **Domains** 中直接填入 IP 地址，并将 **TLS 模式** 设为 **Internal CA**（HTTPS）或 **HTTP Only**（注意：Let's Encrypt 不支持为裸 IP 签发公网受信任证书）。

> **公网安全建议：** 对外开放服务时，切勿将 `8080` 管理端口直接暴露在公网——建议在 `docker-compose.yml` 中将其绑定为 `127.0.0.1:8080:8080`，并通过 Caddy HTTPS 域名配合 **Access List**（IP 白名单 / Basic Auth）或 VPN 访问管理界面。

---

## 5. 环境变量参考

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `CADDYGATE_LISTEN` | `:8080` | Web GUI 与 API 监听地址 |
| `CADDYGATE_DATA_DIR` | `./data` | SQLite 数据库、密钥、证书与日志存储目录 |
| `CADDYGATE_CADDY_ADMIN` | `http://127.0.0.1:2019` | Caddy Admin API 地址 |
| `CADDYGATE_MANAGE_CADDY` | `false`（Docker 中为 `true`） | 是否由 CaddyGate 自动拉起并托管 Caddy 进程 |
| `CADDYGATE_DOCKER_ENABLED` | `true` | 是否启用 Docker 引擎监听 |
| `DOCKER_HOST` | *(自动检测)* | 自定义 Docker Socket/Pipe（如 `tcp://socket-proxy:2375`） |
| `CADDYGATE_LABEL_PREFIX` | `caddy` | Docker 自動發現標籤前綴 |
| `CADDYGATE_REDIS_ADDR` | *(留空 — 回退記憶體)* | Redis 服務地址（如 `caddygate-redis:6379`） |
| `CADDYGATE_REDIS_PASSWORD` | *(留空)* | 可選 Redis 密碼 |
| `CADDYGATE_LOG_RETENTION_MINUTES` | `15` | 即時訪問日誌保留分鐘數 |
| `CADDYGATE_COOKIE_SECURE` | `false` | 是否為會話 Cookie 開啟 `Secure` 標記（HTTPS 環境建議開啟） |
