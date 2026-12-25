<div align="center">

<img src="./public/icon.svg" width="80" height="80" alt="FrameCut AI Logo" />

# FrameCut AI · 帧序

**本地优先的浏览器多轨 AI 视频剪辑工作台**

无需云端上传、无需安装 FFmpeg，在浏览器内完成专业多轨剪辑、WebGL 2 特效合成、本地语音转字幕、人像抠像、2K/H.265 导出，并原生集成 **AI 对话剪辑助手**、**剪辑 Skills** 与 **MCP 协议**。

<p>
  <a href="./README.md"><strong>简体中文</strong></a> ·
  <a href="./README.en.md">English</a> ·
  <a href="./docs/AI工作台.md">AI 工作台指南</a> ·
  <a href="./docs/模型接入.md">模型与 Agent 接入</a> ·
  <a href="./docs/MCP.md">外部 MCP 配对</a> ·
  <a href="./server/README.md">服务端部署</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Version-2.4.0-2fb8af?style=flat-square" alt="Version 2.4.0" />
  <img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Ready-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Engine-WebGL%202%20%2B%20WebCodecs-ff6b35?style=flat-square" alt="WebGL 2 & WebCodecs" />
  <img src="https://img.shields.io/badge/AI-Skills%20%2B%20MCP-7c3aed?style=flat-square" alt="AI Skills + MCP" />
  <img src="https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 24+" />
</p>

<br />

<img src="./docs/AI工作台预览.png" alt="FrameCut AI（帧序）AI 剪辑助手与多轨时间线工作台" width="100%" />

</div>

---

## ✨ 为什么选择 FrameCut AI（帧序）？

| 维度 | 核心能力 |
| --- | --- |
| 🔒 **本地优先，隐私可控** | 剪辑、预览、IndexedDB 自动保存、Vosk 本地普通话识别、MediaPipe 人像抠像、音频降噪与 WebCodecs 导出全部默认在浏览器本机完成；外发任何数据均受独立权限边界控制。 |
| 🤖 **对话式 AI 剪辑 + 工作区快捷入口** | 支持流式对话、多步可撤销编辑、提案预览对比与离线本机规则；v2.4 新增**文字 AI 改写**、**字幕检查与分批流式校对**、**导出预检一键定位返回**及片段右键上下文锁定。 |
| 🧩 **内置 6 大剪辑 Skills & 开放 MCP** | 内置标题字幕、时间线转场、调色画面、声音混音、文稿精剪、交付检查 6 项专业技能；通过标准 stdio MCP 无缝对接 **Codex**、**Claude Code**、**Antigravity** 等外部 Agent。 |
| 🎨 **专业级浏览器 NLE 创作引擎** | 基于 Canvas 2D + WebGL 2（3D LUT）+ Mediabunny，内置 **72 款滤镜、82 种特效、12 套组合、40 款转场、56 套文字模板、13 种文字动画**，支持关键帧曲线、画中画、色度抠像与局部蒙版。 |
| ⚡ **最高 2K & H.265，支持混合渲染** | 浏览器支持 MP4（H.264 / H.265）与 WebM 最高 2K（2560 × 1440）直接写盘导出；大工程可按需启用可选本地/服务器渲染服务（单次上传上限 32 GiB，成片上限 10 GiB，全程流式写盘）。 |
| 🎬 **面向真实生产流与后期交接** | 内置按文稿精剪采访、审定稿原话匹配、16:9 / 9:16 / 1:1 / 4:5 批量画幅衍生、SRT / CSV 交付清单，以及 **OpenTimelineIO (`.otio`)** 多轨工程交接。 |

---

