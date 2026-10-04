import { useMemo } from 'react'
import { EDGES, categoryById, nodeById, type MoneyNode } from '../../lib/moneyMapData'

interface Props {
  node: MoneyNode
  onSelectNode: (id: string) => void
  onClose: () => void
}

/** 选中节点的科普详情面板：宽屏排在画布右侧，窄屏落在画布下方（不遮挡地图与控件） */
export function DetailPanel({ node, onSelectNode, onClose }: Props) {
  const cat = categoryById[node.cat]
  const { inflows, outflows } = useMemo(
    () => ({
      inflows: EDGES.filter((e) => e.to === node.id),
      outflows: EDGES.filter((e) => e.from === node.id),
    }),
    [node.id],
  )

  const renderList = (
    title: string,
    edges: typeof EDGES,
    pickOther: (e: (typeof EDGES)[number]) => string,
  ) => {
    if (edges.length === 0) return null
    return (
      <div className="mt-3">
        <div className="font-mono text-2xs font-semibold uppercase tracking-widest text-ink-3">
          {title}
        </div>
        <ul className="mt-1.5 space-y-1">
          {edges.map((e, i) => {
            const other = nodeById[pickOther(e)]
            if (!other) return null
            const otherCat = categoryById[other.cat]
            return (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => onSelectNode(other.id)}
                  className="group flex w-full items-baseline gap-1.5 rounded px-1 py-0.5 text-left transition-colors hover:bg-surface-2"
                >
                  <span
                    className="mt-1 inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full"
                    style={{ backgroundColor: `var(${otherCat.cssVar})` }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 text-xs leading-relaxed text-ink-2">
                    <span className="font-medium text-ink">{e.label}</span>
                    <span className="text-ink-3"> · </span>
                    <span className="text-accent group-hover:underline">{other.name}</span>
                    <span className="text-ink-3"> — {e.desc}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return (
    <aside
      className="w-full shrink-0 rounded-lg border border-line bg-surface p-3.5 xl:sticky xl:top-3 xl:max-h-[78vh] xl:w-[330px] xl:overflow-y-auto"
      aria-label={`${node.name}详情`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: `var(${cat.cssVar})` }}
              aria-hidden="true"
            />
            <span className="font-mono text-2xs font-semibold uppercase tracking-widest text-ink-3">
              {cat.name}
            </span>
          </div>
          <h3 className="mt-1 text-lg font-bold text-ink">{node.name}</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭详情"
          className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded border border-line text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-ink-2">{node.desc}</p>

      {renderList('钱从这里流出', outflows, (e) => e.to)}
      {renderList('钱流到这里', inflows, (e) => e.from)}

      <p className="mt-3 border-t border-line pt-2 text-2xs leading-relaxed text-ink-3">
        点击任意条目可跳转到关联节点。示意图仅供参考科普，节点大小不代表真实规模。
      </p>
    </aside>
  )
}
