export interface User {
  id: string
  username: string
  role: string
}

export type TLSMode = 'auto' | 'dns' | 'custom' | 'internal' | 'off'

export interface BasicAuthUser {
  username: string
  password?: string
}

export interface AccessList {
  id: string
  name: string
  allowed_ips: string[]
  denied_ips: string[]
  basic_auth_users: BasicAuthUser[]
  created_at: string
}

export interface PathRoute {
  path: string
  upstreams: string[]
  strip_prefix: boolean
}

export interface ForwardAuthConfig {
  enabled: boolean
  preset: 'authelia' | 'authentik' | 'tinyauth' | 'custom'
  upstream: string
  uri: string
  copy_headers: string[]
}

export interface RateLimitConfig {
  enabled: boolean
  events: number
  window: string
}

export interface RedirectConfig {
  enabled: boolean
  target: string
  code: number
}

export interface WAFConfig {
  mode: '' | 'off' | 'detect' | 'block'
  block_scanners: boolean
  custom_rules?: string
}

export interface ProxyHost {
  id?: string
  name: string
  domains: string[]
  upstreams: string[]
  enabled: boolean
  tls_mode: TLSMode
  dns_provider_id?: string
  custom_cert_id?: string
  access_list_id?: string
  security_headers?: boolean
  lb_policy?: string
  health_check_path?: string
  path_routes?: PathRoute[]
  forward_auth?: ForwardAuthConfig | null
  rate_limit?: RateLimitConfig | null
  redirect?: RedirectConfig | null
  waf?: WAFConfig | null
  websockets: boolean
  insecure_skip_verify: boolean
  preserve_host: boolean
  custom_headers: Record<string, string>
  raw_directives: string
  docker_container?: string
  created_at?: string
  updated_at?: string
}

export interface DockerOverride {
  id?: string
  match_key: string
  enabled: boolean
  disable_label_route: boolean
  extra_domains: string[]
  tls_mode: string
  custom_headers: Record<string, string>
  raw_directives: string
  created_at?: string
  updated_at?: string
}

export interface DNSProvider {
  id: string
  name: string
  provider: string
  credential_keys: string[]
  created_at: string
}

export interface CustomCert {
  id: string
  name: string
  domains: string[]
  issuer: string
  not_after: string
  cert_path: string
  created_at: string
}

export interface DomainTLSStatus {
  domain: string
  source: string
  tls_mode: string
  issuer?: string
  expiry?: string
  next_renew?: string
}

export interface LabelRoute {
  container_name: string
  match_key: string
  domains: string[]
  upstream: string
  tls?: string
  directives?: string[]
  raw_labels: Record<string, string>
}

export interface ContainerInfo {
  id: string
  short_id: string
  name: string
  image: string
  state: string
  status: string
  match_key: string
  networks: Record<string, string>
  exposed_ports: number[]
  caddy_labels: Record<string, string>
  parsed_routes: LabelRoute[] | null
}

export interface GlobalSettings {
  acme_email: string
  acme_staging: boolean
  auto_https: string
  default_dns_provider_id?: string
  internal_cert_lifetime?: string
  access_log_path: string
  extra_global_conf: string
}

export interface SystemStatus {
  version?: string
  caddy: { reachable: boolean; admin_url: string; error?: string }
  docker: { available: boolean; container_count: number; error?: string }
  reconciler: { last_applied_at?: string; last_error?: string; site_count: number; conflicts: string[] }
  gui_host_count: number
  label_route_count: number
}

export interface UpstreamStatus {
  target: string
  up: boolean
  latency_ms: number
  status_code?: number
  error?: string
}

export interface HostHealth {
  host_id: string
  status: 'up' | 'degraded' | 'down' | 'disabled' | 'redirect'
  docker_state?: string
  latency_ms?: number
  checked_at: string
  upstreams: UpstreamStatus[]
}

