import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import { startRenderService } from '../server/render-service.mjs'

const button = (p, name) => p.getByRole('button', { name, exact: true })
const click = (p, name) => button(p, name).click()

async function startMockGateway(handler) {
  const calls = []
  const gateway = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined
    const record = { url: req.url, method: req.method, auth: req.headers.authorization, body }
    calls.push(record)
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-flash' }, { id: 'mock-pro' }] }))
    }
    const result = handler(record, calls)
    if (body?.stream && result && typeof result === 'object' && 'stream' in result) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const sse = delta => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta }] }) + '\n\n'
      if (result.thought) res.write(sse({ reasoning_content: result.thought }))
      const mid = Math.ceil(result.stream.length / 2)
      res.write(sse({ content: result.stream.slice(0, mid) }))
      res.write(sse({ content: result.stream.slice(mid) }))
      res.write('data: ' + JSON.stringify({
        choices: [{ index: 0, finish_reason: result.finishReason ?? 'STOP' }],
        usage: { prompt_tokens: 40, completion_tokens: 18 },
      }) + '\n\n')
      return res.end('data: [DONE]\n\n')
    }
    res.setHeader('Content-Type', 'application/json')
    const content = typeof result === 'string' ? result : result.stream
    return res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'STOP' }] }))
  })
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + gateway.address().port
  return {
    origin,
    calls,
    close: async () => {
      gateway.closeAllConnections()
      await new Promise(resolve => gateway.close(resolve))
    },
  }
}

