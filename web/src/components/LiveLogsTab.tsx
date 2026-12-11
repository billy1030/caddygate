import { useEffect, useState } from 'react'
import { Pause, Play, Trash2 } from 'lucide-react'
import { api, type AccessLogEntry } from '../api/client'
import { SearchSortBar } from './SearchSortBar'

export function LiveLogsTab() {
  const [entries, setEntries] = useState<AccessLogEntry[]>([])
  const [logPath, setLogPath] = useState('')
  const [storage, setStorage] = useState('memory')
  const [retentionMins, setRetentionMins] = useState(15)
  const [paused, setPaused] = useState(false)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortBy, setSortBy] = useState('timestamp')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  useEffect(() => {
    api
      .recentLogs()
      .then((res) => {
        setEntries(res.entries ?? [])
        setLogPath(res.log_path ?? '')
        if (res.storage) setStorage(res.storage)
        if (res.retention_minutes) setRetentionMins(res.retention_minutes)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (paused) return
    const es = new EventSource('/api/logs/stream', { withCredentials: true })
    es.onmessage = (ev) => {
      try {
        const entry = JSON.parse(ev.data) as AccessLogEntry
        setEntries((prev) => [entry, ...prev].slice(0, 300))
      } catch {
        // ignore malformed frames
      }
    }
    return () => es.close()
  }, [paused])

  const filtered = entries
    .filter((e) => {
      if (statusFilter === '2xx' && (e.status < 200 || e.status >= 300)) return false
      if (statusFilter === '403' && e.status !== 403) return false
      if (statusFilter === '4xx' && (e.status < 400 || e.status >= 500)) return false
      if (statusFilter === '5xx' && e.status < 500) return false
      if (query.trim()) {
        const q = query.toLowerCase()
        return (
          e.host.toLowerCase().includes(q) ||
          e.uri.toLowerCase().includes(q) ||
          e.remote_ip.toLowerCase().includes(q) ||
          e.method.toLowerCase().includes(q) ||
          String(e.status).includes(q)
        )
      }
      return true
    })
    .sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1
      if (sortBy === 'status') return (a.status - b.status) * mul
      if (sortBy === 'duration_ms') return (a.duration_ms - b.duration_ms) * mul
      if (sortBy === 'host') return a.host.localeCompare(b.host) * mul
      return a.timestamp.localeCompare(b.timestamp) * mul
    })

  const statusColor = (code: number) => {
    if (code >= 500) return 'bg-red-500/15 text-red-300'
    if (code >= 400) return 'bg-amber-500/15 text-amber-300'
    if (code >= 300) return 'bg-cyan-500/15 text-cyan-300'
    return 'bg-emerald-500/15 text-emerald-300'
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Live Access Logs</h1>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                storage === 'redis'
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              {storage === 'redis' ? `Redis · ${retentionMins}m retention` : `Memory · ${retentionMins}m retention`}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Real-time SSE stream from Caddy JSON access logs{' '}
            {logPath && <span className="font-mono text-slate-500">({logPath})</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setPaused((p) => !p)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            {paused ? <Play className="h-3.5 w-3.5 text-emerald-400" /> : <Pause className="h-3.5 w-3.5 text-amber-400" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            onClick={() => setEntries([])}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>
      </div>

      <SearchSortBar
        query={query}
        onQueryChange={setQuery}
        placeholder="Filter logs by host, URI, IP, method, or status..."
        sortBy={sortBy}
        onSortByChange={setSortBy}
        sortDir={sortDir}
        onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        sortOptions={[
          { value: 'timestamp', label: 'Time' },
          { value: 'status', label: 'Status Code' },
          { value: 'duration_ms', label: 'Latency' },
          { value: 'host', label: 'Host' },
        ]}
        extraRight={
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="all">All Statuses</option>
            <option value="403">403 Blocked (WAF / Access List)</option>
            <option value="2xx">2xx Success</option>
            <option value="4xx">4xx Client Errors</option>
            <option value="5xx">5xx Server Errors</option>
          </select>
        }
      />

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-xs text-slate-500">
          Waiting for incoming HTTP access log entries...
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-900/60">
          <table className="w-full text-left font-mono text-xs">
            <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Method</th>
                <th className="px-3 py-2">Host & URI</th>
                <th className="px-3 py-2">Client IP</th>
                <th className="px-3 py-2 text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.map((e, i) => (
                <tr key={i} className="hover:bg-slate-800/30">
                  <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">
                    {new Date(e.timestamp).toLocaleTimeString()}
                  </td>
                  <td className="px-3 py-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${statusColor(e.status)}`}>
                      {e.status}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-slate-300">{e.method}</td>
                  <td className="max-w-md truncate px-3 py-1.5 text-emerald-300">
                    {e.host}
                    <span className="text-slate-300">{e.uri}</span>
                  </td>
                  <td className="px-3 py-1.5 text-slate-400">{e.remote_ip}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-right text-slate-400">
                    {e.duration_ms.toFixed(1)} ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
