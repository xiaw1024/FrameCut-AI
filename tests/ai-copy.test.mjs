import test from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip, insertTrack } from '../src/editor.ts'
import {
  applyCaptionProofread,
  applyTextRewrite,
  localCaptionChecks,
  parseProofreadReply,
  parseRewriteReply,
  proofreadBatches,
  proofreadPrompt,
  proofreadTargets,
  rewritePrompt,
} from '../src/ai-copy.ts'

function textProject() {
  const draft = blank()
  let p = draft.project
  const t1 = insertTrack(p, 'text')
  p = t1.project
  const title = createClip(p, undefined, {
    id: 'title-1',
    trackId: t1.track.id,
    name: '春季城市记录',
    text: '春季城市记录',
    start: 0,
    duration: 4,
    fontSize: 96,
    color: '#ffcc00',
    x: 0.1,
    y: -0.2,
    typography: { gradient: true, gradientColor: '#3366ff', gradientAngle: 45, strokeWidth: 4, strokeColor: '#000000', animation: 'rise', animationDuration: 0.6 },
  })
  const t2 = insertTrack(p, 'text')
  p = t2.project
  const cap1 = createClip(p, undefined, {
    id: 'cap-1',
    trackId: t2.track.id,
    name: '欢迎使用真序剪辑',
    text: '  欢迎使用真序剪辑，， ',
    start: 0,
    duration: 2,
    isCaption: true,
  })
  const cap2 = createClip(p, undefined, {
    id: 'cap-2',
    trackId: t2.track.id,
    name: '今年增长了30%',
    text: '今年增长了30%',
    start: 1.5,
    duration: 0.35,
    isCaption: true,
  })
  const t3 = insertTrack(p, 'text')
  p = {
    ...t3.project,
    tracks: t3.project.tracks.map(t => (t.id === t3.track.id ? { ...t, locked: true } : t)),
  }
  const lockedCap = createClip(p, undefined, {
    id: 'cap-locked',
    trackId: t3.track.id,
    name: '锁定字幕',
    text: '锁定字幕，，',
    start: 4,
    duration: 2,
    isCaption: true,
  })
  p = { ...p, clips: [title, cap1, cap2, lockedCap] }
  return { ...draft, project: p }
}

test('Text rewrite prompt, JSON parsing and style-preserving single-clip replacement', () => {
  const prompt = rewritePrompt('这是一段比较长的测试标题文案', '精简到 12 字内')
  assert.ok(prompt.includes('这是一段比较长的测试标题文案'))
  assert.throws(() => rewritePrompt('   ', '精简'), /为空/)
  assert.throws(() => rewritePrompt('标题', '   '), /要求/)

  const candidates = parseRewriteReply(
    '```json\n{"candidates":[{"text":"这是一段比较长的测试标题文案","reason":"未改动"},{"text":"简短标题","reason":"更紧凑"},{"text":"简短标题","reason":"重复"},{"text":"精炼主标题","reason":"突出重点"},{"text":"第三条","reason":"换角度"},{"text":"第四条被截断","reason":"超额"}]}\n```',
    '这是一段比较长的测试标题文案',
  )
  assert.deepEqual(candidates.map(c => c.text), ['简短标题', '精炼主标题', '第三条'])
  assert.throws(() => parseRewriteReply('只是普通文字', '原标题'), /JSON/)
  assert.throws(() => parseRewriteReply('{"candidates":[{"text":"原标题"}]}', '原标题'), /有效改写/)

  const draft = textProject()
  const beforeTitle = draft.project.clips.find(c => c.id === 'title-1')
  const updated = applyTextRewrite(draft.project, 'title-1', '春日城记')
  const afterTitle = updated.clips.find(c => c.id === 'title-1')
  assert.equal(afterTitle.text, '春日城记')
  assert.equal(afterTitle.name, '春日城记')
  // All timing, positioning and typography stay identical.
  assert.deepEqual({ ...afterTitle, text: beforeTitle.text, name: beforeTitle.name }, beforeTitle)
  assert.equal(updated.clips.find(c => c.id === 'cap-1'), draft.project.clips.find(c => c.id === 'cap-1'))
  assert.throws(() => applyTextRewrite(draft.project, 'cap-locked', '新字'), /锁定/)
  assert.throws(() => applyTextRewrite(draft.project, 'missing', '新字'), /不存在/)
})

