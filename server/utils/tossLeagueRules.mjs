/**
 * League-Specific Microstructure Rules for Cricket Toss Markets
 *
 * Pure parameterized rule evaluators + unified exchange regime evaluator shared
 * between Toss Prediction Algorithm V4.0 and legacy rule tests without circular
 * dependencies.
 */

import {
  finiteNumber,
  getDirectProviderBookiePl,
  getMarketExposureFromTrades,
  getSelectionStakes,
  tradeSide,
} from './bookiePl.mjs'

function sumTradeStakes(snapshot, teamName) {
  const trades = snapshot?.teams?.[teamName]?.trades
  if (!Array.isArray(trades) || !trades.length) return { back: 0, lay: 0 }
  let back = 0
  let lay = 0
  for (const trade of trades) {
    const size = finiteNumber(trade?.size)
    const price = finiteNumber(trade?.price)
    const side = tradeSide(trade)
    if (size == null || size <= 0 || price == null || price <= 1 || !side) continue
    if (side === 'back') back += size
    else if (side === 'lay') lay += size
  }
  return { back, lay }
}

export function teamEq(a, b) {
  const na = String(a || '').trim().toLowerCase()
  const nb = String(b || '').trim().toLowerCase()
  if (!na || !nb) return false
  return na === nb || na.includes(nb) || nb.includes(na)
}

export function fmtVol(n) {
  if (!n) return '0'
  if (n >= 100000) return `${(n / 100000).toFixed(1)}L`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return Math.round(n).toString()
}

/**
 * Robustly infers the competition format from snapshot, compName, or team names.
 */
export function inferCompetition(snap, compName = '') {
  const rawComp = typeof compName === 'object' && compName !== null
    ? (compName.competitionName || compName.seriesName || '')
    : compName
  const comp = ((rawComp || snap?.competitionName || snap?.seriesName || '') + '').toLowerCase().trim()
  if (comp) return comp

  const t1 = (snap?.teamNames?.[0] || '').toLowerCase()
  const t2 = (snap?.teamNames?.[1] || '').toLowerCase()
  const all = `${t1} ${t2}`

  if (
    all.includes('trinbago') ||
    all.includes('guyana amazon') ||
    all.includes('st. lucia') ||
    all.includes('st lucia') ||
    all.includes('jamaica') ||
    all.includes('barbados') ||
    all.includes('antigua') ||
    all.includes('barbuda') ||
    all.includes('st kitts') ||
    all.includes('st. kitts') ||
    all.includes('patriots') ||
    all.includes('tallawahs')
  ) {
    return 'caribbean premier league'
  }

  if (
    all.includes('legends') ||
    all.includes('bangladesh champions')
  ) {
    return 'world championship of legends t20'
  }

  if (
    all.includes('garden route') ||
    all.includes('limpopo') ||
    all.includes('tuskers') ||
    all.includes('boland') ||
    all.includes('western province') ||
    all.includes('south africa emerging') ||
    all.includes('mpumalanga') ||
    all.includes('north west dragons') ||
    all.includes('eastern storm') ||
    all.includes('eastern cape') ||
    all.includes('dolphins')
  ) {
    return 'south africa t20 challenge'
  }

  if (
    all.includes('dindigul') ||
    all.includes('trichy') ||
    all.includes('madurai') ||
    all.includes('tiruppur') ||
    all.includes('nellai') ||
    all.includes('salem') ||
    all.includes('lyca') ||
    all.includes('chepauk') ||
    all.includes('dragons') ||
    all.includes('spartans') ||
    all.includes('panthers') ||
    all.includes('tamizhans')
  ) {
    return 'tamil nadu premier league'
  }

  if (
    all.includes('sunrisers leeds') ||
    all.includes('manchester super giants') ||
    all.includes('trent rockets') ||
    all.includes('southern brave') ||
    all.includes('london spirit') ||
    all.includes('welsh fire') ||
    all.includes('oval invincibles') ||
    all.includes('birmingham phoenix')
  ) {
    return all.includes(' w') || all.includes('women') ? 'the hundred - womens' : 'the hundred'
  }

  if (
    all.includes('belfast') ||
    all.includes('dublin') ||
    all.includes('edinburgh') ||
    all.includes('glasgow') ||
    all.includes('amsterdam') ||
    all.includes('rotterdam')
  ) {
    return 'european t20 premier league'
  }

  if (
    all.includes('kochi') ||
    all.includes('calicut') ||
    all.includes('trivandrum') ||
    all.includes('kollam') ||
    all.includes('alleppey') ||
    all.includes('thrissur')
  ) {
    return 'kerala cricket league'
  }

  if (
    all.includes('purani dilli') ||
    all.includes('south delhi') ||
    all.includes('east delhi') ||
    all.includes('central delhi') ||
    all.includes('north delhi') ||
    all.includes('west delhi')
  ) {
    return 'delhi premier league'
  }

  if (
    all.includes('kashi') ||
    all.includes('meerut') ||
    all.includes('gorakhpur') ||
    all.includes('kanpur') ||
    all.includes('lucknow falcons') ||
    all.includes('noida super')
  ) {
    return 'uttar pradesh premier league'
  }

  if (
    all.includes('jalandhar') ||
    all.includes('fazilka') ||
    all.includes('mohali') ||
    all.includes('bathinda') ||
    all.includes('ludhiana') ||
    all.includes('amritsar') ||
    all.includes('agri king') ||
    all.includes('blasters') ||
    all.includes('phantoms') ||
    all.includes('super strikers') ||
    all.includes('punjab')
  ) {
    return 'sher e punjab t20 league'
  }

  if (
    all.includes('galle') ||
    all.includes('colombo') ||
    all.includes('jaffna') ||
    all.includes('kandy') ||
    all.includes('dambulla')
  ) {
    return 'sri lanka major clubs'
  }

  if (
    all.includes('leicestershire') ||
    all.includes('middlesex') ||
    all.includes('yorkshire') ||
    all.includes('surrey') ||
    all.includes('sussex') ||
    all.includes('glamorgan') ||
    all.includes('somerset') ||
    all.includes('nottinghamshire') ||
    all.includes('warwickshire') ||
    all.includes('essex') ||
    all.includes('kent') ||
    all.includes('hampshire') ||
    all.includes('lancashire') ||
    all.includes('durham') ||
    all.includes('derbyshire') ||
    all.includes('northamptonshire') ||
    all.includes('worcestershire') ||
    all.includes('gloucestershire')
  ) {
    return 'metro bank one day cup'
  }

  if (
    all.includes('hong kong') ||
    all.includes('thailand') ||
    all.includes('namibia') ||
    all.includes('south africa') ||
    all.includes('india') ||
    all.includes('pakistan') ||
    all.includes('england') ||
    all.includes('australia') ||
    all.includes('afghanistan') ||
    all.includes('ireland') ||
    all.includes('bangladesh') ||
    all.includes('sri lanka') ||
    all.includes('new zealand') ||
    all.includes('west indies') ||
    all.includes('zimbabwe')
  ) {
    if (all.includes(' w') || all.includes('women')) return 'womens international twenty20 matches'
    return 'international twenty20 matches'
  }

  return ''
}

