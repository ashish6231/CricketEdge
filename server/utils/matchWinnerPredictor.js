const { predictNormalLeagueMatch, PREDICTOR_VERSION, DEFAULT_MATCH_MODE } = require('./normalLeagueMatchPredictor.mjs');

function predictMatchWinner(snap, { mode = DEFAULT_MATCH_MODE } = {}) {
  if (mode === DEFAULT_MATCH_MODE) return predictNormalLeagueMatch(snap);
  throw new Error(`Unknown match prediction mode: ${mode}`);
}

module.exports = { predictMatchWinner, PREDICTOR_VERSION, DEFAULT_MATCH_MODE };
