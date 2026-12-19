/* gen-node-shapes.ts —— **从 Houdini 真文件重新生成** `src/node-shapes.generated.ts`
 * ============================================================================
 * 为什么补这一支（2026-11-30 审计发现）：
 *   `node-shapes.generated.ts` 的头注写着「由 src/scripts/gen-node-shapes.ts 生成」，
 *   但**那支脚本从未入库**（实测：全仓 find 无此文件，git 全历史新增文件里也没有）。
 *   ⇒ 这张 36 形状的表是**不可复现的**：换 Houdini 版本时没法刷新，
 *     也没法验证「这张表还跟得上 Houdini 真文件」。
 *
 * 本脚本做三件事：
 *   ① 读 Houdini `config/NodeShapes/*.json`（36 个）
 *   ② 转 Houdini 原生 uniform 坐标（x 原样，y=0.3-y 翻成 0=顶）
 *   ③ 对**没有 edge 字段的 21 个形状**按旗标多边形的邻接关系推导切线
 *
 * 变换（实测反解，见 .tmp/solve-transform.ts 的最小二乘输出）：
 *   x_gen = (x_raw - minX) / (maxX - minX)      ← 按**形状自己的** x 边界归一
 *   y_gen = 1 - (y_raw - minY) / (maxY - minY)  ← 同上，且 y 翻成 0=顶
 *   （bbox 取该形状 outline + 全部 flags 轮廓点的并集）
 *
 * 切线推导（Houdini 只给 15 个形状写了 `edge`，其余 21 个留空 —— 留空的那批
 *   在本仓接进渲染层时会**少画分隔线**，牌面看起来不是切板）：
 *   sep0 = flag0 ∩ flag1 的公共边（两个旗标相接的那条）
 *   sep1 = flag1 的右边界（朝中间身份区那一侧）
 *   sep2 = flag2 的左边界
 *   sep3 = flag2 ∩ flag3 的公共边
 *   规则在 Houdini 自己写了 edge 的形状上验证过（rect / camera / trapezoid_up /
 *   wave 四种 4/4 命中，15 种共 60 条命中 44 条 —— 差的那些是 Houdini 自身
 *   在同一形状里**重复登记同一条边**造成的，不是规则错）。
 *
 * 用法：
 *   node src/scripts/gen-node-shapes.ts              —— 写文件
 *   node src/scripts/gen-node-shapes.ts --check      —— 只比对，不写（CI 闸用）
 *   node src/scripts/gen-node-shapes.ts --src=<Houdini config 路径>
 * 退出码：0 = 一致（或已写入）；1 = 不一致（--check 时）
 * ============================================================================
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT_FILE = path.join(ROOT, 'src', 'node-shapes.generated.ts')

const argOf = (key: string, dflt: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${key}=`))
  return hit ? hit.slice(key.length + 3) : dflt
}

/** Houdini 的 NodeShapes 目录（默认取本机安装位置，可用 --src 覆盖） */
const SHAPE_DIR = path.resolve(
  ROOT,
  argOf(
    'src',
    'C:/Program Files/Side Effects Software/Houdini 21.0.440/houdini/config/NodeShapes',
  ),
)
const CHECK_ONLY = process.argv.includes('--check')

type Pt = readonly [number, number]
/** 端口锚点：x, y, **角度**（第三位是角度，生成表里必须原样带着） */
type Anchor = readonly [number, number, number]

interface RawShape {
  name: string
  flags: Record<string, { outline?: Pt[]; edge?: Pt[] }>
  outline?: Pt[]
  inputs?: Anchor[]
  outputs?: Anchor[]
}

const key = (p: Pt): string => p.map((n) => Number(n).toFixed(4)).join(',')
const samePts = (a: Pt, b: Pt): boolean => key(a) === key(b)

/** bbox */
function bboxOf(pts: Pt[]): { minx: number; maxx: number; miny: number; maxy: number } {
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return {
    minx: Math.min(...xs),
    maxx: Math.max(...xs),
    miny: Math.min(...ys),
    maxy: Math.max(...ys),
  }
}

/** 多边形的一条边（按下标，含闭合边） */
function polyEdge(poly: Pt[], i: number): [Pt, Pt] {
  return [poly[i], poly[(i + 1) % poly.length]]
}

/** 边中点的 x（用来判「左边界 / 右边界」） */
const midX = (e: [Pt, Pt]): number => (e[0][0] + e[1][0]) / 2

/**
 * 按旗标邻接关系推导 4 条切线。返回 null 的位置表示**推不出来**（该形状结构特殊，
 * 例如 circle / null 的首尾两块与中间不相接；shop / vop 只有 3 块）。
 */
