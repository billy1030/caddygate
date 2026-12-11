import { useState } from 'react'
import { KeyRound, Lock, Plus, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { api, type CustomCert, type DNSProvider, type DomainTLSStatus } from '../api/client'
import { SearchSortBar } from './SearchSortBar'

interface CertificatesTabProps {
  providers: DNSProvider[]
  customCerts: CustomCert[]
  domainSummary: DomainTLSStatus[]
  onRefresh: () => Promise<void>
  notify: (type: 'ok' | 'warn' | 'err', msg: string) => void
}

const PROVIDER_FIELDS: Record<string, { key: string; label: string; placeholder: string }[]> = {
  cloudflare: [{ key: 'api_token', label: 'Cloudflare API Token', placeholder: 'cf_token_...' }],
  digitalocean: [{ key: 'api_token', label: 'DigitalOcean API Token', placeholder: 'dop_v1_...' }],
  duckdns: [{ key: 'api_token', label: 'DuckDNS Token', placeholder: 'uuid-token' }],
  porkbun: [
    { key: 'api_key', label: 'API Key', placeholder: 'pk1_...' },
    { key: 'api_secret_key', label: 'API Secret Key', placeholder: 'sk1_...' },
  ],
  route53: [
    { key: 'access_key_id', label: 'AWS Access Key ID', placeholder: 'AKIA...' },
    { key: 'secret_access_key', label: 'AWS Secret Access Key', placeholder: '••••••••' },
    { key: 'region', label: 'AWS Region (optional)', placeholder: 'us-east-1' },
  ],
}

const formatRenewCountdown = (iso?: string) => {
  if (!iso) return null
  const diffMs = new Date(iso).getTime() - Date.now()
  if (diffMs <= 0) return { label: 'Due now', urgent: true }
  const hours = Math.round(diffMs / 3600000)
  if (hours < 24) return { label: `in ${hours}h`, urgent: hours <= 2 }
  const days = Math.ceil(diffMs / 86400000)
  return { label: `in ${days}d`, urgent: days <= 7 }
}

export function CertificatesTab({
  providers,
  customCerts,
  domainSummary,
  onRefresh,
  notify,
}: CertificatesTabProps) {
  // DNS Provider form state
  const [showDNSForm, setShowDNSForm] = useState(false)
  const [dnsName, setDnsName] = useState('')
  const [dnsType, setDnsType] = useState('cloudflare')
  const [dnsCreds, setDnsCreds] = useState<Record<string, string>>({})

  // Custom Cert form state
  const [showCertForm, setShowCertForm] = useState(false)
  const [certName, setCertName] = useState('')
  const [certPEM, setCertPEM] = useState('')
  const [keyPEM, setKeyPEM] = useState('')

  // Search & Sort state for the 3 sections
  const [subTab, setSubTab] = useState<'domains' | 'dns' | 'custom'>('domains')
  const [domQuery, setDomQuery] = useState('')
  const [domSortBy, setDomSortBy] = useState('domain')
  const [domSortDir, setDomSortDir] = useState<'asc' | 'desc'>('asc')

  const [dnsQuery, setDnsQuery] = useState('')
  const [dnsSortBy, setDnsSortBy] = useState('name')
  const [dnsSortDir, setDnsSortDir] = useState<'asc' | 'desc'>('asc')

  const [certQuery, setCertQuery] = useState('')
  const [certSortBy, setCertSortBy] = useState('name')
  const [certSortDir, setCertSortDir] = useState<'asc' | 'desc'>('asc')

  const handleAddDNS = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api.createDNSProvider({ name: dnsName, provider: dnsType, credentials: dnsCreds })
      setDnsName('')
      setDnsCreds({})
      setShowDNSForm(false)
      notify('ok', `DNS-01 provider "${dnsName}" saved (encrypted at rest)`)
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save DNS provider')
    }
  }

  const handleAddCert = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api.createCustomCert({ name: certName, cert_pem: certPEM, key_pem: keyPEM })
      setCertName('')
      setCertPEM('')
      setKeyPEM('')
      setShowCertForm(false)
      notify('ok', `Certificate "${certName}" validated & imported`)
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to import certificate')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="shrink-0">
        <h1 className="text-lg font-bold text-white">TLS & Certificates</h1>
        <p className="text-xs text-slate-400">
          Inspect active domain expiry & next renewal day, configure DNS-01 providers, or upload custom PEM certs.
        </p>
      </div>

      <div className="flex shrink-0 gap-1 border-b border-slate-800">
        {(
          [
            { id: 'domains', label: `Active Domains (${domainSummary.length})` },
            { id: 'dns', label: `DNS-01 Providers (${providers.length})` },
            { id: 'custom', label: `Custom PEM Certs (${customCerts.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
              subTab === t.id
                ? 'border-emerald-400 text-emerald-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. Active Domain TLS Overview */}
      {subTab === 'domains' && (
      <section className="flex min-h-0 flex-1 flex-col gap-3">
        <h2 className="hidden items-center gap-2 text-sm font-semibold text-slate-200">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          Active Domain TLS Status
        </h2>
        {domainSummary.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
            No active domains configured yet.
          </div>
        ) : (
          <>
            <SearchSortBar
              query={domQuery}
              onQueryChange={setDomQuery}
              placeholder="Search domains, source, TLS mode, or issuer..."
              sortBy={domSortBy}
              onSortByChange={setDomSortBy}
              sortDir={domSortDir}
              onSortDirToggle={() => setDomSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              sortOptions={[
                { value: 'domain', label: 'Domain' },
                { value: 'next_renew', label: 'Next Renew' },
                { value: 'expiry', label: 'Expiry' },
                { value: 'source', label: 'Source' },
                { value: 'tls_mode', label: 'TLS Mode' },
              ]}
            />
            <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-900/60">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Domain</th>
                    <th className="px-4 py-2.5">Source</th>
                    <th className="px-4 py-2.5">TLS Mode</th>
                    <th className="px-4 py-2.5">Issuer</th>
                    <th className="px-4 py-2.5">Next Renew</th>
                    <th className="px-4 py-2.5">Expiry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {domainSummary
                    .filter((d) => {
                      if (!domQuery.trim()) return true
                      const q = domQuery.toLowerCase()
                      return (
                        d.domain.toLowerCase().includes(q) ||
                        d.source.toLowerCase().includes(q) ||
                        d.tls_mode.toLowerCase().includes(q) ||
                        (d.issuer ?? '').toLowerCase().includes(q)
                      )
                    })
                    .sort((a, b) => {
                      const mul = domSortDir === 'asc' ? 1 : -1
                      if (domSortBy === 'next_renew') return (a.next_renew ?? '').localeCompare(b.next_renew ?? '') * mul
                      if (domSortBy === 'expiry') return (a.expiry ?? '').localeCompare(b.expiry ?? '') * mul
                      if (domSortBy === 'source') return a.source.localeCompare(b.source) * mul
                      if (domSortBy === 'tls_mode') return a.tls_mode.localeCompare(b.tls_mode) * mul
                      return a.domain.localeCompare(b.domain) * mul
                    })
                    .map((d, idx) => {
                      const cd = formatRenewCountdown(d.next_renew)
                      return (
                        <tr key={idx}>
                          <td className="px-4 py-2.5 font-mono text-emerald-300">{d.domain}</td>
                          <td className="px-4 py-2.5 text-slate-300">{d.source}</td>
                          <td className="px-4 py-2.5">
                            <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">{d.tls_mode}</span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">{d.issuer || '—'}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-300">
                            {d.next_renew ? (
                              <div className="flex items-center gap-1.5">
                                <span>{new Date(d.next_renew).toLocaleDateString()}</span>
                                {cd && (
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                      cd.urgent
                                        ? 'bg-amber-500/15 text-amber-300'
                                        : 'bg-emerald-500/15 text-emerald-300'
                                    }`}
                                  >
                                    {cd.label}
                                  </span>
                                )}
                              </div>
                            ) : d.tls_mode === 'custom' ? (
                              <span className="text-slate-500">Manual</span>
                            ) : d.tls_mode === 'off' ? (
                              <span className="text-slate-500">—</span>
                            ) : (
                              <span className="text-slate-500">Pending cert</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-400">
                            {d.expiry ? new Date(d.expiry).toLocaleDateString() : '—'}
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      )}

      {/* 2. DNS-01 Challenge Providers */}
      {subTab === 'dns' && (
      <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            DNS-01 Challenge Providers
          </h2>
          <button
            onClick={() => setShowDNSForm((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
          >
            <Plus className="h-3.5 w-3.5" />
            Add DNS Provider
          </button>
        </div>

        {showDNSForm && (
          <form
            onSubmit={handleAddDNS}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-300">Profile Name</label>
                <input
                  value={dnsName}
                  onChange={(e) => setDnsName(e.target.value)}
                  required
                  placeholder="e.g. Cloudflare Production"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Provider</label>
                <select
                  value={dnsType}
                  onChange={(e) => {
                    setDnsType(e.target.value)
                    setDnsCreds({})
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="cloudflare">Cloudflare</option>
                  <option value="route53">AWS Route53</option>
                  <option value="digitalocean">DigitalOcean</option>
                  <option value="duckdns">DuckDNS</option>
                  <option value="porkbun">Porkbun</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {(PROVIDER_FIELDS[dnsType] ?? []).map((f) => (
                <div key={f.key}>
                  <label className="mb-1 block text-xs text-slate-300">{f.label}</label>
                  <input
                    type={f.key === 'region' ? 'text' : 'password'}
                    value={dnsCreds[f.key] ?? ''}
                    onChange={(e) => setDnsCreds({ ...dnsCreds, [f.key]: e.target.value })}
                    required={f.key !== 'region'}
                    placeholder={f.placeholder}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDNSForm(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                Encrypt & Save
              </button>
            </div>
          </form>
        )}

        {providers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-500">
            No DNS-01 providers configured. Add one to issue wildcard (<code className="text-slate-300">*.example.com</code>) or internal ACME certificates.
          </div>
        ) : (
          <>
            <SearchSortBar
              query={dnsQuery}
              onQueryChange={setDnsQuery}
              placeholder="Search DNS providers by name or type..."
              sortBy={dnsSortBy}
              onSortByChange={setDnsSortBy}
              sortDir={dnsSortDir}
              onSortDirToggle={() => setDnsSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              sortOptions={[
                { value: 'name', label: 'Name' },
                { value: 'provider', label: 'Provider' },
                { value: 'created_at', label: 'Created' },
              ]}
            />
            <div className="grid gap-2.5 sm:grid-cols-2">
              {providers
                .filter((p) => {
                  if (!dnsQuery.trim()) return true
                  const q = dnsQuery.toLowerCase()
                  return p.name.toLowerCase().includes(q) || p.provider.toLowerCase().includes(q)
                })
                .sort((a, b) => {
                  const mul = dnsSortDir === 'asc' ? 1 : -1
                  if (dnsSortBy === 'provider') return a.provider.localeCompare(b.provider) * mul
                  if (dnsSortBy === 'created_at') return a.created_at.localeCompare(b.created_at) * mul
                  return a.name.localeCompare(b.name) * mul
                })
                .map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-3.5"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-white">{p.name}</span>
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          {p.provider}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-400">
                        <Lock className="h-3 w-3" />
                        Encrypted keys: {p.credential_keys.join(', ')}
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        if (!confirm(`Delete DNS provider "${p.name}"?`)) return
                        await api.deleteDNSProvider(p.id)
                        notify('ok', `Deleted DNS provider "${p.name}"`)
                        await onRefresh()
                      }}
                      className="rounded p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
            </div>
          </>
        )}
      </section>
      )}

      {/* 3. Custom PEM Certificates */}
      {subTab === 'custom' && (
      <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Upload className="h-4 w-4 text-emerald-400" />
            Custom PEM Certificates
          </h2>
          <button
            onClick={() => setShowCertForm((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Import PEM Cert
          </button>
        </div>

        {showCertForm && (
          <form
            onSubmit={handleAddCert}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4"
          >
            <div>
              <label className="mb-1 block text-xs text-slate-300">Certificate Name</label>
              <input
                value={certName}
                onChange={(e) => setCertName(e.target.value)}
                required
                placeholder="e.g. Corporate Wildcard Cert"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-300">Certificate (PEM)</label>
                <textarea
                  rows={5}
                  value={certPEM}
                  onChange={(e) => setCertPEM(e.target.value)}
                  required
                  placeholder="-----BEGIN CERTIFICATE-----"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Private Key (PEM)</label>
                <textarea
                  rows={5}
                  value={keyPEM}
                  onChange={(e) => setKeyPEM(e.target.value)}
                  required
                  placeholder="-----BEGIN PRIVATE KEY-----"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCertForm(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                Validate & Import
              </button>
            </div>
          </form>
        )}

        {customCerts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-500">
            No custom PEM certificates uploaded.
          </div>
        ) : (
          <>
            <SearchSortBar
              query={certQuery}
              onQueryChange={setCertQuery}
              placeholder="Search custom certs by name, domain, or issuer..."
              sortBy={certSortBy}
              onSortByChange={setCertSortBy}
              sortDir={certSortDir}
              onSortDirToggle={() => setCertSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              sortOptions={[
                { value: 'name', label: 'Name' },
                { value: 'not_after', label: 'Expiry Date' },
                { value: 'created_at', label: 'Created' },
              ]}
            />
            <div className="grid gap-2.5">
              {customCerts
                .filter((c) => {
                  if (!certQuery.trim()) return true
                  const q = certQuery.toLowerCase()
                  return (
                    c.name.toLowerCase().includes(q) ||
                    c.domains.join(' ').toLowerCase().includes(q) ||
                    (c.issuer ?? '').toLowerCase().includes(q)
                  )
                })
                .sort((a, b) => {
                  const mul = certSortDir === 'asc' ? 1 : -1
                  if (certSortBy === 'not_after') return a.not_after.localeCompare(b.not_after) * mul
                  if (certSortBy === 'created_at') return a.created_at.localeCompare(b.created_at) * mul
                  return a.name.localeCompare(b.name) * mul
                })
                .map((c) => {
                  const expired = new Date(c.not_after).getTime() < Date.now()
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-3.5"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-white">{c.name}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              expired
                                ? 'bg-red-500/15 text-red-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {expired ? 'Expired' : `Expires ${new Date(c.not_after).toLocaleDateString()}`}
                          </span>
                        </div>
                        <div className="font-mono text-xs text-emerald-300">{c.domains.join(', ')}</div>
                        <div className="text-[11px] text-slate-400">Issuer: {c.issuer || 'Unknown'}</div>
                      </div>
                      <button
                        onClick={async () => {
                          if (!confirm(`Delete certificate "${c.name}"?`)) return
                          await api.deleteCustomCert(c.id)
                          notify('ok', `Deleted certificate "${c.name}"`)
                          await onRefresh()
                        }}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )
                })}
            </div>
          </>
        )}
      </section>
      )}
    </div>
  )
}
