import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip, newTrack } from '../src/editor.ts'
import { motionKeys, pose } from '../src/keyframes.ts'
import { clipFields, clipContract, parseClipAdjustment, adjustClip, validateClip } from '../src/ai-clip.ts'

const command=options=>({op:'adjustClip',...options})
function fixture() {
  const {project:p}=blank()
  const [main,audio]=p.tracks
  const pip=newTrack('video'),text=newTrack('text')
  p.tracks=[text,pip,main,audio]
  function clip(id,kind,track,start,extra={}) {
    return createClip(p,{kind,id,name:'private-'+id,duration:3},{id,trackId:track.id,start,...extra})
  }
  p.clips=[
    clip('overlay','image',pip,0,{scale:.55}),
    clip('second','video',main,3,{brightness:1.2,rotation:45}),
    clip('first','image',main,0),
    clip('third','image',main,8),
    clip('sound','audio',audio,0),
    createClip(p,undefined,{id:'title',trackId:text.id}),
  ]
  p.markers=[1,4,8]
  return p
}
const get=(p,id)=>p.clips.find(c=>c.id===id)
function run(p,input,focus={time:1}) {
  const a=typeof input==='string'?parseClipAdjustment(input):command(input)
  assert.ok(a)
  return adjustClip(p,a,focus)
}

test('complete single-shot phrases distinguish absolute percentages, point changes and signed rotation',()=>{
  assert.equal(clipFields,'index scale rotation opacity brightness contrast saturation flip relative selectedOnly')
  assert.match(clipContract,/adjustClip/)
  for(const [request,fields] of [
    ['把画面放大到120%',{scale:120}],
    ['第2个镜头亮度提高10%',{index:2,brightness:10,relative:true}],
    ['画面向右旋转90度',{rotation:90,relative:true}],
    ['将当前镜头不透明度调到80%',{opacity:80}],
    ['画面水平翻转',{flip:true}],
    ['画面饱和度降低20%',{saturation:-20,relative:true}],
    ['请把第 二 个镜头的亮度调高至 １２０％。',{index:2,brightness:120}],
    ['请帮我将选中的画面逆时针旋转 90°',{selectedOnly:true,rotation:-90,relative:true}],
    ['第十一段视频的对比度调小5个百分点',{index:11,contrast:-5,relative:true}],
    ['主轨第二十一张图片缩放比例调至88.5％',{index:21,scale:88.5}],
    ['当前镜头旋转角度设为-45.5°',{rotation:-45.5}],
    ['画面缩小20%',{scale:-20,relative:true}],
    ['饱和度降至0%',{saturation:0}],
  ]) {
    const action=parseClipAdjustment(request)
    assert.deepEqual(action,command(fields),request)
    assert.doesNotThrow(()=>validateClip(action))
  }
})

test('partial, compound, negated and ambiguous utterances are never interpreted as a clip edit',()=>{
  for (const input of [
    '先改成黑白然后把画面水平翻转','不要旋转90度','旋转30度并把亮度提高20%','提高20%',
    '删除第2个镜头','第0个镜头亮度提高10%','全部画面放大到120%','所有镜头水平翻转',
    '第1个和第2个镜头亮度提高10%','画面垂直翻转','画面亮度100%到120%','不透明度设为101%',
    '把画面放大到120%并且上传','第一个镜头不透明度降低-20%','画面缩放-0%','画面缩放到0%',
    '对比度调整为201%','画面旋转361度','向右旋转30','画面旋转30度吗？','画面缩放到1 20%',
    '画面亮度调到0.1234%','第十零个镜头亮度调到50%','缩放到100% 亮度减20%','亮度10\n%',
  ]) assert.equal(parseClipAdjustment(input),undefined,input)
})

test('chronological main-lane lookup affects exactly one shot and preserves the source, transitions and overlays',()=>{
  const original=fixture()
  original.transitions=[{from:'first',to:'second',id:'dissolve',duration:.5}]
  const prior=structuredClone(original)
  const {project:p,detail}=run(original,'第2个镜头亮度提高10%')
  assert.deepEqual(original,prior)
  assert.notEqual(p,original)
  assert.deepEqual(get(p,'second'),{...get(original,'second'),brightness:1.3})
  assert.match(detail,/亮度 120% → 130%/)
  assert.doesNotMatch(detail,/private-/)
  assert.equal(p.clips.filter((clip,i)=>clip!==original.clips[i]).length,1)
  assert.equal(p.transitions,original.transitions)
  assert.equal(p.markers,original.markers)
  const atCut=run(p,'画面向右旋转90度',{time:3}).project
  assert.equal(get(atCut,'second').rotation,135)
  assert.equal(get(atCut,'first').rotation,0)
  assert.equal(get(run(p,'把画面放大到120%').project,'first').scale,1.2)
  assert.throws(()=>run(p,'画面水平翻转',{time:6}),/播放头/)
  assert.throws(()=>run(p,'画面水平翻转',{time:NaN}),/播放头/)
  assert.throws(()=>run(p,{index:4,brightness:120}))
})

