import { useEffect, useRef, useState } from 'react'
import { loadDraft, newDoc, saveDraft, type Doc } from './storage'
import type { Draft } from './model'

const saved = '已自动保存到本机'
const temporary = '临时编辑，请下载工程'

export function useDocuments(draft: Draft, reset: (d:Draft)=>void, notify:(text:string)=>void) {
  const [initial] = useState(newDoc)
  const doc = useRef<Doc>(initial)
  const [ready,setReady] = useState(false)
  const [sessionOnly,setSessionOnly]=useState(false)
  const [saveStatus,setSaveStatus] = useState('正在读取草稿')
  const [pending,setPending] = useState(false)
  const saving = useRef<{handle:Doc;done:Promise<void>} | null>(null)
  const written = useRef(draft)
  const current = useRef(draft)
  const busy = useRef(false)
  current.current = draft
  function activate(d:Draft, handle:Doc) {
    written.current = current.current = d
    doc.current = handle
    reset(d)
    setSaveStatus(sessionOnly ? temporary : saved)
  }
  useEffect(() => {
    let disposed = false
    loadDraft().then(result => {
      if (disposed) return
      if (result) activate(result.draft, result.doc)
      else setSaveStatus('本机草稿')
    }).catch(() => {
      if(disposed) return
      setSessionOnly(true)
      notify('本机草稿不可用。可继续临时编辑，关闭前请下载工程。')
      setSaveStatus(temporary)
    }).finally(() => { if (!disposed) setReady(true) })
    return () => {disposed = true}
  }, [])

  // One writer per document. An undo can return to the last saved object
  // while a different snapshot is still being committed. Keep the document
  // dirty until the transaction and any necessary follow-up write finish.
  function flush(handle = doc.current) {
    if (handle !== doc.current) return Promise.resolve()
    if (saving.current?.handle === handle) return saving.current.done
    if (current.current === written.current) return Promise.resolve()
    const done = (async () => {
      try {
        while (current.current !== written.current) {
          const target = current.current
          await saveDraft(handle, target)
          if (handle !== doc.current) return
          written.current = target
        }
        setSaveStatus(saved)
      } catch (error) {
        if (handle === doc.current) {
          const conflict = error instanceof Error && error.message.includes('另一页面')
          setSaveStatus(conflict ? '保存冲突，请另存副本' : '保存失败，请下载工程')
          notify(conflict ? '其他页面已修改项目，请在项目管理中另存副本' : '本机保存失败，请下载工程文件备份')
        }
        throw error
      } finally {
        if (saving.current?.handle === handle) saving.current = null
      }
    })()
    saving.current = {handle,done}
    return done
  }

  // An anchor download does not report whether the browser saved the file.
  function hasTemporaryContent(d: Draft) {
    return d.assets.length > 0 || d.project.clips.length > 0 || written.current !== d
  }

  useEffect(() => {
    if (!ready) return
    if(sessionOnly) {
      const protect=(ev:BeforeUnloadEvent)=>{
        if(hasTemporaryContent(draft)){
          ev.preventDefault()
          ev.returnValue=true
        }
      }
      window.addEventListener('beforeunload',protect)
      return ()=>window.removeEventListener('beforeunload',protect)
    }
    document.title = (draft.project.name || '未命名项目') + ' · 帧序在线剪辑'
    const handle = doc.current
    const dirty = () => handle === doc.current && (saving.current?.handle === handle || draft !== written.current)
    if (!dirty()) {
      setSaveStatus(previous => previous === '保存中…' ? (doc.current.revision ? saved : '本机草稿') : previous)
      return
    }
    setSaveStatus('保存中…')
    const save = () => {
      clearTimeout(timer)
      // A switch owns the write order until the new document is active.
      if (busy.current) return
      void flush(handle).catch(() => {})
    }
    const timer = saving.current?.handle === handle ? undefined : window.setTimeout(save, 220)
    const onHide = () => { if (document.hidden && dirty()) save() }
    const protect = (ev:BeforeUnloadEvent) => {
      if (dirty()) { save(); ev.preventDefault(); ev.returnValue = true }
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', protect)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('beforeunload', protect)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [draft,ready,sessionOnly])
  async function switchDoc(get:()=> Promise<Draft | string> | Draft, asCopy = false) {
    if (!ready || busy.current) return
    busy.current = true
    setPending(true)
    try {
      if (sessionOnly) {
        const here=current.current
        if(asCopy) {notify('当前为临时编辑，请使用下载工程保存副本');return false}
        if(hasTemporaryContent(here)
          && !window.confirm('当前工程只在本页保留。请确认工程文件已下载成功，切换后将丢失未备份的内容。仍要继续吗？')) return false
        const next=await get()
        if(typeof next==='string') return false
        activate(next,newDoc())
        return true
      }
      // A late write would make the original active again in the catalogue.
      // Copying must still work when that write failed due to a tab conflict.
      if (asCopy) await saving.current?.done.catch(() => {})
      else await flush()
      const target = await get()
      if (typeof target === 'string') {
        const result = await loadDraft(target)
        if (result) activate(result.draft,result.doc)
      } else {
        const handle = newDoc()
        try { await saveDraft(handle,target) }
        catch (error) {
          const urls = new Set(current.current.assets.map(a => a.url))
          target.assets.forEach(a => { if (!urls.has(a.url)) URL.revokeObjectURL(a.url) })
          throw error
        }
        activate(target,handle)
      }
      return true
    } catch (error) {
      // Resume an autosave whose debounce elapsed while creating the copy.
      if (asCopy && saveStatus === '保存中…') void flush().catch(() => {})
      notify(error instanceof Error ? error.message : '项目打开失败，请检查本机存储空间')
      return false
    } finally { busy.current = false; setPending(false) }
  }
  const handle = doc.current
  return {ready,saveStatus,switchDoc,pending,docId:handle.id,sessionOnly,
    isActiveDocument:()=>ready && !busy.current && doc.current===handle}
}
