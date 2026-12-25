import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, HLS, Input } from 'mediabunny'
import type { Asset } from './model.ts'
import { sourceSeconds, visualBounds } from './junctions.ts'
import type { exportWindow } from './export-window.ts'

type Plan = ReturnType<typeof exportWindow>
type Need = {
  asset:Asset
  image?:boolean
  video?:number
  sound?:{start:number;end:number;required:boolean}
}
type Result = {audio:boolean; blocker?:string; warning?:string}

// The transition handles extend video visibility without extending the
// sound. A detached audio clip can reference a video asset on its own.
export function selectedInputs({project,assets,duration}:Plan) {
  const wanted = new Map<string,Need>()
  const byId = new Map(assets.map(a=>[a.id,a]))
  const tracks = new Map(project.tracks.map(t=>[t.id,t]))
  const fps = project.fps
  for (const c of project.clips) {
    const track = tracks.get(c.trackId)
    if (!track || c.kind==='text') continue
    const audible = !track.muted && c.volume>0 && !(c.kind==='video' && c.audioDetached) &&
      c.start < duration-1e-7 && c.start+c.duration>1e-7
    if (c.kind==='audio' && !audible) continue
    const asset = byId.get(c.assetId!)
    if (!asset) throw new Error('请重新导入缺失的素材「'+c.name+'」')
    const need:Need = wanted.get(asset.id) ?? {asset}
    wanted.set(asset.id,need)
    const bounds = visualBounds(project,c)
    const first = Math.max(0,Math.ceil((bounds.start-1e-7)*fps)) / fps
    if (c.kind==='image' && first < Math.min(bounds.end,duration)-1e-7) need.image = true
    if (c.kind==='video') need.video ??= sourceSeconds(c,first,asset.duration)
    if (audible && (c.kind==='audio' || (c.kind==='video' && asset.hasAudio!==false))) {
      need.sound ??= {
        start:c.offset + Math.max(0,-c.start)*c.speed,
        end:c.offset + Math.min(c.duration,duration-c.start)*c.speed,
        required:false,
      }
      if (c.kind==='audio' || asset.hasAudio) need.sound.required = true
    }
  }
  return [...wanted.values()]
}

// Cache only successful local reads, keyed by the immutable File and the
// sampled source time. Resolution and bitrate changes need no new decoding.
const memo = new WeakMap<File,{key:string;at:number;audio:boolean}>()

async function inspect(need:Need,signal:AbortSignal):Promise<Result> {
  const {asset,image,video,sound} = need
  const key = JSON.stringify([image,video,sound])
  const cached = memo.get(asset.file)
  if (cached && cached.key===key && performance.now()-cached.at<30_000) return {audio:cached.audio}
  const save = (audio:boolean) => {
    signal.throwIfAborted()
    memo.set(asset.file,{key,at:performance.now(),audio})
    return {audio}
  }
  const label = '「'+asset.name+'」'
  if (!asset.file?.size) return {audio:false,blocker:'素材'+label+'为空或已丢失，请重新导入'}
  if (image) {
    const picture = new Image()
    const url = URL.createObjectURL(asset.file)
    const cancel = () => picture.removeAttribute('src')
    signal.addEventListener('abort',cancel,{once:true})
    try {
      picture.src = url
      await picture.decode()
    } catch {
      signal.throwIfAborted()
      return {audio:false,warning:'图片'+label+'暂时无法解码，请检查原始文件'}
    } finally {
      signal.removeEventListener('abort',cancel)
      cancel()
      URL.revokeObjectURL(url)
    }
  }
  if (video==null && !sound) return save(false)
  const input = new Input({source:new BlobSource(asset.file),formats:ALL_FORMATS.filter(f=>f!==HLS)})
  const cancel = () => input.dispose()
  signal.addEventListener('abort',cancel,{once:true})
  try {
    if (!await input.canRead()) return {audio:false,blocker:'无法解析素材'+label+'，请先转换媒体格式'}
    const origin = Math.max(0,await input.getFirstTimestamp())
    let warning:string|undefined
    if (video!=null) {
      const track = await input.getPrimaryVideoTrack()
      if (!track || !await track.canDecode()) return {audio:false,blocker:'无法解码'+label+'的视频，请转换素材格式'}
      signal.throwIfAborted()
      try {
        const epsilon = Math.min(.0005,.5 / await track.getTimeResolution()) + 1e-7
        const time = Math.max(await track.getFirstTimestamp(),origin+video) + epsilon
        const frame = await new CanvasSink(track,{poolSize:1,alpha:true}).getCanvas(time)
        if (!frame) warning = '请检查'+label+'在导出起点附近的视频画面'
      } catch {
        signal.throwIfAborted()
        warning = '未能试读'+label+'的视频帧，请检查导出预览'
      }
    }
    let audio = false
    if (sound) {
      signal.throwIfAborted()
      const track = await input.getPrimaryAudioTrack()
      if (track && await track.canDecode()) {
        audio = true
        try {
          // A delayed or shorter soundtrack may legitimately have no samples
          // in this window. Its output track still needs an audio encoder.
          const packets = new AudioBufferSink(track).buffers(origin+sound.start,origin+sound.end)
          try { await packets.next() } finally { await packets.return() }
        } catch {
          signal.throwIfAborted()
          warning = '未能试读'+label+'的音频样本，请检查原始文件'
        }
      } else if (track || sound.required) {
        return {audio:false,blocker:'无法解码'+label+'的声音，请转换格式或将该轨道静音'}
      }
    }
    return warning ? {audio,warning} : save(audio)
  } finally {
    signal.removeEventListener('abort',cancel)
    input.dispose()
  }
}

export async function inspectInputs(needs:Need[],signal:AbortSignal) {
  const results:Result[] = []
  let next=0
  async function run() {
    while (next < needs.length) {
      signal.throwIfAborted()
      const index = next++, item = needs[index]
      try {
        results[index] = await inspect(item,signal)
      } catch (err) {
        signal.throwIfAborted()
        const missing = err instanceof Error && ['NotFoundError','NotReadableError'].includes(err.name)
        results[index] = missing ? {audio:false,blocker:'无法读取「'+item.asset.name+'」，请重新导入原文件'} :
          {audio:!!item.sound?.required,warning:'无法完整检查「'+item.asset.name+'」，导出时将再次读取'}
      }
    }
  }
  await Promise.all([run(),run()])
  return {
    audio:results.some(r=>r.audio),
    blocker:results.find(r=>r.blocker)?.blocker,
    warnings:results.flatMap(r=>r.warning ? [r.warning] : []),
  }
}
