import { snapFrame, type Clip } from './model.ts'

export const curves = {linear:'匀速', smooth:'缓入缓出', in:'缓入', out:'缓出', hold:'定格'}
export type Curve = keyof typeof curves
const fields = ['x','y','scale','rotation','opacity'] as const
type Transform = Pick<Clip,typeof fields[number]>
export type Keyframe = Transform & {time:number; curve:Curve}
const snapshot = ({x,y,scale,rotation,opacity}:Transform): Transform => ({x,y,scale,rotation,opacity})
const eps = 1e-7

export function validFrames(keys:Keyframe[]) {
  return Array.isArray(keys) && keys.length <= 100000 && keys.every((k,i) => k && Number.isFinite(k.time)
    && (i===0 || k.time > keys[i-1].time) && Math.abs(k.time)<1e9 && typeof k.curve==='string' && Object.hasOwn(curves,k.curve)
    && fields.every(f=>Number.isFinite(k[f])) && Math.abs(k.x)<=100 && Math.abs(k.y)<=100 && Math.abs(k.rotation)<=1e6
    && k.scale>0 && k.scale<=100 && k.opacity>=0 && k.opacity<=1)
}

export function localFrame(c: Clip, time:number, fps:number) {
  return Math.min(Math.max(0,c.duration-1/fps),Math.max(0,snapFrame(time-c.start,fps)))
}

export function keyIndex(c:Clip, local:number, fps:number) {
  return c.keyframes?.findIndex(k=>k.time>=-eps && k.time<c.duration-eps && Math.abs(k.time-local)<.5/fps+eps) ?? -1
}

// Local times can run outside a trimmed clip. Retaining the neighbouring
// control points preserves the exact curve on either side of a split.
export function pose(c:Clip, local:number):Clip {
  const keys=c.keyframes
  if (!keys?.length) return c
  let lo=0, hi=keys.length
  while (lo<hi) {
    const mid=(lo+hi)>>>1
    if (keys[mid].time<=local+eps) lo=mid+1
    else hi=mid
  }
  const left=keys[lo-1], right=keys[lo]
  if (!left || !right || left.curve==='hold') return {...c,...snapshot(left ?? right)}
  const t=Math.max(0,(local-left.time)/(right.time-left.time))
  const v=left.curve==='smooth' ? t*t*(3-2*t) : left.curve==='in' ? t*t : left.curve==='out' ? t*(2-t) : t
  const result={...c}
  for (const field of fields) result[field]=left[field]+(right[field]-left[field])*v
  return result
}

function writeKey(c:Clip, local:number, fps:number, values:Transform) {
  const keys=[...(c.keyframes ?? [])]
  const i=keyIndex(c,local,fps)
  const previous=i>=0 ? keys[i] : keys.findLast(k=>k.time<local)
  const key:Keyframe={...snapshot(values),time:local,curve:previous?.curve ?? 'linear'}
  if (i>=0) keys[i]=key
  else keys.push(key)
  return keys.sort((a,b)=>a.time-b.time)
}

export function toggleFrame(c:Clip, local:number, fps:number):Partial<Clip> {
  const i=keyIndex(c,local,fps), current=pose(c,local)
  if (i<0) return {keyframes:writeKey(c,local,fps,current)}
  const keys=c.keyframes!.filter((_,j)=>i!==j)
  return keys.length ? {keyframes:keys} : clearFrames(c,local)
}
export function clearFrames(c:Clip, local:number):Partial<Clip> {
  return {...snapshot(pose(c,local)),keyframes:undefined}
}
export function recordTransform(c:Clip, patch:Partial<Clip>, time:number, fps:number):Partial<Clip> {
  if (!c.keyframes?.length || 'keyframes' in patch || !fields.some(f=>patch[f]!==undefined)) return patch
  const local=localFrame(c,time,fps)
  const rest={...patch}
  for(const f of fields) delete rest[f]
  return {...rest,keyframes:writeKey(c,local,fps,{...pose(c,local),...patch})}
}
export function shiftKeys(c:Clip, delta:number):Partial<Clip> {
  return delta && c.keyframes?.length ? {keyframes:c.keyframes.map(k=>({...k,time:k.time-delta}))} : {}
}
export function stretchKeys(c:Clip, length:number,fps:number):Partial<Clip> {
  if (!c.keyframes?.length || length===c.duration) return {}
  const points = new Map<number,Keyframe>()
  for (const k of c.keyframes) {
    const t=k.time*length/c.duration
    const time=k.time < -eps || k.time>=c.duration-eps ? t :
      Math.max(0,Math.min(length-1/fps,snapFrame(t,fps)))
    points.set(time,{...k,time})
  }
  return {keyframes:[...points.values()]}
}

export const motions = ['轻推','拉远','向右滑入','渐显','旋转入场','横向摇镜'] as const
export function motionKeys(c:Clip, name:typeof motions[number], fps:number) {
  const from=snapshot(c), to=snapshot(c)
  const end=Math.max(0,c.duration-1/fps)
  const intro=name!=='轻推' && name!=='拉远' && name!=='横向摇镜'
  switch (name) {
    case '轻推': to.scale=Math.min(5,c.scale*1.2); break
    case '拉远': from.scale=Math.min(5,c.scale*1.2); break
    case '向右滑入': from.x=-1; from.opacity=0; break
    case '渐显': from.opacity=0; break
    case '旋转入场': from.rotation-=45; from.scale*=.4; from.opacity=0; break
    case '横向摇镜': from.scale=to.scale=Math.min(5,c.scale*1.2); from.x-=.08; to.x+=.08; break
  }
  const keys:Keyframe[]=[{time:0,...from,curve:intro?'out':'smooth'}]
  if (end>eps) keys.push({time:intro?Math.min(end,snapFrame(.75,fps)):end,...to,curve:'linear'})
  return keys
}
