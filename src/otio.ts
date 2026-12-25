import type { Clip, Draft } from './model.ts'

// Offline editorial exchange only. Paths are relative basenames, no blobs,
// local directories, embedded media, internal IDs or server credentials.
export function exportOtio({project:p,assets}:Draft) {
  const byId = new Map(assets.map(a => [a.id, a]))
  const names = new Map<string,string>()
  const rate = p.fps
  const frame = (seconds:number) => Math.round(seconds * rate)
  const time = (value:number) => ({OTIO_SCHEMA:'RationalTime.1', rate, value})
  const range = (start:number,duration:number) => ({
    OTIO_SCHEMA:'TimeRange.1', start_time:time(start), duration:time(duration)
  })
  const basic = {metadata:{},enabled:true,effects:[],markers:[],source_range:null}
  const layers = [...p.tracks].reverse().filter(t => !t.hidden && t.kind !== 'text')
  const rows = layers.map(track => ({
    track, clips:p.clips.filter(c => c.trackId===track.id && c.kind!=='text').sort((a,b)=>a.start-b.start)
  }))
  const length = rows.reduce((last,row)=>row.clips.reduce((end,c)=>
    Math.max(end,frame(c.start+c.duration)),last),0)
  function media(c:Clip, duration:number) {
    const a = c.assetId && byId.get(c.assetId)
    if (!a) throw Error('缺少源素材，请先恢复素材再交接')
    const name = (a.file.name || a.name).split(/[\\/]/).pop()!
    if (!name || name==='.' || name==='..') throw Error('请核对源文件名称')
    const key = name.normalize('NFC').toLowerCase()
    if (names.has(key) && names.get(key)!==a.id)
      throw Error('有多个同名源文件「'+name+'」，请先区分文件名或改用剪辑清单')
    names.set(key,a.id)
    const effect = {OTIO_SCHEMA:'LinearTimeWarp.1',metadata:{},name:'',enabled:true,
      effect_name:'LinearTimeWarp',time_scalar:c.speed}
    const reference = {OTIO_SCHEMA:'ExternalReference.1',metadata:{},name,
      available_range:null,available_image_bounds:null,target_url:encodeURIComponent(name)}
    return {...basic, OTIO_SCHEMA:'Clip.2', name,
      source_range:range(c.kind==='image'?0:frame(c.offset),duration),
      effects:c.speed===1 || c.kind==='image'?[]:[effect],
      media_references:{DEFAULT_MEDIA:reference},active_media_reference_key:'DEFAULT_MEDIA'}
  }
  const tracks = []
  for (const kind of ['Video','Audio'] as const) {
    let number = 0
    for (const {track,clips} of rows) {
      const include = clips.filter(c => kind==='Video' ? c.kind==='image'||c.kind==='video' :
        !track.muted && c.volume>0 && (c.kind==='audio' ||
          (c.kind==='video' && !c.audioDetached && byId.get(c.assetId!)?.hasAudio!==false)))
      if (!include.length) continue
      const children = []
      let cursor = 0
      const gap = (frames:number)=>({...basic,OTIO_SCHEMA:'Gap.1',name:'',source_range:range(0,frames)})
      for (const c of include) {
        // Round both boundaries before subtraction so adjoining cuts stay adjoining.
        const start = frame(c.start), end = frame(c.start+c.duration)
        if (start<cursor || start>=end) throw Error('同轨片段重叠或不足一帧，请先调整切点')
        if (start>cursor) children.push(gap(start-cursor))
        children.push(media(c,end-start))
        cursor=end
      }
      if (cursor<length) children.push(gap(length-cursor))
      tracks.push({...basic,OTIO_SCHEMA:'Track.1',name:kind[0]+(++number),kind,children})
    }
  }
  if (!tracks.length) throw Error('请先添加可见画面或可听声音片段')
  const markers = p.markers.filter(t=>t>=0 && frame(t)<length).map((t,i)=>({
    OTIO_SCHEMA:'Marker.2',metadata:{},name:'标记 '+(i+1),comment:'',color:'GREEN',marked_range:range(frame(t),0)
  }))
  return JSON.stringify({OTIO_SCHEMA:'Timeline.1',metadata:{},name:p.name,global_start_time:time(0),
    tracks:{...basic,OTIO_SCHEMA:'Stack.1',name:'tracks',children:tracks,markers}},null,2)
}
