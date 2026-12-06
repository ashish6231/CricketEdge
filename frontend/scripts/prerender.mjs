import { readFile, writeFile } from 'node:fs/promises'
import { createElement as h, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { indexRobots, noIndexRobots, publicPages, siteOrigin } from '../src/lib/publicPages.js'

const { rewrites = [] } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'))
const requiredRewrites = [
  ...publicPages.filter(({ path }) => path !== '/').map(({ path }) => [path, `${path}.html`]),
  ...['/login', '/admin', '/profile', '/subscription'].map(path => [path, '/account.html']),
]
for (const [source, destination] of requiredRewrites) {
  if (!rewrites.some(rule => rule.source === source && rule.destination === destination)) {
    throw new Error(`Missing Vercel rewrite from ${source} to ${destination}`)
  }
}
const fallback = rewrites.at(-1)
if (fallback?.source !== '/(.+)' || fallback.destination !== '/app.html') {
  throw new Error('The last Vercel rewrite must serve /app.html for direct app links')
}

const dist = new URL('../dist/', import.meta.url)
const template = await readFile(new URL('index.html', dist), 'utf8')
const homepageSchema = /<!-- Homepage structured data -->[\s\S]*?<!-- End homepage structured data -->/

function renderPage(page) {
  const title = page.title ? `${page.title} | CricEdge` : 'CricEdge'
  const canonical = page.path ? siteOrigin + page.path : null
  const metadata = renderToStaticMarkup(h(Fragment, null,
    h('title', null, title),
    h('meta', { name: 'description', content: page.description }),
    h('meta', { name: 'robots', content: page.noIndex ? noIndexRobots : indexRobots }),
    canonical && h('link', { rel: 'canonical', href: canonical }),
    canonical && h('meta', { property: 'og:url', content: canonical }),
    h('meta', { property: 'og:title', content: title }),
    h('meta', { property: 'og:description', content: page.description }),
  ))
  const shell = renderToStaticMarkup(h(Fragment, null,
    h('header', { className: 'prerender-header' },
      h('a', { href: '/', className: 'site-brand', 'aria-label': 'CricEdge home' },
        h('span', { className: 'brand-logo', 'aria-hidden': true }), 'CricEdge'),
      h('nav', { 'aria-label': 'Sports' },
        ...publicPages.map(({ path, label }) =>
          h('a', { href: path, key: path, 'aria-current': path === page.path ? 'page' : undefined }, label)))),
    h('main', { className: 'prerender-intro' },
      h('h1', null, page.title || 'CricEdge'),
      h('p', null, page.description)),
  ))
  const html = template
    .replace(/<!-- Route metadata -->[\s\S]*?<!-- End route metadata -->/, () => metadata)
    .replace('<div id="root"></div>', () => `<div id="root">${shell}</div>`)
  return page.path === '/' ? html : html.replace(homepageSchema, '')
}

const fallbackPages = [
  ['app.html', { description: 'Live scores, match odds and market activity on CricEdge.' }],
  ['account.html', { title: 'Account & Access', description: 'Manage your CricEdge account and access to live markets.', noIndex: true }],
]
await Promise.all([
  ...publicPages.map(page => [page.path === '/' ? 'index.html' : `${page.path.slice(1)}.html`, page]),
  ...fallbackPages,
].map(([filename, page]) => writeFile(new URL(filename, dist), renderPage(page))))