## 🖼️ 界面与效果预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./工作台预览.png" alt="多轨剪辑主工作台" />
      <sub><strong>多轨剪辑主工作台</strong> · 直观时间线、实时画幅切换与自动保存</sub>
    </td>
    <td width="50%" align="center">
      <img src="./特效工作台预览.png" alt="滤镜与特效工作台" />
      <sub><strong>72 滤镜 + 82 特效 + 12 组合</strong> · WebGL 2 3D LUT 与局部蒙版</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./转场工作台预览.png" alt="转场工作台" />
      <sub><strong>40 款转场效果</strong> · 素材余量感知、速度曲线与接缝单独试播</sub>
    </td>
    <td width="50%" align="center">
      <img src="./关键帧工作台预览.png" alt="关键帧动画工作台" />
      <sub><strong>关键帧动画系统</strong> · 位置/缩放/旋转/不透明度插值与缓动曲线</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./画中画工作台预览.png" alt="画中画与抠像工作台" />
      <sub><strong>画中画与智能抠像</strong> · 多形状小窗、本地人像分割与色度绿幕</sub>
    </td>
    <td width="50%" align="center">
      <img src="./文字工作台预览.png" alt="文字与字幕工作台" />
      <sub><strong>56 套文字模板与字幕工具</strong> · 13 种动画、样式同步与 SRT 校对</sub>
    </td>
  </tr>
</table>

> 🎞️ **内置可编辑示例工程**：
> - **《山海之间》**（12 秒转场与标题示例）：[观看样片](./山海之间.mp4) · [下载 `.vedit` 工程](./山海之间.vedit)
> - **《山海手记》**（10 秒画中画与关键帧示例）：[观看样片](./山海手记.mp4) · [下载 `.vedit` 工程](./山海手记.vedit)

---

## 🚀 快速开始

### 环境要求

- **Node.js 24+**（源码运行、本机 AI 助手及渲染服务）
- **桌面版 Google Chrome 或 Microsoft Edge**（推荐开启硬件加速，完整支持 WebGL 2 与 WebCodecs）

### 方式一：完整 AI 剪辑体验（推荐 · 含 AI 助手、MCP 与渲染服务）

```bash
git clone https://github.com/xiaw1024/FrameCut-AI.git
cd FrameCut-AI
npm ci
npm run build
npm run serve:assistant
```

在 Chrome 打开 **http://127.0.0.1:5191/**（Windows 发行包用户可直接双击 `启动AI剪辑.cmd`）。

> **30 秒体验对话剪辑**：
> 1. 点击 **「打开示例工程」** → 打开右上角 **「AI 助手」**（无需配置付费密钥，离线 **「本机规则」** 即可体验常用编辑）。
> 2. 输入：`保留前 6 秒，改为竖屏，加标题“山海之间”`。
> 3. 继续追问：`标题换个颜色` → `再换一个` → `再大一点`，或试试 `第2个镜头加飘雪特效`、`给第1个镜头和第2个镜头之间加翻页转场`。
> 4. 在播放器中实时查看变化，点击 **「撤销」** 或按 `Ctrl + Z` 一键回退整轮操作；展开 **「处理记录」** 可追踪每步工具调用与校验结果。

### 方式二：启动常规浏览器编辑器（开发模式）

```bash
npm ci
npm run dev
```

打开 **http://127.0.0.1:5177/**（Windows 用户也可双击 `启动剪辑.cmd`）。

### 方式三：启动带本地渲染服务的编辑器

```bash
npm run build
npm run serve:render
```

打开 **http://127.0.0.1:5190/**（Windows 发行包用户可直接双击 `启动渲染服务.cmd`；也可运行 `npm run stage:render` 生成独立部署目录）。

> ⚠️ **存储隔离说明**：端口 `5177`、`5190` 和 `5191` 在浏览器中拥有各自独立的 IndexedDB 存储。跨端口迁移项目时，请先在原页面按 `Ctrl + S` 下载 `.vedit` 工程包，再到新地址通过 **「项目 → 打开工程」** 导入。

---

## 🤖 AI 剪辑助手、Skills 与 MCP 生态

