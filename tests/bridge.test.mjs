import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createBridge } from '../server/bridge.mjs'
import { tools, validTool } from '../server/mcp-tools.mjs'
import skills from '../server/edit-skills.json' with {type:'json'}

async function fixture(t, settings={}) {
  const bridge = createBridge({enabled:true, ...settings})
  const http = createServer(bridge.handle)
  http.listen(0,'127.0.0.1')
  await once(http,'listening')
  t.after(async()=>{
    bridge.close()
    http.closeAllConnections()
    await new Promise(done=>http.close(done))
  })
  const port = http.address().port
  const origin = 'http://127.0.0.1:'+port
  const endpoint = origin + '/api/bridge/v1/'
  const send = async(name,body,headers={})=>{
    const res = await fetch(endpoint+name,body===undefined ? {} : {method:'POST',
      headers:{Origin:origin,'content-type':'application/json',...headers},body:JSON.stringify(body)})
    return {status:res.status,...await res.json()}
  }
  return {send,port,http}
}

// Separate, real stdio process. Keeps the project test suite independent of
// npm SDK versions while exercising framing, initialization and cancellation.
async function client(t,port) {
  const child=spawn(process.execPath,[fileURLToPath(new URL('../server/mcp.mjs', import.meta.url)), '--port',String(port)],
    {windowsHide:true,stdio:['pipe','pipe','inherit']})
  const output=createInterface({input:child.stdout})
  const replies=new Map()
  output.on('line',line=>{
    const rpc=JSON.parse(line)
    assert.equal(rpc.jsonrpc,'2.0')
    assert.ok(replies.has(rpc.id),'unrequested or uncancelled reply')
    replies.get(rpc.id)(rpc)
    replies.delete(rpc.id)
  })
  function notify(method,params) {
    child.stdin.write(JSON.stringify({method,jsonrpc:'2.0',params})+'\n')
  }
  let seq=0
  function call(method,params={}) {
    const id=++seq
    const promise=new Promise(resolve=>replies.set(id,resolve))
    child.stdin.write(JSON.stringify({method,jsonrpc:'2.0',params,id})+'\n')
    return Object.assign(promise,{id})
  }
  const tool=(name,args={})=>call('tools/call',{name,arguments:args})
  const stop=async()=>{
    if (child.exitCode!==null) return
    const done=once(child,'exit')
    child.stdin.end()
    await done
  }
  t.after(stop)
  const answer=await call('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'Test Client',version:'1.0'},capabilities:{}})
  assert.equal(answer.result.protocolVersion,'2025-11-25')
  notify('notifications/initialized')
  return {tool,call,notify,stop}
}

test('MCP schema accepts editor proposals only, never execution or arbitrary fields',()=>{
  assert.ok(validTool('edit_propose',{instruction:'拆分后调色',actions:[{op:'split',time:1.5},{op:'grade',style:'mono'}]}))
  for(const action of [{op:'trim',start:5,end:1},{op:'title',text:'a',path:'/'},
    {op:'swap',first:1,second:1},{op:'volume',percent:201},{op:'mark',time:NaN},
    {op:'setScript',cmd:'invalid'},null]) {
    assert.ok(!validTool('edit_propose',{instruction:'ignored',actions:[action]}))
  }
  assert.ok(!validTool('edit_propose',{instruction:'a',actions:Array(61).fill({op:'mark',time:1})}))
  assert.ok(!validTool('edit_apply',{}))
  assert.ok(!validTool('export_preflight',{approved:true}))
  assert.ok(!validTool('transcript_search',{query:''}))
  assert.ok(!validTool('timeline_locate',{time:-1}))
})
test('Bridge is opt-in, only accepts local, fixed role and origin, and throttles invalid codes',async t=>{
  const off=await fixture(t,{enabled:false})
  assert.equal((await off.send('status')).status,404)
  const {send}=await fixture(t)
  assert.equal((await send('status')).enabled,true)
  assert.equal((await send('pair',{}, {Origin:'https://example.com'})).status,403)
  assert.equal((await send('pair',{}, {'x-forwarded-host':'example.com'})).status,403)
  assert.equal((await send('invite',{client:'web'})).status,403)
  assert.equal((await send('invite',{client:'web'},{'x-frame-bridge':'stdio','sec-fetch-site':'same-origin'})).status,403)
  assert.equal((await send('status',{})).status,403)
  assert.equal((await send('other',{})).status,404)
  for (let i=0;i<8;i++) assert.equal((await send('pair',{code:String(i)})).status,403)
  assert.equal((await send('pair',{code:'0'})).status,429)
})
test('MCP skills use a static allowlist and require neither an editor session nor an HTTP request',{timeout:10_000},async t=>{
  const {http,port}=await fixture(t)
  let requests=0
  http.on('request',()=>{requests++})
  const {tool,call}=await client(t,port)
  const listed=(await call('tools/list')).result.tools
  const staticNames=['editor_list_skills','editor_read_skill']
  assert.deepEqual(listed.map(t=>t.name),[...tools.map(t=>t.name),...staticNames])
  for(const name of staticNames) {
    const item=listed.find(t=>t.name===name)
    assert.equal(item.annotations.readOnlyHint,true)
    assert.equal(item.inputSchema.additionalProperties,false)
  }
  assert.ok(skills.length)
  const catalog=(await tool('editor_list_skills')).result.structuredContent.skills
  assert.deepEqual(catalog,skills.map(({id,title,description,example})=>({id,title,description,example})))
  assert.deepEqual(listed.find(t=>t.name==='editor_read_skill').inputSchema.properties.id.enum,catalog.map(s=>s.id))
  for(const meta of catalog) {
    const read=(await tool('editor_read_skill',{id:meta.id})).result
    const entry=skills.find(s=>s.id===meta.id)
    assert.equal(read.isError,false)
    const {guide,...summary}=read.structuredContent
    assert.deepEqual(summary,meta)
    assert.ok(guide.includes(entry.guide.split('##')[0].trim()))
    assert.ok(guide.includes('## 外部 MCP'))
    assert.doesNotMatch(guide,/## 应用内|"op":"workspace"|"op":"analyze"/)
  }
  for(const args of [{},null,{id:7},{id:'../private'},{id:'__proto__'},{id:catalog[0].id,path:'secret'}])
    assert.equal((await tool('editor_read_skill',args)).result.isError,true)
  assert.equal((await tool('editor_list_skills',{projectId:'tab'})).result.isError,true)
  assert.equal((await tool('editor_get_context')).result.isError,true)
  assert.equal((await tool('edit_propose',{instruction:'标记'})).result.isError,true)
  assert.equal(requests,0)
  // The HTTP bridge registry must never dispatch stdio-only tools to an editor.
  assert.equal(validTool('editor_list_skills',{}),false)
  assert.equal(validTool('editor_read_skill',{id:catalog[0].id}),false)
})
test('MCP stdio pairs, isolates pages and proposals, enters review, and revokes on close',{timeout:16_000},async t=>{
  const {send,port}=await fixture(t)
  const {call,tool}=await client(t,port)
  const v='io.modelcontextprotocol/protocolVersion'
  assert.equal((await call('server/discover',{_meta:{[v]:'2026-07-28'}})).result.resultType,'complete')
  assert.equal((await call('server/discover',{_meta:{[v]:'future'}})).error.code,-32022)
  assert.equal((await tool('editor_get_context')).result.isError,true)
  const invitation=await tool('editor_connect')
  const {code}=invitation.result.structuredContent
  assert.match(code,/^\d{8}$/)
  assert.ok(!JSON.stringify(invitation).includes('secret'))
  assert.equal((await tool('editor_connect')).result.structuredContent.code,code)
  const projectId='tab-one'
  const pair=await send('pair',{code,projectId,transcript:false})
  assert.equal(pair.client,'Test Client')
  assert.equal((await send('pair',{code,projectId,transcript:true})).status,403)
  const user={token:pair.token, projectId}
  assert.equal((await send('poll',{...user,projectId:'tab-two'})).status,410)
  assert.equal((await send('poll',{...user,token:'wrong'})).status,410)
  assert.equal((await tool('editor_connect')).result.structuredContent.paired,true)
  assert.equal((await tool('editor_read_skill',{id:skills[0].id})).result.structuredContent.id,skills[0].id)
  assert.equal((await tool('transcript_search',{query:'示例'})).result.isError,true)
  assert.equal((await tool('edit_propose',{instruction:'试剪',actions:[{op:'assemble',ids:['example']}]})).result.isError,true)
  assert.equal((await tool('edit_request_review',{planId:'other'})).result.isError,true)
  assert.equal((await tool('edit_apply')).error.code,-32602)
  async function interact(name,args,result) {
    const waiting=tool(name,args)
    const {request}=await send('poll',user)
    assert.equal(request.name,name)
    assert.deepEqual(request.args,args)
    assert.equal((await send('reply',{...user,id:'wrong',result})).accepted,false)
    assert.equal((await send('reply',{...user,id:request.id,result})).accepted,true)
    assert.equal((await send('reply',{...user,id:request.id,result})).accepted,false)
    assert.deepEqual((await waiting).result.structuredContent,result)
  }
  await interact('editor_get_context',{},{fps:30})
  await interact('edit_propose',{instruction:'在第 2 秒标记',actions:[{op:'mark',time:2}]},{planId:'abc'})
  await interact('edit_request_review',{planId:'abc'},{state:'pending'})
  await interact('task_status',{taskId:'abc'},{state:'pending'})
  await interact('task_cancel',{taskId:'abc'},{state:'cancelled'})
  assert.equal((await send('close',user)).status,200)
  assert.equal((await tool('editor_get_context')).result.isError,true)
})
test('Transcript grant, in-flight cancellation, fresh pairing and expiration',{timeout:14_000},async t=>{
  let current=10_000
  const {send,port}=await fixture(t,{now:()=>current,commandTimeout:600})
  const c=await client(t,port)
  const code=async()=>(await c.tool('editor_connect')).result.structuredContent.code
  const info={projectId:'A',transcript:true,code:await code()}
  current+=121_000
  assert.equal((await send('pair',info)).status,403)
  const {token}=await send('pair',{...info,code:await code()})
  const user={token,projectId:'A'}
  const work=c.tool('transcript_search',{query:'时间'})
  const first=await send('poll',user)
  assert.equal(first.request.name,'transcript_search')
  c.notify('notifications/cancelled',{requestId:work.id})
  assert.equal((await send('poll',user)).cancelled,first.request.id)
  const timedOut=c.tool('timeline_locate',{time:4})
  const located=await send('poll',user)
  assert.equal((await timedOut).result.isError,true)
  assert.equal((await send('poll',user)).cancelled,located.request.id)
  current+=30*60_000+1
  assert.equal((await send('poll',user)).status,410)
  const fresh=await send('pair',{...info,code:await code()})
  assert.notEqual(fresh.token,token)
  const poll=send('poll',{...user,token:fresh.token})
  await c.stop()
  assert.equal((await poll).status,410)
})
