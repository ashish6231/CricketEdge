import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createPolymarket } from '../../../server/services/polymarket.js'
import { collectContracts, preMatch, evaluate, CRICKET_CHECKPOINTS } from '../../../server/shared/polymarketPrematch.mjs'
import { openingSeries, scoreTiming, chooseTiming, timingBreakdown, horizons } from './cricketTiming.mjs'

// --replay-cricket repeats the fixed study offline. For a new board use
// --cricket, or pass a folder with previously captured, sanitized pages.
const args = process.argv.slice(2)
const folder = args.find(arg => !arg.startsWith('--'))
const archive = args.includes('--replay-cricket')
  ? JSON.parse(gunzipSync(readFileSync(new URL('cricket-inputs.json.gz', import.meta.url)))) : null
const cricketOnly = !!archive || args.includes('--cricket')
const offline = !!archive || !!folder
const snapshot = new URL('../../../frontend/src/utils/polymarketStudy.json', import.meta.url)
const feed = createPolymarket()
const read = name => archive ? archive[name] : JSON.parse(readFileSync(join(folder, name + '.json'), 'utf8'))
const report = cricketOnly ? JSON.parse(readFileSync(snapshot, 'utf8')) : {}
const records = []
const errors = []
const timingRows = []
const openingRows = []
const mins = [60, 30, 15, 5]
const correct = (matches, key = 5) => matches.filter(m => m.at[key].pick === m.winner).length
const counts = list => ({ hits: correct(list), n: list.length })
const favouriteResults = list => ({ n: list.length, hits: list.filter(s => s.replay.factors.favourite === s.winner).length })
// A rejected alternative, evaluated only in this report. It must never
// determine the published prediction or a completed fixture's preview.
function switchCandidate(replay) {
  const s = replay.signal
  if (!s || replay.grouped || replay.probability >= 60) return null
  return s.latest <= 49 ? 'latest' : s.recent != null && s.recent <= 49 ? 'recent' : null
}
function comparison(list) {
  const changed = list.filter(s => switchCandidate(s.replay))
  const selected = list.filter(s => s.replay.signal.prediction)
  return {
    all: counts(list), bands: breakdown(list),
    predictions: { n: selected.length, hits: selected.filter(s => s.replay.signal.prediction === s.winner).length },
    switchTest: { fixed: changed.length - correct(changed), lost: correct(changed) },
  }
}
const breakdown = list => Object.fromEntries(['strong','moderate','close','threeWay'].map(band =>
  [band, counts(list.filter(s => s.replay.signal.band === band))]))
