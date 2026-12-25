import test from 'node:test'
import assert from 'node:assert/strict'
import { blank, createClip } from '../src/editor.ts'
import { addSpeechTrack, timeSpeech } from '../src/speech-timing.ts'
import { pcmBlocks, speechRate } from '../src/speech-audio.ts'

const word = (word,start,end) => ({word,start,end})

test('speech trims and speed are applied exactly once, with no overlapping captions', () => {
  const words = [
    word('剪辑',.2,.6), word('工具',.6,1.3), word('本地',1.8,2.3), word('转写',2.3,2.9),
    word('测试',2.91,3.96), word('越界',4.2,5),
  ]
  const cues = timeSpeech(words,{start:7,duration:2,speed:2,offset:5},30,4)
  assert.deepEqual(cues.map(c => c.text),['剪辑工具','本地转写','测试'])
  assert.equal(cues[0].start,7.1)
  assert.equal(cues[1].start,7.9)
  assert.equal(cues.at(-1).end,9)
  assert.ok(cues.every((c,i)=>c.end>c.start && (!i || cues[i-1].end<=c.start)))
  const slower = timeSpeech([word('时间',.5,1)],{start:1.5,duration:2,speed:.5},30,16)
  assert.deepEqual(slower,[{text:'时间',start:2.5,end:3.5}])
})

test('blank, unknown and corrupt recognition output is ignored and no empty track is created', () => {
  const p = blank().project
  const cues = timeSpeech([word('[unk]',0,.4),word(' ',0,.5),word('bad',NaN,0)],{start:0,duration:1,speed:1},30,16)
  assert.deepEqual(cues,[])
  assert.equal(addSpeechTrack(p,cues),p)
})

test('all recognized captions share a new subtitle track and leave existing text untouched', () => {
  const p = blank().project
  const title = createClip(p,undefined,{text:'保留标题'})
  p.clips.push(title)
  const next = addSpeechTrack(p,[{start:1,end:2,text:'你好'},{start:2,end:4,text:'世界'}])
  assert.equal(p.clips.length,1)
  assert.equal(next.clips[0],title)
  assert.equal(next.tracks.length,p.tracks.length+1)
  assert.ok(next.clips.slice(1).every(c=>c.isCaption && c.trackId===next.tracks[0].id && c.kind==='text'))
})

function packet(timestamp,rate,channels) {
  const samples = channels.map(value => new Float32Array(rate/10).fill(value))
  return {timestamp,buffer:{sampleRate:rate,length:rate/10,numberOfChannels:samples.length,getChannelData:i=>samples[i]}}
}

test('PCM conversion crops, downmixes, preserves gaps and uses bounded chunks at 16 kHz', async () => {
  const input = [packet(4,48000,[.25,.75]),packet(4.6,44100,[.125])]
  const frames = []
  for await (const block of pcmBlocks(input,4.05,.6,new AbortController().signal)) frames.push(block)
  assert.deepEqual(frames.map(b=>b.length),[speechRate/2,speechRate/10])
  assert.equal(frames[0][0],16384)
  assert.equal(frames[0][799],16384)
  assert.equal(frames[0][800],0)
  assert.equal(frames[1][799],0)
  assert.equal(frames[1][800],4096)
  assert.equal(frames[1].at(-1),4096)
})

test('cancelling between blocks stops decoding without advancing the iterator', async () => {
  const controller = new AbortController()
  const blocks = pcmBlocks([packet(.9,16000,[0])],0,1,controller.signal)
  assert.equal((await blocks.next()).value.length,8000)
  controller.abort()
  await assert.rejects(blocks.next(),{name:'AbortError'})
})
