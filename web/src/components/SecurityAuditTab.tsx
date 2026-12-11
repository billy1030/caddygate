import { useState } from 'react'
import { ClipboardList, Copy, Key, Plus, Trash2 } from 'lucide-react'
import { api, type APIKey, type AuditEntry } from '../api/client'
import { SearchSortBar } from './SearchSortBar'

interface SecurityAuditTabProps {
  apiKeys: APIKey[]
  auditLogs: AuditEntry[]
  onRefresh: () => Promise<void>
  notify: (type: 'ok' | 'warn' | 'err', msg: string) => void
}

export function SecurityAuditTab({ apiKeys, auditLogs, onRefresh, notify }: SecurityAuditTabProps) {
  const [subTab, setSubTab] = useState<'audit' | 'keys'>('audit')
  const [keyName, setKeyName] = useState('')
  const [createdToken, setCreatedToken] = useState('')
  const [keyQuery, setKeyQuery] = useState('')
  const [keySortBy, setKeySortBy] = useState('created_at')
  const [keySortDir, setKeySortDir] = useState<'asc' | 'desc'>('desc')
  const [auditQuery, setAuditQuery] = useState('')
  const [auditSortBy, setAuditSortBy] = useState('created_at')
  const [auditSortDir, setAuditSortDir] = useState<'asc' | 'desc'>('desc')

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!keyName.trim()) return
    try {
      const res = await api.createAPIKey(keyName.trim())
      setCreatedToken(res.plaintext)
      setKeyName('')
      notify('ok', `API key "${res.api_key.name}" created`)
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create API key')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="shrink-0">
        <h1 className="text-lg font-bold text-white">API Keys & Audit Log</h1>
        <p className="text-xs text-slate-400">
          Generate bearer API keys for CI/CD automation and review every configuration change made in CaddyGate.
        </p>
      </div>

      <div className="flex shrink-0 gap-1 border-b border-slate-800">
        <button
          type="button"
          onClick={() => setSubTab('audit')}
          className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
            subTab === 'audit'
              ? 'border-emerald-400 text-emerald-300'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Audit Log ({auditLogs.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('keys')}
          className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
            subTab === 'keys'
              ? 'border-emerald-400 text-emerald-300'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Scoped API Keys ({apiKeys.length})
        </button>
      </div>

      {/* API Keys Section */}
      {subTab === 'keys' && (
      <section className="flex min-h-0 flex-1 flex-col gap-3">
        <h2 className="hidden items-center gap-2 text-sm font-semibold text-slate-200">
          <Key className="h-4 w-4 text-emerald-400" />
          Scoped API Keys
        </h2>

        <form onSubmit={handleCreateKey} className="flex gap-2">
          <input
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            required
            placeholder="Key label (e.g. GitHub Actions Deploy)"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500"
          >
            <Plus className="h-3.5 w-3.5" /> Create API Key
          </button>
        </form>

        {createdToken && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs">
            <div className="mb-1.5 font-semibold text-emerald-200">
              Copy your new API key now — it will not be shown again:
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded bg-slate-950 px-3 py-2 font-mono text-emerald-300">
                {createdToken}
              </code>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(createdToken)
                  notify('ok', 'Copied API key to clipboard')
                }}
                className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-white hover:bg-emerald-500"
              >
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
            </div>
          </div>
        )}

        {apiKeys.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-500">
            No API keys created. Authenticate external scripts with <code className="text-slate-300">Authorization: Bearer cdk_...</code>
          </div>
        ) : (
          <>
            <SearchSortBar
              query={keyQuery}
              onQueryChange={setKeyQuery}
              placeholder="Search API keys by name or prefix..."
              sortBy={keySortBy}
              onSortByChange={setKeySortBy}
              sortDir={keySortDir}
              onSortDirToggle={() => setKeySortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              sortOptions={[
                { value: 'created_at', label: 'Created' },
                { value: 'name', label: 'Name' },
                { value: 'last_used_at', label: 'Last Used' },
              ]}
            />
            <div className="min-h-0 flex-1 divide-y divide-slate-800/70 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60">
              {apiKeys
                .filter((k) => {
                  if (!keyQuery.trim()) return true
                  const q = keyQuery.toLowerCase()
                  return k.name.toLowerCase().includes(q) || k.prefix.toLowerCase().includes(q)
                })
                .sort((a, b) => {
                  const mul = keySortDir === 'asc' ? 1 : -1
                  if (keySortBy === 'name') return a.name.localeCompare(b.name) * mul
                  if (keySortBy === 'last_used_at') return (a.last_used_at ?? '').localeCompare(b.last_used_at ?? '') * mul
                  return a.created_at.localeCompare(b.created_at) * mul
                })
                .map((k) => (
                  <div key={k.id} className="flex items-center justify-between px-4 py-3 text-xs">
                    <div>
                      <div className="font-medium text-white">{k.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                        {k.prefix} · Created {new Date(k.created_at).toLocaleDateString()}
                        {k.last_used_at && ` · Last used ${new Date(k.last_used_at).toLocaleString()}`}
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        if (!confirm(`Revoke API key "${k.name}"?`)) return
                        await api.deleteAPIKey(k.id)
                        notify('ok', `Revoked API key "${k.name}"`)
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

      {/* Audit Log Table */}
      {subTab === 'audit' && (
      <section className="flex min-h-0 flex-1 flex-col gap-3">
        <h2 className="hidden items-center gap-2 text-sm font-semibold text-slate-200">
          <ClipboardList className="h-4 w-4 text-emerald-400" />
          Audit Log
        </h2>
        {auditLogs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
            No audit entries yet.
          </div>
        ) : (
          <>
            <SearchSortBar
              query={auditQuery}
              onQueryChange={setAuditQuery}
              placeholder="Search audit log by actor, action, target, or details..."
              sortBy={auditSortBy}
              onSortByChange={setAuditSortBy}
              sortDir={auditSortDir}
              onSortDirToggle={() => setAuditSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              sortOptions={[
                { value: 'created_at', label: 'Timestamp' },
                { value: 'actor', label: 'Actor' },
                { value: 'action', label: 'Action' },
                { value: 'target', label: 'Target' },
              ]}
            />
            <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-900/60">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5">Actor</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Target</th>
                    <th className="px-4 py-2.5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {auditLogs
                    .filter((a) => {
                      if (!auditQuery.trim()) return true
                      const q = auditQuery.toLowerCase()
                      return (
                        a.actor.toLowerCase().includes(q) ||
                        a.action.toLowerCase().includes(q) ||
                        a.target.toLowerCase().includes(q) ||
                        (a.details ?? '').toLowerCase().includes(q)
                      )
                    })
                    .sort((a, b) => {
                      const mul = auditSortDir === 'asc' ? 1 : -1
                      if (auditSortBy === 'actor') return a.actor.localeCompare(b.actor) * mul
                      if (auditSortBy === 'action') return a.action.localeCompare(b.action) * mul
                      if (auditSortBy === 'target') return a.target.localeCompare(b.target) * mul
                      return a.created_at.localeCompare(b.created_at) * mul
                    })
                    .map((a) => (
                      <tr key={a.id}>
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-400">
                          {new Date(a.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-slate-200">{a.actor}</td>
                        <td className="px-4 py-2.5">
                          <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                            {a.action}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-medium text-white">{a.target}</td>
                        <td className="px-4 py-2.5 text-slate-400">{a.details || '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      )}
    </div>
  )
}
