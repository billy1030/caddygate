import { useEffect, useRef, useState } from 'react'
import {
  Code2,
  Cpu,
  Download,
  Edit3,
  Eye,
  FileCode2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { api, type CaddyBuildInfo, type OWASPRuleFile, type WAFRuleFile } from '../api/client'
import { SearchSortBar } from './SearchSortBar'

interface EnginePluginsTabProps {
  caddyInfo: CaddyBuildInfo | null
  wafRules: WAFRuleFile[]
  onReload: () => Promise<void>
  onRefresh: () => Promise<void>
  notify: (type: 'ok' | 'warn' | 'err', msg: string) => void
}

type SubTab = 'custom' | 'owasp' | 'plugins'

const SAMPLE_RULE_TEMPLATE = `# Custom Coraza / OWASP SecRule Example
# Blocks requests containing "evilbot" in the User-Agent header
SecRule REQUEST_HEADERS:User-Agent "@contains evilbot" \\
    "id:100001,phase:1,deny,status:403,log,msg:'Blocked custom bot signature'"
`

export function EnginePluginsTab({
  caddyInfo,
  wafRules,
  onReload,
  onRefresh,
  notify,
}: EnginePluginsTabProps) {
  const [subTab, setSubTab] = useState<SubTab>('custom')

  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState('module')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')

  const [ruleQuery, setRuleQuery] = useState('')
  const [ruleSortBy, setRuleSortBy] = useState('name')
  const [ruleSortDir, setRuleSortDir] = useState<'asc' | 'desc'>('asc')

  const [editingName, setEditingName] = useState<string | null>(null)
  const [isNewRule, setIsNewRule] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const [owaspFiles, setOwaspFiles] = useState<OWASPRuleFile[]>([])
  const [owaspTotalRules, setOwaspTotalRules] = useState(0)
  const [owaspQuery, setOwaspQuery] = useState('')
  const [owaspSortBy, setOwaspSortBy] = useState('file')
  const [owaspSortDir, setOwaspSortDir] = useState<'asc' | 'desc'>('asc')
  const [selectedOwasp, setSelectedOwasp] = useState<OWASPRuleFile | null>(null)
  const [owaspViewMode, setOwaspViewMode] = useState<'json' | 'raw'>('json')

  useEffect(() => {
    api
      .listOWASPRules()
      .then((res) => {
        setOwaspFiles(res.files ?? [])
        setOwaspTotalRules(res.total_rules ?? 0)
      })
      .catch(() => {})
  }, [])

  const plugins = caddyInfo?.plugins ?? []
  const filteredPlugins = plugins
    .filter((p) => {
      if (!query.trim()) return true
      const q = query.toLowerCase()
      return p.module.toLowerCase().includes(q) || p.version.toLowerCase().includes(q)
    })
    .sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1
      if (sortBy === 'version') return a.version.localeCompare(b.version) * mul
      return a.module.localeCompare(b.module) * mul
    })

  const filteredRules = wafRules
    .filter((r) => {
      if (!ruleQuery.trim()) return true
      const q = ruleQuery.toLowerCase()
      return r.name.toLowerCase().includes(q) || r.content.toLowerCase().includes(q)
    })
    .sort((a, b) => {
      const mul = ruleSortDir === 'asc' ? 1 : -1
      if (ruleSortBy === 'updated_at') return a.updated_at.localeCompare(b.updated_at) * mul
      if (ruleSortBy === 'size') return (a.size - b.size) * mul
      return a.name.localeCompare(b.name) * mul
    })

  const filteredOwasp = owaspFiles
    .filter((f) => {
      if (!owaspQuery.trim()) return true
      const q = owaspQuery.toLowerCase()
      return (
        f.file.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q) ||
        f.rules.some(
          (r) =>
            r.id.includes(q) ||
            (r.msg ?? '').toLowerCase().includes(q) ||
            (r.tags ?? []).join(' ').toLowerCase().includes(q),
        )
      )
    })
    .sort((a, b) => {
      const mul = owaspSortDir === 'asc' ? 1 : -1
      if (owaspSortBy === 'rule_count') return (a.rule_count - b.rule_count) * mul
      if (owaspSortBy === 'category') return a.category.localeCompare(b.category) * mul
      return a.file.localeCompare(b.file) * mul
    })

  const openOwaspFile = async (file: string) => {
    try {
      const detail = await api.getOWASPRuleFile(file)
      setSelectedOwasp(detail)
      setOwaspViewMode('json')
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to load OWASP rule file')
    }
  }

  const openNewRule = () => {
    setIsNewRule(true)
    setEditingName('__new__')
    setDraftName('10-custom-rules.conf')
    setDraftContent(SAMPLE_RULE_TEMPLATE)
  }

  const openEditRule = (r: WAFRuleFile) => {
    setIsNewRule(false)
    setEditingName(r.name)
    setDraftName(r.name)
    setDraftContent(r.content)
  }

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault()
    const targetName = draftName.trim()
    if (!targetName) return
    setSaving(true)
    try {
      await api.saveWAFRule(targetName, draftContent)
      notify('ok', `Saved & reloaded firewall rule "${targetName}"`)
      setEditingName(null)
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to save rule')
    } finally {
      setSaving(false)
    }
  }

  const handleImportConf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      const name = file.name.endsWith('.conf') ? file.name : `${file.name}.conf`
      await api.saveWAFRule(name, text)
      notify('ok', `Imported & applied firewall rule "${name}"`)
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to import rule file')
    } finally {
      e.target.value = ''
    }
  }

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Header + Compact Summary Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-white">Caddy Engine, Plugins & Firewall Rules</h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              Caddy <strong className="font-mono text-slate-200">{caddyInfo?.caddy_version || '—'}</strong>
            </span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" />
              <strong className="text-slate-200">{owaspTotalRules}</strong> OWASP CRS rules
            </span>
            <span className="inline-flex items-center gap-1">
              <FileCode2 className="h-3.5 w-3.5 text-cyan-400" />
              <strong className="text-slate-200">{wafRules.length}</strong> custom files ·{' '}
              <strong className="text-slate-200">{plugins.length}</strong> plugins
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onReload}
          className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Reload Firewall Rules
        </button>
      </div>

      {/* Sub-Tabs */}
      <div className="flex shrink-0 gap-1 border-b border-slate-800">
        {(
          [
            { id: 'custom', label: `Custom Rules (${wafRules.length})` },
            { id: 'owasp', label: `Built-In OWASP CRS (${owaspFiles.length})` },
            { id: 'plugins', label: `Installed Plugins (${plugins.length})` },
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

      {/* SUB-TAB 1: CUSTOM RULES */}
      {subTab === 'custom' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="flex-1">
              <SearchSortBar
                query={ruleQuery}
                onQueryChange={setRuleQuery}
                placeholder="Search custom rules by filename or rule content..."
                sortBy={ruleSortBy}
                onSortByChange={setRuleSortBy}
                sortDir={ruleSortDir}
                onSortDirToggle={() => setRuleSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                sortOptions={[
                  { value: 'name', label: 'Filename' },
                  { value: 'updated_at', label: 'Updated' },
                  { value: 'size', label: 'Size' },
                ]}
              />
            </div>
            <div className="flex items-center gap-1.5">
              <input ref={fileRef} type="file" accept=".conf,.txt" onChange={handleImportConf} className="hidden" />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5" /> Import .conf
              </button>
              {wafRules.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const combined = wafRules
                      .map((r) => `# ===== ${r.name} =====\n${r.content.trim()}\n`)
                      .join('\n')
                    downloadFile(`caddygate-waf-rules-${new Date().toISOString().slice(0, 10)}.conf`, combined)
                  }}
                  className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" /> Export All
                </button>
              )}
              <button
                type="button"
                onClick={openNewRule}
                className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" /> New Rule
              </button>
            </div>
          </div>

          {editingName ? (
            <form
              onSubmit={handleSaveRule}
              className="flex min-h-0 flex-1 flex-col gap-2.5 rounded-xl border border-indigo-500/40 bg-slate-900 p-4"
            >
              <div className="flex shrink-0 items-center justify-between">
                <span className="text-xs font-semibold text-indigo-200">
                  {isNewRule ? 'Create New Firewall Rule File' : `Editing ${editingName}`}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingName(null)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                disabled={!isNewRule}
                required
                placeholder="10-custom-rules.conf"
                className="shrink-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white disabled:opacity-60"
              />
              <textarea
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                required
                className="min-h-0 flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-emerald-200 focus:border-indigo-400 focus:outline-none"
              />
              <div className="flex shrink-0 justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingName(null)}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {saving ? 'Validating & Applying...' : 'Save & Apply Rule'}
                </button>
              </div>
            </form>
          ) : wafRules.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
              No custom firewall rule files yet. Click New Rule or Import .conf.
            </div>
          ) : (
            <div className="min-h-0 flex-1 divide-y divide-slate-800/70 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60">
              {filteredRules.map((r) => (
                <div key={r.name} className="flex items-center justify-between gap-4 px-4 py-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-medium text-indigo-300">{r.name}</span>
                      <span className="text-[11px] text-slate-500">
                        {r.size} bytes · {new Date(r.updated_at).toLocaleString()}
                      </span>
                    </div>
                    <pre className="mt-1 truncate font-mono text-[11px] text-slate-400">
                      {r.content.split('\n').find((l) => l.trim() && !l.trim().startsWith('#')) ||
                        r.content.slice(0, 90)}
                    </pre>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditRule(r)}
                      title="View / Edit"
                      className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadFile(r.name, r.content)}
                      title="Export .conf"
                      className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
                    >
                      <Download className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!confirm(`Delete firewall rule "${r.name}"?`)) return
                        await api.deleteWAFRule(r.name)
                        notify('ok', `Deleted firewall rule "${r.name}"`)
                        await onRefresh()
                      }}
                      title="Delete"
                      className="rounded p-1.5 text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: BUILT-IN OWASP CRS */}
      {subTab === 'owasp' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="flex-1">
              <SearchSortBar
                query={owaspQuery}
                onQueryChange={setOwaspQuery}
                placeholder="Search OWASP rules by ID (e.g. 933100), PHP, ASP.NET, SQL, XSS..."
                sortBy={owaspSortBy}
                onSortByChange={setOwaspSortBy}
                sortDir={owaspSortDir}
                onSortDirToggle={() => setOwaspSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                sortOptions={[
                  { value: 'file', label: 'Filename' },
                  { value: 'category', label: 'Category' },
                  { value: 'rule_count', label: 'Rule Count' },
                ]}
              />
            </div>
            {owaspFiles.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    'owasp-crs-rules.json',
                    JSON.stringify(
                      { total_files: owaspFiles.length, total_rules: owaspTotalRules, files: owaspFiles },
                      null,
                      2,
                    ),
                  )
                }
                className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" /> Export All JSON
              </button>
            )}
          </div>

          <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-12">
            <div
              className={`min-h-0 divide-y divide-slate-800/70 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60 ${
                selectedOwasp ? 'lg:col-span-5' : 'lg:col-span-12'
              }`}
            >
              {filteredOwasp.map((f) => (
                <div
                  key={f.file}
                  className={`flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs hover:bg-slate-800/40 ${
                    selectedOwasp?.file === f.file ? 'bg-emerald-500/10' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-slate-200">{f.file}</div>
                    <div className="text-[11px] text-slate-400">
                      {f.category} · <span className="text-emerald-300">{f.rule_count} rules</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openOwaspFile(f.file)}
                    className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300"
                  >
                    <Eye className="h-3 w-3" /> View
                  </button>
                </div>
              ))}
            </div>

            {selectedOwasp && (
              <div className="flex min-h-0 flex-col gap-2 rounded-xl border border-emerald-500/40 bg-slate-900 p-3 lg:col-span-7">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-semibold text-emerald-300">
                      {selectedOwasp.file}
                    </div>
                    <div className="text-[11px] text-slate-400">{selectedOwasp.rule_count} rules</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOwaspViewMode(owaspViewMode === 'json' ? 'raw' : 'json')}
                      className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                    >
                      <Code2 className="h-3 w-3" />
                      {owaspViewMode === 'json' ? 'Raw .conf' : 'JSON'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadFile(
                          owaspViewMode === 'json' ? `${selectedOwasp.file}.json` : selectedOwasp.file,
                          owaspViewMode === 'json'
                            ? JSON.stringify(selectedOwasp.rules, null, 2)
                            : selectedOwasp.raw || '',
                        )
                      }
                      className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-emerald-300 hover:bg-slate-800"
                    >
                      <Download className="h-3 w-3" />
                      Download
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedOwasp(null)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <pre className="min-h-0 flex-1 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-200">
                  {owaspViewMode === 'json'
                    ? JSON.stringify(selectedOwasp.rules, null, 2)
                    : selectedOwasp.raw || ''}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: INSTALLED PLUGINS */}
      {subTab === 'plugins' && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="shrink-0">
            <SearchSortBar
              query={query}
              onQueryChange={setQuery}
              placeholder="Search plugins or rulesets by module name or version..."
              sortBy={sortBy}
              onSortByChange={setSortBy}
              sortDir={sortDir}
              onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              sortOptions={[
                { value: 'module', label: 'Module Name' },
                { value: 'version', label: 'Version' },
              ]}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/60">
            <table className="w-full text-left font-mono text-xs">
              <thead className="sticky top-0 border-b border-slate-800 bg-slate-900 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Compiled Plugin / Ruleset</th>
                  <th className="px-4 py-2.5 text-right">Version</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredPlugins.map((p) => (
                  <tr key={p.module} className="hover:bg-slate-800/30">
                    <td className="px-4 py-2.5 text-slate-200">{p.module}</td>
                    <td className="px-4 py-2.5 text-right text-emerald-300">{p.version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