export function getCPLTossPrediction({ comp = '', t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, backRatio, trap, bookieFav, stronger, supRatio, totBack }) {
  const totalBack = totBack ?? (b1 + b2)
  const normBackRatio = backRatio >= 1 ? backRatio : (1 / Math.max(backRatio, 0.01))

  if (prePnl1 < 0 && prePnl2 < 0) {
    const safe1 = prePnl1 > prePnl2 && l1 >= 200 && l1 >= b1 * 1.8
    const safe2 = prePnl2 > prePnl1 && l2 >= 200 && l2 >= b2 * 1.8
    if (safe1 || safe2) {
      const winner = safe1 ? t1 : t2
      return {
        winner, tier: 'CPL_TOSS_SPECIAL', algoName: 'CPL Toss Algorithm',
        verdictTag: 'CPL DUAL-DEFICIT ABSORPTION', pattern: 'CPL_DUAL_DEFICIT_ABSORPTION',
        reason: `Both outcomes have negative P/L; lay absorption corroborates the smaller deficit on ${winner}.`,
      }
    }
  }

  if (totalBack >= 2000 && b1 >= b2 * 4.0 && l1 <= 50 && l2 >= 50 && prePnl1 < -1500 && prePnl2 > 1500) {
    return {
      winner: t2,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL OVERLOAD TRAP FADE 🚨',
      pattern: 'CPL_OVERLOAD_TRAP_FADE',
      reason: `CPL Naked Public Overload on ${t1} (₹${fmtVol(b1)} Back, ₹${fmtVol(l1)} Lay) Faded to ${t2} (₹${fmtVol(l2)} Lay, PnL: +${prePnl2.toFixed(0)})`,
    }
  }
  if (totalBack >= 2000 && b2 >= b1 * 4.0 && l2 <= 50 && l1 >= 50 && prePnl2 < -1500 && prePnl1 > 1500) {
    return {
      winner: t1,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL OVERLOAD TRAP FADE 🚨',
      pattern: 'CPL_OVERLOAD_TRAP_FADE',
      reason: `CPL Naked Public Overload on ${t2} (₹${fmtVol(b2)} Back, ₹${fmtVol(l2)} Lay) Faded to ${t1} (₹${fmtVol(l1)} Lay, PnL: +${prePnl1.toFixed(0)})`,
    }
  }

  if (trap === 'high' && prePnl1 < -1400 && prePnl2 > 1400 && l2 >= l1 * 3.0) {
    return {
      winner: t2,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL TRAP DEFICIT FADE 🚨',
      pattern: 'CPL_TRAP_DEFICIT_FADE',
      reason: `CPL High Trap Deficit on ${t1} (PnL: ${prePnl1.toFixed(0)}) -> Faded to Safe Side ${t2} (₹${fmtVol(l2)} Lay)`,
    }
  }
  if (trap === 'high' && prePnl2 < -1400 && prePnl1 > 1400 && l1 >= l2 * 3.0) {
    return {
      winner: t1,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL TRAP DEFICIT FADE 🚨',
      pattern: 'CPL_TRAP_DEFICIT_FADE',
      reason: `CPL High Trap Deficit on ${t2} (PnL: ${prePnl2.toFixed(0)}) -> Faded to Safe Side ${t1} (₹${fmtVol(l1)} Lay)`,
    }
  }

  if (comp.includes('women')) {
    const prediction = getWomensTossPrediction({ comp, t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, backRatio, stronger, supRatio })
    if (prediction) return { ...prediction, algoName: "Women's CPL Toss Algorithm", tier: 'WOMENS_CPL_TOSS_SPECIAL' }
  }

  if (normBackRatio < 1.35 && l2 >= 150 && l2 >= l1 * 2.5 && prePnl1 >= -1000) {
    return {
      winner: t1,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL LAY DUMP FADE 🚨',
      pattern: 'CPL_LAY_DUMP_FADE',
      reason: `CPL Lay Resistance Dump on ${t2} (₹${fmtVol(l2)} Lay vs ₹${fmtVol(l1)}) -> Faded to ${t1}`,
    }
  }
  if (normBackRatio < 1.35 && l1 >= 150 && l1 >= l2 * 2.5 && prePnl2 >= -1000) {
    return {
      winner: t2,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL LAY DUMP FADE 🚨',
      pattern: 'CPL_LAY_DUMP_FADE',
      reason: `CPL Lay Resistance Dump on ${t1} (₹${fmtVol(l1)} Lay vs ₹${fmtVol(l2)}) -> Faded to ${t2}`,
    }
  }

  if (l1 >= 1000 && prePnl1 > 1000 && l1 > l2 && l1 > b1) {
    return {
      winner: t1,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL BOOKMAKER SHIELD',
      pattern: 'CPL_BOOKIE_SHIELD',
      reason: `CPL Bookie Lay Shield on ${t1} (Lay: ₹${fmtVol(l1)}, PnL: +${prePnl1.toFixed(0)})`,
    }
  }
  if (l2 >= 1000 && prePnl2 > 1000 && l2 > l1 && l2 > b2) {
    return {
      winner: t2,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL BOOKMAKER SHIELD',
      pattern: 'CPL_BOOKIE_SHIELD',
      reason: `CPL Bookie Lay Shield on ${t2} (Lay: ₹${fmtVol(l2)}, PnL: +${prePnl2.toFixed(0)})`,
    }
  }

  if (trap === 'high' && supRatio <= 1.15 && Math.abs(prePnl1 - prePnl2) > 1000) {
    const safeWinner = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner: safeWinner,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL BOOKMAKER TRAP FADE 🚨',
      pattern: 'CPL_TRAP_FADE',
      reason: `CPL Flat Synth Trap Fade -> Bookie Safe Side ${safeWinner}`,
    }
  }

  if (trap === 'high' && bookieFav && supRatio < 1.5 && normBackRatio < 1.65) {
    return {
      winner: bookieFav,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL BOOKIE FAV SAFE',
      pattern: 'CPL_BOOKIE_FAV_SAFE',
      reason: `CPL Trap Bookie Safe on ${bookieFav}`,
    }
  }

  if (normBackRatio < 1.15 && b1 !== b2 && (b1 > 0 || b2 > 0)) {
    const win = b1 > b2 ? t1 : t2
    return {
      winner: win,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL SMART INFLOW',
      pattern: 'CPL_SMART_INFLOW',
      reason: `CPL Flat Market Inflow Leader ${win} (₹${fmtVol(Math.max(b1, b2))} Back)`,
    }
  }

  if (supRatio >= 1.5 && stronger) {
    const win = stronger.toLowerCase().includes((t1 || '').toLowerCase()) ? t1 : t2
    return {
      winner: win,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL SMART MONEY SUPPORT',
      pattern: 'CPL_SMART_SUPPORT',
      reason: `CPL Strong Synthetic Support on ${win} (${supRatio.toFixed(1)}x Ratio)`,
    }
  }

  if (b1 !== b2 && (b1 > 0 || b2 > 0)) {
    const win = b1 > b2 ? t1 : t2
    return {
      winner: win,
      tier: 'CPL_TOSS_SPECIAL',
      algoName: '🌴 CPL Toss Special Algorithm',
      verdictTag: 'CPL SMART INFLOW',
      pattern: 'CPL_SMART_INFLOW',
      reason: `CPL Smart Money Inflow on ${win} (₹${fmtVol(Math.max(b1, b2))} Back, Lead: ${normBackRatio.toFixed(1)}x)`,
    }
  }

  const win = prePnl1 > prePnl2 ? t1 : t2
  return {
    winner: win,
    tier: 'CPL_TOSS_SPECIAL',
    algoName: '🌴 CPL Toss Special Algorithm',
    verdictTag: 'CPL BOOKIE SAFE',
    pattern: 'CPL_BOOKIE_SAFE_PNL',
    reason: `CPL Bookie Safe PnL on ${win}`,
  }
}

export function getTNPLTossPrediction({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, backRatio, b1Pct, b2Pct, isZeroBack1, isZeroBack2, isLayAbsorbed1, isLayAbsorbed2 }) {
  if ((b1Pct >= 0.92 || backRatio >= 10.0) && b1 > b2 && prePnl1 < 0 && l2 <= 100) {
    return {
      winner: t2,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL OVERLOAD FADE 🚨',
      pattern: 'TNPL_OVERLOAD_FADE',
      reason: `TNPL Critical Public Overload on ${t1} (${(b1Pct * 100).toFixed(0)}% Load) -> Faded to ${t2}`,
    }
  }
  if ((b2Pct >= 0.92 || backRatio >= 10.0) && b2 > b1 && prePnl2 < 0 && l1 <= 100) {
    return {
      winner: t1,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL OVERLOAD FADE 🚨',
      pattern: 'TNPL_OVERLOAD_FADE',
      reason: `TNPL Critical Public Overload on ${t2} (${(b2Pct * 100).toFixed(0)}% Load) -> Faded to ${t1}`,
    }
  }

  if (isZeroBack1 && prePnl1 > 0) {
    return {
      winner: t1,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL ZERO-BACK SAFE',
      pattern: 'TNPL_ZERO_BACK_SAFE',
      reason: `TNPL Pure Profit on ${t1} (Zero Back Exposure, PnL: +${prePnl1.toFixed(0)})`,
    }
  }
  if (isZeroBack2 && prePnl2 > 0) {
    return {
      winner: t2,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL ZERO-BACK SAFE',
      pattern: 'TNPL_ZERO_BACK_SAFE',
      reason: `TNPL Pure Profit on ${t2} (Zero Back Exposure, PnL: +${prePnl2.toFixed(0)})`,
    }
  }

  if (isLayAbsorbed1 && !isLayAbsorbed2 && prePnl1 > 1650) {
    return {
      winner: t1,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL BOOKIE SHIELD',
      pattern: 'TNPL_BOOKIE_SHIELD',
      reason: `TNPL Bookie Lay Shield on ${t1} (Lay: ₹${fmtVol(l1)}, PnL: +${prePnl1.toFixed(0)})`,
    }
  }
  if (isLayAbsorbed2 && !isLayAbsorbed1 && prePnl2 > 1650) {
    return {
      winner: t2,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL BOOKIE SHIELD',
      pattern: 'TNPL_BOOKIE_SHIELD',
      reason: `TNPL Bookie Lay Shield on ${t2} (Lay: ₹${fmtVol(l2)}, PnL: +${prePnl2.toFixed(0)})`,
    }
  }

  if (Math.max(b1, b2) < 500 && prePnl1 > 100 && prePnl2 < -100) {
    return {
      winner: t1,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL MICRO SAFE',
      pattern: 'TNPL_MICRO_SAFE',
      reason: `TNPL Micro Liquidity Bookie Safe on ${t1} (PnL: +${prePnl1.toFixed(0)} vs ${prePnl2.toFixed(0)})`,
    }
  }
  if (Math.max(b1, b2) < 500 && prePnl2 > 100 && prePnl1 < -100) {
    return {
      winner: t2,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL MICRO SAFE',
      pattern: 'TNPL_MICRO_SAFE',
      reason: `TNPL Micro Liquidity Bookie Safe on ${t2} (PnL: +${prePnl2.toFixed(0)} vs ${prePnl1.toFixed(0)})`,
    }
  }

  if (b1 !== b2 && (b1 > 0 || b2 > 0)) {
    const win = b1 > b2 ? t1 : t2
    return {
      winner: win,
      tier: 'TNPL_TOSS_SPECIAL',
      algoName: '🇮🇳 TNPL Toss Special Algorithm',
      verdictTag: 'TNPL SMART INFLOW',
      pattern: 'TNPL_SMART_INFLOW',
      reason: `TNPL Smart Money Inflow on ${win} (₹${fmtVol(Math.max(b1, b2))} Back, Lead: ${backRatio.toFixed(1)}x)`,
    }
  }

  return null
}