export interface ConfigPreview {
  caddyfile: string
  conflicts: string[]
  site_count: number
  valid: boolean
  validation_error?: string
  adapted_json?: unknown
}

export interface ConfigSnapshot {
  id: string
  caddyfile: string
  trigger: string
  applied: boolean
  error_msg?: string
  created_at: string
}

export interface MetricsSummary {
  available: boolean
  total_requests: number
  status_2xx: number
  status_3xx: number
  status_4xx: number
  status_5xx: number
  in_flight: number
  upstreams_healthy: number
  upstreams_total: number
  error?: string
}

export interface AccessLogEntry {
  timestamp: string
  host: string
  method: string
  uri: string
  status: number
  duration_ms: number
  remote_ip: string
  user_agent?: string
  size: number
}

export interface APIKey {
  id: string
  name: string
  prefix: string
  last_used_at?: string
  created_at: string
}

export interface AuditEntry {
  id: string
  actor: string
  action: string
  target: string
  details?: string
  created_at: string
}

export interface CaddyBuildInfo {
  caddy_version: string
  plugins: { module: string; version: string }[]
  waf_rules_dir: string
  waf_rule_files: string[]
}

export interface WAFRuleFile {
  name: string
  size: number
  content: string
  updated_at: string
}

export interface OWASPRuleSummary {
  id: string
  phase?: string
  msg?: string
  severity?: string
  tags?: string[]
}

