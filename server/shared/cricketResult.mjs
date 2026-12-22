// Only detect the end of play. Never use a reported outcome to select a team.
export function isMatchResultText(value) {
  if (typeof value !== 'string') return false
  const text = value.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()
  if (/\btoss\b/i.test(text)) return false
  return /\b(?:won|wins)(?:\s+(?:by\b|the match\b|(?:in |the )?super over\b)|[!. 🏆]*$)/i.test(text)
    || /\b(?:match (?:over|ended|completed|drawn|tied|abandoned|cancelled|canceled)|no result|concluded|victory for|lost by)\b/i.test(text)
    || /\bwinner\s*[:\-]/i.test(text)
}

export function isScorecardFinal(crex) {
  if (!crex || crex.matched === false) return false
  const card = crex.scorecard
  return [crex.status, card?.status].some(v => /^(?:completed|ended|finished|closed|result|settled|verified|pending|abandoned|cancelled|canceled|no[ _-]result)$/i.test(String(v || '').trim()))
    || [crex.matchResult, crex.statusText, card?.matchResult, card?.statusEquation].some(isMatchResultText)
    || [crex.runningBall, card?.runningBall].some(ball => ball?.isCompleted === true ||
      [ball?.outcomeText, ball?.status, ball?.runs, ball?.matchResult].some(isMatchResultText))
}
