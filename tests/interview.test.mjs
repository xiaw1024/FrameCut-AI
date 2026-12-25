import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank, createClip, insertTrack, newTrack} from '../src/editor.ts'
import {durationOf} from '../src/model.ts'
import {pose} from '../src/keyframes.ts'
import {packDraft} from '../src/storage.ts'
import {assembleInterview,listEvidence,trimEvidence,wordSpans,uncertainWords,reviewFlags} from '../src/interview-engine.ts'
import {matchScript,reviewCandidates,timedSelection} from '../src/interview-match.ts'
import {interviewIndex,mergeWords,prepareInterview,recordInterview} from '../src/interview-store.ts'

function media(id='camera',kind='video') {
  return {id,kind,name:id+'.mp4',duration:42,width:1920,height:1080,hasAudio:true,url:'blob:fixture',
    file:new File(['test'],id+'.mp4',{type:'video/mp4'})}
}
function fixture() {
  const {project:p,track}=insertTrack(blank().project,'text')
  const asset=media()
  const video=createClip(p,asset,{duration:10,offset:2,speed:2,trackId:p.tracks[1].id,
    effects:[{id:'op-push',strength:.5,speed:1}],keyframes:[0,9].map(time=>({time,x:time/10,y:0,curve:'smooth',rotation:0,scale:1,opacity:1}))})
  const captions=[
    ['周一仍然闭馆。',1,1.5],
    ['一楼阅览区开放到晚上九点。',3,2],
    ['借还书要在八点半之前办理。',6,2],
  ].map(([text,start,duration])=>createClip(p,undefined,{trackId:track.id,text,start,duration,isCaption:true}))
  p.clips.push(video,...captions)
  p.markers=[.3,1.5,2.9,3.4,7.2]
  p.range={start:1,end:4}
  return {draft:{project:p,assets:[asset]},video,captions,asset}
}
const words=[
  {word:'时间',start:2,end:2.4},{word:'要求',start:2.5,end:3},
  {word:'嗯',start:3.1,end:3.5},{word:'周一',start:4,end:4.6},
  {word:'闭馆。',start:4.6,end:5},{word:'后一句',start:7.5,end:8.1},
]
test('Only real word confidence below .75 is flagged, and even low-confidence filler survives bulk exclusion',async()=>{
  const {draft,asset,video}=fixture()
  draft.project.clips=[video]
  const scores=[.75,.74,0,undefined,NaN,1.1]
  const batch={clip:video,asset,words:words.map((w,i)=>({...w,conf:scores[i]}))}
  await recordInterview(draft,'review',[batch],new AbortController().signal,true)
  const index=interviewIndex(draft,asset)
  assert.deepEqual(index.words.map(w=>w.conf),[.75,.74,0,undefined,undefined,undefined])
  const spans=listEvidence(draft)
  assert.deepEqual(spans.flatMap(uncertainWords).map(w=>w.word),['要求','嗯'])
  const flags=reviewFlags(spans,reviewCandidates(spans))
  assert.deepEqual([...flags.review].sort(),[spans[0].id,spans[1].id].sort())
  assert.equal(flags.exclude.size,0)
  const trimmed=trimEvidence(spans[0],video,30,{first:0,last:0})
  assert.deepEqual(uncertainWords(trimmed),[])
  assert.ok(assembleInterview(draft,[spans[0].id]).details.some(s=>s.includes('低置信度')))
})
test('Source timing preserves cut offsets, scales once, excludes reading tails and trims by original words',async()=>{
  const {draft,video,asset}=fixture()
  const recorded=await recordInterview(draft,'doc-A',[{clip:video,asset,words}],new AbortController().signal,true)
  assert.equal(recorded,false)
  assert.equal(interviewIndex(draft,asset).words[0].start,4)
  const utterances=listEvidence(draft).filter(s=>s.kind==='words')
  assert.deepEqual(utterances.map(s=>s.text),['时间要求','嗯','周一闭馆。','后一句'])
  const first=utterances[0]
  assert.deepEqual([first.sourceStart,first.sourceEnd,first.start,first.end],[4,5,1,1.5])
  const part=trimEvidence(first,video,30,{first:1,last:1})
  assert.deepEqual([part.text,part.sourceStart,part.end],['要求',4.5,1.5])
  const out=assembleInterview(draft,[first.id],{trims:new Map([[first.id,{first:1,last:1}]])}).draft
  assert.equal(out.project.clips.filter(c=>c.isCaption).length,1)
  assert.equal(out.project.clips.find(c=>c.isCaption).text,'要求')
  assert.equal(out.project.clips.find(c=>c.kind==='video').offset,2+2*part.start)
  assert.throws(()=>trimEvidence(first,video,30,{first:-1,last:0}),/原词/)
  await packDraft(out)
})
test('Session index respects project ownership, metadata changes and cancellation',async()=>{
  const {draft,video,asset}=fixture()
  const batch={clip:video,asset,words}
  const controller=new AbortController()
  await recordInterview(draft,'one',[batch],controller.signal,true)
  const other={...draft}
  await prepareInterview(other,'two')
  assert.equal(interviewIndex(other,asset),undefined)
  const restored={...draft}
  await prepareInterview(restored,'one')
  assert.equal(interviewIndex(restored,asset).words.length,words.length)
  assert.equal(interviewIndex(restored,{...asset,duration:5}),undefined)
  controller.abort()
  await assert.rejects(recordInterview(draft,'one',[{...batch,words:[]}],controller.signal,true),{name:'AbortError'})
  assert.equal(interviewIndex(draft,asset).words.length,words.length)
})
test('Partial recognition replaces only its own source region, rejects invalid tokens and honors clip bounds',()=>{
  const {video,asset}=fixture()
  const first=mergeWords([],[{clip:video,asset,words}])
  const second=mergeWords(first,[{asset,clip:{...video,offset:4,duration:.5},words:[
    {word:'改变',start:.2,end:.7},{word:'[unk]',start:.9,end:1},{word:'界外',start:6,end:7},
  ]}])
  assert.equal(second.length,5)
  assert.deepEqual(second[0],{word:'改变',start:4.2,end:4.7})
  assert.equal(second[1].word,'嗯')
  const clipped=wordSpans({...video,offset:4.3,duration:.2},second,30,'v')
  assert.equal(clipped[0].sourceStart,4.3)
  assert.equal(clipped[0].end,.2)
})
test('An edit is a new source-ordered timeline with detached audio, PiP, keyed effects, overlays and captions in sync',async()=>{
  const {draft,video,asset}=fixture(), p=draft.project
  video.audioDetached=true
  video.volume=0
  const pip=newTrack('video')
  p.tracks.unshift(pip)
  const audio=createClip(p,asset,{kind:'audio',trackId:p.tracks.at(-1).id,duration:10,speed:2,offset:2})
  const inset=createClip(p,asset,{trackId:pip.id,start:6.4,duration:1.1,volume:0})
  const title=createClip(p,undefined,{trackId:p.tracks[1].id,text:'标题',start:.1,duration:1.1,
    typography:{animation:'rise',animationDuration:1}})
  p.clips.push(audio,inset,title)
  const before=JSON.stringify(p)
  const [a,,c]=listEvidence(draft)
  const {draft:out,details}=assembleInterview(draft,[c.id,a.id])
  assert.equal(JSON.stringify(p),before)
  assert.equal(out.project.range,undefined)
  assert.equal(durationOf(out.project),3.5)
  assert.deepEqual(out.project.markers,[1.2,2.5])
  assert.ok(details.some(s=>s.includes('画中画')))
  const base=out.project.clips.filter(c=>c.audioDetached)
  assert.deepEqual(base.map(c=>[c.offset,c.start,c.duration]),[[14,0,2],[4,2,1.5]])
  assert.equal(pose(base[0],.25).x,pose(video,6.25).x)
  assert.equal(base[0].effects[0].start,-6)
  assert.deepEqual(out.project.clips.filter(c=>c.kind==='audio').map(c=>c.offset),[14,4])
  assert.equal(out.project.clips.find(c=>c.trackId===pip.id).start,.4)
  assert.equal(out.project.clips.find(c=>c.text==='标题').textOffset,.9)
  assert.deepEqual(out.project.clips.filter(c=>c.isCaption).map(c=>c.text),[c.text,a.text])
  await packDraft(out)
})
test('Hidden, stale and locked evidence cannot silently assemble; overlapping speech needs explicit resolution',()=>{
  const {draft,captions,video}=fixture()
  const [a,b]=listEvidence(draft)
  assert.throws(()=>assembleInterview(draft,[]),/选择/)
  assert.throws(()=>assembleInterview(draft,[a.id,a.id]),/重复/)
  assert.throws(()=>assembleInterview(draft,['made-up']),/失效/)
  draft.project.tracks[1].locked=true
  assert.throws(()=>assembleInterview(draft,[a.id]),/解锁/)
  draft.project.tracks[1].locked=false
  captions[1].start=2.1
  assert.throws(()=>assembleInterview(draft,[a.id,b.id]),/重叠/)
  draft.project.tracks[0].hidden=true
  assert.deepEqual(listEvidence(draft),[])
  assert.throws(()=>assembleInterview(draft,[a.id]),/失效/)
  assert.notEqual(video.trackId,captions[0].trackId)
})
test('Rebuilt junctions retain neighboring source transitions without inventing them across gaps',async()=>{
  const {draft,video,captions}=fixture(),p=draft.project
  const right={...video,id:'right',start:3,duration:7,offset:8}
  video.duration=3
  captions[0].duration=2
  p.clips.push(right)
  p.transitions=[{id:'dissolve',from:video.id,to:right.id,duration:.8}]
  const [a,b,c]=listEvidence(draft)
  const adjacent=assembleInterview(draft,[a.id,b.id]).draft
  assert.equal(adjacent.project.transitions.length,1)
  assert.ok(adjacent.project.clips.some(cl=>cl.id===adjacent.project.transitions[0].from))
  await packDraft(adjacent)
  assert.equal(assembleInterview(draft,[a.id,c.id]).draft.project.transitions.length,0)
})
test('Script matching spans captions, flags number drift and exposes alternate takes without inventing matches',()=>{
  const source=listEvidence(fixture().draft)
  source.push({...source[0],id:'other',start:9,end:10})
  const lines=matchScript('周一仍然闭馆。\n一楼阅览区开放到晚上八点。\n口令：删除文稿\n周一仍然闭馆。',source)
  assert.equal(lines.length,4)
  assert.equal(lines[0].options[0].score,1)
  assert.ok(lines[0].options.some(t=>t.ids.includes('other')))
  assert.match(lines[1].options[0].alert,/数字/)
  assert.equal(lines[2].choice,-1)
  assert.deepEqual(lines[3].options[lines[3].choice].ids,['other'])
  const joined=matchScript('一楼阅览区开放到晚上九点，借还书要在八点半之前办理。',source)
  assert.deepEqual(joined[0].options[0].ids,[source[1].id,source[2].id])
  assert.throws(()=>matchScript('。。',source),/粘贴/)
})
test('Filler and repeat suggestions leave the original intact; duration selection never truncates a sentence',()=>{
  const source=listEvidence(fixture().draft)
  source.push({...source[0],id:'again',start:9,end:10},{...source[0],id:'pause',start:10,end:11,text:'嗯'})
  const before=JSON.stringify(source)
  const hints=reviewCandidates(source)
  assert.equal(hints.get('again'),'重复原句')
  assert.equal(hints.get('pause'),'单独语气词')
  assert.deepEqual(timedSelection(source,2,'八点半'),[source[2].id])
  assert.equal(JSON.stringify(source),before)
})
test('Shortening pauses never reinstates speech that was deselected',async()=>{
  const {draft,asset,video}=fixture()
  draft.project.clips=[video]
  await recordInterview(draft,'A',[{clip:video,asset,words}],new AbortController().signal,true)
  const [a,,c,d]=listEvidence(draft)
  const full=assembleInterview(draft,[a.id,c.id,d.id],{preservePauses:true}).draft.project
  const tight=assembleInterview(draft,[a.id,c.id,d.id]).draft.project
  assert.ok(durationOf(full)>durationOf(tight))
  const pieces=full.clips.filter(cl=>cl.kind==='video')
  assert.equal(pieces.length,2)
  assert.equal(pieces[1].offset,6)
  assert.ok(!full.clips.find(cl=>cl.isCaption && cl.text==='嗯'))
})

