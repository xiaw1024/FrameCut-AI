# 帧序 2.3 · 本机助手与渲染服务

本版内置六项剪辑技能。前端和 MCP 已带有技能内容，运行时无需安装额外插件。随包的 `skills` 目录包含可移植的技能定义。升级时请一起更新前端、服务端和本机 MCP 进程，操作见[工作台指南](../docs/AI工作台.md)和 [MCP 说明](../docs/MCP.md)。

## 选择入口

- 要在本人电脑接入 Agent、MCP、个人 API 或 Ollama，安装 Node.js 24 和 Chrome，完整解压后双击 `启动AI剪辑.cmd`。其他系统运行 `node server/assistant.mjs`。打开 <http://127.0.0.1:5191/>，选择「打开示例工程 → AI 剪辑助手」。本机启动器同时包含渲染服务。请勿将此端口转发给其他用户。
- 部署到单位服务器请使用下方的渲染服务入口。在启用外部访问前配置 HTTPS 反向代理、身份认证、授权和限流。保持本机个人功能关闭，由管理员选择启用哪些企业服务。代理必须清除客户端自带的 `X-FrameCut-Role`，再依据登录身份注入可信角色。禁止公开转发本机助手。
- 单位模型调用、图片生成、缩略图检索及三审三校建稿需要另行配置。渲染单进程一次一个任务，文本推理有独立内存队列。对话默认直接发送并应用可撤销的改动，用户可在助手的「权限」中调整。发送缩略图、生成配图、审校建稿及上传渲染仍分别确认。模型、代理和审校平台的日志与数据保留策略需由管理员核准。

对话流经过反向代理时，请为 `POST /api/ai/v1/generate` 关闭响应缓冲，透传 `Accept` 并设置足够的读取超时。页面会等待已验证的完整响应再执行剪辑。

请阅读工作台指南、模型接入和 MCP 说明。发行包在根目录的 `docs/` 中提供这些文件。源码仓库见 [工作台指南](../docs/AI工作台.md)、[模型接入](../docs/模型接入.md) 和 [MCP](../docs/MCP.md)。

## 视频渲染

服务使用 Node.js、playwright-core 和渲染主机上的 Google Chrome。打开编辑器不会自动上传素材。用户在导出面板选择服务器渲染并确认后，浏览器才提交选中区间所需的工程包。素材按完整源文件发送，其中可能含有被裁掉的片段、内嵌音轨和文件元数据。

## 本机启动

独立发行包已含前端与运行依赖。请先安装 Node.js 和 Google Chrome，使用普通用户解压整个包。Windows 双击 `启动渲染服务.cmd`，其他系统在解压目录执行 `node server/render-service.mjs`。本机已用 Node.js 24 验证。用普通权限运行，保留 Chrome 的沙箱功能。

从源码构建时，在 video-editor 根目录执行以下命令。独立发行包可以跳过这一步。

```powershell
npm.cmd ci
npm.cmd run build
node server/render-service.mjs
```

打开 <http://127.0.0.1:5190/>。服务只绑定 IPv4 回环地址 127.0.0.1。按 Ctrl+C 退出。切换端口、浏览器或主机之前，先在原页面按 Ctrl+S 下载 .vedit 工程，到新地址选择「项目 → 打开工程」。端口冲突时可指定另一个端口。

```powershell
$env:RENDER_PORT = '5195'
node server/render-service.mjs
```

服务在启动时读取 dist 资源目录和 Chrome 安装状态。重新构建应用或安装 Chrome 后请重启服务。服务在返回首页 HTML 时启用 frame-render 标记，磁盘上的静态构建仍保留 disabled。直接托管 dist 或使用 Vite 开发服务器时不会启用此接口。

## 经认证的 HTTPS 反向代理

内置服务没有账号、租户或身份认证功能。若要给其他机器使用，应在同一台主机上由反向代理终止 HTTPS，在代理层对整个站点实施身份认证、权限控制和访问频率限制。服务本身仍只监听 127.0.0.1。使用单独的低权限操作系统用户，保留 Chrome 沙箱，限制进程内存、CPU、磁盘空间和对外网络访问。不要将回环端口直接映射到公网。

例如站点的外部源是 https://editor.example.com，可这样启动。

```powershell
$env:RENDER_ORIGIN = 'https://editor.example.com'
node server/render-service.mjs
```

