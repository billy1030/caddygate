import { ArrowDownAZ, ArrowUpAZ, Search } from 'lucide-react'

export interface SortOption {
  value: string
  label: string
}

interface SearchSortBarProps {
  query: string
  onQueryChange: (q: string) => void
  placeholder?: string
  sortBy: string
  onSortByChange: (v: string) => void
  sortDir: 'asc' | 'desc'
  onSortDirToggle: () => void
  sortOptions: SortOption[]
  extraRight?: React.ReactNode
}

export function SearchSortBar({
  query,
  onQueryChange,
  placeholder = 'Search...',
  sortBy,
  onSortByChange,
  sortDir,
  onSortDirToggle,
  sortOptions,
  extraRight,
}: SearchSortBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[200px] flex-1">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={placeholder}
          className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
        />
      </div>
      <div className="flex items-center gap-1.5">
        <select
          value={sortBy}
          onChange={(e) => onSortByChange(e.target.value)}
          className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
        >
          {sortOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              Sort: {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onSortDirToggle}
          title={sortDir === 'asc' ? 'Ascending (click to reverse)' : 'Descending (click to reverse)'}
          className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
        >
          {sortDir === 'asc' ? <ArrowUpAZ className="h-3.5 w-3.5" /> : <ArrowDownAZ className="h-3.5 w-3.5" />}
          <span className="uppercase">{sortDir}</span>
        </button>
        {extraRight}
      </div>
    </div>
  )
}