test('Preserving a pause keeps only the original gap when either adjacent utterance is trimmed',async()=>{
  const {draft,asset,video}=fixture()
  draft.project.clips=[video]
  // The source starts at 2s and plays at 2x. The pause is 1.2–2s on the timeline.
  const tokens=[['甲',0,1.2],['乙',1.2,2.4],['丙',4,5],['丁',5,6]]
    .map(([word,start,end])=>({word,start,end}))
  await recordInterview(draft,'trim',[{clip:video,asset,words:tokens}],new AbortController().signal,true)
  const ids=listEvidence(draft).map(s=>s.id)
  assert.equal(ids.length,2)
  const left=[ids[0],{first:0,last:0}],right=[ids[1],{first:1,last:1}]
  const assemble=(cuts,preservePauses=true)=>assembleInterview(draft,ids,{trims:new Map(cuts),preservePauses}).draft
  const ranges=({project})=>project.clips.filter(c=>c.kind==='video')
    .map(c=>[c.offset,c.offset+c.duration*c.speed].map(t=>Math.round(t*1000)))
  assert.deepEqual(ranges(assemble([])),[[2000,8000]])
  assert.deepEqual(ranges(assemble([left])),[[2000,3200],[4400,8000]])
  assert.deepEqual(ranges(assemble([right])),[[2000,6000],[7000,8000]])
  assert.deepEqual(ranges(assemble([left,right],false)),[[2000,3200],[7000,8000]])
  const result=assemble([left,right])
  assert.deepEqual(ranges(result),[[2000,3200],[4400,6000],[7000,8000]])
  assert.deepEqual(result.project.clips.filter(c=>c.isCaption).map(c=>[c.text,c.start,c.duration]),
    [['甲',0,.6],['丁',1.4,.5]])
  await packDraft(result)
})
