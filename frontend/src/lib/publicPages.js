export const siteOrigin = 'https://www.cricedge.in'

export const publicPages = [
  {
    path: '/',
    label: 'Cricket',
    title: 'Live Cricket Scores, Match Odds & Analytics',
    description: 'Follow live cricket scores, ball-by-ball updates, match odds and matched volume. Browse upcoming fixtures and completed matches by league on CricEdge.',
  },
  {
    path: '/toss',
    label: 'Toss',
    title: 'Cricket Toss Odds, Markets & Results',
    description: 'Explore cricket toss markets by league, including upcoming toss odds, matched volume, rule-based picks and reported results for completed tosses.',
  },
  {
    path: '/session',
    label: 'Session',
    title: 'Cricket Session Odds & Run Line Markets',
    description: 'Browse cricket session markets and compare run lines, recorded trades and matched volume for match innings and over intervals.',
  },
  {
    path: '/tennis',
    label: 'Tennis',
    title: 'Tennis Match Odds & Market Activity',
    description: 'Browse tennis fixtures by tournament and follow live match odds, price movements and matched volume on CricEdge.',
  },
]

export function getPublicPage(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/'
  return publicPages.find(page => page.path === (path === '/cricket' ? '/' : path))
}

export const indexRobots = 'index, follow, max-image-preview:large'
export const noIndexRobots = 'noindex, follow'
