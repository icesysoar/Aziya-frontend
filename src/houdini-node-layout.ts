/**
 * houdini-node-layout.ts — Houdini 21 节点排版内核（1:1 移植 nodegraphalign.py）。
 *
 * 依据（本机 Houdini 21.0.440 实读）：
 *   houdini/python3.11libs/nodegraphalign.py:16-204  LayoutTree / LayoutInfo（分支树 + 汇合点居中）
 *   houdini/python3.11libs/nodegraphalign.py:230-357 assignPositions / alignConnected / alignItems
 *   houdini/python3.11libs/nodegraphalign.py:359-487 lineUpItems / distributeItems
 *   houdini/python3.11libs/nodegraphstates.py:682-743 AlignStateHandler（四方向 swipe + Shift/Alt）
 *   houdini/python3.11libs/nodegraphutils.py:219     theNodeSpacing = Vector2(1.4, 0.7)
 *
 * 与全图分层装箱（core-auto-layout.ts）的本质差别：
 *   - 以起始节点为根，沿输入/输出递归建「分支树」，只移动相关节点；
 *   - 分支内按实际节点高度/宽度累加，分支间按最大宽度居中，汇合点取各分支最大沿轴距 + 平均横轴偏移；
 *   - 间距是 Houdini 的 (1.4, 0.7) × 节点尺度，而不是写死的固定 gap；
 *   - 四方向滑动：down/right 排下游，up/left 排上游；Shift 对齐、Alt 均匀分布、Shift+Alt 两者兼做。
 */

export type HoudiniSwipeDir = 'up' | 'down' | 'left' | 'right'

export interface HoudiniLayoutNode {
    id: string
    position: { x: number; y: number }
    width: number
    height: number
}

export interface HoudiniLayoutEdge {
    source: string
    target: string
}

export interface HoudiniLayoutOpts {
    /** Houdini 一个节点宽度对应的像素（默认取参与节点宽度中位数，夹在 [80, 240]） */
    unit?: number
    /** 锚点（划动起始处的节点角点），不传则用起始节点当前位置 */
    anchor?: { x: number; y: number }
    /** 锚点所属节点（A swipe 起手那颗），不传则取 items[0] */
    anchorId?: string | null
}

type V2 = { x: number; y: number }
const v2 = (x: number, y: number): V2 => ({ x, y })
const add = (a: V2, b: V2): V2 => ({ x: a.x + b.x, y: a.y + b.y })
const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y })
const mul = (a: V2, k: number): V2 => ({ x: a.x * k, y: a.y * k })
const dot = (a: V2, b: V2): number => a.x * b.x + a.y * b.y
const abs = (a: V2): V2 => ({ x: Math.abs(a.x), y: Math.abs(a.y) })

/** 四方向参数（y 向下坐标系；原版 y 向上，故 spacingdir 的 y 符号相反） */
function axesOf(dir: HoudiniSwipeDir) {
    switch (dir) {
        case 'up': return { spacingdir: v2(0, -1), branchdir: v2(1, 0), followinputs: true }
        case 'down': return { spacingdir: v2(0, 1), branchdir: v2(1, 0), followinputs: false }
        case 'right': return { spacingdir: v2(1, 0), branchdir: v2(0, 1), followinputs: false }
        case 'left': return { spacingdir: v2(-1, 0), branchdir: v2(0, 1), followinputs: true }
    }
}

/** 按方向取节点锚角（原版 aligncorner） */
function alignCornerOf(rect: { min: V2; max: V2; center: V2 }, dir: HoudiniSwipeDir): V2 {
    switch (dir) {
        case 'up': return v2(rect.center.x, rect.max.y)
        case 'down': return v2(rect.center.x, rect.min.y)
        case 'left':
        case 'right': return v2(rect.min.x, rect.min.y)
    }
}

function rectOf(n: HoudiniLayoutNode) {
    const min = n.position;
    const max = { x: n.position.x + n.width, y: n.position.y + n.height };
    return { min, max, center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 } };
}

/** Houdini 21 SwipeDetector 四象限角度判据（nodegraphstates.py:688-695，y 向下） */
export function swipeDirectionOf(dx: number, dy: number): HoudiniSwipeDir | null {
    if (Math.hypot(dx, dy) < 8) return null;
    const deg = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    if (deg < 45 || deg >= 315) return 'right';
    if (deg < 135) return 'down';
    if (deg < 225) return 'left';
    return 'up';
}

