import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactFlow, {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  applyNodeChanges,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type NodeTypes,
} from 'reactflow'
import 'reactflow/dist/style.css'
import {
  NODE_TYPES,
  typeColorOf,
  useNodeTypePalette,
  type KnowledgeEdge,
  type KnowledgeNode,
  type KnowledgeNodeType,
  type KnowledgeStorylineStep,
} from './graph'
import { useThemeMode } from '../ui/theme'

/** 海报式箭头语义色：推动=蓝、压制=红、中性传导=灰（随主题换明度档） */
const EDGE_KIND_COLORS: Record<'dark' | 'light', Record<'push' | 'drag' | 'link', string>> = {
  dark: { push: '#60a5fa', drag: '#f87171', link: '#94a3b8' },
  light: { push: '#2563eb', drag: '#dc2626', link: '#64748b' },
}
/** 荧光笔高亮：关系标签的底色（垫在文字正下方，半透明不挡图） */
const LABEL_HIGHLIGHT: Record<'dark' | 'light', string> = {
  dark: 'rgba(250, 204, 21, 0.24)',
  light: 'rgba(253, 224, 71, 0.6)',
}

export interface TopicGraphProps {
  nodes: KnowledgeNode[]
  edges: KnowledgeEdge[]
  storyline?: KnowledgeStorylineStep[]
  onSelect?: (node: KnowledgeNode | null) => void
  selected?: string | null
}

/* ---------- 布局：分层流程图（左→右） ----------
 * 1) 最长路径分层（Kahn 拓扑）；
 * 2) 遇到环（债务-通缩螺旋等）时，从数据顺序中最后一个「闭环边」开始逐条剔除
 *    （仅影响分层，连线照常绘制），用最少的断环次数让图重新可分层；
 * 3) 层内用重心法（Barycenter）正反交替 3 轮排序，减少连线交叉；
 * 4) 方向自适应：因果链天然是「宽扁」的，横向铺开会被 fitView 缩得很小，
 *    所以当层数明显多于层内节点数时改为自上而下排布，让图撑满画布、文字更易读。
 *    孤立节点自然落入首层。 */
export interface LayeredLayout {
  positions: Map<string, { x: number; y: number }>
  vertical: boolean
  /** 节点所在层（长边避让中间行节点时用） */
  layers: Map<string, number>
}

