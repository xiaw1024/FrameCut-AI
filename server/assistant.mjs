import {startRenderService} from './render-service.mjs'
if(process.env.RENDER_ORIGIN)throw new Error('独立连接器仅支持本机地址，线上请运行渲染服务')
process.env.FRAMECUT_AI_QUEUE??='4'
const service=await startRenderService({local:true,port:Number(process.env.RENDER_PORT??5191)})
console.log('帧序 · 本机助手 '+service.origin)
console.log('仅在受信任的本机使用。按 Ctrl+C 退出。')
process.once('SIGINT',service.close)
process.once('SIGTERM',service.close)