export function getTheHundredTossPrediction({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, backRatio, trap, stronger, isLayAbsorbed1, isLayAbsorbed2 }) {
  if (isLayAbsorbed1 && !isLayAbsorbed2 && prePnl1 > 1500) {
    return {
      winner: t1,
      tier: 'HUNDRED_TOSS_SPECIAL',
      algoName: '🏴󠁧󠁢󠁥󠁮󠁧󠁿 The Hundred Toss Algorithm',
      verdictTag: 'HUNDRED BOOKIE SHIELD',
      pattern: 'HUNDRED_BOOKIE_SHIELD',
      reason: `The Hundred Lay Shield on ${t1} (Lay: ₹${fmtVol(l1)}, PnL: +${prePnl1.toFixed(0)})`,
    }
  }
  if (isLayAbsorbed2 && !isLayAbsorbed1 && prePnl2 > 1500) {
    return {
      winner: t2,
      tier: 'HUNDRED_TOSS_SPECIAL',
      algoName: '🏴󠁧󠁢󠁥󠁮󠁧󠁿 The Hundred Toss Algorithm',
      verdictTag: 'HUNDRED BOOKIE SHIELD',
      pattern: 'HUNDRED_BOOKIE_SHIELD',
      reason: `The Hundred Lay Shield on ${t2} (Lay: ₹${fmtVol(l2)}, PnL: +${prePnl2.toFixed(0)})`,
    }
  }

  if (trap === 'none' && backRatio <= 1.55 && prePnl1 > 0 && prePnl2 < 0 && stronger && teamEq(stronger, t1)) {
    return {
      winner: t1,
      tier: 'HUNDRED_TOSS_SPECIAL',
      algoName: '🏴󠁧󠁢󠁥󠁮󠁧󠁿 The Hundred Toss Algorithm',
      verdictTag: 'HUNDRED STRONGER SAFE',
      pattern: 'HUNDRED_STRONGER_SAFE',
      reason: `The Hundred Stronger Safe on ${t1} (PnL: +${prePnl1.toFixed(0)})`,
    }
  }
  if (trap === 'none' && backRatio <= 1.55 && prePnl2 > 0 && prePnl1 < 0 && stronger && teamEq(stronger, t2)) {
    return {
      winner: t2,
      tier: 'HUNDRED_TOSS_SPECIAL',
      algoName: '🏴󠁧󠁢󠁥󠁮󠁧󠁿 The Hundred Toss Algorithm',
      verdictTag: 'HUNDRED STRONGER SAFE',
      pattern: 'HUNDRED_STRONGER_SAFE',
      reason: `The Hundred Stronger Safe on ${t2} (PnL: +${prePnl2.toFixed(0)})`,
    }
  }

  if (b1 !== b2 && (b1 > 0 || b2 > 0)) {
    const win = b1 > b2 ? t1 : t2
    return {
      winner: win,
      tier: 'HUNDRED_TOSS_SPECIAL',
      algoName: '🏴󠁧󠁢󠁥󠁮󠁧󠁿 The Hundred Toss Algorithm',
      verdictTag: 'HUNDRED SMART INFLOW',
      pattern: 'HUNDRED_SMART_INFLOW',
      reason: `The Hundred Smart Inflow on ${win} (₹${fmtVol(Math.max(b1, b2))} Back, Lead: ${backRatio.toFixed(1)}x)`,
    }
  }

  return null
}

export function isWomensAsiaCup(compName, team1, team2) {
  const comp = String(compName || '').toLowerCase()
  return comp.includes('asia cup') && (
    comp.includes('women') || /(?:\bw\b|women)/i.test(`${team1 || ''} ${team2 || ''}`)
  )
}

const ASIA_ASSOCIATES = ['indonesia', 'hong kong', 'thailand', 'nepal', 'malaysia']
export function isAsiaAssociate(team) {
  const t = (team || '').toLowerCase()
  return ASIA_ASSOCIATES.some((a) => t.includes(a))
}

export function getWomensAsiaCupTossPrediction({ t1, t2, b1, b2, prePnl1, prePnl2, stronger, supRatio }) {
  const totBack = b1 + b2

  if (Math.max(b1, b2) < 50) {
    if (b1 === 0 && prePnl1 > 0) {
      return {
        winner: t1,
        tier: 'WOMENS_ASIA_CUP_SPECIAL',
        algoName: "👑 Women's Asia Cup Toss Algorithm",
        verdictTag: 'ASIA CUP ZERO-BACK PROFIT',
        pattern: 'ASIA_CUP_ZERO_BACK_PROFIT',
        reason: `Asia Cup Zero-Back Pure Profit on ${t1} (PnL: +${prePnl1.toFixed(0)})`,
      }
    }
    if (b2 === 0 && prePnl2 > 0) {
      return {
        winner: t2,
        tier: 'WOMENS_ASIA_CUP_SPECIAL',
        algoName: "👑 Women's Asia Cup Toss Algorithm",
        verdictTag: 'ASIA CUP ZERO-BACK PROFIT',
        pattern: 'ASIA_CUP_ZERO_BACK_PROFIT',
        reason: `Asia Cup Zero-Back Pure Profit on ${t2} (PnL: +${prePnl2.toFixed(0)})`,
      }
    }
  }

  if (totBack >= 2000 && Math.max(b1, b2) >= 3 * Math.min(b1, b2)) {
    if (prePnl1 > 1000 && prePnl2 < -1000 && !isAsiaAssociate(t1)) {
      return {
        winner: t1,
        tier: 'WOMENS_ASIA_CUP_SPECIAL',
        algoName: "👑 Women's Asia Cup Toss Algorithm",
        verdictTag: 'ASIA CUP TRAP FADE 🚨',
        pattern: 'ASIA_CUP_TRAP_FADE',
        reason: `Asia Cup Bookmaker Deficit on ${t2} (PnL: ${prePnl2.toFixed(0)}) -> Faded to Safe Side ${t1} (+${prePnl1.toFixed(0)})`,
      }
    }
    if (prePnl2 > 1000 && prePnl1 < -1000 && !isAsiaAssociate(t2)) {
      return {
        winner: t2,
        tier: 'WOMENS_ASIA_CUP_SPECIAL',
        algoName: "👑 Women's Asia Cup Toss Algorithm",
        verdictTag: 'ASIA CUP TRAP FADE 🚨',
        pattern: 'ASIA_CUP_TRAP_FADE',
        reason: `Asia Cup Bookmaker Deficit on ${t1} (PnL: ${prePnl1.toFixed(0)}) -> Faded to Safe Side ${t2} (+${prePnl2.toFixed(0)})`,
      }
    }
  }

  const synTarget = stronger || ''
  const synRatio = Number(supRatio || 1)
  const isT1 = synTarget && (synTarget.toLowerCase().includes((t1 || '').toLowerCase()) || (t1 || '').toLowerCase().includes(synTarget.toLowerCase()))
  const isT2 = synTarget && (synTarget.toLowerCase().includes((t2 || '').toLowerCase()) || (t2 || '').toLowerCase().includes(synTarget.toLowerCase()))
  const synMatchesBookieSafe = (isT1 && prePnl1 > prePnl2) || (isT2 && prePnl2 > prePnl1)

  if (synTarget && (synRatio >= 1.25 || (synRatio >= 1.05 && synMatchesBookieSafe))) {
    if (isT1) {
      return {
        winner: t1,
        tier: 'WOMENS_ASIA_CUP_SPECIAL',
        algoName: "👑 Women's Asia Cup Toss Algorithm",
        verdictTag: 'ASIA CUP SMART SUPPORT 💎',
        pattern: 'ASIA_CUP_SMART_SUPPORT',
        reason: `Asia Cup Smart Synthetic Support on ${t1} (${synRatio.toFixed(1)}x Lead)`,
      }
    }
    if (isT2) {
      return {
        winner: t2,
        tier: 'WOMENS_ASIA_CUP_SPECIAL',
        algoName: "👑 Women's Asia Cup Toss Algorithm",
        verdictTag: 'ASIA CUP SMART SUPPORT 💎',
        pattern: 'ASIA_CUP_SMART_SUPPORT',
        reason: `Asia Cup Smart Synthetic Support on ${t2} (${synRatio.toFixed(1)}x Lead)`,
      }
    }
  }

  const win = b1 >= b2 ? t1 : t2
  return {
    winner: win,
    tier: 'WOMENS_ASIA_CUP_SPECIAL',
    algoName: "👑 Women's Asia Cup Toss Algorithm",
    verdictTag: 'ASIA CUP INFLOW FALLBACK',
    pattern: 'ASIA_CUP_INFLOW_FALLBACK',
    reason: `Asia Cup Inflow Leader Fallback on ${win}`,
  }
}

