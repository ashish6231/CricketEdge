import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { direction, leaders, measure, pick, rank, rules, score, select } from './formulas.mjs'

const file = name => new URL(name, import.meta.url)
export const cutoff = Date.parse('2026-12-12T00:00:00Z')
const keys = rules.filter(id => id.startsWith('high-')).map(id => id.slice(5))

export function readFixtures() {
  const [header, ...lines] = readFileSync(file('matches.tsv'), 'utf8').trimEnd().split(/\r?\n/)
  const columns = header.split('\t')
  const ids = new Set(), sources = new Set()
  return lines.map(line => {
    const fields = line.split('\t')
    assert.equal(fields.length, columns.length)
    const row = Object.fromEntries(columns.map((key,i) => [key,fields[i]]))
    const { id, startUtc, listedUtc, captureUtc, status, sets, tournament, source, group } = row
    assert.ok(id && !ids.has(id) && row.player1 && row.player2 && row.player1 !== row.player2, id)
    ids.add(id)
    const start = Date.parse(startUtc), listed = Date.parse(listedUtc), locked = Date.parse(captureUtc)
    assert.ok(start > 0)
    if (group === 'early') assert.ok(locked > 0 && locked < start && locked < listed, id)
    if (group === 'replay') assert.ok(locked >= start, id)
    const signals = Object.fromEntries(keys.map(key => [key, Number(row[key])]))
    const archiveTotal = Number(row.archiveTotal)
    for (const signal of [archiveTotal,...Object.values(signals)]) assert.ok([-1,0,1].includes(signal))
    let winner = 0
    if (status === 'final') {
      const completed = tournament === 'Next Gen ATP Finals' ? /^(3-[012]|[012]-3)$/ : /^(2-[01]|[01]-2)$/
      assert.ok(tournament && source && !sources.has(source) && completed.test(sets), id)
      sources.add(source)
      winner = sets[0] > sets[2] ? 1 : -1
    }
    return { ...row, start, listed, locked, signals, winner, archiveTotal }
  }).sort((a,b) => a.start - b.start || a.id.localeCompare(b.id))
}

// The local provider file is mutable and gitignored. Its raw stakes and
// liabilities are deliberately not needed to rerun the archived comparison.
function verifyArchive(rows) {
  const archive = JSON.parse(readFileSync(file('../../server/data/provider_totals.json'), 'utf8'))
  for (const row of rows) {
    const m = archive['tennis:' + row.id]
    assert.equal(m?.startTime, row.start, row.id)
    assert.deepEqual(m.teamNames, [row.player1,row.player2], row.id)
    const measured = measure(m, row.listed)
    assert.equal(measured?.group ?? 'totals-only', row.group, row.id)
    if (measured) {
      assert.equal(measured.asOf, row.locked, row.id)
      assert.deepEqual(measured.signals, row.signals, row.id)
    } else assert.ok(Object.values(row.signals).every(v => !v))
    const t = m.preMatchProviderTotals
    assert.equal(t.team1 > 0 && t.team2 > 0 ? direction(t.team1,t.team2) : 0, row.archiveTotal, row.id)
  }
}

// Separate, exploratory within-event test, including late provider replays.
// Move tied start times together so concurrent matches never straddle a split.
export function localSplit(rows) {
  const ordered = [...rows].sort((a,b) => a.start-b.start)
  const split = ordered.length - Math.max(3, Math.floor(ordered.length / 4))
  if (split < 5) return null
  const time = ordered[split].start
  const train = ordered.filter(r => r.start < time)
  const test = ordered.filter(r => r.start >= time)
  const tied = leaders(train)
  const id = tied[0]
  if (!id) return null
  return { id, tied, train: score(train,id), test: score(test,id) }
}

export function analyze(fixtures) {
  const final = fixtures.filter(r => r.winner)
  const early = final.filter(r => r.group === 'early')
  const replay = final.filter(r => r.group === 'replay')
  const train = early.filter(r => r.start < cutoff)
  const test = early.filter(r => r.start >= cutoff)
  const selected = select(train)
  const tournaments = [...new Set(final.map(r => r.tournament))].sort()
  const study = tournaments.map(name => {
    const inEvent = r => r.tournament === name
    const a = train.filter(inEvent), b = test.filter(inEvent), late = replay.filter(inEvent)
    const tied = leaders(a)
    return { name, n: final.filter(inEvent).length, a, b, late, local: tied[0], tied,
      exploratory: localSplit([...a, ...b, ...late]) }
  })
  const perEvent = new Map(study.map(t => [t.name, t.local || selected]))
  return { final, early, train, test, replay, selected, study, perEvent,
    routed: score(test, r => pick(r.signals, perEvent.get(r.tournament))) }
}

const fmt = s => s.n ? s.wins+'/'+s.n : '—'
const percent = x => (100*x).toFixed(1) + '%'
const summary = s => s.n ? fmt(s) + ' (' + percent(s.wins / s.n) + ')' : '—'
function table(header, rows) {
  return [header, header.map(() => '---'), ...rows].map(row => '| ' + row.join(' | ') + ' |').join('\n')
}

