import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// No browser or OS settings are touched. Prepare first, load the generated
// extension in Chrome, then bind Chrome's actual extension ID to the host.
const root=fileURLToPath(new URL('../',import.meta.url))
const home=join(homedir(),'.framecut-editor','native')
const hostName='com.framecut.editor'
const json=async(path,value)=>writeFile(path,JSON.stringify(value,null,2)+'\n',{mode:0o600})
function origin(value) {
  const bad=()=>{throw Error('请填写单个受信任的 HTTPS 站点源，仅含协议、域名和可选端口。')}
  let u
  try { u=new URL(value) } catch { bad() }
  if (u.protocol!=='https:' || u.username || u.password || u.pathname!=='/' ||
      u.search || u.hash || !/^[a-z0-9.-]+$/.test(u.hostname) || !u.hostname.includes('.') ||
      /[\s*@?#\\]/.test(value)) bad()
  return u.origin
}
export async function prepare(site,base=home) {
  site=origin(site)
  const folder=join(base,'extension')
  await mkdir(folder,{recursive:true,mode:0o700})
  for (const name of ['worker.mjs','popup.html','popup.js']) await copyFile(join(root,'extension',name),join(folder,name))
  await copyFile(join(root,'server','native-policy.mjs'),join(folder,'native-policy.mjs'))
  await writeFile(join(folder,'site.mjs'),'export const site='+JSON.stringify(site)+'\n')
  await json(join(folder,'manifest.json'),{
    manifest_version:3, name:'帧序本机连接器',version:'2.3.0',
    description:'仅允许指定工作台经用户确认访问帧序本机助手。',
    permissions:['nativeMessaging'],
    externally_connectable:{matches:['https://'+new URL(site).hostname+'/*']},
    background:{service_worker:'worker.mjs',type:'module'},
    action:{default_popup:'popup.html',default_title:'帧序本机连接器'},
  })
  await json(join(base,'site.json'),{site})
  return folder
}
export async function bind(extensionId,port=5191,base=home) {
  if (!/^[a-p]{32}$/.test(extensionId)) throw Error('请填写 Chrome 实际显示的 32 位扩展 ID。')
  if (!Number.isInteger(port) || port<1 || port>65535) throw Error('端口无效。')
  const {site}=JSON.parse(await readFile(join(base,'site.json'),'utf8'))
  const configPath=join(base,'native-settings.json')
  const windows=process.platform==='win32'
  const launcher=join(base,windows?'launch.cmd':'launch')
  const args=[process.execPath,join(root,'server','native-host.mjs'),configPath]
  if (args.some(arg=>windows ? /[\r\n"%!^&|<>]/.test(arg) : /[\r\n']/.test(arg))) {
    throw Error('安装路径含启动器无法处理的特殊字符。请将帧序放在普通用户目录内。')
  }
  await json(configPath,{extensionId,site:origin(site),port})
  // The browser supplies the immutable chrome-extension://<id>/ origin. No
  // page input is substituted into this fixed launcher or into shell options.
  const command=windows?
    '@echo off\r\n@chcp 65001 >nul\r\n'+args.map(a=>'"'+a+'"').join(' ')+' "%~1"\r\n' :
    '#!/bin/sh\nexec '+args.map(a=>"'"+a+"'").join(' ')+' "$1"\n'
  await writeFile(launcher,command,{mode:0o700})
  const manifest=join(base,hostName+'.json')
  await json(manifest,{name:hostName,description:'帧序本机助手',type:'stdio',path:launcher,
    allowed_origins:['chrome-extension://'+extensionId+'/']})
  return manifest
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const [command,value,port]=process.argv.slice(2)
    if (command==='prepare') console.log('在 Chrome 加载已解压扩展文件夹\n'+await prepare(value))
    else if (command==='bind') console.log('已生成宿主清单，未注册到浏览器\n'+await bind(value,Number(port??5191)))
    else throw Error('请先运行 prepare <HTTPS 站点源>，再运行 bind <扩展 ID> [本机端口]。')
  } catch (error) {
    console.error(error.code==='ENOENT'?'请先准备扩展文件。':error.message)
    process.exitCode=1
  }
}
