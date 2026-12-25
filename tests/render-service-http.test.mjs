import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { crc32, deflateSync } from 'node:zlib'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtemp, readdir, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny'
import { startRenderService } from '../server/render-service.mjs'
import { blank, createClip, place } from '../src/editor.ts'
import { renderPackage } from '../src/render-package.ts'

function chunk(type, data) {
  const buf = Buffer.alloc(12 + data.length)
  buf.writeUInt32BE(data.length)
  buf.write(type, 4)
  data.copy(buf, 8)
  buf.writeUInt32BE(crc32(buf.subarray(4, -4)), buf.length - 4)
  return buf
}

// One uncompressed solid-colour PNG deliberately crosses the private 1 MiB
// transfer boundary. No external URLs, files, audio or project data are used.
async function imagePackage() {
  const w = 864, h = 486
  const row = Buffer.alloc(1 + w * 3)
  for (let i = 1; i < row.length; i += 3) row[i + 1] = 220
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'), chunk('IHDR',ihdr),
    chunk('IDAT',deflateSync(Buffer.concat(Array(h).fill(row)), {level:0})), chunk('IEND',Buffer.alloc(0)),
  ])
  const file = new File([png], 'block.png', {type:'image/png'})
  const asset = {id:'block', kind:'image', duration:1, name:file.name, file, width:w, height:h}
  const p = {...blank().project, width:320, height:180, fps:12}
  const {project} = place(p, createClip(p, asset))
  const {body} = await renderPackage({project, assets:[asset]})
  assert.ok(body.size > 1024 ** 2)
  return body
}

// This opt-in test needs the production build and a locally installed Chrome.
// Normal source-only unit tests do not require either one.
if (process.env.RENDER_SERVICE_INTEGRATION === '1') {
  test('loopback render API, isolated jobs, cancellation and binary round trip', {timeout:120_000}, async t => {
    const dir = await mkdtemp(join(tmpdir(),'frame-server-check-'))
    const variable = process.platform === 'win32' ? 'TEMP' : 'TMPDIR'
    const previous = process.env[variable]
    process.env[variable] = dir
    const service = await startRenderService({port:0})
    t.after(async () => {
      await service.close()
      if (previous) process.env[variable] = previous
      else delete process.env[variable]
      assert.deepEqual((await readdir(dir)).filter(name => name.startsWith('vedit-render-')), [])
      await rmdir(dir)
    })
    const {origin} = service
    const caps = async () => (await fetch(origin + '/api/render/v1/capabilities')).json()
    const endpoint = origin + '/api/render/v1/export'
    const params = {format:'mp4', bitrate:1e6, width:320, height:180, range:{start:.25,end:.75}}
    const headers = {
      Origin:origin, 'Content-Type':'application/octet-stream', 'X-Render-Version':'1',
      'X-Render-Options':encodeURIComponent(JSON.stringify(params)),
    }
    const waitForBusy = async state => {
      for (let i = 0; i < 240; i++) {
        if ((await caps()).busy === state) return
        await delay(50)
      }
      assert.fail('render slot did not reach the expected state')
    }
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.equal((await caps()).available, true)
    for (const path of ['/', '/index.html']) {
      const page = await fetch(origin + path)
      assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin')
      assert.match(await page.text(), /name="frame-render" content="enabled"/)
    }
    assert.equal((await fetch(origin + '/unsupported.txt')).status, 404)
    const bad = await fetch(endpoint, {method:'POST', headers:{...headers, Origin:'null'}, body:'invalid'})
    assert.equal(bad.status, 403)
    assert.equal(bad.headers.get('access-control-allow-origin'), null)
    assert.equal(typeof (await bad.json()).error, 'string')
    const broken = await fetch(endpoint, {method:'POST', headers, body:Buffer.alloc(64)})
    assert.equal(broken.status, 400)
    await waitForBusy(false)
    const held = request(endpoint, {method:'POST',headers:{...headers, 'Content-Length':128}})
    held.on('error', () => {})
    held.write(Buffer.alloc(32))
    try {
      await waitForBusy(true)
      const other = await fetch(endpoint, {method:'POST',headers,body:Buffer.alloc(64)})
      assert.equal(other.status, 429)
    } finally { held.destroy() }
    await waitForBusy(false)
    const body = await imagePackage()
    const cancel = new AbortController()
    const interrupted = fetch(endpoint, {method:'POST',headers,body,signal:cancel.signal})
    const aborted = assert.rejects(interrupted, {name:'AbortError'})
    // Wait for a fully uploaded and inspected project to enter the browser
    // phase, then simulate a real client disconnect during rendering.
    for (let i = 0; i < 120; i++) {
      const job = (await readdir(dir)).find(name => name.startsWith('vedit-render-'))
      if (job && (await readdir(join(dir, job))).includes('output')) break
      await delay(10)
    }
    assert.equal((await caps()).busy, true)
    cancel.abort()
    await aborted
    await waitForBusy(false)
    assert.deepEqual((await readdir(dir)).filter(name => name.startsWith('vedit-render-')), [])
    const advertised = (await caps()).codecs
    assert.ok(advertised.includes('avc'))
    // H.265 runs only where this Chrome passed the hardware encoder probe.
    const variants = [{format:'mp4', codec:'avc'}, {format:'webm', codec:'vp9'},
      ...(advertised.includes('hevc') ? [{format:'mp4', codec:'hevc'}] : [])]
    for (const {format, codec} of variants) {
      const sent = {...params, format, ...(codec === 'hevc' ? {codec} : {})}
      const options = encodeURIComponent(JSON.stringify(sent))
      const res = await fetch(endpoint, {method:'POST',headers:{...headers,'X-Render-Options':options},body})
      if (!res.ok) assert.fail(res.status + ' ' + await res.text())
      assert.equal(res.headers.get('content-type'), 'video/' + format)
      const result = await res.arrayBuffer()
      assert.equal(result.byteLength, Number(res.headers.get('content-length')))
      const input = new Input({formats:ALL_FORMATS, source:new BufferSource(result)})
      try {
        const video = await input.getPrimaryVideoTrack()
        if (format === 'webm') assert.match(await video.getCodec(), /^vp[89]$/)
        else assert.equal(await video.getCodec(), codec)
        assert.equal(await video.getCodedWidth(), 320)
        assert.equal(await video.getCodedHeight(), 180)
        assert.ok(Math.abs(await input.computeDuration() - .5) < .01)
      } finally { input.dispose() }
      await waitForBusy(false)
    }
  })
}
