import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectProject, limits, parseExport, RenderError } from '../server/contract.mjs'
import { validateOrigin, renderTimeout, uploadTimeout } from '../server/render-service.mjs'

const options = {width: 1920, height: 1080, format: 'mp4', bitrate: 2e6}
const headers = {
  'content-type': 'application/octet-stream',
  'content-length': '640',
  'x-render-version': '1',
  'x-render-options': encodeURIComponent(JSON.stringify(options)),
}

test('render contract allows only the versioned binary envelope with JSON options', () => {
  assert.deepEqual(parseExport(headers), { size: 640, options })
  for (const override of [
    {'x-render-version':'0'}, {'content-type':'text/plain'}, {'content-encoding':'gzip'},
    {'transfer-encoding':'chunked'}, {'x-render-options':'%'},
    {'content-length':undefined}, {'content-length':String(limits.maxUploadBytes+1)},
  ]) assert.throws(() => parseExport({...headers, ...override}), RenderError)
})

test('server limits allow one hour of 2K output up to 10 GiB, and H.264 / H.265 only inside MP4', () => {
  assert.equal(limits.maxOutputBytes, 10 * 1024 ** 3)
  assert.equal(limits.maxUploadBytes, 32 * 1024 ** 3)
  const big = {...headers, 'content-length':String(limits.maxUploadBytes)}
  assert.equal(parseExport(big).size, 32 * 1024 ** 3)
  assert.throws(() => parseExport({...big, 'content-length':String(limits.maxUploadBytes + 1)}), {status:413})
  // Uploads get 15 min plus 1 s per MiB; rendering gets 15 min or 3× the exported duration.
  assert.equal(uploadTimeout(256 * 1024 ** 2), 900_000 + 256_000)
  assert.equal(uploadTimeout(limits.maxUploadBytes), 900_000 + 32 * 1024 * 1000)
  assert.equal(renderTimeout(60), 900_000)
  assert.equal(renderTimeout(3600), 3 * 3600_000)
  assert.equal(limits.maxDuration, 3600)
  assert.equal(limits.maxPixels, 2560 * 1440)
  const parse = patch => parseExport({...headers, 'x-render-options':encodeURIComponent(JSON.stringify({...options, ...patch}))})
  assert.equal(parse({width:2560, height:1440, codec:'hevc'}).options.codec, 'hevc')
  assert.equal(parse({codec:'avc'}).options.codec, 'avc')
  for (const patch of [{format:'webm', codec:'hevc'}, {format:'webm', codec:'avc'}, {codec:'av1'}, {codec:''}, {codec:null}]) {
    assert.throws(() => parse(patch), RenderError, JSON.stringify(patch))
  }
})

test('render options enforce codec, bitrate, geometry and range limits', () => {
  for (const patch of [
    {format:'mov'}, {bitrate:0}, {bitrate:32e6+1}, {width:641}, {height:0},
    {width:2560, height:1442}, {height:2600}, {range:{start:1, end:1}},
    {range:{start:1, end:3, unexpected:true}}, {url:'unsupported'}, {path:'unsupported'},
  ]) {
    const value = encodeURIComponent(JSON.stringify({...options, ...patch}))
    assert.throws(() => parseExport({...headers, 'x-render-options':value}), RenderError)
  }
})

function check({props, range, assets = [], extra = 0, bitrate = 2e6} = {}) {
  const project = {
    width:1920, height:1080, fps:30, clips:[{start:0,duration:4000}], tracks:[], ...props,
  }
  const text = Buffer.from(JSON.stringify({project, assets}))
  const data = Buffer.alloc(12 + text.length + extra)
  data.write('VEDIT001')
  data.writeUInt32LE(text.length, 8)
  text.copy(data, 12)
  const file = {
    async read(buffer, offset, length, position) {
      return {bytesRead:data.copy(buffer, offset, position, position+length)}
    },
  }
  return inspectProject(file, {size:data.length, options:{...options, bitrate, range}})
}

test('only a valid selected range counts against the duration and output quota', async () => {
  assert.deepEqual(await check({range:{start:810,end:1200}}), {seconds:390})
  // A one-hour export at 2K "high" (21.3 Mbit/s) fits in 10 GiB.
  assert.deepEqual(await check({range:{start:0,end:3600}, bitrate:21333333}), {seconds:3600})
  await assert.rejects(check(), {status:413})
  await assert.rejects(check({range:{start:1,end:4001}}), {status:400})
  await assert.rejects(check({range:{start:0,end:3601}}), {status:413})
  await check({range:{start:0,end:2600}, bitrate:32e6})
  await assert.rejects(check({range:{start:0,end:2700}, bitrate:32e6}), {status:413})
  await assert.rejects(check({props:{fps:61}}), {status:413})
})

test('embedded media must be completely accounted for before launching Chrome', async () => {
  const range = {start:0,end:1}, assets = [{kind:'image',size:10}]
  await check({range,assets,extra:10})
  await assert.rejects(check({range,assets,extra:9}), {status:400})
  await assert.rejects(check({range,assets,extra:11}), {status:400})
  await assert.rejects(check({range,assets:[{...assets[0],url:'not-an-embedded-asset'}],extra:10}), {status:400})
})

test('top-level cross-port/cross-site document navigation is allowed while API, iframe and POST remain strictly same-origin', () => {
  const origins = new Set(['http://127.0.0.1:5191', 'http://localhost:5191'])
  const base = { host: '127.0.0.1:5191' }
  // Clicking a link from another port or chat app opens `/` cleanly.
  assert.doesNotThrow(() => validateOrigin({
    method: 'GET', url: '/',
    headers: { ...base, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
  }, origins))
  assert.doesNotThrow(() => validateOrigin({
    method: 'GET', url: '/index.html?from=chat',
    headers: { ...base, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
  }, origins))
  // API, iframe, cors fetch and POST must still be rejected.
  for (const req of [
    { method: 'GET', url: '/api/render/v1/capabilities', headers: { ...base, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } },
    { method: 'GET', url: '/', headers: { ...base, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' } },
    { method: 'GET', url: '/', headers: { ...base, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } },
    { method: 'POST', url: '/', headers: { ...base, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } },
  ]) {
    assert.throws(() => validateOrigin(req, origins), { status: 403 })
  }
})