FrameCut AI 将大模型的理解力与编辑器的确定性校验相结合：**模型提出结构化编辑动作，浏览器本地严格校验时间线、轨道锁与参数范围后再执行可撤销写入**。

### 1. v2.4 工作区原生 AI 快捷入口

除了右侧连续对话助手，高频创作场景均支持就地直达（共享同一套模型连接与权限配置）：

- **文字「AI 改写文案」**：选中未锁定文字即可一键精简、生成新闻/短视频标题或润色，返回最多 3 条候选，采用时仅替换正文，完整保留时码、渐变、描边与动画。
- **字幕「检查与校对字幕」**：打开即在本地零成本检测重叠、停留过短（< 0.5s）、语速过快（> 10 字/秒）、超出 5% 安全区与多余标点空格；接入模型后按每批 15 条自动分批流式校对，支持自定义术语表，涉及数字/日期/否定词自动标红提醒核听。
- **导出「交付前检查 + 定位返回」**：按当前导出范围检查画面空档、可用声音与字幕隐患，点击「定位」自动暂存导出参数并跳转修复，完成后点「返回导出」一键恢复设置。
- **右键直达与上下文锁定**：右键任意片段或文字选择 AI 处理，自动锁定目标对象防止误改其他轨道；锁定文字/字幕时默认附带本条原文，方便直接口语改稿纠错。

### 2. 内置 6 大专业剪辑 Skills

连接模型后点击输入框旁 **「技能」** 即可切换自动组合或指定单项技能；同一套技能也通过 MCP 向外部 Agent 开放：

| 技能 ID | 技能名称 | 典型指令示例 |
| --- | --- | --- |
| `framecut-text` | **标题与字幕** | `把主标题的渐变改成从右往左，副标题和字幕保持原样` |
| `framecut-cut` | **时间线与转场** | `第 2 个镜头接第 3 个时用 12 帧交叉溶解，其他接缝不变` |
| `framecut-look` | **调色与画面** | `第二个镜头加 35% 的青橙电影滤镜，保留已有特效` |
| `framecut-audio` | **声音与混音** | `选中的独立音频调到 70%，末尾淡出半秒` |
| `framecut-story` | **文稿与精剪** | `根据共享文稿，把采访精剪成 30 秒，保留结论和限定条件` |
| `framecut-review` | **成片检查与交付** | `检查成片，列出需要回看的位置，先别改动` |

> 技能源文件位于 `skills/framecut-*/SKILL.md` 及 `agents/openai.yaml`。修改后运行 `npm run sync:skills` 同步前端与 MCP 共用的 `server/edit-skills.json`（生产构建会自动同步）；新增技能需在 `scripts/skill-catalog.mjs` 登记。

### 3. 灵活接入各类模型与本机 Agent

| 接入类型 | 支持范围 |
| --- | --- |
| **离线本机规则** | 无需任何账号或 API 密钥，开箱即用常用文字、画面、节奏建议与交付检查 |
| **个人 API（BYOK）** | OpenAI（Chat Completions / Responses）、Anthropic、Gemini，以及兼容网关（DeepSeek、通义千问 DashScope、火山方舟、智谱等），支持自定义 HTTPS 基础地址与在线拉取模型列表 |
| **本地推理** | **Ollama**（自动检测本地模型，拒绝误发云端模型） |
| **本机 CLI Agent** | 受限沙箱调用 **Codex CLI**、**Claude Code**、**Antigravity CLI** |
| **企业网关（可选）** | 管理员环境变量注入企业对话模型、文生图配图服务、视觉缩略图检索与审校建稿 |

### 4. 外部 MCP 协议对接（Codex / Claude Code / Antigravity）

本机助手内置受限 stdio MCP 服务，支持外部 Agent 查阅技能、检索文稿、定位时间轴并提交待审提案（所有编辑均需用户在网页中确认应用）：