const noPick = list => {
  const reasons = {}
  for (const { replay, winner } of list) {
    if (!winner || replay.pick) continue
    const key = replay.issue || 'other'
    reasons[key] = (reasons[key] || 0) + 1
  }
  return reasons
}
const fixed = n => n == null ? '' : Number(n.toFixed(2))
let total = 0, contractsRead = 0, tradesRead = 0
for (const sport of cricketOnly ? ['cricket'] : ['cricket', 'tennis']) {
  const board = offline ? read('board-' + sport) : await feed.getBoard(sport)
  if (board.warnings.length) throw Error(board.warnings.join(' '))
  // Batch membership is used for measurement only. No result labels or
  // sample membership are passed into the pricing function.
  const validation = new Set(board.validationIds)
  const excluded = new Set(board.timingExclusions)
  const withTiming = sport === 'cricket' && (!offline || board.throughSeconds >= horizons.at(-1))
  const previews = board.previewIds && new Set(board.previewIds)
  const seen = new Set()
  const matches = []
  const toss = []
  for (const m of board.matches.filter(m => m.state === 'finished' && m.outcomes.length)) {
    const detail = offline ? read(sport + '-' + m.id) : await feed.getBoard(sport, m.id)
    if (detail.summary.start !== m.start || seen.has(m.id) || m.outcomes.some(r => seen.has('market/' + r.marketId))) {
      throw Error('Duplicate or changed fixture ' + m.id)
    }
    seen.add(m.id)
    for (const row of m.outcomes) seen.add('market/' + row.marketId)
    for (const kind of ['match','toss']) {
      const markets = detail.markets.filter(market => market.kind === kind)
      if (!markets.length) continue
      const contracts = await collectContracts(markets, async (id, cursor) => {
        if (!offline) return feed.activity(sport, m.id, id, cursor)
        const page = read('before-' + id)
        if (page.match !== m.id || page.condition !== markets.find(x => x.id === id).condition ||
            page.start !== Date.parse(m.start)) throw Error('Mismatched history ' + id)
        tradesRead += page.all
        return { trades: page.before }
      })
      contractsRead += contracts.length
      if (!offline) tradesRead += contracts.reduce((n, c) => n + c.trades.length, 0)
      if (!contracts.every(c => c.complete)) throw Error('Missing history ' + m.id)
      const predict = minutes => preMatch({ contracts, start: m.start, kind, sport, minutes })
      if (kind === 'toss') {
        toss.push({ winner: m.toss.analysis.winner, replay: predict(60) })
        continue
      }
      const at = Object.fromEntries(mins.map(minute => [minute, predict(minute)]))
      const replay = at[5]
      const series = withTiming && !excluded.has(m.id) ? openingSeries({ contracts, start: m.start, kind, sport }) : null
      matches.push({ at, replay, series, m, winner: m.analysis.winner, toss: m.toss?.analysis.winner })
    }
  }
  matches.sort((a,b) => Date.parse(a.m.start) - Date.parse(b.m.start))
  const scored = matches.filter(s => s.replay.pick && s.winner)
  const paired = scored.filter(s => mins.every(minute => s.at[minute].pick))
  const flips = paired.filter(s => s.at[60].pick !== s.at[5].pick)
  const block = evaluate(matches)
  if (sport === 'cricket') {
    Object.assign(block, comparison(scored))
    block.noPick = noPick(matches)
    block.misses = []
  }
  if (sport === 'cricket' && validation.size) {
    const separate = scored.filter(s => validation.has(s.m.id))
    block.validation = { total: matches.filter(s => validation.has(s.m.id)).length,
      ...comparison(separate) }
  }
  if (withTiming) {
    const usable = matches.filter(s => s.series)
    const development = scoreTiming(usable.filter(s => !validation.has(s.m.id)))
    const selection = chooseTiming(development)
    const groups = { all: scoreTiming(usable), discovery: development }
    if (validation.size) groups.validation = scoreTiming(usable.filter(s => validation.has(s.m.id)))
    block.timing = { selection, excluded: matches.length - usable.length, ...timingBreakdown(usable) }
    for (const [name, { n, before, slots, settled }] of Object.entries(groups)) {
      for (const t of slots) {
        timingRows.push([name,t.seconds,t.seconds/60,n,before,t.hits,n ? fixed(100*t.hits/n) : '',
          t.gained,t.lost,t.changed,t.paired,t.pairedBefore,t.pairedAfter,n-t.paired,t.fresh,t.freshHits,settled])
      }
      block.timing[name] = { n, before, settled, slots: slots.filter(t => CRICKET_CHECKPOINTS.includes(t.seconds)) }
    }
  }
  block.checkedAt = board.checkedAt
  block.from = matches[0].m.start
  block.until = matches.at(-1).m.start
  block.trades = matches.reduce((n,s) => n + (s.replay.rows ? s.replay.totalTrades : 0), 0)
  block.sameMatches = { n: paired.length, hits: Object.fromEntries(mins.map(k => [k, correct(paired,k)])) }
  block.flips = { n: flips.length, earlier: correct(flips,60), later: correct(flips,5) }
  block.weaker = favouriteResults(scored.filter(s => !s.replay.factors.strong))
  const twoWay = scored.filter(s => !s.replay.grouped && s.replay.factors.strong)
  const drift = s => s.replay.rows.find(r => r.name === s.replay.factors.favourite).change
  block.softened = counts(twoWay.filter(s => drift(s) < 0))
  block.strengthened = counts(twoWay.filter(s => drift(s) > 0))
  block.noLeader = scored.filter(s => !Object.values(s.replay.factors).includes(s.winner)).length
  block.leagues = [...new Set(scored.map(s => s.m.league))].map(league => ({
    league, ...counts(scored.filter(s => s.m.league === league)),
  })).sort((a, b) => b.n - a.n)
  const changes = matches.map(s => s.replay.rows?.find(r => r.name === s.winner)?.change).filter(n => n != null)
  block.winnerChange = { n: changes.length, up: changes.filter(n => n > 0).length, down: changes.filter(n => n < 0).length }
  block.early = counts(scored.slice(0, Math.floor(scored.length * .7)))
  block.recent = counts(scored.slice(Math.floor(scored.length * .7)))
  const settledToss = matches.filter(s => s.toss && s.winner)
  if (settledToss.length) {
    block.toss = { n: settledToss.length, hits: settledToss.filter(s => s.toss === s.winner).length }
    if (toss.length) block.tossReplay = evaluate(toss).factors.favourite
  }
  // Completed card previews contain only time-limited readings. Validate
  // the start time and outcome order before displaying one on a later board.
  block.previews = {}
  for (const { m, winner, at, replay, series, toss: tossWinner } of matches) {
    const opening = series && CRICKET_CHECKPOINTS.map(seconds => ({ seconds, ...series[seconds] }))
    if (!previews || previews.has(m.id)) block.previews[m.id] = [Date.parse(m.start), m.outcomes.map(r => r.marketId).join('-'),
      replay.pick, replay.probability, replay.signal?.band, replay.issue, opening]
    const w = replay.rows?.find(row => row.name === winner)
    const p = replay.rows?.find(row => row.name === replay.pick)
    const flags = Object.entries(replay.factors || {}).filter(([,name]) => name && name === winner).map(([key]) => key)
    const result = !winner ? 'unresolved' : !replay.pick ? 'no pick' : replay.pick === winner ? 'hit' : 'miss'
    const identity = [sport, m.id, m.start, m.league, m.teams.join(' vs ')]
    const source = 'https://polymarket.com/event/' + m.slug
    const batch = validation.size ? validation.has(m.id) ? 'validation' : 'discovery' : ''
    if (withTiming) {
      const values = CRICKET_CHECKPOINTS.flatMap(seconds => {
        const t = series?.[seconds]
        const status = !series ? 'invalid timing' : !t.pick ? t.issue || 'no pick' :
          !winner ? 'unresolved' : t.pick === winner ? 'hit' : 'miss'
        return [t?.pick, fixed(t?.probability), t?.openingTrades, status]
      })
      openingRows.push([...identity, batch, replay.pick, result, ...values, winner, source])
    }
    const signal = [replay.signal?.band, replay.signal?.prediction, fixed(replay.signal?.history),
      fixed(replay.signal?.recent), fixed(replay.signal?.latest), switchCandidate(replay), batch]
    records.push([...identity, ...mins.map(k => at[k].pick),
      fixed(replay.probability), winner, result,
      replay.reason, replay.totalTrades, fixed(w?.probability), fixed(w?.change), fixed(w?.shares), fixed(w?.buy),
      fixed(w?.sell), fixed(w?.net), flags.join(' / '), tossWinner, fixed(p?.change), m.binary ? '3 contracts' : '2 outcomes',
      source, ...signal])
    if (result === 'miss') {
      errors.push([...identity, replay.pick, winner, fixed(p.probability), ...signal,
        fixed(w.probability), fixed(w.change), replay.totalTrades, at[60].pick, at[30].pick,
        replay.factors.shares, replay.factors.net, source])
      block.misses?.push({
        slug: m.slug, start: Date.parse(m.start), league: m.league, band: replay.signal.band,
        pick: replay.pick, winner, probability: w.probability, change: w.change,
        shares: replay.factors.shares === winner, net: replay.factors.net === winner,
        opening: opening?.map(t => t.pick),
      })
    }
  }
  total += matches.length
  report[sport] = block
}
const identityHeader = ['Sport','Event','Start UTC','League','Fixture']
const signalHeader = ['Signal','Strong prediction','Full history median for favourite (%)','30 min median for favourite (%)',
  'Latest timestamp for favourite (%)','Rejected switch test','Sample']
