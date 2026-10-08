import { useCallback, useEffect, useMemo, useState } from 'react'
import ReactFlow, {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  applyNodeChanges,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type NodeTypes,
} from 'reactflow'
import 'reactflow/dist/style.css'
import {
  NODE_TYPES,
  nodeTypeMeta,
  typeColorOf,
  useNodeTypePalette,
  type KnowledgeEdge,
  type KnowledgeNode,
  type KnowledgeNodeType,
  type KnowledgeStorylineStep,
} from './graph'
import { useThemeMode } from '../ui/theme'

/** 边语义色：同向推动=蓝、反向压制=红、中性传导=灰（随主题换明度档）。
 *  「涨跌关系」的视觉层：红边=因子与结果一涨一跌，蓝边=同涨同跌 */
const EDGE_KIND_COLORS: Record<'dark' | 'light', Record<'push' | 'drag' | 'link', string>> = {
  dark: { push: '#60a5fa', drag: '#f87171', link: '#94a3b8' },
  light: { push: '#2563eb', drag: '#dc2626', link: '#64748b' },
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

  // 方向自适应：横向时一层一列，纵向时一层一行。
  // 横向图宽 = 层数 * 列宽，纵向图高 = 层数 * 行高；
  // 当横向展开明显比纵向更「扁长」时（因果链常态），改用纵向，
  // 这样 fitView 的缩放比由更充裕的画布高度决定，节点文字更大。
  // 行距/列距给足：机制标签普遍 10-14 字，太挤必然压到相邻列的卡片。
  const H_COL_W = 320
  const H_ROW_H = 120
  const V_COL_W = 320
  const V_ROW_H = 132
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
  return { positions: pos, vertical }
}

type TagData = {
  label: string
  typeLabel: string
  nodeType: KnowledgeNodeType
  color: string
  bg: string
  hasIn: boolean
  hasOut: boolean
  dimmed: boolean
  vertical: boolean
}

/** 知识图节点：类型徽标 + 标题。选中叠加类型色描边与淡色底；
 *  被筛选/聚焦淡化的节点降低透明度。自定义节点必须显式渲染 Handle，
 *  否则连线没有锚点不会绘制 */
function KnowledgeNodeTag({ data, selected }: NodeProps<TagData>) {
  const c = data.color
  return (
    <div
      style={{
        borderColor: selected ? c : 'rgb(var(--c-border-strong))',
        borderLeftColor: c,
        background: selected ? data.bg : 'rgb(var(--c-surface-2))',
        boxShadow: selected ? `0 0 0 2px ${c}40` : undefined,
      }}
      className={[
        'relative flex w-max max-w-[210px] cursor-pointer select-none flex-col gap-1',
        'rounded-lg border border-l-[3px] px-3 py-2',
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
      <span
        className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider"
        style={{ color: c }}
      >
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} aria-hidden="true" />
        {data.typeLabel}
      </span>
      <span className="max-w-[190px] truncate text-sm font-semibold leading-snug text-ink">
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

/* ---------- 机制边：直角折线路径不变，标签改 HTML 渲染 ----------
 * 与内置 smoothstep 边的唯一区别：标签支持 data.labelDx/labelDy 像素偏移——
 * 个别长边的标签落点恰好被中间节点卡片盖住时，JSON 里用 lx/ly 手动挪开。 */
function MechanismEdge({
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
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 12,
  })
  const labelDx = (data?.labelDx as number | undefined) ?? 0
  const labelDy = (data?.labelDy as number | undefined) ?? 0
  const dim = (data?.dimmed as boolean | undefined) ?? false
  return (
    <>
      <BaseEdge path={path} style={style} markerEnd={markerEnd} />
      <EdgeLabelRenderer>
        {label ? (
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX + labelDx}px, ${labelY + labelDy}px)`,
              /* 容器不拦截鼠标：连线本身仍可点击选中 */
              pointerEvents: 'none',
            }}
            className="nodrag nopan"
          >
            <span
              style={{
                background: 'rgb(var(--c-surface))',
                borderRadius: 4,
                padding: '1px 5px',
                fontSize: 11,
                fontWeight: 600,
                color: 'rgb(var(--c-text-2))',
                opacity: dim ? 0.4 : 1,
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

const edgeTypes = { mechanism: MechanismEdge }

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

  const { positions, vertical } = useMemo(() => computeLayeredLayout(nodes, edges), [nodes, edges])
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
        const meta = nodeTypeMeta(n.type)
        const p = palette[n.type] ?? palette.driver
        return {
          id: n.id,
          type: 'knowledge',
          position: positions.get(n.id) ?? { x: 0, y: 0 },
          data: {
            label: n.label,
            typeLabel: meta.label,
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
    () =>
      edges.map((e, i) => {
        const srcType = nodeById.get(e.source)?.type
        const connected = selectedId != null && (e.source === selectedId || e.target === selectedId)
        const filteredOut =
          typeFilter != null &&
          (srcType == null ||
            !typeFilter.has(srcType) ||
            !typeFilter.has(nodeById.get(e.target)?.type as KnowledgeNodeType))
        const dim = filteredOut || (selectedId != null && !connected)
        /* 边语义色：标了 kind 的边按涨跌关系着色（同向蓝/反向红/传导灰），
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
          type: 'mechanism',
          // 仅选中态的少数连线跑流动动画，避免全图常驻重绘
          animated: connected,
          style: {
            stroke: color,
            strokeWidth: connected ? 2.4 : e.kind === 'link' ? 1.4 : 1.8,
            opacity: dim ? 0.15 : 0.85,
          },
          data: {
            /* 标签偏移（JSON 边的 lx/ly）：个别长边标签被中间卡片挡住时手动挪开 */
            labelDx: e.lx ?? 0,
            labelDy: e.ly ?? 0,
            dimmed: dim,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            // SVG 属性不吃 CSS 变量，必须传解析后的实色
            color,
            width: 14,
            height: 14,
          },
        }
      }),
    [edges, nodeById, selectedId, typeFilter, palette, kindColors],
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
          {/* 边语义图例：当前图标注了涨跌关系时展示（红=一涨一跌，蓝=同涨同跌，灰=流程传导） */}
          {edges.some((e) => e.kind) && (
            <span className="hidden items-center gap-2 text-2xs text-ink-3 md:inline-flex">
              <span className="inline-flex items-center gap-1" title="因子与结果同向：一起涨 / 一起跌">
                <i className="h-0.5 w-4 rounded" style={{ background: kindColors.push }} aria-hidden="true" />
                同向
              </span>
              <span className="inline-flex items-center gap-1" title="因子与结果反向：一涨一跌">
                <i className="h-0.5 w-4 rounded" style={{ background: kindColors.drag }} aria-hidden="true" />
                反向
              </span>
              <span className="inline-flex items-center gap-1" title="流程 / 构成 / 条件传导，无固定涨跌方向">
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
             直接滚动页面；Ctrl+滚轮（或触控板捏合）才触发缩放 */
          zoomOnScroll={false}
          zoomActivationKeyCode="Control"
          panOnScroll={false}
          preventScrolling={false}
        >
          <Background color="rgb(var(--c-border))" gap={22} size={1} />
          <Controls showInteractive={false} />
          <MiniMap
            className="hidden md:block"
            style={{ width: 150, height: 100 }}
            pannable
            zoomable
            nodeColor={(n) => typeColorOf(palette, (n.data as TagData).nodeType)}
            nodeStrokeWidth={2}
          />
          <FitViewOnSignal signal={resetSignal} />
        </ReactFlow>
      </div>
    </section>
  )
}
