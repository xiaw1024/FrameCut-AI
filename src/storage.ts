import { durationOf, uid, type Asset, type Clip, type Draft, type Project } from './model.ts'
import { readAsset } from './media.ts'
import { isValidTextStyle } from './typography-types.ts'
import { validFrames } from './keyframes.ts'
import { validPicture } from './picture.ts'
import { isValidCutout } from './cutout-types.ts'
import { junctions } from './junctions.ts'

// The original v1 database used one 'project' key and asset ids. Keep the store and
// that key, add a small catalogue and reuse immutable blobs across duplicate projects.
const CATALOGUE = '@projects'
type Snapshot = { project: Project; ids: string[] }
type StoredAsset = Omit<Asset, 'url'>
export type ProjectInfo = {
  id: string; revision: number; name: string; width: number; height: number; modified: number;
  duration: number; count: number; bytes: number; ids: string[]; cover?: string
}
type Catalogue = {active: string; items: ProjectInfo[]}
export type Doc = { id: string; revision: number }
export const newDoc = (): Doc => ({id: 'project-' + uid(), revision: 0})

function transaction<T>(run: (store: IDBObjectStore, catalog: Catalogue,
  done: (value: T) => void, fail: (reason: string) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('video-editor', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('draft')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('draft', 'readwrite')
      const store = tx.objectStore('draft')
      let result: T
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error ?? new Error('本地草稿读写失败'))
      const fail = (message: string) => { reject(new Error(message)); tx.abort() }
      const start = (catalog: Catalogue) => run(store, catalog, value => { result = value }, fail)
      const catalog = store.get(CATALOGUE)
      catalog.onsuccess = () => {
        if (catalog.result) return start(catalog.result)
        const old = store.get('project')
        old.onsuccess = () => {
          const snapshot = old.result as Snapshot | undefined
          const initial: Catalogue = {active:'',items:[]}
          if (snapshot) {
            const {project:p,ids} = snapshot
            initial.active = 'project'
            initial.items.push({id:'project',revision:1,name:p.name,width:p.width,height:p.height,
              modified:Date.now(),duration:durationOf(p),count:ids.length,bytes:0,ids})
          }
          store.put(initial,CATALOGUE)
          start(initial)
        }
      }
      db.close()
    }
  })
}

export function listProjects() {
  return transaction<ProjectInfo[]>((_, catalog, done) => done(catalog.items))
}

function cleanup(store: IDBObjectStore, catalog: Catalogue, ids: string[]) {
  const used = new Set(catalog.items.flatMap(item => item.ids))
  for (const id of ids) if (!used.has(id)) store.delete(id)
}

export function deleteProject(id: string, revision: number) {
  return transaction<void>((store, catalog, done, fail) => {
    const old = catalog.items.find(item => item.id === id)
    if (!old || old.revision !== revision) return fail('项目已在其他页面更改，请刷新列表')
    store.delete(id)
    catalog.items = catalog.items.filter(item => item.id !== id)
    if (catalog.active === id) catalog.active = catalog.items[0]?.id ?? ''
    cleanup(store, catalog, old.ids)
    store.put(catalog,CATALOGUE)
    done()
  })
}

// Revision is read inside the transaction. A stale browser tab cannot overwrite
// another tab's newer copy or restore a deleted project by accident.
export async function saveDraft(doc: Doc, {project,assets}: Draft) {
  const revision = await transaction<number>((store, catalog, done, fail) => {
    const prev = catalog.items.find(i => i.id === doc.id)
    if ((prev?.revision ?? 0) !== doc.revision) return fail('另一页面已更改此项目，请另存副本')
    const existing = new Set(catalog.items.flatMap(i => i.ids))
    for (const {url:_, ...asset} of assets) if (!existing.has(asset.id)) store.put(asset,asset.id)
    const ids = assets.map(a => a.id)
    const first = project.clips.find(c => c.kind === 'video' || c.kind === 'image')
    const cover = assets.find(a => a.id === first?.assetId)?.thumbnail ?? assets.find(a => a.thumbnail)?.thumbnail
    const item: ProjectInfo = {id:doc.id,name:project.name,revision:doc.revision + 1,
      width:project.width,height:project.height,duration:durationOf(project),modified:Date.now(),
      bytes:assets.reduce((n,a) => n+a.file.size,0),ids,count:assets.length,cover}
    catalog.items = [item, ...catalog.items.filter(i => i.id !== doc.id)]
    catalog.active = doc.id
    if (prev) cleanup(store, catalog, prev.ids)
    store.put({project,ids} satisfies Snapshot, doc.id)
    store.put(catalog,CATALOGUE)
    done(item.revision)
  })
  doc.revision = revision
}