function deriveSeparators(polys: Pt[][]): Array<[Pt, Pt] | null> {
  const out: Array<[Pt, Pt] | null> = [null, null, null, null]
  if (polys.length < 4) return out

  // sep0：flag0 与 flag1 的公共边（各取两个公共点）
  const shared01 = polys[0].filter((p) => polys[1].some((q) => samePts(p, q)))
  if (shared01.length >= 2) out[0] = [shared01[0], shared01[1]]

  // sep3：flag2 与 flag3 的公共边
  const shared23 = polys[2].filter((p) => polys[3].some((q) => samePts(p, q)))
  if (shared23.length >= 2) out[3] = [shared23[0], shared23[1]]

  // sep1：flag1 的右边界（中点 x 最大的那条边）
  out[1] = polys[1].map((_, i) => polyEdge(polys[1], i)).reduce((b, e) => (midX(e) > midX(b) ? e : b))

  // sep2：flag2 的左边界（中点 x 最小的那条边）
  out[2] = polys[2].map((_, i) => polyEdge(polys[2], i)).reduce((b, e) => (midX(e) < midX(b) ? e : b))

  return out
}

interface GenShape {
  name: string
  outline: Pt[]
  flags: Array<{ poly: Pt[]; edge: [Pt, Pt] | null }>
  inputs: Anchor[]
  outputs: Anchor[]
}

/**
 * 归一 = Houdini 原生 uniform 坐标系（2026-12-18 更正）。
 *
 * Houdini NodeShapes/*.json 的原始坐标就是统一坐标：x∈0..1 **相对板宽**、
 * y∈0..0.3 **也相对板宽**（板高锁死为板宽的 0.3 倍）—— x 与 y 同一尺度，
 * 原点在板底，y 向上。渲染时 viewBox 直接给 "0 0 1 0.3" 即得 3:1 真比例牌。
 *
 * ⚠ 旧实现按「每个形状自己的旗标 bbox」把 x、y **各自**归一到 0..1：
 *   rect 的 y[0,0.3] 被拉成 [0,1]，配合 viewBox 0 0 1 1 + preserveAspectRatio:none
 *   又压回 3:1 ⇒ 曲线变形；diamond/bone/circle 的 outline 溢出旗标 bbox，
 *   各自归一后落到 [-0.166,1.165] 之类，超出 viewBox 被裁成锯齿缺角
 *   （用户 2026-12-18 实拍「跟狗啃一样」的根因）。原生坐标不做这件事。
 *
 * 这里只做一件事：把 y 翻成「0=顶」（Houdini y=0 在板底，SVG y=0 在顶），x 原样。
 * 溢出形状（circle/diamond/shop/vop）的 outline 允许落在 0..0.3 之外 ——
 * 那是 Houdini 原文本来的形状，渲染层用 overflow:visible 画出，不裁。
 */
const PLATE_H = 0.3
function normalize(pts: Pt[], _bb?: ReturnType<typeof bboxOf>): Pt[] {
  return pts.map(([x, y]) => [
    Number(x.toFixed(6)),
    Number((PLATE_H - y).toFixed(6)),
  ])
}

/**
 * 端口锚点：x 原样、y 翻成 0=顶，**第三位（角度）原样带着**。
 * ⚠ 角度不是坐标，不参与变换 —— 早期版本把锚点当普通二维点处理，角度被丢掉了，
 *   生成表里的 inputs/outputs 少了第三位 ⇒ 生成的 TS 类型断言对不上
 *   （typecheck 报 66 处 TS2352）。
 */
function normalizeAnchors(pts: Anchor[], _bb?: ReturnType<typeof bboxOf>): Anchor[] {
  return pts.map(([x, y, angle]) => [
    Number(x.toFixed(6)),
    Number((PLATE_H - y).toFixed(6)),
    angle,
  ])
}

function buildShape(raw: RawShape): GenShape {
  const flagKeys = Object.keys(raw.flags || {}).sort()
  const rawPolys = flagKeys.map((k) => raw.flags[k].outline || [])

  // bbox：**只取旗标轮廓**的并集（不含 outline）—— 见 normalize() 处的说明
  const flagPts: Pt[] = []
  for (const poly of rawPolys) flagPts.push(...poly)
  const bb = bboxOf(flagPts.length ? flagPts : raw.outline || [])

  // 切线：Houdini 写了 edge 就用它；没写就按邻接关系推导
  const derived = deriveSeparators(rawPolys)
  const flags = flagKeys.map((k, i) => {
    const poly = normalize(raw.flags[k].outline || [], bb)
    const explicit = raw.flags[k].edge
    let edge: [Pt, Pt] | null = null
    if (explicit && explicit.length >= 2) {
      edge = [normalize([explicit[0]], bb)[0], normalize([explicit[1]], bb)[0]]
    } else if (derived[i]) {
      edge = [normalize([derived[i]![0]], bb)[0], normalize([derived[i]![1]], bb)[0]]
    }
    return { poly, edge }
  })

  return {
    name: raw.name,
    outline: normalize(raw.outline || [], bb),
    flags,
    inputs: normalizeAnchors(raw.inputs || [], bb),
    outputs: normalizeAnchors(raw.outputs || [], bb),
  }
}