```json
{
  "mcpServers": {
    "framecut_ai": {
      "command": "node",
      "args": ["/path/to/FrameCut-AI/server/mcp.mjs", "--port", "5191"]
    }
  }
}
```

详细配置与托管网页 Chrome 扩展配对流程请参阅：
- 📘 [AI 工作台完整指南](./docs/AI工作台.md)（按稿剪辑、智能取景、栏目模板、批量画幅、OTIO 交接）
- 🔌 [模型与本机 Agent 接入说明](./docs/模型接入.md)（协议配置、密钥保留策略、权限与数据边界）
- 🔗 [外部 Agent 与 MCP 配置手册](./docs/MCP.md)（Codex / Claude Code / Antigravity 与 Chrome 扩展授权）

### 5. 安全与权限设计

- **只问模式**：点击「只问」即可纯讨论方案与脚本，不执行任何剪辑修改。
- **双维度权限**：在右上角「权限」中独立控制 **「调用模型：直接发送 / 发送前确认」** 与 **「应用剪辑：直接应用 / 先看提案」**。
- **零原片外泄**：对话仅传输匿名时间线摘要与文字指令，**不上传原始音视频**；文稿共享默认关闭，缩略图检索、配图、审校交接与服务器导出均需逐次明确确认。

---

## 🎬 核心剪辑功能全览

<details>
<summary><strong>1. 基础多轨剪辑、导入与示例演练</strong>（点击展开）</summary>

### 试剪 12 秒转场工程（《山海之间》）
1. 空白素材库点击 **「打开示例工程」**（已有素材时展开底部「更多示例素材」），创建独立的「山海之间」工程（含 4 张风景照片、可编辑标题和字幕）。
2. 在第 3、6、9 秒分别体验交叉溶解、向左推移和暖色漏光转场；点击转场图标可「试播转场」，双击标题可直接改字、拖动与缩放。
3. 点击播放器下方时码输入 `3` → `Enter` → `I`，再输入 `9` → `Enter` → `O`，开启循环预览 6 秒区间。
4. 点击右上角 **「导出」** 选择「入点至出点」导出；按 `Alt + X` 恢复全轴范围。

### 试试画中画与关键帧（《山海手记》）
在素材库底部点击 **「画中画与关键帧示例」**，在第 1.6 秒选中视频 2 轨道上的海面小窗，打开 **「关键帧」** 拖动菱形调整动画时间，再点 **「画中画」** 切换窗口形状。

### 导入与时间线操作
- 支持点击导入或外部文件拖放（拖至标尺下方按落点插入，拖至播放器按播放头插入）。
- 支持 `Ctrl + B` 分割、拖拽两端修剪、跨兼容轨道拖拽、按住 `Alt` 暂关吸附、`Ctrl + 滚轮` 缩放时间轴。
- 右键支持分割、复制、普通删除与 **波纹删除**（仅前移当前轨道后续片段，不影响字幕与独立配音轨）。
- **分离音频**：自动静音原视频并创建对齐的独立音频片段，继承剪切点、变速、音量与淡入淡出。
- 轨道左侧提供 **锁定、显隐（眼睛）、静音（扬声器）** 控制；偏好设置保存在本机。

</details>

<details>
<summary><strong>2. 关键帧动画系统</strong>（点击展开）</summary>

- 选中视频、图片或文字，按 `K` 或点击菱形记录当前 **位置、缩放、旋转、不透明度**。
- 移动播放头后在画面内直接拖动/缩放或在右侧「变换」修改数值，自动生成关键帧并插值。
- 内置快捷预设：轻推、拉远、向右滑入、渐显、旋转入场、横向摇镜。
- 支持 **匀速、缓入缓出、缓入、缓出、定格** 5 种插值曲线；分割、修剪或变速时自动保留/按比例映射原运动进度。

</details>

<details>
<summary><strong>3. 画中画、本地人像抠像与色度绿幕</strong>（点击展开）</summary>

