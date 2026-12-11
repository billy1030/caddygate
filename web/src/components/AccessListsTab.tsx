import { useState } from 'react'
import { Plus, ShieldAlert, Trash2, Users } from 'lucide-react'
import { api, type AccessList, type BasicAuthUser } from '../api/client'
import { SearchSortBar } from './SearchSortBar'

interface AccessListsTabProps {
  accessLists: AccessList[]
  onRefresh: () => Promise<void>
  notify: (type: 'ok' | 'warn' | 'err', msg: string) => void
}

export function AccessListsTab({ accessLists, onRefresh, notify }: AccessListsTabProps) {
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [allowedIPs, setAllowedIPs] = useState('')
  const [deniedIPs, setDeniedIPs] = useState('')
  const [users, setUsers] = useState<BasicAuthUser[]>([])
  const [newUser, setNewUser] = useState('')
  const [newPass, setNewPass] = useState('')
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState('name')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')

  const splitList = (s: string) =>
    s
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter(Boolean)

  const handleAddUser = () => {
    if (!newUser.trim() || !newPass) return
    setUsers([...users, { username: newUser.trim(), password: newPass }])
    setNewUser('')
    setNewPass('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api.createAccessList({
        name: name.trim(),
        allowed_ips: splitList(allowedIPs),
        denied_ips: splitList(deniedIPs),
        basic_auth_users: users,
      })
      setName('')
      setAllowedIPs('')
      setDeniedIPs('')
      setUsers([])
      setShowForm(false)
      notify('ok', `Access list "${name}" created`)
      await onRefresh()
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create access list')
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">Access Lists</h1>
          <p className="text-xs text-slate-400">
            Reusable IP/CIDR allow/deny rules and HTTP Basic Auth policies attachable to any Proxy Host.
          </p>
        </div>
        <button
          onClick={() => setShowForm((v) => !v)}
          className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-500"
        >
          <Plus className="h-4 w-4" />
          New Access List
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Policy Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              placeholder="e.g. LAN Only + Admin Basic Auth"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Allowed IPs / CIDRs <span className="text-slate-500">(optional, whitelist)</span>
              </label>
              <input
                value={allowedIPs}
                onChange={(e) => setAllowedIPs(e.target.value)}
                placeholder="192.168.1.0/24, 10.0.0.0/8"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Denied IPs / CIDRs <span className="text-slate-500">(optional, blocklist)</span>
              </label>
              <input
                value={deniedIPs}
                onChange={(e) => setDeniedIPs(e.target.value)}
                placeholder="203.0.113.5"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="text-xs font-medium text-slate-300">HTTP Basic Auth Users (bcrypt hashed)</div>
            <div className="flex gap-2">
              <input
                value={newUser}
                onChange={(e) => setNewUser(e.target.value)}
                placeholder="Username"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
              <input
                type="password"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="Password"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddUser}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
              >
                Add User
              </button>
            </div>
            {users.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {users.map((u, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1.5 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-200"
                  >
                    {u.username}
                    <button
                      type="button"
                      onClick={() => setUsers(users.filter((_, idx) => idx !== i))}
                      className="text-slate-400 hover:text-red-400"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
            >
              Save Access List
            </button>
          </div>
        </form>
      )}

      {accessLists.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <ShieldAlert className="mx-auto mb-2.5 h-9 w-9 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">No Access Lists yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Create an access list to protect proxy hosts with IP restrictions or HTTP Basic Auth.
          </p>
        </div>
      ) : (
        <>
          <SearchSortBar
            query={query}
            onQueryChange={setQuery}
            placeholder="Search access lists by name, IP/CIDR, or Basic Auth user..."
            sortBy={sortBy}
            onSortByChange={setSortBy}
            sortDir={sortDir}
            onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            sortOptions={[
              { value: 'name', label: 'Name' },
              { value: 'users', label: 'Basic Auth Users' },
              { value: 'created_at', label: 'Created' },
            ]}
          />
          <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto sm:grid-cols-2">
            {accessLists
              .filter((al) => {
                if (!query.trim()) return true
                const q = query.toLowerCase()
                return (
                  al.name.toLowerCase().includes(q) ||
                  al.allowed_ips.join(' ').toLowerCase().includes(q) ||
                  al.denied_ips.join(' ').toLowerCase().includes(q) ||
                  al.basic_auth_users.map((u) => u.username).join(' ').toLowerCase().includes(q)
                )
              })
              .sort((a, b) => {
                const mul = sortDir === 'asc' ? 1 : -1
                if (sortBy === 'users') return (a.basic_auth_users.length - b.basic_auth_users.length) * mul
                if (sortBy === 'created_at') return a.created_at.localeCompare(b.created_at) * mul
                return a.name.localeCompare(b.name) * mul
              })
              .map((al) => (
                <div
                  key={al.id}
                  className="flex items-start justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-4"
                >
                  <div className="space-y-1.5">
                    <div className="text-sm font-semibold text-white">{al.name}</div>
                    {al.allowed_ips.length > 0 && (
                      <div className="text-xs text-emerald-300">
                        Allow: <span className="font-mono">{al.allowed_ips.join(', ')}</span>
                      </div>
                    )}
                    {al.denied_ips.length > 0 && (
                      <div className="text-xs text-red-300">
                        Deny: <span className="font-mono">{al.denied_ips.join(', ')}</span>
                      </div>
                    )}
                    {al.basic_auth_users.length > 0 && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-300">
                        <Users className="h-3.5 w-3.5 text-slate-400" />
                        Basic Auth: {al.basic_auth_users.map((u) => u.username).join(', ')}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={async () => {
                      if (!confirm(`Delete access list "${al.name}"?`)) return
                      await api.deleteAccessList(al.id)
                      notify('ok', `Deleted access list "${al.name}"`)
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
    </div>
  )
}
