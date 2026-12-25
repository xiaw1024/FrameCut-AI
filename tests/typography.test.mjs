import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawStyledText, isValidTextStyle, measureStyledText, reflowText, scaleTextPatch,
  templatePatch, textAnimations, textPhase, textTemplates } from '../src/typography.ts'
import { graphemes, textLayout } from '../src/typography-layout.ts'

// Deterministic, monospaced metrics so line breaking can run without OS fonts.
const surface = () => ({
  glyphs: [], globalAlpha:1, save() {}, restore() {},
  measureText: text => ({width:graphemes(text).length * 10}),
  fillText(text, x, y) { this.glyphs.push([text,x,y]) },
})
const clip = {
  fontSize:10, fontFamily:'Microsoft YaHei', bold:true, color:'#ffffff', align:'center',
  background:false, shadow:false, text:'山海之间\n回家',
}

test('switching aspect ratios reflows templates while preserving manual breaks and columns', () => {
  const wide={width:1920,height:1080}, vertical={width:1080,height:1920}
  for (const item of textTemplates) {
    const original = templatePatch(item,wide)
    const portrait = reflowText(original,wide,vertical)
    assert.deepEqual(portrait,templatePatch(item,vertical))
    assert.deepEqual(reflowText(portrait,vertical,wide),original)
    for (const wrapWidth of [0,333]) {
      assert.equal(reflowText({...original,typography:{wrapWidth}},wide,vertical).typography.wrapWidth,wrapWidth)
    }
  }
})

test('original text dimensions and explicit line breaks are preserved with no style', () => {
  const ctx = surface()
  const old = { ...clip, background:true }
  assert.deepEqual(measureStyledText(ctx, old), {width:46.4,height:28})
  assert.deepEqual(measureStyledText(ctx, clip), {width:41.2,height:26})
  drawStyledText(ctx, clip)
  assert.deepEqual(ctx.glyphs, [['山海之间',-20,-6.5],['回家',-10,6.5]])
})

test('wrap Chinese punctuation, Latin words, hard line breaks and complete grapheme clusters', () => {
  const ctx = surface()
  const lines = (text, n) => textLayout(ctx,{...clip,text,typography:{wrapWidth:n*10}}).lines.map(row => row.text)
  assert.deepEqual(lines('这是风景，好美！',4), ['这是风','景，好','美！'])
  assert.deepEqual(lines('日记《旅行记》',3), ['日记','《旅行','记》'])
  assert.deepEqual(lines('安静的清晨',4), ['安静的','清晨'])
  assert.deepEqual(lines('New York 城市',6), ['New','York','城市'])
  assert.deepEqual(lines('中\r\n\r\n文',5), ['中','','文'])
  assert.deepEqual(lines('中👩‍👩‍👧‍👦🇨🇳e\u0301👍🏽',2), ['中👩‍👩‍👧‍👦','🇨🇳e\u0301','👍🏽'])
})

test('letter spacing and alignment use the shared plate bounds including stroke and padding', () => {
  const ctx = surface()
  const sample = {...clip,align:'right',background:true,
    typography:{letterSpacing:2, lineHeight:1.5,strokeWidth:2,paddingX:5,paddingY:3}}
  assert.deepEqual(measureStyledText(ctx,sample),{width:60,height:40})
  const [long, short] = textLayout(ctx, sample).lines
  assert.equal(long.x + long.width,short.x + short.width)
  sample.align='left'
  const [a,b] = textLayout(ctx,sample).lines
  assert.equal(a.x,b.x)
})

test('a typewriter marks whole characters and seeks to identical glyph coordinates after a split', () => {
  const sample = {...clip,text:'中👩‍👩‍👧‍👦e\u0301好',typography:{animation:'typewriter',animationDuration:2}}
  const render = (t, textOffset=0) => {
    const ctx=surface()
    drawStyledText(ctx,{...sample,textOffset},t)
    return ctx.glyphs
  }
  const full=render(2)
  assert.equal(full.length,4)
  assert.deepEqual(render(1),full.slice(0,2))
  assert.deepEqual(render(.25,.75),render(1))
  assert.deepEqual(render(0),[])
  assert.deepEqual(render(5),full)
  assert.deepEqual(render(.1),full.slice(0,1))
})

test('animations derive their phase only from local seconds and cycle time', () => {
  assert.equal(new Set(textAnimations.map(t => t.id)).size,textAnimations.length)
  for (const {id,loop} of textAnimations) {
    const style={animation:id,animationDuration:2}
    assert.ok(isValidTextStyle(style))
    assert.equal(textPhase(style,5),loop ? .5 : 1)
    assert.equal(textPhase(style,.5),id==='none' ? 1 : .25)
  }
})

test('templates have distinct searchable metadata and scale to project pixels without shared mutations', () => {
  const ids=new Set(), names=new Set(), styles=new Set()
  for (const item of textTemplates) {
    assert.ok(item.sample && item.tags && item.category)
    ids.add(item.id)
    names.add(item.name)
    styles.add(JSON.stringify(item.style))
    const snapshot=structuredClone(item.style)
    for (const project of [{width:1080,height:1920},{width:3840,height:2160},{width:1280,height:720}]) {
      const patch=templatePatch(item,project)
      assert.ok(isValidTextStyle(patch.typography),item.id)
      assert.ok(patch.typography.wrapWidth>0 && patch.typography.wrapWidth<=project.width)
      assert.equal(patch.fontSize,Math.round(item.style.fontSize*Math.min(project.width,project.height)/1080))
      assert.equal(patch.typography.animationDuration,item.style.typography.animationDuration)
      assert.equal(patch.text,undefined)
      assert.equal(patch.name,undefined)
    }
    assert.deepEqual(item.style,snapshot)
  }
  assert.ok(textTemplates.length>=56)
  for (const set of [ids,names,styles]) assert.equal(set.size,textTemplates.length)
  assert.equal(textTemplates.filter(t => t.featured).length,12)
  const input={...textTemplates[0].style,typography:{strokeWidth:3,lineHeight:1.2,shadowX:-5,gradientAngle:45}}
  assert.deepEqual(scaleTextPatch(input,2).typography,{strokeWidth:6,lineHeight:1.2,shadowX:-10,gradientAngle:45})
})

test('malformed or untrusted text styles are rejected', () => {
  for (const invalid of [null,1,[],{strokeWidth:-1},{gradient:'yes'},{shadowBlur:Infinity},
    {shadowOpacity:1.1},{lineHeight:NaN},{animation:'fade'},{animationDuration:0},{wrapWidth:32769},
    {strokeColor:'url(test)'},{unknown:true},JSON.parse('{"__proto__":{}}')]) {
    assert.equal(isValidTextStyle(invalid),false)
  }
  assert.ok(isValidTextStyle({}))
  assert.ok(isValidTextStyle({gradient:true,gradientColor:'#FFF',animation:'wave',shadowX:-7,glowColor:'#aa00ffff'}))
})