test('explicit selection and missing, hidden, locked or non-visual targets never fall through to another clip',()=>{
  const p=fixture()
  const overlay={time:4,selected:'overlay'}
  assert.equal(get(run(p,'将当前镜头不透明度调到80%',overlay).project,'overlay').opacity,.8)
  assert.equal(get(run(p,'选中的画面水平翻转',overlay).project,'overlay').flip,true)
  assert.throws(()=>run(p,'选中的画面水平翻转'),/选中/)
  assert.throws(()=>run(p,'第2个镜头亮度提高10%',overlay),/选中/)
  assert.throws(()=>run(p,'第2个镜头亮度提高10%',{time:1,selected:'first'}),/选中/)
  assert.equal(get(run(p,'第2个镜头亮度提高10%',{time:1,selected:'second'}).project,'second').brightness,1.3)
  for (const selected of ['sound','title','missing']) {
    assert.throws(()=>run(p,'画面水平翻转',{time:1,selected}))
  }
  for (const field of ['hidden','locked']) {
    const blocked=fixture()
    blocked.tracks.find(t=>t.id===get(blocked,'first').trackId)[field]=true
    assert.throws(()=>run(blocked,'画面水平翻转'),/隐藏|锁定/)
    assert.throws(()=>run(blocked,'第一段水平翻转'),/隐藏|锁定/)
    assert.throws(()=>run(blocked,'画面水平翻转',{time:1,selected:'first'}),/隐藏|锁定/)
    assert.equal(get(blocked,'overlay').flip,false)
  }
})

test('animated settings are preserved and compatible corrections leave each sampled pose unchanged',()=>{
  const p=fixture(),original=get(p,'first')
  original.keyframes=motionKeys(original,'轻推',p.fps)
  const saved=structuredClone(original)
  for (const patch of [{scale:120},{rotation:90},{opacity:85}]) {
    assert.throws(()=>run(p,patch),/关键帧/)
  }
  const graded=run(p,'画面饱和度降低20%').project
  const flipped=run(graded,'画面水平翻转').project
  assert.equal(get(flipped,'first').saturation,.8)
  assert.equal(get(flipped,'first').keyframes,original.keyframes)
  for(const time of [0,1,2.9]){
    assert.deepEqual(pose(get(flipped,'first'),time),{...pose(original,time),saturation:.8,flip:true})
  }
  assert.deepEqual(run(flipped,'画面水平翻转').project,graded)
  assert.deepEqual(original,saved)
})

test('command validation rejects unexpected fields, non-numbers, out-of-range values, no-ops and scope tricks',()=>{
  const p=fixture(),before=structuredClone(p)
  for (const input of [
    {},{op:'delete',flip:true},{flip:true,track:'overlay'},{flip:false},{flip:'true'},{flip:true,relative:false},
    {flip:true,brightness:50},{relative:'true',brightness:10},{opacity:10,selectedOnly:'false'},
    {index:1.5,flip:true},{index:'1',flip:true},{index:0,flip:true},{index:null,flip:true},
    {opacity:101},{opacity:-1},{opacity:'80'},{opacity:NaN},{scale:.5},{scale:501},
    {rotation:361},{rotation:-361},{contrast:201},{brightness:Infinity},{saturation:-2},
    {saturation:0,relative:true},
    {all:true,contrast:90},{time:0,scale:110},{scale:120,assetId:'secret'},
  ]) {
    assert.throws(()=>validateClip(command(input)))
    assert.throws(()=>run(p,input))
  }
  for (const input of [
    {index:2,brightness:81,relative:true},{opacity:1,relative:true},{scale:-100,relative:true},
    {brightness:100},{rotation:360,relative:true},
  ]) assert.throws(()=>run(p,input))
  assert.throws(()=>adjustClip(p,Object.assign(Object.create({index:1}),command({scale:120})),{time:3}))
  assert.throws(()=>adjustClip(p,JSON.parse('{"op":"adjustClip","flip":true,"__proto__":{}}'),{time:1}))
  assert.deepEqual(p,before)
  assert.equal(get(run(p,{scale:1}).project,'first').scale,.01)
  assert.equal(get(run(p,{contrast:200}).project,'first').contrast,2)
  assert.equal(get(run(p,{opacity:0}).project,'first').opacity,0)
  assert.equal(get(run(p,{index:2,rotation:330,relative:true}).project,'second').rotation,15)
})
