/* ─────────────────────────────────────────────────────────────────────────
 * vendor/kb-frontmatter.mjs —— 原版判据库的转译产物（禁手改）
 * 来源：F:\临时\openaziya\src\lib\kb-frontmatter.ts
 * 原文 sha256(前16)：45ca16d192189bb0 · 原文 474 行
 * 生成：node scripts/vendor-orig.mjs（TypeScript 编译器 API 擦类型，逻辑零改动）
 * ───────────────────────────────────────────────────────────────────────── */
/**
 * kb-frontmatter.ts —— 文档头部属性的**唯一**解析与序列化（零依赖叶子，浏览器安全）。
 * 存在理由：收成一处之前有两份读者对同一份文件说不同的话（一份只认 key 后跟 JSON、遇真 YAML 块列表整格丢掉，
 * 另一份认块数组却不认单引号串也不剥 BOM）⇒ 判据不许有第二份。读：两种方言都吃（JSON 本就是 YAML flow 的子集）；
 * 写：标准 YAML = Obsidian 形状（标量不加引号、数组用块列表）；改：spliceFrontmatter 只动改动那几行，
 * 注释、空行、键序与未变的值逐字留着（这些文件同时开在 Obsidian 里，改个标题不该把排版全洗掉）。
 * 正确性判据不是「看着像 YAML」，而是这条可执行性质：parse → stringify → parse 与原 parse 深度相等；
 * 属性一个字都不许在换形状时丢掉 ⇒ **刻意不剥行尾注释**（按 YAML 那算注释，但剥了会吃掉用户写下的字）。
 * ⚠ 不支持的必须写出来、不许静默降级：二层以上嵌套、锚点与别名、多文档、显式标签、带引号或含冒号的键名
 * —— 一律「读不出的行跳过」，不猜内容。支持：标量各形、flow 与块序列、一层块映射与 flow 映射、块标量 | 与 >。
 */
const BOM = '\uFEFF';
/**
 * 补「缺开头围栏」的 frontmatter。
 *
 * 病：有些外部文件第一行**就是 YAML 键**（`type: entity`），闭合线 `---` 在后面才有 ——
 * 开头那一道围栏漏了。这类文件在 splitFrontmatter 眼里「没有 frontmatter」⇒ 整块属性
 * （title/tags/related/source）被当成正文丢掉。实测 Soara1 的 wiki/entities 里 **20/183 篇**
 * 是这个形状 ⇒ 标签与关联同时消失 ⇒ 归类命中率被这批文件拖垮，而流程**一声不吭**。
 *
 * 只在形状无歧义时补：首行的键名要在常见属性名白名单里，且闭合线之前的每一行都得像 YAML。
 * 认不准就不补 —— 猜错一次就是给一份文档安上不属于它的属性，比丢掉更糟。
 */
const FM_KEY_ALLOW = new Set([
    'title', 'type', 'tags', 'related', 'aliases', 'category', 'domain', 'status',
    'source', 'sources', 'created', 'updated', 'area', 'topic', 'weight', 'importance',
    'score', 'version', 'author', 'authors', 'cover', 'url', 'links', 'hierarchy',
    'compile_date', 'source_type', 'source_date', 'quality_score', 'value',
]);
const FM_KEY_LINE = /^([A-Za-z_][A-Za-z0-9_]*)[ \t]*:(.*)$/;
const FM_ITEM_LINE = /^[ \t]*-[ \t]+.*$/;
export function repairMissingOpeningFence(input) {
    const s = String(input ?? '');
    if (!s.trim())
        return s;
    const lines = eolLines(s);
    const first = (lines[0] || '').replace(/^﻿/, '');
    if (first.trim() === '---')
        return s; // 围栏本来就在
    const key = FM_KEY_LINE.exec(first);
    if (!key || !FM_KEY_ALLOW.has(key[1]))
        return s;
    let close = -1;
    for (let i = 1; i < lines.length && i <= 40; i++) {
        const t = lines[i].trim();
        if (t === '---' || t === '...') {
            close = i;
            break;
        }
    }
    if (close < 0)
        return s;
    for (let i = 0; i < close; i++) {
        const l = lines[i];
        if (!FM_KEY_LINE.test(l) && !FM_ITEM_LINE.test(l))
            return s; // 中间有不像 YAML 的行 ⇒ 认不准
    }
    return ['---', ...lines].join('\n');
}
/** 行尾与 BOM 的归一只在这一个函数里做：调用方不再各写一遍 replace（同一事实一处定义）。
 *  为什么必须归一：实测 `data/knowledge/alpha-mining-experience.md` 全篇 CRLF（写入者是外部
 *  编辑器），旧写法 `raw.startsWith('---\n')` 整块 frontmatter 落空 ⇒ owner 一丢，那篇就在
 *  默认视图里隐形（§1.6「界面上说的必须是真的」）。 */
