import { Check, ChevronRight, CircleHelp, HardDrive, Info, Laptop, RefreshCw, Server, TriangleAlert } from 'lucide-react'
import { Dialog } from './ui'
import { useDeviceCheck, type DeviceId, type DeviceItem, type DeviceStatus } from './device-check'
import './device-check.css'

export type DeviceServer = { status:DeviceStatus; detail:string; advice?:string }
type Props = { close:()=>void; server?:DeviceServer; onRefreshServer?:()=>void }

const labels = {ok:'可用',limited:'受限',unsupported:'不可用',unknown:'未确认'}
const features = ['h264','vp9','portrait','captions','audio'] as const
const environment = ['secure','canvas','webgl2','wasm','simd','worker'] as const
const storage = ['storage','disk','memory'] as const

function Indicator({status,pending=false,estimate=false}: {status:DeviceStatus;pending?:boolean;estimate?:boolean}) {
  const Icon = status==='ok' ? Check : status==='limited' ? Info : status==='unknown' ? CircleHelp : TriangleAlert
  return <span className="dc-state" data-state={status}><Icon size={13}/>{pending ? '检测中' : estimate && status==='ok' ? '已估算' : labels[status]}</span>
}

function recommendation(items:DeviceItem[],server?:DeviceServer) {
  const find = (id:DeviceId) => items.find(i => i.id===id)
  const needs = (id:DeviceId) => ['limited','unsupported'].includes(find(id)?.status ?? 'unknown')
  for (const id of ['storage','secure','canvas'] as const) {
    if (needs(id)) return find(id)!.advice
  }
  if (find('h264')?.encoder===false && find('vp9')?.encoder===false && server?.status==='ok')
    return '常用本机编码受限。确认允许上传后，可选择服务端导出。'
  const priority = ['h264','vp9','worker','simd','wasm','webgl2','disk','audio','captions','portrait'] as const
  const next = priority.find(id => needs(id) && find(id)?.advice)
  if (next) return find(next)!.advice
  if (items.some(i => i.status==='unknown' && !['disk','memory'].includes(i.id)))
    return '部分条件未确认，可重新检测或先试用一个短片段。'
  return '优先使用本机处理。长视频或高分辨率项目可先试导一小段。'
}

export function DeviceCheck({close,server,onRefreshServer}:Props) {
  const {items,ready,checking,refresh,checkedAt} = useDeviceCheck()
  const byId = new Map(items.map(item => [item.id,item]))
  const rows = (ids:readonly DeviceId[]) => ids.map(id => {
    const item = byId.get(id)!
    return <div key={id} data-check={id} className="dc-row">
      <div className="dc-item-head">
        <span>{item.name}</span><Indicator status={item.status} pending={!ready} estimate={id==='disk' || id==='memory'}/>
      </div>
      <div className="dc-description">{ready ? item.detail : '检测中…'}
        {ready && item.advice && <span>{item.advice}</span>}
      </div>
    </div>
  })
  const problemCount = environment.filter(id => ['limited','unsupported'].includes(byId.get(id)!.status)).length
  return <Dialog title="设备与处理" close={close}>
    <div className="device-check">
      <div className="dc-summary">
        <div><div className="dc-stamp">{checking || !ready ? '正在检查本机能力…' :
          '本机检测 · '+new Date(checkedAt!).toLocaleTimeString('zh-CN',{hour12:false})}</div>
          <p aria-live="polite">{ready ? recommendation(items,server) : '检测不会读取素材或下载模型。'}</p>
        </div>
        <button className="btn" disabled={checking} onClick={() => { void refresh(); onRefreshServer?.() }}>
          <RefreshCw/>重新检测
        </button>
      </div>
      <section>
        <h3><Laptop/>本机处理</h3>
        {rows(features)}
        <p className="dc-note">视频检查使用 WebCodecs 720p 配置。字幕和抠像仅检查运行条件，检测不下载模型。</p>
      </section>
      <section>
        <h3><Server/>服务端处理</h3>
        <div className="dc-row">
          <div className="dc-item-head">视频导出<Indicator status={server?.status ?? 'unknown'}/></div>
          <div className="dc-description">{server?.detail || '暂未获取服务端状态。'}{server?.advice && <span>{server.advice}</span>}</div>
        </div>
        <p className="dc-note">设备检测不发送素材。对话权限可在 AI 助手中设置，服务器导出和审校交接需单独确认。</p>
      </section>
      <section>
        <h3><HardDrive/>浏览器存储与设备</h3>
        {rows(storage)}
        <p className="dc-note">站点配额和内存为浏览器估值，无法据此确定实际剩余磁盘和可用内存。</p>
      </section>
      <details className="dc-advanced">
        <summary><ChevronRight/>浏览器基础能力
          <span>{!ready ? '检测中' : problemCount ? problemCount+' 项受限' : environment.length+' 项'}</span>
        </summary>
        {rows(environment)}
      </details>
    </div>
  </Dialog>
}
