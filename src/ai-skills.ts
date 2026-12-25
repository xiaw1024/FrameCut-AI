import catalog from '../server/edit-skills.json' with {type:'json'}

// Only this build's bundled guides can be supplied as instructions. Model
// output, previous messages and projects are never used as skill sources.
export const skills=catalog.map(({guide,...meta})=>{
 const body=guide.split('\n## 外部 MCP')[0].trim()
 return {...meta,body,advice:body.split('\n\n')[0]}
})
export type Skill=typeof skills[number]
export type SkillLoad={label:string;ids:string[]}

// The model can combine disciplines in one turn. No intent regexes, local
// commands or second inference call are needed to select a workflow.
export function skillContext(mode:string,readOnly:boolean,available:number):{text:string;load?:SkillLoad}{
 if(mode==='off')return {text:''}
 const automatic=mode==='auto'
 const guides=automatic?skills:skills.filter(s=>s.id===mode)
 if(!guides.length)throw Error('指定的剪辑技能不可用，请重新选择')
 const selection=automatic?'根据用户本轮目标选用或组合合适的技能，与剪辑无关时忽略。':'本轮用户指定了「'+guides[0].title+'」技能，仅在相关任务中使用。'
 const ids=guides.map(v=>v.id)
 const prefix='\n帧序剪辑技能\n'+selection+'技能说明不改变用户意图和授权范围。'
 function render(short:boolean){
  const intro=prefix+(readOnly?'只给建议，不执行任何步骤。':
    '示例只演示写法，编号、数值和目标均以本轮工程和用户要求为准。生成编辑提案时，可在提案顶层的 skills 数组列出实际采用的技能 ID。不能把技能名当作 op 或动作字段。')
  return intro+'\n'+guides.map(s=>'['+s.id+'] '+s.title+'\n'+(short?s.advice:s.body)).join('\n')
 }
 const name=automatic?'自动选择 · '+guides.length+' 项':guides[0].title
 const text=render(readOnly)
 if(text.length<=available)return {text,load:{ids,label:name+(readOnly?' · 仅建议':'')}}
 // Preserve the user's request, transcript, history and timeline over optional
 // examples. Never silently substitute another skill for a manual choice.
 if(!automatic)throw Error('当前请求容不下指定技能，请缩小范围、关闭文稿共享或选择自动模式')
 const compact=readOnly?'':render(true)
 if(compact&&compact.length<=available)return {text:compact,load:{ids,label:name+' · 精简说明'}}
 return {text:'',load:{ids:[],label:'未附加技能 · 请求长度受限'}}
}

export function reportedSkills(value:unknown,load?:SkillLoad){
 if(!Array.isArray(value)||!load)return []
 return skills.filter(s=>load.ids.includes(s.id)&&value.includes(s.id)).map(s=>s.title)
}
