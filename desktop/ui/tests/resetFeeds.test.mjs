import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import i18next from 'i18next'
import { officialLink, resetArchive, visibleAnnouncements } from '../src/lib/resetFeeds.ts'

const now = 1800000000
const url = 'https://openai.com/index/codex-reset/'
const settings = { resetFeeds:true, quotaEarlyReset:true, quotaResetSoon:true, resetLeadMinutes:15 }
const entry = { title: 'Codex quota reset', url, provider:'codex', published:now - 60 }
const result = (...entries) => ({ ok:['codex'], entries })
const t = (key, values) => key + JSON.stringify(values)
let load

test.beforeEach(context => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  context.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  const storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:{
    getItem:key => storage.get(key),
    setItem:(key,value) => storage.set(key,value),
  } })
  let i = 0
  load = async () => (await import('../src/lib/resetFeeds.ts?' + encodeURIComponent(context.name) + ++i)).takeAnnouncements
})

test('only official article paths are actionable, including previously persisted links', () => {
  for (const item of resetArchive) assert.equal(officialLink(item.url, item.provider), true)
  for (const path of [url, 'https://claude.com/changelog/reset-1', 'https://cursor.com/changelog/2027-01-01',
    'https://blog.github.com/changelog/2027-01-01-copilot/']) assert.equal(officialLink(path), true)
  assert.equal(officialLink(url, 'claude'), false)
  for (const path of [null, [], 'file:///tmp/alert','javascript:alert(1)','https://openai.com.evil/index/x',
    'https://openai.com@host/index/x', url + '?next=https://fake', url + '/../login', url + '%2e%2E', url + '\n']) {
    assert.equal(officialLink(path), false)
  }
})

test('unavailable sources, expired offers and malformed inputs never become notifications', async () => {
  const take = await load()
  for (const patch of [{ provider:'claude' }, { provider:'__proto__' }, {url:'https://elsewhere.invalid/'},
    { title:'\u202eabc' }, { title:'<img>' }, { title:'' }, { published:now + 1 }, { published:now - 86400 * 3 },
    { startsAt:now }, { startsAt:now + 86400 * 91 }, { startsAt:NaN }, { published:now * 1000 }]) {
    assert.deepEqual(visibleAnnouncements(result({ ...entry, ...patch }), now), [])
  }
  const due = { ...entry, startsAt:now + 80 }
  for (const report of [{ ok:[], entries:[due] }, result({ ...entry, published:now - 86400 }), result()]) {
    assert.deepEqual(take(report, settings, now, t, 'en'), [])
  }
  assert.deepEqual(take(result(due), { ...settings, resetFeeds:false }, now, t, 'en'), [])
  assert.deepEqual(take(result(due), { ...settings, quotaResetSoon:false, quotaEarlyReset:false }, now, t, 'en'), [])
})

test('announcement and precise lead time are independent, deduplicated and cancelled on withdrawal', async () => {
  const take = await load()
  const future = { ...entry, startsAt:now + 1800 }
  const feed = result(future, future)
  const events = take(feed, settings, now, t, 'en')
  assert.deepEqual(events.map(m => m.type), ['quotaEarlyReset'])
  assert.equal(events[0].officialUrl, url)
  assert.deepEqual(take(feed, settings, now + 899, t, 'en'), [])
  assert.deepEqual(take(result(), settings, now + 900, t, 'en'), [])
  assert.deepEqual(take(feed, { ...settings, quotaResetSoon:false }, now + 900, t, 'en'), [])
  const again = await load()
  assert.deepEqual(again(feed, settings, now + 900, t, 'en').map(m => m.type), ['quotaResetSoon'])
  assert.deepEqual((await load())(feed, settings, now + 901, t, 'en'), [])
  const moved = result({ ...entry, startsAt:now + 2700 })
  assert.deepEqual(again(moved, settings, now + 1000, t, 'en'), [])
  assert.deepEqual(again(moved, settings, now + 1800, t, 'en').map(m => m.type), ['quotaResetSoon'])
  assert.deepEqual(take(result({ ...entry, startsAt:now + 1800, published:now - 7200 }), settings, now + 1800, t, 'en'), [])
})

test('late discovery coalesces both alerts, and a missing exact time never creates a timer', async () => {
  const take = await load()
  const report = result({ ...entry, startsAt:now + 60 })
  assert.deepEqual(take(report, settings, now, t, 'en').map(m => m.type), ['quotaResetSoon'])
  assert.deepEqual(take(report, settings, now + 1, t, 'en'), [])
  assert.deepEqual(take(result({ ...entry, published:now }), { ...settings, quotaEarlyReset:false }, now, t, 'en'), [])
})

