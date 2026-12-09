const { predictWinner } = require('./winnerPrediction');

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const countOf = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'}`;

function recentForm(team) {
  const results = (team.recent || []).slice(0, 5);
  if (!results.length) return null;
  const wins = results.filter(row => row.result === 'win').length;
  const losses = results.filter(row => row.result === 'loss').length;
  return `${team.team}: ${countOf(wins, 'win')} and ${losses} ${losses === 1 ? 'loss' : 'losses'} in ${results.length} covered ${results.length === 1 ? 'match' : 'matches'}${wins + losses < results.length ? ', including ties or no-results' : ''}.`;
}

function groundFactor(venue, pitch) {
  if (venue.averageFirst == null) {
    return pitch?.status === 'verified' && pitch.notes
      ? { id: 'pitch', title: 'Pitch and scoring', text: pitch.notes, grade: 'covered' }
      : { id: 'pitch', title: 'Pitch and scoring', text: 'Comparable scoring data and a verified pitch observation are still unavailable.', grade: 'missing' };
  }
  const sample = venue.eligible || venue.sample.count;
  const parts = [`First innings averaged ${number.format(venue.averageFirst)} runs across ${sample} comparable games.`];
  if (venue.baseline?.averageFirst != null && venue.baseline.sample.count >= 10 && sample >= 10) {
    parts.push(`The competition average was ${number.format(venue.baseline.averageFirst)}.`);
  }
  if (pitch?.status === 'verified' && pitch.surface) parts.push(`Verified surface: ${pitch.surface}.`);
  return { id: 'pitch', title: 'Pitch and scoring', text: parts.join(' '), grade: sample >= 10 ? 'covered' : 'limited' };
}

function weatherFactor(weather) {
  if (!weather?.time || weather.status === 'unavailable') {
    return { id: 'weather', title: 'Weather and dew', text: weather?.reason || 'Match-time weather is unavailable.', grade: 'missing' };
  }
  const measures = [
    weather.temperature != null && `${number.format(weather.temperature)}°C`,
    weather.humidity != null && `${number.format(weather.humidity)}% humidity`,
    weather.wind != null && `${number.format(weather.wind * 3.6)} km/h wind`,
  ].filter(Boolean);
  const parts = [];
  if (measures.length) parts.push(`${weather.area ? weather.area + ' area forecast' : 'Forecast'}: ${measures.join(', ')}.`);
  if (weather.precipitation != null) {
    const period = weather.periodHours ? ` over ${weather.periodHours}h` : '';
    parts.push(weather.precipitation > 0 ? `${number.format(weather.precipitation)} mm of rain is forecast${period}.` : `No rain is forecast${period}.`);
  }
  if (weather.dewPossibility) parts.push('The estimated dew point is close to the air temperature; dew is possible.');
  if (weather.status === 'stale') parts.push('This is the last cached forecast.');
  return { id: 'weather', title: 'Weather and dew', text: parts.join(' ') || 'Detailed weather measurements are unavailable.',
    grade: weather.status === 'stale' || !measures.length ? 'limited' : 'covered' };
}

function squadFactor(lineups, players, matchups) {
  if (lineups.status === 'recent') return {
    id: 'players', title: 'Lineups and matchups', grade: 'missing',
    text: 'Current squads are unconfirmed. Player research uses participants from the latest covered matches.',
  };
  const known = (lineups.teamA?.length || 0) + (lineups.teamB?.length || 0);
  const strongest = matchups.filter(pair => pair.sample?.balls >= 20)
    .sort((left, right) => right.sample.balls - left.sample.balls)[0];
  const parts = [];
  if (!known) parts.push('No squad or playing XI has been confirmed in the feed.');
  else if (lineups.status === 'confirmed') parts.push('Both playing XIs are confirmed.');
  else if (lineups.status === 'recorded') parts.push('The scorecard records the participants.');
  else parts.push(`${known} squad players are listed and the playing XIs are unconfirmed.`);
  if (strongest) {
    const { runs, balls, outs } = strongest.sample;
    parts.push(`${strongest.batter} scored ${runs} runs off ${balls} balls against ${strongest.bowler} with ${outs} dismissals in the covered sample.`);
  } else {
    const covered = players.filter(player => player.batting?.innings || player.bowling?.innings);
    if (covered.length) parts.push(`Player form is available for ${covered.length} named players; no direct pairing has 20 covered balls.`);
  }
  return {
    id: 'players', title: 'Lineups and matchups', text: parts.join(' '),
    grade: (lineups.status === 'confirmed' || lineups.status === 'recorded') && strongest ? 'covered' : known ? 'limited' : 'missing',
  };
}