- **画中画**：一键将素材或当前片段转为小窗，支持原比例、圆形、方形、横屏、竖屏，四角与中心定位，取景偏移、边框、圆角和投影，并可叠加关键帧动画。
- **智能人像抠像（本地 WASM）**：浏览器本地逐帧分割人物，支持阈值、边缘柔化与反选（需 WebAssembly SIMD + WebGL；模型首次按需加载约 9.7 MiB）。
- **色度抠像（绿幕/蓝幕）**：支持绿幕、蓝幕、自定义颜色、屏幕吸管取色、颜色容差与溢色抑制，并支持一键添加独立背景图层。

</details>

<details>
<summary><strong>4. 本地语音转字幕、文稿精剪与音频增强</strong>（点击展开）</summary>

- **智能语音转字幕（本地 Vosk）**：支持单片段或同轨批量普通话本地识别（首次按需加载约 45.3 MiB），可设单条字数上限，按裁剪范围与变速自动对齐生成独立字幕轨，一次撤销。
- **文稿精剪与审定稿匹配**：支持关键词搜索、点击时间码回听、逐词级首尾微调、低置信度（< 75%）自动标记复核、审定稿逐行原话比对，以及非破坏性副本组接。
- **降噪与响度统一**：支持原声/增强对比试听、持续底噪抑制、**−14 / −16 / −18 / −23 LUFS** 目标响度统一及 **−1 dBFS** 采样峰值保护；支持同轨批量原子提交（输出 48 kHz 双声道 WAV）与一键撤销。

</details>

<details>
<summary><strong>5. 40 款转场效果</strong>（点击展开）</summary>

- **40 款转场**覆盖基础、滑动、擦除、运镜、光影、创意 6 大分类，支持搜索、悬停实时预览、收藏与最近使用。
- 以接缝为中心不改变成片总时长（2 帧至 5 秒），优先复用视频裁剪范围外的真实素材余量（Clip Handles），支持自定义速度曲线、单独「试播转场」、「应用到全部接缝」以及一键「合拢」轨道空隙。

</details>

<details>
<summary><strong>6. 56 套文字模板、13 种动画与字幕管理</strong>（点击展开）</summary>

- **56 套可编辑模板**：涵盖标题、字幕、综艺、花字、片头、信息条、角标，支持字体、对齐、字距、行高、自适应画幅换行、描边、渐变、阴影、发光与底色，支持样式复制粘贴与保存自定义模板。
- **13 种文字动画**：打字机、逐字浮现、逐字弹跳、逐字落下、弹性放大、擦亮入场、中间展开、逐字高亮、波浪、呼吸、扫光、摇摆、心跳。
- **字幕工具**：支持 UTF-8 SRT 导入导出、同轨样式一键同步、查找与批量替换，以及跨项目切换时的防过期写入保护。

</details>

<details>
<summary><strong>7. 72 款滤镜、82 种特效、12 套组合与局部蒙版</strong>（点击展开）</summary>

- **72 款滤镜（9 大类）**：质感、电影、人像、胶片、旅行、美食、夜景、氛围、黑白；WebGL 2 下采用本地生成的 3D LUT 加速渲染，支持强度调节与一键同步同轨。
- **82 种特效**：70 种画面特效（运镜、模糊、扭曲、故障、分屏、艺术、光影、氛围、复古、边框）+ 12 种双向出入场动画（亦适用于文字/字幕）。
- **12 套精选组合**：如公路电影、冬日来信、千禧录像、雨夜霓虹等，应用后每层仍可独立排序、停用或调参。
- **局部蒙版与生效范围**：70 种画面特效支持矩形/椭圆局部蒙版与反选（适合马赛克、高斯模糊等），并可精确设定片段内生效起止时间；支持中英文关键词搜索、收藏及长按对比原画。

</details>

<details>
<summary><strong>8. 项目管理、自动保存与备份策略</strong>（点击展开）</summary>

