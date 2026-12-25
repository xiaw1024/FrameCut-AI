import { drawTransitionFrame } from './transitions-render.ts'

function item(id: string, name: string, category: string, tags: string, featured = false) {
  return { id, name, category, tags, featured }
}

export const transitions = [
  item('dissolve', '交叉溶解', '基础', '淡入淡出 叠化 渐变 混合 cross dissolve fade', true),
  item('fade-black', '淡入黑场', '基础', '黑场 淡黑 渐黑 dip fade black'),
  item('fade-white', '淡入白场', '基础', '白场 淡白 渐白 dip fade white'),
  item('blur', '高斯模糊', '基础', '虚焦 柔焦 虚化 失焦 gaussian blur focus', true),
  item('motion-blur', '动感模糊', '基础', '横向 运动模糊 拖影 速度 motion blur'),
  item('push-left', '向左推移', '滑动', '横移 平移 左滑 push left slide', true),
  item('push-right', '向右推移', '滑动', '横移 平移 右滑 push right slide'),
  item('push-up', '向上推移', '滑动', '竖移 上滑 上推 push up slide'),
  item('push-down', '向下推移', '滑动', '竖移 下滑 下推 push down slide'),
  item('slide', '覆盖滑入', '滑动', '右侧进入 覆盖 平移 cover slide'),
  item('split-slide', '交错滑动', '滑动', '上下反向 错层 分屏 split slide'),
  item('wipe', '横向擦除', '擦除', '左至右 划动 擦拭 horizontal wipe'),
  item('diagonal', '斜向划开', '擦除', '对角线 斜切 diagonal wipe'),
  item('iris', '圆形扩散', '擦除', '圆形展开 圆孔 光圈 蒙版 circle iris', true),
  item('blinds', '百叶窗', '擦除', '水平 横条 栅格 venetian blinds'),
  item('curtain', '双开幕', '擦除', '幕布 窗帘 开合 居中 curtain'),
  item('clock', '时钟扫描', '擦除', '圆周 顺时针 雷达 clock wipe'),
  item('diamond', '菱形展开', '擦除', '钻石 方形 扩散 diamond'),
  item('wave', '波浪上涌', '擦除', '海浪 水波 曲线 wave'),
  item('zoom-in', '镜头推近', '运镜', '变焦 推镜 放大 冲击 zoom in', true),
  item('zoom-out', '镜头拉远', '运镜', '变焦 拉镜 缩小 zoom out'),
  item('spin', '旋转切换', '运镜', '旋入 旋出 转动 spin rotate'),
  item('whip', '快速甩镜', '运镜', '甩动 横向 运动模糊 鞭甩 whip pan', true),
  item('flip', '卡片翻转', '运镜', '翻面 水平 翻牌 card flip'),
  item('beat', '卡点变焦', '运镜', '节拍 节奏 心跳 回弹 脉冲 beat zoom pulse'),
  item('cube', '立方体', '运镜', '立体 魔方 旋转 方块 3D cube'),
  item('flash', '闪光切换', '光影', '闪白 快闪 曝光 闪光灯 flash', true),
  item('leak', '暖色漏光', '光影', '胶片 烧光 暖光 橙色 light leak film burn', true),
  item('sweep', '光束扫过', '光影', '光线 划过 扫光 斜切 light sweep'),
  item('prism', '棱镜彩光', '光影', '折射 彩虹 炫彩 光谱 prism rainbow'),
  item('flare', '镜头光晕', '光影', '太阳 耀斑 光斑 横向 lens flare'),
  item('page', '书页翻转', '创意', '翻页 纸张 卷页 书本 page curl turn', true),
  item('glitch', '数字故障', '创意', '信号 干扰 错位 撕裂 glitch digital'),
  item('rgb', 'RGB 色差', '创意', '色散 红蓝分离 色彩偏移 故障 rgb chromatic aberration'),
  item('mosaic', '像素马赛克', '创意', '像素化 低分辨率 方块 pixel mosaic'),
  item('checker', '棋盘格', '创意', '格子 交错 方块 checkerboard'),
  item('strips', '阶梯竖条', '创意', '条带 错落 多条 竖条 strips stagger'),
  item('tiles', '九宫格缩放', '创意', '多屏 平铺 缩放 网格 grid tiles zoom'),
  item('shutter', '风车快门', '创意', '扇叶 旋转 风车 多瓣 pinwheel shutter'),
  item('ripple', '同心涟漪', '创意', '水波 波纹 圆环 ripple rings'),
]

export function drawTransition(
  ctx: CanvasRenderingContext2D, a: HTMLCanvasElement, b: HTMLCanvasElement,
  id: string, progress: number,
): void {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0
  if (p === 0 || p === 1) {
    ctx.drawImage(p === 0 ? a : b, 0, 0)
    return
  }
  ctx.save()
  try {
    drawTransitionFrame(ctx, a, b, id, p)
  } finally {
    ctx.restore()
  }
}
