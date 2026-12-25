---
name: framecut-text
description: 在帧序中修改已有标题、字幕、渐变、描边与文字动画，或设计多层标题的视觉层级。
---
# 标题与字幕

先分清主标题、副标题和对白字幕。主标题用字号和字重建立层级，副标题留出间距。字幕要在明暗变化时都能读清，核对停留时间和遮挡。

区分新建和修改。已有文字用 textStyle，只有明确新增才用 title。kind 为 text 的非字幕文字包括副标题，不能仅凭排序猜测内容。先查当前选中编号、播放头时间和 textStyle。只指定主标题时优先定位同屏字号和缩放较大的标题，优先用 clip 定位。多个目标同样合理时先询问。

同一层的变化合并为一步。仅改样式不传 text。渐变起点是 color，终点是 gradientColor。只改方向时仅设置 gradientAngle，向右 0°、向下 90°、向左 180°、向上 -90°。用户明确要求新增渐变再传 gradient=true。只有明确批量且不受选区限制时才用 scope=all。

例如统一已有标题渐变方向，保留纯色层和字幕
{"op":"textStyle","target":"title","scope":"all","gradientAngle":0}

## 外部 MCP

在帧序配对后读取 editor_get_context，用 edit_propose 提交结构化操作并请求审阅。修改字幕原文需要文稿授权，切勿猜测原话。
