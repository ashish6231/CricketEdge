import { Activity, CalendarDays, CheckCircle2, Search, SlidersHorizontal, X } from 'lucide-react'

export default function SportHubHeader({ title, description, league, total, live, upcoming, completed, search, onSearch, status, onStatus, onOpenLeagues }) {
  const filters = [
    { id: 'all', label: 'All matches', count: total, icon: SlidersHorizontal },
    { id: 'live', label: 'Live', count: live, icon: Activity },
    { id: 'upcoming', label: 'Upcoming', count: upcoming, icon: CalendarDays },
    { id: 'completed', label: 'Completed', count: completed, icon: CheckCircle2 },
  ]
  const activeLeague = league === 'ALL' || !league ? 'All leagues' : league

  return (
    <section className="hub-header" aria-label={`${title} filters`}>
      <h1 className="sr-only">{title}</h1>
      <p className="sr-only">{description}</p>

      <div className="hub-controls-bar">
        <div className="hub-controls">
          <label className="hub-search">
            <Search size={16} />
            <input
              type="search"
              aria-label="Search matches"
              placeholder="Search team, match or league…"
              value={search}
              onChange={event => onSearch(event.target.value)}
            />
            {search ? (
              <button type="button" aria-label="Clear match search" onClick={() => onSearch('')}>
                <X size={15} />
              </button>
            ) : (
              <kbd className="hub-search-kbd hidden sm:inline-flex" aria-hidden="true">/</kbd>
            )}
          </label>
          <button
            type="button"
            className="hub-league-trigger"
            aria-label={`Choose league: ${activeLeague}`}
            onClick={onOpenLeagues}
          >
            <SlidersHorizontal size={15} />
            <span>{activeLeague}</span>
          </button>
        </div>

        <div className="hub-filter-row" role="group" aria-label="Match status">
          {filters.map(({ id, label, count, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={status === id ? 'is-active' : ''}
              aria-pressed={status === id}
              onClick={() => onStatus(id)}
            >
              <Icon size={14} />
              <span>{label}</span>
              <small>{count}</small>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
