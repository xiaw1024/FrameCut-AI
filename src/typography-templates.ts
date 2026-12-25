import { scaleTextPatch, textSafeWidth, type TextPatch, type TextStyle, type TextTemplate } from './typography-types.ts'

// Original styles authored for a 1080 px short edge. Anchor offsets are
// normalized to the project, so corner tags stay in their corners in portrait.
type Options = TextStyle & Partial<Omit<TextPatch, 'fontSize' | 'typography' | 'color'>>
const featured = new Set(['headline', 'scroll', 'cinema', 'speech', 'bilingual', 'popcorn',
  'wow', 'neon', 'soda', 'horizon', 'interview', 'on-air'])
const group = (category: string, defaults: Options = {}) => (
  id: string, name: string, sample: string, size: number, color: string, options: Options, tags = '',
): TextTemplate => {
  const { x = 0, y = 0, fontFamily = 'Microsoft YaHei', bold = true, align = 'center',
    shadow = false, background = false, ...typography } = { ...defaults, ...options }
  return {
    id, name, sample, category, tags: category + ' ' + tags, featured: featured.has(id),
    style: { x, y, fontSize: size, fontFamily, color, bold, align, shadow, background, typography },
  }
}
const title = group('标题', {shadow:true})
const caption = group('字幕', {y:.35,shadow:true,bold:false,lineHeight:1.28})
const show = group('综艺', {shadow:true,shadowBlur:0,shadowX:6,shadowY:9,strokeWidth:8,strokeColor:'#281634'})
const fancy = group('花字')
const intro = group('片头', {shadow:true,letterSpacing:8})
const label = group('信息条', {x:-.18,y:.29,align:'left',background:true,backgroundOpacity:.95,
  lineHeight:1.19,paddingX:25,paddingY:13,radius:6})
const badge = group('角标', {x:.30,y:-.35,background:true,backgroundOpacity:.96,lineHeight:1.2,paddingX:18,paddingY:9,radius:8})
const white = '#ffffff'
const ink = '#141827'
const song = 'SimSun'
const brush = 'KaiTi'
const black = 'SimHei'