/** 节点尺度中位数 → Houdini 间距向量 (1.4, 0.7) */
function nodeUnitOf(nodes: readonly HoudiniLayoutNode[], opts: HoudiniLayoutOpts): V2 {
    if (opts.unit) return v2(1.4 * opts.unit, 0.7 * opts.unit);
    const widths = nodes.map((n) => n.width).filter((w) => w > 0).sort((a, b) => a - b);
    const median = widths.length ? widths[Math.floor(widths.length / 2)] : 140;
    const unit = Math.min(240, Math.max(80, median));
    return v2(1.4 * unit, 0.7 * unit);
}

class LayoutTree {
    itempositions = new Map<string, number[] | V2>();
    branchwidths = new Map<number, number>([[0, 0]]);
    branchdepths = new Map<number, number>([[0, 0]]);
    branchdistances = new Map<number, number>([[0, 0]]);
    parentbranch = [0];
    nextitembranch = [0];
    newbranchdepth = [0];
    newbranchdistance = [0];
    root: string | null = null;
    branchmax = new Map<number, string>();
    branchtips = new Map<number, string>();
    branchwidthtotal = 0;
    treeoffset: V2 = v2(0, 0);

    constructor(private spacing: V2, private branchdir: V2, private spacingdir: V2, private sizeOf: (id: string) => { x: number; y: number }) {}

    pushBranch() {
        const b = this.nextitembranch[this.nextitembranch.length - 1];
        this.parentbranch.push(b);
        this.nextitembranch.push(b);
        this.newbranchdepth.push(this.branchdepths.get(b) || 0);
        this.newbranchdistance.push(this.branchdistances.get(b) || 0);
    }
    popBranch() {
        this.parentbranch.pop(); this.nextitembranch.pop();
        this.newbranchdepth.pop(); this.newbranchdistance.pop();
    }
    updateBranchDepths() {
        const maxdepth = Math.max(...this.branchdepths.values());
        const maxdistance = Math.max(...this.branchdistances.values());
        for (const b of this.branchdepths.keys()) this.branchdepths.set(b, maxdepth);
        for (const b of this.branchdistances.keys()) this.branchdistances.set(b, maxdistance);
    }
    advanceToNextBranch() {
        this.nextitembranch[this.nextitembranch.length - 1] = Math.max(...this.branchdepths.keys()) + 1;
    }
    addExistingItemToBranch(item: string) {
        if (this.itempositions.has(item)) this.branchtips.set(this.nextitembranch[this.nextitembranch.length - 1], item);
    }
    addItemToBranch(item: string) {
        const parentbranch = this.parentbranch[this.parentbranch.length - 1];
        const branch = this.nextitembranch[this.nextitembranch.length - 1];
        if (branch === 0 && this.root === null) this.root = item;
        this.branchtips.set(branch, item);
        this.branchmax.set(branch, item);
        const nd = this.newbranchdepth[this.newbranchdepth.length - 1];
        const ndist = this.newbranchdistance[this.newbranchdistance.length - 1];
        if (!this.branchwidths.has(branch)) this.branchwidths.set(branch, 0);
        if (!this.branchdepths.has(branch) || (this.branchdepths.get(parentbranch) || 0) > (this.branchdepths.get(branch) || 0)) {
            this.branchdepths.set(branch, nd);
            this.branchdistances.set(branch, ndist);
        }
        this.itempositions.set(item, [branch, this.branchdepths.get(branch) || 0, this.branchdistances.get(branch) || 0]);
        const s = this.sizeOf(item);
        this.branchdepths.set(branch, (this.branchdepths.get(branch) || 0) + 1);
        this.branchdistances.set(branch, (this.branchdistances.get(branch) || 0) + Math.abs(dot(s, this.spacingdir)));
        this.branchwidths.set(branch, Math.max(this.branchwidths.get(branch) || 0, Math.abs(dot(s, this.branchdir))));
    }
    getNextItemOffset(item: string): V2 {
        const s = this.sizeOf(item);
        const spacing = dot(add(this.spacing, s), this.spacingdir);
        return add(this.getItemOffset(item), mul(this.spacingdir, Math.abs(spacing)));
    }
    getItemOffset(item: string): V2 {
        const pos = this.itempositions.get(item);
        if (!pos) return v2(0, 0);
        let offset: V2;
        if (Array.isArray(pos)) {
            const [branch, depth, distance] = pos;
            const branching = Math.abs(dot(this.spacing, this.branchdir));
            const spacing = Math.abs(dot(this.spacing, this.spacingdir));
            offset = add(mul(this.branchdir, branching * branch), v2(0, 0));
            let bw = 0;
            for (const [k, w] of this.branchwidths) if (k < branch) bw += w;
            offset = add(offset, mul(this.branchdir, bw));
            offset = add(offset, mul(this.spacingdir, spacing * depth + distance));
        } else offset = pos;
        if (item !== this.root) offset = sub(offset, mul(this.branchdir, this.branchwidthtotal * 0.5));
        return offset;
    }
    completeLayout() {
        const branchtips = new Map<string, number[]>();
        for (const [branch, item] of [...this.branchtips].sort((a, b) => a[0] - b[0])) {
            if (!this.branchmax.has(branch)) continue;
            branchtips.set(item, [...(branchtips.get(item) || []), branch]);
        }
        for (const [item, branches] of branchtips) {
            if (branches.length <= 1) continue;
            let offset = this.getItemOffset(item);
            let spacing = Math.abs(dot(offset, this.spacingdir));
            let branching = Math.abs(dot(offset, this.branchdir));
            for (const branch of branches) {
                const branchend = this.branchmax.get(branch);
                if (branchend === item || !branchend) continue;
                const next = this.getNextItemOffset(branchend);
                spacing = Math.max(spacing, Math.abs(dot(next, this.spacingdir)));
                branching += Math.abs(dot(next, this.branchdir));
            }
            this.itempositions.set(item, add(mul(this.spacingdir, spacing), mul(this.branchdir, branching / branches.length)));
        }
        let total = 0;
        for (const w of this.branchwidths.values()) total += w;
        total += (this.branchwidths.size - 1) * Math.abs(dot(this.spacing, this.branchdir));
        total -= this.branchwidths.get(0) || 0;
        this.branchwidthtotal = total;
        let maxspacing = 0;
        for (const item of this.branchtips.values()) {
            maxspacing = Math.max(maxspacing, Math.abs(dot(this.getNextItemOffset(item), this.spacingdir)));
        }
        this.treeoffset = mul(this.spacingdir, maxspacing);
    }
}

