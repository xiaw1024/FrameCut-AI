import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Loudness, NoiseReduction, PeakLimiter, ceiling, levelGain, rate, wavHeader } from '../src/audio-enhance-dsp.ts'
import { enhancementJob } from '../src/audio-enhance-job.ts'
import { applyEnhancedAudio } from '../src/audio-enhance-edit.ts'
import { blank, createClip } from '../src/editor.ts'

const near = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' vs ' + expected)

test('K-weighted metering adds stereo channel energy and gates silence', () => {
  const one = new Loudness(), two = new Loudness(), silence = new Loudness()
  one.add([Float32Array.of(1),Float32Array.of(0)])
  two.add([Float32Array.of(1),Float32Array.of(1)])
  near(one.integrated(),-.691 + 20*Math.log10(1.53512485958697))
  near(two.integrated() - one.integrated(),10*Math.log10(2))
  silence.add([new Float32Array(rate),new Float32Array(rate)])
  assert.equal(silence.integrated(),null)
  assert.equal(silence.peak,0)
  assert.equal(levelGain(null,-16),1)
  assert.equal(levelGain(-30,null),1)
  near(levelGain(-30,-16),10**(14/20))
  near(levelGain(-65,-14),10**(24/20))
})

test('the loudness meter is independent of decode boundaries and ignores trailing digital silence', () => {
  // Sparse calibration values, never encoded or played.
  const input = new Float32Array(rate)
  input[37] = .9
  input[16023] = -.4
  input[29789] = .37
  const whole = new Loudness(), partial = new Loudness()
  whole.add([input,input])
  for (let i=0; i<input.length; i+=1493) {
    const data = input.subarray(i,i+1493)
    partial.add([data,data])
  }
  assert.ok(Number.isFinite(whole.integrated()))
  near(partial.integrated(),whole.integrated())
  whole.add([new Float32Array(rate*2),new Float32Array(rate*2)])
  near(whole.integrated(),partial.integrated())
})

test('the linked limiter prevents sample clipping without disturbing channel balance', () => {
  const l = Float32Array.of(1,-.9,.1,0), r = Float32Array.of(.5,-.45,.05,0)
  const limiter = new PeakLimiter()
  limiter.process([l,r],5)
  assert.equal(limiter.limited,true)
  near(l[0],ceiling)
  l.forEach((v,i) => {
    assert.ok(Math.abs(v) <= ceiling+1e-6)
    near(v/2,r[i])
  })
})

test('noise reduction attenuates a sustained small offset and its zero setting is bit exact', () => {
  const fixed = new Float32Array(rate/2).fill(.001)
  const run = (strength) => {
    const input = [fixed.slice(),fixed.slice()]
    new NoiseReduction().process(input,strength)
    assert.deepEqual(input[0],input[1])
    return input[0]
  }
  assert.deepEqual(run(0),fixed)
  const moderate = run(40).at(-1), strong = run(90).at(-1)
  assert.ok(strong > 0 && strong < moderate && moderate < fixed[0] * .5)
})

test('the two-pass job covers the exact sample span without fabricating sound on silent inputs', async () => {
  const frames = 12031
  const job = enhancementJob({options:{strength:65,target:-16},frames,previewStart:100})
  for (const n of [314,11111,606]) job.add([new Float32Array(n),new Float32Array(n)])
  const updates = []
  const out = await job.finish(n => updates.push(n))
  assert.equal(updates.at(-1),1)
  assert.equal(out.input,null)
  assert.equal(out.output,null)
  assert.ok(out.peaks.every(v => v===0))
  for (const file of [out.wav,out.original,out.preview]) {
    const bytes = await file.arrayBuffer()
    const header = new DataView(bytes)
    assert.equal(header.getUint16(22,true),2)
    assert.equal(header.getUint32(24,true),rate)
    assert.equal(header.getUint32(40,true),frames*4)
    assert.equal(bytes.byteLength,44+frames*4)
    assert.ok(new Uint8Array(bytes,44).every(v=>v===0))
  }
  assert.throws(() => wavHeader(2**30),/WAV/)
})

const original = {id:'a1',kind:'audio',name:'source',duration:10}
const enhanced = {id:'a2',kind:'audio',name:'enhanced.wav',duration:3}
const selection = {start:2,duration:3,volume:.63,fadeIn:.2,fadeOut:.5,speed:2,offset:1}

test('applying a rendered cut resets baked speed and offset but preserves the editable mix', () => {
  const draft = blank()
  const clip = createClip(draft.project,original,{...selection,trackId:draft.project.tracks[1].id})
  draft.assets.push(original)
  draft.project.clips.push(clip)
  const result = applyEnhancedAudio(draft,clip,enhanced)
  assert.deepEqual(result.draft.assets,[original,enhanced])
  assert.equal(result.id,clip.id)
  assert.deepEqual(result.draft.project.clips,[{...clip,offset:0,speed:1,name:enhanced.name,assetId:enhanced.id}])
  assert.equal(draft.project.clips[0].speed,2)
  assert.equal(draft.assets.length,1)
})

test('enhancing video separates a synchronized track without overwriting occupied or locked tracks', () => {
  const draft = blank()
  const video = {...original,kind:'video'}
  const source = createClip(draft.project,video,{...selection,trackId:draft.project.tracks[0].id})
  const other = createClip(draft.project,original,{start:1,trackId:draft.project.tracks[1].id})
  draft.assets.push(video,original)
  draft.project.clips.push(source,other)
  const result = applyEnhancedAudio(draft,source,enhanced)
  const [muted,same,audio] = result.draft.project.clips
  assert.equal(muted.volume,0)
  assert.equal(muted.audioDetached,true)
  assert.equal(same,other)
  assert.equal(result.id,audio.id)
  assert.notEqual(audio.trackId,other.trackId)
  assert.equal(audio.assetId,enhanced.id)
  for (const key of ['start','duration','volume','fadeIn','fadeOut']) assert.equal(audio[key],source[key])
  assert.equal(source.audioDetached,undefined)
  assert.equal(draft.project.tracks.length,2)
  draft.project.tracks[0].locked=true
  assert.throws(()=>applyEnhancedAudio(draft,source,enhanced),/锁定/)
})

test('hidden video requires revealing the track before enhancement and hidden audio is never reused', () => {
  const draft=blank(), p=draft.project
  const [video,audio]=p.tracks
  const asset={...original,kind:'video'}
  const source=createClip(p,asset,{...selection,trackId:video.id})
  draft.assets.push(asset)
  p.clips.push(source)
  video.hidden=audio.hidden=true
  assert.throws(()=>applyEnhancedAudio(draft,source,enhanced),/请先显示轨道/)
  assert.equal(source.audioDetached,undefined)
  assert.equal(p.tracks.length,2)
  video.hidden=false
  const {draft:next}=applyEnhancedAudio(draft,source,enhanced)
  const destination=next.project.tracks.find(t=>t.id===next.project.clips[1].trackId)
  assert.notEqual(destination.id,audio.id)
  assert.equal(destination.hidden,false)
  assert.equal(destination.muted,false)
  assert.equal(audio.hidden,true)
})
