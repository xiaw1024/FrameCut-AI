<div align="center">

<img src="./public/icon.svg" width="80" height="80" alt="FrameCut AI Logo" />

# FrameCut AI (帧序)

**Local-First, Browser-Native Multi-Track AI Video Editor**

Edit multi-track timelines, render WebGL 2 effects & 3D LUTs, run on-device speech-to-captions & portrait cutout, and export up to **2K / H.265** directly in your browser — with zero cloud uploads, zero FFmpeg runtime dependency, and native **AI Copilot, Editing Skills & MCP** support.

<p>
  <a href="./README.md">简体中文</a> ·
  <a href="./README.en.md"><strong>English</strong></a> ·
  <a href="./docs/AI工作台.md">AI Studio Guide (ZH)</a> ·
  <a href="./docs/模型接入.md">Model & Agent Setup (ZH)</a> ·
  <a href="./docs/MCP.md">MCP Integration (ZH)</a> ·
  <a href="./server/README.md">Server Deployment (ZH)</a>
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

<img src="./docs/AI工作台预览.png" alt="FrameCut AI Studio with AI Editing Assistant and Multi-Track Timeline" width="100%" />

</div>

---

## ✨ Why FrameCut AI?

| Pillar | Capabilities |
| --- | --- |
| 🔒 **Local-First & Privacy-Preserving** | Timeline editing, real-time preview, IndexedDB auto-save, Vosk on-device ASR, MediaPipe portrait segmentation, audio denoising, and WebCodecs export all run locally in the browser by default. Every external transmission requires explicit user opt-in. |
| 🤖 **Conversational AI Copilot + Inline Workspace AI** | Streaming Q&A, multi-step undoable edits, proposal diffing, and offline local rules. **v2.4** adds inline **AI Copy Rewrite**, **Local Caption Audit + Batched Streaming LLM Proofreading**, **Export Preflight with One-Click Locate & Return**, and right-click context-locked editing. |
| 🧩 **6 Built-in Editing Skills & Open MCP** | Ships with 6 structured editing skills (Titles/Captions, Timeline/Transitions, Color/Looks, Audio/Mixing, Transcript Rough-Cut, Delivery QA) shared across the in-app copilot and external stdio **MCP** agents (**Codex**, **Claude Code**, **Antigravity**). |
| 🎨 **Pro-Grade Browser NLE Engine** | Powered by Canvas 2D, WebGL 2 (3D LUT), and Mediabunny — featuring **72 filters, 82 visual effects, 12 curated look combos, 40 transitions, 56 text templates, 13 text animations**, keyframe easing curves, PiP, chroma key, and local masks. |
| ⚡ **Up to 2K & H.265 with Hybrid Rendering** | Export MP4 (H.264 / H.265) and WebM up to 2K (2560 × 1440) directly to disk via WebCodecs. For heavy projects, opt into the companion local/server render service (up to **32 GiB upload** & **10 GiB output** with disk-streaming I/O). |
| 🎬 **Production Workflows & Pro Handoff** | Transcript-based interview rough cuts, approved-script matching, batch aspect-ratio variants (`16:9`, `9:16`, `1:1`, `4:5`), SRT/CSV delivery packages, and multi-track **OpenTimelineIO (`.otio`)** export. |

---

## 🖼️ Visual Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./工作台预览.png" alt="Multi-Track Studio" />
      <sub><strong>Multi-Track Studio</strong> · Precision timeline, aspect presets & local auto-save</sub>
    </td>
    <td width="50%" align="center">
      <img src="./特效工作台预览.png" alt="Filters & Effects" />
      <sub><strong>72 Filters + 82 Effects + 12 Combos</strong> · WebGL 2 3D LUTs & local masking</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./转场工作台预览.png" alt="Transitions" />
      <sub><strong>40 Transitions</strong> · Clip-handle aware blending, easing curves & cut preview</sub>
    </td>
    <td width="50%" align="center">
      <img src="./关键帧工作台预览.png" alt="Keyframe Animation" />
      <sub><strong>Keyframe Animation</strong> · Position, scale, rotation & opacity interpolation curves</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./画中画工作台预览.png" alt="PiP & Cutout" />
      <sub><strong>PiP & Local Cutout</strong> · Shaped overlays, on-device portrait segmentation & chroma key</sub>
    </td>
    <td width="50%" align="center">
      <img src="./文字工作台预览.png" alt="Typography & Captions" />
      <sub><strong>56 Text Templates & Captions</strong> · 13 animations, track style sync & SRT tools</sub>
    </td>
  </tr>