class LayoutInfo {
    trees: LayoutTree[] = [];
    itemtreemap = new Map<string, number>();
    constructor(private spacing: V2, private branchdir: V2, private spacingdir: V2, private sizeOf: (id: string) => { x: number; y: number }) {}
    addTree(item: string): boolean {
        if (this.itemtreemap.has(item)) return false;
        this.trees.push(new LayoutTree(this.spacing, this.branchdir, this.spacingdir, this.sizeOf));
        this.addItemToTree(item);
        return true;
    }
    addItemToTree(item: string): boolean {
        if (this.itemtreemap.has(item)) { this.trees[this.trees.length - 1].addExistingItemToBranch(item); return false; }
        this.itemtreemap.set(item, this.trees.length - 1);
        this.trees[this.trees.length - 1].addItemToBranch(item);
        return true;
    }
    completeLayout() { for (const t of this.trees) t.completeLayout(); }
    pushBranch() { this.trees[this.trees.length - 1].pushBranch(); }
    popBranch() { this.trees[this.trees.length - 1].popBranch(); }
    updateBranchDepths() { this.trees[this.trees.length - 1].updateBranchDepths(); }
    advanceToNextBranch() { this.trees[this.trees.length - 1].advanceToNextBranch(); }
    getItemOffset(item: string): V2 {
        const idx = this.itemtreemap.get(item);
        if (idx === undefined) return v2(0, 0);
        let treeoffset = v2(0, 0);
        for (let i = 0; i < idx; i++) treeoffset = add(treeoffset, this.trees[i].treeoffset);
        return add(this.trees[idx].getItemOffset(item), treeoffset);
    }
}

