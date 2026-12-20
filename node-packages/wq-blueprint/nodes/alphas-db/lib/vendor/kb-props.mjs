/* ─────────────────────────────────────────────────────────────────────────
 * vendor/kb-props.mjs —— 原版判据库的转译产物（禁手改）
 * 来源：F:\临时\openaziya\src\lib\kb-props.ts
 * 原文 sha256(前16)：411055d2b1595b82 · 原文 448 行
 * 生成：node scripts/vendor-orig.mjs（TypeScript 编译器 API 擦类型，逻辑零改动）
 * ───────────────────────────────────────────────────────────────────────── */
/**
 * kb-props.ts — 顶部 YAML 属性的类型与「改一格」判据（Obsidian 笔记属性语义，T-188 P3）。
 * 产物只有标准 YAML（key: 值 / 块列表 / true / 90 / 日期），无私有标记；读写仍走 lib/kb-frontmatter.ts 一份。
 * 三件事：① kindOf 按 Obsidian 从值推断（数组/真假/数字/ISO 日期/文本）；② convertValue 转不成就说转不成，
 * 不猜值顶上；③ editProp/addProp 只重写那一格所在行，注释、空行、键序、正文逐字保留。
 * 与后端 spliceFrontmatter 同一条判据（属性表改一格与编辑保存落同一份字）；档位在值上，不新增私有 schema。
 */