</table>

> 🎞️ **Bundled Editable Demo Projects**:
> - **Between Peaks & Tides (`山海之间`)** — 12s transitions & typography demo: [Watch MP4](./山海之间.mp4) · [Download `.vedit` Project](./山海之间.vedit)
> - **Mountain & Sea Notes (`山海手记`)** — 10s PiP & keyframe curves demo: [Watch MP4](./山海手记.mp4) · [Download `.vedit` Project](./山海手记.vedit)

---

## 🚀 Quick Start

### Prerequisites

- **Node.js 24+** (for building from source, running the local AI assistant, or the render service)
- **Desktop Google Chrome or Microsoft Edge** (hardware acceleration recommended for WebGL 2 & WebCodecs)

### Option 1: Full AI Studio (Recommended · AI Copilot + MCP + Render Service)

```bash
git clone https://github.com/xiaw1024/FrameCut-AI.git
cd FrameCut-AI
npm ci
npm run build
npm run serve:assistant
```

Open **http://127.0.0.1:5191/** in Chrome (Windows release bundle users can simply double-click `启动AI剪辑.cmd`).

> **Try AI Editing in 30 Seconds (Offline, No API Key Required)**:
> 1. Click **Open Sample Project** (`打开示例工程`) and open the **AI Assistant** (`AI 助手`) panel.
> 2. Try an editing prompt (local offline rules support common adjustments out of the box; connect any LLM for open-ended reasoning and multi-step creative edits).
> 3. Preview changes live in the player, hit **Undo** (`Ctrl + Z`) to revert an entire round atomically, and expand **Activity Log** (`处理记录`) to inspect executed tools and validation steps.

### Option 2: Standard Browser Editor (Dev Mode)

```bash
npm ci
npm run dev
```

Open **http://127.0.0.1:5177/** (or double-click `启动剪辑.cmd` on Windows).

### Option 3: Editor + Companion Render Service

```bash
npm run build
npm run serve:render
```

Open **http://127.0.0.1:5190/** (or double-click `启动渲染服务.cmd` on Windows; run `npm run stage:render` to stage a standalone deployable bundle).

> ⚠️ **Storage Isolation Note**: Ports `5177`, `5190`, and `5191` have separate browser IndexedDB origins. To move a project across ports or browsers, press `Ctrl + S` to download a self-contained `.vedit` file and import it on the target origin.

---

## 🤖 AI Copilot, Editing Skills & MCP Ecosystem

FrameCut AI pairs LLM reasoning with deterministic browser-side validation: **models propose structured editing actions, and the editor verifies timeline state, track locks, and parameter bounds before applying an atomic, undoable transaction.**

### 1. Workspace-Native AI Shortcuts (v2.4)

- **Inline AI Copy Rewrite**: Select any unlocked text clip to shorten, re-style, or polish copy with up to 3 candidates — replacing text only while preserving timing, gradients, strokes, and animations.
- **Caption Audit & Batched Streaming Proofreading**: Runs instant zero-cost local checks for overlaps, short durations (< 0.5s), high reading speed (> 10 chars/s), 5% safe-area breaches, and stray spacing. With a connected LLM, proofreads in streaming batches of 15 with custom glossaries and flags numeric/date/negation edits for mandatory human review.
- **Export Preflight + Locate & Return**: Scans the selected export range for visual gaps, missing audio, and caption issues without blocking export; jump directly to any issue and return with your export settings preserved.
- **Context-Locked Right-Click AI**: Right-click any clip, title, or caption to lock AI edits strictly to that target and avoid accidental cross-track edits.

### 2. Six Built-in Editing Skills

Both the in-app Assistant and external MCP clients share the same curated skill catalog (`skills/framecut-*/SKILL.md`):

| Skill ID | Focus Area | Scope |
| --- | --- | --- |
| `framecut-text` | **Titles & Captions** | Typography styling, gradients, strokes, templates, caption updates |
| `framecut-cut` | **Timeline & Transitions** | Trimming, splitting, reordering, clip-handle transitions, markers |
| `framecut-look` | **Color & Visual Effects** | 3D LUT filters, effects layering, exposure/color tuning, presets |
| `framecut-audio` | **Audio & Mixing** | Track levels, fades, audio separation, loudness consistency |
| `framecut-story` | **Transcript & Rough Cut** | Transcript-driven interview assembly and pacing |
| `framecut-review` | **Delivery & QA** | Pre-export inspection, gap/audio/caption audit, review notes |

