# 帧序与外部助手

本机助手提供受限的标准输入输出 MCP 服务。用户在外部 Agent 下达指令，帧序在已配对的网页标签里定位、检索、试算并等待用户确认。安装扩展只对单位托管的 HTTPS 页面有用。本机工作台可以直接配对。

## 本机使用

1. 在支持 Node.js 24 的电脑上解压完整程序，安装 Chrome。从源码启动时先在项目根目录执行 `npm ci`、`npm run build`。已有构建和依赖的发行包可以跳过这两条命令。
2. 运行 `node server/assistant.mjs`，打开 <http://127.0.0.1:5191/>。导入工程或使用示例。普通静态站、纯渲染服务和配置了外部站点源的机房服务默认不能启动本机桥接。旧工作台的项目可用 Ctrl + S 下载后再导入。
3. 在自己的 MCP 客户端新增一个本机 stdio 服务。可执行程序填 Node 的绝对路径，参数填本地安装目录中的 `server/mcp.mjs`、`--port` 和 `5191`。下方路径仅供替换。若设置了 `RENDER_PORT`，两端使用相同的端口。
4. 让助手调用 `editor_connect`。在「AI 剪辑助手 → 连接」输入返回的 8 位数字，选择是否允许检索文稿，再点击「仅配对此工程」。配对码只使用一次，两分钟后过期。客户端显示名由对端提供，不代表已经验证身份。只接受自己刚刚发起的配对。
5. 先尝试「查看当前工程的时长和画幅，提议改成 9∶16，并在第 2 秒放一个标记。请求我审阅，等我确认」。在工作台审阅提案，选择放弃、另存为副本或应用到当前工程。完成后可用工具栏撤销整轮编辑。
6. 要结束授权，点击「断开并撤销待审提案」。离开页面、切换工程、停止客户端或服务会断开连接。服务会清除失联会话，一轮配对最长 30 分钟。需要新权限时，先断开再按新范围配对。

### 客户端配置参考