// Create every format in one transaction and keep the current document active.
export async function saveVariants(drafts:Draft[]) {
  if(!drafts.length || drafts.length>4) throw Error('请选择 1 到 4 个画幅')
  await transaction<boolean>((store,catalog,done)=>{
    const existing=new Set(catalog.items.flatMap(i=>i.ids))
    for(const {project,assets} of drafts){
      const id=newDoc().id
      for(const {url:_,...a} of assets)if(!existing.has(a.id)){store.put(a,a.id);existing.add(a.id)}
      const ids=assets.map(a=>a.id)
      const first=project.clips.find(c=>c.kind==='video'||c.kind==='image')
      catalog.items.unshift({id,name:project.name,revision:1,width:project.width,height:project.height,
        modified:Date.now(),duration:durationOf(project),bytes:assets.reduce((n,a)=>n+a.file.size,0),ids,
        count:assets.length,cover:assets.find(a=>a.id===first?.assetId)?.thumbnail})
      store.put({project,ids} satisfies Snapshot,id)
    }
    store.put(catalog,CATALOGUE)
    done(true)
  })
}

export async function loadDraft(id?: string) {
  const result = await transaction<{project:Project;files:StoredAsset[];doc:Doc}|null>((store,catalog,done,fail) => {
    const item = catalog.items.find(i => i.id === (id || catalog.active))
    if (!item) return id ? fail('未找到此项目') : done(null)
    const req = store.get(item.id)
    req.onsuccess = () => {
      const snapshot = req.result as Snapshot | undefined
      if (!snapshot?.project) return fail('未找到项目内容')
      const files: StoredAsset[] = []
      for (const key of snapshot.ids) {
        const asset = store.get(key)
        asset.onsuccess = () => {
          if (!asset.result?.file) return fail('本地项目缺少素材')
          files.push(asset.result)
        }
      }
      if (catalog.active !== item.id) {
        catalog.active = item.id
        store.put(catalog,CATALOGUE)
      }
      done({project:snapshot.project,files,doc:{id:item.id,revision:item.revision}})
    }
  })
  if (!result) return null
  const assets = result.files.map(a => ({...a,url:URL.createObjectURL(a.file)}))
  return {doc:result.doc,draft:{project:result.project,assets}}
}

// .vedit format: 8-byte signature, uint32 LE manifest length, UTF-8 JSON,
// followed by the original files in order. Blob parts and slices avoid
// allocating a JavaScript ArrayBuffer the size of the whole project.
const SIGNATURE = 'VEDIT001'
const MAX_MANIFEST = 16 * 1024 * 1024
type Entry = Pick<Asset, 'id' | 'name' | 'kind'> & Pick<File, 'size' | 'type' | 'lastModified'>
type Manifest = { project: Project; assets: Entry[] }

export async function packDraft({ project, assets }: Draft): Promise<Blob> {
  const manifest: Manifest = {
    project,
    assets: assets.map(({ id, name, kind, file }) => ({
      id, name, kind, size: file.size, type: file.type, lastModified: file.lastModified,
    })),
  }
  validate(manifest, assets.reduce((sum, a) => sum + a.file.size, 0))
  const data = new TextEncoder().encode(JSON.stringify(manifest))
  if (data.length > MAX_MANIFEST) throw new Error('项目描述过大，请减少片段数量或文字长度')
  const size = new ArrayBuffer(4)
  new DataView(size).setUint32(0, data.length, true)
  return new Blob([SIGNATURE, size, data, ...assets.map(a => a.file)], { type: 'application/octet-stream' })
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('项目文件已损坏或格式不兼容')
}

const validId = (s: string) => typeof s === 'string' && s.length > 0 && s.length <= 128
const color = (s: string) => typeof s === 'string' && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)
const inRange = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
const validTime = (n: number) => inRange(n, 0, 7 * 86400)
const flags = (...values: boolean[]) => values.every(v => typeof v === 'boolean')

function validateClip(c: Clip) {
  if (c.keyframes !== undefined) check(c.kind!=='audio' && validFrames(c.keyframes))
  if (c.picture !== undefined) check((c.kind==='image'||c.kind==='video') && validPicture(c.picture))
  if (c.cutout !== undefined) check((c.kind==='image'||c.kind==='video') && isValidCutout(c.cutout))
  if (c.typography !== undefined) check(c.kind === 'text' && isValidTextStyle(c.typography))
  if (c.isCaption !== undefined) check(c.kind === 'text' && flags(c.isCaption))
  if (c.textOffset !== undefined) check(c.kind === 'text' && validTime(c.textOffset))
  check(validId(c.id) && typeof c.name === 'string' && ['audio','video','image','text'].includes(c.kind))
  check(validTime(c.start) && validTime(c.offset) && validTime(c.duration) && c.duration > 0)
  check(inRange(c.speed, 0.25, 4) && validTime(c.fadeIn) && validTime(c.fadeOut))
  check(inRange(c.volume, 0, 2) && inRange(c.opacity, 0, 1) && inRange(c.scale, 0, 100))
  check([c.x, c.y, c.rotation, c.brightness, c.contrast, c.saturation].every(Number.isFinite))
  check(flags(c.flip, c.bold, c.shadow, c.background))
  if (c.grade !== undefined || c.effects !== undefined) {
    check(c.kind === 'image' || c.kind === 'video' || (c.kind === 'text' && c.grade === undefined))
    const effects = c.effects === undefined ? [] : c.effects
    check(Array.isArray(effects) && effects.length <= 128 && new Set(effects.map(e => e.id)).size === effects.length)
    for (const layer of c.grade === undefined ? effects : [c.grade, ...effects]) {
      check(layer && validId(layer.id) && inRange(layer.strength, 0, 1))
      check(layer.disabled === undefined || flags(layer.disabled))
    }
    for (const fx of effects) {
      if (c.kind === 'text') check(fx.id.startsWith('rev-'))
      if (fx.area !== undefined) {
        const a = fx.area
        check(a && (a.shape === 'ellipse' || a.shape === 'rect') && flags(a.invert))
        check(inRange(a.x, 0, 1) && inRange(a.y, 0, 1) && inRange(a.width, .01, 1) && inRange(a.height, .01, 1))
      }
      check(inRange(fx.speed, .25, 4))
      check(fx.start === undefined || Number.isFinite(fx.start))
      check(fx.end === undefined || Number.isFinite(fx.end))
      check((fx.start ?? 0) < (fx.end ?? c.duration) && (fx.end ?? c.duration) > 0 && (fx.start ?? 0) < c.duration)
    }
  }
  check(typeof c.text === 'string' && c.text.length <= 100_000 && typeof c.fontFamily === 'string')
  check(color(c.color) && inRange(c.fontSize, 1, 8192) && ['left', 'center', 'right'].includes(c.align))
}

