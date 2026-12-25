import assert from 'node:assert/strict'
import {test} from 'node:test'
import {blank,createClip,newTrack} from '../src/editor.ts'
import {packDraft} from '../src/storage.ts'
import {applyTimeline,parseTimeline,timelineContext,timelineFields,timelineMcpFields,validateTimeline} from '../src/ai-timeline-tools.ts'

function sample(){
 const d=blank(),p=d.project
 p.name='secret-show'
 const [main,audio]=p.tracks
 const text=newTrack('text'),top=newTrack('video')
 p.tracks=[text,top,main,audio]
 d.assets=['video','audio','image'].map((kind,i)=>({kind,id:'asset-private-'+i,url:'blob:private',
  name:'private-file-'+i,file:new File(['fixture'],'private-original-'+i),duration:12,width:1920,height:1080,hasAudio:i<2}))
 const clip=(id,track,asset,start,duration,options={})=>createClip(p,d.assets[asset],{id,trackId:track.id,start,duration,...options})
 p.clips=[
  clip('second',main,0,3,4,{offset:3}),clip('first',main,0,0,3),clip('third',main,2,8,2),
  clip('music',audio,1,0,7),clip('title',text,null,0,3,{text:'secret-caption',fontSize:100}),
  clip('overlay',top,2,0,2),
 ]
 p.transitions=[{id:'dissolve',from:'first',to:'second',duration:.5}]
 p.markers=[1,2,3]
 return d
}
const pick=(d,id)=>d.project.clips.find(c=>c.id===id)
const action=(action,data={})=>({op:'timelineClip',action,...data})
const track=(action,data={})=>({op:'timelineTrack',action,...data})
function run(d,command,selected=undefined,base=d){
 const a=typeof command==='string'?parseTimeline(command):command
 assert.ok(a,command)
 const {draft,detail}=applyTimeline(d,a,{selected,time:1},base)
 assert.doesNotMatch(detail,/secret|private|blob:/)
 return draft
}
test('Anonymous summary preserves numbering by the UI, with selection-scoped tracks, media and no private fields',()=>{
 const d=sample(),context=timelineContext(d)
 assert.doesNotMatch(JSON.stringify(context),/secret|private|blob:|music|title|file|url|overlay/)
 assert.deepEqual(context.tracks.map(t=>[t.track,t.kind,t.index]),[[1,'text',1],[2,'video',2],[3,'video',1],[4,'audio',1]])
 assert.deepEqual(timelineContext(d,'music'),{tracks:[context.tracks[3]],assets:[context.assets[1]]})
 assert.deepEqual(timelineContext(d,'missing'),{tracks:[],assets:[]})
 assert.deepEqual(timelineContext(d,'title').assets,[])
})
test('Local grammar consumes the entire edit and rejects questions, compound phrases and malformed arguments',()=>{
 for(const [q,a] of [
  ['请把第1个镜头改成2倍速',action('speed',{index:1,speed:2})],
  ['把第一段视频调到两倍速',action('speed',{index:1,speed:2})],
  ['把第三个片段剪掉前一秒',action('trimStart',{index:3,duration:1})],
  ['第二个镜头复制一份',action('duplicate',{index:2})],
  ['将第2个镜头移到第3秒',action('move',{index:2,time:3})],
  ['把选中的片段时长改为2.5秒',action('duration',{selectedOnly:true,duration:2.5})],
  ['第一个片段在第1秒切开',action('split',{index:1,time:1})],
  ['第一个片段波纹删除',action('rippleDelete',{index:1})],
  ['分离选中的视频音频',action('extractAudio',{selectedOnly:true})],
  ['把第2个镜头分离音频',action('extractAudio',{index:2})],
  ['从第1秒到第3秒设为播放区间',{op:'timelineRange',action:'set',start:1,end:3}],
  ['将项目名改为「今日 现场」',{op:'timelineProject',name:'今日 现场'}],
  ['将第1条音频轨道静音',track('mute',{kind:'audio',index:1})],
  ['视频轨1取消静音',track('unmute',{kind:'video',index:1})],
  ['第1个素材加到第1秒',{op:'timelineAdd',asset:1,time:1}],
 ])assert.deepEqual(parseTimeline(q),a,q)
 for(const q of ['这个镜头如何处理？','第一个镜头改到3倍速好吗','不要删除第一个镜头','禁止静音第2个镜头','删除第2个镜头然后添加音乐','删除第1个镜头，发布成片','第0个镜头变速2倍','第1个镜头变速9倍','我建议复制当前镜头','取消静音并加字幕','清除标记吗','重复 1 2 倍速','把项目改名为不使用引号'])assert.equal(parseTimeline(q),undefined,q)
})
test('Clip and shot ordinals remain anchored after edits and ripple editing affects one lane only',async()=>{
 const base=sample(),initial=JSON.stringify(base)
 let d=run(base,'波纹删除第1个镜头')
 assert.equal(pick(d,'second').start,0)
 assert.equal(pick(d,'third').start,5)
 assert.equal(pick(d,'first'),undefined)
 assert.equal(pick(d,'music'),pick(base,'music'))
 assert.equal(d.project.transitions.length,0)
 assert.throws(()=>run(d,action('delete',{index:1}),undefined,base))
 d=run(d,action('delete',{index:2}),undefined,base)
 assert.equal(pick(d,'second'),undefined)
 assert.ok(pick(d,'third'))
 d=run(d,action('mute',{clip:4}),undefined,base)
 assert.equal(pick(d,'music').volume,0)
 assert.equal(JSON.stringify(base),initial)
 await packDraft(d)
})
test('Cut, trim, slip, speed and length retain valid source timing and reconcile adjacent transitions',async()=>{
 const d=sample()
 const split=run(d,'第一个片段在第1秒切开')
 const right=split.project.clips.find(c=>c.start===1)
 assert.equal(right.offset,1)
 assert.equal(split.project.transitions[0].from,right.id)
 const shorter=run(d,action('trimStart',{index:2,time:4}))
 assert.equal(pick(shorter,'second').offset,4)
 assert.equal(shorter.project.transitions.length,0)
 assert.equal(pick(run(d,action('trimEnd',{index:2,time:6})),'second').duration,3)
 const tail=run(d,'第2个镜头截掉前1秒')
 assert.equal(pick(tail,'second').offset,4)
 assert.equal(pick(tail,'second').start,4)
 assert.equal(pick(tail,'first'),pick(d,'first'))
 assert.equal(pick(run(d,'第2个镜头截掉后1秒'),'second').duration,3)
 assert.equal(pick(run(d,action('slip',{index:2,offset:7})),'second').offset,7)
 const faster=run(d,'第一段视频加速到2倍')
 assert.equal(pick(faster,'first').duration,1.5)
 assert.equal(pick(faster,'first').speed,2)
 const slower=run(d,action('speed',{index:1,speed:.5}))
 assert.equal(pick(slower,'second').start,6)
 assert.equal(pick(slower,'music').duration,7)
 assert.equal(pick(run(d,'把第三个镜头时长设为7秒'),'third').duration,7)
 for(const a of [action('duration',{index:2,duration:10}),action('slip',{index:2,offset:10}),action('speed',{index:3,speed:2}),action('trimEnd',{index:2,time:2})])assert.throws(()=>run(d,a))
 for(const result of [split,shorter,faster,slower])await packDraft(result)
})
test('Moves and placement respect exact coordinates and occupied, wrong-kind, locked and hidden lanes',async()=>{
 const d=sample()
 const moved=run(d,'把第3个镜头移动到第7秒')
 assert.equal(pick(moved,'third').start,7)
 const toTop=run(d,action('move',{index:2,track:2}))
 assert.equal(pick(toTop,'second').trackId,d.project.tracks[1].id)
 assert.equal(pick(toTop,'second').start,3)
 const copy=run(d,action('duplicate',{index:1,track:2,time:4}))
 assert.equal(copy.project.clips.at(-1).start,4)
 assert.notEqual(copy.project.clips.at(-1).id,'first')
 for(const a of [action('move',{index:3,time:5}),action('move',{index:2,track:4}),
  action('duplicate',{index:2,track:3,time:0}),{op:'timelineAdd',asset:3,time:2,track:3}])assert.throws(()=>run(d,a))
 const added=run(d,{op:'timelineAdd',asset:1,offset:3,duration:4,track:3})
 assert.equal(added.project.clips.at(-1).start,10)
 assert.equal(added.project.clips.at(-1).offset,3)
 const pip=run(d,'第三个素材作为画中画')
 assert.equal(pip.project.clips.at(-1).picture.shape,'natural')
 const bg=run(d,action('background',{index:1,asset:3}))
 assert.equal(bg.project.clips.at(-1).duration,3)
 assert.equal(bg.project.tracks[3].id,bg.project.clips.at(-1).trackId)
 for(const out of [copy,added,pip,bg])await packDraft(out)
 d.project.tracks[1].hidden=true
 d.project.tracks[2].locked=true
 for(const a of [action('delete',{index:1}),action('move',{clip:6,time:1}),{op:'timelineAdd',asset:3,track:2},{op:'timelineAdd',asset:3,track:3}])assert.throws(()=>run(d,a))
})
test('Audio separation, restoring original audio and scoped mute preserve the remaining tracks',async()=>{
 const d=sample(),extracted=run(d,action('extractAudio',{index:2}))
 assert.equal(pick(extracted,'second').audioDetached,true)
 const audio=extracted.project.clips.at(-1)
 assert.equal(audio.kind,'audio')
 assert.equal(audio.assetId,d.assets[0].id)
 assert.equal(audio.offset,3)
 assert.notEqual(audio.trackId,pick(d,'music').trackId)
 assert.throws(()=>run(extracted,action('extractAudio',{index:2})))
 const restored=run(extracted,action('restoreAudio',{index:2}))
 assert.equal(pick(restored,'second').audioDetached,false)
 assert.equal(pick(restored,'second').volume,1)
 const muted=run(d,'选中片段静音','music')
 assert.equal(pick(muted,'music').volume,0)
 assert.equal(pick(muted,'first').volume,1)
 assert.equal(pick(run(muted,'选中的音频取消静音','music'),'music').volume,1)
 await packDraft(extracted)
 await packDraft(restored)
})
test('Selection and protected-track constraints prevent edits escaping the current clip',()=>{
 const d=sample()
 for(const a of [action('delete',{clip:1}),action('speed',{speed:.5}),action('rippleDelete'),action('duration',{duration:5}),
  action('background',{asset:3}),track('add',{kind:'video'}),{op:'timelineAdd',asset:1},{op:'timelineProject',fps:50},
  {op:'timelineRange',action:'set',start:0,end:2},{op:'timelineMarker',action:'clear'}])assert.throws(()=>run(d,a,'first'))
 assert.throws(()=>run(d,'删除选中的片段'))
 d.project.tracks[2].hidden=true
 for(const a of [action('delete'),action('delete',{index:1}),action('delete',{clip:2}),{op:'timelineProject',fps:60}])assert.throws(()=>run(d,a))
 assert.ok(pick(d,'first'))
})
test('Track operations use UI numbering, only remove empty tracks, and leave locked tracks alone',async()=>{
 let d=sample()
 d=run(d,'给第一条视频轨消除空隙')
 assert.equal(pick(d,'third').start,7)
 d=run(d,'新增一条音频轨道')
 assert.equal(d.project.tracks.length,5)
 d=run(d,track('removeEmpty',{kind:'audio',index:2}))
 assert.throws(()=>run(d,track('removeEmpty',{track:4})))
 d=run(d,'把第1条音频轨道静音')
 assert.equal(d.project.tracks[3].muted,true)
 d=run(d,track('hide',{kind:'video',index:1}))
 assert.equal(d.project.tracks[2].hidden,true)
 d=run(d,track('show',{track:3}))
 d=run(d,track('up',{track:3}))
 assert.equal(d.project.tracks[1].id,pick(d,'first').trackId)
 d=run(d,'锁定第1条音频轨道')
 assert.throws(()=>run(d,'音频轨1取消静音'))
 assert.throws(()=>run(d,track('unlock',{track:4})))
 await packDraft(d)
})
test('Range changes are non-destructive, marker removal is exact, and canvas resizes preserve text',async()=>{
 let d=sample()
 const clips=d.project.clips
 d=run(d,'设置播放区间为1秒到5秒')
 assert.deepEqual(d.project.range,{start:1,end:5})
 d=run(d,'出点改为4秒')
 assert.equal(d.project.range.end,4)
 d=run(d,'清除播放区间')
 assert.equal(d.project.range,undefined)
 d=run(d,'删除第2秒的标记')
 assert.deepEqual(d.project.markers,[1,3])
 d=run(d,{op:'timelineMarker',action:'add',time:4})
 assert.deepEqual(d.project.markers,[1,3,4])
 d=run(d,'清空全部标记')
 assert.deepEqual(d.project.markers,[])
 assert.equal(d.project.clips,clips)
 d=run(d,'把项目名改为「新版」')
 d=run(d,'把分辨率改为3840×2160')
 d=run(d,'画布背景改为白色')
 d=run(d,'视频帧率改为25fps')
 assert.equal(d.project.name,'新版')
 assert.equal(d.project.background,'#ffffff')
 assert.equal(d.project.fps,25)
 assert.equal(pick(d,'title').fontSize,200)
 assert.equal(pick(d,'title').text,'secret-caption')
 await packDraft(d)
})
test('Action schemas reject injected, extraneous, ill-typed or conflicting fields before execution',()=>{
 for(const [op,fields] of Object.entries(timelineMcpFields))assert.deepEqual(Object.keys(fields),timelineFields[op].split(' '))
 for(const a of [
  {op:'timelineTrack',action:'unlock',track:1},track('show',{index:1}),track('mute',{index:1,track:1,kind:'audio'}),
  action('speed',{index:0,speed:1}),action('speed',{speed:1.5,clip:1,index:1}),action('delete',{time:5}),
  action('trimStart',{time:2,duration:1}),
  action('move',{time:Infinity}),action('speed',{speed:NaN}),action('delete',{selectedOnly:false}),
  {op:'timelineProject',fps:27},{op:'timelineProject',width:1920},{op:'timelineProject',background:'javascript:alert(0)'},
  {op:'timelineRange',action:'set',start:2,end:1},{op:'timelineAdd',asset:1,url:'http://example.org'},
  {op:'timelineMarker',action:'clear',time:3},action('toString'),Object.create({op:'timelineClip',action:'delete'}),
  JSON.parse('{"op":"timelineClip","action":"delete","__proto__":{"name":"x"}}'),
 ])assert.throws(()=>validateTimeline(a))
})
