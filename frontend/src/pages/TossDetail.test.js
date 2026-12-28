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

    const detailHtml = renderToStaticMarkup(createElement(TossSnapshotDetails, { snap: comparison, role: 'admin', isEmbedded: true }))
    assert.match(detailHtml, /Market overview.*?Toss market signals.*?Toss Market Graphs/)
    const tossData = {
      ...comparison, matchId: 'toss-research', startTime: Date.now() + 90 * 60000,
      marketSignals: { bookieFavouriteOutcome: 'Beta', mostBettedTeam: 'Alpha', riskTeam: 'Alpha',
        supportConfidence: 60.42, trap: { level: 'high', reason: 'Sample trap reason' },
        prediction: { prediction: 'Beta', pattern: 'The Market Trap', reason: 'Test provider reasoning' } },
      trueMarketLoad: { team1: { totalSupport: 0, supportPercentage: 50 }, team2: { totalSupport: 0, supportPercentage: 50 } },
      supportMetrics: {team1: {support: 54.72, supportMoney: 123.45}},
      preMatchVolume: {team1: {total: 132.12}}, inPlayVolume: {team1: {total: 0}},
      syntheticSupport: { teamA: { averageOdds: 1.99, averageSize: 69.295, supportProduct: 137.89705 } },
      netSupport: { teamA: { netSupportValue: 242.93 } }, sentimentScore: { teamA: { sentimentScore: -15.98 } },
      bookmakerExposure: { team1: { netExposure: 188.34, backExposure: 222.59, layExposure: 34.25 } },
      threeMinPnl: {team1: 12.56, team2:null}, threeMinTotalBets:{team1:35, team2:65},
      threeMinVolume: {team1:{back:13,lay:7,total:20}},
    }
    for (const isEmbedded of [true,false]) {
      for (const role of ['admin','superadmin','user',undefined]) {
        const html = renderToStaticMarkup(createElement(TossSnapshotDetails, {snap:tossData, role, isEmbedded}))
        assert.match(html, /Predicted toss winner.*?Market overview/)
        assert.doesNotMatch(html, /Toss signals|True aggressive momentum|Fake order %|Momentum reversal|How the pick works|Momentum ·/)
        if (role !== 'admin' && role !== 'superadmin') {
          assert.doesNotMatch(html, /Toss market signals|Provider signals|Test provider reasoning|Signal reading/)
          continue
        }
        assert.match(html, /Toss market signals.*?Movement.*?Coverage.*?T1<small>120 min.*?T2<small>90 min.*?T3<small>60 min.*?T4<small>50 min.*?T5<small>40 min.*?T6<small>35 min.*?>Latest</)
        assert.match(html, /Team comparison.*?True market load.*?>0<.*?Synthetic support.*?137.9.*?Net support.*?242.93.*?Sentiment.*?-15.98.*?Net exposure.*?\+188.34.*?Trade levels/)
        assert.match(html, /Bookie favourite.*?Beta.*?Most betted team.*?Alpha.*?Risk team.*?Market trap.*?Sample trap reason.*?Support confidence.*?60.42%.*?Provider prediction.*?Beta.*?The Market Trap.*?Test provider reasoning/)
        assert.match(html, /Support money.*?123.45.*?Support %.*?54.72%.*?True market load %.*?50%.*?Average odds.*?1.99.*?Average size.*?69.3.*?Back exposure.*?222.59.*?Lay exposure.*?34.25.*?3-minute data.*?12.56.*?—/)
        assert.match(html, /Pre-match vs in-play.*?Pre-match volume.*?132.12.*?In-play volume.*?>0</)
        assert.doesNotMatch(html, />Match start<|>1st over<|>3rd over</)
      }
    }
    const endedHtml = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      role: 'admin', snap: { ...tossData, status: 'ended', actualWinner: 'Alpha' },
    }))
    assert.match(endedHtml, /Toss market signals.*?>Final</)
    assert.doesNotMatch(endedHtml, /Toss momentum signals|Saved pre-toss pick|Pre-toss replay/)
    const tossPlCells = html => Array.from(html.matchAll(/<small>Backers P\/L<\/small><strong class="([^"]*)">([^<]+)/g), match => [match[2], match[1]])
    assert.match(detailHtml, /Predicted toss winner/)
    assert.match(detailHtml, /Predicted toss winner.*?<h2>Beta<\/h2><small class="toss-pick-rule">Positive Backers P\/L<\/small>/)
    assert.deepEqual(tossPlCells(detailHtml), [['−€60.00', 'text-loss'], ['+€60.00', 'text-profit']])
    assert.match(detailHtml, /Matched Back\/Lay trades by odds/)
    assert.match(detailHtml, /match-pnl-rule-icon is-profit/)
    const { TossPredictionCard } = await vite.ssrLoadModule('/src/components/TossPrediction.jsx')
    const renderPick = (role, winnerName) => renderToStaticMarkup(createElement(TossPredictionCard, {
      role, snapshot: comparison, pick: { teams: comparison.teamNames, winnerName },
    }))
    for (const role of ['user', 'admin', 'superadmin']) {
      const manual = renderPick(role, 'Alpha')
      assert.match(manual, /<h2>Alpha<\/h2>.*Admin pick.*Load by betfair/)
      assert.doesNotMatch(manual, /match-pnl-rule-icon|toss-pick-rule|<h2>Beta<\/h2>/)
      assert.equal(manual.includes('Edit prediction'), role !== 'user')
    }
    assert.match(renderPick('admin', null), /<h2>Beta<\/h2>.*Edit prediction/)
    assert.doesNotMatch(renderPick('user', null), /Admin pick|Load by betfair|Edit prediction/)
    const ilt20 = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: { ...comparison, competitionName: 'Other' },
      matchInfo: { competitionName: 'International League T20' },
      isEmbedded: true,
    }))
    assert.match(ilt20, /Predicted toss winner.*?<h2>Beta<\/h2>.*?Positive Backers P\/L/)
    for (const [volume, team, rule] of [[300, 'Beta', 'Lower matched volume'], [300.01, 'Alpha', 'Over 75% of matched volume']]) {
      const snapshot = { ...comparison, competitionName: 'Womens One Day Internationals', teams: {
        Alpha: { totalMatched: volume }, Beta: { totalMatched: 100 },
      } }
      const html = renderToStaticMarkup(createElement(TossPredictionCard, { snapshot }))
      assert.ok(html.includes('<h2>' + team + '</h2><small class="toss-pick-rule">' + rule + '</small>'))
    }
    for (const [competitionName, team, rule] of [
      ['Twenty20 Big Bash', 'Alpha', 'Higher matched volume'],
      ['Womens One Day Internationals', 'Beta', 'Lower matched volume'],
    ]) {
      for (const isEmbedded of [false, true]) {
        const html = renderToStaticMarkup(createElement(TossSnapshotDetails, {
          snap: { ...comparison, competitionName }, isEmbedded,
        }))
        assert.ok(html.includes('<h2>' + team + '</h2><small class="toss-pick-rule">' + rule + '</small>'))
        assert.match(html, /Total matched<\/small><strong>€120\.00.*?Total matched<\/small><strong>€100\.00/)
        assert.doesNotMatch(html, /Positive Backers P\/L|match-pnl-rule-icon/)
      }
      const waiting = renderToStaticMarkup(createElement(TossPredictionCard, {
        snapshot: { ...comparison, competitionName, teams: {} },
      }))
      assert.match(waiting, /Waiting for a difference in matched volume/)
      assert.doesNotMatch(waiting, /Backers P\/L|toss-pick-rule/)
    }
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
    assert.match(standalone, /Rule-selected team.*?<h2>Brisbane Heat W<\/h2>.*?Positive Backers P\/L/)
    assert.match(standalone, /match-pnl-rule-icon is-profit/)
    assert.doesNotMatch(standalone, /Toss: Brisbane Heat W|toss-risk-pill|match-live-tag/)
    assert.match(standalone, /Backers P\/L/)
    assert.deepEqual(tossPlCells(standalone), [['−€263.61', 'text-loss'], ['+€301.15', 'text-profit']])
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
    assert.match(example, /Waiting for positive Backers P\/L/)
    assert.deepEqual(tossPlCells(example), [['Unavailable', 'text-text-muted'], ['Unavailable', 'text-text-muted']])
    assert.doesNotMatch(example, /Book P\/L stake basis/)
    assert.doesNotMatch(standalone, /bookie-exposure-strip|If Melbourne Renegades W wins|If Brisbane Heat W wins|Period data|Bookie P\/L|jeete|fayda|Takers ka/i)

    // Match and toss overviews preserve backend signs, including the fallback from trades.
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
    assert.doesNotMatch(matchOverviewHtml, /Toss signals/)
    assert.doesNotMatch(matchOverviewHtml, /Predicted winner|Prediction shows|Prediction fixture|match-v2-prediction/)
    assert.deepEqual(backersPnlCells(matchOverviewHtml), [['−€20.00', 'text-loss'], ['−€20.00', 'text-loss']])

    for (const isToss of [false, true]) {
      const overview = teams => renderToStaticMarkup(createElement(MarketWorkbench, {
        snapshot: { ...fullLevelsSnap, teams, inPlayPnl: { team1: 77, team2: -88 } }, isToss,
      }))
      const provider = overview({
        'Gulf Giants': { ...fullLevelsSnap.teams['Gulf Giants'], pnlIfWins: '1574915.532' },
        'Dubai Capitals': { ...fullLevelsSnap.teams['Dubai Capitals'], pnlIfWins: -49246.1885 },
      })
      assert.deepEqual(backersPnlCells(provider), [['−€49,246.19', 'text-loss'], ['+€1,574,915.53', 'text-profit']])
      const noTrades = overview({ 'Dubai Capitals': { pnlIfWins: 0 }, 'Gulf Giants': { pnlIfWins: -15.5 } })
      assert.deepEqual(backersPnlValues(noTrades), ['+€0.00', '−€15.50'])
      assert.doesNotMatch(noTrades, /Matched Back\/Lay trades by odds/)
      const partial = overview({ 'Dubai Capitals': { pnlIfWins: '  ' }, 'Gulf Giants': { pnlIfWins: 23 } })
      assert.deepEqual(backersPnlValues(partial), ['Unavailable', '+€23.00'])
    }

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
    assert.doesNotMatch(matchOverviewHtml, /Bookie Exposure odd wise|match-market-exposure|Dubai Capitals wins|Gulf Giants wins/)

    const { default: MatchDetail } = await vite.ssrLoadModule('/src/pages/MatchDetail.jsx')
    const { setMatchBundle } = await vite.ssrLoadModule('/src/socket.js')
    const { captureCricketPick } = await import('../../../server/shared/leaguePnlRules.mjs')
    const renderMatchDetail = (matchId, fields, crex = null, sport = 'cricket', role, matchCard) => {
      const cricket = { ...fullLevelsSnap, ...fields, matchId }
      if (sport === 'cricket' && !Object.hasOwn(cricket, 'firstCricketPrediction')) {
        cricket.firstCricketPrediction = captureCricketPick({ ...cricket, crex })
      }
      setMatchBundle(matchId, { cricket, crex })
      return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/${sport}/match/${matchId}`] },
        createElement(Routes, null,
          createElement(Route, { element: createElement(Outlet, { context: { authReady: true, isLoggedIn: true, isFreeMode: true, user: { role } } }) },
            createElement(Route, { path: `/${sport}/match/:matchId`, element: createElement(MatchDetail, { sport, matchCard }) })))))
    }
    const seed = {
      matchName: 'Bhutan v Maldives', totalMatched: 19636,
      matchLoad: { team1: { name: 'Bhutan', money: 17260, odds: 1.2 }, team2: { name: 'Maldives', money: 2376, odds: 1.66 } },
    }
    for (const sport of ['cricket', 'tennis']) {
      for (const card of [seed, null]) {
        const html = renderMatchDetail(`loading-${sport}-${Boolean(card)}`, { _seeded: true }, null, sport, 'admin', card)
        assert.match(html, /match-detail-back.*Loading market data.*match-market-progress/)
        if (card) assert.match(html, /Bhutan.*Maldives/)
        assert.doesNotMatch(html, /Match summary|Market load|Last back odds|19,636|Retry now|Predicted winner|Market overview/)
      }
    }
    const flowStart = Date.now() - 3600000
    const flowFields = {
      status: 'completed', actualWinner: 'Dubai Capitals', startTime: flowStart,
      preMatchVolume: { team1: { back: 10, lay: 20 }, team2: { back: 55, lay: 15 } },
      preMatchPnl: { team1: -30, team2: 20 },
    }
    const pending = renderMatchDetail('match-flow-replay', flowFields, null, 'cricket', 'admin')
    assert.match(pending, /Pre-match momentum signals.*?Loading pre-match history/)
    assert.doesNotMatch(pending, /Opposite of momentum pick|Match start winner|tf-pick/)
    const { PreMatchFlowPanel } = await vite.ssrLoadModule('/src/components/PreMatchFlowPanel.jsx')
    const { readPreMatchFlow } = await import('../../../server/utils/preMatchFlow.mjs')
    const closed = { ...flowFields, teamNames: ['Dubai Capitals', 'Gulf Giants'] }
    const flowPanel = history => renderToStaticMarkup(createElement(PreMatchFlowPanel, {
      reading: readPreMatchFlow(closed, Date.now(), history),
    }))
    const replay = flowPanel({preMatch: {stage: 'P0', start: flowStart, at: flowStart - 11000,
      teams: [{name:'Dubai Capitals', back:10, lay:20}, {name:'Gulf Giants', back:55, lay:15}]}})
    assert.match(replay, /Pre-match momentum signals.*Last 5 min.*Last 10 min.*Fake order %.*Momentum reversal.*P\/L vs momentum/)
    assert.match(replay, /Predicted match winner<\/div><strong>Gulf Giants<\/strong>.*Pre-match replay/)
    assert.ok(replay.includes(new Date(flowStart - 11000).toISOString()))
    assert.match(flowPanel({rows: []}), /No reliable pre-match data saved/)
    for (const role of ['user', undefined]) {
      const html = renderMatchDetail('match-flow-replay', flowFields, null, 'cricket', role)
      assert.match(html, /Predicted winner/)
      assert.doesNotMatch(html, /Opposite of momentum pick|Match start winner|Pre-match momentum signals|Predicted match winner|Fake order %|tf-pick/)
    }
    const tied = renderMatchDetail('match-flow-tied', {
      startTime: Date.now()+600000, serverTime: Date.now(), status:'upcoming',
      advancedMetrics: { team1: { back: 20, lay: 5 }, team2: { back: 20, lay: 5 } },
      marketSignals: { bookieFavouriteOutcome: 'Dubai Capitals' },
    }, null, 'cricket', 'admin')
    assert.doesNotMatch(tied, /Opposite of momentum pick|Match start winner|Bookmaker preference<\/small>/)
    for (const status of ['upcoming', 'live', 'completed']) {
      const laPazPick = renderMatchDetail(`la-paz-${status}`, {
        competitionName: 'La Paz Challenger 2026',
        teamNames: ['G Voelzke', 'F Arancibia'],
        status,
        preMatchPnl: { team1: 75, team2: -120 },
        inPlayPnl: { team1: -500, team2: 500 },
      }, null, 'tennis')
      assert.doesNotMatch(laPazPick, /Pre-match momentum signals/)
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
    const tennisMarket = {
      competitionName: 'La Paz Challenger 2026', teamNames: ['Player A', 'Player B'],
      teams: { 'Player A': { totalBet: 200 }, 'Player B': { totalBet: 75 } },
      inPlayPnl: { team1: -50, team2: 100 },
      marketSignals: { prediction: { prediction: 'Player B' }, bookieFavouriteOutcome: 'Player B' },
      trueMarketLoad: { team1: {totalSupport: 30}, team2: {totalSupport: 70} },
      netSupport: { teamA: {netSupportValue: 35}, teamB: {netSupportValue: 65} },
      runners: [{ name: 'Player B', back: 1.6 }, { name: 'Player A', back: 2.6 }],
    }
    const assertNoMarketForecast = html => assert.doesNotMatch(html, /Market pick|Final market lean|Combined Score|of support since|How it works/)
    for (const status of ['live','completed']) {
      for (const role of ['admin','superadmin','user',undefined]) {
        const html = renderMatchDetail('tennis-signals', { ...tennisMarket, status }, null, 'tennis', role)
        assert.match(html, /Predicted winner.*?<h2>Player A<\/h2>.*?Market overview.*?Period data.*?Market signals.*?aria-expanded="true".*?Signal details.*?Player comparison/)
        assert.ok(html.indexOf('Market signals') > html.lastIndexOf('match market graphs'))
        assertNoMarketForecast(html)
        assert.doesNotMatch(html, /Market checkpoint|Pre-match reading|Provider pick|Provider signals|Player at risk/)
        if (role === 'admin' || role === 'superadmin') {
          assert.match(html, /Bookmaker preference<\/small><strong>Player B/)
          assert.match(html, /Signal details.*?Movement.*?Coverage.*?Signal reading.*?>T1<.*?>Match start<.*?Player comparison/)
        } else {
          assert.doesNotMatch(html, /Bookmaker preference|Signal reading|Provider pick|Market signals.*?(Movement|Coverage)/)
        }
      }
    }
    const start = Date.parse('2026-12-24T13:00:00Z')
    const moves = (teamNames) => ({
      startTime: start, serverTime: start + 1000,
      teams: Object.fromEntries(teamNames.map((name, i) => [name, { trades: [
        { price: i ? 1.9 : 2, size: i ? 10000 : 25000, updatedAt: start - 3000, type: 'back' },
        { price: i ? 2.5 : 1.65, size: i ? 15000 : 50000, updatedAt: start - 1000, type: 'lay' },
        { price: i ? 1.2 : 6, size: 200, updatedAt: start, type: 'back' },
      ] }])),
    })
    const pnl = { preMatchPnl: { team1: 10, team2: -5 }, inPlayPnl: { team1: -85, team2: 70 } }
    const cantPredict = /Predicted winner<\/small><p>[^<]+<\/p>/
    const gradeB = {
      competitionName: 'International Twenty20 Matches Grade B', teamNames: ['Thailand', 'Philippines'],
      matchId: '36458656', startTime: 1797906600000, status:'completed', inPlay:false,
      preMatchPnl:{team1:-9.6487,team2:60.4738}, inPlayPnl:{team1:-48.8986,team2:168.8938},
    }
    const assertNoOutcome = html => assert.doesNotMatch(html, /Post-match rule pick|Match winner|won by|SportsTak|🏆/i)
    const gradeBFinal = renderMatchDetail(gradeB.matchId, gradeB)
    assertNoOutcome(gradeBFinal)
    assert.match(gradeBFinal, /Predicted winner.*?<h2>Thailand<\/h2>/)
    assert.doesNotMatch(gradeBFinal, /Market research/)
    const { SignalPanel } = await vite.ssrLoadModule('/src/components/MarketResearch.jsx')
    const { marketReading, tossReading } = await vite.ssrLoadModule('/../server/shared/cricketResearch.mjs')
    const at = tossData.startTime - 35 * 60000
    const t6 = { ...tossReading(tossData, at), stage: 'T6', start: tossData.startTime }
    const tossPanel = renderToStaticMarkup(createElement(SignalPanel, {
      row: marketReading(comparison, at + 50000), canResearch: true, toss: true, period: 'T6',
      history: {rows:[t6]}, ended: true, startTime: tossData.startTime,
    }))
    assert.match(tossPanel, /aria-selected="true"[^>]*>T6<small>35 min.*?>Final<.*?35 min before match.*?Test provider reasoning/)
    assert.match(tossPanel, /Support %.*?54.72%.*?3-minute data.*?12.56.*?Pre-match volume.*?132.12/)
    assert.doesNotMatch(tossPanel, /Match start|First live sample/)
    const teamNames = ['Sydney Sixers', 'Brisbane Heat']
    const current = marketReading({ ...moves(teamNames), teamNames,
      trueMarketLoad: { team1: { totalSupport: 888888 }, team2: { totalSupport: 999999 } },
    }, start + 1000)
    const before = { start, at: start - 59000, stage: 'T5', teams: current.teams.map(t => ({ ...t, trades: t.trades.slice(0, 2) })),
      trueMarketLoad: { team1: { totalSupport: 1940751.83 }, team2: { totalSupport: 307551.27 } },
      bookmakerExposure: { team1: { netExposure: 23591.41 }, team2: { netExposure: 23375.21 } } }
    const firstLive = { ...current, stage: 'T6', at: start + 500,
      signals: { mostBettedTeam: teamNames[0], bookieFavouriteOutcome: teamNames[1], riskTeam: teamNames[0],
        prediction: { prediction: teamNames[0] }, supportConfidence: 1.83, trap: { level: 'none' } },
      trueMarketLoad: { team1: { totalSupport: 444444 }, team2: { totalSupport: 555555 } } }
    const readings = { rows: [before, { ...before, stage: 'T4', at: start - 300000 }, firstLive] }
    const panel = props => renderToStaticMarkup(createElement(SignalPanel, {
      row: current, startTime: start, history: readings, canResearch: true, period: 'pre', ...props,
    }))
    const tabs = html => Array.from(html.matchAll(/role="tab"[^>]*>([^<]+)</g), m => m[1])
    assert.deepEqual(tabs(panel()), ['Pre-match', 'T1', 'T2', 'T3', 'T4', 'T5', 'Match start', '1st over', '3rd over', 'Latest'])
    assert.match(panel(), /aria-selected="true"[^>]*>Pre-match<.*?T5 · 1 min before.*?Team comparison.*?19,40,751.83.*?3,07,551.27.*?Net exposure.*?\+23,591.41.*?Trade levels/)
    assert.doesNotMatch(panel(), /Market checkpoint|Pre-match reading|8,88,888|9,99,999/)
    assert.match(panel(), /disabled=""[^>]*>T1</)
    const liveReading = panel({ period: 'T6' })
    assert.match(liveReading, /aria-selected="true"[^>]*>Match start<.*?First live sample.*?Team comparison.*?4,44,444.*?5,55,555/)
    assert.doesNotMatch(liveReading, /Crowd and bookmaker disagree|Provider pick|Bookmaker preference|Most bets|Risk team|Support confidence|Market trap/)
    for (const [stage, label] of [['T7', '1st over'], ['T8', '3rd over']]) {
      const html = panel({ period: stage, history: { rows: [{ ...firstLive, stage }] } })
      assert.equal(html.match(/aria-selected="true"[^>]*>([^<]+)</)[1], label)
      assert.match(html, /4,44,444.*?5,55,555/)
    }
    assert.match(panel({ period: 'T4' }), /aria-selected="true"[^>]*>T4<.*?5 min before.*?19,40,751.83/)
    assert.match(panel({ period: 'latest' }), /aria-selected="true"[^>]*>Latest<.*?3 \/ 8 saved.*?8,88,888.*?9,99,999/)
    assert.match(panel({ period: 'T7', ended: true }), /aria-selected="true"[^>]*>Final<.*?8,88,888/)
    assert.match(panel({ history: { ...readings, preMatch: { ...before, stage: 'P0', at: start - 100 } } }), /Pre-match close/)
    assert.match(panel({ history: { rows: [] } }), /Estimated from recorded pre-match.*?True market load.*?—.*?Synthetic support/)
    assert.deepEqual(tabs(panel({ tennis: true })), ['T1', 'T2', 'T3', 'T4', 'T5', 'Match start', 'Latest'])
    assert.doesNotMatch(panel({ canResearch: false, period: 'T5' }), /Signal reading|19,40,751.83/)
    for (const [id, competitionName, teamNames, preMatchPnl, winner] of [
      ['36460818', 'Vijay Hazare Trophy', ['Mumbai', 'Hyderabad Cc'], { team1: -1168.7962, team2: 4304.7125 }, 'Mumbai'],
      ['36465935', 'D3 Trophy T20', ['Walton', 'Fortune'], { team1: -22.6792, team2: 13.9662 }, 'Fortune'],
    ]) {
      for (const status of ['upcoming', 'live', 'ended']) {
        // Both the lower sentiment and the bookmaker point away from the league pick.
        const bookmaker = teamNames.find(name => name !== winner)
        const score = name => ({ sentimentScore: name === bookmaker ? -128598.87 : 17175815.82 })
        const render = role => renderMatchDetail(id, { competitionName, teamNames, preMatchPnl, status,
          marketSignals: { bookieFavouriteOutcome: bookmaker },
          sentimentScore: { teamA: score(teamNames[0]), teamB: score(teamNames[1]) },
        }, null, 'cricket', role)
        for (const role of ['admin', 'superadmin', 'user', undefined]) {
          const html = render(role)
          assert.ok(html.includes('Predicted winner</small><h2>' + winner + '</h2>'))
          assert.match(html, /cr-session-retry/)
          if (role === 'admin' || role === 'superadmin') {
            assert.match(html, /aria-label="Market research".*?Market signals.*?aria-expanded="true".*?Signal details.*?Movement.*?Coverage.*?Signal reading.*?aria-selected="true"[^>]*>(Latest|Final)<.*?Team comparison/)
            assert.doesNotMatch(html, /Market checkpoint|Pre-match reading/)
            assertNoMarketForecast(html)
            const card = html.match(/<section class="match-v2-prediction[^]*?<\/section>/)[0]
            assert.doesNotMatch(card, /Bookmaker preference|Opposite of momentum pick|Match start winner|<time/)
          } else {
            assert.doesNotMatch(html, /Bookmaker preference|Market research|Market signals|Provider pre-match &amp; in-play readings/)
          }
        }
      }
    }
    const pendingAdmin = renderMatchDetail('waiting', {
      competitionName: 'WBBL', status: 'upcoming', inPlay: false, startTime: Date.now() + 3600000, serverTime: Date.now(),
      marketSignals: { bookieFavouriteOutcome: 'Gulf Giants' },
      sentimentScore: { teamA: { sentimentScore: 1 }, teamB: { sentimentScore: 2 } },
    }, null, 'cricket', 'admin')
    assert.match(pendingAdmin, /Waiting for live play/)
    assert.doesNotMatch(pendingAdmin, /Opposite of momentum pick|Match start winner|match-v2-secondary/)
    assert.match(pendingAdmin, /Momentum · Predicted match winner<\/div><strong>Dubai Capitals<\/strong>/)
    const otherSide = renderMatchDetail('opposite-second', {
      status: 'upcoming', startTime: Date.now() + 3600000, serverTime: Date.now(),
      advancedMetrics: { team1: { back: 5, lay: 20 }, team2: { back: 80, lay: 5 } },
    }, null, 'cricket', 'superadmin')
    assert.doesNotMatch(otherSide, /Opposite of momentum pick|Match start winner|match-v2-secondary/)
    assert.match(otherSide, /Momentum · Predicted match winner<\/div><strong>Gulf Giants<\/strong>/)
    assert.doesNotMatch(zeroPreMatchLaPaz, /Bookmaker preference/)
    const indiaT20 = {
      teamNames: ['India', 'Sri Lanka'], competitionName: 'International Twenty20 Matches',
      status: 'live', inPlay: true, aiPrediction: { winner: 'Sri Lanka' },
      preMatchPnl: { team1: -24848.9823, team2: 102041.809 },
      inPlayPnl: { team1: 4068.7885, team2: 8.931 },
    }
    const finalScorecard = {
      status: 'completed', statusText: 'IND Won by 5 wickets', odds: { back: 0, lay: 0 },
      scorecard: {
        status: 'completed', matchResult: 'Match Ended', statusEquation: 'India won by 5 wickets 🏆',
        team1: {name:'India', shortName:'IND', score:'169-5 16.3'},
        team2: {name:'Sri Lanka', shortName:'SL', score:'168-8 20.0'},
      },
    }
    const missed = renderMatchDetail('missed', { ...indiaT20, firstCricketPrediction:null })
    assert.match(missed, /Predicted winner.*?<h2>India<\/h2>/)
    assertNoOutcome(missed)
    const indiaFinal = renderMatchDetail('india-t20-complete', indiaT20, finalScorecard)
    assert.match(indiaFinal, /Final scorecard.*?is-completed.*?Predicted winner.*?<h2>India<\/h2>/)
    assert.doesNotMatch(indiaFinal, /Calculated from saved pre-match and in-play P&amp;L/)
    assertNoOutcome(indiaFinal)
    assert.doesNotMatch(indiaFinal, /match-live-tag|crex-market-rate/)
    const indiaLive = renderMatchDetail('india-t20-live', indiaT20, { status:'live', statusText:'India won the toss' })
    assert.match(indiaLive, /match-live-tag.*?Predicted winner.*?<h2>India<\/h2>/)
    for (const firstTeamWins of [true, false]) {
      const matchId = 't20-lock-' + firstTeamWins
      const opening = firstTeamWins ? indiaT20 : {
        ...indiaT20, preMatchPnl:{team1:500,team2:-900}, inPlayPnl:{team1:400,team2:-200},
      }
      const firstCricketPrediction = captureCricketPick({ ...opening, matchId })
      const html = renderMatchDetail(matchId, { ...indiaT20, firstCricketPrediction }, finalScorecard)
      assertNoOutcome(html)
      const card = html.match(/<section class="match-v2-prediction[^]*?<\/section>/)[0]
      const name = firstTeamWins ? 'India' : 'Sri Lanka'
      assert.equal(card.replace(/<[^>]+>/g, '').trim(), 'Predicted winner' + name)
    }
    const { CrexLiveTab } = await vite.ssrLoadModule('/src/components/CrexLiveSection.jsx')
    const commentary = renderToStaticMarkup(createElement(CrexLiveTab, { crexData: {
      ...finalScorecard, runningBall: { outcomeText: 'India won by 5 wickets' },
      ballFeeds: [{ commentary: 'India <b>won</b> by 5 wickets' }, { commentary: 'Cover drive', runs: '4' }],
    } }))
    assertNoOutcome(commentary)
    assert.match(commentary, /Cover drive/)
    assert.doesNotMatch(commentary, /Live Market Rates|Live Commentary/)
    const silver = {
      competitionName: 'Pakistan National T20 Cup Silver', teamNames: ['Larkana Bulls', 'Islamabad Leopards'],
      preMatchPnl: { team1: 282.28, team2: -126.6829 }, inPlayPnl: { team1: 321.2235, team2: -139.9687 },
    }
    const silverLive = renderMatchDetail('silver-live', { ...silver, status: 'live' })
    assert.match(silverLive, /Predicted winner.*?<h2>Islamabad Leopards<\/h2>/)
    assert.match(renderMatchDetail('silver-closed', { ...silver, status: 'completed' }), /Predicted winner.*?<h2>Islamabad Leopards<\/h2>/)
    const bbl = {
      competitionName: 'Twenty20 Big Bash', teamNames: ['Sydney Sixers', 'Melbourne Renegades'],
      preMatchPnl: { team1: -56831.5313, team2: 95713.0574 }, inPlayPnl: { team1: -363256.431, team2: 677530.0499 },
    }
    assert.match(renderMatchDetail('bbl-closed', { ...bbl, status: 'completed' }), /Predicted winner.*?<h2>Melbourne Renegades<\/h2>/)
    assert.match(renderMatchDetail('bbl-live-diff', { ...bbl, status: 'live' }),
      /Predicted winner.*?<h2>Melbourne Renegades<\/h2>/)
    const oman = {
      competitionName:'Oman D20', teamNames:['Majees Titan','Royal Oman Stallions'],
      preMatchPnl:{team1:-473652.6304,team2:473652.132}, inPlayPnl:{team1:-473368.264,team2:473312.561},
    }
    for (const status of ['live','completed']) {
      const html = renderMatchDetail('oman-tie-' + status, { ...oman, status })
      const card = html.match(/<section class="match-v2-prediction is-cricket"[^]*?<\/section>/)[0]
      assert.match(card, /Predicted winner<\/small><h2>Majees Titan<\/h2>.*?class="match-v2-tie"[^>]*>Tie possible<\/span>/)
      assert.doesNotMatch(card, /<svg/)
      assert.equal(card.split('Tie possible').length, 2)
      assertNoOutcome(html)
      const wideGap = renderMatchDetail('oman-gap-' + status, { ...oman, status,
        preMatchPnl:{team1:-1000,team2:2000}, inPlayPnl:{team1:-999,team2:1998},
      })
      assert.match(wideGap, /Predicted winner.*?<h2>Majees Titan<\/h2>/)
      assert.doesNotMatch(wideGap, /Tie possible/)
    }
    assert.doesNotMatch(indiaLive, /Tie possible/)
    assert.doesNotMatch(zeroPreMatchLaPaz, /Tie possible/)
    const pre = renderMatchDetail('pre-lay-pick', {
      status: 'upcoming', preMatchVolume: { team1: {back: 5, lay: 80}, team2: {back: 60, lay: 25} },
    })
    assert.match(pre, cantPredict)
    assert.match(pre, /Waiting for live play/)
    assert.doesNotMatch(pre, /Prediction fixture|Lower pre-match Lay/)
    for (const [index, competitionName] of [
      'Oman D20 League 2026',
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
      assert.match(live, /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
      assert.match(renderMatchDetail('ended-' + index, { competitionName, status: 'completed', ...pnl }),
        /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    }
    const wbblPick = renderMatchDetail('wbbl-pick', { competitionName: 'WBBL', status: 'live', ...pnl })
    assert.match(wbblPick, /Predicted winner.*?<h2>Dubai Capitals<\/h2>/)
    assert.doesNotMatch(renderMatchDetail('bbl-single', { competitionName: 'BBL', status: 'live', ...pnl }), /Small sample/)
    for (const [competitionName, side, winner] of [
      ['WBBL', 'Lower', 'Dubai Capitals'], ['ILT20', 'Higher', 'Gulf Giants'],
    ]) {
      for (const [team1, team2, sign] of [[-1200, -300, 'negative'], [100, 600, 'positive']]) {
        const html = renderMatchDetail(competitionName + sign, {
          competitionName, status: 'live', preMatchPnl: pnl.preMatchPnl, inPlayPnl: { team1, team2 },
        })
        assert.ok(html.includes('<h2>' + winner + '</h2>'))
        assert.ok(!html.includes('Both ' + sign + ' · ' + side + ' in-play P&amp;L'))
        assert.doesNotMatch(html, /historical wins/)
      }
    }
    assert.match(renderMatchDetail('tied', { competitionName: 'South Africa T20 Challenge', status: 'live', ...pnl }), /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    assert.match(renderMatchDetail('lowercase-live-pick', { status: 'suspended', inplay: true, ...pnl }), /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    assert.match(renderMatchDetail('crex-live-pick', { inPlay: false, ...pnl }, {status:'live'}), /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    for (const status of ['upcoming','cancelled','abandoned','no result']) {
      assert.match(renderMatchDetail('no-pick-'+status, { ...pnl, status, inPlay: false }), cantPredict)
    }
    for (const status of ['completed','ended','verified','closed','pending']) {
      const review = renderMatchDetail('review-'+status, { ...pnl, status, inPlay: false })
      assert.match(review, /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
      assertNoOutcome(review)
    }
    assert.match(renderMatchDetail('crex-completed', { ...pnl, status:'live', inPlay:true }, { status:'completed' }),
      /Predicted winner.*?<h2>Gulf Giants<\/h2>/)
    for (const status of ['cancelled','abandoned']) {
      assert.match(renderMatchDetail('crex-'+status, { ...pnl, status:'live', inPlay:true }, { status }), cantPredict)
    }
    assert.match(renderMatchDetail('missing-pre', { ...pnl, status:'live', preMatchPnl:null,
      inPlayPnl:{team1:-100,team2:-150} }), /Waiting for both pre-match P&amp;Ls/)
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
    assert.deepEqual(backersPnlValues(matchWithDrawTrades), ['+€999.00', '+€440.00', '−€500.00'])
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

    // Trades on both sides of kickoff should still populate the overview and period data.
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
    assert.deepEqual(backersPnlValues(preMatchExposureHtml), ['−€10,150.00', '+€10,150.00'])
    assert.match(preMatchExposureHtml, /Period data/)
    assert.doesNotMatch(preMatchExposureHtml, /Bookie Exposure odd wise|By Price Level|Est\. @ Current Odds|match-counterparty-table/)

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
