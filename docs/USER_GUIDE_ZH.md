# CaddyGate 使用指南 (`v0.1.1`)

**CaddyGate** 是一款混合架构的 **Caddy Docker 反向代理与 Web 图形化管理工具**。它同时支持类似 `caddy-docker-proxy` 的 Docker 容器标签自动发现，以及现代化的 Web 界面，用于管理手动代理主机、容器覆盖配置、TLS/DNS-01 证书、安全中间件、客户端容器存活检测以及实时可观测性。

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

### 方式一：Docker Compose 一键部署（推荐）
在单个容器中运行 **Caddy + CaddyGate**，并附带 3 个测试示例容器（`whoami`、`sample-web`、`sample-api`），在 Docker Desktop 中统一归类于 **`caddygate`** 分组：

```bash
cd docker
docker compose up -d --build
```

- **Web 管理界面：** `http://localhost:8080`
- **反向代理端口：** `8088` → `80`（HTTP，若本机 80 端口空闲可改为 `80:80`）、`443`（HTTPS / HTTP3）
- **示例容器直连端口：** `sample-web`（`http://localhost:8081`）、`sample-api`（`http://localhost:5678`）

#### 本地测试示例域名
在系统的 `hosts` 文件（Windows 为 `C:\Windows\System32\drivers\etc\hosts`，Linux/macOS 为 `/etc/hosts`）中添加一行：
```text
127.0.0.1 app.local www.app.local web.local api.local whoami.local
```
然后在浏览器打开（注意带 `https://`）：
- `https://app.local/` → Nginx 欢迎页（`sample-web:80`）
- `https://app.local/api/test` → `{"service":"sample-api","status":"ok"}`（`sample-api:5678`）
- `https://www.app.local/` → 自动 `301` 重定向到 `https://app.local/`
- `https://whoami.local/` → 标签自动发现的容器信息（`whoami:80`）

> **安全建议：** 若不希望直接挂载 `/var/run/docker.sock`，可通过设置环境变量 `DOCKER_HOST=tcp://socket-proxy:2375` 连接到 `tecnativa/docker-socket-proxy`。

### 方式二：本地独立二进制运行（开发 / Windows 预览）
```bash
# 1. 编译前端（自动嵌入 Go 二进制文件）
cd web && npm install && npm run build

# 2. 编译并启动 Go 后端
cd ..
go build -o bin/caddygate ./cmd/caddygate
./bin/caddygate
```

可选命令行参数，用于一键导入完整示例配置到数据库：
```bash
./bin/caddygate --seed-sample
```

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
- **Check Status：** 立即手动触发一次全量健康探测。
- **Load Sample Config：** 一键导入完整示例配置（包含 5 个代理主机、1 个访问控制列表、1 个 Docker 覆盖配置和全局设置）。

#### 新建 / 编辑代理主机（3 个标签页）
1. **Routing & TLS（路由与证书）**
   - **域名与上游：** 支持多域名（如 `app.example.com, *.example.com`）与多上游负载均衡（如 `sample-web:80`）。
   - **HTTP Redirect Mode（重定向模式）：** 支持 `301` / `302` / `308` 跳转（如将 `www.app.local` 重定向至 `https://app.local{uri}`）。
   - **负载均衡与健康检查：** 支持 `round_robin`、`least_conn`、`ip_hash`、`first` 策略及主动健康检查路径（如 `/healthz`）。
   - **Path-Based Routes（路径路由）：** 按路径转发到不同后端（例如 `/api/*` → `sample-api:5678`），支持勾选 **Strip** 自动去除路径前缀（生成 `handle_path`）。
   - **TLS 模式：** 支持 `Automatic HTTPS (HTTP-01)`、`ACME DNS-01`（泛域名证书）、`Custom PEM Certificate`（自定义证书）、`Internal CA`（局域网自签证书）或 `HTTP Only`。
2. **Security & Auth（安全与认证）**
   - **Access List：** 绑定可复用的 IP 白名单/黑名单 + HTTP Basic Auth 策略。
   - **Security Headers Preset：** 一键启用 HSTS、`X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy` 安全响应头。
   - **Per-IP Rate Limiting：** 基于客户端 IP 的限流保护（例如 `1m` 内最多 `120` 次请求）。
   - **Forward Auth SSO：** 内置 **Authelia**、**Authentik**、**Tinyauth** 一键预设模板，也支持自定义认证服务。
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

