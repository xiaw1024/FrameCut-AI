import { createClip, insertTrack } from './editor.ts'
import type { Clip, Project } from './model.ts'
import { captionStyle } from './subtitles.ts'

export type Word = { word:string; start:number; end:number; conf?:number }
export type Cue = { text:string; start:number; end:number }

function append(text:string, word:string) {
  return text + (/[a-z0-9]$/i.test(text) && /^[a-z0-9]/i.test(word) ? ' ' : '') + word
}

// Input word timestamps start at the first decoded sample *after* trimming.
// Recognition runs at the source rate. Apply playback speed only once here.
export function timeSpeech(words:Word[], clip: Pick<Clip,'start'|'duration'|'speed'>, fps:number, limit:number) {
  const endFrame = Math.round((clip.start+clip.duration)*fps)
  const sourceLength = clip.duration*clip.speed
  const frame = (seconds:number) => Math.round((clip.start+seconds/clip.speed)*fps)
  const cues: Cue[] = []
  let start = 0, end = 0, text = ''
  function flush() {
    if (!text) return
    const first = Math.max(Math.round(clip.start*fps),frame(start))
    const last = Math.min(endFrame,Math.max(first+1,frame(end)+Math.round(.1*fps)))
    const prev = cues.at(-1)
    if (first >= endFrame || (prev && first <= Math.round(prev.start*fps))) {
      if (prev) prev.text = append(prev.text,text)
    } else {
      if (prev) prev.end = Math.min(prev.end,first/fps)
      cues.push({text,start:first/fps,end:last/fps})
    }
    text = ''
  }
  for (const item of words) {
    const token = item.word.trim()
    if (!token || token === '[unk]' || !Number.isFinite(item.start) || !Number.isFinite(item.end) ||
        item.end <= item.start || item.end <= 0 || item.start >= sourceLength) continue
    const gap = item.start - end
    if (text && (gap >= .35 || (gap >= .2 && text.length >= limit*.55) ||
      append(text,token).length > limit || (item.end-start)/clip.speed > 5.5)) flush()
    if (!text) start = Math.max(0,item.start)
    end = Math.min(sourceLength,item.end)
    text = append(text,token)
    if (/[。？！?!]$/.test(token)) flush()
  }
  flush()
  return cues
}

// Commit once after every requested clip succeeds. Empty speech, cancellation
// and decoder errors never leave an empty track or a partially edited project.
export function addSpeechTrack(project:Project, cues:Cue[]) {
  if (!cues.length) return project
  const added = insertTrack(project,'text')
  const style = captionStyle(project)
  const clips = cues.map(cue => createClip(project,undefined,{
    ...style,trackId:added.track.id,start:cue.start,duration:cue.end-cue.start,
    name:cue.text.slice(0,32),text:cue.text,
  }))
  return {...added.project,clips:[...project.clips,...clips]}
}
