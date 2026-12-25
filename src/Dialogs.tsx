import { type Editor } from './useEditor'
import { Dialog, Ratios } from './ui'
import ExportDialog, { type ExportDraftSettings } from './ExportDialog'
import { Projects, CreateProject } from './Projects'
import { DeviceCheck } from './DeviceCheck'
import { useRenderServer } from './render-client'

function Devices({close}:{close:()=>void}) {
  const {server,refresh}=useRenderServer()
  return <DeviceCheck close={close} server={server} onRefreshServer={refresh}/>
}
const shortcuts = [
  ['播放 / 暂停', 'Space'], ['上一帧 / 下一帧', '← / →'], ['后退 / 前进一秒', 'Shift + ← / →'], ['跳到开头 / 结尾', 'Home / End'],
  ['分割片段', 'Ctrl + B'], ['删除左侧 / 右侧', 'Q / W'], ['删除片段', 'Delete'], ['复制片段', 'Ctrl + D'],
  ['复制 / 粘贴到播放头','Ctrl + C / V'], ['添加或移除标记','M'], ['撤销 / 重做','Ctrl + Z / Ctrl + Shift + Z'],
  ['波纹删除','Shift + Delete'], ['分离音频','Ctrl + Shift + A'], ['设为入点 / 出点','I / O'], ['清除区间','Alt + X'], ['循环播放','L'],
  ['添加或移除关键帧','K'], ['另存本机副本','Ctrl + Shift + S'],
  ['导入素材', 'Ctrl + I'], ['下载工程','Ctrl + S'], ['导出视频','Ctrl + E'], ['快捷键','?'],
]
export function Dialogs({
  editor: e,
  exportReturn,
  onSaveExportReturn,
}: {
  editor: Editor
  exportReturn?: ExportDraftSettings | null
  onSaveExportReturn?: (settings: ExportDraftSettings | null) => void
}) {
  const close = () => e.openModal(null)
  const a = e.preview
  if (a) return <Dialog title={a.name} close={() => e.setPreview(undefined)}>
    <div className="asset-preview">{a.kind === 'image' ? <img src={a.url} alt={a.name} width={a.width} height={a.height}/> :
      a.kind === 'video' ? <video src={a.url} poster={a.thumbnail} controls playsInline width={a.width} height={a.height}/> :
        <audio src={a.url} controls/>}</div>
    <div className="buttons"><button className="btn primary" onClick={() => {e.addAsset(a.id); e.setPreview(undefined)}}>添加到时间轴</button></div>
  </Dialog>
  if (e.modal === 'export') return <ExportDialog editor={e} saved={exportReturn} onSaveReturn={onSaveExportReturn}/>
  if (e.modal === 'device') return <Devices close={close}/>
  if (e.modal === 'ratio') return <Dialog title="画面比例" close={close}>
    <Ratios project={e.project} change={p => { e.change(p); close() }}/>
  </Dialog>
  if (e.modal === 'shortcuts') return <Dialog title="快捷键" close={close}>
    <dl className="shortcuts">{shortcuts.map(([name,key]) => <div key={name} className="row"><dt>{name}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
  </Dialog>
  if (e.modal === 'projects') return <Projects editor={e} />
  if (e.modal === 'create') return <CreateProject editor={e} />
  return null
}