export function getWomensTossPrediction({
  comp = '',
  t1,
  t2,
  b1,
  b2,
  l1,
  l2,
  prePnl1,
  prePnl2,
  backRatio,
  stronger,
  supRatio,
  syntheticSupport,
  snap,
}) {
  const organicTarget = stronger || snap?.syntheticSupport?.strongerTeam
  const organicRatio = supRatio ?? snap?.syntheticSupport?.supportRatio ?? 1
  if (Math.max(b1, b2) < 50 && organicRatio >= 1.25 && (
    (b1 > b2 && teamEq(organicTarget, t1)) ||
    (b2 > b1 && teamEq(organicTarget, t2))
  )) {
    const winner = b1 > b2 ? t1 : t2
    return {
      winner, tier: 'WOMENS_TOSS_SPECIAL', algoName: "Women's Toss Algorithm",
      verdictTag: 'WOMENS ORGANIC INFLOW', pattern: 'WOMENS_ORGANIC_INFLOW',
      reason: `Low-volume back flow and synthetic support agree on ${winner}; zero opposing back is not positive evidence.`,
    }
  }

  // Guard: targeted lay-dump against one team (l >= 500, >= 2.5x own back, >= 4x opp lay)
  // while opponent leads back flow > 2x & synthetic support >= 2.5x.
  const synTarget = stronger || snap?.syntheticSupport?.strongerTeam || syntheticSupport?.strongerTeam
  const synRatio = supRatio || snap?.syntheticSupport?.supportRatio || syntheticSupport?.supportRatio || 1
  if (l1 >= 500 && l1 >= 2.5 * b1 && l1 >= 4 * l2 && b2 > b1 * 2 && synRatio >= 2.5 && synTarget && teamEq(synTarget, t2)) {
    return {
      winner: t2, tier: 'WOMENS_TOSS_SPECIAL', algoName: "Women's T20 Toss Algorithm",
      verdictTag: 'WOMENS LAY DUMP FADE', pattern: 'WOMENS_LAY_DUMP_FADE',
      reason: `One-sided lay dump on ${t1} (₹${fmtVol(l1)} Lay) contradicted by ${synRatio.toFixed(1)}x synthetic support on ${t2}.`,
    }
  }
  if (l2 >= 500 && l2 >= 2.5 * b2 && l2 >= 4 * l1 && b1 > b2 * 2 && synRatio >= 2.5 && synTarget && teamEq(synTarget, t1)) {
    return {
      winner: t1, tier: 'WOMENS_TOSS_SPECIAL', algoName: "Women's T20 Toss Algorithm",
      verdictTag: 'WOMENS LAY DUMP FADE', pattern: 'WOMENS_LAY_DUMP_FADE',
      reason: `One-sided lay dump on ${t2} (₹${fmtVol(l2)} Lay) contradicted by ${synRatio.toFixed(1)}x synthetic support on ${t1}.`,
    }
  }

  if (comp && /twenty20|t20/.test(comp) && (
    (prePnl1 > 1000 && prePnl2 < -1000) ||
    (prePnl2 > 1000 && prePnl1 < -1000)
  )) {
    const winner = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner, tier: 'WOMENS_TOSS_SPECIAL', algoName: "Women's T20 Toss Algorithm",
      verdictTag: 'WOMENS EXPOSURE CONFLICT', pattern: 'WOMENS_EXPOSURE_CONFLICT',
      reason: `Women's T20 large opposing P/L exposures override synthetic support: ${winner} has the higher P/L.`,
    }
  }

  if (Math.max(b1, b2) < 50) {
    if (b1 === 0 && prePnl1 > 0) {
      return {
        winner: t1,
        tier: 'WOMENS_TOSS_SPECIAL',
        algoName: "👩 Women's T20 Toss Algorithm",
        verdictTag: 'WOMENS ZERO-BACK PROFIT',
        pattern: 'WOMENS_ZERO_BACK_PROFIT',
        reason: `Women's Zero-Back Pure Profit on ${t1} (PnL: +${prePnl1.toFixed(0)})`,
      }
    }
    if (b2 === 0 && prePnl2 > 0) {
      return {
        winner: t2,
        tier: 'WOMENS_TOSS_SPECIAL',
        algoName: "👩 Women's T20 Toss Algorithm",
        verdictTag: 'WOMENS ZERO-BACK PROFIT',
        pattern: 'WOMENS_ZERO_BACK_PROFIT',
        reason: `Women's Zero-Back Pure Profit on ${t2} (PnL: +${prePnl2.toFixed(0)})`,
      }
    }
  }

  const resistanceSupportLimit = comp.includes('caribbean') ? 2.5 : 2.0

  if (l1 >= 200 && prePnl1 < -400 && prePnl2 > 400 && b2 >= 400 && (synRatio < resistanceSupportLimit || !synTarget || !teamEq(synTarget, t1))) {
    return {
      winner: t2,
      tier: 'WOMENS_TOSS_SPECIAL',
      algoName: "👩 Women's Toss Algorithm",
      verdictTag: 'WOMENS BOOKMAKER SHIELD 🛡️',
      pattern: 'WOMENS_BOOKIE_SHIELD',
      reason: `Women's Lay Resistance on ${t1} (₹${fmtVol(l1)} Lay, PnL: ${prePnl1.toFixed(0)}) Faded to Bookie Safe Side ${t2} (+${prePnl2.toFixed(0)})`,
    }
  }
  if (l2 >= 200 && prePnl2 < -400 && prePnl1 > 400 && b1 >= 400 && (synRatio < resistanceSupportLimit || !synTarget || !teamEq(synTarget, t2))) {
    return {
      winner: t1,
      tier: 'WOMENS_TOSS_SPECIAL',
      algoName: "👩 Women's Toss Algorithm",
      verdictTag: 'WOMENS BOOKMAKER SHIELD 🛡️',
      pattern: 'WOMENS_BOOKIE_SHIELD',
      reason: `Women's Lay Resistance on ${t2} (₹${fmtVol(l2)} Lay, PnL: ${prePnl2.toFixed(0)}) Faded to Bookie Safe Side ${t1} (+${prePnl1.toFixed(0)})`,
    }
  }

  const bRatio = backRatio ?? (Math.min(b1, b2) > 0 ? Math.max(b1, b2) / Math.min(b1, b2) : 1)

  const isT1 = synTarget && (synTarget.toLowerCase().includes((t1 || '').toLowerCase()) || (t1 || '').toLowerCase().includes(synTarget.toLowerCase()))
  const isT2 = synTarget && (synTarget.toLowerCase().includes((t2 || '').toLowerCase()) || (t2 || '').toLowerCase().includes(synTarget.toLowerCase()))
  const synMatchesBookieSafe = (isT1 && prePnl1 > prePnl2) || (isT2 && prePnl2 > prePnl1)

  if (synTarget && (synRatio >= 1.25 || (synRatio >= 1.01 && synMatchesBookieSafe))) {
    if (isT1) {
      return {
        winner: t1,
        tier: 'WOMENS_TOSS_SPECIAL',
        algoName: "👩 Women's Toss Algorithm",
        verdictTag: 'WOMENS SMART SUPPORT 💎',
        pattern: 'WOMENS_SMART_SUPPORT',
        reason: `Women's Smart Synthetic Support on ${t1} (${Number(synRatio).toFixed(1)}x Lead)`,
      }
    }
    if (isT2) {
      return {
        winner: t2,
        tier: 'WOMENS_TOSS_SPECIAL',
        algoName: "👩 Women's Toss Algorithm",
        verdictTag: 'WOMENS SMART SUPPORT 💎',
        pattern: 'WOMENS_SMART_SUPPORT',
        reason: `Women's Smart Synthetic Support on ${t2} (${Number(synRatio).toFixed(1)}x Lead)`,
      }
    }
  }

  if (b1 !== b2 && (b1 > 0 || b2 > 0)) {
    let win = b1 > b2 ? t1 : t2
    if (bRatio < 1.25 && Math.abs(prePnl1 - prePnl2) > 10) {
      win = prePnl1 > prePnl2 ? t1 : t2
    }
    return {
      winner: win,
      tier: 'WOMENS_TOSS_SPECIAL',
      algoName: "👩 Women's Toss Algorithm",
      verdictTag: 'WOMENS SMART INFLOW',
      pattern: 'WOMENS_SMART_INFLOW',
      reason: `Women's Inflow on ${win} (₹${fmtVol(Math.max(b1, b2))} Back, Lead: ${bRatio.toFixed(1)}x)`,
    }
  }

  if (prePnl1 !== prePnl2) {
    const win = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner: win,
      tier: 'WOMENS_TOSS_SPECIAL',
      algoName: "👩 Women's T20 Toss Algorithm",
      verdictTag: 'WOMENS BOOKIE SAFE',
      pattern: 'WOMENS_BOOKIE_SAFE',
      reason: `Women's Bookie Safe Exposure on ${win}`,
    }
  }

  return null
}

