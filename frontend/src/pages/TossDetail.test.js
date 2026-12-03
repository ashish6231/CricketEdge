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

test('Toss uses Match-style P/L predictor and shows Total PL without outcome exposure strip while MatchDetail keeps Bookie P/L, Period data, and Bookie vs Takers', async (t) => {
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
    assert.match(detailHtml, /Total PL/)
    assert.match(detailHtml, /Prediction shows when Total PL updates/)
    assert.match(detailHtml, /match-pnl-rule-icon is-loss/)
    assert.doesNotMatch(detailHtml, /bookie-exposure-strip|bookie-exposure-card|bookie-exposure-embedded|If Alpha wins|If Beta wins|0% Comm|2% Comm|Period data|Bookie P\/L|Takers ka|jeete|fayda|Toss Prediction Algorithm/i)
    assert.match(detailHtml, /Betfair Market Graphs/)
    assert.match(detailHtml, /Toss Market Graphs/)
    assert.match(detailHtml, /Price, Exchange Available and Traded/)

    const standalone = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        teamNames: ['Melbourne Renegades W', 'Brisbane Heat W'],
        competitionName: 'WBBL',
        totalMatched: 1685.17,
        deepMetrics: { totals: { team1: 5678, team2: 1234 } },
        inPlayPnl: { team1: -263.61, team2: 301.15 },
        teams: {
          'Melbourne Renegades W': { pnlIfWins: -263.61, trades: [] },
          'Brisbane Heat W': { pnlIfWins: 301.15, trades: [] },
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
    assert.match(standalone, /Predicted toss winner/)
    assert.doesNotMatch(standalone, /match-pnl-rule-icon/)
    assert.match(standalone, /<h2>Melbourne Renegades W<\/h2>/)
    assert.match(standalone, /Total PL/)
    assert.match(standalone, /−€263\.61/)
    assert.match(standalone, /\+€301\.15/)
    assert.match(standalone, /match-detail-toolbar/)
    assert.match(standalone, /5,678\.00/)
    assert.match(standalone, /1,234\.00/)
    assert.doesNotMatch(standalone, /bookie-exposure-strip|If Melbourne Renegades W wins|If Brisbane Heat W wins|Period data|Bookie P\/L|jeete|fayda|Takers ka/i)

    const ilt20LesserMatched = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        teamNames: ['MI Emirates', 'Desert Vipers'],
        competitionName: 'Other',
        deepMetrics: { totals: { team1: 5000, team2: 1200 } },
        teams: {
          'MI Emirates': { pnlIfWins: 420.5, trades: [{ type: 'back', price: 2, size: 964.29, updatedAt: 10 }] },
          'Desert Vipers': { pnlIfWins: -180.25, trades: [{ type: 'back', price: 2, size: 653.38, updatedAt: 10 }] },
        },
      },
      matchInfo: { competitionName: 'International League T20' },
      isEmbedded: true,
    }))
    assert.doesNotMatch(ilt20LesserMatched, /match-pnl-rule-icon/)
    assert.match(ilt20LesserMatched, /<h2>Desert Vipers<\/h2>/)

    const ilt20DominantProfit = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        teamNames: ['Abu Dhabi Knight Riders', 'MI Emirates'],
        competitionName: 'International League T20',
        teams: {
          'Abu Dhabi Knight Riders': { pnlIfWins: 110.91, trades: [{ type: 'back', price: 2, size: 944.53, updatedAt: 10 }] },
          'MI Emirates': { pnlIfWins: -93.55, trades: [{ type: 'back', price: 2, size: 81.42, updatedAt: 10 }] },
        },
      },
      isEmbedded: true,
    }))
    assert.match(ilt20DominantProfit, /match-pnl-rule-icon is-profit/)
    assert.match(ilt20DominantProfit, /<h2>Abu Dhabi Knight Riders<\/h2>/)

    const t20iLoad = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        teamNames: ['Australia', 'England'],
        competitionName: 'International Twenty20 Matches',
        deepMetrics: { totals: { team1: 1200, team2: 5400 } },
        teams: {
          Australia: { pnlIfWins: 550, trades: [] },
          England: { pnlIfWins: -510, trades: [] },
        },
      },
      isEmbedded: true,
    }))
    assert.doesNotMatch(t20iLoad, /match-pnl-rule-icon/)
    assert.match(t20iLoad, /<h2>England<\/h2>/)

    const t20iPendingLoad = renderToStaticMarkup(createElement(TossSnapshotDetails, {
      snap: {
        teamNames: ['Australia', 'England'],
        competitionName: 'International Twenty20 Matches',
        teams: {
          Australia: { pnlIfWins: 550, trades: [] },
          England: { pnlIfWins: -510, trades: [] },
        },
      },
      isEmbedded: true,
    }))
    assert.match(t20iPendingLoad, /Prediction shows when Toss Load updates/)
    assert.doesNotMatch(t20iPendingLoad, /match-pnl-rule-icon/)

    // MatchDetail (isToss: false) retains full previous UI: Period data, Bookie P/L, and Bookie vs Takers P/L
    const { default: MarketWorkbench } = await vite.ssrLoadModule('/src/components/MarketWorkbench.jsx')
    const fullLevelsSnap = {
      teamNames: ['Dubai Capitals', 'Gulf Giants'],
      competitionName: 'ILT20',
      teams: {
        'Dubai Capitals': { trades: [{ type: 'back', size: 100, price: 2 }, { type: 'lay', size: 40, price: 2 }] },
        'Gulf Giants': { trades: [{ type: 'back', size: 50, price: 3 }, { type: 'lay', size: 10, price: 3 }] },
      },
      deepMetrics: { simplePL: { team1_win: -60, team2_win: -90 } },
    }
    const matchOverviewHtml = renderToStaticMarkup(createElement(MarketWorkbench, { snapshot: fullLevelsSnap, isToss: false }))
    assert.match(matchOverviewHtml, /Market overview/)
    assert.match(matchOverviewHtml, /Bookie P\/L/)
    assert.match(matchOverviewHtml, /−€60\.00/)
    assert.match(matchOverviewHtml, /−€90\.00/)
    assert.match(matchOverviewHtml, /Bookie Exposure odd wise/)
    assert.match(matchOverviewHtml, /Bookie Exposure/)
    assert.match(matchOverviewHtml, /Dubai Capitals wins/)
    assert.match(matchOverviewHtml, /Gulf Giants wins/)
    assert.match(matchOverviewHtml, /Period data/)
    assert.match(matchOverviewHtml, />Total<\/button>/)
    assert.doesNotMatch(matchOverviewHtml, />Exposure<\/button>/)
    assert.match(matchOverviewHtml, /Match Market Graphs/)
    assert.match(matchOverviewHtml, /Peak 2\.00/)
    assert.doesNotMatch(matchOverviewHtml, /Takers ka|vs Takers|0% Comm|2% Comm|bookie-exposure-strip|If Dubai Capitals wins|match-odd-pl-wrap|Dubai Capitals trades/)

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
    assert.match(matchWithSessionsHtml, /<option value="match_odds"[^>]*>Match odds<\/option>/)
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
    assert.equal((multiRowSessionHtml.match(/<tr[^>]*><th scope="row"/g) || []).length, 12)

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
    assert.match(inPlayProviderHtml, /\+€123\.45/)
    assert.match(inPlayProviderHtml, /−€67\.89/)
    assert.doesNotMatch(inPlayProviderHtml, /Live in-play P\/L/)

    // Pre-match Bookie Exposure odd wise card renders in MatchDetail (!isToss) using strictly pre-match bets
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
    assert.match(preMatchExposureHtml, /<h3>Pre-match Bookie Exposure odd wise<\/h3>/)
    assert.match(preMatchExposureHtml, /Pre-match Price Level/)
    assert.match(preMatchExposureHtml, /−€150\.00/)
    assert.match(preMatchExposureHtml, /\+€150\.00/)

    const tossIgnoresSessionsHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: fullLevelsSnap,
      isToss: true,
      activeSessions: ['6 Over Runs'],
      sessionTrades: sessionMarketTrades,
    }))
    assert.doesNotMatch(tossIgnoresSessionsHtml, /aria-label="Recorded market"/)

    const { default: MatchPredictionCard } = await vite.ssrLoadModule('/src/components/MatchPredictionCard.jsx')
    const profitCardHtml = renderToStaticMarkup(createElement(MatchPredictionCard, {
      prediction: { winnerName: 'Desert Vipers', ruleDirection: 'profit' },
    }))
    assert.match(profitCardHtml, /match-pnl-rule-icon is-profit/)
    assert.match(profitCardHtml, /lucide-arrow-up/)
    assert.doesNotMatch(profitCardHtml, /match-pnl-rule-tag|>(Profit|Loss)</)

    const lossCardHtml = renderToStaticMarkup(createElement(MatchPredictionCard, {
      prediction: { winnerName: 'Brisbane Heat W', ruleDirection: 'loss' },
    }))
    assert.match(lossCardHtml, /match-pnl-rule-icon is-loss/)
    assert.match(lossCardHtml, /lucide-arrow-down/)
    assert.doesNotMatch(lossCardHtml, /match-pnl-rule-tag|>(Profit|Loss)</)

    const plainCardHtml = renderToStaticMarkup(createElement(MatchPredictionCard, {
      prediction: { winnerName: 'Jannik Sinner' },
    }))
    assert.doesNotMatch(plainCardHtml, /match-pnl-rule-icon|match-pnl-rule-tag/)

    const pendingCardHtml = renderToStaticMarkup(createElement(MatchPredictionCard, {
      prediction: null,
      pendingMessage: 'Prediction shows when match starts',
      pendingRuleDirection: 'profit',
    }))
    assert.match(pendingCardHtml, /Prediction shows when match starts/)
    assert.match(pendingCardHtml, /match-v2-prediction is-pending/)
    assert.match(pendingCardHtml, /match-pnl-rule-icon is-profit/)

    const pendingLossHtml = renderToStaticMarkup(createElement(MatchPredictionCard, {
      prediction: null,
      pendingMessage: 'Prediction shows when match starts',
      pendingRuleDirection: 'loss',
    }))
    assert.match(pendingLossHtml, /match-pnl-rule-icon is-loss/)

    const flowSnapWithManyTrades = {
      teamNames: ['Dubai Capitals', 'Gulf Giants'],
      competitionName: 'ILT20',
      teams: {
        'Dubai Capitals': {
          trades: Array.from({ length: 10 }, (_, i) => ({ type: 'back', size: 100 + i, price: 2, updatedAt: 1000 + i })),
        },
        'Gulf Giants': {
          trades: Array.from({ length: 10 }, (_, i) => ({ type: 'lay', size: 50 + i, price: 3, updatedAt: 2000 + i })),
        },
      },
      deepMetrics: { simplePL: { team1_win: -60, team2_win: -90 } },
    }
    const flowViewHtml = renderToStaticMarkup(createElement(MarketWorkbench, {
      snapshot: flowSnapWithManyTrades,
      prediction: { winnerName: 'Dubai Capitals', ruleDirection: 'profit' },
      predictionLabel: 'Predicted winner',
      isToss: false,
      viewMode: 'flow',
    }))
    assert.match(flowViewHtml, /match-v2-shell is-flow-view/)
    assert.match(flowViewHtml, /flow-stage-shell/)
    assert.match(flowViewHtml, /flow-lines-svg/)
    assert.match(flowViewHtml, /flow-bundle is-back/)
    assert.match(flowViewHtml, /flow-bundle is-lay/)
    assert.match(flowViewHtml, /BACK SIDE/)
    assert.match(flowViewHtml, /LAY SIDE/)
    assert.match(flowViewHtml, /Total Back/)
    assert.match(flowViewHtml, /Total Lay/)
    assert.match(flowViewHtml, /Predicted winner/)
    assert.match(flowViewHtml, /<h2>Dubai Capitals<\/h2>/)
    assert.match(flowViewHtml, /Dubai Capitals · Last Bets/)
    assert.match(flowViewHtml, /Gulf Giants · Last Bets/)
    assert.match(flowViewHtml, /Last 10/)
    assert.match(flowViewHtml, /class="flow-bet-time"/)
    assert.equal((flowViewHtml.match(/class="flow-bet-chip /g) || []).length, 20)
    assert.match(flowViewHtml, /Pause flow/)
    assert.match(flowViewHtml, /Period data/)
    assert.match(flowViewHtml, /Match Market Graphs/)
  } finally {
    await vite.close()
  }
})
