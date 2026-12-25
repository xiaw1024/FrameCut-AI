import type { Command, Focus } from './ai-edits.ts'
import type { Clip, Draft, Project, Transition } from './model.ts'
import { snapFrame } from './model.ts'
import { applyCard, effectCards, filterCards } from './look-library.ts'
import { transitions } from './transitions.ts'
import { junctions, reconcileTransitions, setTransitions } from './junctions.ts'
import { corners, defaultPicture, dock, validPicture, type Picture } from './picture.ts'
import { clearFrames, keyIndex, localFrame, motionKeys, motions, recordTransform, toggleFrame, validFrames, type Curve } from './keyframes.ts'
import { defaultCutout, isValidCutout } from './cutout-types.ts'
import { editText } from './ai-text.ts'
import { check, displayName, findItem, validateVisual } from './ai-visual-schema.ts'

export { visualFields,visualMcpFields,visualCatalog,visualContract,validateVisual } from './ai-visual-schema.ts'
export { parseVisual } from './ai-visual-parse.ts'

const visual=(c:Clip)=>c.kind==='image'||c.kind==='video'
const byStart=(a:Clip,b:Clip)=>a.start-b.start
function main(p:Project) {
  const occupied=new Set(p.clips.filter(visual).map(c=>c.trackId))
  const id=p.tracks.findLast(t=>t.kind==='video'&&occupied.has(t.id))?.id
  return p.clips.filter(c=>c.trackId===id&&visual(c)).sort(byStart)
}
// Resolve numerical references against the initial draft. Reordering a lane
// earlier in this turn must never redirect a subsequent change.
function explicit(base:Draft,p:Project,a:Command) {
  if(!a.index&&!a.clip)return
  const original=a.clip?base.project.clips[Number(a.clip)-1]:main(base.project)[Number(a.index)-1]
  const clip=original&&p.clips.find(c=>c.id===original.id)
  check(clip,'指定片段不存在或已移除，请核对序号')
  return clip
}
function transition(draft:Draft,a:Command,focus:Focus,base:Draft) {
  check(!focus.selected,'转场需要相邻两个镜头，请取消仅限选中片段')
  const p=draft.project
  const clip=explicit(base,p,a)
  const lane=main(p)
  const pairs=junctions(p).pairs.filter(j=>clip?j.left===clip:j.left.trackId===lane[0]?.trackId)
  const targets=clip||a.all?pairs:pairs.sort((x,y)=>Math.abs(x.time-focus.time)-Math.abs(y.time-focus.time)).slice(0,1)
  check(targets.length,'没有找到对应的接缝，请核对两个镜头之间是否存在空隙')
  check(targets.every(j=>!j.hidden&&!j.locked),'目标转场所在轨道已隐藏或锁定')
  const item=findItem(transitions,a.name)
  const selected=targets.filter(t=>item&&!a.remove||t.effect&&(!item||item.id===t.effect.id))
  check(selected.length,'没有匹配的已有转场')
  let project=setTransitions(p,selected,null)
  if(!a.remove) {
    const added=selected.map(j=>{
      const duration=Number(a.duration??j.effect?.duration??Math.min(.5,j.max))
      check(duration<=j.max+1e-7&&snapFrame(duration,p.fps)>=2/p.fps,'转场时长须至少两帧且不能超过相邻镜头时长')
      return {from:j.left.id,to:j.right.id,id:item?.id??j.effect!.id,duration:snapFrame(duration,p.fps),
        easing:(a.easing??j.effect?.easing??'smooth') as Transition['easing'],smoothAudio:Boolean(a.smoothAudio??j.effect?.smoothAudio??true)}
    })
    project=reconcileTransitions({...project,transitions:[...project.transitions??[],...added]})
  }
  return {draft:{...draft,project},detail:(a.remove?'移除':'设置')+selected.length+' 处'+(item?.name??'')+'转场'+(a.duration?' · '+a.duration+' 秒':'')}
}
function targets(d:Draft,a:Command,f:Focus,base:Draft) {
  const p=d.project, current=explicit(base,p,a)
  check(!a.selectedOnly||f.selected,'请先选中需要调整的片段')
  check(!f.selected||(!a.all&&(!current||current.id===f.selected)),'操作超出已选片段范围')
  const tracks=new Map(p.tracks.map(t=>[t.id,t]))
  const available=(c:Clip)=>{const t=tracks.get(c.trackId);return t&&!t.locked&&!t.hidden}
  const sound=new Set(d.assets.filter(m=>m.hasAudio!==false).map(m=>m.id))
  const compatible=(c:Clip)=>{
    if(a.op==='mix')return (c.kind==='audio'||c.kind==='video')&&sound.has(c.assetId!)&&(!c.audioDetached||a.restoreAudio===true)
    if(a.op==='keyframe'||a.op==='effect')return c.kind!=='audio'
    return visual(c)
  }
  if(current||f.selected) {
    const c=current??p.clips.find(c=>c.id===f.selected)
    check(c&&compatible(c),'片段类型不匹配，请选择对应的文字、画面或带声音的片段')
    check(available(c),'指定片段所在轨道已锁定或隐藏')
    return [c]
  }
  const pool=(a.op==='mix'?p.clips:main(p)).filter(compatible)
  if(a.all) {
    const list=pool.filter(available)
    check(list.length,'没有可编辑的对应片段')
    return list
  }
  const at=a.op==='keyframe'&&a.time!==undefined?Number(a.time):f.time
  const hits=pool.filter(c=>at>=c.start-1e-7&&at<c.start+c.duration-1e-7)
  check(hits.length<=1,'播放头处有多个可用片段，请指定片段')
  check(hits.length,'未找到目标片段，请先选择片段或指定序号')
  check(available(hits[0]),'目标片段所在轨道已锁定或隐藏')
  return [hits[0]]
}