export function getECSTossPrediction({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, supRatio = 1, totBack = b1 + b2, trap }) {
  const result = (winner, pattern, reason) => ({
    winner, pattern, reason, tier: 'EUROPEAN_TOSS_SPECIAL',
    algoName: 'European T20 Toss Algorithm', verdictTag: pattern.replaceAll('_', ' '),
  })

  if (l1 >= 100 && l1 >= 2.5 * l2 && prePnl1 < 0) {
    return result(t2, 'ECS_LAY_DUMP_FADE', `One-sided lay resistance and negative P/L on ${t1}; prefer ${t2}.`)
  }
  if (l2 >= 100 && l2 >= 2.5 * l1 && prePnl2 < 0) {
    return result(t1, 'ECS_LAY_DUMP_FADE', `One-sided lay resistance and negative P/L on ${t2}; prefer ${t1}.`)
  }

  if (trap === 'high' && (totBack < 350 || l1 + l2 < 50) && prePnl1 !== prePnl2) {
    const winner = prePnl1 > prePnl2 ? t1 : t2
    return result(winner, 'ECS_LOW_LIQUIDITY_EXPOSURE', `Sparse European market flow under a high trap flag; use exposure balance on ${winner}.`)
  }

  if (supRatio < 4 && ((prePnl1 > 800 && prePnl2 < -800) || (prePnl2 > 800 && prePnl1 < -800))) {
    const winner = prePnl1 > prePnl2 ? t1 : t2
    return result(winner, 'ECS_EXPOSURE_CONFLICT', `Large opposing P/L exposures with moderate synthetic support; prefer ${winner}.`)
  }

  if (b1 !== b2) {
    const winner = b1 > b2 ? t1 : t2
    return result(winner, 'ECS_BACK_FLOW', `European back-flow leader ${winner}; no team-name winner assumption.`)
  }
  if (prePnl1 !== prePnl2) {
    const winner = prePnl1 > prePnl2 ? t1 : t2
    return result(winner, 'ECS_EXPOSURE_FALLBACK', `Equal back flows; exposure balance favours ${winner}.`)
  }
  return null
}

export function getMetroBankTossPrediction({ t1, t2, b1, b2, prePnl1, prePnl2 }) {
  if (prePnl1 > 0 && prePnl2 < 0) {
    return {
      winner: t1,
      tier: 'METRO_BANK_SPECIAL',
      algoName: '🏆 Metro Bank One Day Cup Algorithm',
      verdictTag: 'METRO BANK BOOKIE SAFE',
      pattern: 'METRO_BANK_BOOKIE_SAFE',
      reason: `Metro Bank Bookie Safe Side on ${t1} (P/L: +${prePnl1.toFixed(0)} vs ${t2}: ${prePnl2.toFixed(0)})`,
    }
  }
  if (prePnl2 > 0 && prePnl1 < 0) {
    return {
      winner: t2,
      tier: 'METRO_BANK_SPECIAL',
      algoName: '🏆 Metro Bank One Day Cup Algorithm',
      verdictTag: 'METRO BANK BOOKIE SAFE',
      pattern: 'METRO_BANK_BOOKIE_SAFE',
      reason: `Metro Bank Bookie Safe Side on ${t2} (P/L: +${prePnl2.toFixed(0)} vs ${t1}: ${prePnl1.toFixed(0)})`,
    }
  }
  const win = b1 >= b2 ? t1 : t2
  return {
    winner: win,
    tier: 'METRO_BANK_SPECIAL',
    algoName: '🏆 Metro Bank One Day Cup Algorithm',
    verdictTag: 'METRO BANK INFLOW LEADER',
    pattern: 'METRO_BANK_INFLOW',
    reason: `Metro Bank Inflow Leader on ${win} (₹${Math.round(Math.max(b1, b2))} Back)`,
  }
}