export function report(fixtures) {
  const { final, early, train, test, replay, selected, study, routed, perEvent } = analyze(fixtures)
  const result = score(test, selected)
  const volume = score(test,'high-volume')
  const common = test.filter(r => pick(r.signals,selected) && pick(r.signals,'high-volume'))
  const candidate = t => t.tied.length ? t.tied[0] + (t.tied.length > 1 ? ' (tie ×' + t.tied.length + ')' : '') : '—'
  const lines = [
    '# Tennis winner backtest · December 2026',
    'A fraction shows correct picks / picks made. A dash means no pick or no eligible sample. All dates are UTC. [Formula definitions and data sources](README.md)',
    '## Pre-match comparison',
    fixtures.length + ' fixtures yielded ' + final.length + ' final scores. Of these, ' + early.length +
      ' had a complete capture before both start times, ' + replay.length + ' were reconstructed later, ' +
      final.filter(r => r.group === 'time-conflict').length + ' had a timing conflict and ' +
      final.filter(r => r.group === 'totals-only').length + ' lacked a complete ledger.',
    'The 1–11 December selection was **' + selected + '**. It scored **' + summary(result) +
      '** on 12–18 December, with a 95% Wilson interval of ' + percent(result.lower) + ' to ' + percent(result.upper) +
      '. The interval treats picks as independent. Repeat players and tournaments can make it too narrow.',
    'Training used ' + train.length + ' early captures. The test had ' + test.length + ' early captures among ' +
      final.filter(r => r.start >= cutoff).length + ' finished matches. A second source confirmed ' +
      test.filter(r => r.secondSource).length + ' of the test scores. ' +
      'Restricting the test to captures at least five minutes before both starts gives ' +
      summary(score(test.filter(r => Math.min(r.start,r.listed)-r.locked >= 300000),selected)) + '.',
    'Higher Back + Lay scored **' + summary(volume) + '** on the test. On the same ' + common.length +
      ' matches where both formulas made a pick, it scored ' + fmt(score(common,'high-volume')) +
      ' versus ' + fmt(score(common,selected)) + '. Selecting a new winner from this comparison would require a fresh test.',
    'Results are sorted by the training Wilson lower bound. The later replay column is a separate retrospective check covering the whole period.',
    table(['Formula','Train','Test','Test accuracy','Late replay'],rank(train).map(r => {
      const s = score(test,r.id)
      return [r.id, fmt(r), fmt(s), s.n ? percent(s.wins/s.n) : '—', fmt(score(replay,r.id))]
    })),
    '## One formula per tournament',
    'With five or more training picks and at least 50% coverage, use the tournament’s training leader. Otherwise use the pooled rule. This combination scored **' +
      summary(routed) + '**. Only ' + study.filter(t => t.local && t.b.length).length +
      ' tournaments had a local choice and any subsequent test matches. ' +
      study.filter(t => t.tied.length > 1).length + ' of the ' + study.filter(t => t.local).length +
      ' local choices tied with other formulas. Ties follow the fixed formula order. A tie ×3 means three co-leaders.',
    table(['Tournament','Finished','Early train','Early test','Local candidate','Local train','Local test','Pooled test','Back + Lay test'],
      study.map(t => [t.name,t.n,t.a.length,t.b.length,candidate(t),fmt(score(t.a,t.local)),fmt(score(t.b,t.local)),
        fmt(score(t.b,selected)),fmt(score(t.b,'high-volume'))])),
    '## Exploratory tournament splits',
    'This separate experiment uses the pre-match fields from both early and replay rows. It reserves the last quarter of each tournament, with at least three test fixtures. It does not establish that late data was available in time to predict a winner. Small samples and ties between formulas are common.',
    table(['Tournament','Candidate','Earlier','Later'],
      study.filter(t => t.exploratory).map(t => {
        const s=t.exploratory
        return [t.name,candidate(s),fmt(s.train),fmt(s.test)]
      })),
    '## When the full ledger is missing',
    'For a separate coverage check, compare only strictly positive, unequal archived totals. Their timestamps can survive an overwrite, so this is descriptive and excluded from the pre-match test.',
    table(['Subset','Finals','Lower total','Higher total'],[
      ['All',final],['Totals only',final.filter(r => r.group === 'totals-only')],
      ['Totals only · 1–11 Dec',final.filter(r => r.group === 'totals-only' && r.start < cutoff)],
      ['Totals only · 12–18 Dec',final.filter(r => r.group === 'totals-only' && r.start >= cutoff)],
    ].map(([label,data])=>[label,data.length,summary(score(data,r => -r.archiveTotal)),summary(score(data,r => r.archiveTotal))])),
    '## Test matches',
    'The result link shows the sets in player order. Picks are reconstructed from the historical captures. They were not issued live.',
    table(['Dec','Tournament','Players','Pooled pick','Local or pooled pick','Back + Lay pick','Winner','Sets'],
      test.map(r => {
        const player = side => side === 1 ? r.player1 : side === -1 ? r.player2 : '—'
        const name = id => player(pick(r.signals,id))
        return [r.startUtc.slice(8,10),r.tournament,r.player1 + ' v ' + r.player2,name(selected),
          name(perEvent.get(r.tournament)),name('high-volume'),player(r.winner),'[' + r.sets + '](' + r.source + ')']
      })),
  ]
  return lines.join('\n\n')+'\n'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fixtures = readFixtures()
  if (process.argv.includes('--verify')) verifyArchive(fixtures)
  const text = report(fixtures)
  if (process.argv.includes('--write')) writeFileSync(file('results.md'),text)
  else process.stdout.write(text)
}
