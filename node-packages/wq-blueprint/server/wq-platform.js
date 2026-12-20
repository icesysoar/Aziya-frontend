import fs from 'node:fs';
import path from 'node:path';
import { WQ_BRAIN_ALPHAS_SQLITE_FILE, WQ_BRAIN_CREDENTIALS_FILE, WQ_BRAIN_ROOT } from "./runtime-data.js";
// `node:sqlite` 只能运行时加载（理由与实测见 sqlite-runtime.ts 头注）；类型仍是 import type
import { sqliteModule } from "./sqlite-runtime.js";
const API = 'https://api.worldquantbrain.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) OpenAziya-Agent/1.0';
let cached = null;
/** 凭据读取：环境变量优先，其次 .aziya/wq-brain/credentials.json（隐私根，与 brain_client.py 同源同序，
 *  两份实现迟早漂移 —— 这里刻意**只**在 Node 侧长一份，Python 那份归它自己的通道）。
 *  旧位 data/wq-brain/credentials.json 作为回退读，半迁移状态也不会断。 */
function readCreds() {
    const e = String(process.env.WQ_USERNAME || '').trim();
    const p = String(process.env.WQ_PASSWORD || '').trim();
    if (e && p)
        return { email: e, password: p };
    const candidates = [WQ_BRAIN_CREDENTIALS_FILE, path.join(WQ_BRAIN_ROOT, 'credentials.json')];
    for (const f of candidates) {
        try {
            const raw = fs.readFileSync(f, 'utf-8').replace(/^\uFEFF/, '');
            const doc = JSON.parse(raw);
            const creds = (doc.credentials && typeof doc.credentials === 'object' ? doc.credentials : doc);
            const vals = Object.values(creds).filter((v) => v && typeof v === 'object');
            const one = (vals.length ? vals[vals.length - 1] : creds);
            const email = String(one.email || '').trim();
            const password = String(one.password || '').trim();
            return email && password ? { email, password } : null;
        }
        catch {
            // 试下一个候选
        }
    }
    return null;
}
/** Basic 认证取会话（平台把 token 放在 Set-Cookie 里，后续请求必须带回）。失败如实抛。 */
async function login() {
    const c = readCreds();
    if (!c)
        throw new Error('BRAIN 凭据未配置（.aziya/wq-brain/credentials.json 或 WQ_USERNAME/WQ_PASSWORD）');
    const basic = Buffer.from(`${c.email}:${c.password}`, 'utf-8').toString('base64');
    const r = await fetch(`${API}/authentication`, {
        method: 'POST',
        headers: { Authorization: `Basic ${basic}`, 'User-Agent': UA },
        signal: AbortSignal.timeout(30_000),
    });
    if (r.status !== 201 && r.status !== 200)
        throw new Error(`BRAIN 登录失败 HTTP ${r.status}`);
    const cookies = typeof r.headers.getSetCookie === 'function'
        ? r.headers.getSetCookie()
        : [];
    const cookie = cookies.map((s) => String(s).split(';')[0]).filter(Boolean).join('; ');
    if (!cookie)
        throw new Error('BRAIN 登录成功但没有拿到 Cookie（会话形状变了，需要复核）');
    cached = { cookie, at: Date.now() };
    return cached;
}
async function call(method, p, body) {
    const doIt = async (s) => {
        const r = await fetch(`${API}${p}`, {
            method,
            headers: { Cookie: s.cookie, 'User-Agent': UA, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(method === 'GET' ? 20_000 : 60_000),
        });
        return r;
    };
    let s = cached || (await login());
    let r = await doIt(s);
    // 会话过期（401/403）就重登一次再试 —— 第二次仍失败就如实报，不无限重试
    if (r.status === 401 || r.status === 403) {
        cached = null;
        s = await login();
        r = await doIt(s);
    }
    const text = await r.text();
    let data = text;
    try {
        data = text ? JSON.parse(text) : null;
    }
    catch { /* 平台偶尔回空体或非 JSON，原样带回 */ }
    const rem = r.headers.get('x-ratelimit-remaining');
    return { status: r.status, data: data, ...(rem !== null ? { remaining: rem } : {}) };
}
/** 官网对一个 alpha 的完整说法：指标 + 平台检查项 + 相关性 */
export async function platformAlphaDetail(alphaId) {
    const id = String(alphaId || '').trim();
    if (!id)
        throw new Error('alphaId 不能为空');
    const [a, chk, self, prod] = await Promise.all([
        call('GET', `/alphas/${id}`),
        call('GET', `/alphas/${id}/check`),
        call('GET', `/alphas/${id}/correlations/self`),
        call('GET', `/alphas/${id}/correlations/prod`),
    ]);
    const d = (a.data || {});
    const chkBody = (chk.data && typeof chk.data === 'object' ? chk.data : {});
    const innerChk = (chkBody.is && typeof chkBody.is === 'object' ? chkBody.is : chkBody);
    const nChecks = Array.isArray(innerChk.checks) ? innerChk.checks.length : 0;
    return {
        alphaId: id,
        httpStatus: a.status,
        status: d.status,
        submitted: d.dateSubmitted || null,
        region: d.settings?.region,
        universe: d.settings?.universe,
        type: d.type,
        dateCreated: d.dateCreated,
        is: d.is,
        check: chk.data,
        checkHttp: chk.status,
        // 读不到检查就必须自己说清楚：否则调用方看到 `check: null` 会读成「没有失败项」，
        // 而真相是「一次都没查到」—— 逐颗核验批量跑时最容易撞 429，这条就是那次的产物。
        ...(chk.status === 200 && nChecks ? { checksCount: nChecks } : { checkUnavailable: `HTTP ${chk.status}（没有 checks 数组，不能当作通过）` }),
        selfCorrelation: self.status === 200 ? self.data : { unavailable: `HTTP ${self.status}` },
        prodCorrelation: prod.status === 200 ? prod.data : { unavailable: `HTTP ${prod.status}` },
    };
}
/**
 * 点塔：把 alpha 正式提交给平台。**不可逆的外部写** —— 调用方必须已经核验过 check 全过。
 * 平台语义：201/200 = 已受理（官网随后可查）；400 带 reasons = 平台拒（不谎报成功）。
 */
export async function platformSubmitAlpha(alphaId) {
    const id = String(alphaId || '').trim();
    if (!id)
        throw new Error('alphaId 不能为空');
    const chk = await call('GET', `/alphas/${id}/check`);
    const body = (chk.data || {});
    // 平台检查的真实形状（2026-09-28 实测）：`{"is": {"checks": [{name, result, value, limit}, …]}}`
    // —— 没有顶层 `status`。上一版按 `body.status === 'PASSED'` 判，于是**任何** alpha 都会被
    // 判成「未通过」而拒提交：方向是安全的（不会误提交），但拒因是假的（会让人以为平台说不通过，
    // 其实是自己没读懂响应）。现在按 checks[] 逐条算，三种结果各说各话。
    const inner = (body.is && typeof body.is === 'object' ? body.is : body);
    const checks = (Array.isArray(inner.checks) ? inner.checks : []);
    if (chk.status !== 200 || !checks.length) {
        return {
            ok: false, stage: 'check', httpStatus: chk.status,
            error: `读不到平台检查（HTTP ${chk.status}${chk.status === 429 ? '：配额限流，稍后再试' : ''}），没查过就不提交`,
        };
    }
    const up = (s) => String(s || '').toUpperCase();
    const failed = checks.filter((c) => up(c.result) === 'FAIL');
    const pending = checks.filter((c) => up(c.result) === 'PENDING');
    if (failed.length) {
        return {
            ok: false, stage: 'check',
            failed: failed.map((c) => ({ name: c.name, value: c.value, limit: c.limit })),
            error: `平台检查有 ${failed.length} 项未过：${failed.map((c) => c.name).join('、')} —— 不提交`,
        };
    }
    if (pending.length) {
        return {
            ok: false, stage: 'check',
            pending: pending.map((c) => c.name),
            error: `平台还有 ${pending.length} 项在算：${pending.map((c) => c.name).join('、')} —— 还没出结果不等于通过`,
        };
    }
    const r = await call('POST', `/alphas/${id}/submit`);
    if (r.status === 200 || r.status === 201) {
        const after = await call('GET', `/alphas/${id}`);
        const d = (after.data || {});
        return { ok: true, alphaId: id, submitHttp: r.status, platformStatus: d.status, dateSubmitted: d.dateSubmitted, webUrl: `https://platform.worldquantbrain.com/alpha/${id}` };
    }
    return { ok: false, stage: 'submit', httpStatus: r.status, body: r.data, error: `平台拒绝提交（HTTP ${r.status}）` };
}
/**
 * 官网侧「这颗 alpha 现在到底什么状态」—— 逐个向平台取真相（清单的唯一真相源仍是本地库）。
 *
 * 为什么没有「拉一份她名下清单」这条路：2026-09-28 实测 `/users/self/alphas` 对
 * `filter=status:SUBMITTED` 与 `filter=status:UNSUBMITTED` 回**同一批 id、同一个 count=10000**
 * —— 那个过滤位没被认，返回的是平台全量。拿它当「她已提交的清单」就是把陌生人的 alpha
 * 报成用户的成果（§1.6：禁止用看起来正常的数字冒充成功）。所以这里只做**逐颗核验**：
 * `/alphas/{id}` 是属主可读的，平台说什么就是什么。
 */
export async function platformVerifyLocalAlphas(limit = 10) {
    const n = Math.max(1, Math.min(50, Number(limit) || 10));
    // 本地库的真相源自 2026-09-29 起是 SQLite（alphas.db，15 万级；JSON 整载整写已退役并归档）。
    // 此前这里还读 alphas_db.json 的「尾部 n 条」——那份文件是迁移时点冻结的快照，
    // 迁移后新入库的 alpha 它永远看不到 ⇒ 核验的一直是旧记录（§1.6：读旧账冒充最新）。
    let rows = [];
    try {
        const { DatabaseSync } = sqliteModule();
        const db = new DatabaseSync(WQ_BRAIN_ALPHAS_SQLITE_FILE, { readOnly: true });
        try {
            rows = db.prepare('SELECT alpha_id, region, sharpe, fitness, status, discovered_at FROM alphas ORDER BY discovered_at DESC LIMIT ?').all(n);
        }
        finally {
            db.close();
        }
    }
    catch (e) {
        return { ok: false, error: `本地库读不出：${WQ_BRAIN_ALPHAS_SQLITE_FILE}（${e instanceof Error ? e.message : String(e)}）` };
    }
    const out = [];
    for (const r of rows) {
        const id = String(r.alpha_id || '').trim();
        if (!id)
            continue;
        try {
            const d = await platformAlphaDetail(id);
            out.push({ ...d, local: { sharpe: r.sharpe, fitness: r.fitness, region: r.region, status: r.status, discovered_at: r.discovered_at } });
        }
        catch (e) {
            out.push({ alphaId: id, ok: false, error: e instanceof Error ? e.message : String(e) });
        }
    }
    return { ok: true, source: '本地库(SQLite)最新 n 条 + 平台逐颗核验', checked: out.length, alphas: out };
}
/**
 * 拉一份账户名下的**新** alpha（按创建时间倒序）。存在的理由很具体：
 * 第二十一轮真实回测跑成功了（140s，ok），而我那份探针把返回体读错了层 ⇒ 9 颗 alpha 的
 * id 一个都没留下 —— 平台那边已经花掉配额、这仓却查不到自己刚产出了什么。
 * 对人类操作员同样如此：一轮挖完想知道「刚才那批到底上了平台没有」，目前只能去官网看。
 *
 * ⚠ 刻意**不用** `filter=status:...`：2026-09-28 实测它对 SUBMITTED / UNSUBMITTED 回同一批
 * id、count=10000（那个过滤位不被认，返回的是平台全量），拿它当「她名下的清单」就是把
 * 陌生人的 alpha 报成用户的成果。能用的只有时间：所以这里按 `order=-dateCreated` 取，
 * 并且只有调用方给了 `since` 才裁旧 —— 宁可不裁，也不拿一个假过滤器冒充属主证明。
 */
export async function platformRecentAlphas(limit = 20, since) {
    const n = Math.max(1, Math.min(100, Number(limit) || 20));
    // call() 只接 (method, path, body) —— 查询串必须自己拼进 path，
    // 传第三个参数会被当成 POST 那样带 body 的载荷发出去（GET 带 body 平台不认）。
    const q = `?limit=${n}&offset=0&order=-dateSubmitted`;
    const u = await call('GET', `/users/self/alphas${q}`);
    const body = (u.data || {});
    const rows = Array.isArray(body.results) ? body.results : [];
    const sinceMs = since ? Date.parse(since) : NaN;
    const out = rows
        .map((a) => {
        const st = (a.settings || {});
        const is = (a.is || {});
        return {
            alpha_id: String(a.id || ''),
            status: a.status ?? null,
            created: a.dateCreated ?? null,
            dateSubmitted: a.dateSubmitted ?? null,
            region: st.region ?? null,
            universe: st.universe ?? null,
            neutralization: st.neutralization ?? null,
            decay: st.decay ?? null,
            sharpe: is.sharpe ?? null,
            fitness: is.fitness ?? null,
            turnover: is.turnover ?? null,
        };
    })
        .filter((r) => !Number.isFinite(sinceMs) || (Date.parse(String(r.created || '')) >= sinceMs));
    // ★ 今日提交统计（2026-10-13，用户需求「前端实时显示今天交了多少」）：
    // 口径 = 平台提交窗口（美东日历日，00:00 ET 重置）——dateSubmitted 的 NY 日期串 === 今天的 NY 日期串。
    // 多机同步安全：直接读平台 dateSubmitted，服务器/本地谁提交的都算同一个账号窗口。
    // ⚠ 4 这个额度数不是猜的：来源 = docs/agent-ops/wq-multi-machine-sync.md:168
    //   （「submission.today_submitted —— 今日已提交数（提交是每天 4 个的独立额度）」），
    //   与回测 quota.sim_* 是两本账（同文档 :163 明写不许混）。平台若改口径，以该文档同步修订为准。
    const WQ_DAILY_SUBMIT_QUOTA = 4;
    const nyDay = (iso) => {
        try {
            return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(String(iso)));
        }
        catch {
            return '';
        }
    };
    const todayNy = nyDay(new Date().toISOString());
    const todayItems = rows
        .filter((a) => a.dateSubmitted && nyDay(a.dateSubmitted) === todayNy)
        .map((a) => {
        const st = (a.settings || {});
        const is = (a.is || {});
        return {
            alpha_id: String(a.id || ''),
            dateSubmitted: a.dateSubmitted ?? null,
            region: st.region ?? null,
            universe: st.universe ?? null,
            sharpe: is.sharpe ?? null,
        };
    });
    return {
        ok: u.status === 200,
        httpStatus: u.status,
        source: '/users/self/alphas · 按**提交时间**倒序（不带 status 过滤，平台该参数实测不生效）',
        caveat: '未经逐颗 /alphas/{id} 核验前，不要把这份清单当成「已提交/未提交」的凭据',
        since: since ?? null,
        returned: out.length,
        alphas: out,
        // —— 今日提交块（前端「今日提交 X/4」徽章的数据源）——
        today_window: `${todayNy}（America/New_York 日历日，平台提交窗口按此重置）`,
        today_count: todayItems.length,
        today_quota_limit: WQ_DAILY_SUBMIT_QUOTA,
        today_items: todayItems,
    };
}
/** 账号态（只回身份与非敏感字段，凭据永不外带） */
export async function platformWhoami() {
    const u = await call('GET', '/users/self');
    const d = (u.data || {});
    // 字段名按 2026-09-28 实测的 /users/self 响应取（那次实测 keys 里有 id / fullName / level /
    // geniusLevel，**没有** `user`，也没有 `name`/`surname`）—— 上一版按 `user` 取，于是永远回
    // null，界面会把「我读错了字段」说成「这个账号没身份」。email 只出掩码。
    return {
        httpStatus: u.status,
        ok: u.status === 200,
        userId: d.id ?? null,
        fullName: d.fullName ?? [d.firstName, d.lastName].filter(Boolean).join(' ') ?? null,
        level: d.level,
        geniusLevel: d.geniusLevel,
        // 掩码到域名首字母为止：整段域名出仓就够定位到人了（这是研究账号的身份标识）。
        emailMasked: (() => {
            const e = String(d.email || '');
            const at = e.indexOf('@');
            if (at < 2)
                return e ? `${e.slice(0, 1)}***` : '';
            return `${e.slice(0, 2)}***@${e[at + 1]}***`;
        })(),
        quota: d.quota,
        platformKeys: Object.keys(d),
    };
}
/**
 * 路由面：`/api/wq/platform/*`。GET 是只读核验，POST 只有 submit 一条（不可逆，且自己会先查 check）。
 * 返回 true = 这条路径归本模块处理。
 */
