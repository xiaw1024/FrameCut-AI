import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Brain, Check, CheckCircle2, ChevronRight, LoaderCircle, MapPin, Sparkles, Terminal, Wand2 } from 'lucide-react'
import { destination, generate, labels, readyFor } from './ai-connect'
import { latestThrottle } from './ai-stream'
import { useAiSession } from './ai-session'
import {
  applyCaptionProofread,
  localCaptionChecks,
  parseProofreadReply,
  proofreadBatches,
  proofreadTargets,
  type ProofreadBatch,
  type ProofreadSuggestion,
} from './ai-copy'
import { formatTime } from './model'
import { Dialog } from './ui'
import { errorText, type Editor } from './useEditor'
import './ai-copy.css'

const batchSize = 15

export function CaptionProofreadDialog({
  editor: e,
  includeTitles,
  close,
}: {
  editor: Editor
  includeTitles: boolean
  close: () => void
}) {
  const ai = useAiSession()
  const { config, caps, preferences } = ai
  const prefs = preferences.value
  const [glossary, setGlossary] = useState('')
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [steps, setSteps] = useState<string[]>([])
  const [thought, setThought] = useState('')
  const [liveReply, setLiveReply] = useState('')
  const [pending, setPending] = useState<{ batches: ProofreadBatch[]; to: string; revision: number }>()
  const [suggestions, setSuggestions] = useState<ProofreadSuggestion[]>([])
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [aiRevision, setAiRevision] = useState<number>()
  const controller = useRef<AbortController | null>(null)
  const thoughtRef = useRef<HTMLPreElement>(null)
  const replyRef = useRef<HTMLPreElement>(null)
  const glossaryId = useId()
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

  const localIssues = useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d') ?? undefined
    return localCaptionChecks(e.draft, includeTitles, ctx)
  }, [e.draft, includeTitles])

  const targets = useMemo(() => proofreadTargets(e.project, includeTitles), [e.project, includeTitles])
  const formatFixes = useMemo(
    () => localIssues.filter((item): item is typeof item & { quickFix: string } => typeof item.quickFix === 'string'),
    [localIssues],
  )

  const addStep = (line: string) => setSteps(prev => [...prev, line])

  function locate(clipId: string, time: number) {
    if (busy) return
    close()
    e.select(clipId)
    e.seek(time)
  }

  function applyLocalFormatFix(edits: { clipId: string; text: string }[]) {
    if (busy) return
    try {
      const result = applyCaptionProofread(e.project, edits)
      e.change(result.project)
      setSuggestions([])
      setChecked({})
      setAiRevision(undefined)
      setStatus('')
      e.notify('已清理 ' + result.count + ' 条字幕格式，可按 Ctrl + Z 撤销')
    } catch (err) {
      setError(errorText(err))
    }
  }

  async function execute(batches: ProofreadBatch[], revision: number) {
    if (controller.current) return
    const ctl = new AbortController()
    controller.current = ctl
    setBusy(true)
    setError('')
    setStatus('')
    setPending(undefined)
    setSuggestions([])
    setChecked({})
    setSteps([])
    setThought('')
    setLiveReply('')
    const modelLabel = config.source === 'personal' ? config.model.trim() : labels[config.source]
    const totalCount = batches.reduce((sum, b) => sum + b.items.length, 0)
    addStep(`读取字幕范围 · 共 ${totalCount} 条未锁定字幕` + (batches.length > 1 ? `，自动拆分为 ${batches.length} 批校对` : ''))
    if (config.source === 'personal') ai.markKeyUsed(config.endpoint)

    const accumulated: ProofreadSuggestion[] = []
    let completedBatches = 0
    try {
      for (const batch of batches) {
        ctl.signal.throwIfAborted()
        if (e.currentRevision() !== revision) throw new Error('等待期间工程已变化，请重新校对')
        const tag = batches.length > 1 ? `第 ${batch.index}/${batch.total} 批（第 ${batch.from}–${batch.to} 条）` : `共 ${batch.items.length} 条`
        setPhase(`正在校对 ${tag}`)
        addStep(`调用工具 · 校对字幕 ${tag} → 请求 ${modelLabel}`)
        let gotThought = false
        let gotDelta = false
        let lastTick = -Infinity
        const thoughtPrefix = batches.length > 1 ? `[第 ${batch.index}/${batch.total} 批]\n` : ''
        const marker = `--- ${tag} ---\n`
        const thoughts = latestThrottle((thinking: string) => {
          if (ctl.signal.aborted) return
          setThought(prev => {
            const idx = prev.lastIndexOf(marker)
            if (idx >= 0) return prev.slice(0, idx) + marker + thinking
            return (prev ? prev + '\n\n' : '') + marker + thinking
          })
        })
        const { text, usage } = await generate(
          config,
          batch.prompt,
          ctl.signal,
          raw => {
            if (ctl.signal.aborted) return
            if (!gotDelta) { gotDelta = true; addStep(`接收流式回复 · ${tag}`) }
            if (performance.now() - lastTick < 45) return
            lastTick = performance.now()
            setLiveReply(thoughtPrefix + raw)
          },
          thinking => {
            if (ctl.signal.aborted) return
            if (!gotThought) { gotThought = true; addStep(`模型思考中 · ${tag}`) }
            thoughts.push(thinking)
          },
        ).finally(thoughts.flush)
        ctl.signal.throwIfAborted()
        setLiveReply(thoughtPrefix + text)
        if (e.currentRevision() !== revision) throw new Error('等待期间工程已变化，请重新校对')
        const parsed = parseProofreadReply(text, batch.items)
        completedBatches++
        addStep(
          `校验完成 · ${tag} 检出 ${parsed.length} 条建议` +
          (usage ? `（输入 ${usage.input} / 输出 ${usage.output} tokens）` : ''),
        )
        if (parsed.length) {
          accumulated.push(...parsed)
          setSuggestions([...accumulated])
          setChecked(prev => ({
            ...prev,
            ...Object.fromEntries(parsed.map(item => [item.clipId, item.defaultChecked])),
          }))
          setAiRevision(revision)
        }
      }
      setAiRevision(revision)
      if (!accumulated.length) {
        setStatus(`AI 已分 ${batches.length} 批检查 ${totalCount} 条字幕，未发现明显错别字或标点问题。`)
      } else {
        const risky = accumulated.filter(item => item.needsVerify).length
        setStatus(
          `AI 提出 ${accumulated.length} 条修改建议` +
          (risky ? `（其中 ${risky} 条含数字或关键信息，默认未勾选，请核听后决定）` : ''),
        )
      }
    } catch (err) {
      const msg = ctl.signal.aborted ? '已停止校对。' : errorText(err)
      if (completedBatches > 0 && accumulated.length > 0) {
        setError(`${msg} 已保留前 ${completedBatches}/${batches.length} 批的 ${accumulated.length} 条已校验建议。`)
      } else {
        setError(msg)
      }
      addStep(ctl.signal.aborted ? '已取消剩余批次' : '校对中断 · ' + msg)
    } finally {
      if (controller.current === ctl) controller.current = null
      setBusy(false)
      setPhase('')
    }
  }

  function startAi() {
    if (busy || !modelReady) return
    setError('')
    setStatus('')
    try {
      const revision = e.currentRevision()
      const batches = proofreadBatches(targets, { glossary, limit: caps.maxChars, batchSize })
      const to = destination(config, caps)
      if (prefs.askBeforeSend) {
        setPending({ batches, to, revision })
      } else {
        void execute(batches, revision)
      }
    } catch (err) {
      setError(errorText(err))
    }
  }

  const selectedEdits = suggestions.filter(item => checked[item.clipId])

  function applySelected() {
    if (busy || !selectedEdits.length) return
    if (aiRevision !== undefined && e.currentRevision() !== aiRevision) {
      setError('工程已变动，请重新校对后再应用')
      return
    }
    try {
      const result = applyCaptionProofread(
        e.project,
        selectedEdits.map(item => ({ clipId: item.clipId, text: item.suggested })),
      )
      e.change(result.project)
      e.notify('已应用 ' + result.count + ' 条字幕校对，保留原时码与样式，可按 Ctrl + Z 一次撤销')
      close()
    } catch (err) {
      setError(errorText(err))
    }
  }

  const totalChars = pending ? pending.batches.reduce((sum, b) => sum + b.prompt.length, 0) : 0
  // Same split as startAi(): batches can be smaller than batchSize when a
  // prompt would exceed the character limit.
  const batchCount = useMemo(() => {
    if (!targets.length) return 0
    try {
      return proofreadBatches(targets, { glossary, limit: caps.maxChars, batchSize }).length
    } catch {
      return 0
    }
  }, [targets, glossary, caps.maxChars])

  return <Dialog title="检查与校对字幕" close={() => { controller.current?.abort(); close() }} busy={busy}>
    <div className="copy-dialog copy-wide">
      <div className="copy-scroll">
        <details className="copy-local-box" open={localIssues.length > 0}>
          <summary>
            <ChevronRight size={14}/>
            <span>本机字幕检查（0 费用）</span>
            <small>{localIssues.length ? `共 ${localIssues.length} 项提示（列表内可滚动）` : '未发现明显问题'}</small>
          </summary>
          <div className="copy-local-body">
            {formatFixes.length > 0 && <div className="copy-meta">
              <span>发现 {formatFixes.length} 处多余空格或重复标点</span>
              <button type="button" className="btn" disabled={busy} onClick={() => applyLocalFormatFix(formatFixes.map(f => ({ clipId: f.clipId, text: f.quickFix })))}>
                <Wand2 size={13}/>一键清理 {formatFixes.length} 处格式问题
              </button>
            </div>}
            {!localIssues.length ? <div className="copy-banner ok" role="status">
              <span><CheckCircle2 size={14}/> 未发现字幕重叠、停留过短、语速过快或超安全区问题。</span>
            </div> : <ul className="copy-list copy-local-list" aria-label="本机字幕检查结果">
              {localIssues.slice(0, 120).map((issue, idx) => <li key={issue.clipId + issue.kind + idx} className="copy-issue-row">
                <time>{formatTime(issue.time, e.project.fps)}</time>
                <span className={'copy-badge' + (issue.kind === '核听' ? ' warn' : '')}>{issue.kind}</span>
                <span className="copy-issue-text">{issue.detail}</span>
                <span className="copy-issue-actions">
                  {issue.quickFix && <button type="button" className="btn" disabled={busy}
                    aria-label={`清理 ${formatTime(issue.time, e.project.fps)} 的字幕格式`}
                    onClick={() => applyLocalFormatFix([{ clipId: issue.clipId, text: issue.quickFix! }])}>修复</button>}
                  <button type="button" className="btn" disabled={busy}
                    aria-label={`定位到 ${formatTime(issue.time, e.project.fps)} · ${issue.kind}`}
                    onClick={() => locate(issue.clipId, issue.time)}><MapPin size={12}/>定位</button>
                </span>
              </li>)}
            </ul>}
          </div>
        </details>

        <section className="copy-section">
          <h2><Sparkles size={14}/> AI 错别字与标点校对</h2>
          {!modelReady ? <div className="copy-banner warn" role="status">
            <span>配置大模型或本机 Agent 后，可批量校对语音识别错别字、口水词与标点（当前为「{labels[config.source]}」）。</span>
            <button type="button" className="btn primary" onClick={() => { close(); ai.openAssistant({ tab: 'settings' }) }}>
              去配置模型<ArrowRight size={14}/>
            </button>
          </div> : <>
            <div className="copy-field">
              <label htmlFor={glossaryId}>专有名词或术语表（可选，帮助模型纠正同音人名/地名/品牌）</label>
              <input id={glossaryId} autoFocus type="text" maxLength={1000} disabled={busy} value={glossary}
                placeholder="例如：帧序、融媒、真序→帧序"
                onChange={ev => { setGlossary(ev.target.value); setPending(undefined) }}/>
            </div>
            <p className="copy-disclosure">
              {targets.length
                ? <>将仅发送当前范围内 {targets.length} 条未锁定字幕的纯文本至 <strong>{destination(config, caps)}</strong>{batchCount > 1 ? `（自动拆分为 ${batchCount} 批防止超长截断）` : ''}，不发送原音视频。含数字或否定词的修改将标为待核听且默认不勾选。</>
                : '当前范围内没有未锁定的可见字幕，请先解锁轨道或勾选「包含标题和其他文字」。'}
            </p>
          </>}

          {pending && <div className="copy-consent">
            <h3>确认发送字幕文本进行校对</h3>
            <strong>{pending.to}</strong>
            <p>共 {targets.length} 条字幕，分 {pending.batches.length} 批发送（合计约 {totalChars} 字符）。不会发送音视频。调用可能产生费用。</p>
            <details><summary>逐字查看第 1 批请求</summary><pre>{pending.batches[0].prompt}</pre></details>
            <div className="copy-row">
              <button type="button" className="btn" onClick={() => setPending(undefined)}>取消</button>
              <button type="button" className="btn primary" onClick={() => void execute(pending.batches, pending.revision)}>确认发送</button>
            </div>
          </div>}

          {(steps.length > 0 || thought || liveReply) && <div className="copy-stream-panel" aria-live="polite">
            {steps.length > 0 && <details className="copy-stream-box" open={busy}>
              <summary>
                {busy ? <LoaderCircle size={13} className="rotate"/> : <Terminal size={13}/>}
                <span>{busy ? (phase || steps.at(-1)) : `处理记录 · ${steps.length} 步`}</span>
              </summary>
              <ol className="copy-steps">{steps.map((line, i) => <li key={i}>{line}</li>)}</ol>
            </details>}
            {thought && <details className="copy-stream-box" open={busy}>
              <summary><Brain size={13}/><span>思考过程（{thought.length} 字）</span></summary>
              <pre ref={thoughtRef} className="copy-stream-pre thought">{thought}</pre>
            </details>}
            {liveReply && <details className="copy-stream-box" open={busy}>
              <summary><Sparkles size={13}/><span>流式回复内容（{liveReply.length} 字）</span></summary>
              <pre ref={replyRef} className="copy-stream-pre">{liveReply}</pre>
            </details>}
          </div>}

          {error && <p className="error" role="alert">{error}</p>}
          {status && <div className="copy-banner ok" role="status"><span>{status}</span></div>}

          {suggestions.length > 0 && <>
            <div className="copy-meta">
              <span>已勾选 {selectedEdits.length} / {suggestions.length} 条</span>
              <div className="copy-issue-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => setChecked(Object.fromEntries(suggestions.map(s => [s.clipId, true])))}>全选</button>
                <button type="button" className="btn" disabled={busy} onClick={() => setChecked(Object.fromEntries(suggestions.map(s => [s.clipId, false])))}>取消全选</button>
              </div>
            </div>
            <div className="copy-list" role="group" aria-label="AI 校对建议">
              {suggestions.map(item => {
                const isChecked = !!checked[item.clipId]
                return <div key={item.clipId} className={'copy-card' + (item.needsVerify ? ' risk' : '')}>
                  <div className="copy-card-head">
                    <label className="copy-check-row">
                      <input type="checkbox" disabled={busy} checked={isChecked}
                        onChange={ev => setChecked(prev => ({ ...prev, [item.clipId]: ev.target.checked }))}/>
                      <span>{formatTime(item.start, e.project.fps)} · {item.reason}</span>
                    </label>
                    <div className="copy-issue-actions">
                      {item.needsVerify && <span className="copy-badge warn"><AlertTriangle size={11}/>含关键信息，请核听</span>}
                      <button type="button" className="btn" disabled={busy}
                        aria-label={`定位到 ${formatTime(item.start, e.project.fps)} 的字幕`}
                        onClick={() => locate(item.clipId, item.start)}><MapPin size={12}/>定位</button>
                    </div>
                  </div>
                  <div className="copy-diff">
                    <del>{item.original}</del>
                    <ins>{item.suggested}</ins>
                  </div>
                </div>
              })}
            </div>
          </>}
        </section>
      </div>

      <footer className="copy-footer">
        {busy ? <span className="copy-meta"><LoaderCircle size={14} className="rotate"/>{phase || '正在校对字幕…'}</span> :
          suggestions.length > 0 ? <span className="copy-meta">已勾选 <strong>{selectedEdits.length}</strong> / {suggestions.length} 条</span> :
          <span className="copy-meta">共 {targets.length} 条可校对字幕</span>}
        <div className="copy-footer-actions">
          {busy ? <button type="button" className="btn" onClick={() => controller.current?.abort()}>取消校对</button> : <>
            <button type="button" className="btn" onClick={close}>关闭</button>
            {modelReady && <button type="button" className="btn" disabled={!targets.length} onClick={startAi}>
              <Sparkles size={14}/>{suggestions.length ? '重新 AI 校对' : '开始 AI 校对'}
            </button>}
            {suggestions.length > 0 && <button type="button" className="btn primary" disabled={!selectedEdits.length} onClick={applySelected}>
              <Check size={14}/>应用已选 {selectedEdits.length} 条
            </button>}
          </>}
        </div>
      </footer>
    </div>
  </Dialog>
}