function createExpertAnalysis(report) {
  const { match, venueAnalysis: venue, pitchObservation, weather, teamAnalysis = [], overview, lineups = {},
    playerAnalysis = [], matchups = [] } = report;
  const h2h = overview?.h2h;
  const forms = teamAnalysis.map(recentForm).filter(Boolean);
  const toss = venue.toss || {};
  const decisions = (toss.bat || 0) + (toss.field || 0);
  const chase = venue.chaseRate != null && venue.decisive
    ? `Chasing teams won ${venue.chaseWins} of ${venue.decisive} decisive matches (${number.format(venue.chaseRate)}%).` : '';
  const decisionsText = decisions ? `Toss winners chose to field ${countOf(toss.field, 'time')} and to bat ${countOf(toss.bat, 'time')}.` : '';
  const factors = [
    {
      id: 'form', title: 'Recent form',
      text: forms.length ? forms.join(' ') : 'Recent results are unavailable in the comparable format and gender.',
      grade: forms.length === 2 && teamAnalysis.every(team => team.recent.length >= 5) ? 'covered' : forms.length ? 'limited' : 'missing',
    },
    {
      id: 'head', title: 'Head-to-head',
      text: h2h?.sample.count
        ? `${match.teamA} won ${h2h.winA} and ${match.teamB} won ${h2h.winB} across ${h2h.sample.count} covered meetings.`
        : 'No head-to-head meetings are recorded in this sample.',
      grade: h2h?.sample.count >= 5 ? 'covered' : h2h?.sample.count ? 'limited' : 'missing',
    },
    groundFactor(venue, pitchObservation),
    {
      id: 'toss', title: 'Toss and chase',
      text: [chase, decisionsText].filter(Boolean).join(' ') || 'Venue results are insufficient to assess batting first or chasing.',
      grade: venue.decisive >= 10 ? 'covered' : chase || decisionsText ? 'limited' : 'missing',
    },
    weatherFactor(weather),
    squadFactor(lineups, playerAnalysis, matchups),
  ];
  const usable = factors.filter(factor => factor.grade !== 'missing');
  const covered = factors.filter(factor => factor.grade === 'covered');
  const rain = weather?.status === 'available' && weather.precipitation > 0;
  const headline = rain ? 'Rain is a factor in the match window'
    : venue.eligible >= 10 && venue.chaseRate >= 60 && venue.decisive >= 10 ? 'Chasing has been more successful at this venue'
      : venue.eligible >= 10 && venue.chaseRate <= 40 && venue.chaseRate != null && venue.decisive >= 10 ? 'Teams batting first have won more often here'
        : forms.length === 2 ? 'Recent form sets the context for this fixture'
          : match.venue ? 'Venue confirmed, with limited comparable data' : 'Waiting for more verified match data';
  return {
    headline,
    context: usable.length
      ? `${usable.length} of ${factors.length} factors have supporting data. ${covered.length < 3 ? 'Treat the smaller samples as context.' : 'Use the conditions and recent records together.'}`
      : 'The fixture is available. More detail will be added when the source data becomes available.',
    factors,
    prediction: predictWinner(report),
  };
}

module.exports = { createExpertAnalysis };