function computeLayeredLayout(nodes: KnowledgeNode[], edges: KnowledgeEdge[]): LayeredLayout {
  const ids = nodes.map((n) => n.id)
  const idSet = new Set(ids)
  const valid = edges.filter(
    (e) => idSet.has(e.source) && idSet.has(e.target) && e.source !== e.target,
  )
  const preds = new Map<string, string[]>(ids.map((id) => [id, []]))
  const succs = new Map<string, string[]>(ids.map((id) => [id, []]))
  const link = (list: Map<string, string[]>, from: string, to: string) => {
    const arr = list.get(from)!
    if (!arr.includes(to)) arr.push(to)
  }

  let active = [...valid]
  let layer = new Map<string, number>()
  let processed = new Set<string>()

  const runKahn = () => {
    preds.clear()
    succs.clear()
    ids.forEach((id) => {
      preds.set(id, [])
      succs.set(id, [])
    })
    for (const e of active) {
      link(succs, e.source, e.target)
      link(preds, e.target, e.source)
    }
    layer = new Map()
    processed = new Set()
    const inDeg = new Map<string, number>(ids.map((id) => [id, preds.get(id)!.length]))
    const queue: string[] = ids.filter((id) => inDeg.get(id) === 0)
    const drain = (v: string) => {
      let lv = 0
      for (const p of preds.get(v)!) lv = Math.max(lv, (layer.get(p) ?? 0) + 1)
      layer.set(v, lv)
      processed.add(v)
      for (const u of succs.get(v)!) {
        inDeg.set(u, inDeg.get(u)! - 1)
        if (inDeg.get(u) === 0) queue.push(u)
      }
    }
    while (queue.length > 0) {
      const v = queue.shift()!
      if (!processed.has(v)) drain(v)
    }
  }

  runKahn()
  // 断环：剔除「环内节点之间」的最后一条边，直到全部可分层
  for (let guard = 0; ids.some((id) => !processed.has(id)) && guard < valid.length; guard++) {
    const cyclic = active.filter((e) => !processed.has(e.source) && !processed.has(e.target))
    if (cyclic.length === 0) break
    active = active.filter((e) => e !== cyclic[cyclic.length - 1])
    runKahn()
  }

  // 层内排序：重心法
  const rows: string[][] = []
  const maxL = Math.max(0, ...[...layer.values()])
  for (let l = 0; l <= maxL; l++) rows.push(ids.filter((id) => layer.get(id) === l))
  const order = new Map<string, number>()
  rows.forEach((row) => row.forEach((id, i) => order.set(id, i)))
  const bary = (id: string, nbrs: Map<string, string[]>) => {
    const ns = nbrs.get(id)!.filter((x) => order.has(x))
    if (ns.length === 0) return Number.MAX_SAFE_INTEGER
    return ns.reduce((s, x) => s + order.get(x)!, 0) / ns.length
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let l = 1; l < rows.length; l++) {
      rows[l].sort((a, b) => bary(a, preds) - bary(b, preds) || order.get(a)! - order.get(b)!)
      rows[l].forEach((id, i) => order.set(id, i))
    }
    for (let l = rows.length - 2; l >= 0; l--) {
      rows[l].sort((a, b) => bary(a, succs) - bary(b, succs) || order.get(a)! - order.get(b)!)
      rows[l].forEach((id, i) => order.set(id, i))
    }
  }

  /* 主线让路规则：非末行里「没有下游」的叶子节点（旁支、案例、终端资产）
     稳定地排到该行右端，把左边的走廊让给传导主线——
     否则旁支节点插在主线中间，链条被挤得左右绕行。 */
  for (let l = 0; l < rows.length - 1; l++) {
    const hasOut = (id: string) => (succs.get(id)?.length ?? 0) > 0
    rows[l] = [...rows[l].filter(hasOut), ...rows[l].filter((id) => !hasOut(id))]
    rows[l].forEach((id, i) => order.set(id, i))
  }

  // 方向自适应：横向时一层一列，纵向时一层一行。
  // 横向图宽 = 层数 * 列宽，纵向图高 = 层数 * 行高；
  // 当横向展开明显比纵向更「扁长」时（因果链常态），改用纵向，
  // 这样 fitView 的缩放比由更充裕的画布高度决定，节点文字更大。
  // 行距/列距给足：贝塞尔弧线和错落标签都需要呼吸空间，太挤必然叠线叠字。
  const H_COL_W = 250
  const H_ROW_H = 110
  const V_COL_W = 250
  const V_ROW_H = 150
  const maxRowSize = Math.max(1, ...rows.map((r) => r.length))
  const vertical = rows.length * H_COL_W > maxRowSize * H_ROW_H * 1.8

  const pos = new Map<string, { x: number; y: number }>()
  if (vertical) {
    rows.forEach((row, layerIdx) => {
      const span = (row.length - 1) * V_COL_W
      row.forEach((id, i) => pos.set(id, { x: i * V_COL_W - span / 2, y: layerIdx * V_ROW_H }))
    })
  } else {
    rows.forEach((row, col) => {
      const span = (row.length - 1) * H_ROW_H
      row.forEach((id, i) => pos.set(id, { x: col * H_COL_W, y: i * H_ROW_H - span / 2 - 16 }))
    })
  }

  /* 脊柱锚定：最长主链（每步走向「离终点最远」的后继）是读图的骨架，
     逐行平移让主链节点对齐 x=0——主链成一条直线向下，旁支整体排在右侧。
     仅竖排需要（横排主链本来就是从左到右的列）。 */
  if (vertical) {
    const height = new Map<string, number>()
    const heightOf = (id: string): number => {
      const memo = height.get(id)
      if (memo != null) return memo
      let best = 0
      for (const s of succs.get(id) ?? []) best = Math.max(best, heightOf(s) + 1)
      height.set(id, best)
      return best
    }
    ids.forEach((id) => heightOf(id))
    const spine = new Set<string>()
    let cursor: string | undefined = ids.reduce((a, b) =>
      (height.get(b) ?? 0) > (height.get(a) ?? 0) ? b : a,
    )
    while (cursor) {
      spine.add(cursor)
      let next: string | undefined
      let bestH = -1
      for (const s of succs.get(cursor) ?? []) {
        const h = height.get(s) ?? 0
        if (h > bestH) {
          bestH = h
          next = s
        }
      }
      cursor = next
    }
    let prevDelta = 0
    for (const row of rows) {
      const spineNode = row.find((id) => spine.has(id))
      const delta = spineNode ? -pos.get(spineNode)!.x : prevDelta
      if (delta !== 0) {
        for (const id of row) {
          const p = pos.get(id)!
          pos.set(id, { ...p, x: p.x + delta })
        }
      }
      prevDelta = delta
    }
  }
  return { positions: pos, vertical, layers: layer }
}

