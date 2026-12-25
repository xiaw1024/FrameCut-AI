import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip,place,cut,removeClip,patchClip,changeLength} from '../src/editor.ts'
import {junctions,setTransitions,reconcileTransitions,visualBounds,transitionProgress,sourceSeconds,audioEnvelope,closeGaps} from '../src/junctions.ts'
import {exportWindow} from '../src/export-window.ts'
import {packDraft} from '../src/storage.ts'
import {exportSrt,importSrt} from '../src/subtitles.ts'

const asset = {id:'picture',kind:'image',duration:3,name:'picture.jpg',file:new File(['data'],'picture.jpg')}
function make() {
  let {project:p}=blank()
  for (let i=0;i<3;i++) p=place(p,createClip(p,asset)).project
  return setTransitions(p,junctions(p).pairs,{id:'dissolve',duration:1,easing:'smooth',smoothAudio:true})
}
test('Two cuts preserve length, media bounds, easing and clamp long windows to short clips',()=>{
  const p=make(), [a,b,c]=p.clips
  assert.deepEqual(visualBounds(p,a),{start:0,end:3.5})
  assert.deepEqual(visualBounds(p,b),{start:2.5,end:6.5})
  assert.deepEqual(visualBounds(p,c),{start:5.5,end:9})
  const t=junctions(p).incoming.get(b.id)
  assert.deepEqual([2.5,2.75,3,3.25,3.5].map(time=>transitionProgress(t,time)),[0,.15625,.5,.84375,1])
  const resized=changeLength(p,b,4)
  assert.equal(resized.transitions.length,2)
  const short={...p,clips:[a,{...b,duration:.5},{...c,start:3.5}]}
  const {incoming,leaving}=junctions(reconcileTransitions(short))
  assert.equal(incoming.get(b.id).end,leaving.get(b.id).start)
  assert.deepEqual(sourceSeconds({...a,offset:1,speed:2},-.1,6),.8)
  assert.equal(sourceSeconds(a,3.2,3),2.999)
  assert.equal(sourceSeconds(b,2.5,3),0)
  assert.equal(audioEnvelope(p,{...b,kind:'video'}).fadeIn,.5)
  assert.equal(audioEnvelope(p,{...b,kind:'video'}).fadeOut,.5)
  assert.equal(b.fadeIn,0)
})

test('A subrange wholly before or after the seam retains both decoders and original phase',()=>{
  const project=make()
  for(const [start,end] of [[2.8,2.9],[3.1,3.3]]){
    const {project:out}=exportWindow({project,assets:[asset]},{start,end})
    assert.equal(out.clips.length,2)
    const phase=transitionProgress(junctions(out).leaving.get(out.clips[0].id),0)
    const original=transitionProgress(junctions(project).leaving.get(project.clips[0].id),start)
    assert.ok(Math.abs(phase-original)<1e-6)
  }
})

test('Split remaps the outgoing junction, moving/removing a clip drops stale associations, gap repair respects locks',()=>{
  const p=make(), [a,b,c]=p.clips
  const split=cut(p,b,4,'split').project
  assert.deepEqual(split.transitions.map(t=>[t.from,t.to]),[[a.id,b.id],[split.clips[2].id,c.id]])
  assert.equal(removeClip(p,b,true).transitions.length,0)
  const gap=reconcileTransitions(patchClip(p,c.id,{start:7}))
  assert.equal(gap.transitions.length,1)
  assert.equal(junctions(gap).gaps.get(c.trackId),1)
  const fixed=closeGaps(gap,c.trackId)
  assert.equal(fixed.clips[2].start,6)
  assert.equal(fixed.transitions.length,1)
  const locked={...gap,tracks:gap.tracks.map(t=>({...t,locked:true}))}
  assert.equal(closeGaps(locked,c.trackId),locked)
  assert.equal(setTransitions(locked,junctions(locked).pairs,null).transitions.length,1)
})

test('Only marked captions are exported on request, text animations survive cuts, and invalid project fields are rejected',async()=>{
  let p=make()
  p=place(p,createClip(p,undefined,{text:'片名'}),0).project
  p=importSrt(p,'1\n00:00:00,000 --> 00:00:02,000\n访谈')
  const caption=p.clips.at(-1)
  assert.ok(caption.isCaption)
  assert.equal(exportSrt(p,true).includes('片名'),false)
  assert.ok(exportSrt(p).includes('片名'))
  p=patchClip(p,caption.id,{typography:{animation:'typewriter',strokeWidth:4}})
  const split=cut(p,p.clips.at(-1),.5,'split').project
  assert.equal(split.clips.at(-1).textOffset,.5)
  const pack=project=>packDraft({project,assets:[asset]})
  await pack(split)
  await assert.rejects(pack({...p,transitions:[...p.transitions,...p.transitions]}),/损坏/)
  await assert.rejects(pack({...p,transitions:[{...p.transitions[0],to:'missing'}]}),/损坏/)
  await assert.rejects(pack(patchClip(p,caption.id,{typography:{strokeWidth:NaN}})),/损坏/)
})
