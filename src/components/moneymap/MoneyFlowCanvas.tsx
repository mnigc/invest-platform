import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { EChartsOption } from 'echarts'
import echarts from '../../lib/echarts'
import {
  CATEGORIES,
  EDGES,
  MAP_HEIGHT,
  MAP_WIDTH,
  NODES,
  ZONE_PANELS,
  categoryById,
  nodeById,
  type MoneyCategoryId,
  type MoneyEdge,
} from '../../lib/moneyMapData'
import { useChartTheme } from '../ui/theme'
import { DetailPanel } from './DetailPanel'

type MapColors = Record<MoneyCategoryId | 'flow', string>

/* 分区色来自 tokens.css 的 --mm-*；canvas 不认 CSS 变量，只能在主题切换时解析真实值 */
function readMapColors(mode: 'dark' | 'light'): MapColors {
  const out = {} as MapColors
  if (typeof window === 'undefined') {
    /* SSR 首帧读不到 CSS 变量。图表只在 effect 里初始化，且 useChartTheme 挂载后会
       重读令牌并触发本函数再跑一次，所以这里给个中性灰即可，不必复刻色值。 */
    const seed = mode === 'dark' ? '#94a3b8' : '#475569'
    CATEGORIES.forEach((c) => (out[c.id] = seed))
    out.flow = seed
    return out
  }
  const cs = getComputedStyle(document.documentElement)
  const get = (name: string) => cs.getPropertyValue(name).trim()
  CATEGORIES.forEach((c) => {
    const v = get(c.cssVar)
    if (v) out[c.id] = v
  })
  out.flow = get('--mm-flow') || out.real
  // 变量缺失（tokens.css 与代码不同步）时兜底，避免整个画布失去描边色
  CATEGORIES.forEach((c) => {
    out[c.id] ||= mode === 'dark' ? '#94a3b8' : '#475569'
  })
  return out
}

