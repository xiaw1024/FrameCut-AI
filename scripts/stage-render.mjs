import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { skillIds } from './skill-catalog.mjs'

// Stage a standalone server. No projects, application source, local settings,
// test data or dev dependencies are copied into the distributable.
const root = fileURLToPath(new URL('../', import.meta.url))
const json = async path => JSON.parse(await readFile(join(root,path),'utf8'))
const {version,dependencies} = await json('package.json')
const lock = await json('package-lock.json')
const modulePath = 'node_modules/playwright-core'
const installed = await json(modulePath+'/package.json')
const core = lock.packages[modulePath]
if (core.version !== installed.version || core.version !== dependencies['playwright-core'] ||
  core.dev || Object.keys(installed.dependencies ?? {}).length) {
  throw new Error('请先核对 playwright-core 版本、运行时依赖和锁文件，然后执行 npm ci')
}
const base = {name:'video-editor-render', version, dependencies:{'playwright-core':core.version}}
const manifest = {...base,private:true,type:'module',scripts:{start:'node server/render-service.mjs','serve:render':'node server/render-service.mjs',
  'serve:assistant':'node server/assistant.mjs','mcp':'node server/mcp.mjs'}}
const minimalLock = {name:base.name,version,lockfileVersion:3,requires:true,packages:{'':base,[modulePath]:core}}
const temporary = join(root,'.local')
await mkdir(temporary,{recursive:true})
const stage = await mkdtemp(join(temporary,'render-'+version+'-'))
for (const path of ['dist','server','docs','extension','scripts/native-setup.mjs','scripts/register-native.ps1',
  '启动渲染服务.cmd','启动AI剪辑.cmd',modulePath]) {
  await cp(join(root,path),join(stage,path),{recursive:true})
}
// Bundle the portable definitions, not arbitrary files in the skills folder.
for (const id of skillIds) {
  for (const name of ['SKILL.md','agents/openai.yaml']) {
    const path=join('skills',id,name)
    await cp(join(root,path),join(stage,path))
  }
}
const readme = await readFile(join(root,'server/README.md'),'utf8')
await writeFile(join(stage,'README.md'),readme.replaceAll('](../docs/','](docs/'))
for (const [name,data] of [['package.json',manifest],['package-lock.json',minimalLock]]) {
  await writeFile(join(stage,name),JSON.stringify(data,null,2)+'\n')
}
console.log(stage)
