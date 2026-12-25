import test from 'node:test'
import assert from 'node:assert/strict'
import {actionFocus,directActions} from '../src/ai-interaction.ts'
import {validateActions} from '../src/ai-edits.ts'
import {validTool} from '../server/mcp-tools.mjs'

const title={kind:'text',id:'title'}
const caption={kind:'text',id:'caption',isCaption:true}
const photo={kind:'image',id:'shot'}

test('Follow-ups use the selected text without inferring a write from a partial request',()=>{
 for(const clip of [title,caption]){
  for(const input of ['再换一个','换个颜色','再大一点','再加个黑色描边','放到右下角','再改成蓝色']){
   const [action]=directActions(input,clip)
   assert.equal(action.target,clip.id)
   assert.equal(action.scope,'selected')
   assert.equal(actionFocus([action],undefined,clip),clip.id)
  }
 }
 for(const input of ['再换一个','再大一点','再加个黑色描边'])assert.equal(directActions(input,photo),undefined)
 for(const input of ['先别改标题颜色','再换一个，然后发布','标题换个颜色，同时生成一段解说','标题换个颜色？','再改成「新的文字」','加粗并删除字幕']){
  assert.equal(directActions(input,title),undefined,input)
 }
})

test('Implicit chat target yields to an explicit range or ordinal, respecting selected-only edits',()=>{
 const focus=(input,clip,only)=>actionFocus(directActions(input,clip),only,clip)
 assert.equal(focus('标题换个颜色',title),'title')
 assert.equal(focus('标题换个颜色',caption),undefined)
 assert.equal(focus('所有标题改成白色',title),undefined)
 assert.equal(focus('第2个标题加粗',title),undefined)
 assert.equal(focus('当前标题加粗',title),undefined)
 assert.equal(focus('第2个镜头亮度提高10%',photo),undefined)
 assert.equal(focus('画面亮度提高10%',photo),'shot')
 assert.equal(focus('第2个镜头亮度提高10%',photo,'shot'),'shot')
 assert.equal(focus('所有标题改成白色',title,'title'),'title')
})

test('External proposals only accept typed styles and adjustments, with editor validation of combinations',()=>{
 const supported=actions=>validTool('edit_propose',{instruction:'调整画面',actions})
 const text={op:'textStyle',target:'title',bold:false,color:'next',strokeColor:'#041Efc'}
 const clip={op:'adjustClip',index:2,brightness:-10,relative:true}
 assert.equal(supported([text,clip]),true)
 assert.deepEqual(validateActions([text,clip]),[text,clip])
 for(const bad of [{...text,color:'red'},{...text,bold:'true'},{...clip,relative:1},{...text,scope:'selected'},{...clip,selectedOnly:true},{...clip,upload:true}])
  assert.equal(supported([bad]),false)
 for(const bad of [{...clip,rotation:10},{...clip,relative:false},{op:'adjustClip',flip:false},{op:'adjustClip'}])
  assert.throws(()=>validateActions([bad]))
})