/* y 向下压缩平移，给画布顶部提示文字留出空白 */
const ty = (y: number) => 55 + y * 0.9
/* markArea 的面板底色与描边要半透明：canvas 不认 color-mix，只能把 #rrggbb 手动摊成 rgba */
function withAlpha(hex: string, alpha: number): string {
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex.trim())
  if (!m) return hex
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`
}
/* 静息线宽（发丝级） */
const REST_WIDTH: Record<1 | 2 | 3, number> = { 1: 0.8, 2: 1.2, 3: 1.7 }
/* 悬浮点亮时加粗一档：只提亮不加粗的话，高亮线会退化成一片单色细线，反而更乱 */
const FOCUS_WIDTH: Record<1 | 2 | 3, number> = { 1: 1.4, 2: 2, 3: 2.8 }
/* 静息透明度按权重分层：完全看不见就成了「悬空的短线头」，所以 w1 留一点可辨认的底 */
const REST_OPACITY: Record<1 | 2 | 3, number> = { 1: 0.1, 2: 0.16, 3: 0.28 }
/* 点亮态 */
const LIT_OPACITY = 0.9
/* 悬浮时无关边的透明度：压到接近无，否则 105 条边一起当背景就是意面 */
const DIM_OPACITY = 0.02
/* 明灭过渡时长：走 ECharts 的 stateAnimation（emphasis / blur 状态切换），
   比默认 300ms 更跟手，又不至于看不清 */
const STATE_ANIM_MS = 220
/* 流动粒子直径。悬浮点亮时 w1 也会出粒子，所以三档都要看得见 */
const FLOW_SIZE: Record<1 | 2 | 3, number> = { 1: 3.4, 2: 4.6, 3: 6 }
/**
 * 拖尾必须为 0：ECharts 只要 trailLength > 0 就给整条 canvas 图层开 motionBlur
 * （lastFrameAlpha = trailLength/10 + 0.9，最小也是 0.9），
 * 于是每一帧都保留 90% 的上一帧——悬浮重绘时旧的高亮线会在图层上糊几十帧，
 * 变成一背景的单色拖影。粒子改成干净的圆点移动，视觉上反而更清楚。
 */
const TRAIL_LENGTH = 0
/** 曲线默认曲率：统一大曲率会让所有线朝同一边弯，交叉成一团意面 */
const DEFAULT_CURVE = 0.12

interface EdgeDatum {
  coords: [number, number][]
  lineStyle: { color: string; opacity: number; width: number; curveness: number }
  fromId: string
  toId: string
  flowLabel: string
  flowDesc: string
}

function edgeDatum(
  e: MoneyEdge,
  colors: MapColors,
  opacity: number,
  width: number,
): EdgeDatum {
  const from = nodeById[e.from]
  const to = nodeById[e.to]
  return {
    coords: [
      [from.x, ty(from.y)],
      [to.x, ty(to.y)],
    ],
    lineStyle: {
      color: colors[from.cat],
      opacity,
      width,
      curveness: e.curve ?? DEFAULT_CURVE,
    },
    fromId: e.from,
    toId: e.to,
    flowLabel: e.label,
    flowDesc: e.desc,
  }
}

/**
 * 资金地图：全社会钱的流动科普大画布。
 *
 * 视觉基调「静息极简、悬浮点亮」：
 * - 静息时节点是暗色圆 + 类别色细环，流向是发丝级细线，只有金色粒子在缓慢流动；
 * - 未选中时悬浮节点，相连流向亮出类别色，其余边压暗到几乎消失；
 * - 选中节点后整套明暗以此锚定：选中 + 邻域的圈和边保持点亮，其余圈连名字一起
 *   褪色、其余边压到几乎消失且整条 silent（对悬浮彻底无反应）；
 *   此时悬浮任何其他节点/线都不再有移入效果，暗场纹丝不动。
 *
 * 交互约定：滚轮属于页面，缩放只在按住 Ctrl 时发生（站内图表统一不抢滚轮）。
 */
export function MoneyFlowCanvas() {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoverId, setHoverId] = useState<string | null>(null)
  /* 只注册一次的事件回调要读到「最新」的选中态与焦点断言，走 ref 桥接 */
  const selectedIdRef = useRef<string | null>(null)
  const applyFocusRef = useRef<(reassertOnly?: boolean) => void>(() => {})
  const prevSelectedRef = useRef<string | null>(null)

  const theme = useChartTheme()
  /* 依赖 theme 而非 theme.mode：useChartTheme 挂载后会重读令牌并返回新对象，
     这样首帧的中性灰兜底一定会被真实 CSS 变量值替换一次 */
  const colors = useMemo(() => readMapColors(theme.mode), [theme])
  /* 窄屏：画布把 1000 逻辑单位压进几百 px，标签是定字号，必然互相压字。
     ECharts 的 labelLayout.hideOverlap 在散点上实测不生效，所以小节点标签直接让位，
     名字仍可在悬浮提示与右侧详情面板里读到 */
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 })
  const canvasW = canvasSize.w
  const compact = canvasW < 850
  /** 手机宽度上一格只有 38px，而一个中文名要 60-100px：这时候只留分区标题，
   *  节点名字交给悬浮 tooltip 和下方的详情面板，绝不硬塞成一团糊 */
  const labeled = canvasW >= 460

  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>()
    NODES.forEach((n) => map.set(n.id, new Set()))
    for (const e of EDGES) {
      map.get(e.from)?.add(e.to)
      map.get(e.to)?.add(e.from)
    }
    return map
  }, [])

  /* 节点 data 下标表：highlight / downplay 按系列派发时要用下标寻址 */
  const nodeIndexById = useMemo(
    () => Object.fromEntries(NODES.map((n, i) => [n.id, i])) as Record<string, number>,
    [],
  )

  /* 每个粗细等级拆成两条系列：
     base —— 该等级全部边，索引永远稳定，线条本体只由它画，明暗靠 emphasis / blur 状态切换；
     dots —— 只跑金色粒子（线本身压成全透明），因为 effect 是系列级开关，
             想按单条边决定有没有粒子就只能再拆一层。 */
  const edgesByWeight = useMemo(
    () => ({
      1: EDGES.filter((e) => e.w === 1),
      2: EDGES.filter((e) => e.w === 2),
      3: EDGES.filter((e) => e.w === 3),
    }),
    [],
  )

  /* 节点系列同时挂分区面板的 markArea：markArea 跟着 cartesian 坐标走，
     dataZoom 缩放/平移时底色和节点永远对齐，不需要另算屏幕位置 */
  const buildLabelData = useCallback(
    () => {
      /* 圆的直径是 px，格子却随画布两个方向各自拉伸（容器高度是 vh，宽高比不固定），
         所以直径取「横向/纵向里更紧的那个」，保证任何窗口比例下圆都不压邻居 */
      const kX = canvasW / MAP_WIDTH
      const kY = (canvasSize.h - 48) / ty(MAP_HEIGHT)
      const pxPerUnit = Math.min(kX, kY)
      const sizeK = Math.max(0.34, Math.min(1, pxPerUnit))
      /* 轴把 0..MAP_WIDTH × 0..ty(MAP_HEIGHT) 铺满网格（grid 左右上 0、下 48），据此换算 px */
      const placed = NODES.map((n) => ({ id: n.id, cx: n.x * kX, cy: ty(n.y) * kY, r: n.r * sizeK }))
      type Rect = { x: number; y: number; w: number; h: number }
      const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
      /* 自己的圆下沿到下一个圆上沿之间塞不下「描边光晕 + 字号 + 6px 间距」时，标签直接让位：
         宁可少一个名字，也不要字压在圆上糊成一团 */
      const bottomLabelFits = (name: string, own: (typeof placed)[number], fontSize: number) => {
        const halo = 3
        const box: Rect = {
          x: own.cx - (name.length * fontSize) / 2 - halo,
          y: own.cy + own.r + 6 - halo,
          w: name.length * fontSize + halo * 2,
          h: fontSize + 3 + halo * 2,
        }
        return !placed.some((o) => o.id !== own.id && hits(box, { x: o.cx - o.r, y: o.cy - o.r, w: o.r * 2, h: o.r * 2 }))
      }
      return [
        ...NODES.map((n) => {
          const color = colors[n.cat]
          const own = placed.find((p) => p.id === n.id)!
          /* 标 in 圆心的前提是「文字确实装得下这个圆」，否则溢出到邻居身上 */
          const insideLabel = n.inside && n.name.length * 12 <= n.r * 2 * sizeK + 8
          const fontSize = insideLabel ? 12 : 11
          const show = labeled && (!compact || n.r > 20) && (insideLabel || bottomLabelFits(n.name, own, fontSize))
          return {
            value: [n.x, ty(n.y)],
            name: n.name,
            nodeId: n.id,
            cat: n.cat,
            nodeDesc: n.desc,
            symbolSize: n.r * 2 * sizeK,
            itemStyle: {
              color: theme.surface,
              borderColor: color,
              borderWidth: n.r >= 28 ? 2.2 : 1.8,
              shadowBlur: 8,
              shadowColor: `${color}66`,
            },
            /* 悬浮亮环：光晕加一档；描边提亮交给 emphasis 默认的 liftColor */
            emphasis: {
              itemStyle: { shadowBlur: 16, shadowColor: `${color}aa` },
            },
            label: {
              show,
              position: insideLabel ? ('inside' as const) : ('bottom' as const),
              formatter: n.name,
              color: insideLabel ? theme.text : theme.text2,
              fontSize,
              fontWeight: 600 as const,
              textBorderColor: theme.bg,
              textBorderWidth: 3,
              distance: 6,
            },
          }
        }),
      ]
    },
    [colors, theme, compact, labeled, canvasSize],
  )

  const option = useMemo<EChartsOption>(() => {
    const edgeSeries = ([1, 2, 3] as const).flatMap((w) => {
      const common = {
        type: 'lines' as const,
        coordinateSystem: 'cartesian2d' as const,
        z: 1,
      }
      return [
        {
          id: `edges-${w}-base`,
          name: `flows-w${w}`,
          ...common,
          /* 入场与形变动画必须为 0：线条本体永远留在这条系列里，动画只会让它在
             悬浮重绘时重播一遍「生长」，看着就是满屏拖影。
             animation 本身保持开启——状态切换（emphasis/blur）的过渡由
             stateAnimation 驱动，前提是 isAnimationEnabled() 为真。 */
          animation: true,
          animationDuration: 0,
          animationDelay: 0,
          animationDurationUpdate: 0,
          animationDelayUpdate: 0,
          lineStyle: { width: REST_WIDTH[w], opacity: REST_OPACITY[w], curveness: DEFAULT_CURVE },
          emphasis: {
            lineStyle: { opacity: LIT_OPACITY, width: FOCUS_WIDTH[w] },
            blurScope: 'series' as const,
          },
          blur: { lineStyle: { opacity: DIM_OPACITY, width: REST_WIDTH[w] } },
          data: edgesByWeight[w].map((e) => edgeDatum(e, colors, REST_OPACITY[w], REST_WIDTH[w])),
        },
        {
          id: `edges-${w}-dots`,
          name: `particles-w${w}`,
          ...common,
          /* 粒子是循环动画，不吃系列的入场动画，关掉可省掉一堆无谓的补间 */
          animation: false,
          silent: true,
          lineStyle: { width: 0.1, opacity: 0, curveness: DEFAULT_CURVE },
          effect: {
            show: true,
            period: 11 - w * 1.5,
            trailLength: TRAIL_LENGTH,
            symbol: 'circle' as const,
            symbolSize: FLOW_SIZE[w],
            color: colors.flow,
          },
          data: [] as EdgeDatum[],
        },
      ]
    })

    const labelSeries = {
      id: 'nodes',
      name: 'nodes',
      type: 'scatter' as const,
      coordinateSystem: 'cartesian2d' as const,
      z: 3,
      cursor: 'pointer' as const,
      labelLayout: { hideOverlap: true },
      /* 关键：禁用散点原生悬浮放大（默认开启），否则与悬浮重绘互相打架导致状态抖动。
         blurScope 收在系列内：选中压暗只作用于节点圈，不去牵连已点亮的边系列 */
      emphasis: { scale: false, blurScope: 'series' as const },
      /* 选中态的非关联节点：圈和名字一起褪到隐约可见 */
      blur: {
        itemStyle: { opacity: 0.16 },
        label: { opacity: 0.16 },
      },
      data: buildLabelData(),
    }

    /* 分区面板：单独一条空数据系列挂 markArea，z 压到 0 让底色永远在连线之下；
       跟着 cartesian 走，dataZoom 缩放平移时面板与节点天然对齐 */
    const panelSeries = {
      id: 'zones',
      type: 'scatter' as const,
      coordinateSystem: 'cartesian2d' as const,
      z: 0,
      silent: true,
      data: [],
      markArea: {
        silent: true,
        data: ZONE_PANELS.map((p) => [
          {
            name: p.name,
            xAxis: p.x,
            yAxis: ty(p.y),
            itemStyle: {
              color: withAlpha(colors[p.cat], 0.055),
              borderColor: withAlpha(colors[p.cat], 0.24),
              borderWidth: 1,
            },
            label: {
              show: true,
              position: 'insideTopLeft' as const,
              formatter: p.name,
              padding: [10, 0, 0, 12],
              color: withAlpha(colors[p.cat], 0.9),
              fontSize: 12,
              fontWeight: 500 as const,
              /* 标题压在连线上，必须描边挖空背景，否则字被线穿过 */
              textBorderColor: theme.bg,
              textBorderWidth: 4,
            },
          },
          { xAxis: p.x + p.w, yAxis: ty(p.y + p.h) },
        ]),
      },
    }

    return {
      /* 明灭过渡只作用在状态切换上（见 base 系列的 emphasis / blur） */
      stateAnimation: { duration: STATE_ANIM_MS, easing: 'cubicOut' },
      animationDuration: 700,
      animationDelay: (idx: number) => idx * 12,
      tooltip: {
        trigger: 'item',
        confine: true,
        /* 必须为 0：默认 0.4s 位移过渡会让 tooltip DOM 持续掠过光标，
           干扰 zrender 命中判定，导致悬浮状态闪烁 */
        transitionDuration: 0,
        backgroundColor: theme.surface,
        borderColor: theme.border,
        borderWidth: 1,
        borderRadius: 8,
        padding: [8, 12],
        textStyle: { color: theme.text2, fontSize: 12 },
        extraCssText: 'max-width: 280px; white-space: normal; line-height: 1.6;',
        formatter: (params: unknown) => {
          const p = params as { seriesName?: string; data?: Record<string, unknown> }
          const d = p?.data
          if (!d) return ''
          if (p.seriesName === 'nodes') {
            const cat = categoryById[d.cat as MoneyCategoryId]
            return `<strong style="font-size:13px">${d.name}</strong>
              <span style="color:${colors[cat.id]};font-size:10px"> · ${cat.name}</span>
              <div style="margin-top:4px">${d.nodeDesc}</div>
              <div style="margin-top:6px;opacity:.6;font-size:10px">点击节点查看资金往来详情</div>`
          }
          if (p.seriesName?.startsWith('flows-w')) {
            const from = nodeById[d.fromId as string]
            const to = nodeById[d.toId as string]
            return `<strong style="font-size:13px">${d.flowLabel}</strong>
              <div style="margin-top:2px;font-size:11px;opacity:.75">${from?.name} → ${to?.name}</div>
              <div style="margin-top:4px">${d.flowDesc}</div>`
          }
          return ''
        },
      },
      /* 底部让出图例那一行的高度：否则最底排节点的标签会压在图例文字上 */
      grid: { left: 0, right: 0, top: 0, bottom: 48 },
      xAxis: { type: 'value', min: 0, max: MAP_WIDTH, show: false },
      yAxis: { type: 'value', min: 0, max: ty(MAP_HEIGHT), show: false, inverse: true },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0, filterMode: 'none', minValueSpan: 120, zoomOnMouseWheel: 'ctrl' },
        { type: 'inside', yAxisIndex: 0, filterMode: 'none', minValueSpan: 90, zoomOnMouseWheel: 'ctrl' },
      ],
      series: [...edgeSeries, panelSeries, labelSeries],
    } as EChartsOption
  }, [buildLabelData, edgesByWeight, colors, theme])

  /* 实例只建一次：option 变化时增量 setOption，
     否则重建实例会让挂在这上面的事件监听全部失效 */
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let chart: echarts.ECharts
    try {
      chart = echarts.init(el)
    } catch (e) {
      console.warn('[MoneyFlowCanvas] init failed:', e)
      return
    }
    chartRef.current = chart

    /* 画布宽 ≈ 逻辑 1000 单位 × px/unit。标签字号是定值，px/unit 低于 ~0.85 就会互相压字，
       所以 850px 以下进入紧凑模式，只给大节点画名字 */
    const resize = () => {
      chart.resize()
      const { clientWidth: w, clientHeight: h } = el
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    window.addEventListener('resize', resize)

    /* 未选中时悬浮 setOption 重绘会让 zrender 瞬间重发 mouseout/mouseover，
       用短延时清除 + 重新进入即取消的方式打断抖动循环 */
    let clearTimer: ReturnType<typeof setTimeout> | null = null
    /* 选中态下 zrender 进出元素都会全局清一次 blur（allLeaveBlur），把选中暗场一起冲掉；
       悬浮进节点还会触发原生的移入提亮（同样只是先记标记、下一帧应用）。
       两种情况都在下一帧重放整套选中状态：暗场补回来、移入提亮被压回去 */
    let assertTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleStateTask = (task: () => void) => {
      if (assertTimer) clearTimeout(assertTimer)
      assertTimer = setTimeout(() => {
        assertTimer = null
        task()
      }, 0)
    }

    const onClick = (params: unknown) => {
      const p = params as { seriesName?: string; data?: { nodeId?: unknown } }
      if (p?.seriesName === 'nodes' && p.data?.nodeId) {
        setSelectedId(p.data.nodeId as string)
        /* 选中即清掉残留悬浮，防止取消选中后边的焦点退回旧节点 */
        setHoverId(null)
      }
    }
    const onMouseOver = (params: unknown) => {
      const p = params as { seriesName?: string; data?: { nodeId?: unknown } }
      if (p?.seriesName !== 'nodes') return
      /* 分区面板是 silent 的另一条系列，不会走到这里；兜底防无 nodeId 的项 */
      if (typeof p.data?.nodeId !== 'string') return
      if (selectedIdRef.current) {
        /* 选中态：任何节点都不再有移入效果——zrender 原生的悬浮提亮只是先记标记、
           下一帧才应用，这里抢在应用前重发一遍选中状态标记把它压回去。
           只重发标记不走 setOption，不会触发重渲染，也就没有闪烁 */
        scheduleStateTask(() => applyFocusRef.current(true))
        return
      }
      if (clearTimer) {
        clearTimeout(clearTimer)
        clearTimer = null
      }
      setHoverId(p.data.nodeId)
    }
    const onMouseOut = (params: unknown) => {
      const p = params as { seriesName?: string; data?: { nodeId?: unknown } }
      if (p?.seriesName !== 'nodes' || typeof p.data?.nodeId !== 'string') return
      if (selectedIdRef.current) {
        scheduleStateTask(() => applyFocusRef.current(true))
        return
      }
      if (clearTimer) clearTimeout(clearTimer)
      clearTimer = setTimeout(() => {
        clearTimer = null
        setHoverId(null)
      }, 150)
    }
    const onZrClick = (e: { target: unknown }) => {
      if (!e.target) setSelectedId(null)
    }
    const onGlobalOut = () => {
      if (selectedIdRef.current) scheduleStateTask(() => applyFocusRef.current(true))
    }

    chart.on('click', onClick)
    chart.on('mouseover', onMouseOver)
    chart.on('mouseout', onMouseOut)
    chart.on('globalout', onGlobalOut)
    chart.getZr().on('click', onZrClick)

    return () => {
      if (clearTimer) clearTimeout(clearTimer)
      if (assertTimer) clearTimeout(assertTimer)
      chart.off('click', onClick)
      chart.off('mouseover', onMouseOver)
      chart.off('mouseout', onMouseOut)
      chart.off('globalout', onGlobalOut)
      chart.getZr().off('click', onZrClick)
      observer.disconnect()
      window.removeEventListener('resize', resize)
      chart.dispose()
      chartRef.current = null
    }
  }, [nodeIndexById])

  /* 主题/数据变化时整体刷新配置（声明在事件绑定之后，保证实例已存在） */
  useEffect(() => {
    chartRef.current?.setOption(option, { replaceMerge: ['series'] })
  }, [option])

  /* 悬浮/选中：把相连边的下标交给 ECharts 的状态机制——列在 emphasis.focus 里的进入
     emphasis（点亮），该系列其余边自动进入 blur（压到发丝），两边都带 stateAnimation
     过渡。线条数据本身一动不动，所以既没有入场动画级联，也没有 motionBlur 残影。
     粒子另说：effect 是系列级配置，只能靠换 dots 系列的数据来开关。
     选中态是整套明暗的锚：边只随选中节点点亮（悬浮不再改写焦点）；节点系列把
     「选中 + 邻域」之外的圈连名字一起压暗；边系列整条 silent，压暗的线对悬浮彻底
     无反应（不亮、不弹提示）。dispatchAction 走状态机、不经鼠标事件，不受 silent 影响。 */
  const applyFocus = useCallback((reassertOnly?: boolean) => {
    const chart = chartRef.current
    if (!chart) return
    /* 选中优先：未选中时保持「悬浮点亮」的探索模式 */
    const focusId = selectedId ?? hoverId
    const neighbors = focusId ? (adjacency.get(focusId) ?? null) : null
    const keepIdx = selectedId
      ? [
          nodeIndexById[selectedId],
          ...Array.from(adjacency.get(selectedId) ?? [], (id) => nodeIndexById[id]),
        ]
      : null

    const patch: Record<string, unknown>[] = []
    const lit: { seriesId: string; dataIndex: number[] }[] = []
    for (const w of [1, 2, 3] as const) {
      const list = edgesByWeight[w]
      const idx: number[] = []
      const dots: EdgeDatum[] = []
      list.forEach((e, i) => {
        const connected = !!neighbors && (e.from === focusId || e.to === focusId)
        if (connected) {
          idx.push(i)
          dots.push(edgeDatum(e, colors, 0, 0.1))
        } else if (!neighbors && w > 1) {
          /* 静息时毛细血管只留发丝线，不放粒子：
             全部 w1 细线一起跑点就是噪音，只让 w2+w3 主干流动足以表达「钱在动」 */
          dots.push(edgeDatum(e, colors, 0, 0.1))
        }
      })
      /* emphasis.focus 是「本轮不压暗的下标表」：空数组表示这一等级一条都没连上，
         全系列照常压暗；无焦点（静息）时才传 null，让 blurSeries 整段跳过 */
      patch.push(
        { id: `edges-${w}-base`, emphasis: { focus: neighbors ? idx : null }, silent: !!selectedId },
        { id: `edges-${w}-dots`, data: dots },
      )
      if (neighbors) lit.push({ seriesId: `edges-${w}-base`, dataIndex: idx })
    }
    /* 节点系列只在选中态参与：keep 下标表之外的圈进入 blur 褪色 */
    patch.push({ id: 'nodes', emphasis: { focus: keepIdx ?? null } })
    /* 选中态的悬浮重放绝不能走 setOption：更新管线里的 clearStates 会把所有元素的
       状态样式瞬间打回静息再重新压暗，肉眼看就是「其他节点闪一下」。
       重放只需重发状态标记（下面的 downplay/highlight），标记在下一个绘制帧收敛时
       与元素现有状态完全一致，zrender 不做任何状态切换，画面纹丝不动。 */
    if (!reassertOnly) chart.setOption({ series: patch } as EChartsOption)
    /* 必须各发一次批量动作：dispatchAction 每收到一个 highlight/downplay 载荷都会先
       allLeaveBlur 再处理，分开发三次就会把前两批的压暗冲掉。
       downplay 不带 dataIndex 即还原该系列全部数据项。节点系列只在选中态切换的
       那一次参与 downplay——常驻的话会把未选中悬浮的原生提亮抹掉。 */
    const prevSelected = prevSelectedRef.current
    prevSelectedRef.current = selectedId
    const downplayBatch = [1, 2, 3].map((w) => ({ seriesId: `edges-${w}-base` }))
    if (selectedId || prevSelected !== selectedId) downplayBatch.push({ seriesId: 'nodes' })
    chart.dispatchAction({ type: 'downplay', batch: downplayBatch })
    if (keepIdx) lit.push({ seriesId: 'nodes', dataIndex: keepIdx })
    if (lit.length) chart.dispatchAction({ type: 'highlight', batch: lit })
  }, [selectedId, hoverId, adjacency, nodeIndexById, edgesByWeight, colors, option])

  useEffect(() => {
    selectedIdRef.current = selectedId
    applyFocusRef.current = applyFocus
  })
  useEffect(() => {
    applyFocus()
  }, [applyFocus])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // 视角控制
  const dispatchZoom = useCallback((opts: Record<string, unknown>[]) => {
    chartRef.current?.dispatchAction({ type: 'dataZoom', batch: opts } as never)
  }, [])

  const zoomBy = useCallback(
    (factor: number) => {
      const chart = chartRef.current
      if (!chart) return
      const opt = chart.getOption() as { dataZoom?: { start?: number; end?: number }[] }
      const dz = opt.dataZoom?.[0]
      if (!dz) return
      const span = Math.max(4, (dz.end ?? 100) - (dz.start ?? 0))
      const newSpan = Math.min(100, span * factor)
      const center = ((dz.start ?? 0) + (dz.end ?? 100)) / 2
      const start = Math.max(0, Math.min(100 - newSpan, center - newSpan / 2))
      dispatchZoom([
        { dataZoomIndex: 0, start, end: start + newSpan },
        { dataZoomIndex: 1, start, end: start + newSpan },
      ])
    },
    [dispatchZoom],
  )

  const resetView = useCallback(() => {
    dispatchZoom([
      { dataZoomIndex: 0, start: 0, end: 100 },
      { dataZoomIndex: 1, start: 0, end: 100 },
    ])
  }, [dispatchZoom])

  const centerOn = useCallback(
    (id: string) => {
      const n = nodeById[id]
      if (!n) return
      dispatchZoom([
        { dataZoomIndex: 0, startValue: n.x - 320, endValue: n.x + 320 },
        { dataZoomIndex: 1, startValue: ty(n.y) - 240, endValue: ty(n.y) + 240 },
      ])
    },
    [dispatchZoom],
  )

  const selectedNode = selectedId ? nodeById[selectedId] : null

  return (
    <div className="flex flex-col gap-3 xl:flex-row xl:items-start">
      <div
        className="relative h-[min(78vh,880px)] min-h-[520px] w-full flex-1 overflow-hidden rounded-lg border border-line"
        style={{ backgroundColor: theme.bg }}
      >
        <div ref={containerRef} className="absolute inset-0" />

        {/* 操作提示 */}
        <div className="pointer-events-none absolute left-3 top-3 z-10 font-mono text-2xs text-ink-3/70">
          Ctrl + 滚轮缩放 · 拖拽平移 · 悬浮点亮资金流向 · 点击节点看详情
        </div>

        {/* 类别图例（底部横排） */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex max-w-[70%] flex-wrap gap-x-3 gap-y-1">
          {CATEGORIES.map((c) => (
            <span key={c.id} className="flex items-center gap-1.5 text-2xs text-ink-3">
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: `var(${c.cssVar})` }}
                aria-hidden="true"
              />
              {c.name}
            </span>
          ))}
        </div>

        {/* 视角控制按钮 */}
        <div className="absolute bottom-3 right-3 z-10 flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => zoomBy(0.7)}
            aria-label="放大"
            className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface/90 text-sm text-ink-2 backdrop-blur-sm transition-colors hover:bg-surface-2 hover:text-ink"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1.4)}
            aria-label="缩小"
            className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface/90 text-sm text-ink-2 backdrop-blur-sm transition-colors hover:bg-surface-2 hover:text-ink"
          >
            −
          </button>
          <button
            type="button"
            onClick={resetView}
            aria-label="复位视角"
            className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface/90 text-ink-2 backdrop-blur-sm transition-colors hover:bg-surface-2 hover:text-ink"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 1 0 2.6-6.4" />
              <path d="M3 4v5h5" />
            </svg>
          </button>
        </div>
      </div>

      {selectedNode && (
        <DetailPanel
          node={selectedNode}
          onSelectNode={(id) => {
            setSelectedId(id)
            centerOn(id)
          }}
          onClose={() => setSelectedId(null)}
        />
      )}
    </div>
  )
}

export default MoneyFlowCanvas
