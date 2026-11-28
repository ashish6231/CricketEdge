import { getCurrentProviderTotals, getExplicitPreMatchProviderTotals } from './providerTotals.mjs';
import { getDirectProviderBookiePl, getMarketExposureFromTrades, tradeSide } from './bookiePl.mjs';
import {
  TOSS_V4_PREDICTOR_ID,
  TOSS_V4_WARNING,
  buildTossV4InputFromSnapshot,
  tossPredictionV4,
} from './tossPredictionV4.mjs';

export const UNIVERSAL_TOSS_VERSION = TOSS_V4_PREDICTOR_ID;

export const INCOMPLETE_TOSS_DATA_MESSAGE = "Prediction data is incomplete, can't predict.";

const finite = value => value == null || !['number', 'string'].includes(typeof value) || String(value).trim() === ''
  ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const validNames = names => Array.isArray(names) && names.length === 2
  && names.every(name => typeof name === 'string' && name.trim())
  && names[0].trim().toLowerCase() !== names[1].trim().toLowerCase();

/**
 * Group valid trades by odd (price) and return the price level with the
 * highest Total Traded volume (`back + lay`).
 */
export function getPeakTradedOdd(trades) {
  if (!Array.isArray(trades) || trades.length === 0) return null;
  const byPrice = new Map();
  for (const trade of trades) {
    const price = finite(trade?.price);
    const size = finite(trade?.size);
    const side = tradeSide(trade);
    if (price == null || price <= 1 || size == null || size <= 0 || !side) continue;
    byPrice.set(price, (byPrice.get(price) || 0) + size);
  }
  if (!byPrice.size) return null;
  let peak = null;
  for (const [price, traded] of [...byPrice.entries()].sort((a, b) => a[0] - b[0])) {
    if (!peak || traded > peak.traded) peak = { price, traded };
  }
  return peak;
}

/** Mandatory single-team selection using Toss Prediction Algorithm V4.0. */
export function selectTossWinner(input = {}) {
  const v4Input = input?.v4Input || (input?.teamA && input?.teamB ? input : null);
  if (!v4Input) return null;
  const result = tossPredictionV4(v4Input);
  if (!result.availableFactors) return null;
  return {
    winner: result.prediction,
    winnerIdx: result.winnerIdx,
    ...result,
  };
}

export function getTossRuleInputs(snapshot, competition = '', options = {}) {
  const teamNames = snapshot?.teamNames;
  const providerTotals = getCurrentProviderTotals(snapshot) || getExplicitPreMatchProviderTotals(snapshot);
  const displayedPl = getDirectProviderBookiePl(snapshot, teamNames?.[0], teamNames?.[1]);
  const pl = [finite(displayedPl.pl1), finite(displayedPl.pl2)];
  const exposure = getMarketExposureFromTrades(snapshot, teamNames?.[0], teamNames?.[1]);
  const risk = {
    back: [finite(exposure.team1.backExposure), finite(exposure.team2.backExposure)],
    lay: [finite(exposure.team1.layExposure), finite(exposure.team2.layExposure)],
  };
  risk.net = [0, 1].map(index => risk.back[index] != null && risk.lay[index] != null
    ? finite(risk.back[index] - risk.lay[index]) : null);
  const peaks = validNames(teamNames)
    ? teamNames.map(name => getPeakTradedOdd(snapshot?.teams?.[name]?.trades))
    : [null, null];

  const v4Input = buildTossV4InputFromSnapshot(snapshot, { ...options, competition });
  const v4Preview = v4Input ? tossPredictionV4(v4Input) : null;
  const available = Boolean(
    !snapshot?.error
    && validNames(teamNames)
    && v4Input
    && v4Preview
    && v4Preview.availableFactors > 0,
  );

  const rule = {
    mode: 'multi-factor-v4',
    selection: 'higher-score',
    requirePositivePl: false,
    signalCount: v4Preview?.availableFactors || 0,
    predictorVersion: UNIVERSAL_TOSS_VERSION,
  };

  return {
    teamNames,
    v4Input,
    v4Preview,
    peaks,
    providerTotals,
    pl,
    risk,
    netExposure: risk.net,
    period: 'current',
    rule,
    mode: rule.mode,
    selection: rule.selection,
    requirePositivePl: false,
    available,
    unavailableReason: available ? null : INCOMPLETE_TOSS_DATA_MESSAGE,
  };
}