const header = [...identityHeader,'60 min pick','30 min pick','15 min pick','5 min pick',
  'Pick implied %','Settled winner','Comparison','No pick reason','Trades used','Winner implied %','Winner change (pp)',
  'Winner shares','Winner BUY','Winner SELL','Winner net BUY','Factors favouring winner','Toss winner','Pick change (pp)','Format','Source',...signalHeader]
const missHeader = [...identityHeader,'Pick','Winner','Pick implied %',...signalHeader,
  'Winner implied %','Winner change (pp)','Trades','60 min pick','30 min pick','Shares leader','Net BUY leader','Source']
const cell = value => '"' + String(value ?? '').replaceAll('"','""') + '"'
function writeCsv(file, rows) {
  writeFileSync(new URL(file, import.meta.url), rows.map(row => row.map(cell).join(',')).join('\n') + '\n')
}
writeCsv(cricketOnly ? 'cricket.csv' : 'matches.csv', [header,...records])
writeCsv(cricketOnly ? 'cricket-misses.csv' : 'misses.csv', [missHeader,...errors])
if (timingRows.length) {
  writeCsv('cricket-timing.csv', [['Sample','Seconds','Minutes','Fixed picks','Pre hits','Hits with fallback','Hit rate %',
    'Fixed misses','Lost hits','Changed picks','Paired picks','Paired pre hits','Paired new hits','Pre fallbacks',
    'All eligible at cutoff','All hits at cutoff','Settled matches'], ...timingRows])
  writeCsv('cricket-opening.csv', [[...identityHeader,'Sample','Pre pick','Pre result',
    ...CRICKET_CHECKPOINTS.flatMap(s => ['pick','implied %','opening trades','result'].map(label => '+'+s/60+' min '+label)),
    'Winner','Source'], ...openingRows])
}
writeFileSync(snapshot, JSON.stringify(report,null,2) + '\n')
console.log({ total, contractsRead, tradesRead })
for (const [sport, { previews: _previews, misses: _misses, ...stats }] of Object.entries(report)) {
  if (!cricketOnly || sport === 'cricket') console.dir({ sport, ...stats },{depth:5})
}
