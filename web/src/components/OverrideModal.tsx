import { useState } from 'react'
import { Trash2, X } from 'lucide-react'
import type { ContainerInfo, DockerOverride } from '../api/client'

interface OverrideModalProps {
  container: ContainerInfo
  existing?: DockerOverride
  onClose: () => void
  onSave: (ov: DockerOverride) => Promise<void>
  onDelete?: (matchKey: string) => Promise<void>
}

export function OverrideModal({ container, existing, onClose, onSave, onDelete }: OverrideModalProps) {
  const [enabled, setEnabled] = useState(existing?.enabled ?? true)
  const [disableLabelRoute, setDisableLabelRoute] = useState(existing?.disable_label_route ?? false)
  const [extraDomainsText, setExtraDomainsText] = useState((existing?.extra_domains ?? []).join(', '))
  const [tlsMode, setTlsMode] = useState(existing?.tls_mode ?? '')
  const [rawDirectives, setRawDirectives] = useState(existing?.raw_directives ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const labelEntries = Object.entries(container.caddy_labels ?? {})

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSaving(true)
    try {
      const extraDomains = extraDomainsText
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      await onSave({
        id: existing?.id,
        match_key: container.match_key,
        enabled,
        disable_label_route: disableLabelRoute,
        extra_domains: extraDomains,
        tls_mode: tlsMode,
        custom_headers: existing?.custom_headers ?? {},
        raw_directives: rawDirectives,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save override')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-xl rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">Customize Container Rules: {container.name}</h2>
            <p className="font-mono text-[11px] text-slate-400">Container Key: {container.match_key}</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[80vh] space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
              {error}
            </div>
          )}

          {/* Raw Docker Caddy Labels Inspector */}
          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="mb-1.5 text-xs font-medium text-slate-300">Discovered Docker Labels</div>
            {labelEntries.length === 0 ? (
              <p className="text-xs text-slate-500">No caddy* labels found on this container.</p>
            ) : (
              <div className="space-y-1 font-mono text-xs">
                {labelEntries.map(([k, v]) => (
                  <div key={k} className="flex gap-2">
                    <span className="text-emerald-400">{k}</span>
                    <span className="text-slate-500">=</span>
                    <span className="break-all text-slate-200">{v}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-5">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
              Override Active
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-amber-300">
              <input
                type="checkbox"
                checked={disableLabelRoute}
                onChange={(e) => setDisableLabelRoute(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
              Disable Label Route Completely
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Extra Domains <span className="text-slate-500">(appended to label domains)</span>
            </label>
            <input
              value={extraDomainsText}
              onChange={(e) => setExtraDomainsText(e.target.value)}
              placeholder="alt.example.com"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">TLS Override</label>
            <select
              value={tlsMode}
              onChange={(e) => setTlsMode(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="">Keep Container Label TLS</option>
              <option value="auto">Force Automatic HTTPS</option>
              <option value="internal">Force Internal CA</option>
              <option value="off">Force HTTP Only</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Injected Caddyfile Directives <span className="text-slate-500">(layered on top of label route)</span>
            </label>
            <textarea
              rows={3}
              value={rawDirectives}
              onChange={(e) => setRawDirectives(e.target.value)}
              placeholder={"encode gzip zstd\nheader X-Frame-Options DENY"}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 pt-4">
            <div>
              {existing && onDelete && (
                <button
                  type="button"
                  onClick={async () => {
                    await onDelete(container.match_key)
                    onClose()
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300 hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove Override
                </button>
              )}
            </div>
            <div className="flex gap-2">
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
                {saving ? 'Saving...' : 'Save Override'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
