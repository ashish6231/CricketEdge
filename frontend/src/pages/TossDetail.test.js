import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'

test('Toss shows league rule predictions and Match Odds shows market data', async (t) => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const cacheDir = await mkdtemp(join(tmpdir(), 'cricedge-vite-toss-'))
  t.after(() => rm(cacheDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const vite = await createServer({ root, cacheDir, configFile: false, plugins: [react()], optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' })
  try {
    const { TossSnapshotDetails } = await vite.ssrLoadModule('/src/pages/TossDetail.jsx')
    const comparison = {
      teamNames: ['Alpha', 'Beta'],
      competitionName: 'Global T20 Canada',
      totalMatched: 220,
      teams: {
        Alpha: { trades: [{ type: 'back', price: 2, size: 100, updatedAt: 10 }, { type: 'lay', price: 2, size: 20, updatedAt: 11 }] },
        Beta: { trades: [{ type: 'back', price: 2, size: 60, updatedAt: 10 }, { type: 'lay', price: 2, size: 40, updatedAt: 11 }] },
      },
      runners: [{ name: 'Alpha', back: 1.98, backSize: 2000 }, { name: 'Beta', back: 2.04, backSize: 1000 }],
    }

    const detailHtml = renderToStaticMarkup(createElement(TossSnapshotDetails, { snap: comparison, isEmbedded: true }))
    assert.match(detailHtml, /Market overview/)
    const tossPlCells = html => Array.from(html.matchAll(/<small>Backers P\/L<\/small><strong class="([^"]*)">([^<]+)/g), match => [match[2], match[1]])
    assert.match(detailHtml, /Predicted toss winner/)
    assert.match(detailHtml, /Predicted toss winner.*?<h2>Beta<\/h2>/)
    assert.deepEqual(tossPlCells(detailHtml), [['+€60.00', 'text-profit'], ['−€60.00', 'text-loss']])
    assert.match(detailHtml, /Matched Back\/Lay trades by odds/)
    assert.match(detailHtml, /match-pnl-rule-icon is-loss/)
    const { TossPredictionCard } = await vite.ssrLoadModule('/src/components/TossPrediction.jsx')
    const renderPick = (role, winnerName) => renderToStaticMarkup(createElement(TossPredictionCard, {
      role, snapshot: comparison, pick: { teams: comparison.teamNames, winnerName },
    }))
    for (const role of ['user', 'admin', 'superadmin']) {
      const manual = renderPick(role, 'Alpha')
      assert.match(manual, /<h2>Alpha<\/h2>.*Admin pick.*Load by betfair/)
      assert.doesNotMatch(manual, /match-pnl-rule-icon|<h2>Beta<\/h2>/)
      assert.equal(manual.includes('Edit prediction'), role !== 'user')
    }
    assert.match(renderPick('admin', null), /<h2>Beta<\/h2>.*Edit prediction/)
    assert.doesNotMatch(renderPick('user', null), /Admin pick|Load by betfair|Edit prediction/)
    const ilt20 = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: { ...comparison, competitionName: 'Other' },
      matchInfo: { competitionName: 'International League T20' },
      isEmbedded: true,
    }))
    assert.match(ilt20, /Predicted toss winner<\/small><h2>Beta<\/h2>/)
    assert.doesNotMatch(detailHtml, /bookie-exposure-strip|bookie-exposure-card|bookie-exposure-embedded|If Alpha wins|If Beta wins|0% Comm|2% Comm|Period data|Bookie P\/L|Takers ka|jeete|fayda|Toss Prediction Algorithm/i)
    assert.match(detailHtml, /Betfair Market Graphs/)
    assert.match(detailHtml, /Toss Market Graphs/)
    assert.match(detailHtml, /Price, Exchange Available and Traded/)

    const standalone = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        teamNames: ['Melbourne Renegades W', 'Brisbane Heat W'],
        competitionName: 'WBBL',
        status: 'completed',
        actualWinner: 'Brisbane Heat W',
        totalMatched: 1685.17,
        deepMetrics: { totals: { team1: 5678, team2: 1234 } },
        inPlayPnl: { team1: -263.61, team2: 301.15 },
        teams: {
          'Melbourne Renegades W': { pnlIfWins: -263.61, trades: [{ type: 'back', price: 2, size: 200 }] },
          'Brisbane Heat W': { pnlIfWins: 301.15, trades: [{ type: 'back', price: 3, size: 80 }] },
        },
        runners: [
          {
            runnerName: 'Melbourne Renegades W',
            ex: {
              availableToBack: [{ price: 1.95, size: 9999 }],
              tradedVolume: [
                { price: 1.95, size: 184.72 }, { price: 1.96, size: 88.63 }, { price: 1.98, size: 249.73 },
                { price: 1.99, size: 236.69 }, { price: 2.0, size: 203.87 }, { price: 2.02, size: 14.23 }, { price: 2.04, size: 6.32 },
              ],
            },
          },
          {
            runnerName: 'Brisbane Heat W',
            ex: {
              availableToLay: [{ price: 1.99, size: 9999 }],
              tradedVolume: [
                { price: 1.95, size: 283.6 }, { price: 1.96, size: 6.57 }, { price: 1.97, size: 19.93 }, { price: 1.98, size: 14.46 },
                { price: 1.99, size: 288.66 }, { price: 2.0, size: 76.58 }, { price: 2.02, size: 8.15 }, { price: 2.04, size: 3.02 },
              ],
            },
          },
        ],
      },
      isEmbedded: false,
    }))
    assert.match(standalone, /Rule-selected team<\/small><h2>Melbourne Renegades W<\/h2>/)
    assert.doesNotMatch(standalone, /match-pnl-rule-icon/)
    assert.match(standalone, /Toss: Brisbane Heat W/)
    assert.match(standalone, /Backers P\/L/)
    assert.deepEqual(tossPlCells(standalone), [['+€120.00', 'text-profit'], ['−€40.00', 'text-loss']])
    assert.match(standalone, /match-detail-toolbar/)
    assert.match(standalone, /5,678\.00/)
    assert.match(standalone, /1,234\.00/)
    const example = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        teamNames: ['Alpha', 'Beta'],
        competitionName: 'Global T20 Canada',
        runners: [
          { name: 'Beta', traded: [{ price: 3, size: 100 }] },
          { name: 'Alpha', traded: [{ price: 1.5, size: 300 }] },
        ],
        inPlayPnl: { team1: 777, team2: -888 },
      },
      isEmbedded: true,
    }))
    assert.match(example, /Prediction shows when Backers P\/L updates/)
    assert.deepEqual(tossPlCells(example), [['Unavailable', 'text-text-muted'], ['Unavailable', 'text-text-muted']])
    assert.doesNotMatch(example, /Book P\/L stake basis/)
    assert.doesNotMatch(standalone, /bookie-exposure-strip|If Melbourne Renegades W wins|If Brisbane Heat W wins|Period data|Bookie P\/L|jeete|fayda|Takers ka/i)

    // MatchDetail settles the side-tagged graph trades at their matched prices.
    const { default: MarketWorkbench } = await vite.ssrLoadModule('/src/components/MarketWorkbench.jsx')
    const backersPnlCells = html => Array.from(
      html.matchAll(/<small>Backers P\/L<\/small><strong class="([^"]*)">([^<]+)/g),
      match => [match[2], match[1]],
    )
    const backersPnlValues = html => backersPnlCells(html).map(([value]) => value)
    const fullLevelsSnap = {
      teamNames: ['Dubai Capitals', 'Gulf Giants'],
      competitionName: 'ILT20',
      aiPrediction: { winnerName: 'Prediction fixture' },
      teams: {
        'Dubai Capitals': { trades: [{ type: 'back', size: 100, price: 2 }, { type: 'lay', size: 40, price: 2 }] },
        'Gulf Giants': { trades: [{ type: 'back', size: 50, price: 3 }, { type: 'lay', size: 10, price: 3 }] },
      },
      deepMetrics: { simplePL: { team1_win: -60, team2_win: -90 } },
    }
    const matchOverviewHtml = renderToStaticMarkup(createElement(MarketWorkbench, { snapshot: fullLevelsSnap, isToss: false }))
    assert.match(matchOverviewHtml, /Market overview/)
    assert.doesNotMatch(matchOverviewHtml, /Predicted winner|Prediction shows|Prediction fixture|match-v2-prediction/)
    assert.deepEqual(backersPnlCells(matchOverviewHtml), [['+€20.00', 'text-profit'], ['+€20.00', 'text-profit']])

    const stakeSnapshot = { ...fullLevelsSnap, advancedMetrics: {
      team1: { back: 571300, lay: 610800 },
      team2: { back: 100, lay: 0 },
    } }
    for (const isToss of [false, true]) {
      const html = renderToStaticMarkup(createElement(MarketWorkbench, { snapshot: stakeSnapshot, isToss }))
      const ratios = Array.from(html.matchAll(/Back\/Lay ratio<\/(?:dt|small)><(?:dd|strong)>([^<]+)</g), match => match[1])
      assert.deepEqual(ratios, ['0.94×', '—'])
    }
    for (const status of ['upcoming', 'live', 'completed']) {
      const tennisOverview = renderToStaticMarkup(createElement(MarketWorkbench, {
        snapshot: { ...fullLevelsSnap, status }, sport: 'tennis',
      }))
      assert.deepEqual(backersPnlCells(tennisOverview), [['+€80.00', 'text-profit'], ['−€20.00', 'text-loss']])
      assert.match(tennisOverview, /Matched volume by odds/)
    }
    assert.doesNotMatch(matchOverviewHtml, /<small>Bookie P\/L<\/small>/)
    assert.match(matchOverviewHtml, /Matched Back\/Lay trades by odds/)
    assert.match(matchOverviewHtml, /Bookie Exposure odd wise/)
    assert.match(matchOverviewHtml, /Bookie Exposure/)
    assert.match(matchOverviewHtml, /Dubai Capitals wins/)
    assert.match(matchOverviewHtml, /Gulf Giants wins/)

    const { default: MatchDetail } = await vite.ssrLoadModule('/src/pages/MatchDetail.jsx')
    const { setMatchBundle } = await vite.ssrLoadModule('/src/socket.js')
    const renderMatchDetail = (matchId, fields, crex = null, sport = 'cricket') => {
      setMatchBundle(matchId, { cricket: { ...fullLevelsSnap, ...fields }, crex })
      return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/${sport}/match/${matchId}`] },
        createElement(Routes, null,
          createElement(Route, { element: createElement(Outlet, { context: { authReady: true, isLoggedIn: true, isFreeMode: true } }) },
            createElement(Route, { path: `/${sport}/match/:matchId`, element: createElement(MatchDetail, { sport }) })))))
    }
    for (const status of ['upcoming', 'live', 'completed']) {
      const laPazPick = renderMatchDetail(`la-paz-${status}`, {
        competitionName: 'La Paz Challenger 2026',
        teamNames: ['G Voelzke', 'F Arancibia'],
        status,
        preMatchPnl: { team1: 75, team2: -120 },
        inPlayPnl: { team1: -500, team2: 500 },
      }, null, 'tennis')
      assert.match(laPazPick, /Predicted winner.*?lucide-arrow-down.*?aria-label="Lower in-play P\/L".*?<h2>G Voelzke<\/h2>/)
    }
    const laPazTradingStart = 1796571000000
    const unavailableLaPaz = renderMatchDetail('la-paz-missing-prematch', {
      competitionName: 'La Paz Challenger 2026', status: 'live',
    }, null, 'tennis')
    assert.match(unavailableLaPaz, /Predicted winner.*?<p>Can&#x27;t predict<\/p>/)
    const zeroPreMatchLaPaz = renderMatchDetail('36407455', {
      competitionName: 'La Paz Challenger 2026',
      teamNames: ['Gray Voelzke', 'Franco Arancibia'],
      status: 'live',
      startTime: laPazTradingStart,
      preMatchPnl: { team1: 0, team2: 0 },
      preMatchVolume: { team1: { back: 0, lay: 0 }, team2: { back: 0, lay: 0 } },
      teams: {
        'Gray Voelzke': { trades: [{ type: 'back', price: 2, size: 100, updatedAt: laPazTradingStart + 10000 }] },
        'Franco Arancibia': { trades: [{ type: 'back', price: 3, size: 50, updatedAt: laPazTradingStart + 10000 }] },
      },
      inPlayPnl: { team1: -32.32, team2: 450.60 },
      aiPrediction: { winner: 'Gray Voelzke', ruleDirection: 'loss' },
    }, null, 'tennis')
    assert.match(zeroPreMatchLaPaz, /Predicted winner.*?aria-label="Lower in-play P\/L".*?<h2>Gray Voelzke<\/h2>/)
    const pnl = { preMatchPnl: { team1: 10, team2: -5 }, inPlayPnl: { team1: -85, team2: 70 } }
    const cantPredict = /Predicted winner.*?<p>No prediction<\/p>/
    const pre = renderMatchDetail('pre-lay-pick', {
      status: 'upcoming', preMatchVolume: { team1: {back: 5, lay: 80}, team2: {back: 60, lay: 25} },
    })
    assert.match(pre, cantPredict)
    assert.match(pre, /Waiting for live play/)
    assert.doesNotMatch(pre, /Prediction fixture|Lower pre-match Lay/)
    const omanPick = renderMatchDetail('oman-no-rule', {
      competitionName: 'Oman D20 League 2026', status: 'live', ...pnl,
    })
    assert.match(omanPick, /No decided reversals for this league/)
    for (const [index, competitionName] of [
      'Syed Mushtaq Ali Trophy Elite 2026',
      'Syed Mushtaq Ali Trophy',
      'Twenty20 Big Bash',
      'Unofficial International Matches',
      'One Day Internationals',
      'ILT20',
    ].entries()) {
      const live = renderMatchDetail('league-live-' + index, {
        competitionName, status: 'live', ...pnl,
        aiPrediction: { winnerName: 'Dubai Capitals', winner: 'Dubai Capitals', ruleDirection: 'loss' },
      })
      assert.match(live, /Predicted winner.*?lucide-arrow-up.*?<h2>Gulf Giants<\/h2>.*?P&amp;L − → \+/)
      assert.match(renderMatchDetail('ended-' + index, { competitionName, status: 'completed', ...pnl }), cantPredict)
    }
    const wbblPick = renderMatchDetail('wbbl-pick', { competitionName: 'WBBL', status: 'live', ...pnl })
    assert.match(wbblPick, /Predicted winner.*?lucide-arrow-down.*?<h2>Dubai Capitals<\/h2>.*?11\/13 historical wins/)
    assert.match(renderMatchDetail('bbl-single', { competitionName: 'BBL', status: 'live', ...pnl }), /Small sample/)
    for (const [competitionName, side, winner] of [
      ['WBBL', 'Lower', 'Dubai Capitals'], ['ILT20', 'Higher', 'Gulf Giants'],
    ]) {
      for (const [team1, team2, sign] of [[-1200, -300, 'negative'], [100, 600, 'positive']]) {
        const html = renderMatchDetail(competitionName + sign, {
          competitionName, status: 'live', preMatchPnl: null, inPlayPnl: { team1, team2 },
        })
        assert.ok(html.includes('<h2>' + winner + '</h2>'))
        assert.ok(html.includes('Both ' + sign + ' · ' + side + ' in-play P&amp;L'))
        assert.doesNotMatch(html, /historical wins/)
      }
    }
    assert.match(renderMatchDetail('tied', { competitionName: 'South Africa T20 Challenge', status: 'live', ...pnl }), /League history is tied \(10–10\)/)
    assert.match(renderMatchDetail('lowercase-live-pick', { status: 'suspended', inplay: true, ...pnl }), /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    assert.match(renderMatchDetail('crex-live-pick', { inPlay: false, ...pnl }, {status:'live'}), /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    for (const status of ['upcoming','completed','ended','verified','closed','cancelled']) {
      assert.match(renderMatchDetail('no-pick-'+status, { ...pnl, status, inPlay: false }), cantPredict)
    }
    for (const status of ['completed','cancelled','abandoned']) {
      assert.match(renderMatchDetail('crex-'+status, { ...pnl, status:'live', inPlay:true }, { status }), cantPredict)
    }
    assert.match(renderMatchDetail('live-without-pick', { status:'live' }), cantPredict)
    assert.match(renderMatchDetail('equal-live-pl', { ...pnl, status:'live', inPlayPnl:{team1:50,team2:50} }), cantPredict)
    assert.match(renderMatchDetail('partial-pl', { ...pnl, status:'live', inPlayPnl:{team1:-85} }), cantPredict)

    assert.match(matchOverviewHtml, /Period data/)
    assert.match(matchOverviewHtml, />Total<\/button>/)
    assert.doesNotMatch(matchOverviewHtml, />Exposure<\/button>/)
    assert.doesNotMatch(matchOverviewHtml, /<h3>Price\/Volume over time<\/h3>/)
    assert.equal((matchOverviewHtml.match(/class="match-history-tabs" role="tablist"/g) || []).length, 2)
    assert.equal((matchOverviewHtml.match(/aria-label="Time range"/g) || []).length, 2)
    assert.doesNotMatch(matchOverviewHtml, />Odds &amp; Volume<\/button>/)
    assert.match(matchOverviewHtml, /Peak 2\.00/)
    assert.doesNotMatch(matchOverviewHtml, /Takers ka|vs Takers|0% Comm|2% Comm|bookie-exposure-strip|If Dubai Capitals wins|match-odd-pl-wrap|Dubai Capitals trades/)
    const teamColumns = Array.from(matchOverviewHtml.matchAll(/<article class="match-team-column[^>]*>[\s\S]*?<\/article>/g), match => match[0])
    assert.equal(teamColumns.length, 2)
    for (const column of teamColumns) {
      assert.match(column, /best odds[\s\S]*Total Bets[\s\S]*Backers P\/L[\s\S]*Back volume[\s\S]*Lay volume[\s\S]*Matched on this selection/)
    }
    const periodCards = Array.from(matchOverviewHtml.matchAll(/<section class="match-column-period"[\s\S]*?<\/section>/g), match => match[0])
    assert.equal(periodCards.length, 1)
    assert.equal((periodCards[0].match(/role="group" aria-label="Metrics period"/g) || []).length, 1)
    assert.match(periodCards[0], /role="columnheader"[^>]*>[\s\S]*<strong>Dubai Capitals<\/strong>[\s\S]*<strong>Gulf Giants<\/strong>/)
    assert.match(matchOverviewHtml, /<\/article><section class="match-column-period"[\s\S]*?<\/section><section class="match-column-graph" aria-label="Dubai Capitals match market graphs"[\s\S]*class="match-column-graph" aria-label="Gulf Giants match market graphs"/)

    const matchWithLadders = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: {
        ...fullLevelsSnap,
        totalMatched: 600,
        runners: [
          { selectionId: 3, runnerName: 'The Draw', ex: { tradedVolume: [{ price: 5, size: 100 }] } },
          { selectionId: 2, runnerName: 'Gulf Giants', ex: { tradedVolume: [{ price: 2.2, size: 200 }] } },
          { selectionId: 1, runnerName: 'Dubai Capitals', ex: { tradedVolume: [{ price: 2, size: 200 }, { price: 2.5, size: 100 }] } },
        ],
      },
    }))
    assert.deepEqual(backersPnlValues(matchWithLadders), ['Unavailable', 'Unavailable', 'Unavailable'])
    assert.doesNotMatch(matchWithLadders, /Matched Back\/Lay trades by odds/)

    const matchWithDrawTrades = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: {
        ...fullLevelsSnap,
        teamNames: [...fullLevelsSnap.teamNames, 'Draw'],
        totalMatched: 3000,
        backersPnl: [{ runnerName: 'Dubai Capitals', pnl: 999 }],
        teams: {
          'Dubai Capitals': { trades: [
            { type: 'back', size: 100, price: 2 }, { type: 'lay', size: 100, price: 2 }, { type: 'back', size: 100, price: 2.5 },
          ] },
          'Gulf Giants': { trades: [{ type: 'lay', size: 200, price: 2.2 }] },
          'The Draw': { trades: [{ type: 'back', size: 100, price: 5 }] },
        },
        runners: [
          { runnerName: 'Dubai Capitals', back: 1.9, backSize: 10000 },
          { runnerName: 'Gulf Giants', lay: 2.4, laySize: 10000 },
        ],
      },
    }))
    assert.deepEqual(backersPnlValues(matchWithDrawTrades), ['+€250.00', '−€440.00', '+€500.00'])
    assert.match(matchWithDrawTrades, /Matched Back\/Lay trades by odds/)

    const matchWithoutTrades = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: {
        ...fullLevelsSnap,
        teams: { 'Dubai Capitals': fullLevelsSnap.teams['Dubai Capitals'] },
        runners: [{ runnerName: 'Gulf Giants', back: 3, backSize: 500 }],
      },
    }))
    assert.deepEqual(backersPnlValues(matchWithoutTrades), ['Unavailable', 'Unavailable'])

    // MatchDetail MarketWorkbench restores Session selector & SelectionVolumeCard graph inside Betfair Market Graphs
    const sessionMarketTrades = [
      { marketName: '6 Over Runs', type: 'back', price: 48, size: 500, updatedAt: 1000 },
      { marketName: '6 Over Runs', type: 'lay', price: 49, size: 900, updatedAt: 2000 },
    ]
    const matchWithSessionsHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: fullLevelsSnap,
      isToss: false,
      activeSessions: ['6 Over Runs', '10 Over Runs'],
      sessionTrades: sessionMarketTrades,
    }))
    assert.match(matchWithSessionsHtml, /aria-label="Recorded market"/)
    assert.match(matchWithSessionsHtml, /<option value="match_odds"[^>]*>Choose a session<\/option>/)
    assert.match(matchWithSessionsHtml, /<option value="session_6 Over Runs"[^>]*>6 Over Runs<\/option>/)

    const selectedSessionGraphHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: fullLevelsSnap,
      isToss: false,
      activeSessions: ['6 Over Runs', '10 Over Runs'],
      sessionTrades: sessionMarketTrades,
      initialMarketType: 'session_6 Over Runs',
    }))
    assert.match(selectedSessionGraphHtml, /Session Market Graphs/)
    assert.match(selectedSessionGraphHtml, /class="match-session-title">6 Over Runs · €1\.40k<\/h3>/)
    assert.match(selectedSessionGraphHtml, /Total Runs/)
    assert.match(selectedSessionGraphHtml, /Run line/)
    // Bookie counterparty P/L @ next run:
    // At 48 -> next run 49: back@48 loses (+500), lay@49 loses (+900) => +€1,400.00
    // At 49 -> next run 50: back@48 loses (+500), lay@49 wins (-900) => −€400.00
    assert.match(selectedSessionGraphHtml, /selection-volume__pl-profit">\+€1,400\.00/)
    assert.match(selectedSessionGraphHtml, /selection-volume__pl-loss">−€400\.00/)

    // Verify at least 10 session price ladder rows render in initial viewport without clipping
    const tenPlusTrades = Array.from({ length: 12 }, (_, idx) => ({
      marketName: '6 Over Runs',
      type: idx % 2 === 0 ? 'back' : 'lay',
      price: 40 + idx,
      size: 100,
      updatedAt: 1000 + idx,
    }))
    const multiRowSessionHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: fullLevelsSnap,
      isToss: false,
      activeSessions: ['6 Over Runs'],
      sessionTrades: tenPlusTrades,
      initialMarketType: 'session_6 Over Runs',
    }))
    const sessionLadder = multiRowSessionHtml.match(/<table class="selection-volume__table"[\s\S]*?<\/table>/)?.[0]
    assert.equal((sessionLadder?.match(/<tr[^>]*><th scope="row"/g) || []).length, 12)

    // In-play Period data shows provider-reported inPlayPnl (not Bookie P/L - Pre-match)
    const inPlayProviderHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: {
        ...fullLevelsSnap,
        inPlay: true,
        preMatchPnl: { team1: -10, team2: -20 },
        inPlayPnl: { team1: 123.45, team2: -67.89 },
      },
      isToss: false,
      initialMetricsPeriod: 'live',
    }))
    assert.match(inPlayProviderHtml, /Provider-reported period values/)
    assert.match(inPlayProviderHtml, /<span role="rowheader">P\/L<\/span><strong role="cell" class="text-profit">\+€123\.45<\/strong><strong role="cell" class="text-loss">−€67\.89<\/strong>/)
    assert.doesNotMatch(inPlayProviderHtml, /Live in-play P\/L/)

    // MatchDetail shows the full-market exposure table even when pre-match trades are available.
    const preMatchStart = Date.parse('2026-11-01T08:00:00Z')
    const preMatchExposureHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: {
        teamNames: ['Dubai Capitals', 'Gulf Giants'],
        competitionName: 'ILT20',
        startTime: preMatchStart,
        teams: {
          'Dubai Capitals': { trades: [
            { type: 'back', size: 100, price: 2, updatedAt: preMatchStart - 1000 },
            { type: 'back', size: 5000, price: 2, updatedAt: preMatchStart + 1000 },
          ] },
          'Gulf Giants': { trades: [
            { type: 'lay', size: 50, price: 2, updatedAt: preMatchStart - 1000 },
            { type: 'lay', size: 5000, price: 2, updatedAt: preMatchStart + 1000 },
          ] },
        },
      },
      isToss: false,
    }))
    assert.match(preMatchExposureHtml, /<h3>Bookie Exposure odd wise<\/h3>/)
    assert.match(preMatchExposureHtml, /By Price Level/)
    assert.match(preMatchExposureHtml, /−€10\.15k/)
    assert.match(preMatchExposureHtml, /\+€10\.15k/)
    assert.doesNotMatch(preMatchExposureHtml, /Pre-match Bookie Exposure odd wise|Pre-match Price Level|Pre-match Ledger/)

    const tossIgnoresSessionsHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: fullLevelsSnap,
      isToss: true,
      activeSessions: ['6 Over Runs'],
      sessionTrades: sessionMarketTrades,
    }))
    assert.doesNotMatch(tossIgnoresSessionsHtml, /aria-label="Recorded market"/)

  } finally {
    await vite.close()
  }
})
