import {test,expect} from '@playwright/test'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {startRenderService} from '../server/render-service.mjs'
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const click=(p,name)=>button(p,name).click()
async function open(page,url='/'){
 await page.goto(url);await click(page,'打开示例工程')
 await page.locator('.tl-image').first().waitFor()
 await click(page,'AI 剪辑助手')
 await page.locator('.ai-compose').waitFor()
 const box=page.getByLabel('输入剪辑要求')
 return async s=>{await box.fill(s);await box.press('Enter')}
}

test('Offline greetings, editorial advice, actual tools and multi-step undo',async({page})=>{
 const calls=[]
 page.on('request',r=>{if(r.method()==='POST')calls.push(r.url())})
 const send=await open(page)
 const log=page.getByRole('log',{name:'对话记录'})
 await send('你好啊')
 await expect(log).toContainText('你好！')
 const box=page.getByLabel('输入剪辑要求')
 await expect(box).toBeFocused()
 await page.keyboard.insertText('怎么给第2个镜头加转场？')
 await click(page,'生成剪辑提案')
 await expect(log).toContainText('相同轨道')
 await expect(box).toBeFocused()
 await send('怎么剪辑更好啊')
 await expect(log).toContainText('主轨有 4 个镜头')
 await expect(page.locator('.ai-applied')).toHaveCount(0)
 await send('第2个镜头加飘雪特效')
 await expect(page.locator('.ai-applied')).toContainText('飘雪')
 await log.locator('summary').last().click()
 await expect(log.locator('ol').last()).toContainText('特效')
 await send('给第一个镜头和第二个镜头之间加翻页转场')
 await expect(page.locator('.ai-applied')).toContainText('书页翻转')
 await send('新增一条视频轨道')
 await expect(page.locator('.ai-applied')).toContainText('轨')
 await send('检查成片')
 await expect(log).toContainText('没有可用的声音片段')
 await send('分析画面')
 await expect(log).toContainText('帧源画面')
 await send('自动生成字幕')
 await expect(log).toContainText('没有可听的音视频片段')
 await send('套用旅行纪实模板')
 await expect(page.locator('.ai-applied')).toContainText('栏目包装')
 await click(page,'撤销本轮剪辑')
 await send('跳到第4秒')
 await expect(log).toContainText('已定位到')
 await send('打开导出面板')
 await expect(page.locator('dialog[open]')).toBeVisible()
 expect(calls).toEqual([])
})

test('Agent-only edits normalize equivalent fields, retry one invalid proposal and never apply a partial edit',async({page})=>{
 const initial=process.env.FRAMECUT_AI_AGENTS
 process.env.FRAMECUT_AI_AGENTS='0'
 const calls=[]
 const request=i=>JSON.parse(calls[i].prompt.split('\n').at(-1))
 const styles=i=>request(i).时间线.clips.filter(c=>c.textStyle).map(c=>c.textStyle)
 const title={op:'textStyle',target:'title'}
 const invalid={...title,gradientAxis:'reverse'}
 const replies=[
  [{...title,color:'#cc1122',gradient:true,gradientColor:'#111122',gradientAngle:90}],
  [{op:'typography',target:'title',scope:'all',gradient_direction:'horizontal'}],
  [invalid],
  [{...title,gradientAngle:180}],
  [invalid,{...title,color:'#008855'}],
  [invalid,{...title,color:'#008855'}],
 ]
 let server
 try{
  server=await startRenderService({port:0,local:true})
  await page.route('**/api/ai/v1/capabilities',route=>route.fulfill({json:{
   version:1,agents:[{id:'codex',detail:'离线测试',available:true}],maxChars:32000,
   personal:false,enterprise:null,ollama:false,busy:false
  }}))
  await page.route('**/api/ai/v1/generate',route=>{
   const actions=replies[calls.length]
   calls.push(route.request().postDataJSON())
   return route.fulfill({json:{text:actions?JSON.stringify({actions}):'已核对当前标题样式。'}})
  })
  const send=await open(page,server.origin)
  await click(page,'连接')
  await page.locator('.ai-mode').filter({hasText:'Codex'}).click()
  await click(page,'去对话剪辑')
  const receipt=page.locator('.ai-applied')
  await send('标题换个颜色')
  await expect(receipt).toContainText('#cc1122')
  expect(calls).toHaveLength(1)
  expect(request(0).要求).toBe('标题换个颜色')

  await send('标题都渐变色改成水平方向的')
  await expect(receipt).toContainText(/水平\s*0°/)
  expect(calls).toHaveLength(2)
  expect(request(1).要求).toBe('标题都渐变色改成水平方向的')
  const before=styles(1)
  expect(before.filter(s=>s.gradient)).toEqual([expect.objectContaining({
   color:'#cc1122',gradientColor:'#111122',gradientAngle:90,
  })])
  expect(request(1).时间线.clips.some(c=>c.kind==='text'&&!c.textStyle.gradient)).toBe(true)
  const horizontal=before.map(s=>s.gradient?{...s,gradientAngle:0}:s)

  await send('让标题渐变改为从右到左')
  await expect(receipt).toContainText('180°')
  expect(calls).toHaveLength(4)
  expect(styles(2)).toEqual(horizontal)
  expect(styles(3)).toEqual(horizontal)
  expect(request(3).要求).toBe('让标题渐变改为从右到左')
  expect(calls[3].prompt).toContain('gradientAxis')
  expect(calls[3].prompt).toContain('gradientAngle')
  await click(page,'撤销本轮剪辑')
  await expect(page.locator('.ai-feedback')).toContainText('已撤销')

  await send('再把主标题渐变调为斜向，起点换成绿色')
  await expect(page.locator('.ai-feedback')).toContainText('第 1 步')
  await expect(receipt).toHaveCount(0)
  expect(calls).toHaveLength(6)
  expect(styles(4)).toEqual(horizontal)
  await send('现在的标题样式是什么？')
  await expect(page.locator('.ai-thread')).toContainText('已核对当前标题样式')
  expect(calls).toHaveLength(7)
  expect(styles(6)).toEqual(horizontal)
  expect(calls.every(c=>c.source==='codex')).toBe(true)
 }finally{
  await server?.close()
  if(initial===undefined)delete process.env.FRAMECUT_AI_AGENTS
  else process.env.FRAMECUT_AI_AGENTS=initial
 }
})

