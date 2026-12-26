const express = require('express');
const { requireProSubscription, assertFeatureAccess, assertTelegramMembership } = require('../middleware/auth');
const { createPolymarket, FeedError } = require('../services/polymarket');

const feed = createPolymarket();
const router = express.Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
}, requireProSubscription, assertTelegramMembership);

function respond(load) {
  return async (req, res) => {
    try {
      res.json(await load(req));
    } catch (error) {
      if (error instanceof FeedError) return res.status(error.status).json({ detail: error.message });
      res.status(502).json({ detail: 'Could not load Polymarket data.' });
    }
  };
}

router.get('/sports', respond(() => feed.sports()));
function validate(req, res, next) {
  const { sport, id, marketId } = req.params;
  const { cursor } = req.query;
  if (!/^[a-z][a-z0-9_]*$/.test(sport) || [id, marketId].some(value => value && !/^\d+$/.test(value))
    || (cursor != null && (typeof cursor !== 'string' || !/^[a-zA-Z0-9_=-]{1,1024}$/.test(cursor)))) {
    return res.status(400).json({ detail: 'Invalid match or sport.' });
  }
  if (sport === 'tennis' && !assertFeatureAccess(req, res, 'tennis')) return;
  next();
}
router.get('/:sport/matches/:id?', validate, respond(({ params }) => feed.getBoard(params.sport, params.id)));
router.get('/:sport/matches/:id/markets/:marketId/activity', validate, respond(({ params, query }) =>
  feed.activity(params.sport, params.id, params.marketId, query.cursor)));

module.exports = router;
