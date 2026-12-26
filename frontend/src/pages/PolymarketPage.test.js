import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { coversView, summariseTrades, tossCoverageMessage } from '../utils/polymarketDisplay.js'
import { marketBranding } from '../lib/marketBranding.js'
import { groupFixtures } from '../../../server/lib/polymarketAnalysis.js'

test('toss coverage distinguishes completed results from tosses for current fixtures', () => {
  const results = [{ state: 'finished', toss: {} }, { state: 'live', toss: null }]
  assert.match(tossCoverageMessage(results, 'all'), /live or upcoming/)
  assert.equal(tossCoverageMessage(results, 'completed'), '')
  results.push({ state: 'upcoming', toss: {} })
  assert.equal(tossCoverageMessage(results, 'all'), '')
  assert.match(tossCoverageMessage(results, 'live'), /live matches/)
  results.push({ state: 'live', toss: { analysis: { winner: 'Alpha' } } })
  assert.equal(tossCoverageMessage(results, 'live'), '')
})

test('Polymarket shows the price leader, volume disagreement and all market options', async t => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const cacheDir = await mkdtemp(join(tmpdir(), 'cricedge-vite-polymarket-'))
  t.after(() => rm(cacheDir, { recursive: true, force: true, maxRetries: 5 }))
  const vite = await createServer({ root, cacheDir, configFile: false, plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  t.after(() => vite.close())
  const { default: PolymarketMarkets } = await vite.ssrLoadModule('/src/components/PolymarketMarkets.jsx')
  const { default: PolymarketPage, PolymarketFixture } = await vite.ssrLoadModule('/src/pages/PolymarketPage.jsx')
  const { ActivityPanel } = await vite.ssrLoadModule('/src/components/PolymarketActivity.jsx')
  const { Prediction, Study } = await vite.ssrLoadModule('/src/components/PolymarketPrematch.jsx')
  const base = { id: '11', sportsMarketType: 'moneyline', outcomes: ['Alpha', 'Beta'], outcomePrices: ['0.63','0.37'], volume: '900' }
  const event = { id: '1', slug: 'alpha-beta', title: 'League: Alpha vs Beta', teams: [{ name: 'Alpha' }, { name: 'Beta' }],
    markets: [
      base,
      { ...base, id: '12', sportsMarketType: 'cricket_toss_winner', outcomePrices: '[0.2,0.8]' },
      { ...base, id: '13', sportsMarketType: 'first_innings_totals', question: '1st Innings 6 Overs Line O/U 55.5', outcomes: ['Over', 'Under'] },
      { ...base, id: '14', sportsMarketType: 'cricket_most_sixes', question: 'Most sixes' },
    ] }
  const data = groupFixtures([event]).get('1')
  await t.test('only authenticated admins see the market source and external links', () => {
    const renderAs = context => renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(Routes, null,
        createElement(Route, { element: createElement(Outlet, { context }) },
          createElement(Route, { index: true, element: createElement('main', null,
            createElement(PolymarketPage),
            createElement(PolymarketMarkets, { data, sport: 'cricket' }),
            createElement(ActivityPanel, { contract: data.markets[0], data: { books: [], trades },
              market: { ...data.summary, analysis: { winner: 'Alpha', reason: 'Settled outcome on Polymarket.' } } }),
          ) }),
        ),
      ),
    ))
    const session = { authReady: true, isLoggedIn: true, user: { role: 'user' } }
    for (const context of [
      session,
      { authReady: true, isLoggedIn: false },
      { ...session, authReady: false, user: { role: 'admin' } },
      { ...session, isLoggedIn: false, user: { role: 'superadmin' } },
    ]) {
      const html = renderAs(context)
      assert.doesNotMatch(html, /polymarket/i)
      assert.match(html, /Market snapshot.*Market settled/)
      if (!context.isLoggedIn) assert.match(html, /Sign in to view markets/)
    }
    for (const role of ['admin', 'superadmin']) {
      const html = renderAs({ ...session, user: { role } })
      assert.match(html, /Loading Polymarket/)
      assert.match(html, /href="https:\/\/polymarket\.com\/event\/alpha-beta"/)
      assert.match(html, /Polymarket snapshot.*Settled outcome on Polymarket/)
    }
  })
  const render = view => renderToStaticMarkup(createElement(PolymarketMarkets, { data, view }))
  const html = render('match')
  assert.match(html, /Pre-match prediction.*?Reading trades.*?Market overview.*?900.*?Alpha.*?63¢/)
  assert.doesNotMatch(html, /Toss winner|Innings|NaN|undefined|Infinity/)
  assert.match(render('toss'), /Pre-toss estimate.*?Reading trades.*?Beta.*?80\.0%/)
  assert.match(render('session'), /1st Innings.*?55\.5.*?Over.*?Under/)
  assert.doesNotMatch(render('session'), /Predicted winner|Match winner|Toss winner/)
  assert.match(render('other'), /Most sixes/)
  for (const view of ['match', 'toss', 'session', 'other']) {
    assert.ok(coversView(data.summary, view))
    const card = renderToStaticMarkup(createElement(PolymarketFixture, { match: data.summary, view }))
    assert.match(card, /fc-card.*?Alpha.*?Beta/)
    if (view === 'toss') assert.match(card, /5\.00.*?1\.25.*?Market favourite.*?Beta/)
  }
  const onlyMatch = groupFixtures([{ ...event, markets: [base] }]).get('1')
  assert.equal(coversView(onlyMatch.summary, 'toss'), false)
  assert.match(renderToStaticMarkup(createElement(PolymarketMarkets, { data: onlyMatch, view: 'toss' })), /hasn’t supplied a toss market/)
  const panel = renderToStaticMarkup(createElement(ActivityPanel, {
    market: data.summary, contract: data.markets[0], data: { books: [], trades, cursor: 'more' },
  }))
  assert.match(panel, /Odds-wise trades.*?Order book.*?History.*?BUY shares.*?15.*?SELL shares.*?106.*?Total shares.*?121/)
  assert.match(panel, /Partial history.*?Load older trades.*?58¢.*?Market graphs.*?Market signals.*?Price and volume differ/)
  assert.doesNotMatch(panel, /NaN|undefined|Infinity/)
  const settled = { ...data.summary, state: 'finished', analysis: { winner: 'Beta' } }
  const replay = { pick: 'Alpha', probability: 63, gap: 26, asOf: Date.parse(start), minutes: 5, totalTrades: 10,
    factors: { shares: 'Beta' }, rows: [
      { name: 'Alpha', probability: 63, change: 4, shares: 10, buy: 8, sell: 2, net: 6 },
      { name: 'Beta', probability: 37, change: -4, shares: 30, buy: 18, sell: 12, net: 6 },
    ] }
  const draw = history => renderToStaticMarkup(createElement(Prediction, { market: settled, history }))
  assert.match(draw({ replay }), /Pre-match prediction.*?<h2>Alpha<\/h2>.*?Actual winner.*?Miss.*?<h2>Beta<\/h2>.*?Pre-match factors.*?fell 4 points/)
  assert.match(draw({ replay: { ...replay, pick: 'Beta' } }), /is-hit.*?Hit/)
  const missing = draw({ replay: { reason: 'Incomplete' } })
  assert.match(missing, /No clear pick.*?Incomplete.*?Actual winner/)
  assert.doesNotMatch(missing, /is-hit|is-miss|Polymarket/)
  const report = renderToStaticMarkup(createElement(Study, { sport: 'cricket' }))
  assert.match(report, /Cricket prediction backtest.*?How early.*?Strong predictions and market leans.*?misses.*?no picks.*?Close call.*?net BUY/)
  assert.doesNotMatch(report, /NaN|undefined|Infinity/)
  const close = draw({ replay: { ...replay, signal: { prediction: null, band: 'close', latest: 49, recent: null, history: 53 },
    factors: { favourite: 'Alpha', shares: 'Beta' } } })
  assert.match(close, /Pre-match lean.*?Close call.*?latest price favoured the other team.*?Miss review.*?Beta/)
  const confirmed = draw({ replay: { ...replay, probability: 75, signal: {
    prediction: 'Alpha', band: 'strong', history: 71, recent: 72, latest: 76,
  }, factors: { favourite: 'Alpha' } } })
  assert.match(confirmed, /Pre-match prediction.*?Strong.*?Alpha.*?Full median 71.0%.*?Miss review/)
  assert.doesNotMatch(confirmed + close, /NaN|undefined|Infinity/)
  const five = { ...replay, seconds: 300, openingTrades: 8, pick: 'Beta', probability: 65, gap: 30 }
  const pending = { seconds: 600, cutoff: Date.parse(start) + 600000, provisional: true }
  const live = draw({ replay, opening: [five, pending] })
  assert.match(live, /Predicted winner · \+5 min.*?<h2>Beta.*?Pick changed from Alpha.*?8 trades since start.*?Hit/)
  assert.match(live, /Compare predictions.*?Pre · −5 min.*?Alpha.*?Miss.*?\+5 min.*?Beta.*?Hit.*?disabled.*?Factors through \+5 min/)
  assert.doesNotMatch(live, /NaN|undefined|Infinity|−-5/)
  const full = draw({ replay, opening: [5,10,20,30,40,50,60,70].map(min => ({ ...five, seconds: min * 60 })) })
  assert.match(full, /Predicted winner · \+70 min.*?Latest.*?Compare predictions.*?\+10 min.*?\+20 min.*?\+40 min.*?\+70 min.*?Factors through \+70 min/)
  assert.doesNotMatch(full, /\+18 min|Next update/)
  assert.match(live, /Next update/)
  const fallback = draw({ replay, opening: [{ seconds: 300, issue: 'quiet', reason: 'No opening trades.' }] })
  assert.match(fallback, /Pre-match prediction.*?Alpha.*?\+5 min · No opening trades/)
  assert.doesNotMatch(fallback, /Predicted winner · \+5 min/)
  const tennis = renderToStaticMarkup(createElement(Study, { sport: 'tennis' }))
  assert.match(tennis, /Tennis pre-match backtest.*?favourites won/)
  assert.doesNotMatch(tennis, /Strong predictions and market leans/)
})