> After modifying skill definitions, run `npm run sync:skills` to regenerate `server/edit-skills.json` (also executed automatically during `npm run build`). Register new skills in `scripts/skill-catalog.mjs`.

### 3. Flexible Model & Local Agent Backends

| Backend | Supported Providers |
| --- | --- |
| **Offline Local Rules** | Zero-account browser engine for common text, framing, pacing, and QA tasks |
| **Personal API (BYOK)** | OpenAI (`Chat Completions` / `Responses`), Anthropic, Gemini, and OpenAI-compatible gateways (DeepSeek, DashScope/Qwen, Volcengine Ark, Zhipu, custom HTTPS endpoints with live model discovery) |
| **Local Inference** | **Ollama** (`http://127.0.0.1:11434`, with safeguards rejecting cloud-proxied models) |
| **Local CLI Agents** | Sandboxed invocation of **Codex CLI**, **Claude Code**, and **Antigravity CLI** |
| **Enterprise Gateways (Optional)** | Admin-configured LLM gateway, image generation, visual thumbnail search, and editorial review handoff |

### 4. External MCP Integration (Codex / Claude Code / Antigravity)

The local assistant exposes a scoped stdio MCP server (`server/mcp.mjs`). External agents can inspect skills (`editor_list_skills`, `editor_read_skill`), read project context (`editor_get_context`), locate timestamps (`timeline_locate`), search transcripts (with explicit opt-in), and submit reviewable proposals (`edit_propose`, `edit_request_review`). **No MCP tool can bypass user confirmation, export media, or access arbitrary local files.**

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

### 5. Guardrails & Privacy Boundaries

- **Ask-Only Mode**: Toggle **Ask Only** (`只问`) to brainstorm scripts and edits with zero mutations.
- **Granular Permissions**: Independently control **Model Calls** (`Direct Send` vs `Confirm Before Sending`) and **Edit Application** (`Apply Directly` vs `Preview Proposal First`).
- **No Raw Video Uploads to LLMs**: Chat requests only send an anonymized timeline summary and prompt text. Transcript sharing is off by default; visual search, image generation, editorial handoff, and server export each require separate explicit approval.

---

## 🎬 Full NLE Feature Set

<details>
<summary><strong>1. Multi-Track Timeline & Core Editing</strong></summary>

- Drag-and-drop media import into the library, ruler drop-point, or playhead position.
- Split (`Ctrl + B`), trim clip edges, drag across compatible tracks, hold `Alt` to temporarily disable snapping, and `Ctrl + Scroll` to zoom the timeline.
- Standard delete vs **Ripple Delete** (`Shift + Delete`, shifting only downstream clips on the same track while keeping subtitles and independent voiceover synced).
- **Audio Separation** (`Ctrl + Shift + A`): Mutes source video and creates a synced independent audio clip preserving trims, speed, volume, and fades.
- Per-track **Lock**, **Visibility**, and **Mute** toggles, plus customizable local editor preferences.

</details>

<details>
<summary><strong>2. Keyframe Animation</strong></summary>

- Press `K` to keyframe **position, scale, rotation, and opacity** on any video, image, or text clip.
- Direct on-canvas dragging/scaling auto-records keyframes when enabled, or start from one-click motion presets (push-in, pull-out, slide-in, fade-in, spin-in, pan).
- Supports **Linear, Ease-In-Out, Ease-In, Ease-Out, and Hold** interpolation curves; preserves animation progress across splits, trims, and speed changes.

</details>

<details>
<summary><strong>3. Picture-in-Picture & Local Cutout</strong></summary>

- **Picture-in-Picture**: One-click overlay onto an upper video track with aspect/shape presets (original, circle, square, landscape, portrait), corner/center alignment, framing offset, border, corner radius, and drop shadow.
- **Smart Portrait Cutout (On-Device WASM)**: Local frame-by-frame person segmentation with threshold, edge feathering, and invert (requires WebAssembly SIMD + WebGL; ~9.7 MiB loaded on demand).
- **Chroma Key**: Green/blue screen or custom eyedropper color, tolerance, spill suppression, and one-click background layer insertion.

</details>

<details>
<summary><strong>4. On-Device ASR, Transcript Rough-Cut & Audio Enhancement</strong></summary>

- **Local Speech-to-Captions (Vosk WASM)**: On-device Mandarin transcription (~45.3 MiB loaded on demand) with configurable character limits per caption, aligned to clip trims and speed, outputting to a dedicated subtitle track.
- **Interview Rough-Cut & Script Matching**: Keyword search, click-to-audition timecodes, word-level trim handles, low-confidence (< 75%) review markers, line-by-line approved script matching, and non-destructive copy assembly.
- **Denoise & Loudness Normalization**: A/B auditioning, continuous background noise suppression, target loudness presets (**−14 / −16 / −18 / −23 LUFS**), and **−1 dBFS** sample-peak limiting. Batch processes same-track audio atomically into 48 kHz stereo WAV with single-step undo.