test('all locales distinguish an official bulletin from an account measurement', async () => {
  const take = await load()
  for (const [i, lng] of ['zh','en','zh-tw','ja','ko','es','fr'].entries()) {
    const translation = JSON.parse(readFileSync(new URL('../src/i18n/locales/' + lng + '.json', import.meta.url)))
    const i18n = i18next.createInstance()
    await i18n.init({ lng, lowerCaseLng:true, resources:{ [lng]:{ translation } }, fallbackLng:false })
    const due = take(result({ ...entry, published:now - i }, { ...entry, published:now - i - 100, startsAt:now + 60 + i }),
      settings, now, i18n.t, lng)
    assert.equal(due.length, 2)
    assert.doesNotMatch(JSON.stringify(due), /settings\.|\{\{|额度已按期重置|额度提前恢复/)
  }
})

const google = { provider:'gemini', kind:'credit', published:now - 120, title:'Bonus AI credits',
  url:'https://blog.google/products-and-platforms/products/gemini/bonus/' }
const codex = { ...entry, url:'https://learn.chatgpt.com/docs/changelog#2027-01-01', kind:'voucher' }

test('Codex and Google accept only the corresponding official sources, not arbitrary social posts', () => {
  for (const item of [codex, google, { ...google, url:'https://antigravity.google/blog/special/' },
    { ...google, url:'https://blog.google/innovation-and-ai/models-and-research/gemini/launch/' }]) {
    assert.equal(officialLink(item.url, item.provider), true)
    assert.equal(officialLink(item.url, item.provider === 'codex' ? 'gemini' : 'codex'), false)
  }
  for (const path of ['https://x.com/antigravity/status/1','https://learn.chatgpt.com/docs/changelog#evil/path',
    'https://antigravity.google/blog-redirect/', 'https://blog.google/redirect/example', 'https://blog.google.evil/products-and-platforms/post',
    'https://blog.google/products-and-platforms/%2e%2e/redirect']) assert.equal(officialLink(path), false)
})

test('network polling is hourly even when local timers fire every 30 seconds', async () => {
  const { feedCheckDue } = await import('../src/lib/resetFeeds.ts')
  assert.equal(feedCheckDue(0, now), true)
  for (const elapsed of [0, 30, 600, 1800, 3599.9]) assert.equal(feedCheckDue(now, now + elapsed), false)
  for (const elapsed of [3600, 7200, -60]) assert.equal(feedCheckDue(now, now + elapsed), true)
})

test('the scope switch limits visible announcements and deliveries to Codex and Gemini', async () => {
  const claude = { ...entry, provider:'claude', url:'https://claude.com/changelog/reset-2' }
  const all = { ok:['codex','gemini','claude'], partial:['codex'], entries:[claude, codex, google] }
  assert.deepEqual(visibleAnnouncements(all, now, true), [codex,google])
  assert.deepEqual((await load())(all,{ ...settings, resetPriorityOnly:true },now,t,'en').map(m=>m.officialUrl), [codex.url,google.url])
})

test('a timed credit grant and reset voucher are distinct from automatic resets, including cross-posts', async () => {
  const take = await load()
  const startsAt = now + 1200
  const post = { ...google, startsAt }
  const report = { ok:['codex','gemini'], entries:[{ ...codex, startsAt },post,
    { ...post, url:'https://antigravity.google/blog/bonus/' }, { ...entry, kind:'unknown' }] }
  const notices = take(report,settings,now,t,'en')
  assert.equal(notices.length,2)
  assert.match(notices[0].title, /resetFeedVoucher/)
  assert.match(notices[1].title, /resetFeedCredit/)
  const alerts = take(report,settings,now+300,t,'en')
  assert.equal(alerts.length,2)
  assert.match(alerts[0].title,/resetFeedVoucherSoon/)
  assert.match(alerts[1].title,/resetFeedCreditSoon/)
  assert.ok(alerts.every(m => m.type === 'quotaResetSoon' && m.body.includes('resetFeedNotifyAt')))
  assert.deepEqual((await load())(report,settings,now+301,t,'en'),[])
})

test('manual times work offline, survive restart, expire, and never claim an account measurement', async () => {
  const take = await load()
  const config = { ...settings, resetFeeds:false, resetAt:{ gemini:now+960, codex:now-10, cursor:now+120 } }
  assert.deepEqual(take(undefined,config,now,t,'en'),[])
  assert.deepEqual(take(undefined,{ ...config, quotaResetSoon:false },now+60,t,'en'),[])
  const due = take(undefined,config,now+60,t,'en')
  assert.equal(due.length,1)
  assert.equal(due[0].type,'quotaResetSoon')
  assert.equal(due[0].officialUrl,undefined)
  assert.match(due[0].title,/resetFeedManualTitle.*Gemini/)
  assert.deepEqual((await load())(undefined,config,now+61,t,'en'),[])
  assert.deepEqual(take(undefined,{ ...config,resetAt:{ codex:now+960 } },now+60,t,'en',[now+979]),[])
  assert.deepEqual(take(undefined,{ ...config,resetAt:{ codex:now+960 } },now+61,t,'en'),[])
})

test('the official reset at the manually recorded minute supersedes a duplicate alert', async () => {
  const config = { ...settings, resetAt:{ gemini:now+600 } }
  const feed = { ok:['gemini'], entries:[{ ...google, kind:'reset', startsAt:now+618 }] }
  const due = (await load())(feed,config,now,t,'en')
  assert.equal(due.length,1)
  assert.equal(due[0].officialUrl,google.url)
  assert.deepEqual((await load())(undefined,config,now+30,t,'en'),[])
})

test('a local reminder sent while loading is not repeated by the pending public fetch', async () => {
  const config = { ...settings, resetAt:{ gemini:now+600 } }
  const feed = { ok:['gemini'], entries:[{ ...google, kind:'reset', startsAt:now+600 }] }
  assert.equal((await load())(undefined,config,now,t,'en').length,1)
  assert.deepEqual((await load())(feed,config,now+5,t,'en'),[])
  assert.deepEqual(visibleAnnouncements({ ok:['gemini'],entries:[{ ...google,url:resetArchive[0].url }] },now),[])
})

const subscribed = { ...settings, resetSocial:true }
const post = { provider:'codex', stage:'preview', kind:'reset', author:'thsottiaux', id:'2109812360596865224', published:now-300 }
const second = { provider:'gemini', stage:'preview', kind:'reset', author:'_mohansolo', id:'2099922649380192426', published:now-180 }
const staff = (...entries) => ({ status:'ok',checked:now,entries,sources:{codex:'ok',gemini:'ok',codexReset:'ok',x:'ok'} })
const report = (social, ...entries) => ({ ...result(...entries), social })

test('X previews require both opt-ins, current snapshots and exact staff links, never a timer',async()=>{
  const take = await load()
  const { socialLink, visibleSocial } = await import('../src/lib/resetFeeds.ts')
  const src = 'https://x.com/thsottiaux/status/' + post.id
  assert.equal(socialLink(src, 'codex'),true)
  assert.equal(socialLink(src, 'gemini'),false)
  assert.equal(officialLink(src),false)
  for (const url of [src+'?x',src+'#foo',src+'\n',src+'/../',src.replace('x.com','x.com.invalid'),null]) {
    assert.equal(socialLink(url),false)
  }
  for (const patch of [{author:'unknown'},{provider:'gemini'},{id:'12?x'},{id:'0'},{id:123},{published:now-86400},{published:now+1}]) {
    assert.deepEqual(visibleSocial(report(staff({...post,...patch})),now),[])
  }
  for (const patch of [{status:'limited'},{status:'unavailable'},{status:'unconfigured'},{checked:now-10801},{checked:now+301}]) {
    assert.deepEqual(take(report({...staff(post),...patch}),subscribed,now,t,'en'),[])
  }
  for (const cfg of [settings,{...subscribed,resetFeeds:false},{...subscribed,quotaEarlyReset:false}]) {
    assert.deepEqual(take(report(staff(post)),cfg,now,t,'en'),[])
  }
  const signals = {...staff({...post,startsAt:now+60}),status:'partial'}
  const [message] = take(report(signals),subscribed,now,t,'en')
  assert.equal(message.socialUrl,src)
  assert.match(message.body,/@thsottiaux/)
  assert.equal(message.officialUrl,undefined)
  assert.equal(message.type,'quotaEarlyReset')
  assert.deepEqual((await load())(report(signals),subscribed,now+15,t,'en'),[])
})

test('nearby posts merge across staff but keep both products, vouchers and top-ups distinct',async()=>{
  const { visibleSocial } = await import('../src/lib/resetFeeds.ts')
  const reply = {...second,author:'_anshulr',id:'2065159034869830019',published:now-5400}
  const social = staff(post,reply,second,post)
  assert.deepEqual(visibleSocial(report(social,codex,google),now).map(p=>p.author),['_mohansolo','thsottiaux'])
  assert.deepEqual(visibleSocial(report(social,entry),now).map(p=>p.author),['_mohansolo'])
  const mixed = {ok:['codex','gemini'],entries:[codex,google],social}
  const due = (await load())(mixed,subscribed,now,t,'en')
  assert.equal(due.length,4)
  assert.equal(due.filter(m=>m.socialUrl).length,2)
  assert.deepEqual((await load())(report(staff(reply)),subscribed,now+600,t,'en'),[])
})

test('confirmed resets that have already started never turn back into pending X previews',async()=>{
  const feed = report(staff(post),{...entry,startsAt:now-30})
  const { visibleSocial } = await import('../src/lib/resetFeeds.ts')
  assert.deepEqual(visibleAnnouncements(feed,now),[])
  assert.deepEqual(visibleSocial(feed,now),[])
  assert.deepEqual((await load())(feed,subscribed,now,t,'en'),[])
})

test('confirmation discovered in the lead window updates the inbox without another push',async()=>{
  const take = await load()
  assert.equal(take(report(staff(post)),subscribed,now,t,'en').length,1)
  const feed = result({...entry,startsAt:now+120})
  const upgrades = []
  assert.deepEqual(take(feed,subscribed,now+1,t,'en',[],(_,message)=>upgrades.push(message)),[])
  assert.equal(upgrades.length,1)
  assert.match(upgrades[0].body,/resetFeedSchedule/)
  assert.deepEqual((await load())(feed,subscribed,now+2,t,'en'),[])
})

test('official confirmation silently upgrades a saved X alert, with one later confirmed countdown',async()=>{
  const [first] = (await load())(report(staff(post)),subscribed,now,t,'en')
  const confirmations=[]
  const later = await load()
  const scheduled = {...entry,startsAt:now+5400,published:now+3500}
  const refresh = at=>later(result(scheduled),subscribed,at,t,'en',[],(...args)=>confirmations.push(args))
  assert.deepEqual(refresh(now+3600),[])
  assert.deepEqual(refresh(now+3601),[])
  assert.equal(confirmations.length,1)
  assert.equal(confirmations[0][0],first.socialUrl)
  assert.equal(confirmations[0][1].officialUrl,url)
  assert.deepEqual(refresh(now+4500).map(m=>m.type),['quotaResetSoon'])
  assert.deepEqual((await load())(result(scheduled),subscribed,now+4501,t,'en'),[])
})

test('an official reset wins over simultaneous and late X reports even across restart',async()=>{
  const first = (await load())(report(staff(post),entry),subscribed,now,t,'en')
  assert.deepEqual(first.map(m=>m.officialUrl),[url])
  assert.deepEqual((await load())(report(staff(post)),subscribed,now+120,t,'en'),[])
  const nextDay = now+48000
  const next = {...post,id:'2345',published:nextDay}
  const fresh = report({...staff(next),checked:nextDay})
  assert.equal((await load())(fresh,subscribed,nextDay,t,'en').length,1)
})

test('all locales mark staff messages as unconfirmed and interpolate their source',async()=>{
  for (const [i,lng] of ['zh','en','zh-tw','ja','ko','es','fr'].entries()) {
    const translation=JSON.parse(readFileSync(new URL('../src/i18n/locales/'+lng+'.json',import.meta.url)))
    const i18n=i18next.createInstance()
    await i18n.init({ lng,lowerCaseLng:true,resources:{[lng]:{translation}},fallbackLng:false })
    const at=now+i*86400
    const [message]=(await load())(report({...staff({...post,id:String(i+1),published:at}),checked:at}),subscribed,at,i18n.t,lng)
    assert.match(message.title,/Codex/)
    assert.match(message.body,/@thsottiaux/)
    assert.doesNotMatch(JSON.stringify(message),/settings\.|\{\{/)
  }
})

const aggregator = 'https://tokenusage.dev/resets'
const schedule = 'https://codexreset.ai/'

test('unresolved links, hints and past reports are read-only, even when all alert types are on', async()=>{
  const { visibleSocial, sourceCredit } = await import('../src/lib/resetFeeds.ts')
  const hint = { ...post, source:aggregator, stage:'hint', author:'' }
  const reported = { ...second,source:'https://tokenusage.dev/antigravity-reset', stage:'reported' }
  const feed = report(staff(hint,reported))
  assert.deepEqual(visibleSocial(feed,now).map(m=>m.stage),['reported','hint'])
  assert.equal(visibleSocial(feed,now)[1].url,'https://x.com/i/status/'+post.id)
  const take = await load()
  assert.deepEqual(take(feed,subscribed,now,t,'en'),[])
  assert.equal(sourceCredit(aggregator),'Data: tokenusage.dev')
  assert.equal(sourceCredit(schedule),'CodexReset')
  for(const source of [aggregator+'?redirect',aggregator+'/../',schedule+'unsafe','https://tokenusage.dev.evil/resets']) {
    assert.equal(sourceCredit(source),undefined)
    assert.deepEqual(visibleSocial(report(staff({...post,source})),now),[])
  }
  for(const patch of [{author:''},{provider:'gemini'},{stage:'official'},{kind:'credit'},{source:reported.source}]) {
    assert.deepEqual(visibleSocial(report(staff({...post,source:aggregator,...patch})),now),[])
  }
  const upgraded = take(report(staff({...post,source:aggregator})),subscribed,now,t,'en')
  assert.equal(upgraded.length,1)
  assert.equal(upgraded[0].socialSource,aggregator)
  assert.deepEqual((await load())(report(staff({...post,source:schedule})),subscribed,now+5,t,'en'),[])
})

test('CodexReset times are advisory and cannot arm a countdown', async()=>{
  const { visibleSocial } = await import('../src/lib/resetFeeds.ts')
  const scheduled={ ...post, source:schedule,startsAt:now+950 }
  const feed=report(staff(scheduled))
  assert.equal(visibleSocial(feed,now)[0].startsAt,scheduled.startsAt)
  const take = await load()
  assert.deepEqual(take(feed,{...subscribed,quotaEarlyReset:false},now+80,t,'en'),[])
  assert.deepEqual(take(feed,subscribed,now+81,t,'en').map(m=>m.type),['quotaEarlyReset'])
  assert.deepEqual(take(feed,subscribed,now+900,t,'en'),[])
  assert.deepEqual(visibleSocial(feed,now+950),[])
  assert.equal(visibleSocial(report(staff({...scheduled,source:aggregator})),now)[0].startsAt,undefined)
  assert.equal(visibleSocial(report(staff({...scheduled,stage:'hint'})),now)[0].startsAt,undefined)
})

test('automatic and banked notices remain distinct, and a matching voucher can upgrade silently', async()=>{
  const reset = {...post,source:aggregator}
  const voucher = {...reset,kind:'voucher',id:'321'}
  const take = await load()
  const due = take(report(staff(reset,voucher)),subscribed,now,t,'en')
  assert.equal(due.length,2)
  assert.match(due[1].title,/resetSocialVoucherTitle/)
  const upgrades = []
  assert.deepEqual(take(result(codex),subscribed,now+10,t,'en',[],(...args)=>upgrades.push(args)),[])
  assert.equal(upgrades[0][0],due[1].socialUrl)
  assert.equal(upgrades[0][1].officialUrl,codex.url)
  assert.deepEqual(take(result(entry),subscribed,now+20,t,'en',[],(...args)=>upgrades.push(args)),[])
  assert.equal(upgrades[1][0],due[0].socialUrl)
})

test('partial feed outages isolate the affected source, with no stale or duplicate delivery',async()=>{
  const { visibleSocial, affectedSources } = await import('../src/lib/resetFeeds.ts')
  const social = staff({...post,source:aggregator},{...post,source:schedule}, {...second,source:'https://tokenusage.dev/antigravity-reset'})
  social.status='partial'
  social.sources.gemini='unavailable'
  social.sources.x='limited'
  assert.equal(visibleSocial(report(social),now).length,1)
  assert.deepEqual(affectedSources(social),['tokenusage.dev · Antigravity','X API'])
  assert.equal((await load())(report(social),subscribed,now,t,'en').length,1)
  assert.deepEqual(visibleSocial(report(social),now+10801),[])
})

test('a combined staff post still shows the part the official bulletin has not covered',async()=>{
  const { visibleSocial } = await import('../src/lib/resetFeeds.ts')
  const both={...post,kind:'both',source:aggregator}
  assert.equal(visibleSocial(report(staff(both),entry),now)[0].kind,'voucher')
  assert.equal(visibleSocial(report(staff(both),codex),now)[0].kind,'reset')
  assert.deepEqual(visibleSocial(report(staff(both),entry,codex),now),[])
  const take=await load()
  assert.equal(take(report(staff(both)),subscribed,now,t,'en').length,1)
  assert.deepEqual(take(result(entry),subscribed,now+10,t,'en'),[])
  assert.deepEqual(take(result(codex),subscribed,now+20,t,'en'),[])
})