test('Agent corrections respect per-call confirmation, cancellation, opt-out and stale timeline checks',async({page})=>{
 const server=await startRenderService({port:0,local:true})
 let calls=0,release
 const hold=new Promise(resolve=>{release=resolve})
 try{
  await page.route('**/api/ai/v1/capabilities',route=>route.fulfill({json:{
   version:1,agents:[{id:'codex',detail:'离线测试',available:true}],maxChars:32000,
   personal:false,enterprise:null,ollama:false,busy:false
  }}))
  await page.route('**/api/ai/v1/generate',async route=>{
   const n=++calls
   if(n===5)await hold
   const action=n===3?{color:'#ee5566'}:{inkShade:'PRIVATE'}
   await route.fulfill({json:{text:JSON.stringify({actions:[{op:'textStyle',target:'title',...action}]})}})
  })
  const send=await open(page,server.origin)
  await click(page,'连接')
  await page.locator('.ai-mode').filter({hasText:'Codex'}).click()
  await click(page,'去对话剪辑')
  await click(page,'对话权限')
  await click(page,'发送前确认')
  await click(page,'完成')
  const prompt=page.getByLabel('输入剪辑要求')
  const consent=page.locator('.ai-consent')
  const receipt=page.locator('.ai-applied')
  const first=async()=>{
   await send('标题换个颜色')
   await click(page,'确认本次调用')
   await expect(consent).toContainText('确认让 Agent 修正一次')
   await expect(consent).not.toContainText('PRIVATE')
   await expect(receipt).toHaveCount(0)
  }
  await first()
  expect(calls).toBe(1)
  await consent.getByRole('button',{name:'取消'}).click()
  await expect(consent).toHaveCount(0)
  await first()
  expect(calls).toBe(2)
  await click(page,'确认本次调用')
  await expect(receipt).toContainText('#ee5566')
  await expect(prompt).toBeFocused()
  await expect(page.locator('.ai-turn')).toHaveCount(2)
  await click(page,'对话权限')
  await click(page,'直接发送')
  await page.getByLabel('允许 Agent 修正参数一次').uncheck()
  await click(page,'完成')
  await send('再调亮一点')
  await expect(page.locator('.ai-feedback')).toContainText('inkShade')
  expect(calls).toBe(4)
  await click(page,'对话权限')
  await page.getByLabel('允许 Agent 修正参数一次').check()
  await click(page,'完成')
  await send('再换个颜色')
  await expect.poll(()=>calls).toBe(5)
  await page.locator('.ai-head h2').click()
  await page.keyboard.press('m')
  release()
  await expect(page.locator('.ai-feedback')).toContainText('本次响应已丢弃')
  expect(calls).toBe(5)
  await expect(receipt).toHaveCount(0)
 }finally{
  release()
  await server.close()
 }
})