test('Local caption checks detect overlap, short duration, fast speed, numbers and formatting with lock awareness', () => {
  const draft = textProject()
  const issues = localCaptionChecks(draft, false)
  assert.ok(issues.some(i => i.clipId === 'cap-2' && i.kind === '重叠'))
  assert.ok(issues.some(i => i.clipId === 'cap-2' && i.kind === '过短'))
  assert.ok(issues.some(i => i.clipId === 'cap-2' && i.kind === '语速'))
  assert.ok(issues.some(i => i.clipId === 'cap-2' && i.kind === '核听'))
  const fmtUnlocked = issues.find(i => i.clipId === 'cap-1' && i.kind === '格式')
  assert.equal(fmtUnlocked?.quickFix, '欢迎使用真序剪辑，')
  const fmtLocked = issues.find(i => i.clipId === 'cap-locked' && i.kind === '格式')
  assert.equal(fmtLocked?.quickFix, undefined)
  // Titles are excluded when marked captions exist and includeTitles is false.
  assert.ok(!issues.some(i => i.clipId === 'title-1'))
  // With titles included, a title on screen at the same time is not a caption overlap.
  const withTitles = localCaptionChecks(draft, true)
  assert.ok(!withTitles.some(i => i.clipId === 'cap-1' && i.kind === '重叠'))
  assert.ok(!withTitles.some(i => i.clipId === 'title-1' && i.kind === '重叠'))
  assert.ok(withTitles.some(i => i.clipId === 'cap-2' && i.kind === '重叠'))
})

test('Caption AI proofread enforces scope boundaries, flags sensitive facts and applies selected batch atomically', () => {
  const draft = textProject()
  const targets = proofreadTargets(draft.project, false)
  assert.deepEqual(targets.map(c => c.id), ['cap-1', 'cap-2'])

  const req = proofreadPrompt(targets, { glossary: '帧序', limit: 16000 })
  assert.equal(req.skipped, 0)
  assert.deepEqual(req.items.map(i => i.id), ['c1', 'c2'])
  assert.ok(!req.prompt.includes('cap-1'))
  assert.ok(!req.prompt.includes('锁定字幕'))

  // Out-of-scope IDs must be rejected.
  assert.throws(
    () => parseProofreadReply('{"items":[{"id":"c99","suggested":"越界修改","reason":"测试"}]}', req.items),
    /授权范围外/,
  )

  const parsed = parseProofreadReply(
    JSON.stringify({
      items: [
        { id: 'c1', suggested: '欢迎使用帧序剪辑。', reason: '错别字与标点', risk: false },
        { id: 'c2', suggested: '今年增长了35%', reason: '数字变更', risk: false },
      ],
    }),
    req.items,
  )
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].needsVerify, false)
  assert.equal(parsed[0].defaultChecked, true)
  // Even if model says risk:false, local rule catches numbers and unchecks by default.
  assert.equal(parsed[1].needsVerify, true)
  assert.equal(parsed[1].defaultChecked, false)

  // Atomic batch apply preserves timing and rejects locked targets.
  const applied = applyCaptionProofread(draft.project, [
    { clipId: 'cap-1', text: '欢迎使用帧序剪辑。' },
    { clipId: 'cap-locked', text: '不该被改' },
  ])
  assert.equal(applied.count, 1)
  assert.equal(applied.skipped, 1)
  assert.equal(applied.project.clips.find(c => c.id === 'cap-1').text, '欢迎使用帧序剪辑。')
  assert.equal(applied.project.clips.find(c => c.id === 'cap-1').start, 0)
  assert.equal(applied.project.clips.find(c => c.id === 'cap-locked').text, '锁定字幕，，')
})

test('proofreadBatches splits 80 captions into bounded 20-item batches without truncation', () => {
  const draft = blank()
  let p = draft.project
  const ins = insertTrack(p, 'text')
  p = ins.project
  const clips = Array.from({ length: 80 }, (_, i) => createClip(p, undefined, {
    id: 'cap-' + (i + 1),
    trackId: ins.track.id,
    text: `第${i + 1}条测试字幕内容`,
    start: i * 1.5,
    duration: 1.2,
    isCaption: true,
  }))
  const batches = proofreadBatches(clips, { glossary: '帧序', batchSize: 20 })
  assert.equal(batches.length, 4)
  assert.deepEqual(batches.map(b => [b.index, b.total, b.from, b.to, b.items.length]), [
    [1, 4, 1, 20, 20],
    [2, 4, 21, 40, 20],
    [3, 4, 41, 60, 20],
    [4, 4, 61, 80, 20],
  ])
  assert.equal(batches[3].items[0].id, 'c1')
  assert.equal(batches[3].items[0].clipId, 'cap-61')
  assert.ok(batches.every(b => b.prompt.length < 4000))
})