/** Predict toss winner using Toss Prediction Algorithm V4.0 across all leagues. */
export function getUniversalTossPrediction(snapshot, _competition = '', options = {}) {
  const inputs = getTossRuleInputs(snapshot, _competition, options);
  const metadata = {
    predictorVersion: UNIVERSAL_TOSS_VERSION,
    tier: 'UNIVERSAL_TOSS_V4_MULTI_FACTOR',
    algoName: 'Toss Prediction Algorithm V4.0',
    ruleFamily: 'toss-v4-multi-factor',
    validation: 'uncalibrated-multi-factor-score',
    trainingSamples: 0,
    validationNote: TOSS_V4_WARNING,
    inputTiming: 'current-and-timestamped-exchange-signals',
    usedFallback: false,
  };

  const pick = inputs.available ? selectTossWinner(inputs) : null;
  if (!pick) {
    return {
      ...metadata,
      winner: null,
      winnerName: null,
      abstain: true,
      reason: inputs.unavailableReason || INCOMPLETE_TOSS_DATA_MESSAGE,
    };
  }

  const [t1, t2] = inputs.teamNames;
  const { winner, winnerIdx, score, scoreDifference, confidence, dataCoverage, availableFactors, factors, tieBreak } = pick;
  const s1 = score[t1];
  const s2 = score[t2];
  const reason = `${winner} leads Toss V4.0 score (${s1.toFixed(2)} vs ${s2.toFixed(2)}, ${confidence} confidence, ${dataCoverage}% data coverage${tieBreak ? `, tie-break: ${tieBreak}` : ''}).`;

  const signals = factors.map(factor => ({
    label: factor.label,
    sublabel: factor.available
      ? `Weight ${factor.baseWeight}% (effective ${factor.effectiveWeight}%)`
      : `Weight ${factor.baseWeight}% (unavailable — renormalized)`,
    active: factor.available,
    v1: factor.available ? `${(factor.pA * 100).toFixed(1)}%` : '—',
    v2: factor.available ? `${(factor.pB * 100).toFixed(1)}%` : '—',
    winnerWins: factor.available ? (winnerIdx === 0 ? factor.pA >= 0.5 : factor.pB >= 0.5) : false,
  }));

  const confidenceColor = confidence === 'Very Strong' || confidence === 'Strong'
    ? 'text-profit'
    : confidence === 'Moderate'
      ? 'text-yellow-500'
      : 'text-text-muted';

  return {
    ...metadata,
    winner,
    winnerName: winner,
    winnerIdx,
    reason,
    pattern: 'TOSS_V4_MULTI_FACTOR',
    verdictTag: `TOSS V4.0 · ${confidence.toUpperCase()}`,
    score,
    scoreDifference,
    dataCoverage,
    availableFactors,
    forcedPick: true,
    tieBreak,
    factors,
    warning: TOSS_V4_WARNING,
    confidence: {
      label: `${confidence} (${dataCoverage}% coverage · uncalibrated)`,
      level: confidence,
      color: confidenceColor,
      pct: `${score[winner].toFixed(2)} pts`,
      calibrated: false,
    },
    confidenceCalibrated: false,
    risk: {
      tier: 'unvalidated',
      label: `${confidence} · ${dataCoverage}% coverage`,
      shortLabel: confidence,
      wrongPct: 'Uncalibrated',
      calibrated: false,
      note: TOSS_V4_WARNING,
    },
    algorithmEvidence: {
      v4: {
        score,
        scoreDifference,
        confidence,
        dataCoverage,
        availableFactors,
        forcedPick: true,
        tieBreak,
        factors,
      },
      peaks: inputs.peaks,
      risk: inputs.risk,
      providerTotal: { team1: inputs.providerTotals?.[0] ?? null, team2: inputs.providerTotals?.[1] ?? null },
      pl: { team1: inputs.pl[0], team2: inputs.pl[1] },
      winnerIdx,
      signalCount: availableFactors,
      mode: inputs.mode,
      selection: 'higher-score',
      requirePositivePl: false,
      inputSource: 'toss-v4-exchange-signals',
    },
    signals,
    activeSignals: availableFactors,
    metrics: { t1, t2 },
    matchedRules: [{ reason, winner, priority: 100, selected: true }],
  };
}
