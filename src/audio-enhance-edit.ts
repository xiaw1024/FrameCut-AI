import { createClip, detachedAudioTrack } from './editor.ts'
import { audioEnvelope } from './junctions.ts'
import type { Asset, Clip, Draft } from './model.ts'

export function otherAudibleClips(draft:Draft, clip:Clip) {
  const {project} = draft
  const track = project.tracks.find(t => t.id === clip.trackId)
  if (!track || track.locked || track.hidden) return []
  const silent = new Set(draft.assets.filter(a=>a.hasAudio===false).map(a=>a.id))
  return project.clips.filter(c => c.id !== clip.id && c.trackId === clip.trackId &&
    c.kind === clip.kind && !c.audioDetached && c.volume > 0 && !silent.has(c.assetId ?? ''))
    .sort((a,b)=>a.start-b.start)
}

export function enhancementTrack(draft:Draft, clip?:Clip) {
  if (!clip) throw new Error('请先选择有声片段')
  const track = draft.project.tracks.find(t => t.id === clip.trackId)
  if (!track || track.locked) throw new Error('该片段已更改或锁定，请重新选择')
  if (track.hidden) throw new Error('请先显示轨道，再处理音频')
  return track
}

/** The first entry is the inspected clip. Commit all replacements and their
 * media together, preserving the inspector selection through a video split. */
export function attachEnhancedAudio(draft:Draft, items:{clip:Clip;asset:Asset}[]) {
  let {project} = draft
  const focus = items[0]?.clip
  const sourceTrack = enhancementTrack(draft,focus)
  const originals = new Set(project.clips)
  const replacements = new Map(items.map(({clip,asset}) => [clip,asset]))
  if (replacements.size !== items.length ||
      (focus.kind !== 'audio' && focus.kind !== 'video') ||
      items.some(({clip,asset}) => !originals.has(clip) || clip.trackId !== focus.trackId ||
        clip.kind !== focus.kind || asset.kind !== 'audio' || clip.audioDetached)) {
    throw new Error('该片段已更改或锁定，请重新选择')
  }
  let id = focus.id
  // Speed and offset have already been applied by the export decoder. Mix
  // volume and fades, including smooth transition handles, remain editable.
  if (focus.kind === 'audio') {
    project = {...project,clips:project.clips.map(c => {
      const asset = replacements.get(c)
      return asset ? {...c,assetId:asset.id,name:asset.name,offset:0,speed:1} : c
    })}
  } else {
    // A batch of video cuts goes to one continuous, compatible audio lane.
    const destination = detachedAudioTrack(project, sourceTrack.muted, items.map(item => item.clip))
    project = destination.project
    const trackId = destination.track.id
    const added = items.map(({clip,asset}) => {
      const {fadeIn, fadeOut} = audioEnvelope(project,clip)
      return createClip(project,asset,{trackId,start:clip.start,duration:clip.duration,volume:clip.volume,fadeIn,fadeOut})
    })
    const clips = project.clips.map(c => replacements.has(c) ? {...c,audioDetached:true,volume:0} : c)
    project = {...project,clips:[...clips,...added]}
    id = added[0].id
  }
  return {draft:{project,assets:[...draft.assets,...items.map(item=>item.asset)]},id}
}

export function applyEnhancedAudio(draft:Draft, clip:Clip, asset:Asset) {
  return attachEnhancedAudio(draft,[{clip,asset}])
}