- RENDER_ORIGIN 接受一个 HTTPS 源，可带非标准端口，不带路径、凭据、查询参数或锚点。以域名根路径提供应用和 API。
- 反代固定转发到 http://127.0.0.1:5190，向后端保留外部 Host、原始 Origin、Sec-Fetch-Site、Content-Length、Content-Type、X-Render-Version 和 X-Render-Options。非标准端口写进 Host。不要用配置值覆盖用户传来的 Origin。
- 服务要求 Host 与允许的源完全匹配。POST 必须带对应 Origin。转发头 X-Forwarded-Host 和 X-Forwarded-Proto 不参与判断。跨站请求和跨域预检会被拒绝，不提供 CORS。
- 保持请求体原始字节及其长度，避免分块传输、压缩或 Expect 握手。代理端请求上限可设为 32 GiB。上传期间 60 秒收不到数据即中断；整体上传时限为 15 分钟加每 MiB 1 秒，相当于平均不低于 1 MiB/s。其他接口的请求体仍需在 60 秒内传完。代理读取等待时间应长于渲染超时：至少 15 分钟，长片为导出时长的 3 倍（1 小时成片约 3 小时）。成片最大 10 GiB，关闭上传和响应落盘缓存，并把客户端断连传递给上游。
- 用户的媒体仍包含文件原始内容和可能的内嵌元数据。避免记录请求体、媒体内容和渲染结果。只向获授权用户开放。

## API v1

GET /api/render/v1/capabilities 返回 JSON。available 表示本地发现渲染入口与 Chrome，实际编解码支持取决于当前浏览器和设备。codecs 列出服务器可用的 MP4 视频编码：始终含 avc（H.264）；服务启动时 Chrome 能用硬件编码器编出一帧 H.265 才含 hevc。设置环境变量 RENDER_HEVC=0 可关闭该检测。busy 为 true 时请稍后重试。

| 字段 | 值 |
| --- | --- |
| version | 1 |
| formats | mp4、webm |
| codecs | avc，检测通过时加 hevc |
| maxUploadBytes | 34359738368（32 GiB） |
| maxOutputBytes | 10737418240（10 GiB） |
| maxDuration | 3600 秒，按选取的区间计算 |
| maxWidth / maxHeight | 各 2560 像素 |
| maxPixels | 3686400，适用于项目和输出 |
| maxFps | 60 |

POST /api/render/v1/export 只接受同源二进制请求。请求头如下。

| 请求头 | 值 |
| --- | --- |
| Origin | 与站点源一致，由浏览器提供 |
| Content-Type | application/octet-stream |
| Content-Length | 原始字节数，由浏览器提交 Blob 时提供 |
| X-Render-Version | 1 |
| X-Render-Options | encodeURIComponent(JSON.stringify(options))，上限 4096 字节 |

options 仅含 width、height、format、bitrate、可选的 codec 和 range。codec 只用于 mp4，取 avc 或 hevc，省略时为 avc；请求 hevc 但服务器未检测到硬件编码时返回 400。宽高为大于等于 2 的偶数，码率为 1000000 至 32000000 的整数，单位 bit/s。range 可省略、为 null 或为包含 start 与 end 的对象，单位为项目时间轴秒数。示例参数如下。

```json
{"width":1280,"height":720,"format":"mp4","bitrate":6000000,"range":{"start":1,"end":6}}
```

请求体为前端 renderPackage 返回的精简 .vedit 二进制。文件头包括 VEDIT001、4 字节小端清单长度和 UTF-8 JSON 清单，其后是按顺序内嵌的媒体原始字节。接口不接受文件路径、脚本、命令、外部媒体 URL 或自定义浏览器参数。成功返回 200 和 video/mp4 或 video/webm 字节。接口错误为 JSON 对象，其中 error 是可显示的字符串。常见状态包括 400 参数或工程错误、403 来源不符、413 超限、415 内容格式错误、422 无法编码、429 正忙、503 环境不可用、504 超时。

## 隔离与清理

每次只允许一个任务。上传和输出使用系统临时目录下由服务端随机创建的私有子目录，文件名固定为 input 和 output。进入渲染前先检查工程文件头、媒体长度、输出尺寸、码率、帧率、区间和预计输出大小。随后启动独立的无头 Chrome 和离线浏览器上下文。渲染页只允许从 Playwright 拦截器读取内置资源，不能请求 API 或外部网络。工程输入以文件引用交给渲染页（Playwright 只传递本机路径），Chrome 按需从磁盘读取，不把整个工程读入内存。成片按位置分块写回 output，写入通道仅存在于本次拦截器内。临时目录需为一次任务预留上传大小加成片大小的空间，最大约 42 GiB。页面禁用 IndexedDB 和服务工作线程。

任务完成、超时、失败、主动断连或正常停止服务时，服务关闭渲染浏览器并清除本次临时文件。断电或强制终止进程可能遗留系统临时文件。生产部署可为服务账户单独配置临时目录和保留策略。

## 验证

在源码目录中运行测试。纯单元测试无需启动服务。集成测试需要构建好的 dist 和本机 Chrome，自动使用随机回环端口，以合成色块验证实际渲染、两种视频容器（检测到硬件编码时含 H.265）、文件引用输入与分块输出、并发拒绝、取消与清理。

```powershell
node --experimental-strip-types --test tests/render-service.test.mjs
$env:RENDER_SERVICE_INTEGRATION = '1'
node --experimental-strip-types --test tests/render-service*.test.mjs
```
