# 普通话离线识别

此目录随应用静态部署。保留文件名和相对位置，使用 HTTP 或 HTTPS 提供服务。WebAssembly 文件使用 `application/wasm`，模型压缩包按原始字节返回，不要为该文件手动设置 `Content-Encoding: gzip`。浏览器首次启动识别时从当前站点加载约 45.3 MiB，工作线程通过 IndexedDB 缓存解压后的模型。使用本地服务时可断开外网，远程部署仍需能访问站点静态资源。请使用支持 WebAssembly、IndexedDB 和 WebCodecs 的近期浏览器，线上使用 HTTPS。

工具读取用户选择的时间轴音视频片段，按裁剪范围分段解码，在独立 Web Worker 内识别原声。识别不请求麦克风，也不上传媒体或识别文本。声音很小、背景嘈杂、方言及专有名词可能产生错误。模型输出中文词和时间戳，应用按停顿和字数切分，可在时间轴校对。压缩格式的实时解码能力取决于浏览器，只有不超过 300 秒且不超过 32 MiB 的素材会尝试整文件 Web Audio 兼容解码。

## 来源和许可

- [Alpha Cephei Vosk 模型列表](https://alphacephei.com/vosk/models) 中的 [vosk-model-small-cn-0.22.zip](https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip)，Apache License 2.0。发布包将原 ZIP 无损重新打包为单顶层目录的 tar.gz，模型文件内容保持不变。
- [@lichess-org/vosk-browser 0.0.3](https://www.npmjs.com/package/@lichess-org/vosk-browser/v/0.0.3) 发行包的 `dist/vosk.worker.js` 和 `dist/vosk.wasm`，原样使用。可由 [上游仓库](https://github.com/lichess-org/vosk-browser) 获取源码。许可为 Apache License 2.0，版权和依赖声明见同目录 [NOTICE](./NOTICE)，完整许可证见 [LICENSE](./LICENSE)。
- 验证使用 [Sherpa 公开普通话测试录音](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23/resolve/main/test_wavs/0.wav)，仅用于本地测试，未随应用分发。

## SHA-256 校验值

| 文件 | SHA-256 |
| --- | --- |
| 上游 ZIP | 3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba |
| vosk-model-small-cn-0.22.tar.gz | 7f08b79cfc910f9a16814afbd51644cacacf561867c42df449c6116ffbb95681 |
| vosk.wasm | e2a33196eacd6cd7d863392f877b9360664d7614ce97cddf9de5b5e637e2ccf9 |
| vosk.worker.js | 24c215a4e2ab2288541596f43c8fd789b4c23c9a1ebe8e09e16da871176a82eb |