function inputsOf(id: string, edges: readonly HoudiniLayoutEdge[]): string[] {
    return edges.filter((e) => e.target === id).map((e) => e.source);
}
function outputsOf(id: string, edges: readonly HoudiniLayoutEdge[]): string[] {
    return edges.filter((e) => e.source === id).map((e) => e.target);
}

function compareByOutputs(a: string, b: string, edges: readonly HoudiniLayoutEdge[]): number {
    const reach = (from: string, target: string, seen = new Set<string>()): boolean => {
        for (const n of outputsOf(from, edges)) {
            if (n === target) return true;
            if (!seen.has(n)) { seen.add(n); if (reach(n, target, seen)) return true; }
        }
        return false;
    };
    if (reach(a, b)) return -1;
    if (reach(b, a)) return 1;
    return 0;
}

function collectRecursive(seed: string, dir: 'inputs' | 'outputs', edges: readonly HoudiniLayoutEdge[]): string[] {
    const fn = dir === 'inputs' ? inputsOf : outputsOf;
    const out: string[] = [];
    const seen = new Set<string>([seed]);
    const walk = (id: string) => {
        for (const n of fn(id, edges)) {
            if (seen.has(n)) continue;
            seen.add(n); out.push(n); walk(n);
        }
    };
    walk(seed);
    return out;
}

/**
 * Houdini A 划方向 mini-layout（align.alignConnected + alignItems）。
 * 只返回参与节点的 { id → position }，其余节点不动。
 */
export function houdiniAlignConnected(
    allNodes: readonly HoudiniLayoutNode[],
    edges: readonly HoudiniLayoutEdge[],
    selectedIds: readonly string[],
    direction: HoudiniSwipeDir,
    opts: HoudiniLayoutOpts = {},
): Record<string, { x: number; y: number }> {
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const spacing = nodeUnitOf(allNodes.filter((n) => selectedIds.includes(n.id)), opts);
    const { spacingdir, branchdir, followinputs } = axesOf(direction);
    const sizeOf = (id: string) => {
        const n = byId.get(id);
        return n ? { x: n.width, y: n.height } : { x: 0, y: 0 };
    };

    let items = selectedIds.filter((id) => byId.has(id));
    const seedId = opts.anchorId || selectedIds[0];
    // 只选中一个节点 ⇒ 按方向取它全部上游或下游（原版 alignItems:330-351）
    if (items.length <= 1 && seedId) {
        items = [seedId, ...collectRecursive(seedId, followinputs ? 'inputs' : 'outputs', edges)];
    }
    const order = new Map(allNodes.map((n, i) => [n.id, i]));
    // 拓扑深度（源/汇起算）+ 沿堆叠方向的当前坐标 + 建图序：
    // 排序方向与 LayoutInfo 的 treeoffset 累加方向一致 ⇒ 二次排布幂等，不洗牌。
    const depthCache = new Map<string, number>();
    const depthOfVisit = (id: string, seen: Set<string>): number => {
        if (depthCache.has(id)) return depthCache.get(id)!;
        if (seen.has(id)) return 0;
        seen.add(id);
        const prev = followinputs ? outputsOf(id, edges) : inputsOf(id, edges);
        let d = 0;
        for (const p of prev) if (items.includes(p)) d = Math.max(d, depthOfVisit(p, seen));
        seen.delete(id);
        depthCache.set(id, d + 1);
        return d + 1;
    };
    const stackAxis = direction === 'up' || direction === 'down' ? 'y' : 'x';
    const stackSign = direction === 'down' || direction === 'right' ? 1 : -1;
    items.sort((a, b) => {
        const da = depthOfVisit(a, new Set()), db = depthOfVisit(b, new Set());
        if (da !== db) return da - db;
        const pa = byId.get(a)!.position[stackAxis], pb = byId.get(b)!.position[stackAxis];
        if (pa !== pb) return (pa - pb) * stackSign;
        return (order.get(a) ?? 0) - (order.get(b) ?? 0);
    });
    const anchorId = opts.anchorId || items[0];
    const anchorNode = anchorId ? byId.get(anchorId) : undefined;
    const startCorner = opts.anchor
        ? opts.anchor
        : (anchorNode ? alignCornerOf(rectOf(anchorNode), direction) : v2(0, 0));

    const itemset = new Set(items);
    const info = new LayoutInfo(spacing, branchdir, spacingdir, sizeOf);
    const assignConnected = (item: string) => {
        let connected = followinputs ? inputsOf(item, edges) : outputsOf(item, edges);
        if (!followinputs) connected = [...connected].sort((a, b) =>
            dot(byId.get(a)?.position || v2(0, 0), branchdir) - dot(byId.get(b)?.position || v2(0, 0), branchdir));
        info.pushBranch();
        for (const c of connected) {
            if (itemset.has(c) && info.addItemToTree(c)) {
                assignConnected(c);
                info.advanceToNextBranch();
            }
        }
        info.popBranch();
    };
    for (const item of items) {
        if (info.addTree(item)) {
            assignConnected(item);
            info.updateBranchDepths();
        }
    }
    info.completeLayout();

    const anchorOffset = (anchorNode && items.includes(anchorNode.id))
        ? mul(info.getItemOffset(anchorNode.id), -1) : v2(0, 0);
    const out: Record<string, { x: number; y: number }> = {};
    for (const item of items) {
        const n = byId.get(item)!;
        const offset = info.getItemOffset(item);
        const newCorner = add(add(startCorner, offset), anchorOffset);
        // 保持节点相对其 aligncorner 的偏移（原版 alignItems:377-380）
        const corner = alignCornerOf(rectOf(n), direction);
        const pos = add(newCorner, sub(n.position, corner));
        out[item] = { x: Math.round(pos.x), y: Math.round(pos.y) };
    }
    return out;
}

