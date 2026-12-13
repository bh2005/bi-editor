// Baumlayout im Stil der Thruk-Business-Processes: Wurzel oben, Kinder
// nebeneinander darunter, Eltern mittig über ihren Kindern. Kanten laufen als
// rechtwinklige „Sammelschiene“: senkrecht aus dem Elternkasten, waagerecht
// über alle Kinder, senkrecht in jeden Kindkasten.

import type { TreeNode } from './tree'

export const NODE_W = 168
export const NODE_H = 46
export const GAP_X = 18
export const GAP_Y = 44

export interface PlacedNode {
  node: TreeNode
  x: number
  y: number
  collapsedChildren: number
}

export interface LayoutResult {
  nodes: PlacedNode[]
  /** SVG-Pfade (d-Attribute) der Verbindungen. */
  edges: { key: string; d: string }[]
  width: number
  height: number
}

export function layoutTree(root: TreeNode, collapsed: ReadonlySet<string> = new Set()): LayoutResult {
  const nodes: PlacedNode[] = []
  const edges: { key: string; d: string }[] = []
  const widthCache = new Map<string, number>()

  const visibleChildren = (n: TreeNode) => (collapsed.has(n.key) ? [] : n.children)

  const subtreeWidth = (n: TreeNode): number => {
    const cached = widthCache.get(n.key)
    if (cached !== undefined) return cached
    const kids = visibleChildren(n)
    const w = kids.length
      ? Math.max(NODE_W, kids.reduce((sum, c) => sum + subtreeWidth(c), 0) + GAP_X * (kids.length - 1))
      : NODE_W
    widthCache.set(n.key, w)
    return w
  }

  let maxY = 0
  const place = (n: TreeNode, left: number, depth: number): number => {
    const width = subtreeWidth(n)
    const y = depth * (NODE_H + GAP_Y)
    const x = left + (width - NODE_W) / 2
    maxY = Math.max(maxY, y + NODE_H)
    nodes.push({ node: n, x, y, collapsedChildren: collapsed.has(n.key) ? n.children.length : 0 })

    const kids = visibleChildren(n)
    if (kids.length) {
      const childCenters: number[] = []
      let cursor = left + (width - (kids.reduce((s, c) => s + subtreeWidth(c), 0) + GAP_X * (kids.length - 1))) / 2
      for (const child of kids) {
        const cx = place(child, cursor, depth + 1)
        childCenters.push(cx)
        cursor += subtreeWidth(child) + GAP_X
      }
      const px = x + NODE_W / 2
      const top = y + NODE_H
      const busY = top + GAP_Y / 2
      const childTop = top + GAP_Y
      const minX = Math.min(px, ...childCenters)
      const maxX = Math.max(px, ...childCenters)
      let d = `M${px},${top}V${busY}`
      if (maxX > minX) d += `M${minX},${busY}H${maxX}`
      for (const cx of childCenters) d += `M${cx},${busY}V${childTop}`
      edges.push({ key: n.key, d })
    }
    return x + NODE_W / 2
  }

  place(root, 0, 0)
  return { nodes, edges, width: subtreeWidth(root), height: maxY }
}