function validate({ project: p, assets }: Manifest, bytes: number) {
  check(typeof p.name === 'string' && color(p.background) && inRange(p.fps, 1, 240))
  check([p.width, p.height].every(n => Number.isInteger(n) && inRange(n, 1, 8192)))
  if (p.range != null) check(validTime(p.range.start) && validTime(p.range.end) && p.range.start < p.range.end)
  check(Array.isArray(p.markers) && p.markers.every(validTime))
  check(Array.isArray(p.tracks) && Array.isArray(p.clips) && Array.isArray(assets))
  const tracks = new Map(p.tracks.map(t => [t.id, t.kind]))
  const kinds = new Map(assets.map(a => [a.id, a.kind]))
  check(tracks.size === p.tracks.length && kinds.size === assets.length)
  check(new Set(p.clips.map(c => c.id)).size === p.clips.length)
  for (const a of assets) {
    check(validId(a.id) && typeof a.name === 'string' && ['audio', 'video', 'image'].includes(a.kind))
    check(Number.isSafeInteger(a.size) && a.size > 0 && Number.isFinite(a.lastModified))
    check(typeof a.type === 'string' && a.type.length <= 256)
    bytes -= a.size
  }
  check(bytes === 0)
  for (const t of p.tracks) {
    check(validId(t.id) && ['video', 'text', 'audio'].includes(t.kind) && flags(t.hidden, t.locked, t.muted))
  }
  for (const c of p.clips) {
    validateClip(c)
    check(tracks.get(c.trackId) === (c.kind === 'image' ? 'video' : c.kind))
    if (c.kind === 'text') check(!c.assetId)
    else check(c.assetId && (kinds.get(c.assetId) === c.kind || (c.kind === 'audio' && kinds.get(c.assetId) === 'video')))
    if (c.audioDetached != null) check(typeof c.audioDetached === 'boolean')
  }
  if (p.transitions !== undefined) {
    check(Array.isArray(p.transitions) && p.transitions.length <= p.clips.length)
    for (const t of p.transitions) {
      check(t && validId(t.id) && validId(t.from) && validId(t.to) && inRange(t.duration, .001, 5))
      check(t.easing === undefined || ['linear','in','out','smooth'].includes(t.easing))
      check(t.smoothAudio === undefined || flags(t.smoothAudio))
    }
    check(junctions(p).leaving.size === p.transitions.length)
  }
}

export async function unpackDraft(file: File): Promise<Draft> {
  const header = await file.slice(0, 12).arrayBuffer()
  check(header.byteLength === 12 && new TextDecoder().decode(header.slice(0, 8)) === SIGNATURE)
  const size = new DataView(header).getUint32(8, true)
  let offset = 12 + size
  check(size <= MAX_MANIFEST && offset <= file.size)
  let manifest: Manifest
  try {
    manifest = JSON.parse(await file.slice(12, offset).text())
    validate(manifest, file.size - offset)
  } catch {
    throw new Error('项目数据不完整或格式不兼容')
  }
  const assets: Asset[] = []
  const ids = new Map<string, string>()
  try {
    for (const entry of manifest.assets) {
      const data = file.slice(offset, offset + entry.size)
      offset += entry.size
      const type = /^(image|audio|video)\/[\w.+-]+$/i.test(entry.type) ? entry.type : ''
      const source = new File([data], entry.name, { type, lastModified: entry.lastModified })
      const asset = await readAsset(source)
      assets.push(asset)
      check(asset.kind === entry.kind)
      ids.set(entry.id, asset.id)
    }
    // Never reuse identifiers from an archive as local storage keys.
    for (const clip of manifest.project.clips) {
      if (clip.assetId) clip.assetId = ids.get(clip.assetId)
    }
    return { project: manifest.project, assets }
  } catch (error) {
    for (const asset of assets) URL.revokeObjectURL(asset.url)
    throw error
  }
}
