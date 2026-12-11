import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  Box,
  Code2,
  Cpu,
  Edit3,
  Globe,
  Key,
  LayoutDashboard,
  Lock,
  LogOut,
  Plus,
  Power,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  Sliders,
  Trash2,
} from 'lucide-react'
import {
  api,
  type AccessList,
  type APIKey,
  type AuditEntry,
  type CaddyBuildInfo,
  type ConfigPreview,
  type ConfigSnapshot,
  type ContainerInfo,
  type CustomCert,
  type DNSProvider,
  type DockerOverride,
  type DomainTLSStatus,
  type GlobalSettings,
  type HostHealth,
  type MetricsSummary,
  type ProxyHost,
  type SystemStatus,
  type User,
  type WAFRuleFile,
} from './api/client'
import { HostModal } from './components/HostModal'
import { OverrideModal } from './components/OverrideModal'
import { CertificatesTab } from './components/CertificatesTab'
import { AccessListsTab } from './components/AccessListsTab'
import { DashboardTab } from './components/DashboardTab'
import { LiveLogsTab } from './components/LiveLogsTab'
import { ConfigStudioTab } from './components/ConfigStudioTab'
import { SecurityAuditTab } from './components/SecurityAuditTab'
import { EnginePluginsTab } from './components/EnginePluginsTab'
import { SearchSortBar } from './components/SearchSortBar'

type Tab =
  | 'dashboard'
  | 'hosts'
  | 'containers'
  | 'certs'
  | 'access'
  | 'logs'
  | 'caddyfile'
  | 'engine'
  | 'audit'
  | 'settings'

