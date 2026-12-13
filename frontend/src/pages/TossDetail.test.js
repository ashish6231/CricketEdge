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
    assert.doesNotMatch(detailHtml, /toss-rule-prediction|Rule-selected team|Predicted toss winner|match-top-overview/)
    assert.match(detailHtml, /Toss Load/)
    assert.match(detailHtml, /toss-load-radar/)
    assert.match(detailHtml, /Heavy Load Follow/)
    assert.match(detailHtml, /Flat Rate — Load Lean: Alpha/)
    assert.match(detailHtml, /Coin-Toss Risk \(62%\)/)
    assert.match(detailHtml, /Full Toss Load Score/)
    assert.match(detailHtml, /toss-load-toggle-bar" aria-expanded="false"/)
    assert.doesNotMatch(detailHtml, /toss-load-signal-chips|match-flip-meter"/)
    assert.deepEqual(tossPlCells(detailHtml), [['−€60.00', 'text-loss'], ['+€60.00', 'text-profit']])
    assert.match(detailHtml, /Matched Back\/Lay trades by odds/)
    const ilt20 = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: { ...comparison, competitionName: 'Other' },
      matchInfo: { competitionName: 'International League T20' },
      isEmbedded: true,
    }))
    assert.doesNotMatch(ilt20, /toss-rule-prediction|Rule-selected team|Predicted toss winner/)
    assert.match(ilt20, /ILT20 Lesser-Matched/)
    assert.match(ilt20, /Flat Rate — Load Lean: Beta/)
    const bblPending = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: { ...comparison, competitionName: 'Twenty20 Big Bash League' },
      isEmbedded: true,
    }))
    assert.doesNotMatch(bblPending, /toss-rule-prediction|Prediction shows|Rule-selected team|Predicted toss winner/)
    assert.match(bblPending, /BBL Load &amp; Profit/)
    const bblPick = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        ...comparison,
        competitionName: 'Twenty20 Big Bash',
        deepMetrics: { totals: { team1: 4000, team2: 1200 } },
        teams: {
          Alpha: { trades: [{ type: 'lay', price: 2, size: 100, updatedAt: 10 }, { type: 'back', price: 2, size: 20, updatedAt: 11 }] },
          Beta: comparison.teams.Beta,
        },
      },
      isEmbedded: true,
    }))
    assert.doesNotMatch(bblPick, /toss-rule-prediction|Rule-selected team|Predicted toss winner/)
    assert.match(bblPick, /BBL Load &amp; Profit/)
    const unoffTossHtml = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: { ...comparison, competitionName: 'Unofficial International Matches' },
      isEmbedded: true,
    }))
    assert.deepEqual(tossPlCells(unoffTossHtml), [['−€60.00', 'text-loss'], ['+€60.00', 'text-profit']])
    assert.doesNotMatch(unoffTossHtml, /toss-rule-prediction|Rule-selected team|Predicted toss winner/)
    assert.match(unoffTossHtml, /ODI Profit &amp; Counter/)
    assert.match(unoffTossHtml, /Flat Rate — Load Lean: Beta/)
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
    assert.doesNotMatch(standalone, /Rule-selected team|Predicted toss winner|toss-rule-prediction|match-pnl-rule-icon/)
    assert.match(standalone, /toss-load-radar/)
    assert.match(standalone, /Toss: Brisbane Heat W/)
    assert.match(standalone, /Backers P\/L/)
    assert.deepEqual(tossPlCells(standalone), [['−€120.00', 'text-loss'], ['+€40.00', 'text-profit']])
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
    assert.doesNotMatch(example, /Prediction shows when Backers P\/L updates|Rule-selected team|Predicted toss winner|toss-rule-prediction/)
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
    assert.doesNotMatch(matchOverviewHtml, /Live Rate Aur Flip Guide|Flip Hoga Ya Wapas Bounce\?|match-flip-meter-panel|match-flip-radar|Data Level:/)
    assert.doesNotMatch(matchOverviewHtml, /Predicted winner|Prediction shows|Prediction fixture|match-v2-prediction/)
    assert.deepEqual(backersPnlCells(matchOverviewHtml), [['−€20.00', 'text-loss'], ['−€20.00', 'text-loss']])

    const stakeSnapshot = {
      ...fullLevelsSnap, advancedMetrics: {
        team1: { back: 571300, lay: 610800 },
        team2: { back: 100, lay: 0 },
      }
    }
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
    const profitPick = renderMatchDetail('profit-pick', { status: 'live', inPlayPnl: { team1: -85, team2: 70 } })
    assert.match(profitPick, /class="match-top-overview".*?class="match-v2-prediction".*?class="match-top-load"/)
    assert.match(profitPick, /Predicted winner.*?aria-label="Profit rule".*?<h2>Gulf Giants<\/h2>/)
    assert.doesNotMatch(profitPick, /Prediction fixture/)
    const omanPick = renderMatchDetail('oman-profit-pick', {
      competitionName: 'Oman D20 League 2026', status: 'live', inPlayPnl: { team1: -85, team2: 70 },
    })
    assert.match(omanPick, /Predicted winner.*?aria-label="Profit rule".*?<h2>Gulf Giants<\/h2>/)
    for (const [index, competitionName] of [
      'Oman D20 League 2026',
      'Syed Mushtaq Ali Trophy Elite 2026',
      'Syed Mushtaq Ali Trophy',
      'Unofficial International Matches',
      'Twenty20 Big Bash',
      'Big Bash League',
    ].entries()) {
      const endedProfitPick = renderMatchDetail('ended-profit-pick-' + index, {
        competitionName,
        status: 'completed',
        inPlay: false,
        inPlayPnl: { team1: -85, team2: 70 },
        aiPrediction: { winnerName: 'Dubai Capitals', winner: 'Dubai Capitals', ruleDirection: 'loss' },
      })
      assert.match(endedProfitPick, /Predicted winner.*?aria-label="Profit rule".*?<h2>Gulf Giants<\/h2>/)
    }
    const completedWomenA = renderMatchDetail('36395224', {
      teamNames: ['India A W', 'England A W'],
      competitionName: 'Unofficial International Matches',
      status: 'completed',
      inPlay: false,
      inPlayPnl: { team1: 2562.69, team2: -6658.01 },
      aiPrediction: { winnerName: 'England A W', ruleDirection: 'loss' },
    })
    assert.match(completedWomenA, /Predicted winner.*?aria-label="Profit rule".*?<h2>India A W<\/h2>/)
    const lossPick = renderMatchDetail('loss-pick', { competitionName: 'WBBL', status: 'live', inPlayPnl: { team1: -85, team2: 70 } })
    assert.match(lossPick, /Predicted winner.*?aria-label="Loss rule".*?<h2>Dubai Capitals<\/h2>/)
    const cantPredict = /Predicted winner.*?<p>Can&#x27;t predict<\/p>/
    assert.match(renderMatchDetail('pending-pick', {
      status: 'upcoming', startTime: Date.now() - 60000, inPlayPnl: { team1: -85, team2: 70 },
    }), cantPredict)
    assert.match(renderMatchDetail('live-without-pick', { status: 'live' }), cantPredict)
    for (const [key, fields, crex] of [
      ['lowercase-live-pick', { status: 'suspended', inplay: true }],
      ['crex-live-pick', { status: 'upcoming', inPlay: false }, { status: 'live' }],
      ['completed-pick', { status: 'completed', inPlay: false }],
      ['ended-pick', { status: 'ended', inPlay: false }],
      ['verified-pick', { status: 'verified', inPlay: false }],
      ['closed-pick', { status: 'closed', inPlay: false }],
      ['live-with-completed-crex', { status: 'live', inPlay: true }, { status: 'completed' }],
    ]) {
      assert.match(renderMatchDetail(key, {
        ...fields, inPlayPnl: { team1: -85, team2: 70 },
      }, crex), /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    }
    assert.match(renderMatchDetail('completed-loss-pick', {
      competitionName: 'WBBL', status: 'completed', inPlay: false, inPlayPnl: { team1: -85, team2: 70 },
    }), /Predicted winner.*?<h2>Dubai Capitals<\/h2>/)
    assert.match(renderMatchDetail('completed-without-pl', { status: 'completed' }), cantPredict)
    assert.match(renderMatchDetail('completed-with-partial-pl', {
      status: 'completed', inPlayPnl: { team1: -85 },
    }), cantPredict)
    assert.match(renderMatchDetail('equal-live-pl', { status: 'live', inPlayPnl: { team1: 50, team2: 50 } }), cantPredict)
    assert.match(renderMatchDetail('crex-cancelled', {
      status: 'live', inPlay: true, inPlayPnl: { team1: -85, team2: 70 },
    }, { status: 'cancelled', scorecard: { status: 'cancelled' } }), cantPredict)
    assert.match(renderMatchDetail('cancelled-pick', { status: 'cancelled' }), cantPredict)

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
          'Dubai Capitals': {
            trades: [
              { type: 'back', size: 100, price: 2 }, { type: 'lay', size: 100, price: 2 }, { type: 'back', size: 100, price: 2.5 },
            ]
          },
          'Gulf Giants': { trades: [{ type: 'lay', size: 200, price: 2.2 }] },
          'The Draw': { trades: [{ type: 'back', size: 100, price: 5 }] },
        },
        runners: [
          { runnerName: 'Dubai Capitals', back: 1.9, backSize: 10000 },
          { runnerName: 'Gulf Giants', lay: 2.4, laySize: 10000 },
        ],
      },
    }))
    assert.deepEqual(backersPnlValues(matchWithDrawTrades), ['−€250.00', '+€440.00', '−€500.00'])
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
          'Dubai Capitals': {
            trades: [
              { type: 'back', size: 100, price: 2, updatedAt: preMatchStart - 1000 },
              { type: 'back', size: 5000, price: 2, updatedAt: preMatchStart + 1000 },
            ]
          },
          'Gulf Giants': {
            trades: [
              { type: 'lay', size: 50, price: 2, updatedAt: preMatchStart - 1000 },
              { type: 'lay', size: 5000, price: 2, updatedAt: preMatchStart + 1000 },
            ]
          },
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
    assert.match(tossIgnoresSessionsHtml, /toss-load-radar/)
    assert.doesNotMatch(tossIgnoresSessionsHtml, /aria-label="Recorded market"/)
    assert.doesNotMatch(tossIgnoresSessionsHtml, /Flip Hoga Ya Wapas Bounce\?/)

  } finally {
    await vite.close()
  }
})
