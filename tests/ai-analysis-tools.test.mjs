import {test} from 'node:test'
import assert from 'node:assert/strict'
import {blank,createClip} from '../src/editor.ts'
import {parseAnalysis,runAnalysis} from '../src/ai-analysis-tools.ts'

function fixture(){
  const d=blank()
  const asset={name:'secret」.jpg',id:'source',width:640,height:360,kind:'image',file:new File(['pixels'],'secret.jpg'),
    url:'https://invalid.example/secret.jpg',duration:3}
  d.assets.push(asset)
  d.project.clips.push(createClip(d.project,asset,{trackId:d.project.tracks[0].id}))
  return d
}
const run=(d,query,cb=()=>{},signal=new AbortController().signal)=>runAnalysis(d,parseAnalysis(query),signal,cb)

test('Analysis shortcuts require complete commands and never accept extra authority or clip scope',async()=>{
  for(const [input,action] of [
    ['分析画面','scan'],['请帮我自动调色！','light'],['生成跟随人物的竖屏版本','portrait'],
    ['帮我标记疑似黑帧','black'],['检查 MP4 编码','preflight'],
  ])assert.deepEqual(parseAnalysis(input),{op:'analyze',action})
  for(const input of ['自动调色怎么样？','不要自动调色','分析画面并发送到网络','给第1个镜头自动调色','如何标记黑帧','帮我检查MP4编码并导出'])
    assert.equal(parseAnalysis(input),undefined,input)
  for(const action of [
    {op:'analyze',action:'light',external:true},{op:'analyze',action:'light',clip:1},
    {op:'analyze',action:'__proto__'},{op:'exec',action:'portrait'},null,
  ])await assert.rejects(runAnalysis(fixture(),action,new AbortController().signal,()=>{}),/检查操作名称/)
  assert.match((await run(blank(),'分析画面')).answer,/先添加素材/)
})

test('Actual MP4 preflight respects the export window, with named file errors redacted from chat',async()=>{
  const d=fixture()
  d.project.range={start:1,end:2}
  const result=await run(d,'预检MP4编码')
  assert.match(result.answer,/入点和出点.*MP4.*1920 × 1080/)
  assert.equal(result.draft,undefined)
  d.assets=[]
  const missing=await run(d,'检查编码')
  assert.match(missing.answer,/缺失/)
  assert.doesNotMatch(missing.answer,/secret|\.jpg/)
})

test('Source sampling works from File only and returns reversible drafts for light and black markers',async t=>{
  // Use a minimal synthetic decoder. The real sampling, adjustment and
  // marker engines still run, including object URL cleanup and cancellation.
  const restored=new Map()
  const set=(key,value)=>{restored.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true})}
  t.after(()=>{for(const [k,v] of restored)if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k]})
  let data,seen=0,disposed=0
  class FakeImage extends EventTarget {
    set src(url){
      assert.match(url,/^blob:/)
      seen++
      queueMicrotask(()=>this.dispatchEvent(new Event('load')))
    }
    removeAttribute(name){assert.equal(name,'src');disposed++}
  }
  set('HTMLVideoElement',class {})
  set('Image',FakeImage)
  set('window',{setTimeout})
  set('document',{createElement:tag=>{
    assert.equal(tag,'canvas')
    return {
      getContext:()=>({drawImage(){},clearRect(){},getImageData:()=>({data})}),
      toDataURL:()=> 'data:image/jpeg;base64,secret',
    }
  }})
  const d=fixture(),before=JSON.stringify(d),events=[]
  data=new Uint8ClampedArray([20,20,20,255,60,60,60,255])
  const scan=await run(d,'分析画面',s=>events.push(s))
  assert.match(scan.answer,/偏暗 1 帧/)
  assert.equal(scan.draft,undefined)
  assert.ok(events.some(s=>s.includes('1 / 1')))
  const light=await run(d,'自动调色')
  assert.ok(light.draft.project.clips[0].brightness>1)
  assert.doesNotMatch(JSON.stringify([events,scan,light.answer,light.details]),/secret|\.jpg|data:image/)
  data=new Uint8ClampedArray([0,0,0,255])
  const black=await run(d,'标记黑帧')
  assert.deepEqual(black.draft.project.markers,[0])
  const again=await run(black.draft,'标记黑帧')
  assert.equal(again.draft,undefined)
  assert.match(again.answer,/没有发现/)
  assert.equal((await run(d,'自动调色')).draft,undefined)
  const unavailable=await run(d,'生成人物跟随竖版')
  assert.match(unavailable.answer,/未更改画幅/)
  assert.equal(unavailable.draft,undefined)
  const controller=new AbortController()
  await assert.rejects(run(d,'自动调色',s=>{if(s.includes('1 / 1'))controller.abort()},controller.signal),{name:'AbortError'})
  await assert.rejects(run(d,'检查编码',()=>assert.fail('cancelled'),controller.signal),{name:'AbortError'})
  assert.equal(JSON.stringify(d),before)
  assert.ok(seen>=7)
  assert.equal(seen,disposed)
})