export const textTemplates: TextTemplate[] = [
  title('headline','醒目大标题','向光而行',146,white,{letterSpacing:8,shadowBlur:16,shadowY:6,animation:'rise'},'白字 粗体'),
  title('scroll','水墨题字','山河入画',159,'#fff4d2',{fontFamily:brush,letterSpacing:15,shadowBlur:4,shadowX:4,shadowY:7,animation:'wipe'},'书法 国风 楷体'),
  title('cinema','鎏金电影','岁月长歌',146,'#fff8d6',{fontFamily:song,letterSpacing:18,gradient:true,gradientColor:'#cc8737',animation:'shine',animationDuration:3.2},'金色 宋体'),
  title('speed','动感竞技','突破极限',145,'#edff49',{italic:true,fontFamily:black,strokeWidth:4,strokeColor:ink,shadowX:9,shadowY:8,shadowBlur:0,animation:'pop'},'体育 运动'),
  title('report','蓝调新闻','今日观察',124,white,{letterSpacing:5,gradient:true,gradientColor:'#89cfff',strokeWidth:2,strokeColor:'#113a81',animation:'curtain'},'资讯 播报'),
  title('magazine','留白杂志','城市漫游',130,white,{fontFamily:song,bold:false,letterSpacing:28,underline:true,shadowOpacity:.6},'极简 时尚'),
  title('poster','海报高光','灵感正在发生',105,ink,{background:true,backgroundColor:'#feea61',backgroundOpacity:1,paddingX:32,paddingY:6,radius:1,shadow:false,italic:true,animation:'wipe'},'黄底 海报'),
  title('cool','冰蓝立体','未来已来',145,'#ffffff',{gradient:true,gradientColor:'#65edf3',strokeColor:'#156495',strokeWidth:5,shadowColor:'#0e284e',shadowBlur:0,shadowX:4,shadowY:10,animation:'drop'},'科技 未来'),

  caption('speech','经典白字','为热爱一路向前',54,white,{strokeWidth:2.5,strokeColor:'#141414',shadowBlur:4,shadowY:2},'对白 白色 描边'),
  caption('yellow','醒目黄字','记住这个小技巧',58,'#ffe750',{bold:true,strokeWidth:3.5,strokeColor:'#19120c'},'口播 黄字'),
  caption('bilingual','双语字幕','下一站，海边\nNext stop, the sea',43,white,{background:true,backgroundOpacity:.64,radius:8,paddingX:24,paddingY:9,shadow:false,lineHeight:1.34,y:.33},'中英 双行'),
  caption('film-line','电影对白','风从海上来。',56,'#fff9e7',{fontFamily:song,letterSpacing:3,shadowBlur:5,strokeWidth:1.3,strokeColor:'#080707'},'文艺 宋体'),
  caption('explain','半透黑底','故事从这里开始',53,white,{background:true,backgroundOpacity:.73,shadow:false,paddingX:22,paddingY:8,radius:10},'解说 讲解'),
  caption('focus','逐字重点','跟上我的节奏',61,white,{bold:true,strokeWidth:4,strokeColor:ink,animation:'highlight',highlightColor:'#ffde33',animationDuration:2.3},'卡拉 OK 高亮'),
  caption('paper','白底黑字','今天也是好天气',50,ink,{background:true,backgroundOpacity:.94,backgroundColor:white,paddingX:27,paddingY:7,radius:40,shadow:false},'纯净 字幕条'),
  caption('diary','手记打字','在路上，遇见自己',55,'#fff3cc',{fontFamily:brush,animation:'typewriter',animationDuration:1.8,shadowBlur:8},'日记 旅行'),

  show('popcorn','爆米花','笑出声！',121,'#ffe550',{italic:true,shadowColor:'#f53d37',shadowOpacity:1,animation:'bounce'},'搞笑 爆笑'),
  show('wow','惊叹号','哇哦！',147,white,{strokeColor:'#294db8',shadowColor:'#50e6ff',shadowOpacity:1,animation:'pop'},'惊讶 感叹'),
  show('plot','剧情反转','大反转',128,'#ff5841',{strokeColor:white,shadowColor:'#430d22',shadowOpacity:1,animation:'drop'},'红白 反转'),
  show('cheer','应援欢呼','好耶！',135,'#fff1fb',{strokeColor:'#ed3890',shadowColor:'#9d1564',animation:'wave',animationDuration:1.5},'粉色 开心'),
  show('awkward','无语凝噎','沉默了…',108,'#d3eeff',{strokeWidth:6,strokeColor:'#1e2742',shadowColor:'#4f77aa',shadowY:7,shadowX:1,animation:'typewriter'},'尴尬 冷场'),
  show('oops','出乎意料','居然是我？',114,'#bdff8d',{strokeColor:'#184133',italic:true,shadowColor:'#5a8722',animation:'swing'},'疑问 奇怪'),
  show('amazing','全场焦点','绝了！',137,'#fffada',{gradient:true,gradientColor:'#ffaf16',shadowColor:'#ea5926',strokeColor:'#682317',animation:'pulse'},'夸赞 金色'),
  show('arrive','隆重登场','主角驾到',114,white,{strokeColor:'#59269a',shadowColor:'#ff8fd9',letterSpacing:7,animation:'bounce'},'紫色 登场'),

  fancy('neon','霓虹招牌','午夜电台',118,'#fff0fb',{glow:26,glowColor:'#ff39bf',strokeWidth:3,strokeColor:'#ff59cf',letterSpacing:9,animation:'breathe',animationDuration:2.3},'粉紫 发光 赛博'),
  fancy('soda','橘子汽水','夏日限定',115,'#ff8c24',{strokeWidth:6,strokeColor:white,shadow:true,shadowColor:'#df4925',shadowBlur:1,shadowX:2,shadowY:9,italic:true,animation:'wave',animationDuration:2},'夏日 清新'),
  fancy('cotton','棉花糖','甜度超标',116,white,{gradient:true,gradientColor:'#ffb3de',strokeWidth:5,strokeColor:'#ef65a9',glowColor:'#ff83c8',glow:16,animation:'pulse'},'可爱 甜美'),
  fancy('ocean','海盐微风','海风吹过',117,'#defff9',{letterSpacing:10,gradient:true,gradientColor:'#44f4c5',gradientAngle:15,glowColor:'#16adbb',glow:14,animation:'rise'},'蓝绿 渐变'),
  fancy('cinnabar','朱砂印','人间烟火',127,'#ffede3',{fontFamily:brush,background:true,backgroundColor:'#b72519',backgroundOpacity:.95,paddingX:24,paddingY:2,radius:9,animation:'curtain'},'国风 印章'),
  fancy('bubble','气泡心情','元气满满',116,'#479dff',{strokeWidth:5,strokeColor:white,shadow:true,shadowColor:'#1650a5',shadowBlur:2,shadowY:7,animation:'bounce'},'可爱 蓝色'),
  fancy('starlight','星河闪耀','星辰大海',122,'#ffe6fc',{gradient:true,gradientColor:'#9880ff',gradientAngle:22,letterSpacing:8,glow:13,glowColor:'#895cff',animation:'shine',animationDuration:2.4},'紫色 闪亮'),
  fancy('fresh','青柠贴纸','快乐加倍',107,'#174738',{background:true,backgroundColor:'#bbff74',backgroundOpacity:1,italic:true,radius:82,paddingX:42,paddingY:5,animation:'swing'},'绿色 胶囊'),

  intro('horizon','电影序幕','海的尽头',133,white,{fontFamily:song,letterSpacing:26,animation:'curtain',animationDuration:2},'文艺 电影感'),
  intro('adventure','旅行日记','出发，去远方',106,'#fff3cb',{fontFamily:brush,letterSpacing:4,animation:'rise',animationDuration:1.7},'旅行 vlog'),
  intro('chapter','章节序号','第一章 · 初见',88,white,{bold:false,letterSpacing:14,animation:'typewriter',animationDuration:1.65},'章节 转场'),
  intro('document','纪录片','山海之间',127,'#f6eddd',{fontFamily:song,bold:false,letterSpacing:32,animation:'wipe',animationDuration:2.2},'叙事 人文'),
  intro('vlog','生活影像','DAILY VLOG',116,white,{fontFamily:'Arial',italic:true,letterSpacing:5,animation:'pop'},'日常 英文'),
  intro('prologue','叙事序言','写给未来的信',100,'#fff4de',{fontFamily:brush,bold:false,letterSpacing:12,animation:'typewriter',animationDuration:2},'温暖 抒情'),
  intro('midnight','午夜片名','霓虹之城',131,'#6ffbff',{gradient:true,gradientColor:'#ff68de',gradientAngle:13,shadowColor:'#420a91',shadowY:10,shadowBlur:12,animation:'shine',animationDuration:2.5},'赛博 潮流'),
  intro('credits','演职员表','主创团队\n制作手记',82,white,{bold:false,letterSpacing:15,lineHeight:1.55,animation:'rise',animationDuration:1.8},'片尾 鸣谢'),

  label('interview','人物名条','林晓  ｜  摄影师',43,white,{backgroundColor:'#1744ae',animation:'wipe'},'采访 人名 蓝色'),
  label('guest','嘉宾介绍','特邀嘉宾  陈一',46,'#ffdf94',{backgroundColor:'#201c27',radius:2,letterSpacing:2,animation:'curtain'},'访谈 黑金'),
  label('location','地点坐标','浙江 · 杭州',47,white,{backgroundColor:'#0f716b',radius:34,animation:'rise'},'地名 打卡'),
  label('breaking','新闻快讯','快讯  ｜  最新进展',42,white,{backgroundColor:'#c32031',radius:1,italic:true,animation:'wipe'},'播报 红色'),
  label('topic','知识重点','重点  01  构图',47,'#241e16',{backgroundColor:'#ffda57',radius:14,animation:'pop'},'黄底 知识点'),
  label('time','时间地点','08:30  城市清晨',44,white,{backgroundColor:'#141c26',backgroundOpacity:.75,bold:false,radius:12,animation:'typewriter'},'时钟 时间线'),
  label('chapter-bar','章节条','第二节  光与影',45,ink,{backgroundColor:'#fff7de',fontFamily:song,radius:3,animation:'wipe'},'课程 教学'),
  label('price','好物推荐','今日好物  ¥99',48,white,{backgroundColor:'#e93974',radius:36,italic:true,animation:'bounce'},'带货 价格'),

  badge('on-air','直播标记','直播中',43,white,{backgroundColor:'#e5273d',radius:29,paddingX:22,animation:'breathe',animationDuration:2.1},'直播 红标'),
  badge('new','新品标签','新品',48,ink,{backgroundColor:'#ffe647',italic:true,radius:2,animation:'pop'},'上新 促销'),
  badge('original','原创角标','原创',44,white,{backgroundColor:ink,backgroundOpacity:.58,radius:6,letterSpacing:4},'水印 版权'),
  badge('exclusive','独家标识','独家',46,white,{backgroundColor:'#285dde',radius:3,animation:'wipe'},'新闻 独家'),
  badge('episode','集数标签','第 01 集',40,'#f9f3e4',{backgroundColor:'#563b2d',radius:28,bold:false},'短剧 连载'),
  badge('tip','提示标记','小贴士',44,'#163429',{x:-.30,backgroundColor:'#82efb3',radius:9,animation:'pulse'},'提示 技巧'),
  badge('rec','录制标识','● REC',41,'#ff4657',{x:-.30,fontFamily:'Arial',backgroundColor:'#0e0c13',backgroundOpacity:.76,animation:'breathe'},'录像 相机'),
  badge('ending','预告标签','下集预告',39,white,{backgroundColor:'#6845bd',italic:true,radius:23,animation:'shine',animationDuration:2.6},'预告 下集'),
]

export function templatePatch(template: TextTemplate, project: {width: number; height: number}): TextPatch {
  const patch = scaleTextPatch(template.style, Math.min(project.width, project.height) / 1080)
  if (template.category === '我的') return patch
  patch.typography.wrapWidth = textSafeWidth(patch,project.width)
  return patch
}
