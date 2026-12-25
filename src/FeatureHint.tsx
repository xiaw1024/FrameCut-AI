import { useDeviceCheck, type DeviceItem } from './device-check'
import type { Editor } from './useEditor'

export function useFeature(id:'portrait'|'captions'|'audio') {
  return useDeviceCheck().items.find(item=>item.id===id)!
}
export function FeatureHint({item,editor:e}:{item:DeviceItem;editor:Editor}) {
  if(item.status!=='limited' && item.status!=='unsupported') return null
  return <p role="status" className="device-note issue">{item.name} · {item.detail}{item.advice}
    <button onClick={()=>e.openModal('device')}>查看设备</button>
  </p>
}