- 顶部项目管理支持新建、搜索、切换、另存副本、下载/导入独立 `.vedit` 工程包（内含源文件，适合备份与跨设备协作）及删除确认。
- 默认通过 **IndexedDB** 自动保存；若多标签页同时编辑同一项目触发冲突，支持一键「另存副本」（`Ctrl + Shift + S`）保留改动并复用本机媒体。

</details>

---

## ⚙️ 本地处理与可选服务器渲染

点击顶栏 **「本机优先」** 或 **「设备受限」** 可随时查看当前浏览器编解码、WebGL 2、内存与存储配额检测状态：

| 处理环节 | 默认运行位置 | 设备受限时的降级与替代方案 |
| --- | --- | --- |
| 素材导入、多轨剪辑、预览、转场、文字、截图 | **浏览器本机** | 不可解码文件提示转码；WebGL 2 不可用时自动切换兼容渲染路径 |
| 普通话转字幕、人像抠像、音频降噪与响度 | **浏览器按需加载** | 缺能力时仅提示替代方式，绝不静默外发音频或画面 |
| 项目草稿、自动保存、工程备份 | **本机 IndexedDB / `.vedit`** | 存储不可用时进入临时编辑模式，提示使用 `Ctrl + S` 下载工程 |
| MP4（H.264 / H.265）、WebM 导出（最高 **2K · 60fps**） | **浏览器 WebCodecs**（支持分块直写磁盘） | 自动校验分辨率/编码组合并给出建议；在启用渲染服务的站点可手动确认后切换 **「服务器导出」** |

### 服务器导出安全与规格说明

- **绝不自动切换**：仅在用户核对文件数量、传输体积、目标站点并勾选同意后才开始上传；更改任何导出参数会自动撤销同意。
- **精确区间打包**：仅打包所选导出区间实际用到的源文件（排除未使用素材、区间外素材、隐藏轨道与静音独立音轨，重复引用仅发一份）。请注意**发送的是完整源文件**，可能含裁掉内容与内嵌元数据，涉密素材请使用本机导出。
- **硬核大工程规格**：单次上传上限 **32 GiB**，成片上限 **10 GiB**，最长 **3600 秒**、最高 **2560 × 1440 / 60 fps**；上传与编码全程流式读写磁盘，不按文件大小占用内存；启动时自动探测 GPU 硬件 H.265 编码能力。详细反代与鉴权配置见 [server/README.md](./server/README.md)。

---

## ⌨️ 常用快捷键

| 操作 | 快捷键 | 操作 | 快捷键 |
| --- | --- | --- | --- |
| 播放 / 暂停 / 循环 | `Space` / `L` | 添加 / 移除关键帧 | `K` |
| 前后移动 1 帧 / 1 秒 | `←` `→` / `Shift + ←` `→` | 添加 / 删除标记 | `M` |
| 跳至开头 / 结尾 | `Home` / `End` | 撤销 / 重做 | `Ctrl + Z` / `Ctrl + Shift + Z` |
| 入点 / 出点 / 清除区间 | `I` / `O` / `Alt + X` | 导入素材 | `Ctrl + I` |
| 分割片段 | `Ctrl + B` | 下载工程 / 另存副本 | `Ctrl + S` / `Ctrl + Shift + S` |
| 删至播放头左 / 右侧 | `Q` / `W` | 导出成片 | `Ctrl + E` |
| 复制 / 粘贴到播放头 | `Ctrl + D` · `Ctrl + C` / `V` | 分离音频 | `Ctrl + Shift + A` |
| 删除 / 波纹删除 | `Delete` / `Shift + Delete` | 查看全部快捷键 | `?` |

---

## 📦 构建、部署与开发验证

### 静态站点部署

```bash
npm ci
npm run build
```

将生成的 `dist/` 目录完整部署至支持 **HTTPS** 的任意静态托管服务（支持子目录；请勿直接双击打开本地 HTML 文件，也不要在公网暴露 Vite 开发服务器）。静态部署会自动关闭服务器导出探测，内置全部示例图片、本地编码器及按需 WASM 模型。