export function getIntlTossPrediction({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, backRatio, b1Pct, b2Pct, totBack, trap, bookieFav, supRatio, stronger, comp }) {
  const totalBack = totBack ?? (b1 + b2)
  const synRatio = supRatio || 1
  const isOdi = comp && (comp.includes('one day') || comp.includes('odi'))

  if (isOdi && backRatio < 1.25 && Math.min(b1, b2) >= 500) {
    if (l1 >= 100 && l1 >= 2.5 * l2) {
      return {
        winner: t2, tier: 'INTL_TOSS_SPECIAL', algoName: 'ODI Toss Algorithm',
        verdictTag: 'ODI BALANCED-BACK LAY RESISTANCE', pattern: 'ODI_BALANCED_LAY_RESISTANCE',
        reason: `Near-balanced ODI back flows; one-sided lay resistance on ${t1} favours ${t2}.`,
      }
    }
    if (l2 >= 100 && l2 >= 2.5 * l1) {
      return {
        winner: t1, tier: 'INTL_TOSS_SPECIAL', algoName: 'ODI Toss Algorithm',
        verdictTag: 'ODI BALANCED-BACK LAY RESISTANCE', pattern: 'ODI_BALANCED_LAY_RESISTANCE',
        reason: `Near-balanced ODI back flows; one-sided lay resistance on ${t2} favours ${t1}.`,
      }
    }
  }

  if (isOdi) {
    if ((b2 >= b1 * 5 || b2Pct >= 0.85) && prePnl2 < -600 && prePnl1 > 600 && l1 >= b1) {
      return {
        winner: t1,
        tier: 'INTL_TOSS_SPECIAL',
        algoName: '🌍 International Toss Special Algorithm',
        verdictTag: 'ODI TRAP OVERLOAD FADE 🚨',
        pattern: 'ODI_TRAP_FADE',
        reason: `ODI Public Trap Overload on ${t2} (${backRatio.toFixed(1)}x Lead, PnL: ${prePnl2.toFixed(0)}) Faded to Bookie Safe Underdog ${t1} (+${prePnl1.toFixed(0)})`,
      }
    }
    if ((b1 >= b2 * 5 || b1Pct >= 0.85) && prePnl1 < -600 && prePnl2 > 600 && l2 >= b2) {
      return {
        winner: t2,
        tier: 'INTL_TOSS_SPECIAL',
        algoName: '🌍 International Toss Special Algorithm',
        verdictTag: 'ODI TRAP OVERLOAD FADE 🚨',
        pattern: 'ODI_TRAP_FADE',
        reason: `ODI Public Trap Overload on ${t1} (${backRatio.toFixed(1)}x Lead, PnL: ${prePnl1.toFixed(0)}) Faded to Bookie Safe Underdog ${t2} (+${prePnl2.toFixed(0)})`,
      }
    }
  }

  if (prePnl1 > 500 && prePnl2 < -500 && b2 > b1 && synRatio <= 1.25) {
    return {
      winner: t1,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL BOOKMAKER TRAP FADE 🚨',
      pattern: 'INTL_TRAP_FADE',
      reason: `Intl Retail Loading Deficit on ${t2} (PnL: ${prePnl2.toFixed(0)}) Faded to Bookie Safe Side ${t1} (+${prePnl1.toFixed(0)})`,
    }
  }
  if (prePnl2 > 500 && prePnl1 < -500 && b1 > b2 && synRatio <= 1.25) {
    return {
      winner: t2,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL BOOKMAKER TRAP FADE 🚨',
      pattern: 'INTL_TRAP_FADE',
      reason: `Intl Retail Loading Deficit on ${t1} (PnL: ${prePnl1.toFixed(0)}) Faded to Bookie Safe Side ${t2} (+${prePnl2.toFixed(0)})`,
    }
  }

  if (trap === 'high' && b1 > b2 && prePnl1 < -450 && prePnl2 > 450 && l2 <= 100 && bookieFav && teamEq(bookieFav, t2)) {
    return {
      winner: t2,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL TRAP COUNTER',
      pattern: 'INTL_TRAP_COUNTER',
      reason: `Intl High Trap Counter on ${t1} (PnL: ${prePnl1.toFixed(0)}) -> Bookie Safe Side ${t2} (+${prePnl2.toFixed(0)})`,
    }
  }
  if (trap === 'high' && b2 > b1 && prePnl2 < -450 && prePnl1 > 450 && l1 <= 100 && bookieFav && teamEq(bookieFav, t1)) {
    return {
      winner: t1,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL TRAP COUNTER',
      pattern: 'INTL_TRAP_COUNTER',
      reason: `Intl High Trap Counter on ${t2} (PnL: ${prePnl2.toFixed(0)}) -> Bookie Safe Side ${t1} (+${prePnl1.toFixed(0)})`,
    }
  }

  if (synRatio >= 2.5 && stronger) {
    if (teamEq(stronger, t1) && b1 >= b2 * 2.5 && b1 >= 500) {
      return {
        winner: t1,
        tier: 'INTL_TOSS_SPECIAL',
        algoName: '🌍 International Toss Special Algorithm',
        verdictTag: 'INTL SMART SUPPORT 💎',
        pattern: 'INTL_SMART_SUPPORT',
        reason: `Intl Strong Synthetic Support on ${t1} (${synRatio.toFixed(1)}x Lead, ₹${fmtVol(b1)} Back)`,
      }
    }
    if (teamEq(stronger, t2) && b2 >= b1 * 2.5 && b2 >= 500) {
      return {
        winner: t2,
        tier: 'INTL_TOSS_SPECIAL',
        algoName: '🌍 International Toss Special Algorithm',
        verdictTag: 'INTL SMART SUPPORT 💎',
        pattern: 'INTL_SMART_SUPPORT',
        reason: `Intl Strong Synthetic Support on ${t2} (${synRatio.toFixed(1)}x Lead, ₹${fmtVol(b2)} Back)`,
      }
    }
  }

  const shieldLayRatio = isOdi ? 1.8 : 2.5
  if (bookieFav && teamEq(bookieFav, t1) && prePnl1 > 300 && l1 > l2 * shieldLayRatio && b1 >= b2 * 0.3) {
    return {
      winner: t1,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL BOOKIE SHIELD 🛡️',
      pattern: 'INTL_BOOKIE_SHIELD',
      reason: `Intl Heavy Lay Absorption Lead on ${t1} (₹${l1.toFixed(0)} Lay) -> Safe Winner`,
    }
  }
  if (bookieFav && teamEq(bookieFav, t2) && prePnl2 > 300 && l2 > l1 * shieldLayRatio && b2 >= b1 * 0.3) {
    return {
      winner: t2,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL BOOKIE SHIELD 🛡️',
      pattern: 'INTL_BOOKIE_SHIELD',
      reason: `Intl Heavy Lay Absorption Lead on ${t2} (₹${l2.toFixed(0)} Lay) -> Safe Winner`,
    }
  }

  if ((b1Pct >= 0.90 || backRatio >= 9.0) && b1 > b2 && prePnl1 < 0 && l2 <= 50 && totalBack > 200) {
    return {
      winner: t2,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL OVERLOAD FADE 🚨',
      pattern: 'INTL_OVERLOAD_FADE',
      reason: `Intl Public Overload Fade on ${t1} -> Faded to ${t2}`,
    }
  }
  if ((b2Pct >= 0.90 || backRatio >= 9.0) && b2 > b1 && prePnl2 < 0 && l1 <= 50 && totalBack > 200) {
    return {
      winner: t1,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL OVERLOAD FADE 🚨',
      pattern: 'INTL_OVERLOAD_FADE',
      reason: `Intl Public Overload Fade on ${t2} -> Faded to ${t1}`,
    }
  }

  if (b1 !== b2 && (b1 > 0 || b2 > 0)) {
    const win = b1 > b2 ? t1 : t2
    return {
      winner: win,
      tier: 'INTL_TOSS_SPECIAL',
      algoName: '🌍 International Toss Special Algorithm',
      verdictTag: 'INTL SMART INFLOW',
      pattern: 'INTL_SMART_INFLOW',
      reason: `Intl Inflow on ${win} (₹${fmtVol(Math.max(b1, b2))} Back, Lead: ${backRatio.toFixed(1)}x)`,
    }
  }

  return null
}

export function getKeralaTossPrediction({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, backRatio }) {
  if (l1 >= 50 && l1 >= b1 * 1.8 && l1 > l2) {
    return {
      winner: t2,
      tier: 'KERALA_TOSS_SPECIAL',
      algoName: '🌴 Kerala Toss Special Algorithm',
      verdictTag: 'KERALA LAY RESISTANCE',
      pattern: 'KERALA_LAY_RESISTANCE',
      reason: `Kerala Pre-Match Lay Resistance on ${t1} (₹${fmtVol(l1)} Lay) -> Faded to ${t2}`,
    }
  }
  if (l2 >= 50 && l2 >= b2 * 1.8 && l2 > l1) {
    return {
      winner: t1,
      tier: 'KERALA_TOSS_SPECIAL',
      algoName: '🌴 Kerala Toss Special Algorithm',
      verdictTag: 'KERALA LAY RESISTANCE',
      pattern: 'KERALA_LAY_RESISTANCE',
      reason: `Kerala Pre-Match Lay Resistance on ${t2} (₹${fmtVol(l2)} Lay) -> Faded to ${t1}`,
    }
  }
  if (b1 > b2 && l1 > l2 && prePnl1 < prePnl2) {
    return {
      winner: t1,
      tier: 'KERALA_TOSS_SPECIAL',
      algoName: '🌴 Kerala Toss Special Algorithm',
      verdictTag: 'KERALA DUAL ADVANTAGE',
      pattern: 'KERALA_DUAL_ADVANTAGE',
      reason: `Kerala Dual Back+Lay Lead on ${t1}`,
    }
  }
  if (b2 > b1 && l2 > l1 && prePnl2 < prePnl1) {
    return {
      winner: t2,
      tier: 'KERALA_TOSS_SPECIAL',
      algoName: '🌴 Kerala Toss Special Algorithm',
      verdictTag: 'KERALA DUAL ADVANTAGE',
      pattern: 'KERALA_DUAL_ADVANTAGE',
      reason: `Kerala Dual Back+Lay Lead on ${t2}`,
    }
  }
  if (b1 !== b2 && (b1 > 0 || b2 > 0) && (b1 > b2 ? l1 < b1 * 1.5 : l2 < b2 * 1.5)) {
    const win = b1 > b2 ? t1 : t2
    return {
      winner: win,
      tier: 'KERALA_TOSS_SPECIAL',
      algoName: '🌴 Kerala Toss Special Algorithm',
      verdictTag: 'KERALA SMART INFLOW',
      pattern: 'KERALA_SMART_INFLOW',
      reason: `Kerala Inflow on ${win} (₹${fmtVol(Math.max(b1, b2))} Back, Lead: ${backRatio.toFixed(1)}x)`,
    }
  }
  if (prePnl1 !== prePnl2) {
    const win = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner: win,
      tier: 'KERALA_TOSS_SPECIAL',
      algoName: '🌴 Kerala Toss Special Algorithm',
      verdictTag: 'KERALA BOOKIE SAFE',
      pattern: 'KERALA_BOOKIE_SAFE',
      reason: `Kerala Bookie Safe Side on ${win}`,
    }
  }
  return null
}

export function getDelhiTossPrediction({ t1, t2, prePnl1, prePnl2 }) {
  if (prePnl1 !== prePnl2) {
    const win = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner: win,
      tier: 'DELHI_TOSS_SPECIAL',
      algoName: '🇮🇳 Delhi Premier Toss Algorithm',
      verdictTag: 'DELHI BOOKIE SAFE',
      pattern: 'DELHI_BOOKIE_SAFE',
      reason: `Delhi Bookie Exposure Safe Side on ${win}`,
    }
  }
  return null
}

