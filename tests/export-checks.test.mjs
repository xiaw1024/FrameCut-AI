import test from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip, insertTrack } from '../src/editor.ts'
import { checks } from '../src/ai-checks.ts'
import { sourceResolution } from '../src/export-window.ts'

test('Source resolution uses the largest visible video in the export range, and photos only without video', () => {
  const draft = blank()
  let p = draft.project
  const videoTrack = p.tracks.find(t => t.kind === 'video')
  const hidden = insertTrack(p, 'video')
  p = { ...hidden.project, tracks: hidden.project.tracks.map(t => t.id === hidden.track.id ? { ...t, hidden: true } : t) }
  const hd = { id: 'hd', name: 'hd.mp4', kind: 'video', url: 'blob:hd', duration: 30, width: 1920, height: 1080 }
  const vertical = { id: 'v', name: 'v.mp4', kind: 'video', url: 'blob:v', duration: 30, width: 1440, height: 2560 }
  const uhd = { id: 'uhd', name: 'uhd.mp4', kind: 'video', url: 'blob:uhd', duration: 30, width: 3840, height: 2160 }
  const photo = { id: 'photo', name: 'p.jpg', kind: 'image', url: 'blob:p', duration: 5, width: 6000, height: 4000 }
  const clips = [
    createClip(p, hd, { id: 'c-hd', trackId: videoTrack.id, start: 0, duration: 10 }),
    createClip(p, vertical, { id: 'c-v', trackId: videoTrack.id, start: 10, duration: 10 }),
    createClip(p, uhd, { id: 'c-uhd', trackId: hidden.track.id, start: 0, duration: 20 }),
    createClip(p, photo, { id: 'c-photo', trackId: videoTrack.id, start: 20, duration: 5 }),
  ]
  const d = { assets: [hd, vertical, uhd, photo], project: { ...p, clips } }
  // A hidden 4K layer does not count; the vertical 1440 × 2560 video wins on short edge.
  assert.deepEqual(sourceResolution(d, 0, 25), { width: 1440, height: 2560, kind: 'video' })
  assert.deepEqual(sourceResolution(d, 0, 10), { width: 1920, height: 1080, kind: 'video' })
  // A photo-only range reports the photo as the source.
  assert.deepEqual(sourceResolution(d, 20, 25), { width: 6000, height: 4000, kind: 'image' })
  assert.equal(sourceResolution({ ...d, project: { ...p, clips: [] } }, 0, 25), undefined)
})

function rangedDraft() {
  const draft = blank()
  let p = draft.project
  const videoTrack = p.tracks.find(t => t.kind === 'video')
  const audioTrack = p.tracks.find(t => t.kind === 'audio')
  const textInsert = insertTrack(p, 'text')
  p = textInsert.project

  const vAsset = { id: 'a-v', name: 'v.mp4', kind: 'video', url: 'blob:v', duration: 30, width: 1920, height: 1080, hasAudio: false }
  const aAsset = { id: 'a-a', name: 'a.wav', kind: 'audio', url: 'blob:a', duration: 6, width: 0, height: 0, hasAudio: true }

  // Visual 0..7, gap 7..9, visual 9..20
  const v1 = createClip(p, vAsset, { id: 'v1', trackId: videoTrack.id, start: 0, duration: 7 })
  const v2 = createClip(p, vAsset, { id: 'v2', trackId: videoTrack.id, start: 9, duration: 11 })
  // Audio only in 0..6
  const a1 = createClip(p, aAsset, { id: 'a1', trackId: audioTrack.id, start: 0, duration: 6, volume: 1 })
  // Caption completely before 10..20 (overlapping pair at 7.5..8.5)
  const early1 = createClip(p, undefined, { id: 'c-early-1', trackId: textInsert.track.id, text: '前期字幕一', start: 7.5, duration: 1, isCaption: true })
  const early2 = createClip(p, undefined, { id: 'c-early-2', trackId: textInsert.track.id, text: '前期字幕二', start: 8.0, duration: 1, isCaption: true })
  // Cross-boundary caption 9.0..10.3 (only 0.3s visible inside 10..20!)
  const cross = createClip(p, undefined, { id: 'c-cross', trackId: textInsert.track.id, text: '跨边界的六字', start: 9.0, duration: 1.3, isCaption: true })
  // Clean caption inside 12..15
  const mid = createClip(p, undefined, { id: 'c-mid', trackId: textInsert.track.id, text: '正常字幕内容', start: 12, duration: 3, isCaption: true })

  return {
    assets: [vAsset, aAsset],
    project: { ...p, clips: [v1, v2, a1, early1, early2, cross, mid] },
  }
}

test('Range-scoped export checks isolate out-of-range gaps/captions and inspect cross-boundary overlap', () => {
  const draft = rangedDraft()

  // Exporting 10..20: gap at 7..9 and early overlap at 8 must NOT appear.
  const sub = checks(draft, '', undefined, { start: 10, end: 20 })
  assert.ok(!sub.some(i => i.kind === '画面'), 'visual gap outside 10..20 should not be reported')
  assert.ok(!sub.some(i => i.clipId === 'c-early-1' || i.clipId === 'c-early-2'))
  // Audio is only in 0..6, so 10..20 reports info-level silent notice.
  const audioNotice = sub.find(i => i.kind === '声音')
  assert.equal(audioNotice?.severity, 'info')
  assert.equal(audioNotice?.time, 10)
  // Cross-boundary caption 9.0..10.3 shows only 0.3s inside 10..20 -> reported as cut by the range,
  // not as a caption that is too short or too fast on its own.
  assert.ok(sub.some(i => i.clipId === 'c-cross' && i.severity === 'warn' && i.time === 10 && i.detail.includes('导出区间截断')))
  assert.ok(!sub.some(i => i.clipId === 'c-cross' && (i.detail.includes('停留仅') || i.detail.includes('每秒超过'))))

  // Exporting 0..6: continuous video + audio present -> zero issues!
  const clean = checks(draft, '', undefined, { start: 0, end: 6 })
  assert.deepEqual(clean, [])

  // Full timeline check still catches the gap at 7..9 and early caption overlap at 8.
  const full = checks(draft, '')
  assert.ok(full.some(i => i.kind === '画面' && i.time === 7 && i.severity === 'warn'))
  assert.ok(full.some(i => i.clipId === 'c-early-2' && i.detail.includes('重叠')))
  assert.ok(!full.some(i => i.kind === '声音'))
})

test('Captions fully inside the export range keep the short-stay and reading-speed warnings', () => {
  const draft = blank()
  let p = draft.project
  const textInsert = insertTrack(p, 'text')
  p = textInsert.project
  const short = createClip(p, undefined, { id: 'c-short', trackId: textInsert.track.id, text: '短', start: 1, duration: 0.3, isCaption: true })
  const fast = createClip(p, undefined, { id: 'c-fast', trackId: textInsert.track.id, text: '这是一条在两秒内需要读完的非常非常长的字幕文本内容', start: 2, duration: 2, isCaption: true })
  const issues = checks({ ...draft, project: { ...p, clips: [short, fast] } }, '', undefined, { start: 0, end: 5 })
  assert.ok(issues.some(i => i.clipId === 'c-short' && i.detail.includes('停留仅 0.30 秒')))
  assert.ok(!issues.some(i => i.detail.includes('导出区间截断')))
  assert.ok(issues.some(i => i.clipId === 'c-fast' && i.detail.includes('每秒超过')))
})
