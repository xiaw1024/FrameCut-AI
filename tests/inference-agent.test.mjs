import test from 'node:test'
import assert from 'node:assert/strict'
import { agentCommand, agentResult, capture } from '../server/inference-agent.mjs'

const prompt='合成内容\n--example-data-only'
const text='{"actions":[]}'
const usage={input_tokens:60,output_tokens:12}
const reported={text,usage:{input:60,output:12}}
const line=row=>JSON.stringify(row)+'\n'

test('CLI inputs never become executable paths or arguments and restrict tool permissions',()=>{
  for(const name of ['codex','claude','agy']) {
    const {args,input}=agentCommand(name,prompt)
    assert.ok(!args.join(' ').includes('example-data-only'))
    assert.ok(!args.some(arg=>arg.includes('dangerously') || arg.includes('continue')))
    if (name==='codex') {
      for (const arg of ['--ephemeral','--no-subagents','--ignore-user-config','shell_tool','plugins','hooks','apps','read-only']) {
        assert.ok(args.includes(arg))
      }
    } else if (name==='claude') {
      assert.equal(args[args.indexOf('--tools')+1],'')
      for (const arg of ['--strict-mcp-config','--bare','--restricted','--no-session-persistence']) {
        assert.ok(args.includes(arg))
      }
    } else {
      const settings=JSON.parse(args[args.indexOf('--settings')+1])
      assert.equal(settings.toolPermission,'strict')
      assert.ok(settings.permissions.deny.includes('mcp(*)'))
      assert.ok(settings.permissions.deny.includes('command(*)'))
      assert.ok(JSON.parse(input).message.content.endsWith(prompt))
      assert.equal(input.trim().split('\n').length,1)
    }
    if (name!=='agy') assert.ok(input.endsWith(prompt))
  }
  assert.throws(()=>agentCommand('unknown',prompt))
})

test('CLI structured output extracts the final proposal, never a partial or tool-mediated reply',()=>{
  const last=line({type:'turn.completed',usage})
  const codex=line({type:'thread.started',thread_id:'opaque'})+
    line({type:'item.completed',item:{type:'agent_message',text:'planning'}})+
    line({type:'item.completed',item:{type:'agent_message',text}})
  assert.deepEqual(agentResult('codex',codex+last),reported)
  assert.throws(()=>agentResult('codex',codex))
  assert.throws(()=>agentResult('codex',line({item:{type:'mcp_tool_call'}})+codex+last))
  const claude={type:'result',subtype:'success',result:text,usage}
  assert.deepEqual(agentResult('claude',line(claude)),reported)
  assert.throws(()=>agentResult('claude',line({...claude,permission_denials:[{}]})))
  const agy=line({event:'result',result:{status:'SUCCESS',response:text,usage}})
  assert.deepEqual(agentResult('agy',agy),reported)
  assert.throws(()=>agentResult('agy',line({event:'step_update',step_update:{step_type:'tool'}})+agy))
  assert.throws(()=>agentResult('agy','plain text'))
})

test('isolated node fixture receives only stdin, no extra credentials, and cancellation halts it',async()=>{
  const env={FRAMECUT_AI_KEY:'unrelated',OPENAI_API_KEY:'unrelated',FRAMECUT_AI_CLAUDE_KEY:'dedicated-fixture',
    SystemRoot:process.env.SystemRoot,PATH:process.env.PATH}
  const code=[
    'let value=""',
    'process.stdin.setEncoding("utf8")',
    'process.stdin.on("data",c=>{value+=c})',
    'process.stdin.on("end",()=>{console.log(JSON.stringify({value,cwd:process.cwd(),key:process.env.FRAMECUT_AI_KEY,credential:process.env.OPENAI_API_KEY,claude:process.env.ANTHROPIC_API_KEY}))})',
  ].join(';')
  const signal=AbortSignal.timeout(5000)
  for (const id of ['codex','claude']) {
    const result=JSON.parse(await capture(process.execPath,id,{args:['-e',code],input:prompt},env,signal))
    assert.equal(result.value,prompt)
    assert.match(result.cwd,/framecut-agent-/)
    assert.equal(result.key,undefined)
    assert.equal(result.credential,undefined)
    assert.equal(result.claude,id==='claude'?'dedicated-fixture':undefined)
  }
  await assert.rejects(capture(process.execPath,'codex',
    {args:['-e','setTimeout(()=>{}, 120000)'],input:prompt},env,AbortSignal.timeout(200)),
    err=>err.name==='TimeoutError')
})
