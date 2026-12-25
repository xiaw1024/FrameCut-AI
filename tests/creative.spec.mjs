import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const click = (page,name) => button(page,name).click()
const screen = page => page.getByLabel('视频预览',{exact:true})
const go = async(page,time) => {
  await click(page,'跳转至时间码')
  const input = page.getByLabel('输入时间码',{exact:true})
  await input.fill(String(time))
  await input.press('Enter')
  await expect(page.locator('.viewer-loading')).toHaveCount(0)
}
const download = async(page,name,file)=>{
  const result=page.waitForEvent('download',{timeout:30000})
  await click(page,name)
  await (await result).saveAs(file)
}
async function setNumber(page,label,value){
  const input=page.getByLabel(label+'数值',{exact:true})
  await input.fill(String(value))
  await input.press('Enter')
}
const pixel=page=>screen(page).evaluate(c=>[...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data])
function color(path,value){
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color='+value+':s=480x270:d=1:r=30','-c:v','libx264','-pix_fmt','yuv420p',path])
  return path
}
function manifest(path) {
  const bytes=readFileSync(path)
  return JSON.parse(bytes.subarray(12,12+bytes.readUInt32LE(8)).toString()).project
}

test('A transition blends two actual videos, even in a range ending before the cut',async({page},info)=>{
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto('/')
  await expect(button(page,'导入')).toBeEnabled()
  const a=color(info.outputPath('a.mp4'),'red'), b=color(info.outputPath('b.mp4'),'blue')
  await page.locator('input[multiple]').setInputFiles([a,b])
  await page.locator('.asset-card').filter({hasText:'a.mp4'}).dblclick()
  await page.locator('.asset-card').filter({hasText:'b.mp4'}).dblclick()
  await expect(page.locator('.tl-join')).toHaveCount(1)
  await page.locator('.tl-join button').click()
  await click(page,'添加交叉溶解')
  await expect(page.locator('.tl-join.has-join')).toHaveCount(1)
  await expect(page.locator('.clock')).toContainText('00:00:02:00')
  await setNumber(page,'转场时长',1)
  for(const [time,red,blue] of [[.25,255,0],[.7,204,51],[1,127,127],[1.3,51,204],[1.8,0,255]]){
    await go(page,time)
    await expect.poll(async()=>{const [r,g,b]=await pixel(page);return Math.max(Math.abs(r-red),g,Math.abs(b-blue))}).toBeLessThan(6)
  }
  await click(page,'试播转场')
  await expect(button(page,'停止试播')).toBeVisible()
  await expect(button(page,'试播转场')).toBeVisible()
  await expect(button(page,'跳转至时间码')).toHaveText('00:00:01:00')
  for(const [t,key] of [[.7,'i'],[.9,'o']]){await go(page,t);await page.keyboard.press(key)}
  await click(page,'导出视频 (Ctrl+E)')
  await click(page,'入点至出点')
  await page.getByRole('dialog').getByLabel('分辨率').selectOption('540')
  // Inspect each input frame separately from the lossy AVC bitstream.
  await page.evaluate(()=>{
    const encode=VideoEncoder.prototype.encode
    const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
    window.encoded=[]
    VideoEncoder.prototype.encode=function(frame,...options){
      if(frame.displayWidth===960 && frame.displayHeight===540){
        ctx.drawImage(frame,480,270,1,1,0,0,1,1)
        window.encoded.push([...ctx.getImageData(0,0,1,1).data].slice(0,3))
      }
      return encode.call(this,frame,...options)
    }
  })
  const output=info.outputPath('overlap.mp4')
  await download(page,'开始导出',output)
  const inputs=await page.evaluate(()=>window.encoded)
  const frames=execFileSync('ffmpeg',['-v','error','-i',output,'-vf','format=rgb24,crop=1:1','-pix_fmt','rgb24','-f','rawvideo','-'])
  expect(inputs).toHaveLength(6)
  expect(frames.length).toBe(6*3)
  let error=0
  for(let i=0;i<6;i++){
    const expected=[(.8-i/30)*255,0,(.2+i/30)*255]
    for(let channel=0;channel<3;channel++){
      expect(Math.abs(inputs[i][channel]-expected[channel])).toBeLessThan(5)
      // AVC can reuse a flat block from the preceding frame (an 8.5-unit step).
      const delta=Math.abs(frames[i*3+channel]-inputs[i][channel])
      expect(delta).toBeLessThanOrEqual(12)
      error+=delta
    }
  }
  expect(error/frames.length).toBeLessThan(5)
  expect(errors).toEqual([])
})

test('A range between two dissolves keeps the same brightness as the full timeline',async({page},info)=>{
  await page.goto('/')
  await expect(button(page,'导入')).toBeEnabled()
  const black=color(info.outputPath('black.mp4'),'black'), white=color(info.outputPath('white.mp4'),'white')
  await page.locator('input[multiple]').setInputFiles([black,white])
  const add=name=>page.locator('.asset-card').filter({hasText:name}).dblclick()
  await add('black.mp4')
  await add('white.mp4')
  await setNumber(page,'淡入',.8)
  await setNumber(page,'淡出',.8)
  await add('black.mp4')
  await expect(page.locator('.tl-join')).toHaveCount(2)
  await page.locator('.tl-join button').first().click()
  await click(page,'添加交叉溶解')
  await setNumber(page,'转场时长',.4)
  await click(page,'应用到全部接缝（2）')
  await expect(page.locator('.tl-join.has-join')).toHaveCount(2)
  for (const [time,key] of [[1.2,'i'],[1.8,'o']]) {
    await go(page,time)
    await expect.poll(async()=>Math.min(...await pixel(page))).toBeGreaterThan(248)
    await page.keyboard.press(key)
  }
  await click(page,'导出视频 (Ctrl+E)')
  await click(page,'入点至出点')
  await page.getByRole('dialog').getByLabel('分辨率').selectOption('540')
  const output=info.outputPath('middle.mp4')
  await download(page,'开始导出',output)
  const frames=execFileSync('ffmpeg',['-v','error','-i',output,'-vf','format=rgb24,crop=1:1','-pix_fmt','rgb24','-f','rawvideo','-'])
  expect(frames.length).toBe(18*3)
  expect(Math.min(...frames)).toBeGreaterThan(248)
})

