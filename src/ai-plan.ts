import { buildEdits,type Command,type PlanData } from './ai-edits.ts'
import {localActions} from './ai-intent.ts'
import {uid,type Draft} from './model.ts'
import {assembleInterview} from './interview-engine.ts'
export type Plan=PlanData & {id:string;title:string;revision:number;before:Draft;origin:string;actions?:Command[];input?:string;selected?:string;peer?:string;copyOnly?:boolean}
export function planFor(before:Draft,revision:number,title:string,origin:string,data:PlanData):Plan{
 return {...data,id:uid(),before,revision,title,origin}
}
export function propose(before:Draft,revision:number,time:number,input:string,origin:string,actions?:Command[],selected?:string){
 const steps=actions??localActions(input,time)
 const data=buildEdits(before,steps,{time,selected,assemble:assembleInterview})
 return {...planFor(before,revision,input,origin,data),actions:steps,input,selected,copyOnly:steps.some(a=>a.op==='assemble')}
}
export function activePlan(plan:Plan,current:Draft,revision:number,selected?:string|null){
 return plan.before===current&&plan.revision===revision&&(!plan.selected||plan.selected===selected)
}
export function changes(plan:Plan){
 const old=new Map(plan.before.project.clips.map(c=>[c.id,c]))
 let added=0,modified=0
 for(const c of plan.draft.project.clips){
  const base=old.get(c.id)
  if(!base)added++
  else if(base!==c&&JSON.stringify(base)!==JSON.stringify(c))modified++
  old.delete(c.id)
 }
 return {added,modified,removed:old.size}
}