/** Houdini Shift+A 对齐（align.lineUpItems） */
export function houdiniLineUpSelected(
    allNodes: readonly HoudiniLayoutNode[],
    selectedIds: readonly string[],
    vertical: boolean,
    anchor?: { x: number; y: number } | null,
    anchorId?: string | null,
): Record<string, { x: number; y: number }> {
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const items = selectedIds.filter((id) => byId.has(id));
    if (!items.length) return {};
    const setaxis = vertical ? v2(1, 0) : v2(0, 1);
    const keepaxis = vertical ? v2(0, 1) : v2(1, 0);
    let alignpos: V2;
    if (anchor) alignpos = anchor;
    else {
        const target = (anchorId && items.includes(anchorId)) ? byId.get(anchorId)! : null;
        const ref = target || byId.get(items[0])!;
        alignpos = mul(setaxis, dot(setaxis, rectOf(ref).center));
    }
    const out: Record<string, { x: number; y: number }> = {};
    for (const id of items) {
        const n = byId.get(id)!;
        const r = rectOf(n);
        const pos = add(
            add(alignpos, mul(keepaxis, dot(keepaxis, n.position))),
            mul(setaxis, dot(setaxis, sub(n.position, r.center))),
        );
        out[id] = { x: Math.round(pos.x), y: Math.round(pos.y) };
    }
    return out;
}

/** Houdini Alt+A 均匀分布（align.distributeItems） */
export function houdiniDistributeSelected(
    allNodes: readonly HoudiniLayoutNode[],
    selectedIds: readonly string[],
    vertical: boolean,
): Record<string, { x: number; y: number }> {
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    let rects = selectedIds.filter((id) => byId.has(id)).map((id) => ({ id, rect: rectOf(byId.get(id)!) }));
    if (rects.length <= 2) return {};
    const setaxis = vertical ? v2(0, 1) : v2(1, 0);
    const keepaxis = vertical ? v2(1, 0) : v2(0, 1);
    rects = rects.sort((a, b) => dot(setaxis, a.rect.center) - dot(setaxis, b.rect.center));
    const minpos = rects[0].rect.center;
    const maxpos = rects[rects.length - 1].rect.center;
    const delta = mul(sub(maxpos, minpos), 1 / (rects.length - 1));
    const out: Record<string, { x: number; y: number }> = {};
    rects.slice(1, -1).forEach(({ id, rect }, i) => {
        const n = byId.get(id)!;
        const pos = add(
            add(mul(setaxis, dot(setaxis, add(minpos, mul(delta, i + 1)))), mul(keepaxis, dot(keepaxis, n.position))),
            mul(setaxis, dot(setaxis, sub(n.position, rect.center))),
        );
        out[id] = { x: Math.round(pos.x), y: Math.round(pos.y) };
    });
    return out;
}
