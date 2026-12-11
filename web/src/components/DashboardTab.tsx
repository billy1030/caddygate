import { Activity, Box, Globe, HeartPulse, Server } from 'lucide-react'
import type { AuditEntry, MetricsSummary, SystemStatus } from '../api/client'

interface DashboardTabProps {
  status: SystemStatus | null
  metrics: MetricsSummary | null
  auditLogs: AuditEntry[]
}

export function DashboardTab({ status, metrics, auditLogs }: DashboardTabProps) {
  const totalReq = metrics?.total_requests ?? 0
  const pct = (n: number) => (totalReq > 0 ? Math.round((n / totalReq) * 100) : 0)

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="shrink-0">
        <h1 className="text-lg font-bold text-white">Dashboard</h1>
        <p className="text-xs text-slate-400">
          Real-time overview of Caddy reverse proxy sites, Docker discovery, traffic metrics, and recent changes.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Active Proxy Sites</span>
            <Globe className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{status?.reconciler.site_count ?? 0}</div>
          <div className="mt-1 text-[11px] text-slate-500">
            {status?.gui_host_count ?? 0} GUI · {status?.label_route_count ?? 0} Docker labels
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Docker Containers</span>
            <Box className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{status?.docker.container_count ?? 0}</div>
          <div className="mt-1 text-[11px] text-slate-500">
            Engine: {status?.docker.available ? 'Connected' : 'Unavailable'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>HTTP Responses</span>
            <Activity className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {metrics?.available ? totalReq.toLocaleString() : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {metrics?.available ? `${metrics.in_flight} in-flight` : 'Caddy /metrics offline'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Upstream Health</span>
            <HeartPulse className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {metrics?.available && metrics.upstreams_total > 0
              ? `${metrics.upstreams_healthy}/${metrics.upstreams_total}`
              : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Caddy Admin: {status?.caddy.reachable ? 'Reachable' : 'Offline'}
          </div>
        </div>
      </div>

      {/* HTTP Status Distribution */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Server className="h-4 w-4 text-emerald-400" />
            HTTP Response Breakdown
          </h2>
          <span className="text-xs text-slate-500">Scraped from Caddy /metrics</span>
        </div>

        {!metrics?.available ? (
          <p className="text-xs text-slate-500">
            Connect Caddy Admin API (with metrics enabled) to view live 2xx / 3xx / 4xx / 5xx traffic stats.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
              <div style={{ width: `${pct(metrics.status_2xx)}%` }} className="bg-emerald-500" />
              <div style={{ width: `${pct(metrics.status_3xx)}%` }} className="bg-cyan-500" />
              <div style={{ width: `${pct(metrics.status_4xx)}%` }} className="bg-amber-500" />
              <div style={{ width: `${pct(metrics.status_5xx)}%` }} className="bg-red-500" />
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <div className="text-emerald-300">2xx: {metrics.status_2xx.toLocaleString()}</div>
              <div className="text-cyan-300">3xx: {metrics.status_3xx.toLocaleString()}</div>
              <div className="text-amber-300">4xx: {metrics.status_4xx.toLocaleString()}</div>
              <div className="text-red-300">5xx: {metrics.status_5xx.toLocaleString()}</div>
            </div>
          </div>
        )}
      </div>

      {/* Recent Audit Activity */}
      <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="mb-2 shrink-0 text-sm font-semibold text-white">Recent Activity</h2>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No administrative actions recorded yet.</p>
        ) : (
          <div className="min-h-0 flex-1 divide-y divide-slate-800/70 overflow-y-auto text-xs">
            {auditLogs.slice(0, 25).map((a) => (
              <div key={a.id} className="flex items-center justify-between py-2">
                <div className="flex items-center gap-2.5">
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                    {a.action}
                  </span>
                  <span className="font-medium text-slate-200">{a.target}</span>
                  {a.details && <span className="text-slate-400">— {a.details}</span>}
                </div>
                <div className="text-slate-500">
                  {a.actor} · {new Date(a.created_at).toLocaleTimeString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
