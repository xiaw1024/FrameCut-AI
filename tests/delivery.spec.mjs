import {test,expect} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {startRenderService} from '../server/render-service.mjs'

const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const click=(p,name)=>btn(p,name).click()
async function go(page,t){
  await click(page,'跳转至时间码')
  const input=page.getByLabel('输入时间码',{exact:true})
  await input.fill(String(t))
  await input.press('Enter')
}
async function exampleRange(page){
  await click(page,'打开示例工程')
  await expect(page.locator('.tl-image')).toHaveCount(4)
  await go(page,2.7)
  await page.keyboard.press('i')
  await go(page,3.3)
  await page.keyboard.press('o')
  await click(page,'导出视频 (Ctrl+E)')
  await click(page,'入点至出点')
  await page.getByRole('dialog').getByLabel('分辨率').selectOption('540')
}
test('Static hosting does not probe servers or load AI assets and recommends an actually supported format',async({page})=>{
  const requests=[]
  page.on('request',req=>{if(req.method()==='POST'||/\/(api\/render|asr|cutout)\//.test(req.url()))requests.push(req.url())})
  await page.addInitScript(()=>{
    const check=VideoEncoder.isConfigSupported.bind(VideoEncoder)
    VideoEncoder.isConfigSupported=async c=>c.codec.startsWith('avc') ? {supported:false,config:c} : check(c)
  })
  await page.goto('/')
  await click(page,'设备与处理')
  await expect(page.getByText(/本站未启用服务器导出/)).toBeVisible()
  await page.keyboard.press('Escape')
  await exampleRange(page)
  await expect(btn(page,'开始导出')).toBeDisabled()
  await expect(page.locator('.ex-advice .btn')).toContainText('WEBM',{timeout:14000})
  await page.locator('.ex-advice .btn').click()
  await expect(btn(page,'开始导出')).toBeEnabled()
  await expect(page.getByRole('dialog').getByLabel('格式')).toHaveValue('webm')
  expect(requests).toEqual([])
})
test('Storage denial allows editing and manual backup without claiming autosave',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(window,'indexedDB',{get:()=>{throw new DOMException('blocked','SecurityError')}})
    Object.defineProperty(window,'Worker',{value:undefined})
  })
  await page.goto('/')
  await expect(page.locator('.save-state')).toHaveText('临时编辑，请下载工程')
  await click(page,'打开示例工程')
  await expect(page.locator('.tl-image')).toHaveCount(4)
  await click(page,'字幕')
  await expect(btn(page,'智能语音转字幕')).toBeDisabled()
  await expect(page.locator('.device-note.issue').first()).toBeVisible()
  await click(page,'项目管理')
  const download=page.waitForEvent('download')
  await click(page,'下载工程')
  expect((await download).suggestedFilename()).toContain('.vedit')
  await page.keyboard.press('Escape')
  await expect(page.locator('.save-state')).toHaveText('临时编辑，请下载工程')
})
test('Unencodable locally: changing settings revokes approval, explicit same-origin render exports the transition as MP4',async({page},info)=>{
  const server=await startRenderService({port:0})
  const posts=[], errors=[]
  try{
    page.on('request',r=>{if(r.method()==='POST')posts.push(r.url())})
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(()=>{Object.defineProperty(window,'VideoEncoder',{value:undefined})})
    await page.goto(server.origin+'/')
    await exampleRange(page)
    await expect(page.locator('.ex-verdict')).toHaveAttribute('data-blocked','true',{timeout:15000})
    await expect(btn(page,'开始导出')).toBeDisabled()
    await click(page,'服务器导出')
    await expect(page.locator('.ex-transfer')).toContainText('2 个源文件')
    await expect(btn(page,'上传并导出')).toBeDisabled()
    const approval=page.getByLabel('同意本次上传并在本站服务器处理')
    await approval.check()
    await click(page,'精简')
    await expect(approval).not.toBeChecked()
    expect(posts).toEqual([])
    await approval.check()
    await click(page,'上传并导出')
    await expect(page.locator('.ex-success, .ex-alert')).toBeVisible({timeout:43000})
    expect(await page.locator('.ex-alert').allTextContents()).toEqual([])
    const file=info.outputPath('server.mp4')
    const download=page.waitForEvent('download')
    await click(page,'重新下载')
    await (await download).saveAs(file)
    const stats=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,width,height,nb_frames','-of','json',file])).streams[0]
    expect(stats).toMatchObject({codec_name:'h264',width:960,height:540,nb_frames:'18'})
    expect(posts).toEqual([server.origin+'/api/render/v1/export'])
    expect(errors).toEqual([])
  }finally{await server.close()}
})

test('2K option marks the source size, H.265 follows local and server hardware, and the server exports H.265',async({page},info)=>{
  const server=await startRenderService({port:0})
  try{
    // The capabilities request waits for the server's own hardware probe.
    const {codecs}=await (await fetch(server.origin+'/api/render/v1/capabilities')).json()
    // Simulate a browser without a hardware H.265 encoder. The server's
    // separate Chrome keeps its real probe result.
    await page.addInitScript(()=>{
      const check=VideoEncoder.isConfigSupported.bind(VideoEncoder)
      VideoEncoder.isConfigSupported=async c=>/^(hvc1|hev1)/.test(c.codec) ? {supported:false,config:c} : check(c)
    })
    await page.goto(server.origin+'/')
    await exampleRange(page)
    const dialog=page.getByRole('dialog')
    await expect(dialog.getByLabel('分辨率').locator('option[value="1440"]')).toHaveText(/^2560 × 1440（2K）/)
    await expect(dialog.locator('.ex-source')).toContainText(/原图 \d+ × \d+/)
    await dialog.getByLabel('分辨率').selectOption('1440')
    await expect(dialog.locator('.ex-summary')).toContainText('2560 × 1440')
    await dialog.getByLabel('分辨率').selectOption('540')
    const hevc=dialog.locator('option[value="hevc"]')
    await expect(hevc).toHaveText(/本机无硬件编码/)
    await expect(hevc).toBeDisabled()
    await click(page,'服务器导出')
    if(!codecs.includes('hevc')){
      await expect(hevc).toHaveText(/服务器无硬件编码/)
      await expect(hevc).toBeDisabled()
      return
    }
    await expect(hevc).toBeEnabled()
    await dialog.getByLabel('格式').selectOption('hevc')
    await expect(dialog.locator('.ex-summary')).toContainText('H.265')
    await page.getByLabel('同意本次上传并在本站服务器处理').check()
    await click(page,'上传并导出')
    await expect(page.locator('.ex-success, .ex-alert')).toBeVisible({timeout:43000})
    expect(await page.locator('.ex-alert').allTextContents()).toEqual([])
    const file=info.outputPath('server-hevc.mp4')
    const download=page.waitForEvent('download')
    await click(page,'重新下载')
    await (await download).saveAs(file)
    const stats=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,codec_tag_string,width,height','-of','json',file])).streams[0]
    expect(stats).toMatchObject({codec_name:'hevc',codec_tag_string:'hvc1',width:960,height:540})
  }finally{await server.close()}
})
