import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { blank, createClip } from '../src/editor.ts'
import { packDraft } from '../src/storage.ts'

const button = (scope,name) => scope.getByRole('button',{name,exact:true})
const detach = '分离音频 (Ctrl+Shift+A)'

function fixture(info) {
  const path=info.outputPath('source.mp4')
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=white:s=320x180:r=30:d=1',
    '-f','lavfi','-i','anullsrc=r=48000:cl=stereo:d=1','-c:a','aac','-c:v','libx264','-pix_fmt','yuv420p',path])
  return path
}

async function setup(page,info) {
  await page.goto('/')
  await expect(button(page,'导入')).toBeEnabled()
  await page.locator('input[multiple]').setInputFiles(fixture(info))
  await page.locator('.asset-card').dblclick()
  await expect(page.locator('.tl-video')).toHaveCount(1)
}

async function verifyExport(page,info,audible) {
  await button(page,'导出视频 (Ctrl+E)').click()
  await page.getByRole('dialog').getByLabel('分辨率').selectOption('540')
  const path=info.outputPath('output.mp4')
  const downloaded=page.waitForEvent('download',{timeout:20000})
  await button(page,'开始导出').click()
  await (await downloaded).saveAs(path)
  const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name','-of','json',path]))
  expect(streams.map(s=>s.codec_name).sort()).toEqual(audible?['aac','h264']:['h264'])
}

for (const muted of ['video','audio']) test('detaching a video with the '+muted+' track muted preserves the exported mix',async({page},info)=>{
  await setup(page,info)
  await button(page.locator('.tl-track-'+muted),'轨道静音').click()
  await button(page,detach).click()
  const tracks=page.locator('.tl-track-audio')
  await expect(tracks).toHaveCount(2)
  await expect(button(tracks.first(),muted==='audio'?'取消静音':'轨道静音')).toBeVisible()
  await expect(button(tracks.last(),muted==='video'?'取消静音':'轨道静音')).toBeVisible()
  await expect(tracks.last().locator('.tl-audio')).toHaveCount(1)
  await verifyExport(page,info,muted==='audio')
})

test('hidden video must be revealed before detaching or enhancing its soundtrack',async({page},info)=>{
  await setup(page,info)
  const video=page.locator('.tl-track-video')
  const enhance=button(page,'降噪与响度统一')
  await button(video,'隐藏轨道').click()
  await expect(enhance).toBeDisabled()
  await expect(button(page,detach)).toBeDisabled()
  await expect(button(page.locator('.inspector'),'分离音频')).toBeDisabled()
  await page.keyboard.press('Control+Shift+a')
  await expect(page.locator('.tl-audio')).toHaveCount(0)
  await button(video,'显示轨道').click()
  await enhance.click()
  await button(page,'应用到片段').click()
  await expect(page.locator('.tl-audio')).toHaveCount(1)
  await verifyExport(page,info,true)
})

test('legacy projects with hidden audio can recover the soundtrack without editing the original video',async({page},info)=>{
  const file=new File([readFileSync(fixture(info))],'source.mp4',{type:'video/mp4'})
  const asset={id:'source',kind:'video',name:file.name,file,duration:1}
  const {project}=blank(), [video,audio]=project.tracks
  audio.hidden=true
  project.clips=[createClip(project,asset,{trackId:video.id,audioDetached:true,volume:0}),
    createClip(project,asset,{trackId:audio.id,kind:'audio'})]
  const archive=await packDraft({project,assets:[asset]})
  await page.goto('/')
  await expect(button(page,'导入')).toBeEnabled()
  await page.locator('input[accept=".vedit"]').setInputFiles({
    name:'legacy.vedit',mimeType:archive.type,buffer:Buffer.from(await archive.arrayBuffer()),
  })
  const track=page.locator('.tl-track-audio')
  await button(track,'显示轨道').click()
  await expect(button(track,'隐藏轨道')).toHaveCount(0)
  await verifyExport(page,info,true)
})
