import {test,expect} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

const button=(page,name)=>page.getByRole('button',{name,exact:true})
async function tab(page,name){
  if(!await page.locator('.ai-tabs').isVisible())await button(page,'AI 剪辑助手').click()
  await button(page.locator('.ai-tabs'),name).click()
}
async function archive(page,path){
  const download=page.waitForEvent('download')
  await page.keyboard.press('Control+s')
  await (await download).saveAs(path)
  const data=readFileSync(path)
  return JSON.parse(data.subarray(12,12+data.readUInt32LE(8)).toString()).project
}
function localOnly(page){
  const issues=[]
  page.on('pageerror',err=>issues.push(err.message))
  page.on('request',req=>{
    if (req.method()==='POST'||(/^https?:/.test(req.url())&&new URL(req.url()).origin!==new URL(page.url()).origin&&page.url()!=='about:blank'))
      issues.push(req.method()+' '+req.url())
  })
  return issues
}

test('Interview review keeps the source untouched, checks omissions and creates an independently editable alternate take',async({page},info)=>{
  const issues=localOnly(page)
  await page.goto('/')
  await tab(page,'文稿')
  await button(page,'新建无声文稿示例').click()
  await expect(page.locator('.tl-image')).toHaveCount(4)
  await tab(page,'文稿')
  await expect(page.locator('.iv-take')).toHaveCount(6)
  await button(page,'排除候选').click()
  await expect(page.locator('.iv-take input:checked')).toHaveCount(4)
  const preview=button(page,'预览组接提案')
  await preview.click()
  const review=page.getByRole('dialog')
  await expect(review).toContainText('保留 4 段')
  await expect(button(review,'应用到当前工程')).toHaveCount(0)
  await button(review,'返回').click()
  await expect(page.locator('.iv-take input:checked')).toHaveCount(4)
  await button(page,'审定稿匹配').click()
  await page.getByLabel('审定稿原文').fill('然后我们去了海边。\n夜里，第一颗星星亮了。\n未录制的原话。')
  await button(page,'匹配原话').click()
  await expect(preview).toBeDisabled()
  await page.getByLabel('稿件 1 选择原话').selectOption('1')
  await page.getByLabel('确认跳过本句').check()
  await preview.click()
  await expect(review).toContainText('跳过 1 句')
  await button(review,'另存为副本').click()
  await expect(review).toHaveCount(0)
  await expect(page.locator('.tl-image')).toHaveCount(2)
  const copy=await archive(page,info.outputPath('copy.vedit'))
  expect(copy.clips.filter(c=>c.isCaption).map(c=>c.text)).toEqual(['然后我们去了海边。','夜里，第一颗星星亮了。'])
  expect(copy.clips.find(c=>c.isCaption).duration).toBeCloseTo(1.4)
  await button(page,'项目管理').click()
  await button(page,'打开项目 山海夜话 · 无声文稿示例').click()
  await expect(page.locator('.tl-image')).toHaveCount(4)
  expect(issues).toEqual([])
})

test('Local frame analysis samples video, proposes review markers, grades and reframes without uploading media',async({page},info)=>{
  const issues=localOnly(page)
  const file=info.outputPath('black-and-colour.mp4')
  execFileSync('ffmpeg',['-loglevel','error','-y','-f','lavfi','-i','color=black:s=320x180:r=30:d=3',
    '-vf',"drawbox=x=40:y=15:w=200:h=140:t=fill:c=red:enable='gte(t,0.8)'",'-c:v','libx264','-pix_fmt','yuv420p',file])
  await page.goto('/')
  await expect(button(page,'导入')).toBeEnabled()
  await page.locator('input[multiple]').setInputFiles(file)
  await page.locator('.asset-card').dblclick()
  await expect(page.locator('.tl-video')).toHaveCount(1)
  await tab(page,'画面')
  await button(page,'开始分析画面').click()
  await expect(page.locator('.vs-item')).toHaveCount(4)
  await button(page,'黑帧').click()
  await expect(page.locator('.vs-item')).toHaveCount(1)
  await button(page,'标记疑似黑帧').click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('1 处疑似黑场')
  await button(dialog,'返回').click()
  await button(page,'自动调色').click()
  await expect(dialog).toContainText('校正 1 个镜头')
  await button(dialog,'返回').click()
  await button(page,'居中竖版').click()
  await button(dialog,'应用到当前工程').click()
  await expect(dialog).toHaveCount(0)
  const copy=await archive(page,info.outputPath('portrait.vedit'))
  expect([copy.width,copy.height]).toEqual([1080,1920])
  await page.keyboard.press('Control+z')
  const original=await archive(page,info.outputPath('original.vedit'))
  expect([original.width,original.height]).toEqual([1920,1080])
  expect(issues).toEqual([])
})