function grade(c:Clip,a:Command) {
  const item=findItem(filterCards,a.name)
  const old=c.grade
  if(a.remove) {
    if(item&&old?.id!==item.id)return c
    return {...c,grade:undefined}
  }
  const id=item?.id??old?.id
  check(id,'请指定需要添加的滤镜名称')
  const strength=a.strength!==undefined?Number(a.strength)/100:id===old?.id?old.strength:1
  return {...c,grade:{id,strength,disabled:Boolean(a.disabled??(!item&&old?.disabled))}}
}
function effect(c:Clip,a:Command) {
  const item=findItem(effectCards,a.name)
  if(a.remove) {
    const effects=item?(c.effects??[]).filter(layer=>layer.id!==item.id):[]
    return effects.length===(c.effects?.length??0)?c:{...c,effects}
  }
  check(item,'请先指定特效')
  check(c.kind!=='text'||item.id.startsWith('rev-'),'文字仅支持入场和出场特效')
  const patch=applyCard(item,c,true)
  if(item.recipe)return {...c,...patch}
  const layers=[...patch.effects!]
  check(layers.length<=128,'已达到单片段特效层数上限')
  const idx=layers.findIndex(layer=>layer.id===item.id)
  const fx={...layers[idx]}
  if(a.strength!==undefined)fx.strength=Number(a.strength)/100
  if(a.speed!==undefined)fx.speed=Number(a.speed)
  if(a.disabled!==undefined)fx.disabled=Boolean(a.disabled)
  if(a.start!==undefined)fx.start=Number(a.start)
  if(a.end!==undefined)fx.end=Number(a.end)
  check((fx.start??0)<(fx.end??c.duration)&&(fx.start??0)<c.duration&&(a.end===undefined||Number(a.end)<=c.duration+1e-7),'特效时间段超出片段时长')
  if(a.area==='full')delete fx.area
  if(a.area==='rect'||a.area==='ellipse'){
    const prev=fx.area??{x:.5,y:.5,width:.44,height:.46,invert:false}
    const coord=(k:'x'|'y'|'width'|'height')=>a[k]===undefined?prev[k]:Number(a[k])/100
    fx.area={shape:a.area,x:coord('x'),y:coord('y'),width:coord('width'),height:coord('height'),invert:Boolean(a.invert??prev.invert)}
  }
  const order=Number(a.order??idx+1)
  check(order<=layers.length,'特效顺序超出已有层数')
  layers.splice(idx,1)
  layers.splice(order-1,0,fx)
  return {...c,effects:layers}
}
function transform(a:Command) {
  const out:Partial<Clip>={}
  for(const k of ['x','y','opacity','scale'] as const)if(a[k]!==undefined)out[k]=Number(a[k])/100
  if(a.rotation!==undefined)out.rotation=Number(a.rotation)
  return out
}
function compose(d:Draft,c:Clip,a:Command) {
  const p=d.project, asset=d.assets.find(m=>m.id===c.assetId)
  const patch=transform(a)
  if(a.fit||a.dock||Object.keys(patch).length)check(!c.keyframes?.length,'已有变换关键帧，请指定时间调整关键帧')
  let picture=c.picture
  if(a.flip!==undefined)patch.flip=Boolean(a.flip)
  if(a.fit||a.dock) {
    check(asset&&asset.width>0&&asset.height>0,'请检查画面素材尺寸')
    if(a.fit) {
      check(!picture,'请先关闭画中画裁切，再调整全画面适配')
      const sx=p.width/asset.width,sy=p.height/asset.height
      patch.scale=a.fit==='contain'?1:Math.max(sx,sy)/Math.min(sx,sy)
      check(patch.scale<=100,'填充所需缩放超出范围')
      patch.x??=0;patch.y??=0
    }else{
      picture??={...defaultPicture}
      patch.scale??=c.picture?c.scale:.32
      Object.assign(patch,dock(p,asset,{...picture,shape:(a.shape??picture.shape) as Picture['shape']},patch.scale,corners.findIndex(n=>n===a.dock)))
    }
  }
  if(a.shape==='none')picture=undefined
  else if(['shape','radius','stroke','color','shadow','panX','panY'].some(k=>a[k]!==undefined)){
    const prev=picture??defaultPicture
    picture={shape:(a.shape??prev.shape) as Picture['shape'],radius:Number(a.radius??prev.radius),stroke:Number(a.stroke??prev.stroke),
      color:String(a.color??prev.color),shadow:Boolean(a.shadow??prev.shadow),
      panX:a.panX===undefined?prev.panX:Number(a.panX)/100,panY:a.panY===undefined?prev.panY:Number(a.panY)/100}
    check(validPicture(picture))
  }
  return {...c,...patch,picture}
}
function frames(p:Project,c:Clip,a:Command,f:Focus) {
  if(a.motion){
    check(!c.keyframes?.length,'已有关键帧，请先明确清空后再套用预设')
    return {...c,keyframes:motionKeys(c,motions.find(m=>m===a.motion)!,p.fps)}
  }
  const t=Number(a.time??f.time)
  if(!a.clear)check(t>=c.start-1e-7&&t<=c.start+c.duration+1e-7,'关键帧时间超出片段范围')
  const local=localFrame(c,t,p.fps)
  if(a.clear)return c.keyframes?.length?{...c,...clearFrames(c,local)}:c
  const i=keyIndex(c,local,p.fps)
  if(a.remove){
    check(i>=0,'该时间没有可删除的关键帧')
    return {...c,...toggleFrame(c,local,p.fps)}
  }
  const start=i<0?{...c,...toggleFrame(c,local,p.fps)}:c
  const keys=[...(recordTransform(start,transform(a),t,p.fps).keyframes??start.keyframes!)]
  const at=keyIndex({...c,keyframes:keys},local,p.fps)
  if(a.curve)keys[at]={...keys[at],curve:a.curve as Curve}
  check(validFrames(keys),'关键帧位置或参数有误')
  return {...c,keyframes:keys}
}
function cutout(c:Clip,a:Command) {
  if(a.mode==='none')return {...c,cutout:undefined}
  const mode=a.mode??c.cutout?.mode
  check(mode==='person'||mode==='chroma','请先指定人像抠图或色键模式')
  check(mode!=='person'||a.color===undefined&&a.spill===undefined,'人像抠图不使用色键参数')
  const cutout={...(c.cutout?.mode===mode?c.cutout:defaultCutout(mode))}
  for(const k of ['tolerance','softness','spill'] as const)if(a[k]!==undefined)cutout[k]=Number(a[k])/100
  if(a.color)cutout.color=String(a.color)
  if(a.invert!==undefined)cutout.invert=Boolean(a.invert)
  check(isValidCutout(cutout))
  return {...c,cutout}
}
function mix(c:Clip,a:Command) {
  check(!a.restoreAudio||c.kind==='video','恢复原声仅支持视频素材')
  const out={...c}
  if(a.restoreAudio){out.audioDetached=false;out.volume=1}
  if(a.volume!==undefined)out.volume=Number(a.volume)/100
  for(const k of ['fadeIn','fadeOut'] as const)if(a[k]!==undefined){
    check(Number(a[k])<=c.duration,'淡入淡出时长超出片段范围')
    out[k]=Number(a[k])
  }
  return out
}
export function applyVisual(draft:Draft,a:Command,focus:Focus,base:Draft=draft):{draft:Draft;detail:string} {
  validateVisual(a)
  check(Number.isFinite(focus.time)&&focus.time>=0,'播放头时间无效')
  if(a.op==='junction')return transition(draft,a,focus,base)
  if(a.op==='typography'){
    const {op:_op,all,selectedOnly,...style}=a
    check(!selectedOnly||focus.selected,'请先选中需要调整的文字片段')
    const action={op:'textStyle',...style,...(all?{scope:'all'}:{})}
    const {project,detail}=editText(draft.project,action,focus,base.project)
    return {draft:{...draft,project},detail}
  }
  const p=draft.project
  const items=targets(draft,a,focus,base)
  const edits=new Map<Clip,Clip>()
  let label=''
  for(const c of items){
    let result:Clip
    switch(a.op) {
      case 'filter':
        result=grade(c,a);label='滤镜'+(findItem(filterCards,a.name)?.name??'');break
      case 'effect': {
        result=effect(c,a)
        const item=findItem(effectCards,a.name)
        label='特效'+(item?displayName(item):'')+(item?.recipe?'（替换滤镜和特效）':'');break
      }
      case 'compose': result=compose(draft,c,a);label='画面构图';break
      case 'keyframe': result=frames(p,c,a,focus);label='关键帧'+(a.motion??'');break
      case 'cutout': result=cutout(c,a);label=a.mode==='none'?'抠像':result.cutout?.mode==='person'?'人像抠图':'色键抠像';break
      case 'mix': result=mix(c,a);label='声音'+(a.volume===undefined?'':' · 音量 '+a.volume+'%')+((a.fadeIn!==undefined||a.fadeOut!==undefined)&&c.kind==='video'?'（画面同步淡化）':'');break
      default:throw Error('未知调整类型')
    }
    if(result!==c&&JSON.stringify(result)!==JSON.stringify(c))edits.set(c,result)
  }
  check(edits.size,'没有可修改的对应内容，或参数和原来相同')
  const change=a.remove||a.clear||a.mode==='none'?'移除':a.disabled?'停用':'设置'
  const scope=a.index?'第 '+a.index+' 个镜头':edits.size+' 个片段'
  const detail=scope+' · '+change+label+(a.strength===undefined?'':' · 强度 '+a.strength+'%')
  return {draft:{...draft,project:{...p,clips:p.clips.map(c=>edits.get(c)??c)}},detail}
}
