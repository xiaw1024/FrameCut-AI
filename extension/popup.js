const el=id=>document.getElementById(id)
const names={ollama:'本机 Ollama',agy:'Antigravity',codex:'Codex',claude:'Claude Code'}
const protocols={chat:'Chat Completions',responses:'Responses',gemini:'Gemini',anthropic:'Anthropic'}
function describe({source,destination,model,protocol}) {
  if (source==='personal') return destination+'\n协议 '+protocols[protocol]+' · 模型 '+model
  if (source==='ollama') return names[source]+' · 模型 '+model
  return names[source]+'\n仅按 Agent 名称授权。实际模型和云端服务由该 Agent 控制。'
}
async function main() {
  const state=await chrome.runtime.sendMessage({type:'read'})
  if (state.error) throw Error(state.error)
  const {site,nonce,mode}=state
  el('site').textContent=site
  const pair=mode==='pair'
  const notes={
    idle:'请在指定站点进入助手设置，点击「连接本机扩展」。',
    starting:'正在连接本机助手，请返回页面确认。',
    connected:'这个标签页已连接。获取模型列表和 MCP 配对始终单独确认。'+
      (state.trust?'本页可向已信任的目标发送文本，其他目标仍需确认。':'每次发送前可选择仅允许本次或在本次配对内信任该模型。'),
    pair:'仅授权当前标签页 30 分钟。请核对上方站点，输入该帧序页面显示的 6 位配对码。',
    mcp:'允许这个标签页与已发出配对码的外部 MCP 助手连接？\n'+
      (state.transcript?'将允许对方检索文稿，内容可能发往云端模型。':'仅分享工程概要和提案能力，不授权文稿检索。'),
  }
  if (mode==='models') {
    el('note').textContent='允许本次获取模型列表？\n'+state.destination+'\n协议 '+protocols[state.protocol]+
      '\n本机助手将使用个人 API 密钥查询模型 ID。不发送提示词、文稿或素材，也不会生成内容。'
    el('ok').textContent='允许获取模型'
  } else if (mode==='generate') {
    const warning=state.source==='personal'?'将使用个人 API 密钥，可能产生费用。':
      state.source==='ollama'?'文本将交给本机 Ollama。':'文本可能发往云端并产生费用。'
    el('note').textContent='允许发送以下请求？\n'+describe(state)+'\n共 '+state.prompt.length+
      ' 字。'+warning+'请先检查完整内容。'
    el('details').hidden=false
    el('prompt').textContent=state.prompt
    el('trust').hidden=false
    el('scope').textContent='本次配对剩余时间内，此标签页可向以上目标继续发送文本，无需再次在扩展中确认。断开或到期即失效。'+
      (state.trust?'勾选后将替换下方已信任的目标。':'可在扩展中随时撤销。')
    el('remember').checked=false
    el('remember').onchange=()=>{el('ok').textContent=el('remember').checked?'允许并信任':'允许本次'}
  } else el('note').textContent=notes[mode]
  if (mode==='idle'||mode==='starting') return
  if (pair) {
    el('code').hidden=false
    el('code').required=true
    el('code').focus()
    el('ok').textContent='配对本页'
  }
  el('no').hidden=false
  el('no').textContent=mode==='connected'?'断开本页':pair?'取消配对':'拒绝'
  el('ok').hidden=mode==='connected'
  async function send(message) {
    try {
      const result=await chrome.runtime.sendMessage({nonce,...message})
      if (result.ok) window.close()
      else el('message').textContent=result.error||'该连接已结束。'
    } catch {el('message').textContent='该连接已结束。'}
  }
  if (state.trust) {
    el('trusted').hidden=false
    el('current').textContent=describe(state.trust)+'\n有效至 '+new Date(state.expiresAt).toLocaleTimeString('zh-CN')+' 或本页断开。'
    el('forget').onclick=()=>send({type:'forget'})
  }
  function apply(approved) {
    if (mode==='connected'||(pair&&!approved)) return send({type:'revoke'})
    if (pair) return send({type:'pair',code:el('code').value})
    return send({type:'decide',approved,remember:approved&&mode==='generate'&&el('remember').checked})
  }
  el('no').onclick=()=>apply(false)
  el('form').onsubmit=e=>{e.preventDefault();if(mode!=='connected')void apply(true)}
}
main().catch(()=>{el('note').textContent='未找到配对请求，请重新打开扩展。'})