test('OpenAI gateway streams public answers before completion, then plans validated edits. Questions and stop cannot write',async({page})=>{
 const prompts=[],requests=[]
 let release,aborted=false
 const sse=v=>'data: '+JSON.stringify({choices:[{index:0,delta:v}]})+'\n\n'
 const remote=createServer(async(req,res)=>{
  const data=[]
  for await(const c of req)data.push(c)
  const body=JSON.parse(Buffer.concat(data))
  const prompt=body.messages.at(-1).content
  requests.push(body.stream)
  prompts.push(prompt)
  res.writeHead(200,{'content-type':'text/event-stream'})
  const send=content=>res.write(sse({content}))
  const edit='<framecut-edit>'+JSON.stringify({title:'组合调整',actions:[
   {op:'effect',name:'飘雪',index:2,strength:40},{op:'timelineTrack',action:'add',kind:'video'},
   {op:'textStyle',target:'title',color:'#4455aa'}]})+'</framecut-edit>'
  if(prompts.length===1){
   res.write(sse({reasoning_content:'PRIVATE_TRACE'}))
   send('你好，很高兴见到你。')
   await new Promise(ok=>{release=ok;res.on('close',ok)})
   send('可以聊剪辑，也可以聊别的。')
  }else if(prompts.length===2){
   send('小熊在月亮上种下一颗星星。')
  }else if(prompts.length===3){
   send('我建议先按节奏切镜，再统一色调。')
   send(edit)
  }else if(prompts.length===4){
   send('我会添加雪景特效，新增视频轨，并修改片头配色。\n<framecut-')
   send(edit.slice(5))
  }else if(prompts.length===5){
   send('保留这版，方便继续讨论。')
   send(edit)
  }else if(prompts.length===6){
   send('还在生成，随时可以停下。')
   res.on('close',()=>{aborted=true})
   return
  }else send('新问题已收到。')
  res.end('data: [DONE]\n\n')
 })
 remote.listen(0,'127.0.0.1');await once(remote,'listening')
 const env={FRAMECUT_AI_GATEWAY:'http://127.0.0.1:'+remote.address().port+'/v1',FRAMECUT_AI_PROTOCOL:'chat',FRAMECUT_AI_MODEL:'demo',FRAMECUT_AI_KEY:'secret-for-local-mock',FRAMECUT_AI_ALLOW_HTTP:'1',FRAMECUT_AI_AGENTS:'0'}
 const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]))
 Object.assign(process.env,env)
 let server
 try{
  server=await startRenderService({port:0})
  const send=await open(page,server.origin)
  await click(page,'连接')
  await page.locator('.ai-choices').getByRole('button',{name:/企业网关/}).click()
  await click(page,'去对话剪辑')
  const log=page.locator('.ai-thread')
  const box=page.getByLabel('输入剪辑要求')
  const idle=()=>expect(box).toHaveValue('')
  await send('你好啊')
  await expect(log).toContainText('你好，很高兴见到你。')
  await expect(button(page,'取消生成')).toBeVisible()
  await expect(log).not.toContainText('PRIVATE_TRACE')
  await expect(box).toBeFocused()
  await page.keyboard.insertText('写个童话，')
  await page.keyboard.press('Enter')
  release()
  await expect(log).toContainText('也可以聊别的')
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('写个童话，')
  expect(prompts).toHaveLength(1)
  await page.keyboard.insertText('十几个字')
  await page.keyboard.press('Enter')
  await expect(log).toContainText('小熊在月亮上')
  await expect(box).toBeFocused()
  expect(prompts[1]).toContain('写个童话，十几个字')
  expect(prompts[1]).toContain('很高兴见到你')
  await send('怎么剪辑更好啊？')
  await idle()
  await expect(log).toContainText('先按节奏切镜')
  await expect(page.locator('.ai-applied')).toHaveCount(0)
  await send('按你的方案改，第二镜加点雪，新增视频轨，再改标题颜色')
  await expect(page.locator('.ai-applied')).toContainText('飘雪')
  await expect(log).not.toContainText('<framecut')
  await expect(log).not.toContainText('textStyle')
  await log.locator('summary').last().click()
  await expect(log.locator('ol').last()).toContainText('轨道管理')
  await expect(log.locator('ol').last()).toContainText('文字编辑')
  await click(page,'撤销本轮剪辑')
  await click(page,'只问')
  await send('标题换个颜色')
  await idle()
  await expect(log).toContainText('保留这版')
  await expect(page.locator('.ai-applied')).toHaveCount(0)
  await send('讲个故事')
  await expect(log).toContainText('还在生成')
  await click(page,'取消生成')
  await expect.poll(()=>aborted).toBe(true)
  await expect(page.locator('.ai-feedback')).toContainText('已取消')
  await expect(box).toBeFocused()
  await click(page,'新对话')
  await send('新问题')
  await expect(log).toContainText('新问题已收到')
  expect(prompts.at(-1)).not.toContain('小熊在月亮上')
  expect(prompts.join('')).not.toMatch(/山海之间|\.jpg|PRIVATE_TRACE|blob:/)
  expect(requests).toEqual(Array(7).fill(true))
 }finally{
  release?.();remote.closeAllConnections();remote.close();await server?.close()
  for(const [key,v] of Object.entries(old)){if(v===undefined)delete process.env[key];else process.env[key]=v}
 }
})
