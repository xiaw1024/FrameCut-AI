import { enhancementJob, type Command, type Reply } from './audio-enhance-job.ts'

let job: ReturnType<typeof enhancementJob>
const send = (reply:Reply) => self.postMessage(reply)
self.onmessage = async ({data}:MessageEvent<Command>) => {
  try {
    if (data.type === 'finish') {
      const result = await job.finish(fraction => send({type:'progress',fraction}))
      send({type:'complete',result})
      return
    }
    if (data.type === 'start') job = enhancementJob(data.plan)
    else job.add(data.samples)
    send({type:'ready'})
  } catch (err) {
    send({type:'error',message:err instanceof Error ? err.message : '增强处理失败'})
  }
}