</details>

<details>
<summary><strong>5. 40 Clip-Handle Transitions</strong></summary>

- 40 transitions across 6 categories (Basic, Slide, Wipe, Camera Motion, Light, Creative) with search, hover preview, favorites, and recents.
- Centered on cuts without altering total duration (2 frames to 5 seconds), utilizing real clip handles outside trim bounds when available, with customizable easing curves, isolated cut preview, apply-to-all-cuts, and one-click gap closing.

</details>

<details>
<summary><strong>6. 56 Text Templates, 13 Animations & Subtitles</strong></summary>

- 56 editable templates (titles, subtitles, variety, styled text, intros, lower thirds, badges) with full typography controls (font, spacing, wrap width auto-adapting to aspect ratio, stroke, gradient, shadow, glow, background), style copy/paste, and custom user templates.
- 13 built-in text animations (typewriter, char fade/bounce/drop, elastic zoom, wipe-in, center expand, karaoke highlight, wave, breathe, shimmer, sway, heartbeat).
- UTF-8 SRT import/export, same-track subtitle style sync, find & batch replace, and stale-write protection across project switches.

</details>

<details>
<summary><strong>7. 72 Filters, 82 Effects, 12 Look Combos & Local Masks</strong></summary>

- **72 Filters** (9 categories) accelerated via locally generated WebGL 2 **3D LUTs**, with adjustable intensity and track-wide sync.
- **82 Effects**: 70 visual effects (camera motion, blur, distort, glitch, split-screen, art, light, atmosphere, retro, frames) + 12 bidirectional intro/outro animations usable on video, images, and text.
- **12 Curated Combos**: Multi-layer presets (e.g., Road Movie, Winter Letter, Y2K Tape, Rainy Neon) with independent per-layer reordering, toggling, and tuning.
- **Local Masks & Active Ranges**: Rectangular/elliptical masks with invert for all 70 visual effects (ideal for mosaic/blur), clip-relative start/end timing, bilingual keyword search, and hold-to-compare original view.

</details>

<details>
<summary><strong>8. Project Management, Auto-Save & OTIO Handoff</strong></summary>

- Local multi-project manager with search, duplicate (`Ctrl + Shift + S`), conflict recovery, and self-contained `.vedit` project archives (bundling media for offline backup and cross-device transfer).
- Export multi-track timelines as **OpenTimelineIO (`.otio`)** alongside visible SRT captions and CSV edit lists for downstream finishing in desktop NLEs.

</details>

---

## ⚙️ Hybrid Execution & Optional Server Render

| Operation | Default Runtime | Fallback When Constrained |
| --- | --- | --- |
| Media import, editing, preview, transitions, text, snapshots | **Browser** | Flags undecodable formats; switches to compatible shader path when WebGL 2 is unavailable |
| Speech-to-captions, portrait cutout, audio enhancement | **Browser (On-Demand WASM)** | Displays missing capability hints; never silently uploads audio or frames |
| Projects, auto-save, backups | **Local IndexedDB / `.vedit`** | Temporary edit mode with `Ctrl + S` download reminders |
| MP4 (H.264 / H.265) & WebM Export (up to **2K · 60 fps**) | **Browser WebCodecs** (streaming write to disk) | Suggests compatible settings, `.vedit` transfer, or manual opt-in **Server Export** |

### Optional Render Service Specs

- **Explicit Opt-In Only**: Displays exact file count, transfer size, file manifest, and target host before upload; changing any export option revokes consent.
- **Range-Scoped Packaging**: Only packages source assets used within the export range (deduplicated; excludes unused/hidden/muted tracks). Note that **full source files** are transmitted, so use local export for sensitive footage.
- **Heavy-Duty Limits**: Up to **32 GiB upload**, **10 GiB output**, **3600s duration**, **2560 × 1440 / 60 fps**, disk-streamed I/O with automatic GPU H.265 hardware encoder probing. See [server/README.md](./server/README.md) for reverse-proxy, auth, and API v1 documentation.

---

## ⌨️ Keyboard Shortcuts

