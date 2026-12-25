import { createClip, insertTrack } from './editor.ts'
import { snapFrame, type Project } from './model.ts'
import { textSafeWidth } from './typography-types.ts'

function seconds(timestamp: string) {
  const [h, m, s] = timestamp.replace(',', '.').split(':').map(Number)
  return h * 3600 + m * 60 + s
}
export function captionStyle(p: Project) {
  const fontSize = Math.round(Math.min(p.width,p.height) * .048)
  const wrapWidth = textSafeWidth({x:0,background:true,fontSize,typography:{}},p.width)
  return {isCaption:true, fontSize, y:.36, bold:false, background:true, typography:{wrapWidth}}
}

export function importSrt(p: Project, content: string) {
  const { project, track } = insertTrack(p, 'text')
  const blocks = content.replace(/\r/g, '').trim().split(/\n\s*\n/)
  const captions = blocks.flatMap(block => {
    const match = block.match(/(\d+:\d\d:\d\d[,.]\d+)\s*-->\s*(\d+:\d\d:\d\d[,.]\d+)[^\n]*\n([\s\S]+)/)
    if (!match) return []
    const start = snapFrame(seconds(match[1]), p.fps)
    const end = snapFrame(seconds(match[2]), p.fps)
    if (!(end > start && end < 604800)) return []
    const text = match[3].replace(/<\/?(i|b|u|font)( [^>]*)?>/gi, '').trim()
    if (!text) return []
    return [createClip(p, undefined, { ...captionStyle(p), text, name: text.slice(0,32), trackId: track.id, start, duration: end - start })]
  })
  if (!captions.length) throw new Error('未识别到字幕，请选择 UTF-8 编码的 SRT 文件')
  return { ...project, clips: [...project.clips, ...captions] }
}

function timestamp(t: number) {
  const ms = Math.round(t * 1000)
  const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return [pad(ms / 3600000), pad(ms / 60000 % 60), pad(ms / 1000 % 60)].join(':') + ',' + String(ms % 1000).padStart(3, '0')
}
export function exportSrt(p: Project, captionsOnly = false) {
  return p.clips.filter(c => c.kind === 'text' && (!captionsOnly || c.isCaption) && c.text.trim() && !p.tracks.find(t => t.id === c.trackId)?.hidden)
    .sort((a, b) => a.start - b.start).map((c, i) => [String(i+1), timestamp(c.start) + ' --> ' + timestamp(c.start + c.duration), c.text].join('\n')).join('\n\n')
}
