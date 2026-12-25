import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {blank,createClip} from '../src/editor.ts'
import {chatReply,consumeStream,publicAnswer} from '../src/ai-stream.ts'
import {parseJob,parseWorkspace,offlineAnswer,consult,workspaceTool} from '../src/ai-workspace.ts'
import {localActions,makePrompt} from '../src/ai-intent.ts'
import {validTool} from '../server/mcp-tools.mjs'
import {timelineMcpFields,timelineContract} from '../src/ai-timeline-tools.ts'
import {visualMcpFields,visualCatalog,visualContract} from '../src/ai-visual-tools.ts'
import {runSpeech} from '../src/ai-speech-tool.ts'

test('Ordinary answers, older model output and tagged instructions are distinct. Neither partial tags nor hidden content reach the reader',()=>{
 const data=JSON.stringify({actions:[{op:'ratio',ratio:'9:16'}]})
 const opening='先收紧开头。'
 const tool='<framecut-edit>'+data+'</framecut-edit>'
 for(let i=0;i<tool.length;i++)assert.equal(publicAnswer(opening+tool.slice(0,i),true),opening)
 assert.equal(chatReply('你好啊！').answer,'你好啊！')
 assert.equal(chatReply('{"answer":"你好！","actions":[]}').answer,'你好！')
 assert.equal(chatReply('{"actions":[],"notes":["我建议保留开场"]}').answer,'我建议保留开场')
 assert.equal(publicAnswer('<think>不可见</think>可见',true),'可见')
 assert.equal(chatReply(opening+tool).payload,data)
 assert.equal(chatReply(data,true).payload,undefined)
 assert.equal(chatReply(opening+tool,true).payload,undefined)
 assert.throws(()=>chatReply(tool.slice(0,-4)))
 assert.throws(()=>chatReply('<framecut-edit>{}</framecut-edit>'))
})
test('Browser stream requires a complete terminal event, tolerates split UTF-8 and aborts incomplete responses',async()=>{
 const answer='这是第 1 个镜头 🌊'
 const progress=[]
 const read=events=>{
  const bytes=new TextEncoder().encode(events.map(e=>JSON.stringify(e)).join('\n'))
  const input=new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close()}})
  return consumeStream(new Response(input),new AbortController().signal,s=>progress.push(s))
 }
 assert.equal((await read([{type:'delta',text:answer},{type:'done',text:answer}])).text,answer)
 assert.deepEqual(progress,[answer])
 await assert.rejects(read([{type:'delta',text:'<framecut-edit>'}]),/中断/)
 await assert.rejects(read([{type:'error',error:'超时'}]),/超时/)
 await assert.rejects(consumeStream(new Response(new ReadableStream()),AbortSignal.abort(),()=>{}))
})
test('Advice and questions are read only even when they include a particular edit or a transition',async()=>{
 for(const input of ['你好啊','怎么剪辑更好啊','如何做交叉溶解转场','帮我写一段宣传文案','能不能把片头改为竖屏','怎么给第2个片段静音？','你觉得该选哪种滤镜？']){
  assert.equal(consult(input),true,input)
  assert.ok(offlineAnswer(input,blank()))
 }
 assert.equal(consult('加标题「为什么要坚持？」'),false)
 assert.equal(consult('标题变成红色','ask'),true)
 assert.throws(()=>localActions('怎么给第2个片段静音？'))
 assert.throws(()=>localActions('加我自定义的转场'))
 assert.deepEqual(parseWorkspace('跳到第3秒'),{op:'workspace',action:'seek',time:3})
 assert.throws(()=>workspaceTool({op:'workspace',action:'undo'}, {},()=>{}))
 assert.throws(()=>workspaceTool({op:'workspace',action:'open',panel:'export',upload:true},{},()=>{}))
 assert.deepEqual(parseJob('自动生成字幕'),{op:'transcribe'})
 assert.match((await runSpeech(blank(),new AbortController().signal,()=>{})).answer,/没有可听/)
})
test('Chat memory is bounded and omitted for a restricted scope. Project names and sources stay local',()=>{
 const d=blank()
 d.project.name='sensitive-name'
 d.project.clips=[createClip(d.project,undefined,{id:'title',name:'sensitive-title',text:'private-copy'})]
 const history=Array.from({length:9},(_,i)=>({user:'request-'+i,assistant:'reply-'+i}))
 const make=(only,options={})=>makePrompt('早上好',d,0,only,[],undefined,{history,...options})
 assert.doesNotMatch(make(),/sensitive-|private-copy|reply-2/)
 assert.match(make(),/reply-3/)
 assert.doesNotMatch(make('title'),/request-/)
 assert.doesNotMatch(make(undefined,{readOnly:true}),/timelineClip|<framecut-edit>/)
 assert.match(make(),/飘雪/)
 assert.match(make(),/timelineAdd/)
})
test('Standalone MCP schema stays in sync with editor tools and rejects hidden keys or wrong types',async()=>{
 const schema=JSON.parse(await readFile(new URL('../server/edit-schema.json',import.meta.url),'utf8'))
 assert.deepEqual(schema,{fields:{...timelineMcpFields,...visualMcpFields},guide:[timelineContract,visualContract],catalog:visualCatalog},'Run npm run sync:edit-schema after changing editing tools')
 const supports=a=>validTool('edit_propose',{instruction:'编辑',actions:[a]})
 for(const action of [{op:'effect',name:'飘雪',index:1},{op:'keyframe',time:.1,x:-2},{op:'timelineTrack',action:'add',kind:'video'}]){
  assert.equal(supports(action),true)
  assert.equal(supports({...action,upload:true}),false)
  assert.equal(supports({...action,selectedOnly:true}),false)
 }
 assert.equal(supports({op:'compose',shadow:'true'}),false)
 assert.equal(supports({op:'workspace',action:'play'}),false)
})
