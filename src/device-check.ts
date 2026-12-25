import { useEffect, useSyncExternalStore } from 'react'
import { deviceItems, type DeviceItem } from './device-check-results.ts'

export type { DeviceId, DeviceItem, DeviceStatus } from './device-check-results.ts'

type Snapshot = { items: DeviceItem[]; ready:boolean; checking:boolean; checkedAt?:number }
const initial:Snapshot = { items:deviceItems({}), ready:false, checking:false }
let snapshot = initial
const subscribers = new Set<() => void>()
function publish(next:Snapshot) {
  snapshot = next
  subscribers.forEach(fn => fn())
}
function subscribe(fn:() => void) {
  subscribers.add(fn)
  return () => { subscribers.delete(fn) }
}
const read = () => snapshot

// Top bar, preferences, export and details all share one in-flight round.
// Keep the last completed results visible until a refresh settles.
async function refresh() {
  if (snapshot.checking) return
  publish({...snapshot,checking:true})
  let items = initial.items
  try {
    const { probeDevice } = await import('./device-check-probes.ts')
    items = deviceItems(await probeDevice())
  } catch { /* A missing diagnostic bundle must not disable editing. */ }
  publish({items,ready:true,checking:false,checkedAt:Date.now()})
}

export function useDeviceCheck() {
  const state = useSyncExternalStore(subscribe,read,() => initial)
  useEffect(() => {
    if (!snapshot.ready) void refresh()
  }, [])
  return {...state,refresh}
}