export function handleWqPlatformRoutes(ctx) {
    const { method, path: p, res, send } = ctx;
    if (!p.startsWith('/api/wq/platform'))
        return false;
    const done = (code, data) => { send(res, code, data); return true; };
    if (method === 'GET' && (p === '/api/wq/platform/session' || p === '/api/wq/platform/whoami')) {
        platformWhoami()
            .then((d) => done(200, { ok: true, ...d }))
            .catch((e) => done(200, { ok: false, error: e instanceof Error ? e.message : String(e) }));
        return true;
    }
    if (method === 'GET' && p.startsWith('/api/wq/platform/alpha/')) {
        const id = decodeURIComponent(p.slice('/api/wq/platform/alpha/'.length));
        if (!id)
            return done(400, { ok: false, error: 'alphaId 为空' });
        platformAlphaDetail(id)
            .then((d) => done(200, { ok: true, ...d }))
            .catch((e) => done(200, { ok: false, error: e instanceof Error ? e.message : String(e) }));
        return true;
    }
    if (method === 'GET' && p === '/api/wq/platform/alphas') {
        const limit = Number(ctx.q?.get('limit') || 10);
        // 同一条路径、两种读法，靠参数区分而不是新开端点（T-10 把 /api/wq/* 冻成「只许减」）：
        //  ?source=recent → 账户名下新产出的 alpha（挖完先能确认「上平台了没有」）
        //  缺省           → 拿本地库逐颗核验平台口径
        if (ctx.q?.get('source') === 'recent') {
            platformRecentAlphas(Number(ctx.q?.get('limit') || 20), ctx.q?.get('since') || undefined)
                .then((d) => done(200, d))
                .catch((e) => done(200, { ok: false, error: e instanceof Error ? e.message : String(e) }));
            return true;
        }
        platformVerifyLocalAlphas(limit)
            .then((d) => done(200, d))
            .catch((e) => done(200, { ok: false, error: e instanceof Error ? e.message : String(e) }));
        return true;
    }
    const m = /^\/api\/wq\/platform\/alpha\/([^/]+)\/submit$/.exec(p);
    if (method === 'POST' && m) {
        platformSubmitAlpha(decodeURIComponent(m[1]))
            .then((d) => done(200, d))
            .catch((e) => done(200, { ok: false, error: e instanceof Error ? e.message : String(e) }));
        return true;
    }
    return done(404, { ok: false, error: `未知平台端点 ${method} ${p}` });
}
