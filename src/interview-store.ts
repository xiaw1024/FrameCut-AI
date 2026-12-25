import { uid, type Asset, type Draft } from './model.ts'
import type { Word } from './speech-timing.ts'
import type { SpeechSource } from './speech-recognition.ts'

// A source word uses seconds from the beginning of the media, regardless of
// how many copies or trimmed instances are currently on the timeline.
export type TranscriptBatch = SpeechSource & { words:Word[] }
export type TranscriptIndex = { revision:string; words:Word[] }
type Record = TranscriptIndex & { fingerprint:string }
const format = 'vosk-small-cn-0.22/zh/v1'
const database = 'frame-interview'
const bucket = 'by-project'
const documents = new WeakMap<Draft,string>()
const byFile = new WeakMap<File,Map<string,Record>>()
const fingerprint = (a:Asset) => JSON.stringify([format,a.id,a.file.size,a.file.lastModified,a.file.type,a.duration])
const memoKey = (docId:string,a:Asset) => JSON.stringify([docId,a.id])

export function interviewIndex(draft:Draft,a:Asset):TranscriptIndex|undefined {
  const docId=documents.get(draft)
  if (!docId) return
  const item=byFile.get(a.file)?.get(memoKey(docId,a))
  return item?.fingerprint===fingerprint(a) ? item : undefined
}

function remember(docId:string,a:Asset,item:Record) {
  let data=byFile.get(a.file)
  if (!data) { data=new Map(); byFile.set(a.file,data) }
  data.set(memoKey(docId,a),item)
}

function transaction(mode:IDBTransactionMode, work:(store:IDBObjectStore)=>void, signal?:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open(database,1)
    open.onupgradeneeded=()=>open.result.createObjectStore(bucket)
    open.onerror=()=>reject(open.error)
    open.onblocked=()=>reject(new Error('本地文稿索引正在升级'))
    open.onsuccess=()=>{
      const db=open.result
      try {
        signal?.throwIfAborted()
        const tx=db.transaction(bucket,mode)
        const stop=()=>tx.abort()
        signal?.addEventListener('abort',stop,{once:true})
        tx.oncomplete=()=>{signal?.removeEventListener('abort',stop);resolve()}
        tx.onabort=()=>{signal?.removeEventListener('abort',stop);reject(tx.error)}
        work(tx.objectStore(bucket))
      } catch (err) { reject(err) }
      finally { db.close() }
    }
  })
}

function validWord(w:Word) {
  return w && typeof w.word==='string' && w.word.trim().length>0 && w.word!=='[unk]' &&
    Number.isFinite(w.start) && Number.isFinite(w.end) && w.start>=0 && w.end>w.start
}
function validIndex(item:Record|undefined,a:Asset):item is Record {
  return item?.fingerprint===fingerprint(a) && typeof item.revision==='string' &&
    Array.isArray(item.words) && item.words.every(validWord)
}

// In private browsing the in-memory index remains usable. Captions never
// depend on storage access. A copied project must authorize its own index.
export async function prepareInterview(draft:Draft,docId:string):Promise<void> {
  documents.set(draft,docId)
  const used=new Set(draft.project.clips.map(c=>c.assetId))
  const missing=draft.assets.filter(a=>used.has(a.id) && a.kind!=='image' && !interviewIndex(draft,a))
  if (!missing.length) return
  try {
    await transaction('readonly',store=>{
      for (const a of missing) {
        const read=store.get([docId,a.id])
        read.onsuccess=()=>{
          if (validIndex(read.result,a) && !interviewIndex(draft,a)) remember(docId,a,read.result)
        }
      }
    })
  } catch { /* Keep the session index when IndexedDB is unavailable. */ }
}

export function mergeWords(initial:Word[], batches:TranscriptBatch[]) {
  let next=initial
  for (const {clip,words} of batches) {
    const from=clip.offset, end=from+clip.duration*clip.speed
    const replacement=words.map(w=>({
      word:w.word.trim(),start:Math.max(from,w.start+from),end:Math.min(end,w.end+from),
      ...(typeof w.conf==='number' && w.conf>=0 && w.conf<=1 ? {conf:w.conf} : {}),
    })).filter(validWord)
    next=next.filter(w=>w.end<=from+1e-7 || w.start>=end-1e-7).concat(replacement)
  }
  return next.sort((a,b)=>a.start-b.start)
}

// Commit one complete recognition pass only. No original audio, file names
// or local URLs are written here; failed persistence is surfaced to the UI.
export async function recordInterview(draft:Draft,docId:string,batches:TranscriptBatch[],
    signal:AbortSignal,sessionOnly=false):Promise<boolean> {
  signal.throwIfAborted()
  documents.set(draft,docId)
  const grouped=new Map<Asset,TranscriptBatch[]>()
  for(const batch of batches) {
    if(!draft.assets.includes(batch.asset) || !draft.project.clips.includes(batch.clip) ||
       batch.asset.id!==batch.clip.assetId) throw new Error('识别范围已变更，请重新选择片段。')
    const items=grouped.get(batch.asset)??[]
    items.push(batch)
    grouped.set(batch.asset,items)
  }
  const result=new Map<Asset,Record>()
  const merge=(a:Asset,items:TranscriptBatch[],previous?:TranscriptIndex)=>{
    result.set(a,{fingerprint:fingerprint(a),revision:uid(),words:mergeWords(previous?.words??[],items)})
  }
  let saved=false
  if(!sessionOnly) {
    try {
      await transaction('readwrite',store=>{
        for (const [a,items] of grouped) {
          const read=store.get([docId,a.id])
          read.onsuccess=()=>{
            merge(a,items,validIndex(read.result,a)?read.result:interviewIndex(draft,a))
            store.put(result.get(a),[docId,a.id])
          }
        }
      },signal)
      saved=true
    } catch { signal.throwIfAborted() }
  }
  signal.throwIfAborted()
  for (const [a,items] of grouped) {
    if(!result.has(a)) merge(a,items,interviewIndex(draft,a))
    remember(docId,a,result.get(a)!)
  }
  return saved
}

export async function forgetInterview(docId:string,draft?:Draft) {
  if(draft) for (const a of draft.assets) byFile.get(a.file)?.delete(memoKey(docId,a))
  await transaction('readwrite',store=>{
    store.delete(IDBKeyRange.bound([docId],[docId,[]]))
  })
}
