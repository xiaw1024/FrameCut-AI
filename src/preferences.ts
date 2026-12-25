import {useState} from 'react'

const key = 'frame-preferences'
const defaults = {imageSeconds:5,textSeconds:3,append:false}
function initial() {
  try {
    const saved=JSON.parse(localStorage.getItem(key) || '{}')
    const valid = (n:number)=>Number.isInteger(n) && n>=1 && n<=60
    return {
      imageSeconds:valid(saved.imageSeconds)?Number(saved.imageSeconds):defaults.imageSeconds,
      textSeconds:valid(saved.textSeconds)?Number(saved.textSeconds):defaults.textSeconds,
      append:saved.append===true,
    }
  } catch {return defaults}
}
export function usePreferences() {
  const [options,set]=useState(initial)
  function change(patch:Partial<typeof defaults>) {
    const next={...options,...patch}
    set(next)
    try {localStorage.setItem(key,JSON.stringify(next))}catch { /* Available for this session. */ }
  }
  return [options,change] as const
}
