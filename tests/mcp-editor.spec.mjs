import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { startRenderService } from '../server/render-service.mjs'

// The official MCP SDK is intentionally not a production or test dependency.
// Launch a separate MCP server process and a fresh editor origin per run.
function openClient(origin) {
  const child=spawn(process.execPath,[fileURLToPath(new URL('../server/mcp.mjs',import.meta.url)),
    '--port',new URL(origin).port],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  const lines=createInterface({input:child.stdout})
  const waiting=new Map()
  lines.on('line',line=>{
    const message=JSON.parse(line)
    waiting.get(message.id)?.(message)
    waiting.delete(message.id)
  })
  let seq=0
  const rpc=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq
    const deadline=setTimeout(()=>reject(Error('MCP 等待超时 '+method)),10000)
    waiting.set(id,message=>{
      clearTimeout(deadline)
      if (message.error) reject(Error(message.error.message))
      else resolve(message.result)
    })
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n')
  })
  return {
    async init() {
      const data=await rpc('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'Playwright',version:'1'},capabilities:{}})
      expect(data.serverInfo.name).toBe('framecut-ai')
      child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
      expect((await rpc('tools/list')).tools.map(t=>t.name)).toContain('edit_propose')
    },
    call:(name,args={})=>rpc('tools/call',{name,arguments:args}),
    async close() {
      if (child.exitCode!==null) return
      const exited=once(child,'exit')
      child.stdin.end()
      await exited
    },
  }
}

test('MCP stdio pairs with one real editor tab, asks for review and lets the user apply, undo or revoke',async({page})=>{
  const server=await startRenderService({port:0,local:true})
  const client=openClient(server.origin)
  const failures=[],outbound=[]
  page.on('pageerror',e=>failures.push(e.message))
  page.on('request',r=>{
    if (r.method()==='POST' && !r.url().startsWith(server.origin+'/api/bridge/v1/')) outbound.push(r.url())
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const call=async(name,args)=>{
    const message=await client.call(name,args)
    expect(message.isError,message.content[0].text).toBe(false)
    return message.structuredContent
  }
  async function pair(transcript) {
    const invitation=await call('editor_connect')
    expect(invitation.code).toMatch(/^\d{8}$/)
    await page.getByLabel('MCP 配对码',{exact:true}).fill(invitation.code)
    if(transcript)await page.getByLabel('同时允许检索文稿原文和时间码').check()
    await button('仅配对此工程').click()
    await expect(button('断开并撤销待审提案')).toBeVisible()
    const paired=await call('editor_connect')
    expect(paired).toMatchObject({paired:true,transcript})
    expect(paired.code).toBeUndefined()
  }
  try {
    await client.init()
    await page.goto(server.origin)
    await button('打开示例工程').click()
    await expect(page.locator('.tl-image')).toHaveCount(4)
    await button('AI 剪辑助手').click()
    await button('连接').click()
    await pair(false)
    const before=await call('editor_get_context')
    expect(before).toMatchObject({duration:12,width:1920,height:1080,transcript:false})
    expect(JSON.stringify(before)).not.toMatch(/山海之间|沿着山谷的风|海面微光/)
    expect((await client.call('transcript_search',{query:'山谷'})).isError).toBe(true)
    await button('断开并撤销待审提案').click()
    await expect.poll(async()=>(await client.call('editor_get_context')).isError).toBe(true)
    await pair(true)
    const {items}=await call('transcript_search',{query:'山谷'})
    expect(items[0].text).toContain('山谷')
    const {planId}=await call('edit_propose',{instruction:'制作竖版',actions:[{op:'ratio',ratio:'9:16'}]})
    expect((await call('editor_get_context')).revision).toBe(before.revision)
    expect((await call('task_status',{taskId:planId})).status).toBe('pending_review')
    await call('edit_request_review',{planId})
    await button('审阅提案').click()
    const dialog=page.getByRole('dialog')
    await expect(dialog).toContainText('1080 × 1920')
    expect((await call('editor_get_context')).width).toBe(1920)
    await button('应用到当前工程').click()
    await expect(dialog).not.toBeVisible()
    await expect.poll(async()=>(await call('task_status',{taskId:planId})).status).toBe('applied')
    expect((await call('editor_get_context')).width).toBe(1080)
    await button('撤销 (Ctrl+Z)').click()
    await expect.poll(async()=>(await call('editor_get_context')).width).toBe(1920)
    const next=await call('edit_propose',{instruction:'为片头加标记',actions:[{op:'mark',time:1}]})
    await call('edit_request_review',{planId:next.planId})
    await expect(button('审阅提案')).toBeVisible()
    await client.close()
    await expect(button('审阅提案')).not.toBeVisible()
    await expect(button('AI 剪辑助手')).not.toContainText('MCP 已连接')
    expect(failures).toEqual([])
    expect(outbound).toEqual([])
  } finally {
    await client.close()
    await page.close()
    await server.close()
  }
})
