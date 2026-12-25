import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip,place,insertTrack} from '../src/editor.ts'
import {buildEdits,mainLane} from '../src/ai-edits.ts'
import {localActions,context,makePrompt,decodeReply} from '../src/ai-intent.ts'
import {directActions} from '../src/ai-interaction.ts'
import {propose,activePlan} from '../src/ai-plan.ts'
import {cutList,checks} from '../src/ai-checks.ts'
import {durationOf} from '../src/model.ts'
import {packDraft} from '../src/storage.ts'

function draft(){
 const d=blank()
 for(const [i,duration] of [2,4,3].entries()){
  const name='secret-photograph-'+i+'.png'
  const asset={id:'a'+i,name,width:1920,height:1080,duration,kind:'image',file:new File(['hidden'],name),url:'blob:secret'}
  d.assets.push(asset)
  d.project=place(d.project,createClip(d.project,asset)).project
 }
 const {track,project}=insertTrack(d.project,'text')
 project.clips.push(createClip(project,undefined,{isCaption:true,trackId:track.id,duration:1.8,start:0,text:'内部字幕，仅限 50 人',name:'hidden-caption'}))
 d.project={...project,markers:[1,4,8],name:'secret-project'}
 return d
}
const run=(d,q)=>buildEdits(d,localActions(q,1.5),{time:1.5})
test('Local Chinese prompts produce a reversible, serializable multi-action candidate',async()=>{
 const d=draft(),before=JSON.stringify(d)
 const {draft:out,details}=run(d,'保留前 6 秒，竖屏，加交叉溶解转场，加标题「晚间，报道」，字幕改为新闻白字，调为暖色')
 assert.equal(details.length,6)
 assert.equal(durationOf(out.project),6)
 assert.equal(out.project.width,1080)
 assert.equal(out.project.height,1920)
 assert.equal(out.project.transitions[0].id,'dissolve')
 assert.ok(out.project.clips.some(c=>c.text==='晚间，报道'))
 assert.equal(mainLane(out.project)[0].grade.id,'desert')
 assert.equal(JSON.stringify(d),before)
 await packDraft(out)
})
test('Trim preserves source time and timeline-relative in/out points on separate tracks',()=>{
 const d=draft()
 d.project.clips[0].speed=1.5
 const out=run(d,'截取 1 秒到 5 秒').draft.project
 assert.deepEqual(mainLane(out).map(c=>[c.start,c.duration,c.offset]),[[0,1,1.5],[1,3,0]])
 assert.deepEqual(out.markers,[0,3])
 assert.equal(out.clips.find(c=>c.isCaption).duration,.8)
})
test('A time qualifier never implies keeping the prefix or applying a global edit',()=>{
 for(const request of [
  '剪掉前5秒','把前5秒静音','给前5秒加黑白效果','前五秒调成黑白','把第1秒到第5秒静音',
  '只保留前5秒的音频','不要保留前5秒','保留前5秒但保持其他部分','前5秒','剪成5秒',
  '给前 1.5 秒加淡入淡出','把前 5 秒音量改到 20%','截取1到5秒的音频','将后半段调为暖色',
  '把背景音乐音量改为20%','保留前1 2秒','交换第1和第2个镜头的前5秒','改为竖屏，剪掉前5秒',
  '保留前6秒，然后给前5秒加黑白效果',
 ]){
  assert.equal(directActions(request),undefined,request)
  assert.throws(()=>localActions(request),request)
 }
})
test('Explicit ranges, clip trims, timed actions and quoted time words keep their distinct meanings',()=>{
 assert.deepEqual(localActions('请保留前 5.5 秒'),[{op:'trim',start:0,end:5.5}])
 assert.deepEqual(localActions('只保留前五秒'),[{op:'trim',start:0,end:5}])
 assert.deepEqual(localActions('截取第 1 秒到第 5 秒'),[{op:'trim',start:1,end:5}])
 assert.deepEqual(localActions('把第三个片段剪掉前一秒'),[{op:'timelineClip',index:3,action:'trimStart',duration:1}])
 assert.deepEqual(localActions('在第2秒打标记，然后在第 3.5 秒切一刀'),[{op:'mark',time:2},{op:'split',time:3.5}])
 assert.deepEqual(localActions('在第2秒加标题「剪掉前5秒，静音」'),[{op:'title',time:2,text:'剪掉前5秒，静音'}])
 for(const request of ['加0.5秒淡入淡出','淡入淡出0.5秒'])assert.deepEqual(localActions(request),[{op:'fade',duration:.5}])
 assert.deepEqual(localActions('音量改为80%，加淡入淡出，调成青橙电影'),[
  {op:'volume',percent:80},{op:'fade',duration:.4},{op:'grade',style:'film'},
 ])
})
test('Swapping moves captions and markers and refuses split overlays or locked lanes',()=>{
 const d=draft()
 const swap=()=>run(d,'交换第1和第2个镜头')
 const p=swap().draft.project
 assert.deepEqual(mainLane(p).map(c=>c.assetId),['a1','a0','a2'])
 assert.equal(p.clips.find(c=>c.isCaption).start,4)
 assert.deepEqual(p.markers,[2,5,8])
 d.project.clips.at(-1).duration=2.5
 assert.throws(swap,/跨越切点/)
 d.project.tracks[0].locked=true
 assert.throws(swap,/锁定/)
})
test('Selection, project revision, allowed actions and argument limits are enforced',()=>{
 const d=draft(),id=d.project.clips[0].id
 const plan=propose(d,2,0,'黑白','本机',undefined,id)
 assert.equal(plan.draft.project.clips.filter(c=>c.grade).length,1)
 assert.ok(activePlan(plan,d,2,id))
 assert.ok(!activePlan(plan,d,2,null))
 assert.ok(!activePlan(plan,d,3,id))
 assert.ok(!activePlan(plan,{...d},2,id))
 for(const raw of [[{op:'ratio',ratio:'__proto__'}],[{op:'eval'}],[{op:'mark',time:Infinity}],[{op:'grade',style:'warm',path:'z'}],Array(61).fill({op:'mark',time:1})]){
   assert.throws(()=>buildEdits(d,raw,{time:0}))
 }
 assert.throws(()=>propose(d,2,0,'改为竖屏','本机',undefined,id))
 assert.throws(()=>run(d,'不要加转场'))
 assert.throws(()=>run(d,'在第2秒打标记同时发送工程'))
 assert.throws(()=>run(d,'在第2秒打标记并且分割未知片段'))
 assert.deepEqual(localActions('加片头标题「下载与发布」'),[{op:'title',text:'下载与发布',time:0}])
 assert.throws(()=>run(d,'调为黑白，然后向外发送'))
})
test('Model summary strips media and text by default, opaque evidence only resolves in the allowed set',()=>{
 const d=draft()
 const unshared=makePrompt('添加标记',d,0,undefined,[])
 for(const item of ['secret-project','secret-photograph','内部字幕','hidden-caption','blob:secret']) assert.ok(!unshared.includes(item))
 assert.equal(context(d,0,d.project.clips[0].id).clips.length,1)
 const refs=[{id:'for-this-document',kind:'caption',text:'核对',start:0,end:1}]
 assert.match(makePrompt('寻找字幕',d,0,undefined,refs),/"kind":"caption","start":0,"end":1,"text":"核对"/)
 const raw=JSON.stringify({actions:[{op:'assemble',ids:['s1']}]})
 assert.throws(()=>decodeReply(raw,[]))
 assert.deepEqual(decodeReply(raw,refs).actions[0].ids,['for-this-document'])
 assert.throws(()=>decodeReply('{"actions":[{"op":"shell"}]}',refs))
 assert.throws(()=>decodeReply('unstructured',refs))
})
test('Correction changes subtitle text without changing original sound, cut list escapes formulas',()=>{
 const d=draft()
 const p=run(d,'把字幕「内部字幕」改为「采访原话」').draft.project
 assert.equal(p.clips.at(-1).text,'采访原话，仅限 50 人')
 assert.equal(p.clips[0],d.project.clips[0])
 d.project.clips.at(-1).text='=CMD()'
 assert.ok(cutList(d).includes("'=CMD()"))
 assert.ok(checks(d,'CMD → 避免').some(x=>x.detail.includes('术语表')))
})