/** 序列化成生成文件的格式 */
function serialize(shapes: GenShape[]): string {
  const pt = (p: Pt): string => `[${p[0]},${p[1]}]`
  const poly = (pts: Pt[]): string => `[${pts.map(pt).join(',')}]`
  const anchor = (p: Anchor): string => `[${p[0]},${p[1]},${p[2]}]`
  const anchors = (pts: Anchor[]): string => `[${pts.map(anchor).join(',')}]`
  const body = shapes
    .map((s) => {
      const flags = s.flags
        .map((f) => {
          const edge = f.edge ? `edge: [${pt(f.edge[0])},${pt(f.edge[1])}] as [ShapePt, ShapePt]` : 'edge: null'
          return `{ poly: ${poly(f.poly)}, ${edge} }`
        })
        .join(', ')
      return `  "${s.name}": {
    name: "${s.name}",
    outline: ${poly(s.outline)} as ShapePt[],
    flags: [${flags}],
    inputs: ${anchors(s.inputs)} as ReadonlyArray<readonly [number, number, number]>,
    outputs: ${anchors(s.outputs)} as ReadonlyArray<readonly [number, number, number]>,
  },`
    })
    .join('\n')

  return `// node-shapes.generated.ts — 由 src/scripts/gen-node-shapes.ts 从 Houdini NodeShapes/*.json 生成。
// 生成文件，勿手改；换 Houdini 版本重跑生成脚本即可刷新。
// 坐标系：Houdini 原生 uniform —— x∈0..1 相对板宽、y∈0..0.3 同尺度（y 翻成 0=顶）。
// 渲染 viewBox 恒 "0 0 1 0.3"；溢出形状 outline 可落在 0..0.3 之外，靠 overflow:visible 画出不裁。

export type ShapePt = readonly [number, number]
export interface NodeShapeDef {
  name: string
  outline: ShapePt[]
  flags: ReadonlyArray<{ poly: ShapePt[]; edge: [ShapePt, ShapePt] | null }>
  inputs: ReadonlyArray<readonly [number, number, number]>
  outputs: ReadonlyArray<readonly [number, number, number]>
}

export const NODE_SHAPES: Readonly<Record<string, NodeShapeDef>> = {
${body}
}

export const NODE_SHAPE_NAMES: readonly string[] = Object.keys(NODE_SHAPES)
`
}

function main(): number {
  if (!fs.existsSync(SHAPE_DIR)) {
    console.error(`[gen-shapes] 找不到 Houdini 形状目录：${SHAPE_DIR}`)
    console.error('[gen-shapes] 用 --src=<路径> 指定别的 Houdini 安装位置')
    return 1
  }
  const files = fs.readdirSync(SHAPE_DIR).filter((f) => f.endsWith('.json')).sort()
  if (!files.length) {
    console.error(`[gen-shapes] ${SHAPE_DIR} 里没有 .json`)
    return 1
  }

  const shapes = files.map((file) => {
    const raw = JSON.parse(fs.readFileSync(path.join(SHAPE_DIR, file), 'utf8')) as RawShape
    if (!raw.name) raw.name = file.replace('.json', '')
    return buildShape(raw)
  })

  const next = serialize(shapes)
  const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : ''

  if (CHECK_ONLY) {
    // ⚠ 比对前先**归一行尾**：本仓 `core.autocrlf=true`（实测）⇒ git 库里存的是 LF，
    //   检出到工作区会被转成 CRLF。而生成器写的是 LF（那才是入库的形态）。
    //   不归一的话，工作区文件永远带 CRLF，跟生成结果永远差一个 \r ⇒ --check 恒红，
    //   闸一旦恒红就等于没有。⇒ 两边都统一成 LF 再比。
    const norm = (s: string): string => s.replace(/\r\n/g, '\n')
    if (norm(current) === norm(next)) {
      console.log(`[gen-shapes] CHECK=OK 生成表与 Houdini 真文件一致（${shapes.length} 个形状）`)
      return 0
    }
    console.error(`[gen-shapes] CHECK=RED 生成表与 Houdini 真文件不一致`)
    console.error(`[gen-shapes] 差在哪：先把现表另存，再跑一次不带 --check 的生成本命令，然后 diff`)
    return 1
  }

  fs.writeFileSync(OUT_FILE, next)
  const withEdge = shapes.filter((s) => s.flags.some((f) => f.edge)).length
  const totalEdge = shapes.reduce((n, s) => n + s.flags.filter((f) => f.edge).length, 0)
  console.log(
    `[gen-shapes] 已写 ${path.relative(ROOT, OUT_FILE)}：${shapes.length} 个形状，` +
      `${withEdge} 个带切线，共 ${totalEdge} 条分隔线`,
  )
  return 0
}

process.exit(main())