export function getUPTossPrediction({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, backRatio }) {
  if (b1 > b2 && l1 > l2 && prePnl1 < prePnl2) {
    return {
      winner: t1,
      tier: 'UP_TOSS_SPECIAL',
      algoName: '🇮🇳 UP T20 Toss Algorithm',
      verdictTag: 'UP DUAL ADVANTAGE',
      pattern: 'UP_DUAL_ADVANTAGE',
      reason: `UP Dual Inflow & Lay Pressure on ${t1}`,
    }
  }
  if (b2 > b1 && l2 > l1 && prePnl2 < prePnl1) {
    return {
      winner: t2,
      tier: 'UP_TOSS_SPECIAL',
      algoName: '🇮🇳 UP T20 Toss Algorithm',
      verdictTag: 'UP DUAL ADVANTAGE',
      pattern: 'UP_DUAL_ADVANTAGE',
      reason: `UP Dual Inflow & Lay Pressure on ${t2}`,
    }
  }
  if (b1 !== b2 && (b1 > 0 || b2 > 0)) {
    const win = b1 > b2 ? t1 : t2
    return {
      winner: win,
      tier: 'UP_TOSS_SPECIAL',
      algoName: '🇮🇳 UP T20 Toss Algorithm',
      verdictTag: 'UP SMART INFLOW',
      pattern: 'UP_SMART_INFLOW',
      reason: `UP Smart Volume Inflow on ${win} (₹${fmtVol(Math.max(b1, b2))} Back, Lead: ${backRatio.toFixed(1)}x)`,
    }
  }
  if (prePnl1 !== prePnl2) {
    const win = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner: win,
      tier: 'UP_TOSS_SPECIAL',
      algoName: '🇮🇳 UP T20 Toss Algorithm',
      verdictTag: 'UP BOOKIE SAFE',
      pattern: 'UP_BOOKIE_SAFE',
      reason: `UP Bookie Exposure Safe Side on ${win}`,
    }
  }
  return null
}

export function getSriLankaTossPrediction({ t1, t2, prePnl1, prePnl2 }) {
  if (prePnl1 !== prePnl2) {
    const win = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner: win,
      tier: 'SRILANKA_TOSS_SPECIAL',
      algoName: '🇱🇰 Sri Lanka Toss Algorithm',
      verdictTag: 'SRILANKA BOOKIE SAFE',
      pattern: 'SRILANKA_BOOKIE_SAFE',
      reason: `Sri Lanka Bookie Exposure Safe Side on ${win}`,
    }
  }
  return null
}

export function getSherEPunjabTossPrediction({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, isZeroBack1, isZeroBack2 }) {
  if (l1 >= 50 && l1 >= b1 * 1.5 && b2 > b1 && l2 <= 20) {
    return {
      winner: t2,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB LAY DUMP FADE 🚨',
      pattern: 'PUNJAB_LAY_DUMP_FADE',
      reason: `Sher-e-Punjab Lay Resistance Dump on ${t1} (₹${fmtVol(l1)} Lay vs ₹${fmtVol(l2)}) -> Faded to ${t2}`,
    }
  }
  if (l2 >= 50 && l2 >= b2 * 1.5 && b1 > b2 && l1 <= 20) {
    return {
      winner: t1,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB LAY DUMP FADE 🚨',
      pattern: 'PUNJAB_LAY_DUMP_FADE',
      reason: `Sher-e-Punjab Lay Resistance Dump on ${t2} (₹${fmtVol(l2)} Lay vs ₹${fmtVol(l1)}) -> Faded to ${t1}`,
    }
  }

  if (l1 >= 25 && l1 >= b1 * 3.0 && prePnl1 > 0 && prePnl2 < 0 && b2 >= b1 * 5.0) {
    return {
      winner: t1,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB BOOKIE SHIELD',
      pattern: 'PUNJAB_BOOKIE_SHIELD',
      reason: `Sher-e-Punjab Lay Shield on ${t1} (Lay: ₹${fmtVol(l1)}, PnL: +${prePnl1.toFixed(0)})`,
    }
  }
  if (l2 >= 25 && l2 >= b2 * 3.0 && prePnl2 > 0 && prePnl1 < 0 && b1 >= b2 * 5.0) {
    return {
      winner: t2,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB BOOKIE SHIELD',
      pattern: 'PUNJAB_BOOKIE_SHIELD',
      reason: `Sher-e-Punjab Lay Shield on ${t2} (Lay: ₹${fmtVol(l2)}, PnL: +${prePnl2.toFixed(0)})`,
    }
  }

  if (prePnl1 !== prePnl2 && (prePnl1 < 0 || prePnl2 < 0)) {
    const win = prePnl1 > prePnl2 ? t1 : t2
    return {
      winner: win,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB BOOKIE SAFE',
      pattern: 'PUNJAB_BOOKIE_SAFE',
      reason: `Sher-e-Punjab Bookie Exposure Safe Side on ${win} (Fade Public)`,
    }
  }
  if (isZeroBack1 && prePnl1 > 0) {
    return {
      winner: t1,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB ZERO-BACK',
      pattern: 'PUNJAB_ZERO_BACK',
      reason: `Sher-e-Punjab Pure Profit on ${t1} (Zero Back Exposure)`,
    }
  }
  if (isZeroBack2 && prePnl2 > 0) {
    return {
      winner: t2,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB ZERO-BACK',
      pattern: 'PUNJAB_ZERO_BACK',
      reason: `Sher-e-Punjab Pure Profit on ${t2} (Zero Back Exposure)`,
    }
  }
  if (b1 < b2 && b1 > 0) {
    return {
      winner: t1,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB UNDERDOG FADE',
      pattern: 'PUNJAB_UNDERDOG_FADE',
      reason: `Sher-e-Punjab Public Overload Fade to ${t1}`,
    }
  }
  if (b2 < b1 && b2 > 0) {
    return {
      winner: t2,
      tier: 'PUNJAB_TOSS_SPECIAL',
      algoName: '🦁 Sher-e-Punjab Toss Algorithm',
      verdictTag: 'PUNJAB UNDERDOG FADE',
      pattern: 'PUNJAB_UNDERDOG_FADE',
      reason: `Sher-e-Punjab Public Overload Fade to ${t2}`,
    }
  }
  return null
}

function evaluateSA20Signal({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, synStronger, synRatio, vwPA, ltpPA, movPA }) {
  const totBack = b1 + b2
  const totVol = totBack + l1 + l2
  if (totVol <= 20 && ((b1 + l1 === 0 && b2 + l2 > 0) || (b2 + l2 === 0 && b1 + l1 > 0))) {
    const sideA = b1 + l1 > 0
    return { pA: sideA ? 0.72 : 0.28, tag: 'SA20_SINGLE_SIDE', winner: sideA ? t1 : t2 }
  }
  if (synRatio >= 10 && synStronger) {
    const winA = teamEq(synStronger, t1)
    return { pA: winA ? 0.80 : 0.20, tag: 'SA20_SYNTHETIC_LEADER', winner: winA ? t1 : t2 }
  }
  if (prePnl1 > 50 && prePnl2 < -50 && b2 > b1 * 4 && synRatio < 10) {
    return { pA: 0.78, tag: 'SA20_TRAP_SAFE', winner: t1 }
  }
  if (prePnl2 > 50 && prePnl1 < -50 && b1 > b2 * 4 && synRatio < 10) {
    return { pA: 0.22, tag: 'SA20_TRAP_SAFE', winner: t2 }
  }
  const layRatio = Math.min(l1, l2) > 0 ? Math.max(l1, l2) / Math.min(l1, l2) : 99
  if (Math.max(l1, l2) >= 20 && layRatio >= 3 && Math.abs(prePnl1 - prePnl2) >= 150) {
    const winA = prePnl1 > prePnl2
    return { pA: winA ? 0.76 : 0.24, tag: 'SA20_LAY_SHIELD', winner: winA ? t1 : t2 }
  }
  if (Math.abs(prePnl1 - prePnl2) >= 1000 && synRatio < 10 && prePnl1 !== prePnl2) {
    const winA = prePnl1 > prePnl2
    return { pA: winA ? 0.78 : 0.22, tag: 'SA20_EXPOSURE_CONFLICT', winner: winA ? t1 : t2 }
  }
  if (totBack < 25 && b1 !== b2 && b1 > 0 && b2 > 0) {
    const winA = b1 > b2
    return { pA: winA ? 0.72 : 0.28, tag: 'SA20_MICRO_FLOW', winner: winA ? t1 : t2 }
  }
  if (movPA != null && Math.abs(movPA - 0.5) > 0.001) {
    const winA = movPA > 0.5
    return { pA: winA ? 0.74 : 0.26, tag: 'SA20_MOVEMENT', winner: winA ? t1 : t2 }
  }
  if (vwPA != null && Math.abs(vwPA - 0.5) > 0.001) {
    const winA = vwPA > 0.5
    return { pA: winA ? 0.72 : 0.28, tag: 'SA20_VW_PRICE', winner: winA ? t1 : t2 }
  }
  if (ltpPA != null && Math.abs(ltpPA - 0.5) > 0.001) {
    const winA = ltpPA > 0.5
    return { pA: winA ? 0.72 : 0.28, tag: 'SA20_LTP_PRICE', winner: winA ? t1 : t2 }
  }
  if (prePnl1 !== prePnl2) {
    const winA = prePnl1 > prePnl2
    return { pA: winA ? 0.70 : 0.30, tag: 'SA20_BOOKIE_SAFE', winner: winA ? t1 : t2 }
  }
  return null
}

