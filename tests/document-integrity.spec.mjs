import {test,expect} from '@playwright/test'

const click=(page,name)=>page.getByRole('button',{name,exact:true}).click()
const saved=page=>expect(page.locator('.save-state')).toHaveText('已自动保存到本机')
const protectedOnLeave=page=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})))
async function sample(page){
  await page.goto('/')
  await click(page,'打开示例工程')
  await expect(page.locator('.tl-clip')).toHaveCount(9)
}
async function startSrtRead(page){
  await click(page,'字幕')
  await page.evaluate(()=>{
    const read=File.prototype.text
    File.prototype.text=async function(){
      if(this.name.endsWith('.srt')){
        File.prototype.text=read
        await new Promise(resolve=>{window.finishSrtRead=resolve})
      }
      return read.call(this)
    }
  })
  await page.locator('input[accept=".srt"]').setInputFiles({
    name:'new.srt',mimeType:'text/plain',buffer:Buffer.from('1\n00:00:00,500 --> 00:00:01,000\nHello'),
  })
  await page.waitForFunction(()=>!!window.finishSrtRead)
}
async function finishStaleRead(page){
  await page.evaluate(()=>window.finishSrtRead())
  await expect(page.getByText('工程已变化，未添加字幕，请重新操作')).toBeVisible()
}
const activeProject=page=>page.evaluate(()=>new Promise((resolve,reject)=>{
  const open=indexedDB.open('video-editor')
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
    const db=open.result
    const req=db.transaction('draft').objectStore('draft').get('@projects')
    req.onsuccess=()=>{
      const {active,items}=req.result
      const {id,name,revision}=items.find(i=>i.id===active)
      resolve({id,name,revision})
    }
    req.onerror=()=>reject(req.error)
    db.close()
  }
}))

test('a late SRT read cannot overwrite a different project or invalidate its backup',async({page})=>{
  await sample(page)
  await click(page,'项目管理')
  await click(page,'新建项目')
  await page.getByRole('dialog').getByLabel('项目名称').fill('字幕项目 B')
  await click(page,'创建项目')
  await expect(page.locator('.tl-clip')).toHaveCount(0)
  await click(page,'字幕')
  await click(page,'添加字幕')
  await expect(page.locator('.tl-clip')).toHaveCount(1)
  await saved(page)
  const before=await activeProject(page)
  await click(page,'项目管理')
  await click(page,'打开项目 山海之间 · 示例')
  await expect(page.locator('.tl-clip')).toHaveCount(9)
  await startSrtRead(page)
  await click(page,'项目管理')
  await click(page,'打开项目 字幕项目 B')
  await expect(page.locator('.tl-clip')).toHaveCount(1)
  await finishStaleRead(page)
  await saved(page)
  await page.reload()
  await expect(page.locator('.tl-clip')).toHaveCount(1)
  await expect(page).toHaveTitle(/字幕项目 B/)
  expect(await activeProject(page)).toEqual(before)
  const download=page.waitForEvent('download')
  await page.keyboard.press('Control+s')
  expect(await (await download).failure()).toBeNull()
})

test('editing and undoing while reading SRT still invalidates the import',async({page})=>{
  await sample(page)
  await startSrtRead(page)
  await click(page,'添加字幕')
  await expect(page.locator('.tl-clip')).toHaveCount(10)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.tl-clip')).toHaveCount(9)
  await finishStaleRead(page)
  await expect(page.locator('.tl-clip')).toHaveCount(9)
})

async function undoDuringWrite(page){
  await sample(page)
  await saved(page)
  await page.locator('.tl-image').nth(1).click()
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){
      const result=put.apply(this,args)
      if(this.transaction.db.name==='video-editor' && this.name==='draft'){
        IDBObjectStore.prototype.put=put
        window.writeStarted=true
        // Keep the actual transaction open until the UI has undone the edit.
        const deadline=performance.now()+15000
        const hold=()=>{
          if(!window.releaseWrite && performance.now()<deadline) this.get('hold').onsuccess=hold
        }
        hold()
      }
      return result
    }
  })
  await page.keyboard.press('Delete')
  await expect(page.locator('.tl-clip')).toHaveCount(8)
  await page.waitForFunction(()=>window.writeStarted)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.tl-clip')).toHaveCount(9)
}

test('undo during a draft write stays protected until the restored timeline is on disk',async({page})=>{
  await undoDuringWrite(page)
  await expect(page.locator('.save-state')).toHaveText('保存中…')
  expect(await protectedOnLeave(page)).toBe(true)
  await page.evaluate(()=>{window.releaseWrite=true})
  await saved(page)
  expect(await protectedOnLeave(page)).toBe(false)
  await page.reload()
  await expect(page.locator('.tl-clip')).toHaveCount(9)
})

test('saving a copy after undo waits for the original to finish and keeps the copy active',async({page})=>{
  await undoDuringWrite(page)
  await page.keyboard.press('Control+Shift+s')
  await expect(page.locator('.studio')).toHaveAttribute('inert','')
  await page.evaluate(()=>{window.releaseWrite=true})
  await expect(page).toHaveTitle(/山海之间 · 示例 副本/)
  await saved(page)
  await page.reload()
  await expect(page.locator('.tl-clip')).toHaveCount(9)
  await expect(page).toHaveTitle(/山海之间 · 示例 副本/)
  await click(page,'项目管理')
  await click(page,'打开项目 山海之间 · 示例')
  await expect(page).toHaveTitle('山海之间 · 示例 · 帧序在线剪辑')
  await expect(page.locator('.tl-clip')).toHaveCount(9)
})

test.describe('temporary storage',()=>{
  test.use({acceptDownloads:false})
  test('a refused download keeps both navigation and project-switch warnings',async({page})=>{
    await page.addInitScript(()=>Object.defineProperty(window,'indexedDB',{value:undefined}))
    await sample(page)
    const download=page.waitForEvent('download')
    await page.keyboard.press('Control+s')
    expect(await (await download).failure()).toBeTruthy()
    expect(await protectedOnLeave(page)).toBe(true)
    await click(page,'项目管理')
    await click(page,'新建项目')
    let message
    page.once('dialog',async dialog=>{
      message=dialog.message()
      await dialog.dismiss()
    })
    await click(page,'创建项目')
    expect(message).toContain('请确认工程文件已下载成功')
    await expect(page.locator('.tl-clip')).toHaveCount(9)
    expect(await protectedOnLeave(page)).toBe(true)
  })
})
