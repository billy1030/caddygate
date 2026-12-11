import { useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  History,
  RefreshCw,
  RotateCcw,
  Upload,
  XCircle,
} from 'lucide-react'
import { api, type ConfigPreview, type ConfigSnapshot } from '../api/client'
import { SearchSortBar } from './SearchSortBar'

interface ConfigStudioTabProps {
  preview: ConfigPreview | null
  snapshots: ConfigSnapshot[]
  onSync: () => Promise<void>
  onRefresh: () => Promise<void>
  notify: (type: 'ok' | 'warn' | 'err', msg: string) => void
}

export function ConfigStudioTab({ preview, snapshots, onSync, onRefresh, notify }: ConfigStudioTabProps) {
  const [subTab, setSubTab] = useState<'live' | 'snapshots'>('live')
  const [showJSON, setShowJSON] = useState(false)
  const [snapQuery, setSnapQuery] = useState('')
  const [snapSortBy, setSnapSortBy] = useState('created_at')
  const [snapSortDir, setSnapSortDir] = useState<'asc' | 'desc'>('desc')
  const fileRef = useRef<HTMLInputElement>(null)

  const handleDownloadCaddyfile = () => {
    if (!preview?.caddyfile) return
    const blob = new Blob([preview.caddyfile], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'Caddyfile'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleExportBackup = async () => {
    try {
      const data = await api.exportConfig()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `caddygate-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      notify('ok', 'Configuration backup exported')
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Export failed')
    }
  }

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const res = await api.importConfig(parsed)
      notify('ok', `Imported ${res.imported_hosts} proxy hosts from backup`)
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Invalid backup file')
    } finally {
      e.target.value = ''
    }
  }

  const handleRollback = async (snap: ConfigSnapshot) => {
    if (!confirm(`Rollback live Caddy config to snapshot from ${new Date(snap.created_at).toLocaleString()}?`)) return
    try {
      await api.rollbackSnapshot(snap.id)
      notify('ok', 'Rolled back Caddy configuration successfully')
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Rollback failed')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Config Studio & Snapshots</h1>
          <p className="text-xs text-slate-400">
            Inspect the compiled Caddyfile/JSON, export or import backups, and roll back to previous snapshots.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept="application/json" onChange={handleImportBackup} className="hidden" />
          <button
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Upload className="h-3.5 w-3.5" /> Import JSON
          </button>
          <button
            onClick={handleExportBackup}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" /> Export Backup
          </button>
          <button
            onClick={handleDownloadCaddyfile}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" /> Caddyfile
          </button>
          <button
            onClick={() => setShowJSON((v) => !v)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            {showJSON ? 'Caddyfile' : 'Caddy JSON'}
          </button>
          <button
            onClick={onSync}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Apply Configuration
          </button>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex shrink-0 gap-1 border-b border-slate-800">
        <button
          type="button"
          onClick={() => setSubTab('live')}
          className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
            subTab === 'live'
              ? 'border-emerald-400 text-emerald-300'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Live Caddyfile / JSON
        </button>
        <button
          type="button"
          onClick={() => setSubTab('snapshots')}
          className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
            subTab === 'snapshots'
              ? 'border-emerald-400 text-emerald-300'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Configuration Snapshots ({snapshots.length})
        </button>
      </div>

      {subTab === 'live' && preview && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 items-center gap-3 text-xs">
            {preview.valid ? (
              <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" /> Validated by Caddy /adapt
              </span>
            ) : (
              <span className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-amber-300">
                <XCircle className="h-3.5 w-3.5" />{' '}
                {preview.validation_error || 'Caddy Admin API unreachable for validation'}
              </span>
            )}
          </div>

          {preview.conflicts?.length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              <div className="mb-1 flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4" /> Domain Conflicts Detected
              </div>
              <ul className="list-inside list-disc space-y-0.5">
                {preview.conflicts.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          <pre className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-900 p-4 font-mono text-xs leading-relaxed text-emerald-200">
            {showJSON
              ? JSON.stringify(preview.adapted_json ?? { note: 'Caddy /adapt unavailable' }, null, 2)
              : preview.caddyfile}
          </pre>
        </div>
      )}

      {/* Snapshot History */}
      {subTab === 'snapshots' && (
      <section className="flex min-h-0 flex-1 flex-col gap-3">
        <h2 className="hidden items-center gap-2 text-sm font-semibold text-slate-200">
          <History className="h-4 w-4 text-emerald-400" />
          Configuration Snapshots
        </h2>
        {snapshots.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
            No config snapshots recorded yet.
          </div>
        ) : (
          <>
            <SearchSortBar
              query={snapQuery}
              onQueryChange={setSnapQuery}
              placeholder="Search snapshots by trigger, status (applied/failed), or error..."
              sortBy={snapSortBy}
              onSortByChange={setSnapSortBy}
              sortDir={snapSortDir}
              onSortDirToggle={() => setSnapSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              sortOptions={[
                { value: 'created_at', label: 'Created Time' },
                { value: 'applied', label: 'Status' },
                { value: 'trigger', label: 'Trigger' },
              ]}
            />
            <div className="min-h-0 flex-1 divide-y divide-slate-800/70 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60">
              {snapshots
                .filter((s) => {
                  if (!snapQuery.trim()) return true
                  const q = snapQuery.toLowerCase()
                  const st = s.applied ? 'applied' : 'failed'
                  return (
                    s.trigger.toLowerCase().includes(q) ||
                    st.includes(q) ||
                    (s.error_msg ?? '').toLowerCase().includes(q)
                  )
                })
                .sort((a, b) => {
                  const mul = snapSortDir === 'asc' ? 1 : -1
                  if (snapSortBy === 'applied') return (Number(a.applied) - Number(b.applied)) * mul
                  if (snapSortBy === 'trigger') return a.trigger.localeCompare(b.trigger) * mul
                  return a.created_at.localeCompare(b.created_at) * mul
                })
                .map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-4 px-4 py-3 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            s.applied ? 'bg-emerald-500/15 text-emerald-300' : 'bg-red-500/15 text-red-300'
                          }`}
                        >
                          {s.applied ? 'Applied' : 'Failed'}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                          {s.trigger}
                        </span>
                        <span className="text-slate-400">{new Date(s.created_at).toLocaleString()}</span>
                      </div>
                      {s.error_msg && <div className="font-mono text-[11px] text-red-300">{s.error_msg}</div>}
                    </div>
                    <button
                      onClick={() => handleRollback(s)}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Rollback
                    </button>
                  </div>
                ))}
            </div>
          </>
        )}
      </section>
      )}
    </div>
  )
}