test('Drag to a cut, ease, apply all, restore, remove and reopen a 3-cut project',async({page},info)=>{
  await page.goto('/')
  await click(page,'打开示例工程')
  await expect(page.locator('.tl-join.has-join')).toHaveCount(3)
  await click(page,'转场')
  await click(page,'全部')
  await expect(page.locator('.tr-scroll .look-tile')).toHaveCount(40)
  await click(page,'精选')
  await button(page,'应用转场 书页翻转').dragTo(page.locator('.tl-join button').nth(1))
  await expect(page.locator('.tr-heading h3')).toHaveText('书页翻转')
  await expect(button(page,'跳转至时间码')).toHaveText('00:00:06:00')
  await setNumber(page,'转场时长',1.2)
  await page.getByLabel('转场速度曲线').selectOption('out')
  await click(page,'应用到全部接缝（3）')
  await expect(page.locator('.tl-join button[aria-label*="书页翻转"]')).toHaveCount(3)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.tl-join button[aria-label*="书页翻转"]')).toHaveCount(1)
  await click(page,'删除转场')
  await expect(page.locator('.tl-join.has-join')).toHaveCount(2)
  await page.keyboard.press('Control+z')
  const dest=info.outputPath('junctions.vedit')
  await click(page,'项目管理')
  await download(page,'下载工程',dest)
  expect(manifest(dest).transitions.find(t=>t.id==='page')).toMatchObject({duration:1.2,easing:'out'})
  await page.keyboard.press('Escape')
  await click(page,'移除当前转场')
  await page.locator('input[accept=".vedit"]').setInputFiles(dest)
  await expect(page.locator('.tl-join.has-join')).toHaveCount(3)
  await page.locator('.tl-join button').nth(1).click()
  await expect(page.getByLabel('转场时长数值')).toHaveValue('1.2')
  await expect(page.getByLabel('转场速度曲线')).toHaveValue('out')
  await page.setViewportSize({width:390,height:844})
  await expect(page.locator('.tr-scroll')).toBeVisible()
  await click(page,'转场属性')
  await expect(button(page,'试播转场')).toBeVisible()
})

test('Text templates preserve copy, custom styles persist, animated headings round-trip, subtitle-only export excludes titles',async({page},info)=>{
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('/')
  await click(page,'文字')
  await click(page,'全部')
  await expect(page.locator('.text-template')).toHaveCount(56)
  await page.getByLabel('搜索文字模板').fill('电影')
  await click(page,'新建文字 鎏金电影')
  const input=page.getByLabel('文本内容',{exact:true})
  await input.fill('风起山河')
  await page.getByLabel('搜索文字模板').fill('爆米花')
  await click(page,'应用文字样式 爆米花')
  await expect(input).toHaveValue('风起山河')
  await page.getByLabel('文字动画',{exact:true}).selectOption('typewriter')
  await expect(page.locator('.text-controls select[aria-label="文字动画"] option')).toHaveCount(14)
  await click(page,'保存为自定义样式')
  await page.getByLabel('样式名称').fill('测试片头')
  await click(page,'保存')
  await go(page,1.5)
  const rect=await screen(page).boundingBox()
  await page.mouse.dblclick(rect.x+rect.width/2,rect.y+rect.height/2)
  await expect(input).toBeFocused()
  const caption=page.getByLabel('标记为字幕',{exact:true})
  await caption.check()
  await expect(caption).toBeChecked()
  await caption.uncheck()
  await page.getByRole('navigation',{name:'编辑工具'}).getByRole('button',{name:'字幕',exact:true}).click()
  const srt='1\n00:00:00,200 --> 00:00:01,500\n山间的风\n\n2\n00:00:01,500 --> 00:00:03,000\n海边的风'
  await page.locator('input[accept=".srt"]').setInputFiles({name:'test.srt',mimeType:'text/plain',buffer:Buffer.from(srt)})
  await expect(page.locator('.caption')).toHaveCount(2)
  await click(page,'同步至同轨另 1 条字幕')
  await page.getByLabel('查找字幕').fill('风')
  await page.getByLabel('替换为').fill('云')
  await click(page,'替换 2 条未锁定文字')
  const file=info.outputPath('captions.srt')
  await download(page,'导出 SRT 字幕',file)
  const content=readFileSync(file,'utf8')
  expect(content).toContain('山间的云')
  expect(content).toContain('海边的云')
  expect(content).not.toContain('风起山河')
  const project=info.outputPath('titles.vedit')
  await click(page,'项目管理')
  await download(page,'下载工程',project)
  const doc=manifest(project)
  expect(doc.clips.find(c=>c.text==='风起山河').typography.animation).toBe('typewriter')
  expect(doc.clips.filter(c=>c.isCaption)).toHaveLength(2)
  await page.keyboard.press('Escape')
  await expect(page.locator('.save-state')).toHaveText('已自动保存到本机')
  await page.reload()
  await expect(page.locator('.tl-text')).toHaveCount(3)
  await click(page,'文字')
  await click(page,'我的')
  await expect(page.locator('.text-template')).toHaveCount(1)
  expect(errors).toEqual([])
})