**部署注意事项**：
- 完整保留 `public/asr/`、`public/cutout/` 目录及 `public/scenes/credits.txt` 署名文件。
- 正确配置 `.js`、`.mjs`、`.wasm` 的 MIME 类型并允许同源 Web Worker。
- 原样返回 `asr/*.tar.gz` 模型归档，切勿误标 `Content-Encoding: gzip`。
- 模型版本、许可与校验值见 [语音识别说明](./public/asr/README.md) 和 [人像分割说明](./public/cutout/NOTICE.txt)。

### 自动化测试与回归验证

```bash
# 1. 运行核心单元测试（时间码、轨道、字幕、3D LUT、特效、关键帧、转场、工程校验等）
npm test

# 2. 运行真实渲染服务集成测试（需先 npm run build 且本机安装 Chrome）
RENDER_SERVICE_INTEGRATION=1 npm test   # PowerShell: $env:RENDER_SERVICE_INTEGRATION='1'; npm test

# 3. 运行 AI 推理、MCP 桥接与扩展审批测试
node --test tests/inference*.test.mjs tests/editor-services.test.mjs
node --experimental-strip-types --test tests/bridge*.test.mjs

# 4. 运行 Playwright 全链路端到端测试（需本机 Chrome、FFmpeg 与 ffprobe，应用运行本身无需 FFmpeg）
npm run test:e2e
```

---

## 📁 项目结构

```text
FrameCut-AI/
├── src/                  # React 19 + TypeScript 前端应用（时间线、WebGL 2 渲染引擎、WebCodecs 导出、AI 助手）
├── server/               # 本机 AI 助手、可选 Playwright 渲染服务、stdio MCP 服务与模型网关适配器
├── skills/               # 6 大内置剪辑技能定义（SKILL.md + agents/openai.yaml）
├── extension/            # 托管 HTTPS 网页连接本机助手的 Chrome 原生消息扩展
├── public/               # 静态资源、内置示例风景图、本地 Vosk ASR 与 MediaPipe 人像分割模型
├── docs/                 # AI 工作台指南、模型接入说明、MCP 与扩展配对文档
├── scripts/              # 技能/Schema 同步、独立渲染包构建与原生宿主注册脚本
└── tests/                # 单元测试、渲染/推理/MCP 集成测试与 Playwright E2E 测试
```

---

## 📚 完整文档导航

- 📖 [AI 工作台完整指南 (`docs/AI工作台.md`)](./docs/AI工作台.md)
- 🔌 [模型与本机 Agent 接入 (`docs/模型接入.md`)](./docs/模型接入.md)
- 🔗 [外部 Agent 与 MCP 协议 (`docs/MCP.md`)](./docs/MCP.md)
- 🖥️ [服务端部署与渲染 API v1 (`server/README.md`)](./server/README.md)
- 🎙️ [本地语音识别模型说明 (`public/asr/README.md`)](./public/asr/README.md)
- ✂️ [本地人像分割模型声明 (`public/cutout/NOTICE.txt`)](./public/cutout/NOTICE.txt)
- 🌄 [内置示例素材来源 (`public/scenes/credits.txt`)](./public/scenes/credits.txt)

---

## 📄 开源协议

本项目主体代码基于 [MIT License](./LICENSE) 开源。内置第三方本地模型与示例资源遵循各自原始许可：

- **普通话离线语音识别（Vosk）**：Apache License 2.0，详见 [public/asr/README.md](./public/asr/README.md)
- **本地人像分割（MediaPipe Tasks Vision）**：Apache License 2.0，详见 [public/cutout/NOTICE.txt](./public/cutout/NOTICE.txt)
- **内置示例风景照片**：Unsplash License，详见 [public/scenes/credits.txt](./public/scenes/credits.txt)