export interface OWASPRuleFile {
  file: string
  category: string
  rule_count: number
  rules: OWASPRuleSummary[]
  raw?: string
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`)
  }
  return data as T
}

export const api = {
  health: () => req<{ ok: boolean; version?: string; needs_setup: boolean }>('/api/health'),
  me: () => req<{ user: User }>('/api/auth/me'),
  setup: (username: string, password: string) =>
    req<{ user: User }>('/api/auth/setup', { method: 'POST', body: JSON.stringify({ username, password }) }),
  login: (username: string, password: string) =>
    req<{ user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => req<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  status: () => req<SystemStatus>('/api/status'),

  listHosts: () => req<{ hosts: ProxyHost[] }>('/api/hosts'),
  createHost: (h: ProxyHost) =>
    req<{ host: ProxyHost; sync_warning?: string }>('/api/hosts', { method: 'POST', body: JSON.stringify(h) }),
  updateHost: (id: string, h: ProxyHost) =>
    req<{ host: ProxyHost; sync_warning?: string }>(`/api/hosts/${id}`, { method: 'PUT', body: JSON.stringify(h) }),
  deleteHost: (id: string) =>
    req<{ ok: boolean; sync_warning?: string }>(`/api/hosts/${id}`, { method: 'DELETE' }),
  hostsHealth: () => req<{ health: Record<string, HostHealth> }>('/api/hosts/health'),
  checkHostsHealth: () =>
    req<{ health: Record<string, HostHealth> }>('/api/hosts/health/check', { method: 'POST' }),
  loadSampleConfig: () =>
    req<{ ok: boolean; created_hosts: number }>('/api/config/load-sample', { method: 'POST' }),

  listContainers: () => req<{ status: SystemStatus['docker']; containers: ContainerInfo[] }>('/api/docker/containers'),
  refreshDocker: () =>
    req<{ status: SystemStatus['docker']; containers: ContainerInfo[]; sync_warning?: string }>('/api/docker/refresh', {
      method: 'POST',
    }),
  listOverrides: () => req<{ overrides: DockerOverride[] }>('/api/docker/overrides'),
  upsertOverride: (ov: DockerOverride) =>
    req<{ override: DockerOverride; sync_warning?: string }>('/api/docker/overrides', {
      method: 'PUT',
      body: JSON.stringify(ov),
    }),
  deleteOverride: (matchKey: string) =>
    req<{ ok: boolean; sync_warning?: string }>(`/api/docker/overrides/${encodeURIComponent(matchKey)}`, {
      method: 'DELETE',
    }),

  listDNSProviders: () => req<{ providers: DNSProvider[] }>('/api/dns-providers'),
  createDNSProvider: (payload: { name: string; provider: string; credentials: Record<string, string> }) =>
    req<{ provider: DNSProvider }>('/api/dns-providers', { method: 'POST', body: JSON.stringify(payload) }),
  deleteDNSProvider: (id: string) => req<{ ok: boolean }>(`/api/dns-providers/${id}`, { method: 'DELETE' }),

  listCerts: () => req<{ custom_certs: CustomCert[]; domain_summary: DomainTLSStatus[] }>('/api/certs'),
  createCustomCert: (payload: { name: string; cert_pem: string; key_pem: string }) =>
    req<{ cert: CustomCert }>('/api/certs', { method: 'POST', body: JSON.stringify(payload) }),
  deleteCustomCert: (id: string) => req<{ ok: boolean }>(`/api/certs/${id}`, { method: 'DELETE' }),

  listAccessLists: () => req<{ access_lists: AccessList[] }>('/api/access-lists'),
  createAccessList: (payload: {
    name: string
    allowed_ips: string[]
    denied_ips: string[]
    basic_auth_users: BasicAuthUser[]
  }) => req<{ access_list: AccessList }>('/api/access-lists', { method: 'POST', body: JSON.stringify(payload) }),
  deleteAccessList: (id: string) => req<{ ok: boolean }>(`/api/access-lists/${id}`, { method: 'DELETE' }),

  getSettings: () => req<{ settings: GlobalSettings }>('/api/settings'),
  updateSettings: (s: GlobalSettings) =>
    req<{ settings: GlobalSettings; sync_warning?: string }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(s),
    }),

  configPreview: () => req<ConfigPreview>('/api/config/preview'),
  configSync: () => req<{ applied: boolean; site_count: number; caddyfile: string }>('/api/config/sync', { method: 'POST' }),
  listSnapshots: () => req<{ snapshots: ConfigSnapshot[] }>('/api/config/snapshots'),
  rollbackSnapshot: (id: string) =>
    req<{ ok: boolean; caddyfile: string }>(`/api/config/snapshots/${id}/rollback`, { method: 'POST' }),
  exportConfig: () => req<unknown>('/api/config/export'),
  importConfig: (payload: unknown) =>
    req<{ ok: boolean; imported_hosts: number; sync_warning?: string }>('/api/config/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  metrics: () => req<{ metrics: MetricsSummary }>('/api/metrics'),
  recentLogs: () =>
    req<{ entries: AccessLogEntry[]; log_path: string; storage?: string; retention_minutes?: number }>('/api/logs/recent'),

  listAPIKeys: () => req<{ api_keys: APIKey[] }>('/api/api-keys'),
  createAPIKey: (name: string) =>
    req<{ api_key: APIKey; plaintext: string }>('/api/api-keys', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteAPIKey: (id: string) => req<{ ok: boolean }>(`/api/api-keys/${id}`, { method: 'DELETE' }),
  listAuditLogs: () => req<{ audit_logs: AuditEntry[] }>('/api/audit-logs'),
  caddyInfo: () => req<CaddyBuildInfo>('/api/system/caddy-info'),
  listWAFRules: () => req<{ rules: WAFRuleFile[] }>('/api/waf-rules'),
  saveWAFRule: (name: string, content: string) =>
    req<{ rule: WAFRuleFile }>(`/api/waf-rules/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: JSON.stringify({ content }),
    }),
  deleteWAFRule: (name: string) =>
    req<{ ok: boolean }>(`/api/waf-rules/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  listOWASPRules: () =>
    req<{ total_files: number; total_rules: number; files: OWASPRuleFile[] }>('/api/waf-rules/owasp'),
  getOWASPRuleFile: (file: string) => req<OWASPRuleFile>(`/api/waf-rules/owasp/${encodeURIComponent(file)}`),
}