function eolLines(text) {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}
export function splitFrontmatter(input) {
    const raw = String(input ?? '');
    const noBom = raw.startsWith(BOM) ? raw.slice(1) : raw;
    const lines = eolLines(noBom);
    const none = {
        meta: {}, body: lines.join('\n'), hadFrontmatter: false, unclosed: false,
        rawText: noBom, rawFrontmatter: '', bodyStartLine: 0, headEndLine: -1,
    };
    if ((lines[0] || '').trim() !== '---')
        return none;
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
        const t = lines[i].trim();
        if (t === '---' || t === '...') {
            end = i;
            break;
        }
    }
    // 开头线在但闭合线找不到：整篇当正文（不能猜半截 YAML），正文仍从第 0 行算
    if (end === -1)
        return { ...none, unclosed: true };
    const rest = lines.slice(end + 1);
    // 闭合线之后那个空行是「分隔」，不算正文（与旧 parseKbDoc 的 replace(/^\n/, '') 同语义）
    return {
        meta: parseFmLines(lines.slice(1, end)),
        body: (rest[0] === '' ? rest.slice(1) : rest).join('\n'),
        hadFrontmatter: true,
        unclosed: false,
        rawText: noBom,
        rawFrontmatter: lines.slice(0, end + 1).join('\n'),
        // 与上面 body 同一把尺子：吃掉分隔空行的时候，正文起点也跟着往后走一行
        bodyStartLine: end + 1 + (rest[0] === '' ? 1 : 0),
        // 闭合线自己那一行（头区块的最后一行）
        headEndLine: end,
    };
}
// ─── 解析 ────────────────────────────────────────────────────────────────
const KEY_LINE = /^([ \t]*)([^:#\s][^:]*):(?:[ \t]+(.*))?$/;
const LIST_ITEM = /^([ \t]*)-[ \t]+(.*)$/;
const LIST_BARE = /^([ \t]*)-[ \t]*$/;
const BLOCK_SCALAR = /^[|>][+-]?\d*$/;
function indentOf(line) {
    return /^[ \t]*/.exec(line)[0].length;
}
function fmEntries(lines) {
    const out = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim() || line.trim().startsWith('#')) {
            i++;
            continue;
        }
        const m = KEY_LINE.exec(line);
        if (!m) {
            i++;
            continue;
        } // 读不出的形状（含带引号的键、多文档分隔）：跳过这一行，不猜
        const key = m[2].trim();
        const base = m[1].length;
        const inline = (m[3] || '').trim();
        const start = i;
        i++;
        // 更深缩进的那些行属于这个键：块序列 / 块映射 / 块标量 / 裸串续行。
        // 特例：`key:` 空值后面**与键同缩进**的 `- 项` 也算它的块 —— YAML 明文允许零缩进序列，
        // 而 Obsidian 手写与导出就是这个形状；只认更深缩进会把整表丢掉（我第一版就是这么漏的）。
        const block = [];
        while (i < lines.length && lines[i].trim()) {
            const ind = indentOf(lines[i]);
            const sameIndentListItem = !inline && ind === base && (LIST_ITEM.test(lines[i]) || LIST_BARE.test(lines[i]));
            if (ind <= base && !sameIndentListItem)
                break;
            block.push(lines[i]);
            i++;
        }
        out.push({ key, indent: base, start, end: i, inline, block });
    }
    return out;
}
function parseFmLines(lines) {
    const meta = {};
    for (const e of fmEntries(lines)) {
        if (e.key)
            meta[e.key] = resolveValue(e.inline, e.block); // 同名重复键：后写的赢（与原先逐行覆盖同语义）
    }
    return meta;
}
function resolveValue(inline, block) {
    if (inline && BLOCK_SCALAR.test(inline))
        return blockScalar(inline, block);
    if (block.length && inline) {
        // 有值又有更深缩进行 = YAML 的裸串跨行续写（折叠成一个串），不是另一个结构
        const joined = [inline, ...block.map((l) => l.trim())].join(' ');
        return parseScalar(joined);
    }
    if (inline)
        return parseScalar(inline);
    if (!block.length)
        return null; // `key:` 后面什么都没有 = YAML 的 null（不冒充空串，也不冒充空表）
    if (LIST_ITEM.test(block[0]) || LIST_BARE.test(block[0]))
        return blockSequence(block);
    const pairs = block.map((l) => KEY_LINE.exec(l));
    if (pairs.every((p) => !!p)) {
        const out = {};
        for (const p of pairs)
            out[p[2].trim()] = parseScalar((p[3] || '').trim());
        return out;
    }
    return null; // 缩进块里既有 `- ` 又有别的形状：读不出，整格 null（不硬凑一个数组）
}
function blockScalar(head, block) {
    const fold = head[0] === '>';
    const chomp = /[+-]/.exec(head)?.[0] || '';
    const texts = (() => {
        const min = block.length ? Math.min(...block.filter((l) => l.trim()).map((l) => indentOf(l))) : 0;
        return block.map((l) => (l.trim() ? l.slice(Math.min(min, indentOf(l))) : ''));
    })();
    let out = texts.join('\n');
    if (fold)
        out = out.replace(/\n{2,}/g, '\u0000').replace(/\n/g, ' ').replace(/\u0000/g, '\n');
    if (chomp !== '-')
        out = out.replace(/\n+$/, '') + (fold ? '' : '\n');
    else
        out = out.replace(/\n+$/, '');
    return out;
}
function blockSequence(block) {
    const out = [];
    for (const line of block) {
        if (LIST_BARE.test(line)) {
            out.push(null);
            continue;
        }
        const m = LIST_ITEM.exec(line);
        if (!m)
            continue;
        const val = m[2].trim();
        // `- k: v` = 一个对象条目（Obsidian 不这么写，手写的 YAML 会）；裸 URL 不算（键段含冒号后无空格 ⇒ 不匹配）
        const km = KEY_LINE.exec(val);
        if (km && !/^[[{]/.test(val))
            out.push({ [km[2].trim()]: parseScalar((km[3] || '').trim()) });
        else
            out.push(parseScalar(val));
    }
    return out;
}
function parseScalar(v) {
    const s = String(v ?? '').trim();
    if (!s)
        return null;
    if (s === 'null' || s === '~' || s === 'Null' || s === 'NULL')
        return null;
    if (s === 'true' || s === 'True' || s === 'TRUE')
        return true;
    if (s === 'false' || s === 'False' || s === 'FALSE')
        return false;
    if (s.startsWith('"'))
        return undouble(s);
    if (s.startsWith("'"))
        return unsingle(s);
    if (s.startsWith('['))
        return flowSequence(s);
    if (s.startsWith('{'))
        return flowMapping(s);
    if (/^-?(?:0|[1-9]\d*)$/.test(s))
        return Number(s);
    if (/^-?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/.test(s))
        return Number(s);
    return s;
}
/** 双引号串优先走 JSON.parse（本仓历史方言全部是这一形，转义语义逐字兼容）；
 *  解析不了就退化成剥两端引号 —— 猜不出转义时至少把字留着。 */
function undouble(s) {
    if (s.length >= 2 && s.endsWith('"')) {
        try {
            return JSON.parse(s);
        }
        catch {
            return s.slice(1, -1);
        }
    }
    return s.slice(1);
}
/** 单引号串：YAML 的转义只有 `''`；没有闭合引号就只吃掉开头那个（跨行串读不全，如实降级） */
function unsingle(s) {
    if (s.length >= 2 && s.endsWith("'") && !s.endsWith("''"))
        return s.slice(1, -1).replace(/''/g, "'");
    return s.slice(1).replace(/''/g, "'");
}
/** 按深度与引号切顶层逗号 —— 不能用字符类正则糊：`["a,b", "c"]` 切在引号里就断了
 *  （本仓在算子实参那一处为同一件事付过学费）。 */
function splitTopLevel(s) {
    const out = [];
    let depth = 0;
    let quote = '';
    let cur = '';
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (quote) {
            cur += ch;
            if (ch === quote)
                quote = '';
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            cur += ch;
            continue;
        }
        if (ch === '[' || ch === '{') {
            depth++;
            cur += ch;
            continue;
        }
        if (ch === ']' || ch === '}') {
            depth--;
            cur += ch;
            continue;
        }
        if (ch === ',' && depth === 0) {
            out.push(cur);
            cur = '';
            continue;
        }
        cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim()).filter((x) => x !== '');
}
function flowSequence(s) {
    const inner = s.replace(/^\[/, '').replace(/\][ \t]*$/, '');
    if (!inner.trim())
        return [];
    return splitTopLevel(inner).map((x) => parseScalar(x));
}
/** flow 映射：按顶层逗号切 `k: v`（JSON 形状 `{"x": 1}` 与手写 `{x: 1}` 都走这一条，
 *  所以这里没有「先当 JSON 试一次、失败再退」的异常路径 —— 空 catch 会被卫生闸记成一笔静默账）。
 *  切不出 `k: v` 就把**原文当字符串留着**：读不出结构不是丢文本的理由。 */
function flowMapping(s) {
    const inner = s.replace(/^\{/, '').replace(/\}[ \t]*$/, '');
    if (!inner.trim())
        return {};
    const out = {};
    for (const part of splitTopLevel(inner)) {
        const i = part.indexOf(':');
        if (i <= 0)
            return s;
        const k = parseScalar(part.slice(0, i).trim());
        out[String(k)] = parseScalar(part.slice(i + 1).trim());
    }
    return out;
}
// ─── 序列化 ──────────────────────────────────────────────────────────────
/** 安全判据：这个串**裸着写出去还能读回同一个串**吗？认不准就加引号 ——
 *  加引号永远安全，猜错方向则是把用户的值改写成另一种类型（数字 / 布尔 / null）。 */
function plainOk(s) {
    if (!s)
        return false;
    if (s !== s.trim())
        return false;
    if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(s))
        return false;
    if (/:\s/.test(s) || s.endsWith(':'))
        return false;
    if (/\s#/.test(s))
        return false;
    if (/[\n\r\t\u0000-\u001f]/.test(s))
        return false;
    const back = parseScalar(s);
    return typeof back === 'string' && back === s;
}
function scalarOut(v) {
    if (v === null || v === undefined)
        return 'null';
    if (typeof v === 'number')
        return Number.isFinite(v) ? String(v) : 'null';
    if (typeof v === 'boolean')
        return v ? 'true' : 'false';
    const s = String(v);
    return plainOk(s) ? s : JSON.stringify(s);
}
/** 数组里的数组 / 数组里的对象：那一格退回 flow 写法（块列表套块列表要再定义一层缩进规则，
 *  而本仓的盘上数据里根本没有这种形状 —— 不发明没人用的形状） */
function inlineOut(v) {
    if (Array.isArray(v))
        return v.length ? `[${v.map(inlineOut).join(', ')}]` : '[]';
    if (v && typeof v === 'object') {
        const parts = Object.entries(v).filter(([, x]) => x !== undefined)
            .map(([k, x]) => `${keyOut(k)}: ${inlineOut(x)}`);
        return parts.length ? `{${parts.join(', ')}}` : '{}';
    }
    return scalarOut(v);
}
function keyOut(k) {
    const s = String(k);
    return plainOk(s) ? s : JSON.stringify(s);
}
/** 一个键写成行（数组 = Obsidian 那种缩进列表；嵌套的形状退回 flow 写法）。
 *  `stringifyFrontmatter` 与 `spliceFrontmatter` 共读这一份 ⇒ 「这一格写出去长什么样」只有一处定义。 */
function keyLines(k, v) {
    const key = keyOut(k);
    if (Array.isArray(v)) {
        if (v.length && v.every((x) => x === null || typeof x !== 'object')) {
            return [`${key}:`, ...v.map((x) => `  - ${scalarOut(x)}`)];
        }
        return [`${key}: ${inlineOut(v)}`];
    }
    if (v && typeof v === 'object') {
        const entries = Object.entries(v).filter(([, x]) => x !== undefined);
        if (entries.length)
            return [`${key}:`, ...entries.map(([k2, x2]) => `  ${keyOut(k2)}: ${inlineOut(x2)}`)];
    }
    return [`${key}: ${inlineOut(v)}`];
}
/** 属性对象 → 标准 YAML 块（**不含**两条 `---` 线；标量数组写成 Obsidian 那种缩进列表） */
export function stringifyFrontmatter(meta) {
    const lines = [];
    for (const [k, v] of Object.entries(meta || {})) {
        if (v === undefined)
            continue;
        lines.push(...keyLines(k, v));
    }
    return lines.join('\n');
}
/** 值的「有没有变」按解析结果比，不按字面比：`tags: ["a","b"]` 与 `tags:\n  - a\n  - b` 是同一个值，
 *  那就**不重写这一行**。这一格的目标是「没改的行不许动」，所以宁可少改一行。 */
function sameValue(a, b) {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
/**
 * 在**已有原文**上只改写头部里改动的那几行：注释、空行、键序、没动的值全部原样留着。
 * 为什么不整份重排（serializeKbDoc）：这些 `.md` 同时开在 Obsidian 里，人手写的头部带注释与
 * 分组（`# ── 检索 ──` 分隔行、空行、tags 上方的说明）—— 整份重排 = 改个标题就把她的排版全洗掉，
 * 且没有一处会说这件事（§1.6 另一面：界面说保存了你写的那份，盘上落的是另一种形状）。
 * 与 `lib/kb-base.ts:patchBaseViewYaml` 同一条思路：改一处就只重写那一处。
 * 交回 `null` = 原文没有可信头块（没开头线或有开头线没闭合）—— 那是「读不出」不是「没得改」，
 * 调用方必须退回整份重排（半截 YAML 猜不得，同判据见 splitFrontmatter 注释）。
 */
export function spliceFrontmatter(original, changes, opts = {}) {
    const s = splitFrontmatter(original);
    if (!s.hadFrontmatter)
        return null;
    const lines = eolLines(s.rawText);
    const close = s.headEndLine;
    // 头块里的键（行号整体往后挪一位：entries 是在 slice(1, close) 上算的）
    const head = fmEntries(lines.slice(1, close)).map((e) => ({ ...e, start: e.start + 1, end: e.end + 1 }));
    // 改名在这一格里的形状：头块那一行按新名重写，而 changes 交回来的表只有**新名**那一格
    //（旧名自然不在表里 ⇒ 按 removals 的通例它会被算成「删掉的属性」——那是错的，它是搬了个名字，
    // 不是消失了。所以改名来源从 drop 里摘出去，并在原位重写。）
    const renameOf = opts.renames || {};
    const renaming = new Set(Object.keys(renameOf).filter((k) => renameOf[k] && k !== renameOf[k]));
    const drop = new Set((opts.removals || []).filter((k) => !renaming.has(k) && !(k in changes && changes[k] !== undefined)));
    // 顶层键可能重复（YAML 后写的赢，解析也就是按后写的赢）。要改就改**最后那一处**，
    // 前面那些行原样留着 —— 既不改变解析结果，也不多删别人的行。
    const effective = new Map();
    for (const e of head) {
        if (e.indent !== 0 || !e.key)
            continue;
        effective.set(e.key, e.start);
    }
    const written = new Set();
    const out = [];
    let i = 0;
    while (i < close) {
        const e = head.find((x) => x.start === i && x.indent === 0 && x.key);
        if (!e) {
            out.push(lines[i]);
            i++;
            continue;
        }
        if (drop.has(e.key)) {
            i = e.end;
            continue;
        }
        const isEffective = effective.get(e.key) === i;
        const target = renaming.has(e.key) && isEffective ? renameOf[e.key] : e.key;
        // 值有三个来源：新名那一格（改名后界面上要落的值）、旧名那一格（只改值不改名）、
        // 头块里现在这一格（只改名而不给值 ⇒ 值原样搬过去）
        const nextValue = target === e.key
            ? changes[e.key]
            : (changes[renameOf[e.key]] !== undefined ? changes[renameOf[e.key]] : resolveValue(e.inline, e.block));
        const rewrite = isEffective && (target !== e.key || nextValue !== undefined);
        if (rewrite && target !== e.key) {
            written.add(e.key);
            written.add(target);
            out.push(...keyLines(target, nextValue));
            i = e.end;
            continue;
        }
        if (rewrite) {
            written.add(e.key);
            const cur = resolveValue(e.inline, e.block);
            out.push(...(sameValue(cur, nextValue) ? lines.slice(i, e.end) : keyLines(e.key, nextValue)));
            i = e.end;
            continue;
        }
        out.push(...lines.slice(i, e.end));
        i = e.end;
    }
    // 新键加在闭合线之前（Obsidian 加属性就是这个位置；追加到头块中间会把注释与空行的分组打乱）
    const added = [];
    for (const [k, v] of Object.entries(changes)) {
        if (v === undefined || written.has(k) || drop.has(k))
            continue;
        if (effective.has(k))
            continue;
        added.push(...keyLines(k, v));
    }
    const tailFrom = s.bodyStartLine;
    const separator = lines.slice(close, tailFrom); // 闭合线本身 + 那一条分隔空行（没有就为空）
    const tail = opts.body !== undefined && opts.body !== s.body ? eolLines(opts.body) : lines.slice(tailFrom);
    // BOM 保住：splitFrontmatter 为了「一份读法」把 BOM 剥掉了，而保形改写的承诺是
    // 「没让你动的那几行逐字不动」—— 首字节也在这一条里（取原文首字符，不写 \uFEFF 字面量：
    // 那在源码里是个看不见的字符，而看不见的那个形状正是这类 bug 的老家）
    const src = String(original ?? '');
    const bom = src.charCodeAt(0) === 0xfeff ? src[0] : '';
    return bom + [...out, ...added, ...separator, ...tail].join('\n');
}