import { spliceFrontmatter, splitFrontmatter, stringifyFrontmatter } from './kb-frontmatter.mjs';
/** 菜单里的次序 = 参照物那一栏的次序 */
export const PROP_KINDS = ['text', 'list', 'number', 'checkbox', 'date', 'datetime', 'tags'];
/** 菜单上的中文名（Obsidian 中文界面同样这几档；这一份是唯一的显示名来源） */
export const PROP_KIND_LABEL = {
    text: '文本',
    list: '列表',
    number: '数字',
    checkbox: '复选框',
    date: '日期',
    datetime: '日期和时间',
    tags: '标签',
};
/** `2026-10-05` / `2026-10-05T09:30` / 带 Z 或 ±HH:mm 的都认（Obsidian 的日期档就是这个形状） */
const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
/** 只有**带时间**的那一种才算「日期和时间」（参照物把 date 与 datetime 分成两档） */
const hasTime = (s) => /\d{2}:\d{2}/.test(s);
/** 参照物按键名给默认类型的那两枚（Properties view：`tags` 与 `aliases` 默认是「标签」列表） */
const TAG_PROPS = ['tags', 'aliases'];
const yes = (value) => ({ ok: true, value });
const no = (why) => ({ ok: false, why });
/** 嵌套映射：Obsidian 的类型菜单里没有这一档，本仓也不为它发明一档（改它要走「编辑」） */
function isNestedValue(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
/** 这一格现在是哪一档（只由值推；不读任何私有标记） */
export function kindOf(value) {
    if (Array.isArray(value))
        return 'list';
    if (typeof value === 'boolean')
        return 'checkbox';
    if (typeof value === 'number')
        return Number.isFinite(value) ? 'number' : 'text';
    if (typeof value === 'string' && DATE_RE.test(value.trim())) {
        return hasTime(value.trim()) ? 'datetime' : 'date';
    }
    return 'text';
}
/**
 * 带键名的那一版 —— 参照物的默认类型是**按键**给的（`tags` 与 `aliases` 默认就是「标签」列表，
 * 时间戳键默认「日期和时间」），只看值会把这两档永远藏在「列表」下面（界面上点不到 = 没做）。
 * 值本身带嵌套时仍按值推（标签档吃不了对象）。
 */
export function kindOfProp(key, value) {
    const k = kindOf(value);
    if (k === 'list' && TAG_PROPS.includes(String(key ?? '').toLowerCase()))
        return 'tags';
    return k;
}
/**
 * 列表里**一项**该显示的字。
 * 现读参照物（`obsidian.asar` 属性渲染那一段）：认不出类型的值走
 *   `createSpan({cls:"metadata-property-value-item mod-unknown", text: JSON.stringify(n)})`，
 *   配套 CSS 把 `.metadata-property-value .mod-unknown` 的字色标成他的 warning 那一档
 *   （原文写的是 `--text-warning` 那个名字 —— 这里刻意不写成 `var(…)` 形状：
 *   R16 的令牌对账扫的是**消费**，注释里引一次参照物的令牌名就会被算成本仓的悬空消费，
 *   2026-10-16 提交闸就是这么拦下本笔的）
 * —— 他把嵌套结构**原样印出来并标成"未知类型"**，不是 `[object Object]`。
 * 后者是 JS 默认字符串化的漏，不是他的行为（本仓此前四处 `String(x)` 都吃在这一格上）。
 */
export function propItemText(x) {
    if (x === null || x === undefined)
        return '';
    if (typeof x === 'object')
        return JSON.stringify(x);
    return String(x);
}
/** 这一项是不是"嵌套结构"（Obsidian 的 mod-unknown 那一档：不给它标签胶囊的点击语义） */
export function isUnknownItem(x) {
    return !!x && typeof x === 'object';
}
/** 标签项的规范化（参照物那一档：# 是写法不是内容，嵌套/空白不算一项） */
export function normalizeTagItem(raw) {
    return String(raw ?? '').trim().replace(/^#+/, '').trim();
}
/**
 * 一串值 → 摆成胶囊的那几枚（数组按项拆；标量按逗号拆 —— Obsidian 的 tags/aliases 两种写法都吃）。
 * 从前这三是阅读器板上的局部函数，白板也要摆同一张属性表时就成了第二份判据（§0 硬规则 2）⇒ 搬进这一片叶。
 */
export function chipList(value) {
    if (Array.isArray(value))
        return value.map((x) => propItemText(x)).filter((x) => x !== '');
    const s = String(value ?? '').trim();
    if (!s)
        return [];
    return s.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
}
/**
 * 这一串里有没有「嵌套结构」那一项（Obsidian 的 `mod-unknown` 那一档）。
 * 有 ⇒ 它**不是标签**：那几枚胶囊的点击语义是「按标签筛库」，给一个 `{test:…}` 挂上
 * 「按标签 [object Object] 筛选」就是拿真控件摆假动作。所以这一档改成只读的一行字。
 */
export function chipUnknown(value) {
    return Array.isArray(value) && value.some((x) => isUnknownItem(x));
}
/** 标量 → 文本。null / 空串 各有一句自己的话（「没写」与「写了个空」在这一格里不是一回事） */
export function propText(value) {
    if (value === null || value === undefined)
        return '（写了键，没给值）';
    if (typeof value === 'boolean')
        return value ? '是' : '否';
    if (typeof value === 'number')
        return String(value);
    if (typeof value === 'object')
        return JSON.stringify(value);
    const s = String(value);
    return s.trim() ? s : '（空）';
}
/** 值 → 那一档的输入框里该摆的字（复选框不靠字，走真控件） */
export function valueToInput(value, kind) {
    if (value === null || value === undefined)
        return '';
    if (kind === 'list' || kind === 'tags')
        return (Array.isArray(value) ? value : [value]).map((x) => propItemText(x)).join(', ');
    if (kind === 'checkbox')
        return value ? 'true' : 'false';
    return String(value);
}
/**
 * 换档。**转不成 ⇒ 拒并说原因**，不猜一个值：
 * 把没写过的数/真假/日期当成用户的意思，比让他多点一次两下坏得多。
 */
export function convertValue(value, kind) {
    if (isNestedValue(value)) {
        return no('这一格是嵌套结构（映射）—— 属性类型菜单里没有这一档，要改请在「编辑」里直接改那几行');
    }
    if (kindOf(value) === kind)
        return yes(value);
    switch (kind) {
        case 'text': {
            // 列表转文本：每一项走 `propItemText`（嵌套结构 ⇒ JSON 原样），
            // 旧的 `String(x)` 会把对象写成 `[object Object]` —— 那是**落盘的灭值**，不只是显示难看。
            if (Array.isArray(value))
                return yes(value.map((x) => propItemText(x)).join(', '));
            if (value === null || value === undefined)
                return yes('');
            return yes(String(value));
        }
        case 'date': {
            const t = String(value ?? '').trim();
            if (!t)
                return no('这一格是空的 —— 日期档要一个 YYYY-MM-DD（可带时间），空着换过去会被读成「没写这一格」');
            if (!DATE_RE.test(t))
                return no(`这一格现在写的是「${t}」，不像日期 —— 期望 2026-10-05 或 2026-10-05T09:30 这种形状`);
            // 带时间的换成「日期」= 把时间那半截丢掉。参照物也是这么做的（他给的是同一个 Date 对象），
            // 所以我们照做，但**只在原值确实带时间时**才丢，不猜一个没写过的日期
            return yes(t.slice(0, 10));
        }
        case 'datetime': {
            const t = String(value ?? '').trim();
            if (!t)
                return no('这一格是空的 —— 日期和时间档要一个 YYYY-MM-DDTHH:mm，空着换过去会被读成「没写这一格」');
            if (!DATE_RE.test(t))
                return no(`这一格现在写的是「${t}」，不像日期和时间 —— 期望 2026-10-05T09:30 这种形状`);
            if (!hasTime(t))
                return no(`这一格只有日期没有时间（「${t}」）—— 换成「日期和时间」要我们凭空补一个 00:00，那个时间你没写过。请把时间一起写上`);
            return yes(t.replace(' ', 'T'));
        }
        case 'tags': {
            if (Array.isArray(value))
                return yes(value.map((x) => normalizeTagItem(propItemText(x))).filter((x) => x !== ''));
            if (value === null || value === undefined)
                return yes([]);
            const t = String(value).trim();
            return yes(t ? [normalizeTagItem(t)] : []);
        }
        case 'list': {
            if (value === null || value === undefined)
                return yes([]);
            if (Array.isArray(value))
                return yes(value);
            const s = String(value);
            return yes(s.trim() ? [s] : []);
        }
        case 'number': {
            if (typeof value === 'string') {
                const t = value.trim();
                const n = Number(t);
                if (!t || !Number.isFinite(n))
                    return no(`这一格现在写的是「${t || '空'}」，不是数 —— 转成数字会凭空摆一个 0 顶上。先把文本那一档改成一个数，再来换档`);
                return yes(n);
            }
            if (typeof value === 'boolean')
                return no('复选框换成数字要把「是/否」猜成 1/0 —— 这一档不由换档决定。先换成文本，再填你要的那个数');
            return no('这一格的形状换不成数字');
        }
        case 'checkbox': {
            if (typeof value === 'string') {
                const t = value.trim().toLowerCase();
                if (t === 'true' || t === 'false')
                    return yes(t === 'true');
                if (!t)
                    return yes(false);
                return no(`这一格现在写的是「${value}」，换成复选框只能猜成「是」—— 先把文本那一档写成 true / false，再来换档`);
            }
            if (Array.isArray(value))
                return no('列表换成复选框要把整串项丢掉 —— 这个决定该由人来下：先在列表里删到只剩一项，或改用文本');
            return no('这一格换不成是/否');
        }
    }
}
/**
 * 输入框里那串字 → 该档的值。文本/列表随便写（它们不存在"猜错类型"），
 * 数字/日期/复选框认不出就拒 ⇒ 界面把这句话贴出来，不静默改写成别的类型。
 */
export function parseKindInput(kind, text) {
    const raw = String(text ?? '');
    switch (kind) {
        case 'text':
            return yes(raw);
        case 'list':
            return yes(raw.split(/[,\n]/).map((x) => x.trim()).filter((x) => x !== ''));
        case 'checkbox': {
            const t = raw.trim().toLowerCase();
            if (t === 'true' || t === '1' || t === 'yes' || t === '是')
                return yes(true);
            if (t === 'false' || t === '0' || t === 'no' || t === '否' || !t)
                return yes(false);
            return no(`复选框那一格只认「勾 / 不勾」（写出去是 true / false），而现在是「${raw}」`);
        }
        case 'number': {
            const t = raw.trim();
            if (!t)
                return no('数字那一格要填一个数；要清空这格请用「删除属性」（留空会被写成空值，读回来是文本那一档）');
            const n = Number(t);
            if (!Number.isFinite(n))
                return no(`「${t}」不是一个数 —— 数字那一格只收数（如 90 / 1.58 / -2）。要写别的内容请先把这档换成文本`);
            return yes(n);
        }
        case 'date': {
            const t = raw.trim();
            if (!t)
                return no('日期那一格要一个 YYYY-MM-DD；留空等于没写这一格，要用「删除属性」');
            if (!DATE_RE.test(t))
                return no(`「${t}」不像日期 —— 期望 2026-10-05 或 2026-10-05T09:30 这种形状（Obsidian 的日期档就是这个格式）`);
            return yes(t.slice(0, 10));
        }
        case 'datetime': {
            const t = raw.trim();
            if (!t)
                return no('日期和时间那一格要一个 YYYY-MM-DDTHH:mm；留空等于没写这一格，要用「删除属性」');
            if (!DATE_RE.test(t))
                return no(`「${t}」不像日期和时间 —— 期望 2026-10-05T09:30 这种形状`);
            if (!hasTime(t))
                return no(`「${t}」没有时间 —— 「日期和时间」要写到时分（如 2026-10-05T09:30），我们不会替你补一个 00:00`);
            return yes(t.replace(' ', 'T'));
        }
        case 'tags': {
            // 逗号或换行分隔；`#` 是写法不是内容（参照物存进 YAML 的是不带 # 的那一份）
            const items = raw.split(/[,\n]/).map(normalizeTagItem).filter((x) => x !== '');
            return yes(items);
        }
    }
}
/**
 * 日期那一格的两件原生事（现读 app.js：date 档 = `input{cls:"metadata-input metadata-input-text
 * mod-date", type:"date", max:"9999-12-31"}`；日期和时间档 = `type:"datetime-local"`、
 * `max:"9999-12-31T23:59"`。**没有自绘的日历** —— 那一只盒子就是浏览器 / 系统自己的，
 * 所以参照物屏上读起来是"本地化的那串日期"，点开是系统那只 picker）。
 * 我们此前给它的是一只文本框 + placeholder「2026-10-05 或 …」⇒ 屏上就是一串 ISO 字，
 * 这正是用户 2026-11-02 点名的「里面有个时间属性，选择后会显示类似日期」缺的那一半。
 */
export const DATE_INPUT = {
    date: { type: 'date', max: '9999-12-31' },
    datetime: { type: 'datetime-local', max: '9999-12-31T23:59' },
};
/**
 * 盘上那串 → 原生件认的那一种字。件读不进的形状一律给**空串**（件自己显示成空），
 * 不让一枚原生件带着"看着像日期而其实解析不出"的旧字站在行上 —— 那种字一改就静默换值。
 * 带秒的 datetime 收进 16 字那一种（件本身也只能表达到分）。
 */
export function dateToInput(value, kind) {
    const s = String(value ?? '').trim().replace(' ', 'T');
    if (kind === 'date')
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? s.slice(0, 16) : '';
}
/**
 * 原生件交回来的那串 → 该档的值。两条与参照物对齐的判断：
 * ① **清空允许提交**（他那一条是 `'' === value || date.isValid()` 才写），空值落进 YAML 就是
 *    `key: ""`，下一轮按值推档推回「文本」—— 这是他的行为，不是我们的漏；
 * ② 解析不出来 ⇒ 不写并说清是哪一格（`showError()` 那一形）。
 * ⚠ 一条**刻意的偏离**，理由钉在这儿：参照物把「日期和时间」写成 `YYYY-MM-DD[T]HH:mm:ss`（带秒），
 *   而他**自己的按值推档正则恰好不收秒**。他没撞上，是因为他把档位另存进 `<config>/types.json`
 *   那份侧车；我们不存侧车（产物只有标准 YAML，见本片头注）⇒ 写进秒就等于让下一轮把这一格推回
 *   「文本」，档在屏上自己跳走 = 用户说的「操作逻辑不对」。所以这里写到**分**为止，
 *   与参照物在 YAML 里真能认出来的那一种形状一致。
 */
export function parseDateInput(kind, raw) {
    const t = String(raw ?? '').trim().replace(' ', 'T');
    if (!t)
        return yes('');
    if (kind === 'date') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(t))
            return no(`原生日期件交回来的是「${t}」，不是 YYYY-MM-DD —— 这一格没写进盘`);
        return yes(t);
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) {
        return no(`原生「日期和时间」件交回来的是「${t}」，不是 YYYY-MM-DDTHH:mm —— 这一格没写进盘`);
    }
    return yes(t.slice(0, 16));
}
/**
 * 属性名能不能写进 YAML 头部。判据不是"看着像不像标识符"而是**写出去读得回同一个名字**：
 * 名字里带冒号或换行时，`a: b: 值` 会被解析成两个键、`-` 开头会被当成列表项 ——
 * 那时界面显示的名字与文件里的键就分家了（本仓「屏上的字与文件里的字不许分家」同一条）。
 */
