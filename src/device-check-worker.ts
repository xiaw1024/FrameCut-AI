// Exercise the same module-worker and transferable-buffer path as audio
// processing. Only a four-byte test marker enters this isolated context.
self.onmessage = async ({data}:MessageEvent<Uint8Array>) => {
  let blob = false
  try {
    const bytes = new Uint8Array(await new Blob([data.slice()]).arrayBuffer())
    blob = bytes.length===4 && bytes[0]===37 && bytes[3]===19
  } catch { /* Blob APIs can be restricted independently of workers. */ }
  let wasm = false
  try {
    await WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0]))
    wasm = true
  } catch { /* A worker can have a stricter policy than the main page. */ }
  self.postMessage({marker:data[0],blob,wasm})
}
