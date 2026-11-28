/**
 * League-Specific Algorithms for Toss Winner Prediction
 *
 * Pure rule definitions live in ./tossLeagueRules.mjs; getLeagueTossPrediction
 * delegates to Toss Prediction Algorithm V4.0 in ./universalTossAlgorithm.mjs.
 */

import { getUniversalTossPrediction } from './universalTossAlgorithm.mjs'

export * from './tossLeagueRules.mjs'

/**
 * Central League Toss Prediction Dispatcher
 */
export function getLeagueTossPrediction(snap, compName = '') {
  return getUniversalTossPrediction(snap, compName)
}