export default function App() {
  const [loading, setLoading] = useState(true)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [tab, setTab] = useState<Tab>('dashboard')

  // Auth form state
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [authErr, setAuthErr] = useState('')

  // Data state
  const [appVersion, setAppVersion] = useState('v0.3.0')
  const [status, setStatus] = useState<SystemStatus | null>(null)
  const [hosts, setHosts] = useState<ProxyHost[]>([])
  const [hostHealth, setHostHealth] = useState<Record<string, HostHealth>>({})
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [hostQuery, setHostQuery] = useState('')
  const [hostSortBy, setHostSortBy] = useState('name')
  const [hostSortDir, setHostSortDir] = useState<'asc' | 'desc'>('asc')
  const [ctrQuery, setCtrQuery] = useState('')
  const [ctrSortBy, setCtrSortBy] = useState('name')
  const [ctrSortDir, setCtrSortDir] = useState<'asc' | 'desc'>('asc')
  const [containers, setContainers] = useState<ContainerInfo[]>([])
  const [overrides, setOverrides] = useState<DockerOverride[]>([])
  const [dnsProviders, setDnsProviders] = useState<DNSProvider[]>([])
  const [customCerts, setCustomCerts] = useState<CustomCert[]>([])
  const [domainSummary, setDomainSummary] = useState<DomainTLSStatus[]>([])
  const [accessLists, setAccessLists] = useState<AccessList[]>([])
  const [preview, setPreview] = useState<ConfigPreview | null>(null)
  const [snapshots, setSnapshots] = useState<ConfigSnapshot[]>([])
  const [metrics, setMetrics] = useState<MetricsSummary | null>(null)
  const [apiKeys, setApiKeys] = useState<APIKey[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([])
  const [caddyInfo, setCaddyInfo] = useState<CaddyBuildInfo | null>(null)
  const [wafRules, setWafRules] = useState<WAFRuleFile[]>([])
  const [settings, setSettings] = useState<GlobalSettings>({
    acme_email: '',
    acme_staging: false,
    auto_https: '',
    default_dns_provider_id: '',
    internal_cert_lifetime: '90d',
    access_log_path: '',
    extra_global_conf: '',
  })

  const [toast, setToast] = useState<{ type: 'ok' | 'warn' | 'err'; msg: string } | null>(null)
  const [modalInitial, setModalInitial] = useState<Partial<ProxyHost> | null>(null)
  const [overrideTarget, setOverrideTarget] = useState<ContainerInfo | null>(null)

  const notify = (type: 'ok' | 'warn' | 'err', msg: string) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 5000)
  }

  const refreshAll = useCallback(async () => {
    try {
      const [st, hRes, hhRes, cRes, ovRes, dpRes, certRes, alRes, pRes, snapRes, mRes, akRes, audRes, ciRes, wrRes, sRes] = await Promise.all([
        api.status(),
        api.listHosts(),
        api.hostsHealth(),
        api.listContainers(),
        api.listOverrides(),
        api.listDNSProviders(),
        api.listCerts(),
        api.listAccessLists(),
        api.configPreview(),
        api.listSnapshots(),
        api.metrics(),
        api.listAPIKeys(),
        api.listAuditLogs(),
        api.caddyInfo(),
        api.listWAFRules(),
        api.getSettings(),
      ])
      setStatus(st)
      if (st.version) setAppVersion(st.version)
      setHosts(hRes.hosts ?? [])
      setHostHealth(hhRes.health ?? {})
      setContainers(cRes.containers ?? [])
      setOverrides(ovRes.overrides ?? [])
      setDnsProviders(dpRes.providers ?? [])
      setCustomCerts(certRes.custom_certs ?? [])
      setDomainSummary(certRes.domain_summary ?? [])
      setAccessLists(alRes.access_lists ?? [])
      setPreview(pRes)
      setSnapshots(snapRes.snapshots ?? [])
      setMetrics(mRes.metrics)
      setApiKeys(akRes.api_keys ?? [])
      setAuditLogs(audRes.audit_logs ?? [])
      setCaddyInfo(ciRes)
      setWafRules(wrRes.rules ?? [])
      setSettings(sRes.settings)
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load data')
    }
  }, [])

  useEffect(() => {
    ;(async () => {
      try {
        const h = await api.health()
        if (h.version) setAppVersion(h.version)
        setNeedsSetup(h.needs_setup)
        if (!h.needs_setup) {
          try {
            const me = await api.me()
            setUser(me.user)
          } catch {
            setUser(null)
          }
        }
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  useEffect(() => {
    if (!user) return
    refreshAll()
    const timer = setInterval(() => {
      api
        .hostsHealth()
        .then((res) => setHostHealth(res.health ?? {}))
        .catch(() => {})
    }, 15000)
    return () => clearInterval(timer)
  }, [user, refreshAll])

  const handleCheckHealthNow = async () => {
    setCheckingHealth(true)
    try {
      const res = await api.checkHostsHealth()
      setHostHealth(res.health ?? {})
      notify('ok', 'Upstream & client container status refreshed')
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Health check failed')
    } finally {
      setCheckingHealth(false)
    }
  }

  const handleLoadSample = async () => {
    try {
      const res = await api.loadSampleConfig()
      notify('ok', `Loaded ${res.created_hosts} sample proxy hosts`)
      await refreshAll()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load sample config')
    }
  }

  const overrideByKey = new Map(overrides.map((o) => [o.match_key, o]))

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setAuthErr('')
    try {
      const res = needsSetup
        ? await api.setup(username, password)
        : await api.login(username, password)
      setNeedsSetup(false)
      setUser(res.user)
      setPassword('')
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Authentication failed')
    }
  }

  const handleLogout = async () => {
    await api.logout()
    setUser(null)
  }

  const handleSaveHost = async (h: ProxyHost) => {
    const res = h.id ? await api.updateHost(h.id, h) : await api.createHost(h)
    if (res.sync_warning) {
      notify('warn', `Saved, but Caddy sync warned: ${res.sync_warning}`)
    } else {
      notify('ok', `Proxy host "${h.name}" saved & applied`)
    }
    await refreshAll()
  }

  const handleToggleHost = async (h: ProxyHost) => {
    if (!h.id) return
    const res = await api.updateHost(h.id, { ...h, enabled: !h.enabled })
    if (res.sync_warning) {
      notify('warn', `Updated, sync warning: ${res.sync_warning}`)
    }
    await refreshAll()
  }

  const handleDeleteHost = async (h: ProxyHost) => {
    if (!h.id || !confirm(`Delete proxy host "${h.name}"?`)) return
    await api.deleteHost(h.id)
    notify('ok', `Deleted "${h.name}"`)
    await refreshAll()
  }

  const handleExposeContainer = (c: ContainerInfo) => {
    const port = c.exposed_ports?.[0] ?? 80
    setModalInitial({
      name: c.name,
      domains: [`${c.name}.local`],
      upstreams: [`${c.name}:${port}`],
      enabled: true,
      tls_mode: 'internal',
      websockets: true,
      docker_container: c.name,
    })
  }

  const handleSaveOverride = async (ov: DockerOverride) => {
    const res = await api.upsertOverride(ov)
    if (res.sync_warning) {
      notify('warn', `Override saved, sync warning: ${res.sync_warning}`)
    } else {
      notify('ok', `Override for "${ov.match_key}" saved & applied`)
    }
    await refreshAll()
  }

  const handleDeleteOverride = async (matchKey: string) => {
    await api.deleteOverride(matchKey)
    notify('ok', `Removed override for "${matchKey}"`)
    await refreshAll()
  }

  const handleSyncNow = async () => {
    try {
      const res = await api.configSync()
      notify('ok', `Applied config (${res.site_count} sites)`)
      await refreshAll()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Sync failed')
    }
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const res = await api.updateSettings(settings)
      if (res.sync_warning) {
        notify('warn', `Settings saved, sync warning: ${res.sync_warning}`)
      } else {
        notify('ok', 'Global settings saved & applied')
      }
      await refreshAll()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save settings')
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        Loading CaddyGate...
      </div>
    )
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
        <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-7 shadow-2xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Shield className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-white">CaddyGate</h1>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                  {appVersion}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {needsSetup ? 'Create initial admin account' : 'Sign in to manage proxies'}
              </p>
            </div>
          </div>

          {authErr && (
            <div className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {authErr}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Username</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                minLength={3}
                autoFocus
                placeholder="admin"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={needsSetup ? 8 : 1}
                placeholder={needsSetup ? 'Minimum 8 characters' : '••••••••'}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-emerald-600 py-2.5 text-sm font-medium text-white hover:bg-emerald-500"
            >
              {needsSetup ? 'Create Admin Account' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Sidebar */}
      <aside className="flex h-full w-64 shrink-0 flex-col border-r border-slate-800/80 bg-slate-900/60">
        <div className="flex items-center gap-2.5 border-b border-slate-800/80 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight text-white">CaddyGate</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                {appVersion}
              </span>
            </div>
            <div className="text-[11px] text-slate-400">Hybrid Docker Proxy</div>
          </div>
        </div>

        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
          {(
            [
              { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
              { id: 'hosts', label: 'Proxy Hosts', icon: Globe, badge: hosts.length },
              { id: 'containers', label: 'Docker Containers', icon: Box, badge: containers.length },
              { id: 'certs', label: 'TLS & Certificates', icon: Lock, badge: dnsProviders.length + customCerts.length },
              { id: 'access', label: 'Access Lists', icon: ShieldAlert, badge: accessLists.length },
              { id: 'logs', label: 'Live Logs', icon: Activity },
              { id: 'caddyfile', label: 'Config Studio', icon: Code2, badge: preview?.site_count ?? 0 },
              { id: 'engine', label: 'Engine & Plugins', icon: Cpu, badge: caddyInfo?.plugins.length ?? 0 },
              { id: 'audit', label: 'API Keys & Audit', icon: Key, badge: apiKeys.length },
              { id: 'settings', label: 'Global Settings', icon: Settings },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {'badge' in item && (
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        {/* Health Status Footer */}
        <div className="space-y-2 border-t border-slate-800/80 p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Caddy Admin</span>
            <span
              className={`flex items-center gap-1 font-medium ${
                status?.caddy.reachable ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  status?.caddy.reachable ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {status?.caddy.reachable ? 'Connected' : 'Offline'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Docker Engine</span>
            <span
              className={`flex items-center gap-1 font-medium ${
                status?.docker.available ? 'text-emerald-400' : 'text-slate-500'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  status?.docker.available ? 'bg-emerald-400' : 'bg-slate-600'
                }`}
              />
              {status?.docker.available ? 'Connected' : 'Unavailable'}
            </span>
          </div>
          <div className="flex items-center justify-between pt-2">
            <span className="text-slate-500">Signed in: {user.username}</span>
            <button
              onClick={handleLogout}
              title="Sign out"
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content (locked to single viewport; inner panels scroll) */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden p-5">
        {toast && (
          <div
            className={`mb-3 flex shrink-0 items-center gap-2 rounded-lg border px-4 py-2 text-sm ${
              toast.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : toast.type === 'warn'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  : 'border-red-500/40 bg-red-500/10 text-red-200'
            }`}
          >
            {toast.msg}
          </div>
        )}

        {/* TAB 0: DASHBOARD */}
        {tab === 'dashboard' && <DashboardTab status={status} metrics={metrics} auditLogs={auditLogs} />}

        {/* TAB 1: PROXY HOSTS */}
        {tab === 'hosts' && (
          <div className="flex h-full min-h-0 flex-col gap-3">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-white">Proxy Hosts</h1>
                <p className="text-xs text-slate-400">
                  GUI-managed reverse proxy routes with live client/upstream UP/DOWN detection.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleLoadSample}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Load Demo Setup
                </button>
                <button
                  onClick={handleCheckHealthNow}
                  disabled={checkingHealth}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
                  Test Connections
                </button>
                <button
                  onClick={() => setModalInitial({ enabled: true, tls_mode: 'auto', websockets: true })}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-500"
                >
                  <Plus className="h-4 w-4" />
                  Add Website / App
                </button>
              </div>
            </div>

            {hosts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center">
                <Globe className="mx-auto mb-3 h-10 w-10 text-slate-600" />
                <p className="text-sm font-medium text-slate-300">No GUI proxy hosts configured yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  Add a manual proxy host, expose a container, or click "Load Sample Config" to try ready-made routes.
                </p>
              </div>
            ) : (
              <>
                <SearchSortBar
                  query={hostQuery}
                  onQueryChange={setHostQuery}
                  placeholder="Search proxy hosts by name, domain, upstream, TLS, or status..."
                  sortBy={hostSortBy}
                  onSortByChange={setHostSortBy}
                  sortDir={hostSortDir}
                  onSortDirToggle={() => setHostSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  sortOptions={[
                    { value: 'name', label: 'Name' },
                    { value: 'status', label: 'Client Status' },
                    { value: 'domain', label: 'Domain' },
                    { value: 'tls', label: 'TLS Mode' },
                  ]}
                />
                <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-900/60">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Website / App</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Domains</th>
                        <th className="px-4 py-3">Target App / Server</th>
                        <th className="px-4 py-3">HTTPS</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {hosts
                        .filter((h) => {
                          if (!hostQuery.trim()) return true
                          const q = hostQuery.toLowerCase()
                          const st = (h.id ? hostHealth[h.id]?.status : '') || ''
                          return (
                            h.name.toLowerCase().includes(q) ||
                            h.domains.join(' ').toLowerCase().includes(q) ||
                            h.upstreams.join(' ').toLowerCase().includes(q) ||
                            h.tls_mode.toLowerCase().includes(q) ||
                            st.toLowerCase().includes(q)
                          )
                        })
                        .sort((a, b) => {
                          const mul = hostSortDir === 'asc' ? 1 : -1
                          const stA = (a.id ? hostHealth[a.id]?.status : '') || (a.enabled ? 'down' : 'disabled')
                          const stB = (b.id ? hostHealth[b.id]?.status : '') || (b.enabled ? 'down' : 'disabled')
                          if (hostSortBy === 'status') return stA.localeCompare(stB) * mul
                          if (hostSortBy === 'domain') return (a.domains[0] ?? '').localeCompare(b.domains[0] ?? '') * mul
                          if (hostSortBy === 'tls') return a.tls_mode.localeCompare(b.tls_mode) * mul
                          return a.name.localeCompare(b.name) * mul
                        })
                        .map((h) => {
                      const hh = h.id ? hostHealth[h.id] : undefined
                      const st = hh?.status ?? (h.enabled ? 'down' : 'disabled')
                      const errTip = hh?.upstreams?.find((u) => !u.up)?.error || ''
                      const badgeCls =
                        st === 'up'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : st === 'degraded'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : st === 'redirect'
                              ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                              : st === 'disabled'
                                ? 'bg-slate-800 text-slate-400 border-slate-700'
                                : 'bg-red-500/15 text-red-300 border-red-500/30'
                      return (
                        <tr key={h.id} className="hover:bg-slate-800/30">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-white">{h.name}</span>
                              {((h.waf?.mode && h.waf.mode !== 'off') || h.waf?.block_scanners) && (
                                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                                  WAF{h.waf?.mode === 'block' ? ':ON' : h.waf?.mode === 'detect' ? ':LOG' : ''}
                                </span>
                              )}
                            </div>
                            {hh?.docker_state && (
                              <div className="text-[11px] text-slate-400">Docker: {hh.docker_state}</div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              title={errTip}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${badgeCls}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  st === 'up'
                                    ? 'bg-emerald-400'
                                    : st === 'degraded'
                                      ? 'bg-amber-400'
                                      : st === 'redirect'
                                        ? 'bg-cyan-400'
                                        : st === 'disabled'
                                          ? 'bg-slate-500'
                                          : 'bg-red-400'
                                }`}
                              />
                              {st}
                              {st === 'up' && hh?.latency_ms !== undefined ? ` · ${hh.latency_ms}ms` : ''}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-emerald-300">
                            {h.domains.join(', ')}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-300">
                            {h.redirect?.enabled ? `→ ${h.redirect.target}` : h.upstreams.join(', ')}
                          </td>
                          <td className="px-4 py-3">
                            <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                              {h.tls_mode}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={() => handleToggleHost(h)}
                                title={h.enabled ? 'Disable' : 'Enable'}
                                className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                              >
                                <Power className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => setModalInitial(h)}
                                title="Edit"
                                className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                              <button
                                onClick={() => handleDeleteHost(h)}
                                title="Delete"
                                className="rounded p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: DOCKER CONTAINERS */}
        {tab === 'containers' && (
          <div className="flex h-full min-h-0 flex-col gap-3">
            <div className="flex shrink-0 items-center justify-between">
              <div>
                <h1 className="text-xl font-bold text-white">Docker Containers</h1>
                <p className="text-xs text-slate-400">
                  Auto-discovered containers, parsed <code className="text-emerald-300">caddy*</code> labels, GUI overrides, and one-click exposure.
                </p>
              </div>
              <button
                onClick={async () => {
                  try {
                    await api.refreshDocker()
                    await refreshAll()
                    notify('ok', 'Docker container list refreshed')
                  } catch (err) {
                    notify('err', err instanceof Error ? err.message : 'Refresh failed')
                  }
                }}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
              >
                <RefreshCw className="h-4 w-4" />
                Refresh
              </button>
            </div>

            {!status?.docker.available ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-6 text-sm text-amber-200">
                Docker Engine is not currently reachable ({status?.docker.error || 'start Docker Desktop or mount /var/run/docker.sock'}).
              </div>
            ) : (
              <>
                <SearchSortBar
                  query={ctrQuery}
                  onQueryChange={setCtrQuery}
                  placeholder="Search containers by name, image, network, state, or label domain..."
                  sortBy={ctrSortBy}
                  onSortByChange={setCtrSortBy}
                  sortDir={ctrSortDir}
                  onSortDirToggle={() => setCtrSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                  sortOptions={[
                    { value: 'name', label: 'Name' },
                    { value: 'state', label: 'State' },
                    { value: 'image', label: 'Image' },
                    { value: 'ports', label: 'Ports' },
                  ]}
                />
                <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto">
                  {(() => {
                    const caddySelf = containers.find((x) => x.name === 'caddygate' || x.name === 'caddydock')
                    const caddyNets = new Set(Object.keys(caddySelf?.networks ?? {}))
                    return containers
                      .filter((c) => {
                        if (!ctrQuery.trim()) return true
                        const q = ctrQuery.toLowerCase()
                        const nets = Object.keys(c.networks ?? {}).join(' ')
                        const domains = (c.parsed_routes ?? []).flatMap((r) => r.domains).join(' ')
                        return (
                          c.name.toLowerCase().includes(q) ||
                          c.image.toLowerCase().includes(q) ||
                          c.state.toLowerCase().includes(q) ||
                          nets.toLowerCase().includes(q) ||
                          domains.toLowerCase().includes(q)
                        )
                      })
                      .sort((a, b) => {
                        const mul = ctrSortDir === 'asc' ? 1 : -1
                        if (ctrSortBy === 'state') return a.state.localeCompare(b.state) * mul
                        if (ctrSortBy === 'image') return a.image.localeCompare(b.image) * mul
                        if (ctrSortBy === 'ports') return ((a.exposed_ports?.length ?? 0) - (b.exposed_ports?.length ?? 0)) * mul
                        return a.name.localeCompare(b.name) * mul
                      })
                      .map((c) => {
                    const hasLabels = (c.parsed_routes?.length ?? 0) > 0
                    const ov = overrideByKey.get(c.match_key)
                    const netNames = Object.keys(c.networks ?? {})
                    const sharesNet =
                      caddyNets.size === 0 || c.name === 'caddygate' || c.name === 'caddydock' || netNames.some((n) => caddyNets.has(n))
                    return (
                      <div
                        key={c.id}
                        className="flex flex-col justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 sm:flex-row sm:items-center"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                c.state === 'running' ? 'bg-emerald-400' : 'bg-slate-600'
                              }`}
                            />
                            <span className="font-semibold text-white">{c.name}</span>
                            <span className="font-mono text-xs text-slate-500">{c.short_id}</span>
                            {hasLabels && ov ? (
                              <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-300">
                                Auto + Custom Rules
                              </span>
                            ) : hasLabels ? (
                              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                Auto-Configured
                              </span>
                            ) : (
                              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
                                Not Proxied
                              </span>
                            )}
                            {!sharesNet && (
                              <span
                                title={`Run: docker network connect ${[...caddyNets][0]} ${c.name}`}
                                className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300"
                              >
                                Different Docker Network
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400">
                            Image: <span className="font-mono text-slate-300">{c.image}</span> · Ports:{' '}
                            <span className="font-mono text-slate-300">
                              {c.exposed_ports?.length ? c.exposed_ports.join(', ') : 'none'}
                            </span>
                            {netNames.length > 0 && (
                              <>
                                {' '}
                                · Networks:{' '}
                                <span className="font-mono text-slate-300">{netNames.join(', ')}</span>
                              </>
                            )}
                          </div>
                          {hasLabels && (
                            <div className="pt-1 text-xs text-emerald-300">
                              {c.parsed_routes?.map((r, i) => (
                                <div key={i} className="font-mono">
                                  {r.domains.join(', ')} → {r.upstream}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {hasLabels && (
                            <button
                              onClick={() => setOverrideTarget(c)}
                              className="flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
                            >
                              <Sliders className="h-3.5 w-3.5" />
                              Customize Rules
                            </button>
                          )}
                          <button
                            onClick={() => handleExposeContainer(c)}
                            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                          >
                            Configure Proxy
                          </button>
                        </div>
                      </div>
                    )
                  })
                })()}
              </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: TLS & CERTIFICATES */}
        {tab === 'certs' && (
          <CertificatesTab
            providers={dnsProviders}
            customCerts={customCerts}
            domainSummary={domainSummary}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}

        {/* TAB 3B: ACCESS LISTS */}
        {tab === 'access' && (
          <AccessListsTab accessLists={accessLists} onRefresh={refreshAll} notify={notify} />
        )}

        {/* TAB 4: LIVE LOGS */}
        {tab === 'logs' && <LiveLogsTab />}

        {/* TAB 5: CONFIG STUDIO */}
        {tab === 'caddyfile' && (
          <ConfigStudioTab
            preview={preview}
            snapshots={snapshots}
            onSync={handleSyncNow}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}

        {/* TAB 5B: ENGINE, PLUGINS & WAF RULES */}
        {tab === 'engine' && (
          <EnginePluginsTab
            caddyInfo={caddyInfo}
            wafRules={wafRules}
            onReload={handleSyncNow}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}

        {/* TAB 6: API KEYS & AUDIT */}
        {tab === 'audit' && (
          <SecurityAuditTab
            apiKeys={apiKeys}
            auditLogs={auditLogs}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}

        {/* TAB 5: GLOBAL SETTINGS */}
        {tab === 'settings' && (
          <div className="flex h-full min-h-0 max-w-3xl flex-col gap-4">
            <div className="shrink-0">
              <h1 className="text-lg font-bold text-white">Global Caddy Settings</h1>
              <p className="text-xs text-slate-400">
                Applied to the global options block at the top of the generated Caddyfile.
              </p>
            </div>

            <form
              onSubmit={handleSaveSettings}
              className="min-h-0 flex-1 space-y-4 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">ACME Email</label>
                <input
                  type="email"
                  value={settings.acme_email}
                  onChange={(e) => setSettings({ ...settings, acme_email: e.target.value })}
                  placeholder="admin@example.com"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
                <input
                  type="checkbox"
                  checked={settings.acme_staging}
                  onChange={(e) => setSettings({ ...settings, acme_staging: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
                Use Let's Encrypt Staging CA (recommended while testing)
              </label>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Auto HTTPS Mode</label>
                <select
                  value={settings.auto_https}
                  onChange={(e) => setSettings({ ...settings, auto_https: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">Default (Enabled)</option>
                  <option value="disable_redirects">Disable HTTP→HTTPS Redirects</option>
                  <option value="off">Off</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Internal CA Certificate Lifetime <span className="text-slate-500">(for tls internal hosts)</span>
                </label>
                <select
                  value={settings.internal_cert_lifetime ?? '90d'}
                  onChange={(e) => setSettings({ ...settings, internal_cert_lifetime: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="12h">12 hours (Caddy default)</option>
                  <option value="30d">30 days (renews in 20d)</option>
                  <option value="60d">60 days (renews in 40d)</option>
                  <option value="90d">90 days (renews in 60d — Recommended)</option>
                  <option value="180d">180 days (renews in 120d)</option>
                  <option value="365d">365 days (renews in 243d)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Default Global DNS-01 Provider <span className="text-slate-500">(optional)</span>
                </label>
                <select
                  value={settings.default_dns_provider_id ?? ''}
                  onChange={(e) => setSettings({ ...settings, default_dns_provider_id: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">None (use HTTP-01 unless specified per host)</option>
                  {dnsProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.provider})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Extra Global Options <span className="text-slate-500">(optional)</span>
                </label>
                <textarea
                  rows={4}
                  value={settings.extra_global_conf}
                  onChange={(e) => setSettings({ ...settings, extra_global_conf: e.target.value })}
                  placeholder="# e.g. debug"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
              >
                Save Global Settings
              </button>
            </form>
          </div>
        )}
      </main>

      {modalInitial && (
        <HostModal
          initial={modalInitial}
          dnsProviders={dnsProviders}
          customCerts={customCerts}
          accessLists={accessLists}
          onClose={() => setModalInitial(null)}
          onSave={handleSaveHost}
        />
      )}

      {overrideTarget && (
        <OverrideModal
          container={overrideTarget}
          existing={overrideByKey.get(overrideTarget.match_key)}
          onClose={() => setOverrideTarget(null)}
          onSave={handleSaveOverride}
          onDelete={handleDeleteOverride}
        />
      )}
    </div>
  )
}