| Action | Shortcut | Action | Shortcut |
| --- | --- | --- | --- |
| Play / Pause / Loop | `Space` / `L` | Add / Remove Keyframe | `K` |
| Step 1 Frame / 1 Second | `←` `→` / `Shift + ←` `→` | Add / Remove Marker | `M` |
| Jump to Start / End | `Home` / `End` | Undo / Redo | `Ctrl + Z` / `Ctrl + Shift + Z` |
| Set In / Out / Clear Range | `I` / `O` / `Alt + X` | Import Media | `Ctrl + I` |
| Split Clip | `Ctrl + B` | Download `.vedit` / Save Copy | `Ctrl + S` / `Ctrl + Shift + S` |
| Trim Left / Right to Playhead | `Q` / `W` | Export Video | `Ctrl + E` |
| Duplicate / Copy / Paste | `Ctrl + D` · `Ctrl + C` / `V` | Separate Audio | `Ctrl + Shift + A` |
| Delete / Ripple Delete | `Delete` / `Shift + Delete` | Shortcut Cheatsheet | `?` |

---

## 📦 Build, Deploy & Testing

### Static Site Deployment

```bash
npm ci
npm run build
```

Deploy `dist/` to any **HTTPS** static host (subdirectory hosting is supported; do not open `index.html` over `file://` or expose the Vite dev server publicly). Static deployments automatically disable server-render probing.

**Hosting Checklist**:
- Preserve `public/asr/`, `public/cutout/`, and `public/scenes/credits.txt`.
- Serve `.js`, `.mjs`, and `.wasm` with proper MIME types and allow same-origin Web Workers.
- Serve `asr/*.tar.gz` archives verbatim without setting `Content-Encoding: gzip`.

### Automated Verification

```bash
# 1. Core unit tests (timecode, tracks, captions, 3D LUT, effects, keyframes, transitions, validation)
npm test

# 2. Real render service integration tests (requires `npm run build` + local Chrome)
RENDER_SERVICE_INTEGRATION=1 npm test   # PowerShell: $env:RENDER_SERVICE_INTEGRATION='1'; npm test

# 3. AI inference, MCP stdio bridge & native extension approval tests
node --test tests/inference*.test.mjs tests/editor-services.test.mjs
node --experimental-strip-types --test tests/bridge*.test.mjs

# 4. Playwright end-to-end suite (requires Chrome, FFmpeg & ffprobe for test verification only)
npm run test:e2e
```

---

## 📁 Project Structure

```text
FrameCut-AI/
├── src/                  # React 19 + TypeScript app (timeline, WebGL 2 engine, WebCodecs export, AI copilot)
├── server/               # Local AI assistant, optional Playwright render service, stdio MCP server & model adapters
├── skills/               # 6 built-in editing skills (SKILL.md + agents/openai.yaml)
├── extension/            # Chrome Native Messaging extension for hosted HTTPS origins
├── public/               # Static assets, bundled sample scenes, local Vosk ASR & MediaPipe cutout models
├── docs/                 # AI Studio guide, model/agent setup, and MCP pairing manuals
├── scripts/              # Skill/schema sync, standalone render bundler & native host registration scripts
└── tests/                # Unit tests, render/inference/MCP integration tests & Playwright E2E suite
```

---

## 📚 Documentation Index

- 📖 [AI Studio Guide (`docs/AI工作台.md`)](./docs/AI工作台.md)
- 🔌 [Model & Local Agent Integration (`docs/模型接入.md`)](./docs/模型接入.md)
- 🔗 [External Agents & MCP Pairing (`docs/MCP.md`)](./docs/MCP.md)
- 🖥️ [Render Service & Reverse Proxy Deployment (`server/README.md`)](./server/README.md)
- 🎙️ [On-Device ASR Model Notice (`public/asr/README.md`)](./public/asr/README.md)
- ✂️ [On-Device Portrait Cutout Notice (`public/cutout/NOTICE.txt`)](./public/cutout/NOTICE.txt)
- 🌄 [Sample Media Credits (`public/scenes/credits.txt`)](./public/scenes/credits.txt)

---

## 📄 License

FrameCut AI is open-sourced under the [MIT License](./LICENSE). Bundled third-party local models and sample assets remain subject to their respective licenses:

- **On-Device Mandarin ASR (Vosk)**: Apache License 2.0 — see [public/asr/README.md](./public/asr/README.md)
- **On-Device Portrait Cutout (MediaPipe Tasks Vision)**: Apache License 2.0 — see [public/cutout/NOTICE.txt](./public/cutout/NOTICE.txt)
- **Bundled Sample Photography**: Unsplash License — see [public/scenes/credits.txt](./public/scenes/credits.txt)
