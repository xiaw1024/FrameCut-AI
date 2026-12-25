import { blank, createClip, insertTrack, place } from './editor'
import { defaultPicture } from './picture'
import type { Keyframe } from './keyframes'
import { readAsset } from './media'
import type { Asset, ClipEffect } from './model'

export const examples = [
  { file:'peaks',name:'日照金山' },{ file:'ocean',name:'海面微光' },
  { file:'highlands',name:'云雾山谷' },{ file:'stars',name:'雪夜星河' },
]
export function sceneUrl(id:string) {
  return import.meta.env.BASE_URL + 'scenes/' + id + '.jpg'
}
export async function sceneFile(id:string) {
  const info = examples.find(a => a.file === id)
  if (!info) throw new Error('没有这份示例素材')
  const response = await fetch(sceneUrl(info.file))
  if (!response.ok) throw new Error('示例素材加载失败')
  return new File([await response.blob()], info.name + '.jpg', {type:'image/jpeg',lastModified:0})
}

export async function sampleDraft() {
  let {project} = blank()
  project.name = '山海之间 · 示例'
  const assets: Asset[] = []
  const fx = (id:string,strength:number):ClipEffect => ({id,strength,speed:1})
  const looks = [
    {grade:{id:'teal-orange',strength:.72}, effects:[fx('op-push',.36),fx('atm-snow',.71)]},
    {grade:{id:'forest',strength:.65}, effects:[fx('op-pan',.33),fx('atm-fog',.4)]},
    {grade:{id:'ocean',strength:.64}, effects:[fx('op-pull',.4),fx('atm-stars',.52)]},
    {grade:{id:'moon',strength:.56}, effects:[fx('op-push',.28),fx('atm-vignette',.46)]},
  ]
  try {
    for (const [i, name] of ['peaks','highlands','ocean','stars'].entries()) {
      const a = await readAsset(await sceneFile(name))
      assets.push(a)
      const frame = createClip(project,a,{...looks[i],duration:3,fadeOut:i===3?.35:0,brightness:i===0?.78:1})
      project = place(project,frame).project
    }
    project.transitions = ['dissolve','push-left','leak'].map((id,i)=>({id,from:project.clips[i].id,to:project.clips[i+1].id,duration:.8,easing:'smooth'}))
    for (const [i,label] of ['山海之间','沿着山谷的风','去往海的尽头','直到星空升起'].entries()) {
      const text = createClip(project,undefined,{text:label,name:label,fontSize:i===0?120:53,
        bold:i===0, y:i===0?-.02:.32,fadeIn:i===0?0:.35,fadeOut:.4,duration:2.8,
        isCaption:i>0,
        typography:i===0 ? {letterSpacing:32,animation:'shine',animationDuration:2.8,shadowBlur:12} :
          {animation:i===1?'rise':i===2?'typewriter':'highlight',animationDuration:i===3?2:.8,
           letterSpacing:4,strokeWidth:2,strokeColor:'#182b33',highlightColor:'#ffe9aa'}})
      project = place(project,text, i*3).project
    }
    const subtitle='B E T W E E N   P E A K S   A N D   T I D E S'
    project = place(project,createClip(project,undefined,{text:subtitle,name:'副标题',fontSize:27,bold:false,y:.098,
      fontFamily:'Arial',duration:2.8,fadeOut:.4}),0).project
    return {project,assets}
  } catch(error) {assets.forEach(a => URL.revokeObjectURL(a.url));throw error}
}

// The small window grows into the next full-frame scene. All poses and
// typography are ordinary editable clips, with no baked animation.
export async function pictureDraft() {
  const assets: Asset[]=[]
  const {project,track}=insertTrack(blank().project,'video')
  project.name='山海手记 · 画中画与关键帧'
  const base=project.tracks[1].id
  const point=(time:number,x:number,y:number,scale:number,rotation=0,opacity=1):Keyframe=>
    ({time,x,y,scale,rotation,opacity,curve:'smooth'})
  try {
    for (const id of ['peaks','ocean','stars']) assets.push(await readAsset(await sceneFile(id)))
    for (let i=0;i<3;i++) {
      project.clips.push(createClip(project,assets[i],{trackId:base,start:i*4,duration:i===2?2:4,
        brightness:i===2 ? 1 : .71,fadeOut:i===2 ? .5 : 0,
        keyframes:[point(0,0,0,1.08),point(i===2 ? 2-1/project.fps : 3.9,0,0,1.14)]}))
      if (i===2) break
      project.clips.push(createClip(project,assets[i+1],{trackId:track.id,start:i*4,duration:4,
        picture:{...defaultPicture,shape:'wide',radius:5,stroke:6,color:'#fff9e8'},
        keyframes:[point(0,.79,.12,.34,12,0),point(.8,.235,-.01,.405,4),
          point(2.8,.218,.01,.44,-3),point(3.9,0,0,1.08)]}))
    }
    let p=project
    for(const [i,text] of ['山海手记','仰望星河'].entries()){
      p=place(p,createClip(p,undefined,{text,name:text,fontFamily:'SimSun',fontSize:138,
        color:'#fffbed',x:-.225,y:-.016,fadeOut:.4,duration:3.1,
        typography:{letterSpacing:19,animation:'rise',animationDuration:.75,shadowOpacity:.5,shadowBlur:16}}),i*4).project
      const subtitle=i===0?'01    /    BETWEEN PEAKS & TIDES':'02    /    UNDER THE STARS'
      p=place(p,createClip(p,undefined,{text:subtitle,name:'章节 '+(i+1),fontFamily:'Arial',fontSize:25,
        x:-.225,y:.11,bold:false,color:'#ffefc0',fadeIn:.45,fadeOut:.35,duration:2.9,
        typography:{letterSpacing:4}}),i*4+.2).project
    }
    return {project:p,assets}
  } catch(error) { assets.forEach(a=>URL.revokeObjectURL(a.url));throw error }
}