test('Key-first input stays intact, retention policy survives reload, memory mode clears on project switch, and right-click locks single-clip edit', async ({ page }) => {
  const gw = await startMockGateway(({ body }) => {
    const text = body?.messages?.at(-1)?.content ?? ''
    if (text.includes('榜一大哥')) {
      const data = JSON.parse(text.split('\n').at(-1))
      const clipNum = data.时间线.clips[0].clip
      return JSON.stringify({
        title: '修改字幕文案',
        actions: [{ op: 'textStyle', clip: clipNum, scope: 'selected', text: '榜一大哥，五月三十号，于东来发文感谢' }],
      })
    }
    if (text.includes('滤镜') || text.includes('暖色')) {
      return JSON.stringify({ title: '单镜头暖色', actions: [{ op: 'grade', style: 'warm' }] })
    }
    return JSON.stringify({ title: '测试', actions: [{ op: 'mark', time: 1 }] })
  })
  const env = { FRAMECUT_AI_AGENTS: '0', FRAMECUT_AI_PERSONAL: '1' }
  const old = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]))
  Object.assign(process.env, env)
  let server
  try {
    server = await startRenderService({ port: 0, local: true })
    await page.goto(server.origin)
    await click(page, '打开示例工程')
    await expect(page.locator('.tl-image')).toHaveCount(4)

    // Enter API Key FIRST, then fill endpoint URL -> key must NOT be wiped!
    await click(page, 'AI 剪辑助手')
    await click(page, '连接')
    await page.getByRole('button', { name: /^个人 API/ }).click()
    await page.getByLabel('个人 API Key').fill('session-secret-key')
    await page.getByLabel('服务地址').fill(gw.origin + '/')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('session-secret-key')
    await click(page, '获取模型')
    await page.getByRole('option', { name: 'mock-flash' }).click()
    await expect(page.getByLabel('模型名称')).toHaveValue('mock-flash')

    // Hide Assistant -> reopen Assistant -> connection & key stay intact!
    await click(page, '收起助手')
    await expect(page.locator('.ai-panel')).toBeHidden()
    await click(page, 'AI 剪辑助手')
    await click(page, '连接')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('session-secret-key')
    await expect(page.getByLabel('模型名称')).toHaveValue('mock-flash')
    await expect(button(page, '刷新模型')).toBeVisible()

    // Default retention is memory-only ("仅当前页"). Opting in to "刷新保留" keeps endpoint, key and model across reload.
    await expect(button(page, '仅当前页')).toHaveAttribute('aria-pressed', 'true')
    await click(page, '刷新保留')
    await page.reload()
    await expect(page.locator('.tl-image')).toHaveCount(4)
    await click(page, 'AI 剪辑助手')
    await click(page, '连接')
    await expect(page.getByLabel('服务地址')).toHaveValue(gw.origin + '/')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('session-secret-key')
    await expect(page.getByLabel('模型名称')).toHaveValue('mock-flash')

    // A restored key counts as bound to its endpoint, including the protocol default (empty endpoint).
    await page.getByLabel('服务地址').fill('')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('')
    await page.getByLabel('个人 API Key').fill('default-endpoint-key')
    await page.reload()
    await expect(page.locator('.tl-image')).toHaveCount(4)
    await click(page, 'AI 剪辑助手')
    await click(page, '连接')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('default-endpoint-key')
    await page.getByLabel('服务地址').fill(gw.origin + '/')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('')
    await page.getByLabel('个人 API Key').fill('session-secret-key')

    // Explicit clearKey wipes key while keeping endpoint URL.
    await click(page, '清除密钥')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('')
    await expect(page.getByLabel('服务地址')).toHaveValue(gw.origin + '/')
    await expect(button(page, '获取模型')).toBeDisabled()

    // Re-enter key and select model again.
    await page.getByLabel('个人 API Key').fill('session-secret-key')
    await page.getByLabel('模型名称').fill('mock-flash')
    await click(page, '收起助手')

    // Select clip 1 first, then right-click clip 2 -> "AI 处理此片段…" must target clip 2 only.
    await page.locator('.tl-image').nth(0).click()
    await page.locator('.tl-image').nth(1).click({ button: 'right' })
    await page.getByRole('button', { name: 'AI 处理此片段…', exact: true }).click()
    await expect(page.locator('.ai-target-lock')).toBeVisible()
    await expect(page.getByLabel('仅选中片段')).toBeChecked()
    const box = page.getByLabel('输入剪辑要求')
    await expect(box).toBeFocused()
    await box.fill('给这个镜头加个暖色滤镜')
    await box.press('Enter')
    await expect(page.locator('.ai-applied')).toContainText('1 个镜头')

    const genCall = gw.calls.find(c => c.url === '/v1/chat/completions')
    expect(genCall).toBeTruthy()
    const payload = JSON.parse(genCall.body.messages.at(-1).content.split('\n').at(-1))
    expect(payload.时间线.selectionOnly).toBe(true)
    expect(payload.时间线.clips).toHaveLength(1)

    // Right-click a subtitle -> "AI 处理此字幕…" automatically attaches ONLY that subtitle's text so copy edits work immediately.
    await click(page, '收起助手')
    await click(page, '字幕')
    await click(page, '添加字幕')
    await page.getByLabel('文本内容').fill('榜一。大概五月三十号，于东来发文感谢')
    await page.locator('.tl-clip').filter({ hasText: '榜一。大概五月三十号' }).click({ button: 'right' })
    await page.getByRole('button', { name: 'AI 处理此字幕…', exact: true }).click()
    await expect(page.getByLabel('含本条原文')).toBeChecked()
    await box.fill('改文案，榜一大哥，而不是大概')
    await box.press('Enter')
    await expect(page.locator('.ai-applied')).toContainText('榜一大哥，五月三十号，于东来发文感谢')
    const copyCall = gw.calls.filter(c => c.url === '/v1/chat/completions').at(-1)
    const copyPayload = JSON.parse(copyCall.body.messages.at(-1).content.split('\n').at(-1))
    expect(copyPayload.当前锁定文字原文).toBe('榜一。大概五月三十号，于东来发文感谢')
    expect(JSON.stringify(copyPayload)).not.toContain('山海之间')

    // Switch retention to memory-only ("仅当前页") -> switching projects clears key.
    await click(page, '连接')
    await click(page, '仅当前页')
    await click(page, '项目管理')
    await click(page, '新建项目')
    await click(page, '创建项目')
    if (!await page.locator('.ai-tabs').isVisible()) await click(page, 'AI 剪辑助手')
    await click(page, '连接')
    await expect(page.getByLabel('个人 API Key')).toHaveValue('')
  } finally {
    await server?.close()
    await gw.close()
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('Text AI rewrite and batched caption proofread stream thinking/tools, keep footer pinned, and undo cleanly', async ({ page }, info) => {
  const gw = await startMockGateway(({ body }) => {
    const prompt = body?.messages?.at(-1)?.content ?? ''
    if (prompt.includes('改写候选')) {
      return {
        thought: '先提炼标题核心意象再给两个方向',
        stream: JSON.stringify({
          candidates: [
            { text: '山海新篇章', reason: '简明有力' },
            { text: '遇见山海之间', reason: '更有画面感' },
          ],
        }),
      }
    }
    if (prompt.includes('字幕校对助手')) {
      const data = JSON.parse(prompt.split('\n').at(-1))
      const list = data.字幕 || []
      const items = []
      for (const row of list) {
        if (row.text.includes('欢迎使用真序剪辑')) {
          items.push({ id: row.id, suggested: '欢迎使用帧序剪辑。', reason: '错别字：真序→帧序', risk: false })
        } else if (row.text.includes('今年同比增长 30%')) {
          items.push({ id: row.id, suggested: '今年同比增长 35%', reason: '数字变动', risk: false })
        } else if (row.text.includes('最后一条真序字幕')) {
          items.push({ id: row.id, suggested: '最后一条帧序字幕。', reason: '错别字：真序→帧序', risk: false })
        }
      }
      return {
        thought: prompt.includes('欢迎使用真序剪辑') ? '第一批发现专名同音错字真序和数字30%' : '第二批检查剩余字幕',
        stream: JSON.stringify({ items }),
      }
    }
    return JSON.stringify({ title: 'noop', actions: [] })
  })
  const env = { FRAMECUT_AI_AGENTS: '0', FRAMECUT_AI_PERSONAL: '1' }
  const old = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]))
  Object.assign(process.env, env)
  let server
  try {
    server = await startRenderService({ port: 0, local: true })
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.goto(server.origin)
    await click(page, '打开示例工程')
    await expect(page.locator('.tl-image')).toHaveCount(4)

    // Import 22 captions via SRT so local check has many rows AND AI splits into 2 batches (20 + 2).
    const lines = [
      '1\n00:00:00,000 --> 00:00:01,500\n  欢迎使用真序剪辑，， ',
      '2\n00:00:01,500 --> 00:00:01,800\n今年同比增长 30%',
    ]
    for (let i = 3; i <= 21; i++) {
      const s = i * 2
      const fmt = n => `00:00:${String(n).padStart(2, '0')},000`
      lines.push(`${i}\n${fmt(s)} --> ${fmt(s + 1)}\n第${i}条含数字五万元`)
    }
    lines.push('22\n00:00:44,000 --> 00:00:46,000\n最后一条真序字幕')
    const srtPath = info.outputPath('batch.srt')
    writeFileSync(srtPath, lines.join('\n\n'))

    await click(page, '字幕')
    await page.locator('input[accept=".srt"]').setInputFiles(srtPath)
    await expect(page.locator('.captions .caption')).toHaveCount(25)

    // Offline local check runs with zero model calls, keeps footer pinned inside viewport, and fixes formatting.
    await click(page, '检查与校对字幕')
    const proofDialog = page.getByRole('dialog')
    await expect(proofDialog).toContainText('本机字幕检查')
    await expect(proofDialog).toContainText('停留仅')
    await expect(proofDialog).toContainText('多余空格或重复标点')
    expect(gw.calls).toHaveLength(0)

    const footerBox = await proofDialog.locator('.copy-footer').boundingBox()
    expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(720)

    await proofDialog.getByRole('button', { name: /一键清理 1 处格式问题/ }).click()
    await expect(proofDialog).not.toContainText('多余空格或重复标点')

    // Jump straight to model settings from the dialog, configure Personal API, then close Assistant.
    await proofDialog.getByRole('button', { name: /去配置模型/ }).click()
    await page.getByRole('button', { name: /^个人 API/ }).click()
    await page.getByLabel('个人 API Key').fill('copy-key')
    await page.getByLabel('服务地址').fill(gw.origin + '/')
    await page.getByLabel('模型名称').fill('mock-flash')
    await click(page, '收起助手')

    // Text Inspector AI rewrite streams thought + reply with Assistant closed, preserves style, and undoes in one step.
    await page.locator('.tl-clip').filter({ hasText: '山海之间' }).click()
    await expect(page.getByLabel('文本内容')).toHaveValue('山海之间')
    await click(page, 'AI 改写文案')
    const rewriteDialog = page.getByRole('dialog')
    await rewriteDialog.getByRole('button', { name: '生成改写候选' }).click()
    await expect(rewriteDialog).toContainText('山海新篇章')
    await expect(rewriteDialog.locator('.copy-stream-panel')).toContainText('思考过程')
    await rewriteDialog.getByRole('button', { name: /采用候选 1/ }).click()
    await expect(page.getByLabel('文本内容')).toHaveValue('山海新篇章')
    await page.keyboard.press('Control+z')
    await expect(page.getByLabel('文本内容')).toHaveValue('山海之间')

    // Batched Caption AI proofread runs 2 batches, streams thought/tools, unchecks numeric change by default.
    await click(page, '字幕')
    await click(page, '检查与校对字幕')
    const aiProof = page.getByRole('dialog')
    await aiProof.getByLabel(/专有名词或术语表/).fill('帧序')
    await aiProof.getByRole('button', { name: '开始 AI 校对' }).click()
    await expect(aiProof).toContainText('欢迎使用帧序剪辑。')
    await expect(aiProof).toContainText('最后一条帧序字幕。')
    await expect(aiProof).toContainText('含关键信息，请核听')
    await expect(aiProof).toContainText('已勾选 2 / 3 条')
    await expect(aiProof.locator('.copy-stream-panel')).toContainText('处理记录')
    await expect(aiProof.locator('.copy-stream-panel')).toContainText('思考过程')
    await expect(aiProof.locator('.copy-stream-panel')).toContainText('流式回复内容')
    const applyBtn = aiProof.getByRole('button', { name: '应用已选 2 条' })
    const applyBox = await applyBtn.boundingBox()
    expect(applyBox.y + applyBox.height).toBeLessThanOrEqual(720)
    await applyBtn.click()
    await expect(page.locator('.captions')).toContainText('欢迎使用帧序剪辑。')
    await expect(page.locator('.captions')).toContainText('最后一条帧序字幕。')
    await expect(page.locator('.captions')).toContainText('今年同比增长 30%')
    await page.keyboard.press('Control+z')
    await expect(page.locator('.captions')).toContainText('最后一条真序字幕')
  } finally {
    await server?.close()
    await gw.close()
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('Export preflight checks active range, locates issue on timeline, and return-to-export restores settings without blocking export', async ({ page }) => {
  await page.goto('/')
  await click(page, '打开示例工程')
  await expect(page.locator('.tl-image')).toHaveCount(4)

  // Add a short caption at t = 0 so export preflight flags it.
  await click(page, '字幕')
  await click(page, '添加字幕')
  await page.getByLabel('文本内容').fill('极短测试字幕')
  await page.getByLabel('时长数值').fill('0.3')
  await page.keyboard.press('Enter')

  // Set in/out range 3..5 (outside the t=0 short caption).
  await click(page, '跳转至时间码')
  await page.getByLabel('输入时间码', { exact: true }).fill('3')
  await page.keyboard.press('Enter')
  await page.keyboard.press('i')
  await click(page, '跳转至时间码')
  await page.getByLabel('输入时间码', { exact: true }).fill('5')
  await page.keyboard.press('Enter')
  await page.keyboard.press('o')

  await click(page, '导出视频 (Ctrl+E)')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('文件名称').fill('成片终版')
  await dialog.getByLabel('格式').selectOption('webm')
  await dialog.getByLabel('分辨率').selectOption('540')
  await dialog.getByRole('button', { name: '高清', exact: true }).click()

  // Full timeline shows the t=0 short caption warning and does NOT block export.
  await expect(dialog.locator('.ex-preflight')).toContainText('字幕停留仅')
  await expect(button(page, '开始导出')).toBeEnabled()

  // Switching to range 3..5 excludes the t=0 caption warning.
  await dialog.getByRole('button', { name: '入点至出点', exact: true }).click()
  await expect(dialog.locator('.ex-preflight')).not.toContainText('字幕停留仅')

  // Switch back to full timeline and click Locate on the short caption warning.
  await dialog.getByRole('button', { name: '全部时间轴', exact: true }).click()
  await dialog.locator('.ex-preflight-list button').filter({ hasText: '定位' }).first().click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.getByLabel('文本内容')).toHaveValue('极短测试字幕')
  await expect(button(page, '返回导出')).toBeVisible()

  // Fix the caption duration, then click Return to Export.
  await page.getByLabel('时长数值').fill('2')
  await page.keyboard.press('Enter')
  await click(page, '返回导出')
  const reopened = page.getByRole('dialog')
  await expect(reopened.getByLabel('文件名称')).toHaveValue('成片终版')
  await expect(reopened.getByLabel('格式')).toHaveValue('webm')
  await expect(reopened.getByLabel('分辨率')).toHaveValue('540')
  await expect(reopened.getByRole('button', { name: '高清', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(reopened.locator('.ex-preflight')).not.toContainText('字幕停留仅')
  await expect(button(page, '返回导出')).toHaveCount(0)
})
