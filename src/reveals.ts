function reveal(key: string, name: string, tags: string, featured = false) {
  return {
    id: 'rev-' + key, name, category: '出入场', tags: '入场 出场 ' + tags,
    animated: true, strength: 1, featured,
  }
}

export const reveals = [
  reveal('white', '闪白', '白闪 白场 淡入淡出 过渡 white flash fade', true),
  reveal('black', '闪黑', '黑闪 黑场 淡入淡出 过渡 black flash fade'),
  reveal('focus', '柔焦转清晰', '模糊 虚焦 对焦 失焦 blur focus'),
  reveal('zoom', '推近显现', '放大 缩放 拉远 推拉 zoom scale'),
  reveal('pop', '弹性缩放', '弹入 弹出 弹跳 回弹 pop bounce', true),
  reveal('left', '左侧滑入', '横向 左右 平移 滑出 飞入 slide left'),
  reveal('up', '下方升起', '向上 上下 平移 滑入 滑出 飞入 slide up'),
  reveal('circle', '圆形展开', '圆圈 圆孔 收缩 扩散 遮罩 circle iris'),
  reveal('wipe', '横向擦除', '划入 划出 擦拭 横扫 wipe'),
  reveal('blinds', '百叶窗', '横条 栅格 条纹 分割 blinds shutter'),
  reveal('curtain', '双开幕', '开合 幕布 对开 合拢 双向 curtain split'),
  reveal('spin', '旋转显现', '旋入 旋出 旋转 缩放 rotate spin'),
]

type Surface = CanvasRenderingContext2D
const ids = new Set(reveals.map(item => item.id))
const unit = (x: number) => Math.max(0, Math.min(1, x))
function ease(x: number) {
  const u = unit(x)
  return u * u * (3 - 2 * u)
}

// Tint only the source silhouette. An empty pixel between letters stays empty.
let tint: Surface | undefined
function flash(source: HTMLCanvasElement, white: boolean, amount: number) {
  const {width: w, height: h} = source
  const layer = tint ??= document.createElement('canvas').getContext('2d')!
  if (layer.canvas.width !== w || layer.canvas.height !== h) {
    layer.canvas.width = w
    layer.canvas.height = h
  } else layer.clearRect(0, 0, w, h)
  layer.save()
  layer.drawImage(source, 0, 0)
  layer.globalCompositeOperation = 'source-atop'
  layer.globalAlpha = amount
  layer.fillStyle = white ? '#fff' : '#000'
  layer.fillRect(0, 0, w, h)
  layer.restore()
  return layer.canvas
}

function mask(id: string, w: number, h: number, amount: number) {
  const path = new Path2D()
  if (id === 'rev-circle') {
    path.arc(w / 2, h / 2, Math.hypot(w, h) * amount / 2, 0, Math.PI * 2)
  } else if (id === 'rev-blinds') {
    const row = h / 8
    for (let i = 0; i < 8; i++) {
      path.rect(0, row * (i + (1 - amount) / 2), w, row * amount)
    }
  } else {
    const start = id === 'rev-curtain' ? w * (1 - amount) / 2 : 0
    path.rect(start, 0, w * amount, h)
  }
  return path
}

// Progress is supplied in playback order. Exit animations traverse these exact
// frames backwards, so scrubbing, splitting and offline export need no history.
export function drawReveal(
  ctx: Surface, source: HTMLCanvasElement, id: string,
  strength: number, _time: number, progress: number,
): void {
  const k = unit(strength)
  const p = Number.isFinite(progress) ? unit(progress) : 1
  if (!k || p === 1 || !ids.has(id)) {
    ctx.drawImage(source, 0, 0)
    return
  }
  const {width: w, height: h} = source
  const remaining = (1 - p) ** 2
  ctx.save()
  try {
    if (k < 1) {
      // Interpolate premultiplied frames. Stacking two source-over draws would
      // change opacity even in parts of an image left untouched by a mask.
      ctx.globalAlpha = 1 - k
      ctx.drawImage(source, 0, 0)
      ctx.globalCompositeOperation = 'lighter'
    }
    if (!p) return
    ctx.globalAlpha = k
    switch (id) {
      case 'rev-white':
      case 'rev-black':
        ctx.globalAlpha *= ease(p / .22)
        ctx.drawImage(flash(source, id === 'rev-white', 1 - ease((p - .1) / .9)), 0, 0)
        return
      case 'rev-focus':
        ctx.globalAlpha *= ease(p / .75)
        ctx.filter = 'blur(' + (Math.min(w, h) * .024 * remaining) + 'px)'
        break
      case 'rev-zoom':
      case 'rev-pop':
      case 'rev-spin': {
        const pop = id === 'rev-pop'
        const scale = pop ? 1 + remaining * (1.7 - 2.7 * (1 - p)) : 1 - .48 * remaining
        ctx.globalAlpha *= ease(p / (pop ? .38 : .78))
        ctx.translate(w / 2, h / 2)
        if (id === 'rev-spin') ctx.rotate(-Math.PI * .78 * remaining)
        ctx.scale(scale, scale)
        ctx.translate(-w / 2, -h / 2)
        break
      }
      case 'rev-left':
        ctx.translate(-w * remaining, 0)
        break
      case 'rev-up':
        ctx.translate(0, h * remaining)
        break
      default:
        ctx.clip(mask(id, w, h, ease(p)))
    }
    ctx.drawImage(source, 0, 0)
  } finally {
    ctx.restore()
  }
}
