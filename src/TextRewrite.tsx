import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, Brain, Check, LoaderCircle, RefreshCw, Sparkles, Terminal } from 'lucide-react'
import { destination, generate, labels, readyFor } from './ai-connect'
import { latestThrottle } from './ai-stream'
import { useAiSession } from './ai-session'
import { applyTextRewrite, countChars, parseRewriteReply, rewritePresets, rewritePrompt, type RewriteCandidate } from './ai-copy'
import type { Clip } from './model'
import { Dialog } from './ui'
import { errorText, type Editor } from './useEditor'
import './ai-copy.css'

export function TextRewriteDialog({ editor: e, clip, close }: { editor: Editor; clip: Clip; close: () => void }) {
  const ai = useAiSession()
  const { config, caps, preferences } = ai
  const prefs = preferences.value
  const [preset, setPreset] = useState(rewritePresets[0].id)
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [steps, setSteps] = useState<string[]>([])
  const [thought, setThought] = useState('')
  const [liveReply, setLiveReply] = useState('')
  const [pendingPrompt, setPendingPrompt] = useState<{ prompt: string; to: string; revision: number }>()
  const [candidates, setCandidates] = useState<RewriteCandidate[]>([])
  const [generatedRevision, setGeneratedRevision] = useState<number>()
  const controller = useRef<AbortController | null>(null)
  const thoughtRef = useRef<HTMLPreElement>(null)
  const replyRef = useRef<HTMLPreElement>(null)
  const inputId = useId()
  const baseText = clip.text.trim()
  const baseCount = countChars(baseText)
  const activePreset = rewritePresets.find(p => p.id === preset)
  const instruction = custom.trim() || activePreset?.instruction || ''
  const modelReady = config.source !== 'rules' && readyFor(config, caps)

  useEffect(() => {
    ai.probe()
    return () => { controller.current?.abort() }
  }, [ai.probe])

  useEffect(() => {
    if (thoughtRef.current) thoughtRef.current.scrollTop = thoughtRef.current.scrollHeight
  }, [thought])

  useEffect(() => {
    if (replyRef.current) replyRef.current.scrollTop = replyRef.current.scrollHeight
  }, [liveReply])

  const addStep = (line: string) => setSteps(prev => [...prev, line])

  async function execute(prompt: string, revision: number) {
    if (controller.current) return
    const ctl = new AbortController()
    controller.current = ctl
    setBusy(true)
    setError('')
    setPendingPrompt(undefined)
    setSteps([])
    setThought('')
    setLiveReply('')
    const modelLabel = config.source === 'personal' ? config.model.trim() : labels[config.source]
    addStep(`读取待改写原文 · 共 ${baseCount} 字`)
    addStep(`调用模型生成候选 → ${modelLabel}`)
    if (config.source === 'personal') ai.markKeyUsed(config.endpoint)
    let gotThought = false
    let gotDelta = false
    let lastTick = -Infinity
    const thoughts = latestThrottle((thinking: string) => { if (!ctl.signal.aborted) setThought(thinking) })
    try {
      const { text, usage } = await generate(
        config,
        prompt,
        ctl.signal,
        raw => {
          if (ctl.signal.aborted) return
          if (!gotDelta) { gotDelta = true; addStep('接收流式回复') }
          if (performance.now() - lastTick < 45) return
          lastTick = performance.now()
          setLiveReply(raw)
        },
        thinking => {
          if (ctl.signal.aborted) return
          if (!gotThought) { gotThought = true; addStep('模型思考中') }
          thoughts.push(thinking)
        },
      ).finally(thoughts.flush)
      ctl.signal.throwIfAborted()
      setLiveReply(text)
      if (e.currentRevision() !== revision) {
        setError('等待期间工程已变化，请重新生成')
        return
      }
      const next = parseRewriteReply(text, baseText)
      addStep(`校验完成 · 得到 ${next.length} 条改写候选` + (usage ? `（输入 ${usage.input} / 输出 ${usage.output} tokens）` : ''))
      setCandidates(next)
      setGeneratedRevision(revision)
    } catch (err) {
      if (!ctl.signal.aborted) {
        const msg = errorText(err)
        setError(msg)
        addStep('生成失败 · ' + msg)
      }
    } finally {
      if (controller.current === ctl) controller.current = null
      setBusy(false)
    }
  }

  function start() {
    if (busy || !modelReady) return
    setError('')
    try {
      const revision = e.currentRevision()
      const prompt = rewritePrompt(baseText, instruction, { isCaption: clip.isCaption, limit: caps.maxChars })
      const to = destination(config, caps)
      if (prefs.askBeforeSend) {
        setPendingPrompt({ prompt, to, revision })
      } else {
        void execute(prompt, revision)
      }
    } catch (err) {
      setError(errorText(err))
    }
  }

  function adopt(candidate: RewriteCandidate) {
    if (busy) return
    if (generatedRevision !== undefined && e.currentRevision() !== generatedRevision) {
      setError('工程已变化，请重新生成候选后再采用')
      return
    }
    try {
      const next = applyTextRewrite(e.project, clip.id, candidate.text)
      if (next !== e.project) {
        e.change(next)
        e.notify('已替换文案，保留原样式与时码，可按 Ctrl + Z 撤销')
      }
      close()
    } catch (err) {
      setError(errorText(err))
    }
  }

  return <Dialog title="AI 改写文案" close={() => { controller.current?.abort(); close() }} busy={busy}>
    <div className="copy-dialog">
      <div className="copy-scroll">
        <div className="copy-meta">
          <span>待发送原文（{clip.isCaption ? '字幕' : '文字'} · 仅替换正文，保留样式与时码）</span>
          <strong>共 {baseCount} 字</strong>
        </div>
        <p className="copy-origin">{baseText}</p>

        {!modelReady ? <div className="copy-banner warn" role="status">
          <span>文案改写需要连接大模型或本机 Agent（当前为「{labels[config.source]}」）。配置后切回即可直接使用，不会丢失连接。</span>
          <button type="button" className="btn primary" onClick={() => { close(); ai.openAssistant({ tab: 'settings' }) }}>
            去配置模型<ArrowRight size={14}/>
          </button>
        </div> : <>
          <div className="copy-presets" role="group" aria-label="快捷改写方向">
            {rewritePresets.map(item => <button key={item.id} type="button" disabled={busy}
              aria-pressed={!custom.trim() && preset === item.id}
              onClick={() => { setPreset(item.id); setCustom(''); setPendingPrompt(undefined) }}>
              {item.label}
            </button>)}
          </div>
          <div className="copy-field">
            <label htmlFor={inputId}>自定义要求（可选，留空则按上方所选方向改写）</label>
            <textarea id={inputId} autoFocus rows={2} maxLength={500} disabled={busy} value={custom}
              placeholder="例如：压缩到 10 字以内，突出春季踏青氛围"
              onChange={ev => { setCustom(ev.target.value); setPendingPrompt(undefined) }}
              onKeyDown={ev => {
                if (ev.nativeEvent.isComposing || ev.shiftKey) return
                if (ev.key === 'Enter') { ev.preventDefault(); start() }
              }}/>
          </div>
          <p className="copy-disclosure">
            将仅发送上方文字和改写要求至 <strong>{destination(config, caps)}</strong>，不发送视频或无关图层。
          </p>
        </>}

        {pendingPrompt && <div className="copy-consent">
          <h3>确认发送原文进行改写</h3>
          <strong>{pendingPrompt.to}</strong>
          <p>共 {pendingPrompt.prompt.length} 字符，仅包含当前文字和改写要求。调用可能产生费用。</p>
          <details><summary>逐字查看请求</summary><pre>{pendingPrompt.prompt}</pre></details>
          <div className="copy-row">
            <button type="button" className="btn" onClick={() => setPendingPrompt(undefined)}>取消</button>
            <button type="button" className="btn primary" onClick={() => void execute(pendingPrompt.prompt, pendingPrompt.revision)}>确认发送</button>
          </div>
        </div>}

        {(steps.length > 0 || thought || liveReply) && <div className="copy-stream-panel" aria-live="polite">
          {steps.length > 0 && <details className="copy-stream-box" open={busy}>
            <summary>
              {busy ? <LoaderCircle size={13} className="rotate"/> : <Terminal size={13}/>}
              <span>{busy ? steps.at(-1) : `处理记录 · ${steps.length} 步`}</span>
            </summary>
            <ol className="copy-steps">{steps.map((line, i) => <li key={i}>{line}</li>)}</ol>
          </details>}
          {thought && <details className="copy-stream-box" open={busy}>
            <summary><Brain size={13}/><span>思考过程</span></summary>
            <pre ref={thoughtRef} className="copy-stream-pre thought">{thought}</pre>
          </details>}
          {liveReply && <details className="copy-stream-box" open={busy}>
            <summary><Sparkles size={13}/><span>流式回复内容</span></summary>
            <pre ref={replyRef} className="copy-stream-pre">{liveReply}</pre>
          </details>}
        </div>}

        {error && <p className="error" role="alert">{error}</p>}

        {candidates.length > 0 && <ul className="copy-list" aria-label="改写候选">
          {candidates.map((item, i) => {
            const chars = countChars(item.text)
            const delta = chars - baseCount
            return <li key={i} className="copy-card">
              <div className="copy-card-head">
                <span className="copy-badge">{item.reason}</span>
                <span>{chars} 字{delta !== 0 ? `（${delta > 0 ? '+' : ''}${delta}）` : ''}</span>
              </div>
              <div className="copy-card-text">{item.text}</div>
              <div className="copy-row">
                <button type="button" className="btn primary" aria-label={`采用候选 ${i + 1}：${item.text.slice(0, 16)}`}
                  onClick={() => adopt(item)}>
                  <Check size={14}/>采用
                </button>
              </div>
            </li>
          })}
        </ul>}
      </div>

      <footer className="copy-footer">
        {busy && <span className="copy-meta"><LoaderCircle size={14} className="rotate"/>正在生成候选…</span>}
        <div className="copy-footer-actions">
          {busy ? <button type="button" className="btn" onClick={() => controller.current?.abort()}>取消生成</button> : <>
            <button type="button" className="btn" onClick={close}>关闭</button>
            {modelReady && <button type="button" className="btn primary" disabled={!instruction} onClick={start}>
              {candidates.length ? <><RefreshCw size={14}/>换一批</> : <><Sparkles size={14}/>生成改写候选</>}
            </button>}
          </>}
        </div>
      </footer>
    </div>
  </Dialog>
}
