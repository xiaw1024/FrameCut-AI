import type { Clip } from './model.ts'
import { effectIndex, effects, gradeIndex, grades, newEffect, type Look } from './look-render.ts'

type Treatment = Pick<Clip, 'grade' | 'effects'>
export type Card = Look & { recipe?: Treatment }

function combo(name: string, filter: string, amount: number, ...layers: [string, number][]): Card {
  const grade = gradeIndex.get(filter)!
  const items = layers.map(([id, strength]) => newEffect(effectIndex.get(id)!, strength))
  const parts = layers.map(([id]) => effectIndex.get(id)!)
  return { id: 'recipe-' + filter, name, category: '组合', animated: parts.some(x => x.animated),
    tags: [grade.name, ...parts.map(x => x.name)].join(' · '),
    recipe: {grade: {id: filter, strength: amount}, effects: items} }
}

export const combos = [
  combo('公路电影','teal-orange',.93,['op-push',.48],['atm-grain',.34],['atm-scope',.78]),
  combo('雨夜霓虹','hk-night',.95,['atm-rain',.88],['atm-vignette',.52]),
  combo('冬日来信','alpine',.86,['atm-snow',1],['atm-postcard',.75]),
  combo('千禧录像','vivid',.65,['op-shake',.2],['atm-vhs',.8],['atm-dv',.94]),
  combo('午夜电波','cyber',1,['op-rgb',.65],['op-signal',.44],['atm-scan',.7]),
  combo('暖阳记忆','sunset',.85,['atm-leak',.75],['atm-super8',.97]),
  combo('昭和胶片','negative',.98,['atm-grain',.62],['atm-strip',.96]),
  combo('柔雾花园','porcelain',.83,['op-soft',.42],['atm-blossom',.95]),
  combo('无声年代','mono',1,['atm-scratch',.94],['atm-vignette',.8]),
  combo('长夜星芒','noir-gold',1,['atm-stars',.89],['atm-streak',.58]),
  combo('初夏晴空','clear',.81,['op-pan',.44],['atm-rays',.65],['atm-dust',.84]),
  combo('日常食记','food',.8,['atm-bloom',.48],['atm-instant',.9]),
]

export const filterCards: Card[] = grades
export const effectCards: Card[] = [...effects, ...combos]
export const cardIndex = new Map([...filterCards, ...effectCards].map(item => [item.id, item]))

export function treatment(item: Card): Treatment {
  if (item.recipe) return item.recipe
  if (gradeIndex.has(item.id)) return {grade: {id: item.id, strength: 1}}
  return {effects: [newEffect(item)]}
}

// Clicking an already-used effect removes it. A disabled layer is first
// restored with its own timing and parameters. Hover never removes a layer.
export function applyCard(item: Card, c: Clip, hover = false): Treatment {
  const patch = treatment(item)
  if (patch.grade) {
    if (!item.recipe && c.grade?.id === item.id) return {grade: {...c.grade, disabled: false}}
    return patch
  }
  const layers = c.effects ?? []
  const existing = layers.find(fx => fx.id === item.id)
  if (!existing && item.id.startsWith('rev-')) {
    const length = Math.min(.7, c.duration / 2)
    const exit = item.category === '出场'
    const keep = layers.filter(fx => effectIndex.get(fx.id)?.category !== item.category)
    const timing = exit ? {start:c.duration-length} : {end:length}
    return {effects:[...keep, {...newEffect(item), ...timing}]}
  }
  if (!existing) return {effects: [...layers, ...patch.effects!]}
  if (!existing.disabled && !hover) return {effects: layers.filter(fx => fx !== existing)}
  return {effects: layers.map(fx => fx === existing ? {...fx, disabled: false} : fx)}
}
