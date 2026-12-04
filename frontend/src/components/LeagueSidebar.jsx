import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, X } from 'lucide-react'
import LeagueSearch from './LeagueSearch'

export default function LeagueSidebar({
  title,
  ariaLabel,
  icon: Icon,
  allLabel = 'All Matches',
  allSubtitle = 'All active tournaments',
  competitions = {},
  selectedComp,
  allKey = 'ALL',
  hasSearch = false,
  allMatchesCount = 0,
  liveCount = 0,
  isLiveMatch,
  getLeagueBadge,
  leagueQuery,
  onLeagueQueryChange,
  loading = false,
  onSelect,
  drawerOpen = false,
  onCloseDrawer,
  footerText = 'Click any league to filter matches',
}) {
  const entries = Object.entries(competitions)
  const q = String(leagueQuery || '').trim().toLowerCase()
  const filteredEntries = q ? entries.filter(([comp]) => comp.toLowerCase().includes(q)) : entries
  const [dragX, setDragX] = useState(0)
  const touchRef = useRef({ startX: 0, startY: 0, swiping: false })
  const wheelLockRef = useRef(false)

  useEffect(() => {
    setDragX(0)
    wheelLockRef.current = false
    touchRef.current = { startX: 0, startY: 0, swiping: false }
  }, [drawerOpen])

  const handleTouchStart = (e) => {
    if (!drawerOpen || e.touches.length !== 1) return
    const touch = e.touches[0]
    touchRef.current = { startX: touch.clientX, startY: touch.clientY, swiping: false }
  }

  const handleTouchMove = (e) => {
    if (!drawerOpen || e.touches.length !== 1) return
    const touch = e.touches[0]
    const dx = touch.clientX - touchRef.current.startX
    const dy = touch.clientY - touchRef.current.startY
    if (!touchRef.current.swiping) {
      if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.2) return
      touchRef.current.swiping = true
    }
    if (dx < 0) {
      setDragX(Math.max(-280, dx))
    } else {
      setDragX(0)
    }
  }

  const handleTouchEnd = () => {
    if (!drawerOpen) return
    const shouldClose = dragX <= -48
    touchRef.current = { startX: 0, startY: 0, swiping: false }
    setDragX(0)
    if (shouldClose) onCloseDrawer?.()
  }

  const handleDrawerWheel = (e) => {
    if (!drawerOpen || wheelLockRef.current) return
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.35 && Math.abs(e.deltaX) > 28) {
      wheelLockRef.current = true
      onCloseDrawer?.()
    }
  }

  const renderList = (closeOnPick) => {
    if (loading) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-4 text-slate-500 gap-2">
          <LoaderCircle className="h-4 w-4 animate-spin text-amber-500" />
          <span className="text-[10px] font-medium font-mono">Loading leagues...</span>
        </div>
      )
    }

    const isAllSelected = selectedComp === allKey && !hasSearch

    return (
      <div className="league-list flex-1 overflow-y-auto py-0.5">
        <button
          type="button"
          onClick={() => {
            onSelect(allKey)
            if (closeOnPick) onCloseDrawer?.()
          }}
          className={`league-item w-full text-left px-3 py-2 transition-all border-l-[3px] flex items-center justify-between gap-1.5 ${
            isAllSelected ? 'is-selected is-all' : ''
          }`}
        >
          <div className="flex items-center gap-2 truncate min-w-0">
            <Icon size={14} className={isAllSelected ? 'league-item-icon is-active shrink-0' : 'league-item-icon shrink-0'} />
            <div className="min-w-0">
              <div className="text-[11px] font-bold truncate">{allLabel}</div>
              <div className="text-[9px] text-slate-500 font-mono truncate">{allSubtitle}</div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {liveCount > 0 && (
              <span className="league-live-badge flex items-center gap-0.5 text-[8px] font-extrabold px-1.5 py-0.5 rounded-full">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                {liveCount}
              </span>
            )}
            <span className="league-count-badge text-[9px] font-mono px-1.5 py-0.5 rounded-md">
              {allMatchesCount}
            </span>
          </div>
        </button>

        {filteredEntries.map(([comp, compMatches]) => {
          const compLiveCount = isLiveMatch ? compMatches.filter(isLiveMatch).length : 0
          const isSelected = selectedComp === comp && !hasSearch
          const badge = getLeagueBadge ? getLeagueBadge(comp, compMatches) : null

          return (
            <button
              key={comp}
              type="button"
              onClick={() => {
                onSelect(comp)
                if (closeOnPick) onCloseDrawer?.()
              }}
              className={`league-item w-full text-left px-3 py-2 transition-all border-l-[3px] flex items-center justify-between gap-1.5 ${
                isSelected ? 'is-selected' : ''
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className={`text-[11px] truncate leading-tight ${isSelected ? 'font-bold' : 'font-medium'}`}>
                  {comp}
                </div>
                <div className="text-[9px] mt-0.5 flex items-center gap-1 font-mono opacity-80">
                  <span>{compMatches.length} matches</span>
                  {compLiveCount > 0 && (
                    <>
                      <span>•</span>
                      <span className="league-item-live font-bold flex items-center gap-0.5">
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                        {compLiveCount} live
                      </span>
                    </>
                  )}
                </div>
              </div>
              {badge}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <>
      {/* Desktop Permanent Sidebar */}
      <aside className="league-sidebar hidden md:flex h-full flex-col shrink-0">
        <div className="league-sidebar-head px-3 py-2.5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Icon size={17} className="text-primary shrink-0" />
            <div>
              <div className="text-[11px] font-black uppercase tracking-wider">{title}</div>
              <div className="text-[9px] font-mono opacity-75">
                {entries.length} available leagues
              </div>
            </div>
          </div>
        </div>

        <LeagueSearch value={leagueQuery} onChange={onLeagueQueryChange} />
        {renderList(false)}

        <div className="league-sidebar-foot p-2 text-center text-[9px] shrink-0">
          {footerText}
        </div>
      </aside>

      {/* Mobile Sliding Drawer */}
      <div
        className={`md:hidden fixed inset-0 z-[70] flex transition-all duration-300 ${
          drawerOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onWheel={handleDrawerWheel}
      >
        <div
          className={`absolute inset-0 bg-black/70 backdrop-blur-sm transition-opacity duration-300 ease-out ${
            drawerOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
          onClick={onCloseDrawer}
        />

        <aside
          data-league-drawer
          role="dialog"
          aria-modal={drawerOpen || undefined}
          aria-label={ariaLabel || title}
          className={`league-sidebar-drawer relative w-72 max-w-[84vw] h-full flex flex-col shadow-2xl select-none ${
            dragX < 0 ? 'transition-none' : 'transition-transform duration-300'
          } ${drawerOpen ? 'pointer-events-auto translate-x-0' : 'pointer-events-none -translate-x-full'}`}
          style={{
            transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
            ...(drawerOpen && dragX < 0 ? { transform: `translateX(${dragX}px)` } : {}),
          }}
        >
          <div className="league-sidebar-head px-3 py-2.5 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <Icon size={17} className="text-primary shrink-0" />
              <div>
                <div className="text-[11px] font-black uppercase tracking-wider">{title}</div>
                <div className="text-[9px] font-mono opacity-75">
                  {entries.length} available leagues
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onCloseDrawer}
              className="p-1.5 rounded-lg transition-colors shrink-0"
              title="Close leagues sidebar"
              aria-label="Close leagues"
            >
              <X size={15} />
            </button>
          </div>

          <LeagueSearch value={leagueQuery} onChange={onLeagueQueryChange} />
          {renderList(true)}

          <div className="league-sidebar-foot p-2 text-center text-[9px] shrink-0">
            Click any league to filter • Closes automatically
          </div>
        </aside>
      </div>
    </>
  )
}