type TagData = {
  label: string
  nodeType: KnowledgeNodeType
  color: string
  bg: string
  hasIn: boolean
  hasOut: boolean
  dimmed: boolean
  vertical: boolean
}

/** 知识图节点：海报式胶囊——加粗大字，类型色浅底 + 同色描边。
 *  选中叠加色环与阴影；被筛选/聚焦淡化的节点降低透明度。
 *  自定义节点必须显式渲染 Handle，否则连线没有锚点不会绘制 */
function KnowledgeNodeTag({ data, selected }: NodeProps<TagData>) {
  const c = data.color
  return (
    <div
      style={{
        borderColor: selected ? c : `${c}b3`,
        background: data.bg,
        boxShadow: selected ? `0 0 0 3px ${c}40` : undefined,
      }}
      className={[
        'relative flex w-max max-w-[220px] cursor-pointer select-none items-center',
        'rounded-xl border-[1.5px] px-3.5 py-2',
        'transition-[opacity,border-color,background-color,box-shadow,transform] duration-1 ease-terminal',
        data.dimmed ? 'opacity-35' : 'opacity-100',
        selected ? 'shadow-lg' : 'hover:-translate-y-px hover:shadow-md',
      ].join(' ')}
    >
      <Handle
        type="target"
        position={data.vertical ? Position.Top : Position.Left}
        isConnectable={false}
        style={{ opacity: data.hasIn ? 1 : 0 }}
      />
      <span className="max-w-[200px] text-center text-[15px] font-bold leading-snug text-ink">
        {data.label}
      </span>
      <Handle
        type="source"
        position={data.vertical ? Position.Bottom : Position.Right}
        isConnectable={false}
        style={{ opacity: data.hasOut ? 1 : 0 }}
      />
    </div>
  )
}

const nodeTypes: NodeTypes = { knowledge: KnowledgeNodeTag }

/* ---------- 海报式弧线边 ----------
 * 贝塞尔曲线替代平滑折线：平行传导不再挤成同一根轨道；
 * 标签渲染成 HTML（荧光底、贴文字），并按 staggerSeed 错落在弧线的
 * 0.3 / 0.5 / 0.7 三处，相邻边的中点标签不再互相叠字。 */
const CURVATURE = 0.38

/** 与路径字符串同源的贝塞尔取点：标签位置和曲线永远一致。
 *  detour ≠ 0 时长边走旁路：控制点横向偏移，弧线从中间行的节点走廊外绕行 */
function posterPath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  sourcePosition: Position,
  targetPosition: Position,
  detour = 0,
): { d: string; pointAt(t: number): { x: number; y: number } } {
  const vertical = sourcePosition === Position.Top || sourcePosition === Position.Bottom
  const dx = tx - sx
  const dy = ty - sy
  let c1: [number, number]
  let c2: [number, number]
  if (vertical) {
    if (detour !== 0) {
      const k = detour * 1.3
      c1 = [sx + k, sy + dy * 0.16]
      c2 = [tx + k, ty - dy * 0.16]
    } else {
      c1 = [sx, sy + dy * CURVATURE]
      c2 = [tx, ty - dy * CURVATURE]
    }
  } else {
    c1 = [sx + dx * CURVATURE, sy]
    c2 = [tx - dx * CURVATURE, ty]
  }
  const d = `M ${sx},${sy} C ${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${tx},${ty}`
  const pointAt = (t: number) => {
    const u = 1 - t
    const w0 = u * u * u
    const w1 = 3 * u * u * t
    const w2 = 3 * u * t * t
    const w3 = t * t * t
    return {
      x: w0 * sx + w1 * c1[0] + w2 * c2[0] + w3 * tx,
      y: w0 * sy + w1 * c1[1] + w2 * c2[1] + w3 * ty,
    }
  }
  return { d, pointAt }
}

function PosterEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  label,
  data,
}: EdgeProps) {
  const vertical = sourcePosition === Position.Top || sourcePosition === Position.Bottom
  const rowPitch = (data?.rowPitch as number | undefined) ?? 0
  /* sourceX/sourceY 是缩放后的屏幕坐标：层距与安全半径都要乘当前 zoom 才对得上 */
  const zoom = useStore((s) => s.transform[2])

  /* 长边避让：跨多行的边若直线路径会撞上中间行的节点（dx 落在节点半宽内），
     整条弧线向左绕行走空走廊——走廊取「中间行所有节点最左者的左侧」。 */
  const lanes = (data?.lanes as number[] | undefined) ?? []
  const spanY = Math.abs(targetY - sourceY)
  let detour = 0
  if (vertical && rowPitch > 0 && lanes.length > 0 && spanY > rowPitch * zoom * 1.55) {
    const colliding = lanes.some((lx) => Math.abs(lx * zoom) < 128 * zoom)
    if (colliding) {
      detour = Math.min(...lanes.map((lx) => lx * zoom)) - 138 * zoom
    }
  }

  const { d, pointAt } = posterPath(
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    detour,
  )

  /* 标签压在线上，落点躲开两类坑：
     1) 中间层的节点带（弧线从别的节点卡片上穿过时，标签叠在卡片上）；
     2) 同一节点扇出的多条边标签挤在出发点附近。
     做法：把弧线按节点带切成安全段（像素空间），同源的第 fan 条边落到第 fan 个
     安全段的中点——各条边在自己的弧线上、分布于不同高度，天然错开。 */
  const fan = (data?.fan as number | undefined) ?? 0
  const ordered = [0.5, 0.3, 0.7, 0.18, 0.82, 0.42, 0.58, 0.09, 0.91]
  let t = ordered[fan % ordered.length]
  if (vertical && rowPitch > 0) {
    const pitchScreen = rowPitch * zoom
    const span = Math.abs(targetY - sourceY)
    const clear = Math.max(22, 38 * zoom)
    /* 节点带中心（相对弧线顶端） */
    const bands: number[] = []
    for (let k = 1; k * pitchScreen <= span; k++) bands.push(k * pitchScreen)
    /* 安全域： [0, span] 去掉每个节点带 ± clear */
    const segs: [number, number][] = []
    let prev = Math.min(38 * zoom, span * 0.2)
    for (const b of bands) {
      if (b - clear > prev) segs.push([prev, b - clear])
      prev = b + clear
    }
    if (span - prev > 2) segs.push([prev, span])
    if (segs.length === 0) segs.push([span * 0.45, span * 0.55])
    /* 同源第 fan 条边 → 第 fan 个安全段（超出段数则回绕） */
    const [lo0, hi0] = segs[fan % segs.length]
    const yTarget = Math.min(sourceY, targetY) + (lo0 + hi0) / 2
    /* 二分求 t 使 pointAt(t).y = yTarget（贝塞尔 y 单调） */
    let lo = 0
    let hi = 1
    for (let it = 0; it < 24; it++) {
      const mid = (lo + hi) / 2
      if (pointAt(mid).y < yTarget) lo = mid
      else hi = mid
    }
    t = (lo + hi) / 2
  }
  const { x, y } = pointAt(t)
  /* 参考图式排版 + 人工微调（个别重叠的边在 JSON 里给 lx/ly） */
  const lx = vertical ? x : x
  const ly = vertical ? y : y - 26
  const dimmed = (data?.dimmed as boolean | undefined) ?? false
  const labelDx = (data?.labelDx as number | undefined) ?? 0
  const labelDy = (data?.labelDy as number | undefined) ?? 0
  return (
    <>
      <BaseEdge path={d} style={style} markerEnd={markerEnd} />
      <EdgeLabelRenderer>
        {label ? (
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${lx + labelDx}px, ${ly + labelDy}px)`,
              /* 容器不拦截鼠标：连线本身仍可点击选中 */
              pointerEvents: 'none',
            }}
            className="nodrag nopan"
          >
            <span
              style={{
                background: (data?.highlight as string | undefined) ?? 'rgba(250, 204, 21, 0.24)',
                borderRadius: 3,
                padding: '1px 4px',
                fontSize: 11,
                fontWeight: 700,
                color: 'rgb(var(--c-text))',
                opacity: dimmed ? 0.3 : 1,
                whiteSpace: 'nowrap',
              }}
            >
              {label as string}
            </span>
          </div>
        ) : null}
      </EdgeLabelRenderer>
    </>
  )
}

const edgeTypes = { poster: PosterEdge }

/** 重置布局后触发一次 fitView（需要在 ReactFlow 上下文内调用） */
function FitViewOnSignal({ signal }: { signal: number }) {
  const { fitView } = useReactFlow()
  useEffect(() => {
    if (signal <= 0) return
    const t = window.setTimeout(() => fitView({ padding: 0.18, duration: 280 }), 30)
    return () => window.clearTimeout(t)
  }, [signal, fitView])
  return null
}

export function KnowledgeCanvas({ nodes, edges, storyline, onSelect, selected }: TopicGraphProps) {
  const palette = useNodeTypePalette()
  const mode = useThemeMode()
  const kindColors = EDGE_KIND_COLORS[mode]
  const selectedId = selected ?? null

  const { positions, vertical, layers } = useMemo(() => computeLayeredLayout(nodes, edges), [nodes, edges])
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])

  const [typeFilter, setTypeFilter] = useState<Set<KnowledgeNodeType> | null>(null)
  const [resetSignal, setResetSignal] = useState(0)

  /** 图例数据：仅展示当前图中出现的类型 */
  const legend = useMemo(() => {
    const counts = new Map<KnowledgeNodeType, number>()
    for (const n of nodes) counts.set(n.type, (counts.get(n.type) ?? 0) + 1)
    return NODE_TYPES.filter((m) => counts.has(m.key)).map((m) => ({
      meta: m,
      count: counts.get(m.key)!,
      resolved: palette[m.key],
    }))
  }, [nodes, palette])

  /** 选中节点的直接邻居（1 跳） */
  const neighborIds = useMemo(() => {
    if (!selectedId) return null
    const set = new Set<string>([selectedId])
    for (const e of edges) {
      if (e.source === selectedId) set.add(e.target)
      else if (e.target === selectedId) set.add(e.source)
    }
    return set
  }, [selectedId, edges])

  const dimmedNodeIds = useMemo(() => {
    const set = new Set<string>()
    for (const n of nodes) {
      if (typeFilter && !typeFilter.has(n.type)) set.add(n.id)
      else if (neighborIds && !neighborIds.has(n.id)) set.add(n.id)
    }
    return set
  }, [nodes, typeFilter, neighborIds])

  const baseNodes = useMemo<Node<TagData>[]>(
    () => {
      const hasIn = new Set(edges.map((e) => e.target))
      const hasOut = new Set(edges.map((e) => e.source))
      return nodes.map((n) => {
        const p = palette[n.type] ?? palette.driver
        return {
          id: n.id,
          type: 'knowledge',
          position: positions.get(n.id) ?? { x: 0, y: 0 },
          data: {
            label: n.label,
            nodeType: n.type,
            color: p.color,
            bg: p.bg,
            hasIn: hasIn.has(n.id),
            hasOut: hasOut.has(n.id),
           dimmed: false,
           vertical,
         },
          draggable: true,
          selectable: true,
        }
      })
    },
    // palette 随主题切换需重建样式；positions/nodes/edges 决定结构与坐标
    [nodes, edges, positions, palette],
  )

  /** 受控节点表：拖拽由 onNodesChange 落回 state；高亮变化只改 data，
   *  合并时保留用户拖出来的 position，不会把节点弹回原位 */
  const [flowNodes, setFlowNodes] = useState<Node<TagData>[]>(() =>
    baseNodes.map((b) => ({ ...b, selected: b.id === selectedId, data: { ...b.data, dimmed: dimmedNodeIds.has(b.id) } })),
  )
  useEffect(() => {
    setFlowNodes((prev) =>
      baseNodes.map((b) => {
        const old = prev.find((p) => p.id === b.id)
        return {
          ...b,
          position: old?.position ?? b.position,
          selected: b.id === selectedId,
          data: { ...b.data, dimmed: dimmedNodeIds.has(b.id) },
        }
      }),
    )
  }, [baseNodes, dimmedNodeIds, selectedId])

  const onNodesChange = useCallback(
    (changes: Parameters<typeof applyNodeChanges<TagData>>[0]) =>
      setFlowNodes((ns) => applyNodeChanges(changes, ns)),
    [],
  )

  const reactEdges = useMemo<Edge[]>(
    () => {
      /* 同源扇出序号：同一节点发出的第几条边（标签沿各自弧线错落用） */
      const fanSeq = new Map<string, number>()
      return edges.map((e, i) => {
        const fan = fanSeq.get(e.source) ?? 0
        fanSeq.set(e.source, fan + 1)
        const srcType = nodeById.get(e.source)?.type
        const connected = selectedId != null && (e.source === selectedId || e.target === selectedId)
        const filteredOut =
          typeFilter != null &&
          (srcType == null ||
            !typeFilter.has(srcType) ||
            !typeFilter.has(nodeById.get(e.target)?.type as KnowledgeNodeType))
        const dim = filteredOut || (selectedId != null && !connected)
        /* 箭头配色：标了 kind 的边按关系语义着色（推动蓝/压制红/传导灰），
           未标注的老数据退回按源节点类型着色 */
        const color = e.kind
          ? kindColors[e.kind]
          : srcType
            ? typeColorOf(palette, srcType)
            : palette.driver.color
        return {
          id: `e${i}`,
          source: e.source,
          target: e.target,
          label: e.label,
          type: 'poster',
          // 仅选中态的少数连线跑流动动画，避免全图常驻重绘
          animated: connected,
          style: {
            stroke: color,
            strokeWidth: connected ? 2.6 : e.kind === 'link' ? 1.3 : 1.8,
            opacity: dim ? 0.15 : 0.85,
          },
          data: {
            /* 同源扇出序号 + 荧光色 + 淡化态 + 节点带间距（自定义边从 data 读取） */
            fan,
            dimmed: dim,
            highlight: LABEL_HIGHLIGHT[mode],
            rowPitch: vertical ? 150 : 0,
            labelDx: e.lx ?? 0,
            labelDy: e.ly ?? 0,
            /* 长边避让：中间层各节点的横向偏移（相对源节点、布局单位，画布内按 zoom 缩放） */
            lanes:
              vertical && layers.get(e.source) != null && layers.get(e.target) != null
                ? nodes
                    .filter((n) => {
                      const l = layers.get(n.id)
                      return (
                        l != null &&
                        l > Math.min(layers.get(e.source)!, layers.get(e.target)!) &&
                        l < Math.max(layers.get(e.source)!, layers.get(e.target)!)
                      )
                    })
                    .map((n) => positions.get(n.id)!.x - positions.get(e.source)!.x)
                : [],
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            // SVG 属性不吃 CSS 变量，必须传解析后的实色
            color,
            width: 14,
            height: 14,
          },
        }
      })
    },
    [edges, nodeById, selectedId, typeFilter, palette, kindColors, mode, vertical, layers, positions],
  )

  const onNodeClick = useCallback(
    (_: unknown, node: Node) => {
      const found = nodes.find((n) => n.id === node.id)
      if (found && onSelect) onSelect(found)
    },
    [nodes, onSelect],
  )

  const onEdgeClick = useCallback(
    (_: unknown, edge: Edge) => {
      const found = nodes.find((n) => n.id === edge.source)
      if (found && onSelect) onSelect(found)
    },
    [nodes, onSelect],
  )

  const onResetLayout = useCallback(() => {
    setFlowNodes((prev) =>
      prev.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position })),
    )
    setResetSignal((s) => s + 1)
  }, [positions])

  const toggleType = useCallback((key: KnowledgeNodeType) => {
    setTypeFilter((prev) => {
      if (prev == null) return new Set([key])
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
        return next.size === 0 ? null : next
      }
      next.add(key)
      return next
    })
  }, [])

  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface" aria-label="知识图谱画布">
      {/* 图例工具条：类型筛选 + 操作入口 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {legend.map(({ meta, count, resolved }) => {
            const active = typeFilter?.has(meta.key) ?? false
            return (
              <button
                key={meta.key}
                type="button"
                onClick={() => toggleType(meta.key)}
                aria-pressed={active}
                title={`筛选「${meta.label}」类型节点`}
                style={active ? { color: resolved.color, borderColor: resolved.color, background: resolved.bg } : undefined}
                className={[
                  'inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-2xs transition-colors duration-1 ease-terminal',
                  active ? 'font-semibold' : 'text-ink-3 hover:border-line-strong hover:text-ink-2',
                ].join(' ')}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: resolved.color }}
                  aria-hidden="true"
                />
                {meta.label}
                <span className="num opacity-70">{count}</span>
              </button>
            )
          })}
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          {/* 箭头语义图例：仅当当前图标注了关系语义时展示 */}
          {edges.some((e) => e.kind) && (
            <span className="hidden items-center gap-2 text-2xs text-ink-3 md:inline-flex">
              <span className="inline-flex items-center gap-1">
                <i className="h-0.5 w-4 rounded" style={{ background: kindColors.push }} aria-hidden="true" />
                推动
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="h-0.5 w-4 rounded" style={{ background: kindColors.drag }} aria-hidden="true" />
                压制
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="h-0.5 w-4 rounded" style={{ background: kindColors.link }} aria-hidden="true" />
                传导
              </span>
            </span>
          )}
          <span className="hidden text-2xs text-ink-3 lg:inline">
            点击节点看详解 · 拖拽整理 · Ctrl + 滚轮缩放
          </span>
          <button
            type="button"
            onClick={onResetLayout}
            className="inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-2xs text-ink-3 transition-colors duration-1 ease-terminal hover:border-line-strong hover:text-ink"
          >
            <svg
              className="h-3 w-3"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </svg>
            重置布局
          </button>
        </div>
      </div>

      {/* 大白话故事线：主链的口语版，点击一步即选中对应节点（联动右侧详解与图上聚焦） */}
      {storyline && storyline.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 border-b border-line bg-surface-2/40 px-3 py-2">
          <span className="mr-0.5 shrink-0 font-mono text-2xs font-semibold uppercase tracking-widest text-ink-3">
            一句话看懂
          </span>
          {storyline.map((step, i) => {
            const node = nodeById.get(step.node)
            if (!node) return null
            const active = selectedId === step.node
            return (
              <span key={`${step.node}-${i}`} className="inline-flex items-center gap-1.5">
                {i > 0 && (
                  <span className="text-2xs text-ink-3/70" aria-hidden="true">
                    →
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onSelect?.(node)}
                  aria-pressed={active}
                  className={[
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs transition-colors duration-1 ease-terminal',
                    active
                      ? 'border-accent/50 bg-accent/10 font-semibold text-accent'
                      : 'border-line text-ink-2 hover:border-line-strong hover:text-ink',
                  ].join(' ')}
                >
                  <span className="num opacity-60">{i + 1}</span>
                  {step.text}
                </button>
              </span>
            )
          })}
        </div>
      )}

      <div className="relative h-[360px] w-full sm:h-[500px] lg:h-[640px] xl:h-[760px]">
        <ReactFlow
          nodes={flowNodes}
          edges={reactEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={onNodeClick}
          onEdgeClick={onEdgeClick}
          onPaneClick={() => onSelect?.(null)}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.2}
          maxZoom={1.8}
          nodesConnectable={false}
          nodesDraggable
          nodesFocusable
          edgesFocusable={false}
          selectionKeyCode={null}
          elevateEdgesOnSelect
          proOptions={{ hideAttribution: true }}
          /* 站内约定：滚轮属于页面，按住 Ctrl 才缩放画布（同资金地图）。
             zoomOnScroll=false + preventScrolling=false：普通滚轮不 preventDefault、
             直接滚动页面；Ctrl+滚轮（或触控板捏合）才触发 d3 缩放 */
          zoomOnScroll={false}
          zoomActivationKeyCode="Control"
          panOnScroll={false}
          preventScrolling={false}
        >
          <Background color="rgb(var(--c-border))" gap={22} size={1} />
          <Controls showInteractive={false} />
          <FitViewOnSignal signal={resetSignal} />
        </ReactFlow>
      </div>
    </section>
  )
}
