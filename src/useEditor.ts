import { useEffect, useRef, useState } from 'react'
import { blank, changeLength, clamp, createClip, cut, insertTrack, marker, patchClip, place, playbackRange, setRange, extractAudio, removeClip } from './editor'
import { durationOf, snapFrame, uid, type Asset, type Clip, type Draft, type Project } from './model'
import { readAsset } from './media'
import { packDraft, unpackDraft } from './storage'
import { useDocuments } from './useDocuments'
import { pictureDraft,sampleDraft,sceneFile } from './examples'
import { usePreferences } from './preferences'
import { addPicture, backgroundLayer } from './picture'
import { localFrame, recordTransform, toggleFrame } from './keyframes'
import { closestCut, junctions, reconcileTransitions, setTransitions, type Junction, type TransitionSettings } from './junctions'

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[<>:"/\\|?*]/g, '_')
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export const errorText = (err: unknown) => err instanceof Error ? err.message : String(err)
export type Action = 'keyframe' | 'split' | 'trimStart' | 'trimEnd' | 'duplicate' | 'delete' | 'undo' | 'redo' | 'marker' | 'addTrack' | 'fit' | 'extractAudio' | 'rippleDelete'
type State = {draft: Draft; selected: string | null}
type History = { past: State[]; future: State[]; current: State; key?: string; stamp: number }
export type Tab = 'media' | 'filters' | 'captions' | 'effects' | 'text' | 'settings' | 'audio' | 'transitions'
export type Modal = null | 'export' | 'create' | 'projects' | 'shortcuts' | 'ratio' | 'device'
export type Editor = ReturnType<typeof useEditor>

export function useEditor() {
  const [preferences, setPreferences] = usePreferences()
  const [sourceId, setSourceId] = useState<string>()
  const [state, setState] = useState<State>(() => ({draft: blank(), selected: null}))
  const { draft, selected } = state
  const { project, assets } = draft
  const clip = project.clips.find(c => c.id === selected)
  const locked = project.tracks.find(t => t.id === clip?.trackId)?.locked
  const duration = durationOf(project)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [modal, setModal] = useState<Modal>(null)
  const [tab, setTab] = useState<Tab>('media')
  const [joinFrom, setJoinFrom] = useState<string>()
  const [runCut, setRunCut] = useState<{start:number;end:number;center:number}>()
  const join = tab === 'transitions' && joinFrom ? junctions(project).pairs.find(j => j.left.id === joinFrom) : undefined
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState('')
  const [loop,setLoop] = useState(false)
  const range = playbackRange(project)
  const [preview, setPreview] = useState<Asset>()
  const [trial, setTrial] = useState<{clip: Clip; patch: Partial<Clip>; label: string} | null>(null)
  const audition = trial && trial.clip === clip && !modal && !preview && (tab === 'filters' || tab === 'effects') ? trial : null
  const filePicker = useRef<HTMLInputElement>(null)
  const projectPicker = useRef<HTMLInputElement>(null)
  const toastTimer = useRef(0)
  const history = useRef<History>({past: [], future: [], current: state, stamp: 0}).current
  const clipboard = useRef<Clip | null>(null)
  const generation = useRef(0)
  const editSerial = useRef(0)
  const busyRef = useRef(false)
  const notify = (message: string) => {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 3200)
  }

  // Retain source URLs while they are undoable, releasing them when their last state is discarded.
  const liveUrls = useRef(new Set<string>()).current
  function sync(next: State) {
    if (history.current.draft !== next.draft) editSerial.current++
    setTrial(null)
    setSourceId(undefined)
    const keep = new Set<string>()
    for (const item of [...history.past, ...history.future, next])
      for (const asset of item.draft.assets) keep.add(asset.url)
    liveUrls.forEach(url => { if (!keep.has(url)) { URL.revokeObjectURL(url); liveUrls.delete(url) } })
    keep.forEach(url => liveUrls.add(url))
    history.current = next
    setState(next)
  }
  function commit(d: Draft, id = history.current.selected, key?: string) {
    d = {...d, project:reconcileTransitions(d.project)}
    const now = performance.now()
    if (!key || history.key !== key || now - history.stamp > 850) {
      history.past.push(history.current)
      if (history.past.length > 80) history.past.shift()
    }
    history.key = key
    history.stamp = now
    history.future.length = 0
    sync({ draft: d, selected: d.project.clips.some(c => c.id === id) ? id : null })
  }
  const change = (p: Project, key?: string) => commit({ ...history.current.draft, project: p }, history.current.selected, key)
  function commitAudio(expected:Draft, next:Draft, id:string) {
    if (history.current.draft!==expected || busyRef.current || !isActiveDocument()) return false
    commit(next,id)
    return true
  }
  const select = (id: string | null) => {
    setTrial(null)
    setJoinFrom(undefined)
    setSourceId(undefined)
    const next = { ...history.current, selected: id }
    history.current = next
    setState(next)
  }
  function inspectSource(id: string) {
    select(null)
    setPlaying(false)
    setSourceId(id)
  }
  const seek = (t: number) => {
    setRunCut(undefined)
    setPlaying(false)
    setTime(Math.max(0, snapFrame(t, history.current.draft.project.fps)))
  }
  function togglePlayback() {
    setRunCut(undefined)
    setSourceId(undefined)
    if (!duration) return notify('请先将素材或文字添加到时间轴')
    if (range && (time < range.start || time >= range.end - 1e-6)) setTime(range.start)
    else if (time >= duration - 1e-6) setTime(0)
    setPlaying(!playing)
  }
  function openModal(m: Modal) {
    setTrial(null)
    setSourceId(undefined)
    setPlaying(false)
    setModal(m)
  }
  function reset(d: Draft) {
    setJoinFrom(undefined)
    generation.current++
    clipboard.current = null
    history.past.length = history.future.length = 0
    history.key = undefined
    sync({draft: d, selected: null})
    seek(0)
    setLoop(false)
    setPreview(undefined)
    setTab('media')
    setModal(null)
  }
  const {ready,saveStatus,switchDoc,pending,docId,sessionOnly,isActiveDocument} = useDocuments(draft,reset,notify)
  const currentRevision=()=>editSerial.current
  // A file read or transcription may outlive the project that started it.
  // Check the live document as well as the edit serial (including undo/redo).
  function appendCaptions(revision:number, build:(p:Project)=>Project) {
    if (!isActiveDocument() || history.current.draft!==draft || currentRevision()!==revision)
      throw new Error('工程已变化，未添加字幕，请重新操作')
    const next=build(project)
    const first=next.clips[project.clips.length]
    if (!first) throw new Error('没有可添加的字幕')
    commit({...draft,project:next},first.id)
    seek(first.start)
    return next.clips.length-project.clips.length
  }
  async function acceptPlan(expected:Draft, revision:number, next:Draft, copy:boolean) {
    const valid=()=>history.current.draft===expected && editSerial.current===revision && !busyRef.current
    if(!valid()||!isActiveDocument()) return false
    setPlaying(false)
    if(copy){
      if(sessionOnly) return false
      return Boolean(await switchDoc(()=>{
        if(!valid()) throw new Error('工程已变动，请重新生成提案')
        return next
      }))
    }
    commit(next,null)
    setJoinFrom(undefined)
    seek(Math.min(time,durationOf(next.project)))
    return true
  }
  const start = runCut?.start ?? range?.start ?? 0
  const end = runCut?.end ?? range?.end ?? duration
  useEffect(() => {
    if (!playing) { if (runCut) setRunCut(undefined); return }
    const pauseIfHidden = () => { if (document.hidden) setPlaying(false) }
    document.addEventListener('visibilitychange',pauseIfHidden)
    const epoch = performance.now()
    let id = 0
    const frame = (now: number) => {
      let t = time + Math.max(0, now - epoch) / 1000
      if (t >= end) {
        if (runCut) { setTime(runCut.center); setPlaying(false); setRunCut(undefined); return }
        if (!loop || end <= start) { setTime(end); setPlaying(false); return }
        t = start + (t - start) % (end - start)
      }
      setTime(Math.floor(t * project.fps + 1e-7) / project.fps)
      id = requestAnimationFrame(frame)
    }
    id = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(id)
      document.removeEventListener('visibilitychange',pauseIfHidden)
    }
  }, [playing, start, end, loop, project.fps, runCut])

  function focusJoin(pair?:Junction) {
    setTab('transitions')
    const target = pair ?? closestCut(project,time,selected)
    if (!target) return
    select(null)
    setJoinFrom(target.left.id)
    seek(target.time)
  }
  function replaySpan(from:number,end:number) {
    setSourceId(undefined)
    setRunCut({start:from,end,center:from})
    setTime(from)
    setPlaying(true)
  }
  function replayJoin(pair:Junction) {
    const padding = (pair.effect?.duration ?? .8)/2 + .35
    const start = Math.max(pair.left.start, snapFrame(pair.time-padding,project.fps))
    const end = Math.min(pair.right.start+pair.right.duration, pair.time+padding)
    setRunCut({start, end, center:pair.time})
    setTime(start)
    setPlaying(true)
  }
  function editJoin(pair:Junction, values:TransitionSettings|null, options:{all?:boolean;merge?:boolean}={}) {
    if (pair.locked || pair.hidden) return notify('请先解锁并显示这条轨道')
    const targets = options.all ? junctions(project).pairs.filter(j => !j.locked && !j.hidden) : [pair]
    focusJoin(pair)
    const next = setTransitions(project,targets,values)
    change(next,options.merge ? 'transition-duration-'+pair.left.id : undefined)
    if (options.all) notify('已' + (values ? '应用到 ' : '移除 ') + targets.length + ' 个接缝的转场，可撤销')
  }

  function onRange(edge:'in'|'out'|'clear') {
    if (!duration) return notify('请先添加片段')
    setPlaying(false)
    change(setRange(project,edge,time))
  }
  function switchProject(get: Parameters<typeof switchDoc>[0], copy=false) {
    if (busyRef.current || pending) return
    setModal(null)
    setPlaying(false)
    void switchDoc(get,copy)
  }
  function copyProject() {
    switchProject(() => ({ ...draft,project:{...project,name:(project.name || '未命名项目') + ' 副本'} }),true)
  }

  function edit(values: Partial<Clip>, merge?: string) {
    if (!clip || locked) return
    const patch=recordTransform(clip,values,time,project.fps)
    const p = patchClip(project, clip.id, patch)
    if (patch.keyframes && patch!==values) seek(clip.start+localFrame(clip,time,project.fps))
    change(p, merge && clip.id + merge + (patch.keyframes ? '@'+time : ''))
  }
  function length(seconds: number, speed = clip?.speed) {
    if (!clip || locked || !speed) return
    const a = assets.find(a => a.id === clip.assetId)
    const max = a && a.kind !== 'image' ? (a.duration - clip.offset) / speed : 3600
    const updated = changeLength(project, clip, clamp(seconds, 1 / project.fps, max), speed)
    change(updated, clip.id + 'length')
    const end = clip.start + updated.clips.find(c => c.id === clip.id)!.duration
    if (time >= end && time <= clip.start + clip.duration) seek(end - 1 / project.fps)
  }
  function put(c: Clip, start?: number, trackId?: string) {
    const { project: p, placed } = place(project, c, start, trackId)
    commit({ ...draft, project: p }, placed.id)
    seek(placed.start)
  }
  const addText = (overrides: Partial<Clip>) => put(createClip(project, undefined, {duration:preferences.textSeconds,...overrides}), time)
  const buildClip = (p:Project, asset:Asset) => createClip(p,asset,asset.kind==='image'?{duration:preferences.imageSeconds}:{})
  function addAsset(id: string, start?: number, trackId?: string) {
    if (id.startsWith('example:')) return void addExample(id.slice(8),start,trackId)
    const asset = assets.find(a => a.id === id)
    if (asset) put(buildClip(project, asset), start, trackId)
  }
  function overlay(asset:Asset) {
    const result=addPicture(project,asset,time,preferences.imageSeconds)
    if(!result) return notify('请选择视频或图片')
    commit({...draft,project:result.project},result.placed.id)
    seek(result.placed.start)
    notify(asset.kind==='video'?'已添加画中画，默认静音，可在片段属性中调节音量':'已添加画中画，可拖动或调节大小')
  }
  async function addBackdrop(source:Asset|File|string) {
    if(!clip || locked) return
    const backdropGeneration=generation.current
    const file=typeof source==='string'?await sceneFile(source):source
    const existing=file instanceof File ? assets.find(a=>a.file===file ||
      (!file.lastModified && !a.file.lastModified && a.name===file.name && a.file.size===file.size)) : file
    const a=existing ?? await readAsset(file as File)
    try {
      if (history.current.draft!==draft || generation.current!==backdropGeneration || busyRef.current || !isActiveDocument())
        throw new Error('项目已变化，请重新选择背景')
      const updated=backgroundLayer(project,clip,a)
      commit({project:updated,assets:existing?assets:[...assets,a]},clip.id)
      seek(clip.start+localFrame(clip,time,project.fps))
      notify('背景已添加到下方的独立轨道，可单独编辑或撤销')
    } catch(err) {
      if(!existing) URL.revokeObjectURL(a.url)
      throw err
    }
  }
  function removeAsset(id: string) {
    if (project.clips.some(c => c.assetId === id)) return notify('请先从时间轴移除使用该素材的片段')
    commit({ ...draft, assets: assets.filter(a => a.id !== id) })
  }
  async function importFiles(files: File[], start?: number, trackId?: string) {
    if (busyRef.current || pending || !files.length) return
    if (files.length === 1 && /\.vedit$/i.test(files[0].name)) return requestOpen(files[0])
    setPlaying(false)
    busyRef.current = true
    const token = generation.current
    const results: Asset[] = []
    const errors: string[] = []
    for (const [i, file] of files.entries()) {
      if (token !== generation.current) break
      setBusy('正在导入 ' + (i + 1) + ' / ' + files.length)
      try { results.push(await readAsset(file)) }
      catch (e) { errors.push(file.name + ' · ' + errorText(e)) }
    }
    setBusy('')
    busyRef.current = false
    if (token !== generation.current) {
      results.forEach(a => URL.revokeObjectURL(a.url))
      return
    }
    if (results.length) {
      const current = history.current.draft
      let p = current.project
      let selectedId = history.current.selected
      if (start == null && preferences.append) start = durationOf(p)
      if (start != null) {
        let at = start
        for (const a of results) {
          const result = place(p, buildClip(p, a), at, trackId)
          p = result.project
          if (a === results[0]) selectedId = result.placed.id
          at = result.placed.start + result.placed.duration
        }
        seek(start)
      }
      commit({project: p, assets: [...current.assets, ...results]}, selectedId)
      if ((tab !== 'effects' && tab !== 'filters' && tab !== 'transitions') || start == null)
        setTab(tab==='audio' && results.every(a=>a.kind==='audio')?'audio':'media')
      if (start == null) notify('已导入 ' + results.length + ' 个素材，双击或拖到时间轴开始剪辑')
    }
    if (errors.length) notify(errors[0] + (errors.length > 1 ? ' 等 ' + errors.length + ' 项失败' : ''))
  }
  async function backup() {
    try {
      download(await packDraft(draft), (project.name || '未命名项目') + '.vedit')
      notify('已发起工程下载，请在浏览器中确认文件已保存')
    } catch (err) { notify(errorText(err)) }
  }
  function requestOpen(file:File) {
    switchProject(() => unpackDraft(file))
  }
  const loadExample = () => switchProject(sampleDraft)
  const loadPictureExample = () => switchProject(pictureDraft)
  async function addExample(id:string,at?:number,trackId?:string) {
    const token = generation.current
    try {
      const file = await sceneFile(id)
      if (token !== generation.current) return
      const asset = history.current.draft.assets.find(a => a.name===file.name && !a.file.lastModified && a.file.size===file.size)
      if (asset) addAsset(asset.id,at,trackId)
      else await importFiles([file],at ?? duration,trackId)
    } catch(error) { notify(errorText(error)) }
  }
  function createProject(name:string,width:number,height:number) {
    const d = blank()
    switchProject(() => ({ ...d,project:{ ...d.project, name:name.trim() || '未命名项目', width,height } }))
  }

  function action(a: Action) {
    if (a === 'undo' || a === 'redo') {
      const item = (a === 'undo' ? history.past : history.future).pop()
      if (item) {
        setPlaying(false)
        history.key = undefined
        ;(a === 'undo' ? history.future : history.past).push(history.current)
        sync(item)
        if (time > durationOf(item.draft.project)) seek(durationOf(item.draft.project))
      }
      return
    }
    if (a === 'marker') return change(marker(project, time))
    if (a === 'addTrack') return change(insertTrack(project, 'video').project)
    if (a === 'fit') return
    if (join?.effect && a === 'delete') return editJoin(join,null)
    if (!clip) return notify('请先选中时间轴上的片段')
    if (locked) return notify('请先解锁该轨道')
    if (a==='keyframe') {
      if (clip.kind==='audio') return notify('请选中视频、图片或文字片段')
      const local=localFrame(clip,time,project.fps)
      seek(clip.start+local)
      edit(toggleFrame(clip,local,project.fps))
      return
    }
    if (a === 'extractAudio') {
      if (project.tracks.some(t=>t.id===clip.trackId && t.hidden)) return notify('请先显示轨道，再处理音频')
      const result = extractAudio(project,clip,assets.find(a=>a.id===clip.assetId))
      if (!result) return notify('请选择含有未分离音轨的视频片段')
      commit({ ...draft,project:result.project },result.placed.id)
      setPlaying(false)
      notify('原片段已静音，可单独编辑音频')
    } else if (a === 'delete' || a === 'rippleDelete') {
      const p = removeClip(project,clip,a==='rippleDelete')
      commit({ ...draft, project: p }, null)
      seek(Math.min(time, durationOf(p)))
    } else if (a === 'duplicate') {
      put({ ...clip, id: uid() }, clip.start + clip.duration, clip.trackId)
    } else {
      const result = cut(project, clip, time, a)
      if (!result) return notify('请将播放头移到片段内部')
      setPlaying(false)
      commit({ ...draft, project: result.project }, result.selected)
      if (a === 'trimEnd') seek(time - 1 / project.fps)
    }
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      // A disabled or blurred dialog button can leave focus on the body.
      // Modal keyboard events must never edit the timeline behind it.
      if (!ready || pending || modal || preview || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable=true],dialog'))) return
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && key === 'z') action(e.shiftKey ? 'redo' : 'undo')
      else if (mod && key === 'y') action('redo')
      else if (mod && key === 'd') action('duplicate')
      else if (mod && key === 'c' && clip) { clipboard.current = clip; notify('已复制片段') }
      else if (mod && key === 'v' && clipboard.current) {
        const c = clipboard.current
        if (c.assetId && !assets.some(a => a.id === c.assetId)) return notify('原素材已移除')
        put({ ...c, id: uid() }, time, c.trackId)
      }
      else if (mod && e.shiftKey && key === 'a') action('extractAudio')
      else if (mod && e.shiftKey && key === 's') copyProject()
      else if (mod && key === 's') void backup()
      else if (mod && key === 'i') filePicker.current?.click()
      else if (mod && key === 'e') openModal('export')
      else if (key === 'b') action('split')
      else if (e.altKey && key === 'x') onRange('clear')
      else if (mod || e.altKey) return
      else if (key === 'i' || key === 'o') onRange(key==='i'?'in':'out')
      else if (key === 'l') setLoop(!loop)
      else if (key === ' ' && !(e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible'))) togglePlayback()
      else if (key === 'arrowleft' || key === 'arrowright') seek(time + (key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / project.fps))
      else if (key === 'home') seek(0)
      else if (key === 'end') seek(duration)
      else if (key === 'delete' || key === 'backspace') action(e.shiftKey ? 'rippleDelete' : 'delete')
      else if (key === 'q') action('trimStart')
      else if (key === 'w') action('trimEnd')
      else if (key === 'm') action('marker')
      else if (key === 'k') action('keyframe')
      else if (key === 'escape') select(null)
      else if (key === '?') openModal('shortcuts')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  })
  return { draft, project, assets, selected, clip, locked, duration, time, playing, tab, setTab, toast, notify,
    audition, setTrial,
    join, focusJoin, editJoin, replayJoin, replaySpan, runningTransition:!!runCut && playing,
    source:assets.find(a=>a.id===sourceId),inspectSource,preferences,setPreferences,
    busy:pending?'正在打开项目…':busy, ready, saveStatus, sessionOnly, docId, pending, switchProject, createProject, copyProject, loadExample, addExample,
    loop, toggleLoop:()=>setLoop(!loop), range, onRange, modal, openModal, preview, setPreview, filePicker, projectPicker, importFiles,
    addAsset, addText, overlay, addBackdrop, removeAsset, backup, requestOpen, commitAudio, loadPictureExample,
    change, edit, length, select, seek, togglePlayback, action, currentRevision, acceptPlan, appendCaptions,
    canUndo: !!history.past.length, canRedo: !!history.future.length }
}