test('market notices hide the provider by default and keep useful error details', () => {
  const warning = 'Some fixtures could not be loaded. Polymarket is rate limited. Try again in a minute.'
  const user = marketBranding({ authReady: true, isLoggedIn: true, user: { role: 'user' } })
  assert.equal(user.label, 'Markets')
  assert.equal(user.message(warning), 'Some fixtures could not be loaded. The market feed is rate limited. Try again in a minute.')
  assert.doesNotMatch(marketBranding().message('POLYMARKET is temporarily unavailable.'), /polymarket/i)
  const admin = marketBranding({ authReady: true, isLoggedIn: true, user: { role: 'admin' } })
  assert.equal(admin.label, 'Polymarket')
  assert.equal(admin.message(warning), warning)
})

const start = '2026-12-25T12:00:00Z'
const trades = [
  { index: 0, side: 'BUY', price: .58, size: 15, at: Date.parse(start) },
  { index: 1, side: 'BUY', price: .42, size: 200, at: Date.parse(start) - 1000 },
  { index: 0, side: 'SELL', price: .58, size: 106, at: Date.parse(start) - 1500 },
]

test('trade totals keep each side, price and period separate', () => {
  const runners = [{ name: 'Alpha' }, { name: 'Beta' }]
  const [alpha, beta] = summariseTrades(runners, trades, start)
  assert.equal(alpha.levels.length, 1)
  assert.equal(alpha.levels[0].count, 2)
  assert.equal(alpha.buy, 15)
  assert.equal(alpha.sell, 106)
  assert.equal(alpha.total, 121)
  assert.equal(alpha.usd.toFixed(2), '70.18')
  assert.equal(beta.total, 200)
  assert.equal(summariseTrades(runners, trades, start, 'pre')[0].total, 106)
  assert.equal(summariseTrades(runners, trades, start, 'after')[0].total, 15)
  assert.equal(summariseTrades(runners, [], start)[0].share, null)
})