export function propKeyProblem(key) {
    const s = String(key ?? '');
    if (!s.trim())
        return '属性名是空的 —— 一个没有名字的格子读回来会是别的样子，先给它一个名字';
    if (/[^\S]/.test(s) && s !== s.trim())
        return '属性名两头不能有空格（写出去会被读成另一个名字）';
    if (/[\n\r]/.test(s))
        return '属性名里不许有换行 —— 那一行会被读成两条属性';
    if (s.includes(':'))
        return '属性名里不许有冒号 —— YAML 用第一个冒号分键与值，写出去会被切成两截';
    if (/^[-#&*!|>'"%@`[\]{}]/.test(s))
        return `属性名不能以「${s[0]}」开头 —— 那个字符在 YAML 里有别的用法，写出去就不再是这个名字`;
    if (s.endsWith(':'))
        return '属性名不能以冒号结尾';
    return '';
}
/** 服务端自己维护的键：filename 由路径给（knowledge-store.ts:149 明写「文件名是路径给的」） */
const SERVER_OWNED = ['filename'];
/**
 * 头部那一截换成新的 meta，正文逐字保留（含闭合线后面那个分隔空行、末尾有没有换行）。
 * 只用 splitFrontmatter 已经归一好的那几格（body / headEndLine / bodyStartLine）来拼 ——
 * 这里再 `replace(/\r\n/g)` 一遍就是第二份行尾归一（本文件头注数过的那件事）。
 */
function reseatHead(raw, meta) {
    const sp = splitFrontmatter(raw);
    const src = String(raw ?? '');
    const eol = /\r\n/.test(src) ? '\r\n' : '\n';
    // BOM 保住：不写'\uFEFF'字面量（那在源码里是个看不见的字符），直接取原文首字符
    const bom = src.charCodeAt(0) === 0xFEFF ? src[0] : '';
    const block = stringifyFrontmatter(meta);
    const head = ['---', ...(block ? block.split('\n') : []), '---'];
    // `body` 里本来就带着末尾换行（它是由行数组 join 出来的），所以这里**不**再补一个换行 ——
    // 补了就是"改了个属性，顺手把行尾形状也改了"
    const tail = sp.body === '' ? [] : sp.body.split('\n');
    // 有头 ⇒ 保住「闭合线与正文之间原本有没有那个空行」；没头 ⇒ 按 Obsidian 补一个空行分隔
    const gap = sp.headEndLine >= 0 ? (sp.bodyStartLine > sp.headEndLine + 1 ? [''] : []) : [''];
    return bom + [...head, ...gap, ...tail].join(eol);
}
/** 头部里的键序 = 文件里的顺序（parseFmLines 按行读，Object.entries 保住它） */
export function propKeysOf(raw) {
    const sp = splitFrontmatter(raw);
    if (!sp.hadFrontmatter)
        return [];
    return Object.keys(sp.meta);
}
/** 一格里该不该摆成胶囊（Obsidian 对 tags/aliases 就是这么画的；其余按档走） */
const CHIP_PROPS = ['tags', 'aliases'];
export function isChipProp(key, value) {
    return CHIP_PROPS.includes(key) || Array.isArray(value);
}
/**
 * 把「改完的那张属性表」落到原文上：**只重写那一格所在的行** —— 注释、空行、键序与
 * 其余属性逐字留着（`spliceFrontmatter` 一份判据，与后端落盘同一条路）。
 * 只有原文根本没有可信头块（没开头 `---`）才整块补一段 —— 那是 Obsidian 的形状，也是旧行为。
 *
 * 为什么这一格以前是整块重排：那时后端落盘也是整块重排（serializeKbDoc），界面改一格与
 * 切到「编辑」改完再保存是同一件事，两种走法形状一样。2026-10-06 保存改成保形之后，
 * 这条路要是还整块重排，就变成「点属性表改一格会洗掉注释，而在源码里改同样的字不会」——
 * 同一件事两个结果，而界面上没人说得清是哪一条口动的手（§0 硬规则 2 的界面版）。
 */
function applyMeta(raw, meta, renames) {
    const sp = splitFrontmatter(String(raw ?? ''));
    const removals = Object.keys(sp.meta).filter((k) => !(k in meta) && !(renames && k in renames));
    const spliced = spliceFrontmatter(String(raw ?? ''), meta, { removals, renames, body: sp.body });
    if (spliced === null)
        return reseatHead(String(raw ?? ''), meta);
    // 行尾跟着原文走：全篇 CRLF 的文件（实测 `alpha-mining-experience.md` 就是）不该因为
    // 改了个属性就被换成 LF —— 那是一次没人要求的整篇重写
    return /\r\n/.test(String(raw ?? '')) ? spliced.split('\n').join('\r\n') : spliced;
}
/**
 * 「这一篇有哪些属性」的唯一读法 —— 阅读态那张表与侧栏「全部属性」共读它。
 * 两处各 filter 一遍 `filename` 就会出现一边显示一边不显示（而界面上没人会说"这一格被谁吃掉了"）。
 */
export function propsOf(raw) {
    const sp = splitFrontmatter(raw);
    if (!sp.hadFrontmatter)
        return []; // 没有头部块 = 没有属性（不拿服务端 meta 补一张看起来齐全的表）
    return Object.entries(sp.meta)
        .filter(([k]) => k && !SERVER_OWNED.includes(k))
        .map(([key, value]) => ({ key, value }));
}
/**
 * 改一格 ⇒ 返回**整篇**新文本（界面上这一格与草稿说的是同一句话，靠的就是只有一个来源）。
 * 改不动 ⇒ `ok:false` + 一句人话，并且一个字都不改（绝不"就近改旁边那一格"）。
 */
export function editProp(raw, op) {
    const sp = splitFrontmatter(String(raw ?? ''));
    const key = String(op.key ?? '');
    const kindWanted = kindOf(op.value);
    if (sp.unclosed) {
        return { ok: false, why: '这篇的头部只有一条 --- 而没找到闭合线 —— 不猜半截 YAML，请先在「编辑」里把那条 --- 补上' };
    }
    const problem = propKeyProblem(key);
    if (problem)
        return { ok: false, why: problem };
    if (SERVER_OWNED.includes(key)) {
        return { ok: false, why: `「${key}」这一格归服务端（文件名由路径决定），在这里改了会被丢回去 —— 要改名字请用「重命名」那条路` };
    }
    const keys = Object.keys(sp.meta);
    const at = keys.indexOf(key);
    if (op.remove) {
        if (at < 0)
            return { ok: false, why: `头部里没有「${key}」这一格（也许刚被别处删掉）—— 一个字都没改` };
        const next = {};
        for (const k of keys)
            if (k !== key)
                next[k] = sp.meta[k];
        return { ok: true, raw: applyMeta(String(raw ?? ''), next), kind: kindOf(sp.meta[key]) };
    }
    if (at < 0)
        return { ok: false, why: `头部里没有「${key}」这一格 —— 要新增请用「添加笔记属性」，这里不替谁猜一条` };
    const newKey = op.newKey === undefined ? key : String(op.newKey);
    if (newKey !== key) {
        const kp = propKeyProblem(newKey);
        if (kp)
            return { ok: false, why: `新名字不行：${kp}` };
        if (SERVER_OWNED.includes(newKey))
            return { ok: false, why: `不能改叫「${newKey}」—— 那一格归服务端` };
        if (keys.includes(newKey))
            return { ok: false, why: `头部里已经有一格叫「${newKey}」—— 两格同名会被读成一格，这次一个字都没改` };
    }
    const value = op.newKey !== undefined && op.value === undefined ? sp.meta[key] : op.value;
    // 顺序保住：改名与换值都**在原位**替换（Obsidian 也是原位），新增才追加到尾部
    const next = {};
    for (const k of keys)
        next[k === key ? newKey : k] = k === key ? value : sp.meta[k];
    return { ok: true, raw: applyMeta(String(raw ?? ''), next, newKey !== key ? { [key]: newKey } : undefined), kind: kindOf(value) };
}
/** 加一格（Obsidian：加属性就补在列表末尾；没有头就补一段 --- 块） */
export function addProp(raw, key, value) {
    const sp = splitFrontmatter(String(raw ?? ''));
    const k = String(key ?? '');
    if (sp.unclosed)
        return { ok: false, why: '这篇的头部只有一条 --- 而没找到闭合线 —— 不猜半截 YAML，请先在「编辑」里补上那条 ---' };
    const problem = propKeyProblem(k);
    if (problem)
        return { ok: false, why: problem };
    if (SERVER_OWNED.includes(k))
        return { ok: false, why: `「${k}」这一格归服务端（文件名由路径决定），写进头部也会被丢回去` };
    if (Object.keys(sp.meta).includes(k))
        return { ok: false, why: `头部里已经有一格叫「${k}」—— 直接改那一格就行，再加一条会被读成一格（这次一个字都没改）` };
    const next = { ...sp.meta };
    next[k] = value;
    return { ok: true, raw: applyMeta(String(raw ?? ''), next), kind: kindOf(value) };
}
