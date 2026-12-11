import { useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import type {
  AccessList,
  CustomCert,
  DNSProvider,
  ForwardAuthConfig,
  PathRoute,
  ProxyHost,
  TLSMode,
} from '../api/client'

interface HostModalProps {
  initial?: Partial<ProxyHost>
  dnsProviders: DNSProvider[]
  customCerts: CustomCert[]
  accessLists: AccessList[]
  onClose: () => void
  onSave: (host: ProxyHost) => Promise<void>
}

type ModalTab = 'routing' | 'security' | 'advanced'

const FORWARD_AUTH_PRESETS: Record<string, Omit<ForwardAuthConfig, 'enabled'>> = {
  authelia: {
    preset: 'authelia',
    upstream: 'authelia:9091',
    uri: '/api/authz/forward-auth',
    copy_headers: ['Remote-User', 'Remote-Groups', 'Remote-Name', 'Remote-Email'],
  },
  authentik: {
    preset: 'authentik',
    upstream: 'authentik-server:9000',
    uri: '/outpost.goauthentik.io/auth/caddy',
    copy_headers: ['X-Authentik-Username', 'X-Authentik-Groups', 'X-Authentik-Email', 'X-Authentik-Name'],
  },
  tinyauth: {
    preset: 'tinyauth',
    upstream: 'tinyauth:3000',
    uri: '/api/auth/caddy',
    copy_headers: ['Remote-User', 'Remote-Name', 'Remote-Email', 'Remote-Groups'],
  },
}

export function HostModal({
  initial,
  dnsProviders,
  customCerts,
  accessLists,
  onClose,
  onSave,
}: HostModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('routing')

  // General & Routing
  const [name, setName] = useState(initial?.name ?? '')
  const [domainsText, setDomainsText] = useState((initial?.domains ?? []).join(', '))
  const [upstreamsText, setUpstreamsText] = useState((initial?.upstreams ?? []).join(', '))
  const [enabled, setEnabled] = useState(initial?.enabled ?? true)
  const [tlsMode, setTlsMode] = useState<TLSMode>(initial?.tls_mode ?? 'auto')
  const [dnsProviderID, setDnsProviderID] = useState(initial?.dns_provider_id ?? '')
  const [customCertID, setCustomCertID] = useState(initial?.custom_cert_id ?? '')
  const [lbPolicy, setLbPolicy] = useState(initial?.lb_policy ?? '')
  const [healthCheckPath, setHealthCheckPath] = useState(initial?.health_check_path ?? '')
  const [pathRoutes, setPathRoutes] = useState<PathRoute[]>(initial?.path_routes ?? [])

  // Redirect mode
  const [redirEnabled, setRedirEnabled] = useState(initial?.redirect?.enabled ?? false)
  const [redirTarget, setRedirTarget] = useState(initial?.redirect?.target ?? '')
  const [redirCode, setRedirCode] = useState(initial?.redirect?.code ?? 301)

  // Security & Auth
  const [wafMode, setWafMode] = useState<'' | 'off' | 'detect' | 'block'>(initial?.waf?.mode ?? 'off')
  const [wafBlockScanners, setWafBlockScanners] = useState(initial?.waf?.block_scanners ?? false)
  const [wafCustomRules, setWafCustomRules] = useState(initial?.waf?.custom_rules ?? '')
  const [accessListID, setAccessListID] = useState(initial?.access_list_id ?? '')
  const [securityHeaders, setSecurityHeaders] = useState(initial?.security_headers ?? false)
  const [rlEnabled, setRlEnabled] = useState(initial?.rate_limit?.enabled ?? false)
  const [rlEvents, setRlEvents] = useState(initial?.rate_limit?.events ?? 100)
  const [rlWindow, setRlWindow] = useState(initial?.rate_limit?.window ?? '1m')
  const [faEnabled, setFaEnabled] = useState(initial?.forward_auth?.enabled ?? false)
  const [faPreset, setFaPreset] = useState<'authelia' | 'authentik' | 'tinyauth' | 'custom'>(
    initial?.forward_auth?.preset ?? 'authelia',
  )
  const [faUpstream, setFaUpstream] = useState(initial?.forward_auth?.upstream ?? 'authelia:9091')
  const [faURI, setFaURI] = useState(initial?.forward_auth?.uri ?? '/api/authz/forward-auth')
  const [faHeaders, setFaHeaders] = useState(
    (initial?.forward_auth?.copy_headers ?? ['Remote-User', 'Remote-Groups', 'Remote-Name', 'Remote-Email']).join(', '),
  )

  // Headers & Advanced
  const [headersList, setHeadersList] = useState<{ k: string; v: string }[]>(
    Object.entries(initial?.custom_headers ?? {}).map(([k, v]) => ({ k, v })),
  )
  const [websockets, setWebsockets] = useState(initial?.websockets ?? true)
  const [preserveHost, setPreserveHost] = useState(initial?.preserve_host ?? false)
  const [insecureSkipVerify, setInsecureSkipVerify] = useState(initial?.insecure_skip_verify ?? false)
  const [rawDirectives, setRawDirectives] = useState(initial?.raw_directives ?? '')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const applyFAPreset = (preset: 'authelia' | 'authentik' | 'tinyauth' | 'custom') => {
    setFaPreset(preset)
    if (preset !== 'custom' && FORWARD_AUTH_PRESETS[preset]) {
      const p = FORWARD_AUTH_PRESETS[preset]
      setFaUpstream(p.upstream)
      setFaURI(p.uri)
      setFaHeaders(p.copy_headers.join(', '))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const domains = domainsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const upstreams = upstreamsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)

    if (domains.length === 0) {
      setError('Please provide at least one domain.')
      return
    }
    if (!redirEnabled && upstreams.length === 0 && pathRoutes.length === 0) {
      setError('Please provide at least one upstream, a path route, or enable Redirect mode.')
      return
    }
    if (tlsMode === 'dns' && !dnsProviderID) {
      setError('Please select a DNS-01 provider.')
      return
    }
    if (tlsMode === 'custom' && !customCertID) {
      setError('Please select a Custom PEM Certificate.')
      return
    }

    const customHeaders: Record<string, string> = {}
    for (const h of headersList) {
      if (h.k.trim()) customHeaders[h.k.trim()] = h.v
    }

    setSaving(true)
    try {
      await onSave({
        id: initial?.id,
        name: name.trim() || domains[0],
        domains,
        upstreams,
        enabled,
        tls_mode: tlsMode,
        dns_provider_id: tlsMode === 'dns' ? dnsProviderID : '',
        custom_cert_id: tlsMode === 'custom' ? customCertID : '',
        access_list_id: accessListID,
        security_headers: securityHeaders,
        lb_policy: lbPolicy,
        health_check_path: healthCheckPath.trim(),
        path_routes: pathRoutes.filter((r) => r.path.trim() && r.upstreams.length > 0),
        forward_auth: faEnabled
          ? {
              enabled: true,
              preset: faPreset,
              upstream: faUpstream.trim(),
              uri: faURI.trim(),
              copy_headers: faHeaders
                .split(/[\s,]+/)
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : null,
        rate_limit: rlEnabled ? { enabled: true, events: Number(rlEvents) || 100, window: rlWindow.trim() || '1m' } : null,
        redirect: redirEnabled ? { enabled: true, target: redirTarget.trim(), code: Number(redirCode) || 301 } : null,
        waf:
          (wafMode && wafMode !== 'off') || wafBlockScanners
            ? {
                mode: wafMode || 'off',
                block_scanners: wafBlockScanners,
                custom_rules: wafCustomRules.trim(),
              }
            : null,
        websockets,
        preserve_host: preserveHost,
        insecure_skip_verify: insecureSkipVerify,
        custom_headers: customHeaders,
        raw_directives: rawDirectives,
        docker_container: initial?.docker_container,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save proxy host')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold text-white">
            {initial?.id ? 'Configure Website / App' : 'Configure New Website / App'}
          </h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Inner Tabs */}
        <div className="flex gap-1 border-b border-slate-800 px-5 pt-2">
          {(
            [
              { id: 'routing', label: 'Routing & TLS' },
              { id: 'security', label: 'Security & Auth' },
              { id: 'advanced', label: 'Headers & Advanced' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
                activeTab === t.id
                  ? 'border-emerald-400 text-emerald-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {error}
            </div>
          )}

          {/* TAB 1: ROUTING & TLS */}
          {activeTab === 'routing' && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Display Name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Grafana Dashboard"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="flex items-end gap-5 pb-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setEnabled(e.target.checked)}
                      className="h-4 w-4 accent-emerald-500"
                    />
                    Host Enabled
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-cyan-300">
                    <input
                      type="checkbox"
                      checked={redirEnabled}
                      onChange={(e) => setRedirEnabled(e.target.checked)}
                      className="h-4 w-4 accent-cyan-500"
                    />
                    HTTP Redirect Mode
                  </label>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Domains <span className="text-slate-500">(comma or space separated)</span>
                </label>
                <input
                  value={domainsText}
                  onChange={(e) => setDomainsText(e.target.value)}
                  placeholder="app.example.com, *.example.com"
                  required
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              {redirEnabled ? (
                <div className="grid gap-3 rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs text-cyan-200">Redirect Target URL</label>
                    <input
                      value={redirTarget}
                      onChange={(e) => setRedirTarget(e.target.value)}
                      required
                      placeholder="https://example.com{uri}"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-cyan-200">Status Code</label>
                    <select
                      value={redirCode}
                      onChange={(e) => setRedirCode(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    >
                      <option value={301}>301 Permanent</option>
                      <option value={302}>302 Temporary</option>
                      <option value={308}>308 Permanent (Preserve Method)</option>
                    </select>
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      Target App / Server <span className="text-slate-500">(e.g. container:port or ip:port; add multiple for load balancing)</span>
                    </label>
                    <input
                      value={upstreamsText}
                      onChange={(e) => setUpstreamsText(e.target.value)}
                      placeholder="app1:3000, app2:3000"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-300">Load Balancing Policy</label>
                      <select
                        value={lbPolicy}
                        onChange={(e) => setLbPolicy(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      >
                        <option value="">Default (random)</option>
                        <option value="round_robin">round_robin</option>
                        <option value="least_conn">least_conn</option>
                        <option value="ip_hash">ip_hash</option>
                        <option value="first">first (active/passive)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-300">
                        Active Health Check URI <span className="text-slate-500">(optional)</span>
                      </label>
                      <input
                        value={healthCheckPath}
                        onChange={(e) => setHealthCheckPath(e.target.value)}
                        placeholder="/healthz"
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Path-based Routes */}
                  <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-300">Path-Based Routes</span>
                      <button
                        type="button"
                        onClick={() =>
                          setPathRoutes([...pathRoutes, { path: '/api/*', upstreams: [], strip_prefix: false }])
                        }
                        className="flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-emerald-300 hover:bg-slate-700"
                      >
                        <Plus className="h-3 w-3" /> Add Path Rule
                      </button>
                    </div>
                    {pathRoutes.map((pr, idx) => (
                      <div key={idx} className="grid items-center gap-2 sm:grid-cols-12">
                        <input
                          value={pr.path}
                          onChange={(e) => {
                            const next = [...pathRoutes]
                            next[idx] = { ...pr, path: e.target.value }
                            setPathRoutes(next)
                          }}
                          placeholder="/api/*"
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-white sm:col-span-4"
                        />
                        <input
                          value={pr.upstreams.join(', ')}
                          onChange={(e) => {
                            const next = [...pathRoutes]
                            next[idx] = {
                              ...pr,
                              upstreams: e.target.value
                                .split(/[\s,]+/)
                                .map((s) => s.trim())
                                .filter(Boolean),
                            }
                            setPathRoutes(next)
                          }}
                          placeholder="backend:8080"
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-white sm:col-span-5"
                        />
                        <label className="flex items-center gap-1 text-[11px] text-slate-300 sm:col-span-2">
                          <input
                            type="checkbox"
                            checked={pr.strip_prefix}
                            onChange={(e) => {
                              const next = [...pathRoutes]
                              next[idx] = { ...pr, strip_prefix: e.target.checked }
                              setPathRoutes(next)
                            }}
                            className="accent-emerald-500"
                          />
                          Strip
                        </label>
                        <button
                          type="button"
                          onClick={() => setPathRoutes(pathRoutes.filter((_, i) => i !== idx))}
                          className="justify-self-end text-slate-400 hover:text-red-400 sm:col-span-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* TLS Mode */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">TLS / HTTPS Mode</label>
                  <select
                    value={tlsMode}
                    onChange={(e) => setTlsMode(e.target.value as TLSMode)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="auto">Automatic HTTPS (HTTP-01 / Default)</option>
                    <option value="dns">ACME DNS-01 Challenge (Wildcards)</option>
                    <option value="custom">Custom PEM Certificate</option>
                    <option value="internal">Internal CA (Self-Signed / LAN)</option>
                    <option value="off">HTTP Only (Disable TLS)</option>
                  </select>
                </div>

                {tlsMode === 'dns' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-emerald-300">DNS-01 Provider</label>
                    <select
                      value={dnsProviderID}
                      onChange={(e) => setDnsProviderID(e.target.value)}
                      className="w-full rounded-lg border border-emerald-500/40 bg-slate-950 px-3 py-2 text-xs text-white"
                    >
                      <option value="">-- Select DNS Provider --</option>
                      {dnsProviders.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.provider})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {tlsMode === 'custom' && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-emerald-300">Custom PEM Cert</label>
                    <select
                      value={customCertID}
                      onChange={(e) => setCustomCertID(e.target.value)}
                      className="w-full rounded-lg border border-emerald-500/40 bg-slate-950 px-3 py-2 text-xs text-white"
                    >
                      <option value="">-- Select Certificate --</option>
                      {customCerts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB 2: SECURITY & AUTH */}
          {activeTab === 'security' && (
            <>
              {/* WAF & Attack Protection */}
              <div className="space-y-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-indigo-200">
                    Coraza WAF (OWASP CRS) & Attack Protection
                  </span>
                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                    PHP · ASP.NET · SQLi · XSS · RCE
                  </span>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">OWASP Core Rule Set Mode</label>
                  <select
                    value={wafMode}
                    onChange={(e) => setWafMode(e.target.value as '' | 'off' | 'detect' | 'block')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-400 focus:outline-none"
                  >
                    <option value="off">Off</option>
                    <option value="detect">Detect Only (Log attacks without blocking)</option>
                    <option value="block">Block (Active OWASP CRS protection — 403)</option>
                  </select>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={wafBlockScanners}
                    onChange={(e) => setWafBlockScanners(e.target.checked)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                  <span>
                    Block common scanner/exploit paths (<code className="text-indigo-300">*.php</code>,{' '}
                    <code className="text-indigo-300">*.aspx</code>, <code className="text-indigo-300">/.env</code>,{' '}
                    <code className="text-indigo-300">/.git</code>, <code className="text-indigo-300">/wp-admin</code>)
                  </span>
                </label>
                {(wafMode === 'block' || wafMode === 'detect') && (
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      Custom SecRule Directives <span className="text-slate-500">(optional)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={wafCustomRules}
                      onChange={(e) => setWafCustomRules(e.target.value)}
                      placeholder="SecRuleRemoveById 942100"
                      className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-200"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Attach Access List</label>
                <select
                  value={accessListID}
                  onChange={(e) => setAccessListID(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">None (Public)</option>
                  {accessLists.map((al) => (
                    <option key={al.id} value={al.id}>
                      {al.name}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={securityHeaders}
                  onChange={(e) => setSecurityHeaders(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
                <span>
                  <strong className="text-white">Enable Security Headers Preset</strong> — HSTS, X-Frame-Options,
                  X-Content-Type-Options, Referrer-Policy
                </span>
              </label>

              {/* Rate Limiting */}
              <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-200">
                  <input
                    type="checkbox"
                    checked={rlEnabled}
                    onChange={(e) => setRlEnabled(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  Per-IP Rate Limiting (requires caddy-ratelimit module)
                </label>
                {rlEnabled && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Max Requests</label>
                      <input
                        type="number"
                        min={1}
                        value={rlEvents}
                        onChange={(e) => setRlEvents(Number(e.target.value))}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Time Window</label>
                      <input
                        value={rlWindow}
                        onChange={(e) => setRlWindow(e.target.value)}
                        placeholder="1m"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Forward Auth */}
              <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-200">
                  <input
                    type="checkbox"
                    checked={faEnabled}
                    onChange={(e) => setFaEnabled(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  Forward Auth SSO (Authelia / Authentik / Tinyauth)
                </label>
                {faEnabled && (
                  <div className="space-y-2.5">
                    <div className="flex gap-2">
                      {(['authelia', 'authentik', 'tinyauth', 'custom'] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => applyFAPreset(p)}
                          className={`rounded-md px-2.5 py-1 text-xs capitalize ${
                            faPreset === p
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          }`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">Auth Upstream</label>
                        <input
                          value={faUpstream}
                          onChange={(e) => setFaUpstream(e.target.value)}
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-400">Verify URI</label>
                        <input
                          value={faURI}
                          onChange={(e) => setFaURI(e.target.value)}
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Copy Headers</label>
                      <input
                        value={faHeaders}
                        onChange={(e) => setFaHeaders(e.target.value)}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB 3: HEADERS & ADVANCED */}
          {activeTab === 'advanced' && (
            <>
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">Custom Response Headers</span>
                  <button
                    type="button"
                    onClick={() => setHeadersList([...headersList, { k: '', v: '' }])}
                    className="flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-emerald-300 hover:bg-slate-700"
                  >
                    <Plus className="h-3 w-3" /> Add Header
                  </button>
                </div>
                {headersList.map((h, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      value={h.k}
                      onChange={(e) => {
                        const next = [...headersList]
                        next[idx] = { ...h, k: e.target.value }
                        setHeadersList(next)
                      }}
                      placeholder="Header-Name"
                      className="flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-white"
                    />
                    <input
                      value={h.v}
                      onChange={(e) => {
                        const next = [...headersList]
                        next[idx] = { ...h, v: e.target.value }
                        setHeadersList(next)
                      }}
                      placeholder="Value"
                      className="flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setHeadersList(headersList.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-5">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={websockets}
                    onChange={(e) => setWebsockets(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  WebSockets
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={preserveHost}
                    onChange={(e) => setPreserveHost(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  Forward Target Host Header
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={insecureSkipVerify}
                    onChange={(e) => setInsecureSkipVerify(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  Allow Self-Signed Target HTTPS
                </label>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Custom Caddy Rules <span className="text-slate-500">(advanced, optional)</span>
                </label>
                <textarea
                  rows={4}
                  value={rawDirectives}
                  onChange={(e) => setRawDirectives(e.target.value)}
                  placeholder={"encode gzip zstd\n# custom directives..."}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {saving ? 'Saving & Syncing...' : 'Save & Apply'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
