import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip,newTrack} from '../src/editor.ts'
import {buildEdits} from '../src/ai-edits.ts'
import {makeRequest,decodeReply} from '../src/ai-intent.ts'
import {skillContext,reportedSkills,skills} from '../src/ai-skills.ts'
import {agentCommand,agentIds} from '../server/inference-agent.mjs'
import {skillCatalog} from '../scripts/skill-catalog.mjs'
import published from '../server/edit-skills.json' with {type:'json'}

const make=(options,d=blank())=>makeRequest('继续调整画面',d,0,undefined,[],undefined,options)
const lastData=prompt=>JSON.parse(prompt.split('\n').at(-1))
test('Portable SKILL.md definitions match the distribution and each shipped example is valid',async()=>{
 assert.deepEqual(await skillCatalog(),published,'Run npm run sync:skills')
 assert.equal(skills.length,6)
 for(const s of skills){
  assert.ok(s.example&&s.title&&s.advice&&!s.advice.includes('"op"'))
  assert.doesNotMatch(s.body,/外部 MCP|editor_connect|edit_propose/)
  const examples=s.body.split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line))
  assert.ok(examples.length>0,s.id)
  for(const action of examples){
   if(action.op==='workspace'||action.op==='analyze'){
    assert.ok(action.op==='workspace'?action.action==='check':action.action==='preflight')
    continue
   }
   const refs=Array.from({length:3},(_,i)=>({id:'ref'+(i+1)}))
   const result=decodeReply(JSON.stringify({actions:[action]}),refs)
   assert.equal(result.actions[0].op,action.op)
   assert.deepEqual(result.repairs,[])
  }
 }
})
test('Auto selection is model-directed, manual choice ships just one guide and disabled means none',()=>{
 const auto=make({})
 assert.deepEqual(auto.skills.ids,skills.map(s=>s.id))
 for(const s of skills){
  assert.ok(auto.prompt.includes(s.body))
  const single=make({skill:s.id})
  assert.deepEqual(single.skills.ids,[s.id])
  assert.ok(single.prompt.includes(s.body))
  assert.equal(skills.filter(v=>single.prompt.includes(v.body)).length,1)
  assert.deepEqual(lastData(single.prompt),lastData(auto.prompt))
  assert.deepEqual(reportedSkills(['untrusted',...auto.skills.ids,s.id],single.skills),[s.title])
 }
 const disabled=make({skill:'off'})
 assert.equal(disabled.skills,undefined)
 assert.doesNotMatch(disabled.prompt,/帧序剪辑技能|\[framecut-/)
 assert.deepEqual(reportedSkills(['framecut-cut','untrusted'],disabled.skills),[])
 assert.throws(()=>make({skill:'../unknown'}))
})
test('Advice does not reveal executable examples, skills never displace user data or transcript permissions',()=>{
 const history=[{user:'test',assistant:'recent'}]
 const advice=make({history,readOnly:true})
 assert.doesNotMatch(advice.prompt,/<framecut-edit>|"op"|timelineClip|editor_get_context|assemble/)
 for(const s of skills)assert.ok(advice.prompt.includes(s.advice))
 const base=make({history,skill:'off'})
 for(const extra of [0,1300]){
  const limit=base.prompt.length+extra
  const optimized=make({history,limit})
  assert.ok(optimized.prompt.length<=limit)
  assert.deepEqual(lastData(optimized.prompt),lastData(base.prompt))
  assert.equal(optimized.skills.ids.length,extra?skills.length:0)
 }
 assert.throws(()=>make({skill:'framecut-look',limit:base.prompt.length}),/容不下/)
 const project=blank()
 project.project.name='PRIVATE'
 project.project.clips=[createClip(project.project,undefined,{text:'PRIVATE',id:'title'})]
 assert.doesNotMatch(make({skill:'framecut-story'},project).prompt,/PRIVATE/)
 assert.deepEqual(lastData(make({skill:'framecut-story'},project).prompt).文稿,[])
 assert.equal(skillContext('off',true,1000).text,'')
})
test('Isolated CLI transports include the same guidance without allowing filesystem or MCP tools',()=>{
 const {prompt}=make({skill:'framecut-cut'})
 for(const id of agentIds){
  const {input}=agentCommand(id,prompt)
  const content=id==='agy'?JSON.parse(input).message.content:input
  assert.ok(content.endsWith(prompt))
  assert.match(content,/禁止使用任何工具/)
  assert.doesNotMatch(content,/editor_read_skill|editor_connect/)
 }
})
test('Styles, transition and audio operate on distinct stable targets in a single edit',()=>{
 const d=blank(),p=d.project
 const [video,audio]=p.tracks,text=newTrack('text')
 p.tracks.unshift(text)
 function add(id,kind,track,start,extra={}){
  const asset={id,kind,width:1920,height:1080,duration:3,hasAudio:kind!=='image'}
  if(kind!=='text')d.assets.push(asset)
  p.clips.push(createClip(p,kind==='text'?undefined:asset,{id,start,duration:3,trackId:track.id,...extra}))
 }
 add('sub','text',text,0,{fontSize:30})
 add('first','video',video,0)
 add('second','image',video,3)
 add('main','text',text,0,{fontSize:108,typography:{gradient:true,gradientAngle:90}})
 add('third','image',video,6)
 add('caption','text',text,3,{isCaption:true})
 add('sound','audio',audio,0)
 const example=id=>JSON.parse(skills.find(s=>s.id===id).body.split('\n').find(s=>s.startsWith('{')))
 const actions=['framecut-text','framecut-cut','framecut-look','framecut-audio'].map(example)
 const timeline=lastData(make({},d).prompt).时间线
 assert.equal(timeline.clips.find(c=>c.clip===7).volume,1)
 const result=buildEdits(d,actions,{time:1}).draft.project
 assert.equal(result.clips[3].typography.gradientAngle,0)
 assert.equal(result.clips[0],p.clips[0])
 assert.equal(result.clips[5],p.clips[5])
 assert.equal(result.transitions[0].from,'first')
 assert.equal(result.transitions[0].to,'second')
 assert.equal(result.clips[2].grade.strength,.35)
 assert.equal(result.clips[6].volume,.7)
 assert.equal(result.clips[6].fadeOut,.5)
 assert.equal(p.clips[3].typography.gradientAngle,90)
})
