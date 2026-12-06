import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

test('toss fixture cards show matched volume and available liquidity and update from feed props',async t=>{
  const root=fileURLToPath(new URL('../../',import.meta.url))
  const cacheDir=await mkdtemp(join(tmpdir(),'cricedge-toss-cards-'))
  t.after(()=>rm(cacheDir,{recursive:true,force:true}))
  const vite=await createServer({root,cacheDir,configFile:false,plugins:[react()],optimizeDeps:{noDiscovery:true,include:[]},
    server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'})
  try {
    const {default:Card}=await vite.ssrLoadModule('/src/components/TossMarketCard.jsx')
    const match={matchId:'test',matchName:'New Zealand v India',competitionName:'International Twenty20 Matches',tossLoad:{
      totalMatched:11000,available:true,
      team1:{name:'New Zealand',odds:1.98,liquidity:3000000,money:4800.50,netExposure:-24919.34},
      team2:{name:'India',odds:1.98,liquidity:3000000,money:6199.50,netExposure:25711.24},
    }}
    const render=()=>renderToStaticMarkup(createElement(Card,{match,isLive:true,startLabel:'12:30 (1 Nov)'}))
    const html=render()
    assert.match(html,/toss-exchange-card fc-card/);assert.match(html,/€11K matched/)
    assert.match(html,/New Zealand toss odds[^>]*>1\.98/);assert.match(html,/India available liquidity[^>]*>€3M available/)
    assert.match(html,/New Zealand matched volume[^>]*>€4,800\.50 matched/)
    assert.match(html,/India matched volume[^>]*>€6,199\.50 matched/)
    assert.doesNotMatch(html,/exposure|24,919|25,711|is-negative|is-positive/)
    assert.doesNotMatch(html,/50%|support/)
    match.tossLoad.team1.odds=2.04;match.tossLoad.team1.money=5100.25
    assert.match(render(),/New Zealand toss odds[^>]*>2\.04/);assert.match(render(),/€5,100\.25/)
    delete match.tossLoad
    const empty=render()
    assert.match(empty,/Waiting for market data/);assert.doesNotMatch(empty,/€0\.00|50%/)
    assert.doesNotMatch(empty,/Toss winner/)

    const endedWithWinner=renderToStaticMarkup(createElement(Card,{
      match:{
        matchId:'ended-1',
        matchName:'New Zealand v India',
        competitionName:'International Twenty20 Matches',
        actualWinner:'India',
      },
      isEnded:true,
      startLabel:'12:30 (1 Nov)',
    }))
    assert.match(endedWithWinner,/>Completed</)
    assert.match(endedWithWinner,/Toss winner.*?India/)

    const endedWithText=renderToStaticMarkup(createElement(Card,{
      match:{
        matchId:'ended-2',
        matchName:'Alpha v Beta',
        tossText:'Alpha won the toss and elected to bowl',
      },
      isEnded:true,
    }))
    assert.match(endedWithText,/Toss winner.*?Alpha/)

    const endedNoResult=renderToStaticMarkup(createElement(Card,{
      match:{
        matchId:'ended-3',
        matchName:'Alpha v Beta',
        actualWinner:'No Result',
      },
      isEnded:true,
    }))
    assert.doesNotMatch(endedNoResult,/Toss winner/)
  } finally {await vite.close()}
})