在 **Docker Containers** 页面中可以：
- 查看所有容器的运行状态、镜像、暴露端口、所在网络及代理标签（`Label-Managed`、`Label + GUI Override`、`Unexposed`）。
- 对带有 `caddy*` 标签的容器点击 **Inspect / Override**，查看原始标签并叠加 GUI 覆盖配置（追加额外域名、强制 TLS 模式、注入额外指令或临时禁用标签路由），**无需修改 `docker-compose.yml` 或重启容器**。
- 对未暴露的容器点击 **Expose in GUI**，一键预填 `容器名:端口` 创建代理主机。

---

### 3.4 TLS & Certificates（证书与 DNS-01 管理）
- **Active Domain TLS Status：** 统一总览所有 GUI 主机和 Docker 标签域名的 TLS 模式、签发机构与到期时间。
- **DNS-01 Challenge Providers：** 支持 **Cloudflare**、**AWS Route53**、**DigitalOcean**、**DuckDNS**、**Porkbun**。API 密钥使用 **AES-256-GCM 加密存储**，并在 Caddyfile 预览和历史快照中自动脱敏（`REDACTED`）。
- **Custom PEM Certificates：** 上传自定义 PEM 证书与私钥，系统自动校验证书与私钥是否匹配、解析 SAN 域名、签发者及过期时间，并以 `0600` 权限安全落盘。

---

### 3.5 Access Lists（可复用访问控制列表）
创建一次即可绑定到多个代理主机：
- **Allowed IPs / CIDRs：** IP 白名单（如 `192.168.1.0/24`）
- **Denied IPs / CIDRs：** IP 黑名单
- **HTTP Basic Auth Users：** 用户名与密码（后端自动使用 bcrypt 哈希存储）

---

### 3.6 Live Logs（实时访问日志）
- 通过 Server-Sent Events (SSE) 实时推送 Caddy 结构化 JSON 访问日志。
- 支持 **暂停 / 恢复**、关键词搜索（域名、URI、客户端 IP、请求方法）、状态码筛选（`2xx` / `4xx` / `5xx`）以及毫秒级延迟显示。

---

### 3.7 Config Studio（配置工作室与快照回滚）
- **实时预览与校验：** 查看合并生成的 **Caddyfile**（敏感密钥自动脱敏），或切换为经过 Caddy `/adapt` 接口校验后的 **Adapted JSON**。
- **冲突检测：** 自动检测 Docker 标签与 GUI 主机之间是否存在重复域名冲突。
- **Apply Now：** 先通过 `/adapt` 干跑校验，校验通过后通过 `/load` 零停机热重载。
- **备份与导入：** 支持下载独立 `Caddyfile`、导出完整 JSON 备份（**Export Backup**）或导入 JSON 备份（**Import JSON**）。
- **Configuration Snapshots（历史快照）：** 查看每次生效或失败的配置记录，并支持一键 **Rollback（回滚）**。

---

### 3.8 API Keys & Audit Log（API 密钥与审计日志）
- **Scoped API Keys：** 创建 `cdk_...` Bearer Token（仅在创建时显示一次，数据库仅存 SHA-256 哈希），适用于 CI/CD 自动化调用：
  ```bash
  curl -H "Authorization: Bearer cdk_你的密钥" http://localhost:8080/api/hosts
  ```
- **Audit Log：** 完整记录每次配置变更（增删改代理主机、回滚、导入导出、密钥管理等）的操作者与时间。

---

### 3.9 Global Settings（全局设置）
用于配置 Caddyfile 顶部的全局选项块：
- **ACME Email** 与 **Let's Encrypt 测试环境（Staging CA）** 开关
- **Auto HTTPS 模式**（默认启用、禁用自动跳转或关闭）
- **全局默认 DNS-01 提供商**
- **额外全局配置指令**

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
| `CADDYGATE_LABEL_PREFIX` | `caddy` | Docker 自动发现标签前缀 |
| `CADDYGATE_COOKIE_SECURE` | `false` | 是否为会话 Cookie 开启 `Secure` 标记（HTTPS 环境下建议开启） |
