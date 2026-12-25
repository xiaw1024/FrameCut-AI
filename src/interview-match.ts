import { normalized, type InterviewSpan } from './interview-engine.ts'

export type Take={ids:string[]; score:number; text:string; alert?:string}
export type MatchLine={line:string; options:Take[]; choice:number; reviewed:boolean}
export type Candidate = '单独语气词'|'重复原句'|'疑似口误'|'疑似重录'
const number=/[零〇一二两三四五六七八九十百千万亿点\d]+/gu
const qualifier=/暂未|不再|没有|不得|禁止|除外|仅限|至少|至多|最多|最少|未|无|不|没|只|仅/gu

function risk(a:string,b:string) {
  if (a===b) return
  if ((a.match(number)??[]).join(' ')!==(b.match(number)??[]).join(' ')) return '数字可能不同，须核对原声'
  if ((a.match(qualifier)??[]).join(' ')!==(b.match(qualifier)??[]).join(' ')) return '否定或限定词不同，须核对原声'
  return '原句与稿件存在差异'
}
function grams(s:string) {
  const pairs=new Map<string,number>()
  for(let i=1;i<s.length;i++) {
    const g=s.slice(i-1,i+1)
    pairs.set(g,(pairs.get(g)??0)+1)
  }
  return pairs
}
function similarity(a:string,pairs:Map<string,number>,b:string) {
  if(a===b) return 1
  if(a.length<=1 || b.length<=1) return 0
  const n=a.length+b.length
  if(a.includes(b)||b.includes(a)) return 2*Math.min(a.length,b.length)/n
  let common=0
  for(const [pair,count] of grams(b)) common+=Math.min(count,pairs.get(pair)??0)
  return 2*common/(n-2)
}

// Exact matches can span ASR line breaks. Adjacent source candidates are
// never joined across a long gap, parallel takes or different evidence types.
export function matchScript(script:string,source:InterviewSpan[]):MatchLine[] {
  const lines=script.split(/\r?\n|(?<=[。！；？!?;])/u).map(l=>l.trim()).filter(l=>normalized(l))
  if(!lines.length) throw new Error('请粘贴审定稿原句，每行一句。')
  if(lines.length>150 || script.length>12000) throw new Error('请分批匹配，每批最多 150 句、12,000 字。')
  const text=source.map(s=>normalized(s.text))
  // Candidate starts are indexed by shared character pairs. Look back for
  // sentence boundaries crossing into the preceding evidence item.
  const index=new Map<string,number[]>()
  for(let i=0;i<text.length;i++) {
    const s=text[i]+(text[i+1]??'').slice(0,1)
    for(const key of grams(s).keys()){
      const indices=index.get(key)??[]
      indices.push(i)
      index.set(key,indices)
    }
  }
  let comparisons=0
  const used=new Set<string>()
  return lines.map(line=>{
    const target=normalized(line), pairs=grams(target)
    const starts=new Set<number>()
    if(target.length===1) text.forEach((s,i)=>{if(s===target) starts.add(i)})
    else for (const key of pairs.keys()) {
      for(const i of index.get(key)??[]) {
        starts.add(i)
        if(i>0) starts.add(i-1)
      }
    }
    const matches:(Take & {start:number})[]=[]
    for(const i of starts) {
      let combined=''
      for(let j=i;j<Math.min(i+8,source.length);j++) {
        const c=source[j], prev=source[j-1]
        if(j>i && (c.start<prev.end-1e-6 || c.start-prev.end>2 || c.kind!==prev.kind)) break
        combined+=text[j]
        if(combined.length>2.5*target.length) break
        if(combined.length<.4*target.length) continue
        if(++comparisons>350000) throw new Error('候选过多，请缩小文稿范围，分段匹配。')
        const score=similarity(target,pairs,combined)
        if(score<.55) continue
        const spans=source.slice(i,j+1)
        matches.push({start:i,ids:spans.map(s=>s.id),text:spans.map(s=>s.text).join(''),
          score,alert:risk(target,combined)})
        if(score===1) break
      }
    }
    matches.sort((a,b)=>b.score-a.score || a.start-b.start)
    // Adjacent windows around a single take shouldn't fill the alternatives.
    const options:Take[]=[]
    const seen=new Set<string>()
    for (const match of matches) {
      if (match.ids.some(id=>seen.has(id))) continue
      options.push(match)
      match.ids.forEach(id=>seen.add(id))
      if(options.length>=5) break
    }
    const choice=options.findIndex(t=>!t.ids.some(id=>used.has(id)))
    if(choice>=0) options[choice].ids.forEach(id=>used.add(id))
    return {line,options,choice,reviewed:false}
  })
}

// These are review hints, never silent edits. Short generic agreements and
// amounts can legitimately repeat and must be assessed in context.
export function reviewCandidates(spans:InterviewSpan[]) {
  const result=new Map<string,Candidate>()
  const last=new Map<string,InterviewSpan>()
  let previous:InterviewSpan|undefined
  for(const s of spans) {
    const token=normalized(s.text)
    const seen=last.get(token)
    if(/^(嗯+|呃+|啊+|唔+|额+|就是就是|那个那个|这个这个|然后然后)$/u.test(token)) result.set(s.id,'单独语气词')
    else if (token.length>=3 && seen && s.start>=seen.end-1e-6 && s.start-seen.end<20) result.set(s.id,'重复原句')
    else if (/(说错了|重新来|重来一遍|再来一次|这段重录|不好意思我再|更正一下)/u.test(token) ||
      /([\u4e00-\u9fa5]{2,4})\1\1/u.test(token)) result.set(s.id,'疑似口误')
    else if (previous && s.start>=previous.end-1e-6 && s.start-previous.end<5) {
      const before=normalized(previous.text)
      if(before.length>=5 && token.length>=5 && before.slice(0,5)===token.slice(0,5) &&
        similarity(before,grams(before),token)>=.75) result.set(previous.id,'疑似重录')
    }
    previous=s
    last.set(token,s)
  }
  return result
}

// Greedy whole-utterance selection. Preserve source order in the result,
// skip overlapping lanes and never stretch speech to fill the budget.
export function timedSelection(spans:InterviewSpan[],seconds:number,query='') {
  const risks=reviewCandidates(spans)
  const terms=query.trim().split(/\s+/).map(normalized).filter(Boolean)
  const choices=spans.map((span,index)=>{
    const s=normalized(span.text)
    const relevance=terms.filter(t=>s.includes(t)).length
    return {span,score:relevance*100+(risks.has(span.id)?-30:0)+
      (index===0||index===spans.length-1?3:0)+Math.min(1,s.length/10)}
  }).sort((a,b)=>b.score-a.score||a.span.start-b.span.start)
  const picked:InterviewSpan[]=[]
  let remaining=seconds
  for(const {span} of choices) {
    if(span.end-span.start>remaining+1e-6 || span.locked || risks.get(span.id)==='单独语气词' ||
       picked.some(other=>span.start<other.end-1e-6 && span.end>other.start+1e-6)) continue
    picked.push(span)
    remaining-=span.end-span.start
    if(remaining<=1e-6) break
  }
  return picked.sort((a,b)=>a.start-b.start).map(s=>s.id)
}