function evaluateWCLSignal({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, synStronger, synRatio }) {
  if (synRatio >= 3.0 && synStronger && b1 > 0 && b2 > 0) {
    const winA = teamEq(synStronger, t1)
    return { pA: winA ? 0.78 : 0.22, tag: 'WCL_SHARP_SYN', winner: winA ? t1 : t2 }
  }
  if ((prePnl1 > 1200 && prePnl2 < -1200) || (prePnl2 > 1200 && prePnl1 < -1200)) {
    const winA = prePnl1 > prePnl2
    return { pA: winA ? 0.78 : 0.22, tag: 'WCL_HIGH_DEFICIT_SAFE', winner: winA ? t1 : t2 }
  }
  if (l1 === 0 && l2 === 0 && Math.abs(prePnl1 - prePnl2) > 500) {
    const winA = prePnl1 > prePnl2
    return { pA: winA ? 0.76 : 0.24, tag: 'WCL_ZERO_LAY_SAFE', winner: winA ? t1 : t2 }
  }
  if (b1 !== b2) {
    const winA = b1 > b2
    return { pA: winA ? 0.74 : 0.26, tag: 'WCL_INFLOW', winner: winA ? t1 : t2 }
  }
  return null
}

/**
 * Evaluate Betfair exchange ledger / exposure / competition microstructure signal
 * strictly from TOSS_WINNER snapshot data.
 */
export function evaluateExchangeRegimeSignal(snapshot, compName = '', { vwPA = null, ltpPA = null, movPA = null } = {}) {
  const names = snapshot?.teamNames
  if (!Array.isArray(names) || names.length !== 2) return null
  const [t1, t2] = names

  const st1 = getSelectionStakes(snapshot, t1)
  const st2 = getSelectionStakes(snapshot, t2)
  const tr1 = sumTradeStakes(snapshot, t1)
  const tr2 = sumTradeStakes(snapshot, t2)
  const b1 = Number(st1.back ?? tr1.back ?? 0)
  const l1 = Number(st1.lay ?? tr1.lay ?? 0)
  const b2 = Number(st2.back ?? tr2.back ?? 0)
  const l2 = Number(st2.lay ?? tr2.lay ?? 0)
  const pl = getDirectProviderBookiePl(snapshot, t1, t2)
  const exp = getMarketExposureFromTrades(snapshot, t1, t2)
  const prePnl1 = Number(pl?.pl1 ?? 0)
  const prePnl2 = Number(pl?.pl2 ?? 0)
  const net1 = Number(exp?.team1?.netExposure ?? 0)
  const net2 = Number(exp?.team2?.netExposure ?? 0)

  if (b1 === 0 && l1 === 0 && b2 === 0 && l2 === 0 && prePnl1 === 0 && prePnl2 === 0) {
    return null
  }

  const totBack = b1 + b2
  const backRatio = Math.min(b1, b2) > 0
    ? Math.max(b1, b2) / Math.min(b1, b2)
    : (Math.max(b1, b2) > 0 ? 99 : 1)
  const b1Pct = totBack > 0 ? b1 / totBack : 0.5
  const b2Pct = totBack > 0 ? b2 / totBack : 0.5
  const compLower = inferCompetition(snapshot, compName)
  const synStronger = snapshot?.syntheticSupport?.strongerTeam || null
  const synRatio = Number(snapshot?.syntheticSupport?.supportRatio ?? 1)
  const trap = snapshot?.marketSignals?.trap?.level || 'none'
  const bookieFav = prePnl1 > prePnl2 ? t1 : (prePnl2 > prePnl1 ? t2 : null)

  const argBag = {
    comp: compLower, t1, t2, b1, b2, l1, l2,
    prePnl1, prePnl2, backRatio, b1Pct, b2Pct, totBack,
    trap, bookieFav, stronger: synStronger, supRatio: synRatio,
    syntheticSupport: snapshot?.syntheticSupport,
    isZeroBack1: b1 === 0 && b2 > 0,
    isZeroBack2: b2 === 0 && b1 > 0,
    isLayAbsorbed1: l1 > b1 * 1.1 && l1 > 50,
    isLayAbsorbed2: l2 > b2 * 1.1 && l2 > 50,
    snap: snapshot,
  }

  if (compLower.includes('south africa') || /\bsa20\b/.test(compLower)) {
    const sa20 = evaluateSA20Signal({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, synStronger, synRatio, vwPA, ltpPA, movPA })
    if (sa20) return { ...sa20, pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2, competition: compLower }
  }

  if (compLower.includes('world championship of legends') || /\bwcl\b/.test(compLower)) {
    const wcl = evaluateWCLSignal({ t1, t2, b1, b2, l1, l2, prePnl1, prePnl2, synStronger, synRatio })
    if (wcl) return { ...wcl, pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2, competition: compLower }
  }

  let res = null
  if (compLower.includes('caribbean') || compLower.includes('cpl')) {
    res = getCPLTossPrediction(argBag)
  } else if (compLower.includes('tamil nadu') || compLower.includes('tnpl')) {
    res = getTNPLTossPrediction(argBag)
  } else if (compLower.includes('hundred')) {
    res = getTheHundredTossPrediction(argBag)
  } else if (isWomensAsiaCup(compLower, t1, t2)) {
    res = getWomensAsiaCupTossPrediction(argBag)
  } else if (compLower.includes('wbbl') || compLower.includes('women') || /\b(?:w|women)\b/i.test(`${t1} ${t2}`)) {
    res = getWomensTossPrediction(argBag)
  } else if (compLower.includes('european') || compLower.includes('ecs')) {
    res = getECSTossPrediction(argBag)
  } else if (compLower.includes('metro bank')) {
    res = getMetroBankTossPrediction(argBag)
  } else if (compLower.includes('kerala')) {
    res = getKeralaTossPrediction(argBag)
  } else if (compLower.includes('delhi')) {
    res = getDelhiTossPrediction(argBag)
  } else if (compLower.includes('uttar pradesh') || compLower.includes('up t20')) {
    res = getUPTossPrediction(argBag)
  } else if (compLower.includes('sri lanka') || compLower.includes('lanka')) {
    res = getSriLankaTossPrediction(argBag)
  } else if (compLower.includes('punjab')) {
    res = getSherEPunjabTossPrediction(argBag)
  } else {
    res = getIntlTossPrediction(argBag)
    if (res?.pattern === 'INTL_TRAP_COUNTER' && b1 > 0 && b2 > 0 && synRatio >= 4.0 && synStronger) {
      if (teamEq(synStronger, t1) && b1 >= 3 * b2 && (vwPA == null || vwPA > 0.5)) {
        return { pA: 0.78, tag: 'INTL_SYNTH_OVERRIDE', winner: t1, pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2, competition: compLower }
      }
      if (teamEq(synStronger, t2) && b2 >= 3 * b1 && (vwPA == null || vwPA < 0.5)) {
        return { pA: 0.22, tag: 'INTL_SYNTH_OVERRIDE', winner: t2, pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2, competition: compLower }
      }
    }

    const volA = b1 + l1
    const volB = b2 + l2
    const volRatio = Math.min(volA, volB) > 0 ? Math.max(volA, volB) / Math.min(volA, volB) : 99
    const bothLayDominate = l1 > b1 && l2 > b2
    if (res?.pattern === 'INTL_SMART_INFLOW' && (backRatio < 1.35 || (bothLayDominate && volRatio < 1.8))) {
      if (vwPA != null && vwPA !== 0.5) {
        const vwFavA = vwPA > 0.5
        const plFavA = prePnl1 > prePnl2
        const synFavA = synStronger ? teamEq(synStronger, t1) : vwFavA
        if (vwFavA === plFavA || vwFavA === synFavA) {
          return { pA: vwFavA ? 0.74 : 0.26, tag: 'INTL_VW_CONSENSUS', winner: vwFavA ? t1 : t2, pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2, competition: compLower }
        }
        return { pA: plFavA ? 0.70 : 0.30, tag: 'INTL_PL_BALANCE', winner: plFavA ? t1 : t2, pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2, competition: compLower }
      }
      if (net1 !== net2) {
        const winA = net1 < net2
        return { pA: winA ? 0.70 : 0.30, tag: 'INTL_NET_BALANCE', winner: winA ? t1 : t2, pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2, competition: compLower }
      }
    }
  }

  if (res?.winner) {
    return {
      pA: teamEq(res.winner, t1) ? 0.78 : 0.22,
      tag: res.pattern || res.tier || 'LEAGUE_SIGNAL',
      winner: res.winner,
      reason: res.reason,
      pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2,
      competition: compLower,
    }
  }

  if (prePnl1 !== prePnl2) {
    const winA = prePnl1 > prePnl2
    return {
      pA: winA ? 0.65 : 0.35,
      tag: 'BOOKIE_EXPOSURE_BALANCE',
      winner: winA ? t1 : t2,
      pl1: prePnl1, pl2: prePnl2, b1, l1, b2, l2,
      competition: compLower,
    }
  }

  return null
}
