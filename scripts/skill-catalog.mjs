import {readFile} from 'node:fs/promises'

// Explicitly publish only the reviewed guides. No uploaded or global skills,
// scripts, external references or other files enter a model request.
export const skillIds=['framecut-text','framecut-cut','framecut-look','framecut-audio','framecut-story','framecut-review']
const read=async path=>(await readFile(new URL('../skills/'+path,import.meta.url),'utf8')).replace(/\r\n/g,'\n').trim()
export async function skillCatalog(){
 return Promise.all(skillIds.map(async id=>{
  const md=await read(id+'/SKILL.md')
  const meta=await read(id+'/agents/openai.yaml')
  // Project metadata uses single-line front matter and JSON-quoted UI values.
  const header=/^---\nname: ([a-z-]+)\ndescription: ([^\n]+)\n---\n+# ([^\n]+)\n+([\s\S]+)$/.exec(md)
  if(!header||header[1]!==id)throw Error(id+' 的技能名、说明或标题不符合约定')
  const [, ,description,title,guide]=header
  const value=k=>JSON.parse(meta.match(new RegExp('^  '+k+': (".*")$','m'))?.[1]??'null')
  const prefix='请用 $'+id+' '
  const prompt=value('default_prompt')
  if(value('display_name')!==title||!prompt?.startsWith(prefix)||prompt.length<=prefix.length||
     !guide.includes('\n## 外部 MCP\n')||guide.length>900||/\bTODO\b/.test(md))throw Error('请检查技能文档与示例 '+id)
  return {id,title,description,example:prompt.slice(prefix.length),guide}
 }))
}