[Codex MCP](https://developers.openai.com/codex/mcp/) 的 TOML 片段示意。保留已有配置。

```toml
[mcp_servers.framecut_ai]
command = 'C:\Program Files\nodejs\node.exe'
args = ['D:\FrameCut-AI\server\mcp.mjs', '--port', '5191']
```

[Claude Code MCP](https://code.claude.com/docs/en/mcp) 和 [Antigravity MCP](https://antigravity.google/docs/mcp/) 的 JSON 配置示意。不同客户端的文件位置和外层对象以各版本文档为准。

```json
{
  "mcpServers": {
    "framecut_ai": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": ["D:/FrameCut-AI/server/mcp.mjs", "--port", "5191"]
    }
  }
}
```

该命令由 MCP 客户端拉起并保持运行。单独在终端执行会等待来自 stdin 的 JSON-RPC 请求。不要在对话中输入 API 密钥、登录令牌、系统口令或浏览器会话信息。MCP 连接不需要再向帧序传入外部 Agent 的模型密钥。Agent 使用的模型可能在云端，配对前请核对单位对文稿外传的要求。

## 让外部 Agent 使用剪辑技能

从 2.3 起，连接帧序 MCP 的 Agent 可以按需查阅随程序发布的 Skills。升级后重启客户端中的帧序 MCP 服务，刷新工具列表。客户端无需另外安装技能文件。

仅查阅方法时，请 Agent 调用 `editor_list_skills` 浏览名称、用途和示例，再将目录中的 `id` 交给 `editor_read_skill`。这两个工具只读当前版本附带的说明，无需配对，不访问编辑器或工程，也不接收文件路径。

要实际剪辑，可在配对后告诉 Agent「先看当前工程和文字技能，把标题里已有的渐变方向统一为从左到右，保留配色和字幕，提交给我审阅」。Agent 可以用 `editor_get_context` 核对图层，用 `editor_read_skill` 读取 `{"id":"framecut-text"}` 的指导，再按当前工具支持的字段生成 `edit_propose` 提案。技能不会扩大文稿授权，也无法代替用户确认提案。

## 工具范围

| 工具 | 参数与限制 |
| --- | --- |
| `editor_list_skills` | 无参数。返回 `skills` 列表，每项含 `id`、`title`、`description` 和 `example` |
| `editor_read_skill` | 仅接受目录中的 `id`。返回该项的基本信息和 `guide` 操作指导 |
| `editor_connect` | 无参数。获得一次性配对码或查询当前配对状态 |
| `editor_get_context` | 无参数。返回画幅、时长、播放头、轨道片段摘要和编辑版本 |
| `transcript_search` | `query` 为检索词，可选 `limit` 在 1 到 30 间。需要单独勾选文稿权限。只使用本轮返回的语句 ID |
| `timeline_locate` | `time` 为非负秒数。仅可定位当前工程，隐藏页面、弹窗和越界操作会被拒绝 |
| `edit_propose` | `instruction` 必填。可加结构化 `actions`，每轮最多 60 项。返回 `planId` 和 `taskId` |
| `edit_request_review` | `planId` 须属于此次配对。只能请求审阅 |
| `task_status` 和 `task_cancel` | `taskId` 须属于此次配对。只能取消未决提案 |
| `export_preflight` | 无参数。仅在用户浏览器检查导出条件 |

例如调用 `edit_propose` 时传以下工具参数。

```json
{
  "instruction": "重排为竖版，在第二秒添加标记，字幕使用新闻样式",
  "actions": [
    { "op": "ratio", "ratio": "9:16" },
    { "op": "mark", "time": 2 },
    { "op": "captions", "style": "news" }
  ]
}
```

可用动作包括按原话组接、裁切、拆分、交换、标题、字幕文字校正、转场、调色、音量、淡化和画面运动。2.2 增加相邻转场、滤镜和特效库、画中画、关键帧、抠像、声音和文字排版，以及轨道、区间、工程属性、素材插入和片段编辑。编号使用本轮初始工程中的 `clip`、`track`、`asset` 或主轨镜头 `index`，同一批操作不会按删除后的顺序重新编号。使用 `tools/list` 查看各动作的完整 JSON Schema。所有时间单位均为秒，镜头编号从 1 开始。组接使用 `assemble` 作为第一项操作，`ids` 只接受本次连接查询得到的语句 ID。字幕纠正和组接需要文稿授权。

维护者更新动作参数、说明或内置目录后，在源码仓库运行 `npm run sync:edit-schema` 同步 MCP 结构。更新技能后运行 `node scripts/sync-skills.mjs` 生成 `server/edit-skills.json`，再运行测试并重新构建。外部 Agent 读取技能时只会收到通用指导和「外部 MCP」部分。MCP 只创建提案。浏览器在接收时还会验证参数范围、效果名称、轨道和选区。

没有工具可直接应用剪辑、代替用户同意、启动任意命令、读取本机路径、上传原片、导出成片、发布或送审。调用失败时检查原工程是否被修改、素材是否存在、轨道是否锁定。只在需要时再提一次有效的新方案。

## 单位托管网页使用 Chrome 扩展

扩展只对一个配置好的 HTTPS 源开放，不请求全站访问权。安装不会在用户登录后自动启用模型请求。页面与扩展只交换严格限定的 JSON。扩展通过 [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) 启动本机宿主。宿主仅向 `127.0.0.1` 上固定端口的帧序助手发请求，外部站点无法选择本机路径、工具可执行文件或任意代理目标。个人 API 支持自定义 HTTPS 基础地址，无需预先登记域名。授权前务必在扩展中核对目标地址，只有信任该服务时才授权本机助手向它发送密钥。

**信任范围**　只为单位审核过的 HTTPS 站点安装扩展。该网页本身会处理输入的文稿和个人模型配置。扩展保护本机授权边界，无法阻止网页自身读写用户主动输入网页的内容。所在站点须禁止非受信脚本和第三方注入。企业模型和审校依旧走站点同源接口。

### 准备安装

1. 保持本机助手运行。在每台用户电脑的帧序安装目录，执行下方第一条命令，把示例域名换成工作台的准确 HTTPS 源。可以带非标准端口，不接受通配符、路径、用户名或查询参数。
2. 在 `chrome://extensions` 开启开发者模式，选择「加载已解压的扩展程序」，选择命令输出的用户目录下的 `.framecut-editor/native/extension`。原始源码目录尚未生成域名策略，不能直接加载。生产环境请由管理员按浏览器策略分发审核过的扩展。
3. 在 Chrome 复制帧序扩展的 32 位 ID，替换第二条命令中的示例值。绑定操作会生成只接受该 ID 的宿主清单和固定启动器。上面的两个命令不会改动注册表。

```powershell
node scripts/native-setup.mjs prepare https://editor.example.com
node scripts/native-setup.mjs bind abcdefghijklmnopabcdefghijklmnop 5191
```

4. Windows 上由用户或管理员核对清单后选择执行下面的注册脚本。脚本只针对当前用户 Chrome 的 `com.framecut.editor` 宿主注册项，操作前会询问。支持 `-WhatIf`。请勿关闭系统的执行策略。macOS 或 Linux 可由管理员将命令输出的宿主清单安装到当前用户的 [Chrome NativeMessagingHosts 目录](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location)。

```powershell
.\scripts\register-native.ps1
```

5. 浏览器工具栏固定「帧序本机连接器」，刷新指定 HTTPS 网页。进入「AI 剪辑助手 → 连接」，填入扩展 ID，点击「连接本机扩展」。在同一标签页点工具栏的帧序图标，核对站点和端口，在扩展弹窗输入网页显示的 **6 位数字**。一次仅授权这个标签页 30 分钟。
6. 如需使用外部 MCP，继续按前述流程在编辑器输入 **8 位 MCP 配对码**。点击浏览器工具栏显示「审」的扩展图标，确认是否允许及是否包括文稿。两种配对码用途不同。
7. 使用个人 API 的 Chat Completions 或 Responses 协议时，输入密钥、填写服务基础地址，点击「获取模型」。地址留空默认使用 `https://api.openai.com/v1`。只填根地址时自动补 `/v1`，例如 `https://ai.example.com/` 会查询 `https://ai.example.com/v1/models`。自定义路径按原样使用，例如 `https://ai.example.com/team/v2` 会查询 `/team/v2/models`。请勿填写带有凭据、查询参数、片段或 `/models`、`/chat/completions`、`/responses` 等接口后缀的地址。在扩展中核对站点、协议和实际目标地址，批准本次查询。本次只获取模型 ID，不发送工程、文稿或提示词。获取列表不能代替生成能力测试。
8. 首次向个人模型、Ollama 或本机 Agent 发送文本时，打开扩展核对接收方、模型与原文。默认「允许本次」。如希望同一目标后续免确认，可在扩展勾选「本次配对内信任此对话模型」，再点「允许并信任」。网页中的权限设置不能代替这一步。拒绝或超时不会自动切换到其他模型。

### 查看和撤销扩展信任

扩展工具栏显示「信」时，当前标签页可以向已信任的目标继续发送文本，可能产生费用。个人 API 绑定同一协议、实际目标地址和模型 ID，Ollama 绑定本机模型 ID，Codex、Claude Code 和 Antigravity 各自按 Agent 名称授权。**Agent 的实际模型和云端服务由该 Agent 决定**。切换接收方、模型或地址时请重新核对。获取模型列表和 MCP 配对始终独立确认。扩展信任不授予应用剪辑提案的权限。

每个配对只保留一个信任目标，选择新的信任会替换旧目标。点击工具栏的帧序图标可查看目标与到期时间，点「撤销信任」恢复逐次确认，无需断开连接。信任仅保存在本次配对的扩展内存中，刷新或关闭网页、断开连接、配对满 30 分钟后自动失效。授权不会延长原配对期限。

### 更新和卸载

换域名、扩展 ID、安装位置或端口后须重新生成并核对安装文件。已安装旧版扩展的用户应重新执行准备和绑定命令，在 Chrome 扩展管理页重新加载扩展，刷新工作台再配对。

卸载时先关闭已连接的网页，Windows 在安装目录执行 `.\scripts\register-native.ps1 -Uninstall` 并确认。随后在 Chrome 移除扩展。脚本保留用户配置文件，供管理员核对。

### 测试与故障定位

- `node --experimental-strip-types --test tests/bridge*.test.mjs` 覆盖真实 stdio 子进程、配对、项目隔离、撤销、超时、原生宿主消息帧、配置生成和模拟扩展审批。测试使用临时目录，不安装到个人浏览器。
- `npm run test:e2e` 中的 `tests/mcp-editor.spec.mjs` 在独立回环端口打开真实工作台，检查检索权限、提案、审阅、应用、撤销、关闭客户端和未发送渲染请求。
- 真实 Chrome 安装还需在目标设备按上面的 8 步验收。出现「未连接」先确认本机助手已启动、当前网页为登记的站点、端口相同、扩展 ID 和宿主清单一致。检查浏览器是否禁用未托管的扩展。当前没有供外网访问的公共 MCP 地址，切勿把本机回环端口直接映射到公网。
