"""
brain_client.py — 自包含 WorldQuant BRAIN 客户端（wq-blueprint 节点包私有）
支持 multi-simulation 批量并发：一次 POST 2-10 条表达式，批量轮询取结果。
凭据从 .aziya/wq-brain/credentials.json 读（gitignored，不入库；旧位 data/wq-brain 回退）。

CLI:
  python brain_client.py --input input.json --output result.json
  input.json:  { "expressions": ["expr1","expr2"], "region":"KOR", ... }
  result.json: { "ok": true, "results": [ {expr, sharpe, fitness, ...} ] }
"""
import json, os, re, sys, time, argparse, datetime, requests, traceback, threading
from concurrent.futures import ThreadPoolExecutor, as_completed

API = "https://api.worldquantbrain.com"
CHUNK_SIZE = 4  # BRAIN multi-sim 数组上限（2026-11-14 实测：>4 的父批静默截到 4，配额照扣；旧值 10 已失效）

# 子模拟终态名单：poll_child（轮询何时停）与 collect_children（失败行怎么记）**必须共用这一份**。
# 2026-11-15 修：两处曾各写一遍，collect_children 漏了平台实际会回的 `FAIL`
# （poll_child 有、wq_vault 的父状态名单也有），于是带 message 的子模拟掉进下一行
# `alpha_id` 判空，被写成「child FAIL 无 alpha_id」——唯一能自查的平台原文被丢掉，
# 第 3 轮 CHN 两批 10 child FAIL / 白扣 20 配额却排障无门就是这条链的产物。
# 平台原因只在失败分支里被抠出来，漏一个终态 = 静默丢一次归因，且配额已经花掉。
CHILD_TERMINAL_STATUSES = frozenset(("ERROR", "FAIL", "FAILED", "CANCELLED"))


# ── BRAIN 算子白名单（核心 84 件，本账号实测口径，与 brain/valid-ops.ts 核心层同源）──
# 落成 Python 常量的原因：valid-ops.ts 属于浏览器包，Python 侧此前**零算子校验**，
# 而「用了平台没有的算子」不是本地能看到的错，要等提交后父批 ERROR 才暴露 —— 且是连坐：
# 2026-10-01 实测，一批里混入 ts_min/ts_max（平台无此算子）⇒ 该条编译失败 ⇒
# 父批 status=ERROR ⇒ 兄弟子批全部 CANCELLED，配额照扣、alpha id 直接丢。
# 名单在提交**前**过一遍，坏条当场剔出来单独回，不拖累好条；确需跳过用 WQ_SKIP_OP_PREFLIGHT=1。
# 注意：valid-ops.ts 第 1 批校准后另有一层「扩展目录」（老项目 AST 名单 102 件，verify 只警告
# 不拒）—— 那层**故意不进这里**：预检是烧配额前最后一道，保持实测窄名单；两层分工见 valid-ops.ts 头注。
BRAIN_OPERATOR_NAMES = frozenset({
    "add", "multiply", "sign", "subtract", "pasteurize", "log", "max", "abs",
    "divide", "min", "signed_power", "inverse", "sqrt", "reverse", "power", "densify",
    "or", "and", "not", "is_nan", "less", "equal", "greater", "if_else",
    "not_equal", "less_equal", "greater_equal", "ts_corr", "ts_zscore", "ts_returns", "ts_product", "ts_std_dev",
    "ts_backfill", "days_from_last_change", "last_diff_value", "ts_scale", "ts_step", "ts_sum", "ts_av_diff", "ts_kurtosis",
    "ts_mean", "ts_arg_max", "ts_rank", "ts_ir", "ts_delay", "ts_quantile", "ts_count_nans", "ts_covariance",
    "ts_decay_linear", "ts_arg_min", "ts_regression", "ts_max_diff", "kth_element", "hump", "ts_delta", "ts_target_tvr_decay",
    "ts_target_tvr_hump", "winsorize", "rank", "vector_neut", "zscore", "scale", "normalize", "quantile",
    "vec_min", "vec_count", "vec_sum", "vec_max", "vec_avg", "vec_stddev", "vec_range", "bucket",
    "tail", "trade_when", "group_mean", "group_rank", "group_backfill", "group_scale", "group_count", "group_zscore",
    "group_std_dev", "group_sum", "group_neutralize", "group_cartesian_product",
})

_OP_CALL_RE = re.compile(r"\b([a-z][a-z0-9_]*)\s*\(")


def scan_operators(expr):
    """扫描表达式的函数式调用名，返回 (unknown, calls)。
    中缀算子 and/or/not 在 BRAIN 里同样以 `and(x, y)` 形式调用，一并命中；
    字段名与数字不带括号，不会被误判。"""
    calls = _OP_CALL_RE.findall(expr or "")
    unknown = sorted({c for c in calls if c not in BRAIN_OPERATOR_NAMES})
    return unknown, calls


def op_preflight_enabled():
    return os.getenv("WQ_SKIP_OP_PREFLIGHT", "") not in ("1", "true", "yes")


# ── 参数个数校验（2026-10-08，操作员 b1457/b1485）────────────────────────────────
# 病灶：vault Python 链的 scan_operators 只查算子名，不查参数个数 —— `ts_zscore(x)`
# 缺 lookback、`ts_rank(x,y,z)` 多参一路放行到平台，报 ERROR 连坐整批（实测两批 12 条
# 全军覆没）。TS 侧 valid-ops.ts 的 BRAIN_OPERATORS 早就带 min/max，这里**机读同一份
# 文件**而不是硬编码第二份 —— 两处各写一遍迟早漂移（§0 硬规则 2 的同一条纪律）。
# ★ 兼容注记（2026-10-08）：这里原写 `dict | None`（3.10+ 语法）—— vault/autopilot
#   在 Python39 下 import 即炸（ModuleNotFoundError 之前先 SyntaxError/TypeError）。
#   脚本链要同时喂多个解释器，运行时注解一律 Optional/无注解，不用 PEP 604。
_ARITY_TABLE = None
_ARITY_ROW_RE = re.compile(
    r'\{\s*name:\s*"([a-z][a-z0-9_]*)"\s*,[^}]*?min:\s*(-?\d+)\s*,\s*max:\s*(-?\d+)[^}]*\}')


def _arity_table():
    """机读 valid-ops.ts 的 {name, min, max} 行 → dict。读不到文件返回 {}（校验降级放行）。"""
    global _ARITY_TABLE
    if _ARITY_TABLE is not None:
        return _ARITY_TABLE
    table: dict = {}
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        path = os.path.join(here, "valid-ops.ts")
        with open(path, "r", encoding="utf-8") as f:
            for m in _ARITY_ROW_RE.finditer(f.read()):
                table[m.group(1)] = (int(m.group(2)), int(m.group(3)))
    except OSError:
        pass  # 文件缺失 = 校验降级，不阻塞发射（纪律：宁可少拦不可误杀）
    _ARITY_TABLE = table
    return table


def _top_level_args(expr, open_idx):
    """从 expr[open_idx]（必须指向 `(`）取配对括号内的顶层参数个数。
    个数 = 深度 1 的逗号数 + 1（`ts_zscore(x, d)` 1 逗号 ⇒ 2 参）；空括号 `op()` 为 0；
    嵌套调用整体算一个参数（内层逗号深度 ≥2 不计）。括号不配对返回 -1。"""
    depth, commas = 0, 0
    i, n = open_idx, len(expr)
    while i < n:
        c = expr[i]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                inner = expr[open_idx + 1:i]
                if not inner.strip():
                    return 0
                return commas + 1
        elif c == "," and depth == 1:
            commas += 1
        i += 1
    return -1  # 括号不配对：-1 交由上层按「不放行也不误报」处理


def scan_operator_arity(expr):
    """扫描表达式的参数个数违例，返回 [(op, got, min, max), ...]（空表 = 合法）。
    只认核心 84 件的 min/max（与 scan_operators 同名单口径）；表读不到 = 全放行。
    可变参（max=-1）只查下限；具名参数（std=4）按一个位置参数计数。"""
    table = _arity_table()
    if not table:
        return []
    bad = []
    for m in _OP_CALL_RE.finditer(expr or ""):
        op = m.group(1)
        spec = table.get(op)
        if not spec:
            continue
        lo, hi = spec
        open_idx = m.end() - 1  # `(` 的位置
        got = _top_level_args(expr, open_idx)
        if got < 0:
            continue  # 括号不配对交给语法门，这里不掺和
        if got < lo or (hi >= 0 and got > hi):
            bad.append((op, got, lo, hi))
    return bad


def field_preflight_enabled():
    return os.getenv("WQ_SKIP_FIELD_PREFLIGHT", "") not in ("1", "true", "yes")


_VERSIONED_FIELD_RE = re.compile(r"^v\d+_(.+)$")


def field_base_name(field):
    """vXXX_anl39_vol → anl39_vol：匿名数据集字段的变体名，**存在性跟基名走**。

    为什么（2026-10-08，操作员 probe1）：探针撞的是 vXXX_anl39_vol 这种带版本前缀的
    变体，逐个变体发 /data-fields GET —— 同基名 5 个变体就是 5 次请求，直接把
    PACE_S 抬到 12s。归一化到基名后，FIELD_ROW_CACHE 按基名缓存 ⇒ 同基名所有变体
    共享一次查询。口径：基名不存在 ⇒ 变体必不存在（拦）；基名存在但具体变体未必
    ⇒ 按「未知」放行（只有确定不存在才拦的纪律不变）。"""
    m = _VERSIONED_FIELD_RE.match(str(field))
    return m.group(1) if m else str(field)

REGION_UNIVERSE = {
    "KOR": ["TOP600"], "USA": ["TOP3000", "TOP1000", "TOP500"],
    "EUR": ["TOP2500", "TOP1200", "TOP500"],
    # ★ 2026-10-12（第三发目录实探）：CHN/ASI 旧表全是平台不认的 universe 名——
    #   /data-fields 对不认的 universe 静默回 count=0（连 close 都查不到），
    #   CHN 实测只有 TOP2000U（带 U 后缀）活着（count=4488；TOP5000/TOP2000/TOP5000U 全 0）；
    #   ASI 实测 TOP500/MINVOL1M/MINVOL10M 活（count≈4900-5060；TOP2500/TOP1200 全 0）。
    "CHN": ["TOP2000U"],
    "ASI": ["TOP500", "MINVOL1M", "MINVOL10M"],
    "JPN": ["TOP1600", "TOP1200"],
    "HKG": ["TOP500"], "TWN": ["TOP500"], "GLB": ["TOP3000", "MINVOL1M"],  # ★ 2026-10-15 实测修正：TOP5000 400 not a valid choice；TOP3000/MINVOL1M count=24
}


def find_credentials():
    if os.getenv("WQ_USERNAME") and os.getenv("WQ_PASSWORD"):
        return os.getenv("WQ_USERNAME"), os.getenv("WQ_PASSWORD")
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.normpath(os.path.join(here, "..", "..", "..", ".."))
    # ★ 2026-10-20 数据根搬家裁定：dev/预览/装机统一 ~/.aziya（runtime-data.ts HOME_WORKSPACE
    #   同款口径）——候选顺序：新家 ~/.aziya 权威 → 仓库根（历史遗留兜底）→ cwd。
    for p in [os.path.join(os.path.expanduser("~"), ".aziya", "wq-brain", "credentials.json"),
              os.path.join(root, ".aziya", "wq-brain", "credentials.json"),
              os.path.join(os.getcwd(), ".aziya", "wq-brain", "credentials.json")]:
        if os.path.isfile(p):
            with open(p, "r", encoding="utf-8-sig") as f:
                data = json.load(f)
            creds = data.get("credentials", data) if isinstance(data, dict) else {}
            if isinstance(creds, dict) and creds:
                cred = list(creds.values())[-1] if isinstance(list(creds.values())[0], dict) else creds
                return cred.get("email", ""), cred.get("password", "")
    return "", ""


def login(email, password):
    s = requests.Session()
    r = s.post(f"{API}/authentication", auth=(email, password), timeout=30)
    if r.status_code != 201:
        raise RuntimeError(f"BRAIN 登录失败 {r.status_code}: {r.text[:200]}")
    return s


def pick_universe(region, requested):
    if requested:
        return requested
    return REGION_UNIVERSE.get(region.upper(), ["TOP3000"])[0]


def build_settings(region, universe, delay, decay, neutralization, truncation=0.08,
                   language="FASTEXPR", lookback=None):
    """truncation 参数化（2026-10-08，测试员实测：job 里写 0.12/0.15 被静默丢回 0.08，
    同一 alpha_id 实锤）。默认 0.08 保持历史行为；调用方不传 = 语义不变。
    ★ 2026-10-14 Python Alpha 支持（探针 py_alpha_probe.py 实测）：
    language="PYTHON" 时平台要求 —— ①必须带 lookback（数据窗口行数-1）②禁用
    unitHandling/nanHandling（400: "not allowed for language PYTHON"）③truncation
    文档示例用 0.8（不强制）。表达式字段（regular）放完整 Python 源码字符串，
    签名 `@alpha(data=[...]) def fn(data, store) -> npt.NDArray[np.float32]`。"""
    max_trade = "ON" if region.upper() in ("ASI", "JPN", "HKG", "KOR", "TWN") else "OFF"
    try:
        trunc = float(truncation) if truncation not in (None, "", 0) else 0.08
    except (TypeError, ValueError):
        trunc = 0.08
    is_py = str(language).upper() == "PYTHON"
    s = {
        "instrumentType": "EQUITY", "region": region, "universe": universe,
        "delay": delay, "decay": decay, "neutralization": neutralization,
        "truncation": trunc, "pasteurization": "ON",
        "unitHandling": "VERIFY", "nanHandling": "ON",
        "maxTrade": max_trade, "maxPosition": "OFF",
        "language": str(language).upper() if is_py else "FASTEXPR", "visualization": False,
        "startDate": "2019-01-01", "endDate": "2023-12-31",
    }
    if is_py:
        # PYTHON 语言的 settings 差异（400 实测口径）：
        s.pop("unitHandling"); s.pop("nanHandling")
        s["lookback"] = int(lookback) if lookback not in (None, "", 0) else 5
        s["truncation"] = max(trunc, 0.8)
    return s


def merge_settings(base, ov):
    """按表达式覆盖设置，返回 (合并后, 被忽略的键)。
    只认 base（build_settings 的产物）里已有的键：平台对整批 400，一个拼错的键会把
    同批别人的回测一起烧掉。合法键清单不另立一份 —— 跟着 build_settings 走，
    否则下次加设置项就是第二处要记得改的地方。"""
    if not ov:
        return dict(base), []
    merged = dict(base)
    skipped = []
    for k, v in ov.items():
        if k in merged and v not in (None, ""):
            merged[k] = v
        else:
            skipped.append(k)
    return merged, skipped


def sim_item_payload(expr, settings, overrides):
    """一条表达式的 /simulations 载荷项。单条与批量两条路都必须走这里 ——
    否则「本轮只有一条修复变体」这种最常见的形状会静默用全局设置，
    而调用方以为自己指定的 neutralization 生效了。"""
    merged, skipped = merge_settings(settings, (overrides or {}).get(expr))
    if skipped:
        print(f"  ⚠ 覆盖里这些键不在 build_settings 清单内，已忽略：{skipped}｜{expr[:60]}",
              file=sys.stderr, flush=True)
    return {"type": "REGULAR", "settings": merged, "regular": expr}


def submit_chunk(s, exprs, settings, overrides=None):
    """提交一批（1-10）表达式，返回父模拟 Location 和配额剩余。
    overrides={表达式: {设置键: 值}}：平台语义是每个条目自带 settings，所以按条覆盖
    不需要拆批（修复变体的 neutralization 与同批其他条互不影响）。

    载荷形状：平台规定 **1 条必须裸对象、≥2 条才用数组**（2026-10-01 实测原文
    「Multi-simulations require multiple simulations in request array. Single
    simulations are required to be submitted without the wrapping array.」）。
    此前一律包数组 ⇒ run_chunk(exprs=[一条]) 这个最常见形状必然 400；而 run_chunk 里
    「单条时父响应直接含 alpha 字段」的分支写的正是裸对象语义，两边口径此前不一致。"""
    payload = [sim_item_payload(e, settings, overrides) for e in exprs]
    body = payload[0] if len(payload) == 1 else payload
    r = s.post(f"{API}/simulations", json=body, timeout=30)
    remaining = r.headers.get("x-ratelimit-remaining", "?")
    if r.status_code == 429:
        time.sleep(20)
        r = s.post(f"{API}/simulations", json=body, timeout=30)
        remaining = r.headers.get("x-ratelimit-remaining", "?")
    if r.status_code != 201:
        return None, f"提交 {r.status_code}: {r.text[:200]}", remaining
    loc = r.headers.get("Location", "")
    return loc, None, remaining


def _poll_backoff(i, base, cap):
    """第 i 次轮询后该睡几秒（自适应轮询曲线，2026-11-17）。

    固定间隔的账：父模拟常跑 1-10 分钟，interval=3s ⇒ 一个父批白打 ~200 个 GET；
    并行收子后 GET 总量还要乘线程数。平台限流不是这么破的，是这么撞的。
    曲线：前几拍贴着 base（保住「先问再等」的时延语义），之后按 1.5× 指数爬到
    cap 封顶 —— 长模拟后段的 GET 量降一个量级，完成感知最多晚 cap-base 秒，
    对分钟级仿真不构成可感知差异。"""
    try:
        b = max(0.5, float(base)); c = max(b, float(cap))
    except (TypeError, ValueError):
        b, c = 3.0, 12.0
    return min(c, b * (1.5 ** i))


def poll_parent(s, loc, max_wait=600, interval=3):
    """轮询父模拟直到完成，返回父响应 JSON。

    **先问再等**（原来一进循环就 `time.sleep(3)`，第一次问之前白等 3s）。
    这一觉在有 children 要接着轮的时候是真浪费：父与子是同一批状态，
    父常常在提交返回后几秒内就已 COMPLETE，而那时子也多半已完成 ——
    8 条一批时这里省下 3s×1，加上 poll_child 那一处共省下的量级见其注释。"""
    deadline = time.time() + max(1, int(max_wait))
    i = 0
    while True:
        try:
            jr = s.get(loc, timeout=15).json()
        except Exception:
            jr = None
        if isinstance(jr, dict):
            status = jr.get("status", "")
            # CANCELLED 也是终态（2026-10-08 测试员：混合批整批 ERROR 时进程对非终态傻等 2 小时）
            # FAIL 也是平台真实终态（2026-10-08 操作员实测：v1.8.0 后 collect 仍卡 ——
            # 平台对混合批回的是 "FAIL" 不是 "FAILED"，两串都得认）
            if status in ("COMPLETE", "ERROR", "FAIL", "FAILED", "WARNING", "ABORTED", "CANCELLED"):
                return jr
            # 裸对象（--drain 单条单发）：平台返回的是单条 simulation，没有 status 字段，
            # 靠 alpha 出现 / progress==1 判定完成。缺这条判断时单条批会空等满 max_wait，
            # 回收端拿到空 children 后把表达式当 BAD 丢弃（2026-10-05 在途 21 批积压根因）。
            if jr.get("alpha") or jr.get("progress") in (1, 1.0):
                return jr
            if i % 10 == 0:
                print(f"    ... parent status={status or '?'} progress={jr.get('progress', 0)}", file=sys.stderr, flush=True)
        if time.time() >= deadline:
            break
        # 自适应间隔（2026-11-17）：前几拍贴 base，1.5× 爬到 4×base 封顶 ——
        # 长模拟后段少打 ~85% 的 GET（10 分钟父批 200→~30 个），完成感知最多晚 9s。
        time.sleep(_poll_backoff(i, interval, interval * 4.0))
        i += 1
    return {"status": "TIMEOUT", "error": "父模拟轮询超时"}


def fetch_alpha_is(s, alpha_id):
    """从 /alphas/{id} 取 IS 指标。走 get_json ⇒ 429 会被记进 RATE_LIMITED，
    「取不到 IS」与「被限流」因此可分（前者是数据问题，后者绝不能被兜成 mock 结果）。"""
    status, data, _ = get_json(s, f"{API}/alphas/{alpha_id}", tries=3)
    if status != 200 or not isinstance(data, dict):
        return {}
    return data.get("is", {}) or {}


# 取证台账：随 result 回给调用方。execFile 那侧把子进程 stderr 整个丢掉，
# 没有这条台账就分不清「平台没给证据」与「取证代码根本没跑」（CLAUDE.md §1.6）
EVIDENCE_LOG = []
# 本轮是否被平台限流过（429）。有它才能把「通道被限流」与「这个 alpha 没数据」分开说，
# 也才能阻止调用方在批次为空时把确定性 mock 当成本轮结果。
RATE_LIMITED = [False]
# **这一条** GET 是不是被限流（get_json 每次进入清零、撞 429 置真）。
# RATE_LIMITED 是整轮累计，用它只能得出「本轮被限流过」；取证要回答的是「这条候选的
# 哪个证据位是被限流才没拿到的」—— round16 实测 8 条里 5 条 yearly=-1 全来自同一波 429，
# 没有这个位，它们与「平台真没有年度数据」在账上完全同形，而下一步动作相反。
LAST_LIMITED = False
# 取证 GET 的节奏：撞到 429 就抬一档，之后每次取数前先等这么多秒（上限 12s）。
# 取证不花仿真配额、只花时间，所以宁可慢，也不要交回一片 -1。
PACE_S = [0.0]
# 取证节奏锁（2026-11-17 并行收集引入）：collect_children 并行后多个线程会同时走进
# get_json 的节奏睡眠段 —— 若各睡各的，4 个线程同时醒来同时发请求，PACE_S 的
# 「相邻取数至少隔这么久」语义就被并行度稀释掉了。锁住**睡眠段**（不是请求本身）：
# 排队进入 → 睡 PACE_S → 出锁再发请求，相邻请求的起点间距仍 ≈ PACE_S，
# 与串行版行为对齐；等待时间本身靠并行重叠（这正是并行的收益）。
PACE_LOCK = threading.Lock()
# 取证等待的预算：从**第一次取证**起算，不是从进程启动起算。
# 原来按 PROC_START 起算是错的：一轮 8 条表达式光仿真就吃掉 240s+，等走到取证时
# 「截止」早已过 ⇒ tries 被压成 1 ⇒ 实测整批 checks=0（含 sharpe=1.51 的 A1NX6YWW），
# 于是这条链在真实批次上**永远拿不到平台证据**，gate 只能一律标未验证。
# 取证本身是几条 GET（不花仿真配额），给它独立预算才是它应有的形状。
PROC_START = time.time()
try:
    EVIDENCE_BUDGET_S = float(os.getenv("WQ_EVIDENCE_BUDGET_S", "240"))
except (TypeError, ValueError):
    EVIDENCE_BUDGET_S = 240.0
EVIDENCE_DEADLINE = None


def _evidence_deadline():
    """首次调用时落截止，之后所有候选共用同一道线（整批共用，不是每条的预算）。"""
    global EVIDENCE_DEADLINE
    if EVIDENCE_DEADLINE is None:
        EVIDENCE_DEADLINE = time.time() + EVIDENCE_BUDGET_S
    return EVIDENCE_DEADLINE


def _evidence_left():
    """取证预算还剩多少秒；**None = 还没开始取证**（截止线尚未落下）。
    存在的理由：这条预算此前只管 `get_checks` 的 tries，而 PACE 睡眠与后面两格
    （yearly / 数据集归属）都不看它 —— 于是慢节奏会把预算睡光，而睡光的后果是
    「整批拿不到证据」，账面读起来却像研究问题。有了这个读数才能：
    ① 睡眠不越过预算；② 越不过时那一格**明写没问**，而不是交回一个 -1。"""
    if EVIDENCE_DEADLINE is None:
        return None
    return EVIDENCE_DEADLINE - time.time()


def get_checks(s, alpha_id, tries=3, wait=35.0):
    """`/alphas/{id}/check` 是唯一权威口径：实测 self/prod 相关性就写在这份检查表里
    （SELF_CORRELATION value=0.1434 / PROD_CORRELATION value=0.5872），
    而 `/correlations/self|prod` 这两个端点对刚仿真完的候选回的是 200 + max:null ——
    拿它当证据就等于永远拿不到证据（本函数是那次读数的产物，不是推测）。

    返回 dict：self_corr / prod_corr / failed / warn / count / two_year_sharpe /
    sub_universe_sharpe / waited_s / pending。
    checks 还没生成（新仿真后约 1~2 分钟）时 count=0 且 pending=True，调用方必须按
    「未验证」处理 —— **但先等**：一次都不重试的话，任何「刚挖出来的」候选都永远是
    pending，于是整条链上不可能出现可提交（2026-09-28 实测 levY8gVO/rKOw50o9
    checks=0 就是这个形状），而「等一会儿再读」不花配额，只是慢。

    FAIL 名单原样带出：本地阈值门判不出 LOW_2Y_SHARPE 这类平台专有项，
    少了它就会把平台根本不接受的候选报成「可提交」。
    两年 Sharpe / 子域存活同样从这张表里按名字取（平台把数值写在 value 上），
    这样 gate 的 `two_year_sharpe_min` 与 harden 的子域判据才有真数据可读 ——
    那两个旋钮此前没有任何生产者。"""
    def val(name):
        for c in cs:
            if c.get("name") == name:
                v = c.get("value")
                return float(v) if isinstance(v, (int, float)) else None
        return None

    def scan(*keywords):
        """按「名字里含这些片段」取第一命中项的 value：检查项的准确名不止一种写法
        （LOW_2Y_SHARPE / LOW_SUB_UNIVERSE_SHARPE / SUB_UNIVERSE_SHAPE…），
        写死全名会在平台改名时静默变成「永远取不到」。"""
        for c in cs:
            nm = str(c.get("name") or "").upper()
            if all(k in nm for k in keywords):
                v = c.get("value")
                if isinstance(v, (int, float)):
                    return float(v)
        return None

    def scan_field(field, *keywords):
        """取第一命中项的**指定字段**（value 之外的 limit/year）。
        IS_LADDER_SHARPE 的判据是三值（语料第 20 条实证：value/limit/year，且
        turnover<30% 时 limit×0.85 生效）—— 只取 value 就把平台自己要的下限丢了，
        而那个下限不是常数，不能由我们在本地写死一个数顶替。"""
        for c in cs:
            nm = str(c.get("name") or "").upper()
            if all(k in nm for k in keywords):
                v = c.get(field)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    return float(v)
        return None

    cs = None
    waited = 0.0
    for attempt in range(max(1, int(tries))):
        try:
            r = s.get(f"{API}/alphas/{alpha_id}/check", timeout=20)
            if r.status_code == 200:
                _content = r.text
                if not _content or len(_content.strip()) == 0:
                    # 空响应 (CHECK_UNREADABLE bug): 平台偶发返回 200 + 空 body
                    print(f"  {alpha_id} check 端点返回空响应，重试...", file=sys.stderr)
                    cs = None
                else:
                    body = json.loads(_content) or {}
                inner = body.get("is") if isinstance(body.get("is"), dict) else body
                got = inner.get("checks")
                if isinstance(got, list) and len(got) > 0:
                    cs = got
                    break
        except Exception:
            cs = None
        if attempt + 1 < max(1, int(tries)):
            time.sleep(max(0.0, float(wait)))
            waited += max(0.0, float(wait))
    if cs is None:
        return {"self_corr": None, "prod_corr": None, "failed": [], "warn": [],
                "count": 0, "two_year_sharpe": None, "sub_universe_sharpe": None,
                "two_year_source": None, "ladder_limit": None, "ladder_year": None,
                "waited_s": waited, "pending": True}

    failed = [str(c.get("name")) for c in cs if str(c.get("result")).upper() == "FAIL"]
    warn = [str(c.get("name")) for c in cs if str(c.get("result")).upper() == "WARNING"]
    # 时间稳定性的**权威字段是 IS_LADDER_SHARPE**（语料 wq-brain-alpha-optimization 第 20 条
    # 实证：「以 IS_LADDER_SHARPE 为准（value/limit/year 三值）；LOW_2Y_SHARPE 是旧字段
    # 不可单独依赖」）。第十八轮实测正是这条救了读数：`1YX3WZQz` 的检查表里根本没有
    # LOW_2Y_SHARPE 行，只有 IS_LADDER_SHARPE FAIL value=0.89 limit=1.58 year=2 ⇒
    # 此前 scan("2Y","SHARPE") 取不到 ⇒ two_year_sharpe=-1 ⇒ gate 只能标「证据缺」，
    # 而平台其实把数值写在那儿 ——「未验证」与「验证过且不过」是两件事。
    two_y = scan("2Y", "SHARPE")
    ladder = scan("IS_LADDER", "SHARPE")
    ladder_limit = scan_field("limit", "IS_LADDER", "SHARPE")
    ladder_year = scan_field("year", "IS_LADDER", "SHARPE")
    # 平台不是每张表都写 IS_LADDER_SHARPE：只有 LOW_2Y_SHARPE 时（实测 zqbp6VkR 的
    # 检查表就是这一形状，two_year_source=LOW_2Y_SHARPE），按 IS_LADDER 取 limit 得到
    # None ⇒ 下游 harden 拿不到平台下限 ⇒ 又退化成「无实据」降级，而平台的 2Y 明明 PASS
    # 且数值就在表上。下限就写在 LOW_2Y_SHARPE 那一行（实测 limit=1.58），取它。
    if ladder_limit is None:
        ladder_limit = scan_field("limit", "2Y", "SHARPE")
    return {
        "self_corr": val("SELF_CORRELATION"),
        "prod_corr": val("PROD_CORRELATION"),
        "failed": failed,
        "warn": warn,
        "count": len(cs),
        "two_year_sharpe": two_y if two_y is not None else ladder,
        "two_year_source": "LOW_2Y_SHARPE" if two_y is not None else ("IS_LADDER_SHARPE" if ladder is not None else None),
        "ladder_limit": ladder_limit,
        "ladder_year": ladder_year,
        "sub_universe_sharpe": scan("SUB_UNIVERSE"),
        # 边际取平台 LOW_MARGIN 的 value —— 那张表里的数值就是 bp 口径。
        # 不用 IS 里那个 margin：实测它是比率形状（0.000062 这种），拿它去比
        # `margin_min_bp:10` 会把**每一条**候选判死（本轮实测 8/8 LOW_MARGIN，
        # 含 sharpe=1.51 的 A1NX6YWW）。单位不许我自己换算，换算就是造第二真相。
        "margin_bp": scan("MARGIN"),
        "waited_s": waited,
        "pending": False,
    }


def get_yearly_ok(s, alpha_id):
    """年度数据期：任一年 margin=0 → 0（红线 8 判死）；全非零 → 1；取不到 → -1（未验证）。

    两件事在这一版改掉，都是实测坐实的：
    ① **必须走 get_json**。此前它是全链唯一一处裸 `s.get`：同一条 alpha 单发返回 1，
       而在 8 条批次的取证节奏里返回 -1（429 被读成「这个 alpha 没有年度数据」）。
       「未验证」与「被限流」必须是两件事 —— 否则整批候选都只能标未验证，这条链上
       永远不可能出现可提交，而没人知道原因。
    ② **margin 按 schema 的列名定位，不写死下标**。平台把列名就写在同一个 body 里
       （实测：year, pnl, bookSize, longCount, shortCount, turnover, sharpe, returns,
       drawdown, margin, fitness, stage ⇒ margin 恰好第 10 列）。写死 row[9] 是拿一份
       没人维护的巧合当契约：平台加一列就静默错位，而错位后的值是 fitness 或 stage。
    """
    status, body, _ = get_json(s, f"{API}/alphas/{alpha_id}/recordsets/yearly-stats", tries=3)
    if status != 200 or not isinstance(body, dict):
        return -1
    rows = body.get("records") or body.get("data") or []
    props = (body.get("schema") or {}).get("properties") or []
    idx = None
    for i, p in enumerate(props):
        if str((p or {}).get("name") or "").lower() == "margin":
            idx = i
            break
    margins = []
    for row in rows:
        if isinstance(row, dict):
            m = row.get("margin")
        elif isinstance(row, (list, tuple)):
            if idx is None:
                # 没有 schema 就退回按列数找：只认「正好 10 列」这一种已知形状，
                # 其余一律不猜 —— 猜错会把 fitness 当 margin，那是一条假的判死依据。
                m = row[9] if len(row) == 10 else None
            else:
                m = row[idx] if len(row) > idx else None
        else:
            m = None
        try:
            if m is not None:
                margins.append(float(m))
        except (TypeError, ValueError):
            pass
    if not margins:
        return -1
    return 1 if all(v != 0 for v in margins) else 0


def attach_evidence(s, res, min_sharpe):
    """给过线候选补平台证据。一条候选要 3 个 GET，所以只取 sharpe 够高的：
    全量取会把整批拖过调用方的 660s 上限，那才是真丢数据。
    每一次判定（取了/跳过了/等了多久）都记进 EVIDENCE_LOG：调用方此前把子进程 stderr 整个
    丢掉，于是「平台没给证据」和「取证代码根本没跑」在返回体上长得一模一样。

    等 checks 生成再读（EVIDENCE_DEADLINE 是整批共用的截止，不是每条的预算）：
    不重试就永远拿不到证据 ⇒ gate 里任何「刚挖出来的」候选都只能标未验证，
    于是这条链上不可能出现可提交。等待不花配额，只花时间。"""
    if not res.get("ok"):
        return
    aid = res.get("alpha_id") or ""
    try:
        sh = float(res.get("sharpe") or 0)
    except (TypeError, ValueError):
        sh = 0.0
    if sh < float(min_sharpe):
        if aid:
            EVIDENCE_LOG.append(f"{aid} 未取证（sharpe={sh} < 门 {min_sharpe}）")
        return
    if not aid:
        return
    deadline = _evidence_deadline()
    left = deadline - time.time()
    tries = 6 if left > 120 else (4 if left > 80 else (2 if left > 25 else 1))
    ck = get_checks(s, aid, tries=tries, wait=35.0)
    # 如果相关性仍为 PENDING，再等一轮（2026-11-28 实测：EUR 高分 alpha 相关性计算更慢）
    if (ck["self_corr"] is None or ck["prod_corr"] is None) and left > 60:
        print(f"  {aid} 相关性 PENDING，再等 40s...", file=sys.stderr)
        time.sleep(40)
        ck = get_checks(s, aid, tries=2, wait=30.0)
    lim_checks = LAST_LIMITED
    res["self_corr"] = ck["self_corr"]
    res["prod_corr"] = ck["prod_corr"]
    res["checks_count"] = ck["count"]
    res["check_failed"] = ck["failed"]
    res["check_warning"] = ck["warn"]
    res["checks_pending"] = bool(ck["pending"])
    res["checks_waited_s"] = ck["waited_s"]
    res["two_year_sharpe"] = ck["two_year_sharpe"]
    if ck.get("two_year_source"):
        res["two_year_source"] = ck["two_year_source"]
        res["ladder_limit"] = ck.get("ladder_limit")
        res["ladder_year"] = ck.get("ladder_year")
    res["sub_universe_sharpe"] = ck["sub_universe_sharpe"]
    res["margin_bp"] = ck.get("margin_bp")
    # yearly 这一格此前**完全不看预算**（tries 只夹过 get_checks）：PACE 拖满之后它照样发 GET，
    # 拿回来的 -1 与「平台真没有年度数据」在账上同形。现在剩得不够就不问，
    # 并把「没问」单独记进 evidence_skipped —— 「没问」与「问了而平台说没有」下一步动作相反。
    skipped = []
    left_yearly = _evidence_left()
    if left_yearly is None or left_yearly > 15:
        res["yearly_ok"] = get_yearly_ok(s, aid)
        lim_yearly = LAST_LIMITED
    else:
        res["yearly_ok"] = -1
        lim_yearly = False
        skipped.append("yearly")
    res["evidence_skipped"] = skipped
    # 「这条候选的哪个证据位是被限流才没拿到的」必须单独可读出：整轮累计的 RATE_LIMITED
    # 只能说明「本轮被打过」，说明不了这一格的 -1 该不该重取。
    limited_bits = ([] if not lim_checks else ["checks"]) + ([] if not lim_yearly else ["yearly"])
    if limited_bits:
        res["evidence_limited"] = limited_bits
    line = (f"{aid} 取证: self={ck['self_corr']} prod={ck['prod_corr']} yearly={res['yearly_ok']} "
            f"2y={ck['two_year_sharpe']} sub={ck['sub_universe_sharpe']} "
            f"checks={ck['count']}{'(pending, 等 ' + str(int(ck['waited_s'])) + 's)' if ck['pending'] else ''} "
            f"FAIL={ck['failed'] or '无'} WARN={len(ck['warn'])}"
            + (f" ｜ 限流导致未取到: {'/'.join(limited_bits)}" if limited_bits else "")
            + (f" ｜ 预算不足未问: {'/'.join(skipped)}" if skipped else ""))
    EVIDENCE_LOG.append(line)
    print(f"  {line}", file=sys.stderr, flush=True)


def poll_child(s, child_id, max_wait=240, interval=6):
    """轮询**子**模拟直到拿到 alpha 或进入终态。

    父模拟的 status 会先于 children 全部完成就翻成 COMPLETE —— 原代码只 GET 子模拟一次，
    于是「还没跑完的子模拟」被当成「child RUNNING 无 alpha_id」记成失败行，再被映射层
    整条丢掉：实测投 6 条只回 1 条，其余 5 条的配额花掉了却没人去读结果。
    这里等到拿到 alpha 为止；超时也如实带回最后一个响应（由调用方按「未取到」处理）。

    **先问再等**：一进循环就 `sleep(6)` 意味着「子已完成」这一最常见情形也要等 6 秒。
    一条批次里的子是一起跑的，父翻 COMPLETE 时它们基本都已落定 ⇒ 这 6s 是纯排队，
    8 条一批就是 48s，而这些秒数正是从取证预算（EVIDENCE_BUDGET_S=240）里扣走的 ——
    排队排掉的每一秒都直接换成一片 -1。"""
    deadline = time.time() + max(1, int(max_wait))
    last = {}
    while True:
        # ★ 走 `get_json`（自带 429 识别 + 退避重试 + PACE_S 节奏），不再手写 `s.get(...).json()`
        #   —— 操作员实战反馈：**直连这条路径多次 st=0（三次重试全败）**，而同一会话下
        #   `/data-fields` 与 `wq_submit.py` 全部正常 ⇒ 不同路径的容错差异是真实存在的，
        #   而这里正是「等子批出 alpha」的关键路径，失败=整条结果作废。
        #   get_json 的返回是 (status, data, rate_limited)，data 为 None 时按「还没好」继续等。
        # ★★ 2026-10-07 修一个**我引入的**等待放大（操作员 B5 反馈「sharpe=None 持续 20+ 分钟」逼出来的）：
        #   `poll_child` 的循环**本身就是重试**（max_wait=240s、每轮 sleep interval），
        #   而 `get_json` 默认 `tries=3, wait=20` ⇒ 单次取数失败会在**内层**多等 3×20=60 秒。
        #   两层重试相乘 ⇒ 平台一慢，等待被放大一个量级（8 条一批就是 8×60 秒纯等待）。
        #   ⇒ 轮询路径必须 `tries=1, wait=1`：**重试交给外层循环**，内层只管「问一次」。
        #   这也保住了原注释里那句「先问再等」的语义：问一次、快回、循环里再等。
        _st, cr, _limited = get_json(s, f"{API}/simulations/{child_id}", tries=1, wait=1, pace=False)
        if isinstance(cr, dict):
            last = cr
            if last.get("alpha"):
                return last
            if str(last.get("status", "")).upper() in CHILD_TERMINAL_STATUSES:
                return last
        if time.time() >= deadline:
            break
        # 自适应间隔（2026-11-17）：子批随父批一起完成 ⇒ 首拍几乎总是命中，
        # 后段的固定 6s 纯属对已终态的批反复敲门；爬到 12s 封顶，等待预算不变。
        time.sleep(_poll_backoff(i, interval, interval * 2.0))
        i += 1
    return last


def parent_reason(parent):
    """从父响应里抠平台给的原因；没有就如实说没有（别只报「父 ERROR」）。
    2026-10-08 测试员：混合批整批 ERROR 无原因，排障全靠猜。"""
    if not isinstance(parent, dict):
        return ""
    for k in ("message", "error", "reason", "detail"):
        v = parent.get(k)
        if isinstance(v, str) and v.strip():
            return f"平台原因: {v.strip()[:200]}"
        if isinstance(v, dict):
            import json as _json
            return f"平台原因: {_json.dumps(v, ensure_ascii=False)[:200]}"
    return "平台未给原因"


def _children_of(parent):
    """从父响应里取 children。单条提交时父响应**直接含 alpha 字段**（裸对象语义），
    此时把父 id 当作唯一的 child —— run_chunk 与 resume_parent 都必须按同一口径取，
    否则「单条提交」这条路在续查时会变成「无 children」。"""
    children = parent.get("children", [])
    if not children and parent.get("alpha"):
        children = [parent.get("id", "")]
    return children


def collect_children(s, children, exprs, settings, region, universe,
                     evidence_min_sharpe=1.25, overrides=None, pstatus="", loc=""):
    """把父批给出的 children 逐个轮成结果行。run_chunk 与 resume_parent 共用这一份 ——
    续查路径如果另写一遍收集逻辑，两条路的记账口径迟早分叉。

    children 比表达式少 = 平台没给这几条开子模拟（或父响应还没填完）。原代码按下标
    一一对应，于是多出来的表达式**静默消失**：调用方看到的是「本批回了 N 条」，而它提交
    的是 M 条（M>N），配额已经花掉。缺的每条都要有一条诚实的失败行。"""
    if len(children) < len(exprs):
        print(f"  ⚠ 父批次只给了 {len(children)} 个 children，本批提交 {len(exprs)} 条 ⇒ 缺口按未取回记账",
              file=sys.stderr, flush=True)
    # 缺口行先记账（不进并行池 —— 它们没有子模拟可轮）：results 按提交顺序占位，
    # 每个 worker 只写自己的下标 ⇒ 池子怎么调度，输出顺序都与提交顺序一致。
    results = [None] * len(exprs)
    jobs = []
    for idx, expr in enumerate(exprs):
        if idx >= len(children):
            results[idx] = {"expr": expr, "ok": False, "error": f"父 {pstatus} 未返回该表达式的子模拟（children={len(children)} < 提交 {len(exprs)}）"}
            continue
        jobs.append((idx, expr, children[idx]))

    def _collect_one(job):
        """单条子模拟：轮询 → 终态/无 alpha/无 IS 各自诚实记账 → 证据与原子标注。
        并行与串行走的是这同一份逐条逻辑 —— 写两遍的话记账口径迟早分叉
        （与本函数头注「续查路径不另写一遍」同一条纪律）。"""
        idx, expr, child_id = job
        try:
            cr = poll_child(s, child_id)
        except Exception as e:
            return idx, {"expr": expr, "ok": False, "error": f"child {child_id} 请求失败: {e}"}
        cstatus = cr.get("status", "")
        # 与 poll_child 共用同一份终态名单，并按大写归一（平台回 "FAIL"/"Fail" 都算终态）。
        # 名单分叉过的代价见 CHILD_TERMINAL_STATUSES 处注释：漏 FAIL ⇒ 丢平台原文 + 白扣配额。
        if str(cstatus).upper() in CHILD_TERMINAL_STATUSES:
            # 平台把原因写在 message/error 里，只报「child ERROR」等于把唯一能自查的东西丢掉：
            # 2026-09-28 一轮 9 条全灭，账面只有 "child ERROR"，真相（winsorize 的第二参
            # 必须写成具名 std=4）是另跑探针才问出来的。失败行必须自带原因。
            reasons = []
            for k in ("message", "error", "result", "reason"):
                val = cr.get(k)
                if isinstance(val, str) and val.strip():
                    reasons.append(val.strip())
                elif isinstance(val, dict):
                    reasons.append(json.dumps(val, ensure_ascii=False)[:200])
            detail = "；".join(dict.fromkeys(reasons)) or "平台未给原因（响应里没有 message/error）"
            return idx, {"expr": expr, "ok": False, "error": f"child {cstatus}: {detail[:300]}"}
        alpha_id = cr.get("alpha", "")
        if not alpha_id:
            return idx, {"expr": expr, "ok": False, "error": f"child {cstatus} 无 alpha_id"}
        rd = fetch_alpha_is(s, alpha_id)
        if not rd:
            return idx, {"expr": expr, "ok": False, "error": f"alpha {alpha_id} 无 IS"}
        row = {
            "expr": expr, "ok": True, "warning": cstatus == "WARNING",
            "alpha_id": alpha_id,
            "sharpe": rd.get("sharpe"), "fitness": rd.get("fitness"),
            "turnover": rd.get("turnover"), "returns": rd.get("returns"),
            "longCount": rd.get("longCount"), "shortCount": rd.get("shortCount"),
            "margin": rd.get("margin"),
            "region": region, "universe": universe,
            "status": "UNSUBMITTED", "engine": "brain",
            # 只在真有按条覆盖时记账：事后要能回答「这条过线的 neutralization 是不是
            # SECTOR」，否则修复变体与原条在库里长得一模一样，配方归因就没了依据。
            **({"settings_used": merge_settings(settings, (overrides or {}).get(expr))[0]}
               if (overrides or {}).get(expr) else {}),
        }
        attach_evidence(s, row, evidence_min_sharpe)
        annotate_atom(s, row, settings)
        return idx, row

    # 并行收集（2026-11-17）：子批是一起跑的，串行逐条轮询等于把 N 条的等待时间
    # 首尾相接 —— 一批 4 条平均各花 40s 就是 ~2.5 分钟纯排队，这些秒数全从取证
    # 预算（EVIDENCE_BUDGET_S=240）与调用方超时里扣走。并行只重叠「等待」，
    # 不新增请求总数；取证 GET 的节奏语义由 PACE_LOCK 保住（见其定义处注释）。
    # 并行度 = WQ_CHILD_JOBS（缺省 4，上限 8；=1 时走原串行路径，行为零变）。
    _cj = str(os.getenv("WQ_CHILD_JOBS", "4") or "4").strip()
    workers = max(1, min(8, int(_cj) if _cj.isdigit() else 4))
    if workers > 1 and len(jobs) > 1:
        print(f"  子模拟收集并行 {workers}×（{len(jobs)} 条）", file=sys.stderr, flush=True)
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for idx, row in pool.map(_collect_one, jobs):
                results[idx] = row
    else:
        for job in jobs:
            idx, row = _collect_one(job)
            results[idx] = row
    return results


def resume_parent(s, loc, exprs, settings, region, universe,
                  evidence_min_sharpe=1.25, overrides=None):
    """从一个**已知的父 location** 续查结果，**不重新提交**（不花配额）。

    存在的理由：父批 TIMEOUT 或进程断线时，配额已经花掉、alpha 可能已经算完，而原实现
    只把「无 children」这句话回给调用方 —— 唯一的续查句柄就这么丢了（GLB 8 条找不回即此因）。
    现在 run_chunk 的失败行会带 `parent=<loc>`，把那个 loc 交给本函数即可把结果捞回来。
    返回形状与 run_chunk 一致：(results, remaining)；续查无从得知剩余配额，故 remaining="?"。
    """
    parent = poll_parent(s, loc, max_wait=int(os.getenv("WQ_PARENT_WAIT_S", "900")))
    pstatus = parent.get("status", "")
    children = _children_of(parent)
    if not children:
        return [{"expr": e, "ok": False,
                 "error": f"父 {pstatus} 无 children｜{parent_reason(parent)}｜parent={loc}"} for e in exprs], "?"
    return collect_children(s, children, exprs, settings, region, universe,
                            evidence_min_sharpe, overrides, pstatus, loc), "?"


def run_chunk(s, exprs, settings, region, universe, evidence_min_sharpe=1.25, overrides=None, on_submit=None):
    """提交一批表达式，轮询，收集每条结果。返回 (results, remaining)"""
    # 算子预检：一条用了平台没有的算子（如 ts_min/ts_max）会让父批 ERROR、兄弟子批
    # 全 CANCELLED，配额照扣、alpha id 丢。名单在提交**前**过一遍，坏条剔出来单独回，
    # 好的照常提交 —— 别为了隔离失败把整批都退回去。
    preflight_failed = []
    # ★ 2026-10-14 PYTHON 旁路（与 wq_vault._preflight 同款）：预检是 FASTEXPR 语法
    #   校验器，会把 Python 源码的 import/def/nanmean 全判「不在名单/字段」——PYTHON
    #   批跳过两道（语法问题由平台报 ERROR，探针已实测编译路径通）。
    py_batch = str((settings or {}).get("language") or "").upper() == "PYTHON"
    if (not py_batch) and op_preflight_enabled() and exprs:
        bad = [(e, scan_operators(e)[0]) for e in exprs]
        bad = [(e, u) for e, u in bad if u]
        if bad:
            bad_set = set()
            for e, u in bad:
                bad_set.add(e)
                print(f"  ⚠ 算子预检拦下（本地名单无此算子）：{u}｜{e[:70]}", file=sys.stderr, flush=True)
                preflight_failed.append({"expr": e, "ok": False,
                                         "error": f"算子预检拦截：{u} 不在 BRAIN 核心算子名单（{len(BRAIN_OPERATOR_NAMES)} 件）内"})
            exprs = [e for e in exprs if e not in bad_set]
    if not exprs:
        return preflight_failed, "?"
    # ── 字段预检（2026-10-08，操作员 anl39/IND）────────────────────────────
    # 算子预检只看函数名：字段名不在目录里它看不见，平台照样把整批 ERROR 连坐
    # （anl39_* 系列在 IND 不存在 ⇒ 同批 10 条全灭、配额照扣）。提交前用
    # /data-fields 精确核对每个字段；**只有「确定不存在」才拦** —— field_exists
    # 的 None（限流/查不到）= 未知，照常放行（T-78「未验证 ≠ 通过」的同族纪律）。
    # 字段 GET 走 FIELD_ROW_CACHE 批次级缓存 ⇒ 同轮重复字段零额外请求；
    # 确需跳过用 WQ_SKIP_FIELD_PREFLIGHT=1。
    if (not py_batch) and s is not None and field_preflight_enabled() and exprs:
        fbad, exprs = field_preflight(s, exprs, settings, region, universe)
        preflight_failed = preflight_failed + fbad
    if not exprs:
        return preflight_failed, "?"
    # ★ 切片提交（programmer-requests #11/#12：平台 multi-sim 单批上限 10，>10 整批 400 连坐）。
    #   run_chunk 此前直接把整份 exprs 交给 submit_chunk ⇒ 11+ 条必 400 全灭、配额照扣。
    #   这里在提交前按 CHUNK_SIZE 切片，每批递归走完整 preflight/poll/collect；≤10 条走原路径不变。
    if len(exprs) > CHUNK_SIZE:
        aggregated, last_rem = [], "?"
        for ci, chunk in enumerate([exprs[i:i + CHUNK_SIZE] for i in range(0, len(exprs), CHUNK_SIZE)]):
            print(f"  [run_chunk] 切片批 {ci + 1}（{len(chunk)} 条，≤{CHUNK_SIZE}）", file=sys.stderr, flush=True)
            sub_res, rem = run_chunk(s, chunk, settings, region, universe,
                                     evidence_min_sharpe, overrides, on_submit)
            aggregated.extend(sub_res)
            last_rem = rem
        return preflight_failed + aggregated, last_rem
    loc, err, remaining = submit_chunk(s, exprs, settings, overrides)
    # ★ on_submit（2026-10-07，操作员 B4）：**拿到 Location 立刻回调**，不等轮询结束。
    #   B4 的机制：调用方（wq_vault 同步 launch）把「提交+轮询」封在 run_chunk 里，
    #   中途被宿主超时打断时**连 Location 都没留下** ⇒ out 文件没落、collect 也拉不回，
    #   平台已经算出来的那 3 条结果就此丢失（实测 b1254）。
    #   这个钩子让调用方能在**拿到句柄的那一刻**就落盘 ⇒ 中断后可凭 loc 续拉。
    #   回调异常不许影响主流程（它只是"提前记一笔"）。
    if loc and on_submit:
        try:
            on_submit(loc, remaining)
        except BaseException as e:                                   # noqa: BLE001
            # ★ 2026-10-11 实战：回调里 load() 撞队列文件损坏抛 SystemExit——它不是
            #   Exception 子类，这里此前接不住 ⇒ 直接炸穿 run_chunk → 发射线程全体
            #   崩溃、同轮其余批次滞留。回调只是"提前记一笔"，任何异常（含
            #   SystemExit/KeyboardInterrupt）都不许影响主流程；loc 由调用方旁路兜底。
            print(f"  [on_submit] 回调失败（不影响本轮发射）：{e}", file=sys.stderr, flush=True)
    if err:
        return preflight_failed + [{"expr": e, "ok": False, "error": err} for e in exprs], remaining
    print(f"  批量提交 {len(exprs)} 条，配额剩余={remaining}，等待完成...", file=sys.stderr, flush=True)
    parent = poll_parent(s, loc, max_wait=int(os.getenv("WQ_PARENT_WAIT_S", "900")))
    pstatus = parent.get("status", "")
    children = _children_of(parent)
    if not children:
        # 出口必须成对返回：此前这里只回一个 list，调用方 `chunk_results, chunk_remaining = run_chunk(...)`
        # 直接抛 "too many values to unpack (expected 2)"，整批真实结果（父超时前的 submission）
        # 被 except 吞成一句 error，GLB 8 条就是这么丢的（2026-09-29 实测 out.json 仅 91 字节）。
        # parent location 必须交出去：父 TIMEOUT/ERROR 时子批可能仍在跑、或随后被平台补建，
        # 只回「无 children」等于把唯一能续查的句柄丢掉 —— 拿这个 loc 调 resume_parent 即可捞回。
        return preflight_failed + [{"expr": e, "ok": False,
                                    "error": f"父 {pstatus} 无 children｜{parent_reason(parent)}｜parent={loc}"} for e in exprs], remaining
    results = collect_children(s, children, exprs, settings, region, universe,
                               evidence_min_sharpe, overrides, pstatus, loc)
    # ── 整批全失败 ⇒ 自动二分定位坏条（2026-10-07，操作员实战 P1）──
    # 现象（KOR b1151）：10 条 preflight 全 CLEAR、**单条能出结果**（GrOd6aWo sh=0.58），
    #   整批却 CANCELLED 且平台不给原因。坏条不在算子预检名单里（那是另一类），
    #   只能靠「拆开重投」把它找出来 —— 此前这要人工逐条单发。
    #
    # 为什么只在**全失败**时二分：部分失败不该重投（好条已经拿到结果，重投浪费轮次），
    #   而全失败说明这一批里**至少有一条坏**把兄弟全连坐了。
    # 为什么安全（配额）：**提交失败不扣回测额度**（平台只对跑成功的计费），
    #   所以二分重投的成本是时间不是配额 —— 这也是操作员「坏条不烧配额」那套手法的依据。
    # 递归到 len(exprs) == 1 停：单条失败就是它自己坏，再拆没有信息量。
    # ★ 2026-10-08（测试员混合批实测）：父级 ERROR/FAILED = 平台结构性拒绝（同因连坐），
    #   二分重投每一腿都会以同样方式 ERROR —— 只烧时间不产信息（实测傻等 2 小时）。
    #   二分只服务「父 COMPLETE 但兄弟被连坐 CANCELLED」那类坏条定位。
    if (os.getenv("WQ_BISECT", "1") != "0" and pstatus not in ("ERROR", "FAILED")
            and len(exprs) > 1
            and results and not any(r.get("ok") for r in results)):
        mid = len(exprs) // 2
        print(f"  整批 {len(exprs)} 条全失败 ⇒ 自动二分定位（{mid}+{len(exprs)-mid}）"
              f"，仅重投坏条那一半", file=sys.stderr, flush=True)
        left, _ = run_chunk(s, exprs[:mid], settings, region, universe,
                            evidence_min_sharpe, overrides)
        right, _ = run_chunk(s, exprs[mid:], settings, region, universe,
                             evidence_min_sharpe, overrides)
        good = [r for r in left + right if r.get("ok")]
        bad = [r for r in left + right if not r.get("ok")]
        print(f"  二分结果：好 {len(good)} 条 / 坏 {len(bad)} 条"
              + (f" ⇒ 坏条 {[r.get('expr', '')[:36] for r in bad]}" if bad else ""),
              file=sys.stderr, flush=True)
        return preflight_failed + left + right, remaining
    return preflight_failed + results, remaining


def run_batches(s, chunks, settings, region, universe, evidence_min_sharpe=1.25,
                overrides=None, parallel=1):
    """多批次编排：每批走 run_chunk（提交→轮询→收集→取证），批间按 parallel 流水线并发。

    谁在用：brain_client.main()（/api/wq/digging 的 python 通道）与 auto_digger.py ——
    并发编排此前在两边各写一份（auto_digger 是「全量并发提交再全量并发轮询」，
    main 是逐批串行），行为还不一样；收编成这一份后，两边同一模型：
      · parallel=1：逐批串行（main 的历史行为，缺省零变）；
      · parallel>1：ThreadPoolExecutor 流水线（auto_digger 的历史并发形状），
        pool.map 保序 ⇒ 收账顺序 = 提交顺序，账面与串行版一致。
    平台 multi-sim 并发上限 8 批；超发由 submit_chunk 的 429 退避自适应兜住，
    所以这里只把 parallel 夹在 1..8，不做更细的令牌桶。
    """
    all_results = []
    last_remaining = None

    def _one(chunk):
        return run_chunk(s, chunk, settings, region, universe, evidence_min_sharpe, overrides)

    def _absorb(rows, remaining):
        nonlocal last_remaining
        if remaining and remaining != '?':
            last_remaining = remaining
        for cr in rows:
            if cr.get("ok"):
                print(f"  ✓ {cr['expr'][:50]}: sharpe={cr.get('sharpe')} fit={cr.get('fitness')}", file=sys.stderr, flush=True)
            else:
                print(f"  ✗ {cr['expr'][:50]}: {cr.get('error', '')[:80]}", file=sys.stderr, flush=True)
        all_results.extend(rows)

    if parallel > 1 and len(chunks) > 1:
        print(f"  批次流水线并发 {parallel}×（{len(chunks)} 批；平台 multi-sim 并发上限 8，超发由 429 退避自适应）",
              file=sys.stderr, flush=True)
        with ThreadPoolExecutor(max_workers=parallel) as pool:
            per = list(pool.map(_one, chunks))
        for ci, (rows, remaining) in enumerate(per):
            print(f"\n=== 批次 {ci + 1}/{len(chunks)}（{len(chunks[ci])} 条）===", file=sys.stderr, flush=True)
            _absorb(rows, remaining)
    else:
        for ci, chunk in enumerate(chunks):
            print(f"\n=== 批次 {ci + 1}/{len(chunks)}（{len(chunk)} 条）===", file=sys.stderr, flush=True)
            rows, remaining = _one(chunk)
            _absorb(rows, remaining)
    return all_results, last_remaining


def get_json(s, url, params=None, tries=3, wait=20, pace=True):
    """带限流识别的 GET。

    `pace=False`：**只取重试与 429 退避，不吃 PACE_S 节奏**。
      轮询路径（等子批出 alpha）必须用它 —— 那个循环本身有 interval 等待，
      再叠一层取证节奏会让每轮慢一倍（实测取证节奏起步 2s）。
      「统一走请求层」要统一的是**容错**（重试 + 识别 429），不是**节流**。"""
    """带限流识别的 GET：返回 (status, data, rate_limited)。
    429 必须与「404 / 空 body」分开 —— 三者此前都落到同一个「取不到」分支，
    于是限流被读成「这个 alpha 没有 IS」，批次为空，调用方再把确定性 mock 当成本轮结果。
    实测本机确实会连发 429（`{"message":"API rate limit exceeded"}`）。

    每次进入都清 `LAST_LIMITED`：调用方要能问「**这一条**证据是不是被限流才没拿到」，
    而不是只能看到整轮的累计值（round16 实测：8 条候选里 5 条 yearly=-1，全部来自
    同一波 429 —— 没有这个位，它们与「平台真没有年度数据」在账上长得一模一样）。
    撞上 429 就把 `PACE_S` 抬高一档并在下一次取数前等：取证不花仿真配额，只花时间，
    而节奏自适应比固定 2s 间距少烧重试。"""
    # ★ 2026-10-08（操作员 probe1）：相对路径必须当场炸。requests 对 "alphas/{id}"
    # 这种漏了斜杠/漏了 API 前缀的相对串不报错，urllib3 拼出 platform.brain.../api/
    # <相对串> 之后 http.client 再静默剥掉 authority ⇒ 返回 200 + 上一个端点的 body，
    # 调用方把「张冠李戴的数据」当成真结果入了账。看着成功、实际是错的 —— 这种失败
    # 形态比 404 危险得多，必须在请求前拦下并点名调用方栈。
    if not str(url).startswith("http"):
        raise ValueError(
            "get_json 拒发相对路径 %r（必须以 http 开头的绝对 URL）；调用栈：\n%s"
            % (url, "".join(traceback.format_stack(limit=6)[:-1])))
    global LAST_LIMITED
    LAST_LIMITED = False
    if pace and PACE_S[0] > 0:
        # 节奏睡眠**不许越过取证预算**：睡满 12s 而预算只剩 3s，后果是这一格与后面
        # 所有格一起拿不到，而调用方看到的是一片 -1（读起来像「平台没证据」）。
        # 宁可只等剩余的那点、甚至不等，也别把预算睡光 —— 没问与问了拿不到，
        # 前者由 evidence_skipped 点名，不至于冒充成平台的裁决。
        # ★ 并行取证下睡眠段必须串行（PACE_LOCK，2026-11-17）：collect_children 并行后
        #   多线程若各睡各的，会在同一时刻集体醒来集体发请求，PACE_S「相邻取数至少隔
        #   这么久」的语义被并行度稀释殆尽。锁住睡眠段（不锁请求本身）⇒ 相邻请求起点
        #   仍隔 ≈ PACE_S，限流面与串行版一致；等待时间靠线程重叠省下来 —— 这正是并行收益。
        with PACE_LOCK:
            left = _evidence_left()
            pause = PACE_S[0] if left is None else min(PACE_S[0], max(0.0, left))
            if pause > 0:
                time.sleep(pause)
    for i in range(tries):
        try:
            r = s.get(url, params=params, timeout=30)
        except Exception:
            if i < tries - 1:
                time.sleep(wait)
                continue
            return 0, None, False
        if r.status_code == 429:
            ra = r.headers.get("Retry-After")
            try:
                pause = int(ra) if ra else wait
            except (TypeError, ValueError):
                pause = wait
            print(f"  限流 429，等 {pause}s 后重试（{i + 1}/{tries}）", file=sys.stderr, flush=True)
            LAST_LIMITED = True
            # 撞过 429 就把后面所有取数整体放慢（累加到 2→4→8→12s 封顶）：
            # 一批候选的证据是 3×N 个 GET，固定 2s 间距在 N=8 时必然踩限流，
            # 而限流换来的是一片 -1 —— 那些 -1 会一直挂在 evidence_missing 上，
            # 让「这条链跑不出可提交」看起来像研究问题，其实是被自己打爆的。
            PACE_S[0] = min(12.0, max(2.0, PACE_S[0] * 2 if PACE_S[0] > 0 else 2.0))
            if i < tries - 1:
                time.sleep(pause)
                continue
            RATE_LIMITED[0] = True
            return 429, None, True
        if r.status_code == 200:
            try:
                return 200, r.json(), False
            except Exception:
                return 200, None, False
        return r.status_code, None, False
    return 0, None, False


# 分组名会出现在 group_* 的第二个参数位上，但它们不是 data-field —— 不排掉就会被当成
# 「字段不存在」而误拦合法表达式（这条名单只用于排除，不构成任何「存在」的断言）。
GROUPING_KEYWORDS = {
    "industry", "subindustry", "market", "sector", "country", "exchange",
    "region", "top250percent", "bottom25percent", "minmax", "rank", "zscore",
}


def expr_fields(expr):
    """表达式里的字段候选：不是函数（**去掉空白后**紧跟左括号的都算函数）、不是数字、
    不在分组名名单里。此前这里写的是「只有遇空白才看下一个字符」，于是 `ts_mean(` 这种
    紧贴写法被当成字段 ⇒ 预检会把**每一条**表达式都判成「字段不存在」而全部拦下
    （真机 --preflight 跑出来才看见：unknown 里出现了 ts_mean/ts_rank/ts_zscore）。"""
    out = []
    s = str(expr)
    for m in re.finditer(r"[A-Za-z_][A-Za-z0-9_]*", s):
        tok = m.group(0)
        rest = s[m.end():].lstrip()
        if rest.startswith("("):
            continue
        # ★ 2026-10-08（操作员 b1707/b1693/b1700 实测）：具名参数不是字段 ——
        #   `winsorize(x, std=4)` 里的 std 被当字段查目录 ⇒ 必不存在 ⇒ 好表达式
        #   被预检整批误拦。标识符后紧跟单个 '='（且不是 '=='）⇒ 关键字实参名，跳过。
        if rest.startswith("=") and not rest.startswith("=="):
            continue
        if tok.isdigit() or tok in GROUPING_KEYWORDS:
            continue
        out.append(tok)
    return sorted(set(out))


# 同一个 `/data-fields?search=<field>` 在一轮里被**两处**要：投前验证问「这个字段存在吗」，
# 数据集归属问「这个字段属于哪个数据集」—— 而平台回的就是同一行，`dataset` 本来就写在那一行里。
# 原形状是两处各问一次，再乘上候选数（annotate_atom 每条都问一遍自己的字段），于是一轮 8 条
# 表达式要发 8×F 次取证 GET（F=每条 2~6 个字段，实测可达 40+ 次），而这批 GET 正是 429 的来源
# —— 换来的却是 PACE_S 抬到 12s 与一片 -1（T-90 记的就是这条链）。
# 收成一处取数 + 批次级缓存后：一轮里不同字段各问一次（=F），preflight 问过的那些
# 在 annotate_atom 里直接命中缓存，**零额外 GET**。
FIELD_ROW_CACHE = {}

# ★ 2026-10-12（第三发预检假红 b5382/b5383）：非 TOP 主池（ILLIQUID_MINVOL1M 等）的
#   /data-fields 目录整个是空的——search 'close' 都 count=0（TOP3000 同查 count=6014）。
#   field_row 会对 results 合法且无命中判「确定不存在」⇒ 该类 universe 下任何字段都被
#   误吞。目录死 ≠ 字段不存在（78ZR9daO 平台档案实锤 ILLIQUID universe 可回测）——
#   canary 探一次 close：目录死 ⇒ 本 region/universe/delay 全部按「未知」放行（T-78）。
_UNIVERSE_DIR_DEAD = {}
_UNIVERSE_DIR_OK = {}


def _universe_dir_alive(s, region, universe, delay):
    key = (str(region).upper(), str(universe).upper(), str(delay))
    if key in _UNIVERSE_DIR_DEAD:
        return False
    if key in _UNIVERSE_DIR_OK:
        return True
    ok, row = field_row(s, "close", region, universe, delay)
    if ok and row is None:          # 平台真的搜过且连 close 都没有 ⇒ 目录死
        _UNIVERSE_DIR_DEAD[key] = True
        return False
    if ok and row is not None:
        _UNIVERSE_DIR_OK[key] = True
        return True
    return True                     # 查不动（限流）= 未知，按活处理，逐字段自然放行


def field_row(s, field, region, universe, delay, instrument_type="EQUITY"):
    """按精确名取该字段在目录里的那一行。返回 (查得动吗, 那一行或 None)。
    「查得动」与「这一行存在」必须是两件事（`field_exists` 靠后者判不存在，
    而取不到时**不许**判不存在 —— T-78 那条「未验证 ≠ 通过」的同族）：
    所以第一个位False 时第二个位None 的含义是「不知道」，不是「没有」。
    取不到时**不写缓存**：把一次限流缓存成整轮未知，等于自己制造 -1。"""
    key = (str(field), str(region).upper(), str(universe).upper(), str(delay), instrument_type)
    if key in FIELD_ROW_CACHE:
        return FIELD_ROW_CACHE[key]
    # 用 search=<field> 精确比对返回的 id：DEU/TOP500 全量是 **10000 条字段 = 200 页**，
    # 建整张目录表既慢又必然撞限流（实测 limit=100 直接 400 "pagination limit too high"，
    # 平台上限是 50）。search 一次一条，批次里通常只有 2~6 个不同字段。
    status, body, _ = get_json(s, f"{API}/data-fields", params={
        "region": region, "universe": universe, "instrumentType": instrument_type,
        "delay": delay, "search": field, "limit": 50, "offset": 0,
    }, tries=2)
    if status != 200 or not isinstance(body, dict):
        return False, None
    # ★ 2026-10-08：响应体不合法（无 results 列表，如 200 空体软限流）= **未知**，
    #   不是「确定不存在」。旧写法对任何 200-without-exact-match 都判死 ——
    #   测试的 FakeSession 与平台的 200 空体都会命中，好条被字段预检整批误吞
    #   （brain 回归 3 红就是它咬出来的）。只有 results 是合法列表且精确名确实
    #   不在其中，才允许判「确定不存在」（此时平台真的搜过了）。
    results = body.get("results")
    if not isinstance(results, list):
        return False, None
    for it in results:
        if str(it.get("id") or "") == field:
            FIELD_ROW_CACHE[key] = (True, it)
            return (True, it)
    # results 合法且精确名不在 ⇒ 平台真的搜过这一页，这个精确名字不存在
    FIELD_ROW_CACHE[key] = (True, None)
    return (True, None)


def field_exists(s, field, region, universe, delay, instrument_type="EQUITY"):
    """单个字段是否存在于该 region/universe/delay 的目录里（转调 field_row，不再各问一次）。
    返回 True/False；**取不到（限流或非 200）返回 None = 未知**，调用方必须照提交。"""
    ok, row = field_row(s, field, region, universe, delay, instrument_type)
    if not ok:
        return None
    return row is not None


def field_preflight(s, exprs, settings, region, universe):
    """提交前字段预检（2026-10-08，操作员 anl39/IND）。返回 (bad_rows, good_exprs)。

    为什么：算子预检只看函数名，**字段名不在目录里它看不见** —— anl39_* 系列在 IND
    不存在，提交后平台把整批 ERROR 连坐（10 条全灭、配额照扣）。run_chunk 在
    submit_chunk 之前调本函数，把坏条剔出来单独记账，好条照常提交。

    口径：**只有「确定不存在」（field_exists 返回 False）才拦**；None（限流/查不到）
    = 未知，照常放行 —— 误拦合法表达式的代价（白等一轮 + 人工排查）远高于放过去让
    平台兜底（T-78「未验证 ≠ 通过」的同族纪律）。字段 GET 走 FIELD_ROW_CACHE 批次级
    缓存，同轮重复字段零额外请求；确需跳过用 WQ_SKIP_FIELD_PREFLIGHT=1。
    """
    if not exprs or not field_preflight_enabled():
        return [], list(exprs)
    delay = (settings or {}).get("delay", 1)
    # 目录死探针（2026-10-12 b5382/b5383）：非 TOP 主池 /data-fields 目录整个为空，
    # 逐字段核对会把合法表达式全部误判「确定不存在」。目录死 ⇒ 直接放行。
    if not _universe_dir_alive(s, region, universe, delay):
        return [], list(exprs)
    bad, good = [], []
    for e in exprs:
        # 按基名核对（vXXX_ 变体归一，见 field_base_name）：同基名变体共享一次查询，
        # 报错也报基名 —— 操作员按基名查目录/删语料都是一步到位。
        missing = sorted({field_base_name(f) for f in expr_fields(e)
                          if field_exists(s, field_base_name(f), region, universe, delay) is False})
        if missing:
            print(f"  ⚠ 字段预检拦下：{','.join(missing)} 不在 {region}/{universe} d{delay} 目录｜{e[:70]}",
                  file=sys.stderr, flush=True)
            bad.append({"expr": e, "ok": False,
                        "error": "字段预检拦截：%s 不在 %s/%s d%s 字段目录（提交必被平台连坐整批）"
                                 % (",".join(missing), region, universe, delay)})
            continue
        # ★ VECTOR/event 类型检查（2026-10-09 操作员 b2542/b2544）：event 类字段的
        #   type=VECTOR，必须 vec_avg()/vec_sum() 聚合后才能用 —— 直接塞进 ts_* 算子
        #   平台把整批 CANCELLED 连坐。field_row 缓存命中零额外请求。
        vec_bad = []
        for f in expr_fields(e):
            base = field_base_name(f)
            _ok_known, row = field_row(s, base, region, universe, delay)
            if _ok_known and row and str(row.get("type") or "").upper() == "VECTOR":
                if not re.search(r"vec_\w+\s*\([^)]*\b" + re.escape(f) + r"\b", e):
                    vec_bad.append(base)
        if vec_bad:
            print(f"  ⚠ 字段预检拦下：{','.join(vec_bad)} 是 VECTOR/event 字段，需 vec_avg()/vec_sum() 聚合｜{e[:70]}",
                  file=sys.stderr, flush=True)
            bad.append({"expr": e, "ok": False,
                        "error": "字段预检拦截：%s 是 VECTOR/event 字段——直接用会整批 CANCELLED，"
                                 "必须先 vec_avg()/vec_sum() 聚合（b2542/b2544 实测）" % ",".join(vec_bad)})
            continue
        # ★ GROUP 类型字段检查（2026-10-11 bug4 复盘中新发现）：GROUP 字段（如
        #   `top2000_factor1_group*_score`）的单位是 Unit[Group:N]，只能进 group_neutralize /
        #   group_rank / group_zscore 这类接 group unit 的算子；塞进 ts_covariance/ts_zscore
        #   等普通算子，平台把整批 ERROR 连坐（vault_usa_clu 8/8 全灭，实测报错
        #   Incompatible unit ... expected Unit[], found Unit[Group:1]）。
        #   判定：表达式里出现 GROUP 字段、但整条表达式没有任何 group_* 算子 ⇒ 必死，拦下。
        grp_bad = []
        for f in expr_fields(e):
            base = field_base_name(f)
            _ok_known, row = field_row(s, base, region, universe, delay)
            if _ok_known and row and str(row.get("type") or "").upper() == "GROUP":
                if not re.search(r"\bgroup_\w+\s*\(", e):
                    grp_bad.append(base)
        if grp_bad:
            print(f"  ⚠ 字段预检拦下：{','.join(grp_bad)} 是 GROUP 字段，需 group_* 算子（group_rank/group_neutralize/group_zscore）｜{e[:70]}",
                  file=sys.stderr, flush=True)
            bad.append({"expr": e, "ok": False,
                        "error": "字段预检拦截：%s 是 GROUP 字段——单位 Unit[Group:N] 只能进 group_* 算子，"
                                 "塞进 ts_*/rank 等普通算子会整批 ERROR 连坐（vault_usa_clu 实测）" % ",".join(grp_bad)})
            continue
        good.append(e)
    return bad, good


def dataset_of_row(row):
    """从目录那一行里取数据集 id。平台在这张表里把数据集写成**对象**
    `dataset={'id': 'pv1', 'name': ...}`，而不是字符串 —— 直接 str() 会把整个 dict 的 repr
    当数据集名用。那不只是难看：同一数据集若以不同键序出现就会算成两个数据集，
    于是「本来已是 ATOM」的候选被误判成跨数据集（而 ATOM 是免检门，
    误判方向恰好是「该放行的没放行」，比反过来更难被发现）。"""
    if not isinstance(row, dict):
        return None
    ds = row.get("dataset_id") or row.get("dataset")
    if isinstance(ds, dict):
        ds = ds.get("id") or ds.get("name")
    return str(ds) if ds else None


# 语料红线 14（008_Single_Dataset 官方背书）：**只用一个数据集**的表达式（下面这 6 个
# 分组字段除外）免 IS Ladder，只看 last 2Y —— 第十八轮实测那三条 IS_LADDER_SHARPE FAIL
# 的候选正好都是两数据集（`net_market_share_std_rescaled` × `volume`(pv1)）。
# 而库里 60 条 alpha **没有一条带 dataset_id**（0/60），所以整条链此前根本说不出
# 「这条是不是 ATOM」，也就没法朝 ATOM 去构造 —— 这是研究侧的缺口，不是接线侧的。
GROUPING_FIELDS = {"country", "exchange", "market", "sector", "industry", "subindustry"}


def field_dataset_map(s, fields, region, universe, delay):
    """字段 → dataset id。**转调 field_row**（同一个 search 请求、同一份批次缓存），
    所以 preflight 问过的字段在这一格是零 GET。取不到就不填：
    **宁可缺这一位，也不猜一个数据集名** —— 猜错会把双数据集的表达式标成 ATOM，
    而 ATOM 是免检门，那就是替平台开一条放行路。"""
    out = {}
    for f in fields:
        if f in GROUPING_FIELDS:
            continue
        ok, row = field_row(s, f, region, universe, delay)
        if not ok or row is None:
            continue
        ds = dataset_of_row(row)
        if ds:
            out[f] = ds
    return out


def datasets_of_expr(field_datasets, fields):
    """按字段归属算出这条表达式实际用了哪几个数据集（分组字段不计，见上面注释）。"""
    ids = []
    for f in fields:
        if f in GROUPING_FIELDS:
            continue
        ds = (field_datasets or {}).get(f)
        if ds and ds not in ids:
            ids.append(ds)
    return ids


def annotate_atom(s, res, settings):
    """给这一条候选补「用了哪几个数据集 / 是不是 ATOM」。
    只在证据位齐了之后做（attach_evidence 已经按 sharpe 下限筛过），一次一条字段 search，
    批次里通常 2~6 个不同字段 —— 不花仿真配额，只花时间。
    而 preflight 与候选之间**共用同一份 FIELD_ROW_CACHE**（见 field_row 上方注释）：
    同一批表达式里重复出现的字段在这里不再发 GET。
    预算见底时这一格整块跳过并记进 evidence_skipped：ATOM 是免 IS Ladder 的宽松门，
    「没查」绝不能长成「查过且不是 ATOM」，反之也不能为了补这一位把整轮取证拖死。"""
    if not res.get("ok"):
        return
    left = _evidence_left()
    if left is not None and left <= 10:
        res.setdefault("evidence_skipped", [])
        if "atom" not in res["evidence_skipped"]:
            res["evidence_skipped"].append("atom")
        return
    expr = res.get("expr") or ""
    fields = sorted(expr_fields(expr))
    if not fields:
        return
    fd = field_dataset_map(s, fields, str(settings.get("region") or res.get("region") or ""),
                           str(settings.get("universe") or res.get("universe") or ""),
                           settings.get("delay", 1))
    if not fd:
        return  # 一个都没查到 ⇒ 留空（未知），不许标成 ATOM
    res["field_datasets"] = fd
    ids = datasets_of_expr(fd, fields)
    res["dataset_ids"] = ids
    res["is_atom"] = len(ids) == 1
    EVIDENCE_LOG.append(f"{res.get('alpha_id')} 数据集: {'+'.join(ids) or '未知'}"
                        f"{'（ATOM ⇒ 免 IS Ladder）' if res.get('is_atom') else ''}")


def discover_fields(s, dataset_id, region, universe, delay, limit, offset=0):
    """列一个数据集在该区/宇宙下的字段（`/data-fields?dataset=` 的 `id` 是权威形状：
    实测那是**对象** {'id': 'pv1', 'name': ...}，所以两边都认）。
    存在的理由：语料红线 24① 说撞 PROD_CORR 之后「调参、中性化、truncation 都无效，
    必须换数据类别」，而 wq/scope 的 PATH_B 在此之前**根本没有列出字段的能力**
    （只能返回空表 + 一句「数据源未配置」）⇒ 那句判据在图里无法执行，
    修复舱只能给建议。这个方法不提交任何仿真，只读目录。

    `offset` 不是装饰：这个端点的默认序**实测是字母序**，所以「取前 N 条」拿到的永远是
    一个数据集的字母头 —— 第二十二、二十三轮因此连吃两次弱结果
    （`ai_equity_alpha` 的 accounting_forensics_* 一族、`fundamental23` 的 accounts_payable 一族，
    八条 ATOM 候选 sharpe 全在 0.18 以下）。拿字母头当「这个数据集的代表样本」下结论，
    会得到「这个类别不行」的假判据，而真相是我只看了一眼目录的第一屏。"""
    params = {
        "region": region, "universe": universe, "delay": delay, "instrumentType": "EQUITY",
        "limit": min(50, max(1, int(limit))), "offset": max(0, int(offset)),
    }
    if dataset_id:
        # 实测只有 `dataset.id` 真在过滤；`dataset=` 与 `datasets=` 都回 200 但**把条件当没看见**
        # （同一条 euro_equity_imbalance：`dataset=` 回来的是 ai_equity_alpha/fundamental23 混列，
        # `dataset.id=` 才只回 euro_equity_imbalance；`dataset_id=` 直接 400）。
        # 这不能含糊：下游（wq/scope）会照着这份清单写「只用了 1 个数据集 ⇒ 构造出来就是 ATOM」，
        # 而 ATOM 是免 IS Ladder 的宽松门 —— 过滤器假生效就是替平台开一条免检路。
        params["dataset.id"] = dataset_id
    status, body, _ = get_json(s, f"{API}/data-fields", params=params, tries=3)
    if status != 200 or not isinstance(body, dict):
        return None, []
    rows = []
    dropped = 0
    for it in (body.get("results") or []):
        # 数据集名走同一个 dataset_of_row（对象/字符串两形状只在一处解释，§0 硬规则 2）
        ds = dataset_of_row(it)
        if not it.get("id"):
            continue
        # 再按返回值自己核对一遍：万一参数名又改了，宁可少给几条，也不把跨数据集的清单
        # 当成单数据集交下去（宁可漏报，不可假报 —— 本仓红线 29 的同一条判据）。
        if dataset_id and str(ds or "") != dataset_id:
            dropped += 1
            continue
        rows.append({"id": str(it.get("id")), "name": str(it.get("name") or ""),
                     "dataset": str(ds or ""), "type": str(it.get("type") or "")})
    if dropped:
        print(f"  ⚠ 目录里 {dropped} 条不属于 {dataset_id}，已丢掉（过滤器可疑）", file=sys.stderr, flush=True)
    return body.get("count"), rows


def quarter_start_utc():
    """本季度起点（UTC，零点）。平台 Pyramid 是**季度重置**机制（用户 2026-10-01 实测反馈：
    Q4 点刷新，矩阵仍显示 Q3 点过的格）—— 每季度点亮的越多，季度结算奖励越多。"""
    now = datetime.datetime.now(datetime.timezone.utc)
    qmonth = ((now.month - 1) // 3) * 3 + 1
    return datetime.datetime(now.year, qmonth, 1, tzinfo=datetime.timezone.utc)


def quarter_label():
    now = datetime.datetime.now(datetime.timezone.utc)
    return f"{now.year}-Q{(now.month - 1) // 3 + 1}"


def fetch_pyramid_matrix(s):
    """拉「点亮矩阵」（平台 genius 页 Pyramid alpha distribution）的快照。

    数据源是 2026-09-29 只读探针实测钉死的（七发探针，全程 GET 零仿真）：
      · 无专门的 genius/pyramid 端点 —— 每条 alpha 自带
        `pyramids=[{name:"REGION/D<delay>/<CATEGORY>", multiplier}]`，
        这就是格子归属的真身，展开计数即矩阵；
      · 统计口径 = `status=ACTIVE`（已提交、仍亮着的；DECOMMISSIONED 是季度
        结算退役的，不再点亮）。filter 直传生效 —— 实测本账号 147 条 ACTIVE
        两页拉完；无 filter 时该端点有「只显示前 1000 条」的硬上限（offset 越界
        回 400「Cannot display more than the first 1,000 alphas」），而 count
        恒回 10000 是平台假数字 —— 所以按 filter 拉不是优化，是唯一正确的路；
      · 分类缩写映射来自 `/data-categories`（17 条，id 大写 = pyramids 第三段）。

    **季度口径（T-141，2026-10-01 实测修正）**：`status=ACTIVE` 只是「平台上还活着的
    alpha」—— 探针实锤本账号 148 条 ACTIVE 里 147 条 dateSubmitted 在历史季度
    （2026-04 ~ 2026-09），而平台的 Pyramid 奖励**按季度结算**（每 3 个月重置，
    季内点亮越多奖励越多），pyramids 字段跨季累积、旧 alpha 并不随换季退役
    （DECOMMISSIONED 全库只有 4 条）⇒ 只按 ACTIVE 聚合，Q4 点刷新看到的还是
    Q3 的战功。正确口径 = **ACTIVE ∧ dateSubmitted ≥ 本季起点**（提交时刻算战功，
    不用 dateCreated —— 创建后可能压很久才提交）。拿不到 dateSubmitted 的条目
    **不计入**（宁可漏一格，不拿旧数据冒充本季战功）。

    返回 (cells, categories, source_count, market_grid, quarter)：
      cells = [{region, category, delay, alphaCount}]；categories = [{id, name}]；
      market_grid = [{region, delays[]}] —— 矩阵的**列骨架**（哪些市场组合存在）；
      quarter = {label, start, scanned, in_scope, dropped} —— 季度口径读数，让界面
      说得出「这是本季的矩阵」与「过滤掉了多少历史条目」。
    只读 GET，零仿真提交。"""
    qstart = quarter_start_utc()

    # 1) 分类表：genius 页 17 行的行头全名在这里。
    #    实测该端点回**裸数组**（不是 {results:[...]}）——首版照抄 dict 形状解析,
    #    isinstance 判否后静默落空,categories=0 而界面读不出「没拿到」与「是空」的区别。
    status, body, _ = get_json(s, f"{API}/data-categories", params={"instrumentType": "EQUITY"}, tries=3)
    categories = []
    raw_cats = (body.get("results") if isinstance(body, dict) else body) or []
    for it in raw_cats:
        if isinstance(it, dict) and it.get("id"):
            categories.append({"id": str(it["id"]), "name": str(it.get("name") or it["id"])})

    # 2) 已提交 alpha 全量：filter=status=ACTIVE + next 指针翻页；
    #    聚合时按 dateSubmitted ≥ 本季起点过滤（季度口径见头注）。
    counter = {}
    source_count = 0
    in_scope = 0
    dropped = 0
    url = f"{API}/users/self/alphas"
    params = {"status": "ACTIVE", "limit": 100, "offset": 0}
    for _page in range(20):
        status, body, _ = get_json(s, url, params=params, tries=3)
        if status != 200 or not isinstance(body, dict):
            break
        recs = body.get("results") or []
        source_count += len(recs)
        for it in recs:
            # 季度过滤：按提交时刻。解析不了的条目不计入（fail-closed：宁可漏一格，
            # 不拿一条时间不明的历史 alpha 冒充本季战功）。
            ds = it.get("dateSubmitted") or it.get("dateCreated")
            try:
                d = datetime.datetime.fromisoformat(str(ds))
                if d.tzinfo is None:
                    d = d.replace(tzinfo=datetime.timezone.utc)
                if d < qstart:
                    dropped += 1
                    continue
            except (ValueError, TypeError):
                dropped += 1
                continue
            in_scope += 1
            for p in it.get("pyramids") or []:
                if not isinstance(p, dict):
                    continue
                parts = str(p.get("name") or "").split("/")
                # 名字形状 = REGION/D<delay>/<CATEGORY>（如 EUR/D1/PV）；
                # 一条 alpha 可以同时点亮多个格子（实测一条同时挂 PV 和 OTHER）
                if len(parts) != 3 or not parts[0] or not parts[1].startswith("D") or not parts[2]:
                    continue
                key = (parts[0].upper(), parts[2].upper(), parts[1][1:])
                counter[key] = counter.get(key, 0) + 1
        nxt = body.get("next")
        if not nxt:
            break
        url, params = str(nxt), None
    cells = [{"region": r, "category": c, "delay": d, "alphaCount": n}
             for (r, c, d), n in sorted(counter.items())]
    quarter = {
        "label": quarter_label(),
        "start": qstart.date().isoformat(),
        "scanned": source_count,
        "in_scope": in_scope,
        "dropped": dropped,
    }
    return cells, categories, source_count, MARKET_GRID, quarter


# 矩阵列骨架：平台市场结构（哪些 region 支持哪些 delay）， genius 页所有用户同构。
# 来源 = 用户提供的 genius 页实拍（2026-09-29，2026-Q3 窗口）：13 个 region 共 18 列，
# 其中 USA/ASI/CHN/JPN/GBR 有 D0 双列，其余只有 D1。列在这里的**全部组合都要渲染**
# （没提交过的格 = 0），否则矩阵只画「有数据的格」，D0 整列消失 —— 那是显示缺陷，
# 不是 API 拿不到（147 条本来就全量在手）。
MARKET_GRID = [
    {"region": "USA", "delays": ["0", "1"]},
    {"region": "GLB", "delays": ["1"]},
    {"region": "EUR", "delays": ["1"]},
    {"region": "ASI", "delays": ["0", "1"]},
    {"region": "CHN", "delays": ["0", "1"]},
    {"region": "KOR", "delays": ["1"]},
    {"region": "HKG", "delays": ["1"]},
    {"region": "JPN", "delays": ["0", "1"]},
    {"region": "AMR", "delays": ["1"]},
    {"region": "IND", "delays": ["1"]},
    {"region": "MEA", "delays": ["1"]},
    {"region": "DEU", "delays": ["1"]},
    {"region": "GBR", "delays": ["0", "1"]},
]


def preflight_exprs(s, exprs, region, universe, delay):
    """投前字段验证（`preflight_fields` 这个面板开关此前**全仓零消费者** —— 标着「投前验证」
    却没人做，字段写错要等烧掉配额、仿真静默失败才看得见）。
    返回 (可检性 bool, rows)；rows = [{expr, fields, unknown}]。"""
    cache = {}
    rows = []
    checked_any = False
    for e in exprs:
        unknown = []
        for f in expr_fields(e):
            if f not in cache:
                cache[f] = field_exists(s, f, region, universe, delay)
            checked_any = checked_any or (cache[f] is not None)
            if cache[f] is False:
                unknown.append(f)
        rows.append({"expr": e, "fields": expr_fields(e), "unknown": unknown})
    if not checked_any:
        return False, []
    return True, rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--preflight", action="store_true",
                    help="只做投前字段验证（读 /data-fields），一条仿真都不提交")
    args = ap.parse_args()

    with open(args.input, "r", encoding="utf-8-sig") as f:
        req = json.load(f)

    email, password = find_credentials()
    if not email or not password:
        result = {"ok": False, "error": "无凭据", "results": []}
    else:
        try:
            s = login(email, password)
            region = req.get("region", "KOR")
            universe = pick_universe(region, req.get("universe", ""))
            exprs = req.get("expressions", [])
            delay = req.get("delay", 1)
            decay = req.get("decay", 5)
            neut = req.get("neutralization", "SUBINDUSTRY")
            settings = build_settings(region, universe, delay, decay, neut)
            # 按表达式的设置覆盖（修复变体的 settings_hint 经 /api/wq/digging 下传）。
            # 只在真带覆盖时打这一行：每轮都说「0 条带覆盖」是把噪声当信息的做法。
            overrides = {str(k): v for k, v in (req.get("settings_overrides") or {}).items()
                         if isinstance(v, dict) and v}
            if overrides:
                print(f"按条设置覆盖：{len(overrides)} 条表达式（{sorted({tuple(sorted(v.keys())) for v in overrides.values()})}）",
                      file=sys.stderr, flush=True)
            # 证据下限由调用方给（/api/wq/digging 的 sharpe_th），缺省 1.25：低于它的候选
            # gate 本来就不放行，取证据是白烧 3 个 GET 并把整批拖向调用方的 660s 上限。
            evidence_floor = float(req.get("evidence_min_sharpe") or 1.25)

            # 续查模式：拿一个**已知的父 loc** 去读结果，一条仿真都不提交。
            # 父批 TIMEOUT / 进程断线时配额已经花掉、alpha 可能已经算完，用它把那批捞回来；
            # 入口就在 run_chunk 的失败行里（`｜parent=<loc>`），也是 GLB 8 条当初丢掉的句柄。
            resume_loc = str(req.get("resume_parent") or "")
            if resume_loc:
                if not exprs:
                    result = {"ok": False, "mode": "resume",
                              "error": "续查需要 expressions：子批是按提交顺序对齐的，没有它无法归属结果",
                              "results": []}
                else:
                    rows, remaining = resume_parent(s, resume_loc, exprs, settings, region, universe,
                                                    evidence_floor, overrides)
                    result = {"ok": True, "mode": "resume", "parent": resume_loc,
                              "region": region, "universe": universe,
                              "remaining": remaining, "results": rows}
                with open(args.output, "w", encoding="utf-8") as f:
                    json.dump(result, f, ensure_ascii=False, indent=2)
                return

            # 字段发现模式：按数据集列字段（读目录，不提交仿真）。
            # 只有当调用方**没有**给表达式时才走这条路，否则会被误当成「批次为空」的失败。
            if req.get("discover_dataset") is not None and not exprs:
                cnt, rows = discover_fields(s, str(req.get("discover_dataset") or ""), region, universe,
                                            delay, int(req.get("discover_limit") or 50),
                                            int(req.get("discover_offset") or 0))
                result = {
                    "ok": True, "mode": "discover", "region": region, "universe": universe,
                    "dataset": str(req.get("discover_dataset") or ""),
                    "catalog_ok": cnt is not None, "count": cnt, "fields": rows,
                    "note": (f"列到 {len(rows)} 个字段（数据集 {req.get('discover_dataset') or '全部'}，未提交任何仿真）"
                             if cnt is not None else "取不到 /data-fields ⇒ 不据此说「这个数据集没有字段」"),
                }
                with open(args.output, "w", encoding="utf-8") as f:
                    json.dump(result, f, ensure_ascii=False, indent=2)
                return

            # 点亮矩阵模式：拉 Pyramid alpha distribution（genius 页）快照。
            # 与 discover 同款的前置信息：只读 GET、零仿真提交；聚合口径与格子
            # 归属的真身见 fetch_pyramid_matrix 头注（2026-09-29 七发探针实测；
            # 2026-10-01 T-141 加季度口径 —— status=ACTIVE 只是「活着」，
            # 本季战功还要 dateSubmitted ≥ 本季起点，否则 Q4 看到的还是 Q3 的塔）。
            if req.get("pyramid_matrix"):
                cells, categories, src, market_grid, quarter = fetch_pyramid_matrix(s)
                result = {
                    "ok": True, "mode": "pyramid",
                    "cells": cells, "categories": categories, "source_count": src,
                    "market_grid": market_grid,
                    "quarter": quarter,
                    "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "note": (f"Pyramid 本季快照（{quarter['label']}）:{quarter['in_scope']} 条本季提交"
                             f"（另扫描 {quarter['dropped']} 条历史季度条目不计入），点亮 {len(cells)} 格"
                             "(数据源 /users/self/alphas?status=ACTIVE,未提交任何仿真)"),
                }
                with open(args.output, "w", encoding="utf-8") as f:
                    json.dump(result, f, ensure_ascii=False, indent=2)
                return

            # 预检模式：读一份字段清单就收工，一条仿真都不提交
            if args.preflight:
                ok_cat, rows = preflight_exprs(s, exprs, region, universe, delay)
                result = {
                    "ok": True, "mode": "preflight", "region": region, "universe": universe,
                    "catalog_ok": ok_cat, "rows": rows,
                    "note": ("已取字段清单并逐条标注未知字段（未提交任何仿真）" if ok_cat
                             else "取不到 /data-fields ⇒ 无法预检；不据此判字段不存在"),
                }
                with open(args.output, "w", encoding="utf-8") as f:
                    json.dump(result, f, ensure_ascii=False, indent=2)
                print(f"preflight: {len(rows)} 条表达式，catalog_ok={ok_cat}", file=sys.stderr, flush=True)
                return

            # `preflight_fields` 这个面板开关此前**全仓零消费者**（executors 把它塞进 payload，
            # 后端与客户端都不读）—— 于是 KR 数据集专属字段能在 DEU 被原样提交，
            # 烧掉配额再静默失败。现在：取到清单才拦，取不到就照提交并说明没检成。
            preflight_skipped = []
            if str(req.get("preflight_fields", "true")).lower() != "false":
                ok_cat, rows = preflight_exprs(s, exprs, region, universe, delay)
                if ok_cat:
                    preflight_skipped = [{"expr": r["expr"], "unknown": r["unknown"]}
                                         for r in rows if r["unknown"]]
                    if preflight_skipped:
                        drop = {x["expr"] for x in preflight_skipped}
                        exprs = [e for e in exprs if e not in drop]
                        print(f"预检拦下 {len(preflight_skipped)} 条（字段不在 {region}/{universe} 清单内，未提交）",
                              file=sys.stderr, flush=True)
                    if not exprs:
                        result = {"ok": False, "region": region, "universe": universe,
                                  "error": "投前字段验证：所有表达式的字段都不在该区清单里，未提交任何仿真"
                                           "（这不算「挖了没过线」，一条都没跑）",
                                  "results": [], "preflight_skipped": preflight_skipped}
                        with open(args.output, "w", encoding="utf-8") as f:
                            json.dump(result, f, ensure_ascii=False, indent=2)
                        return

            # 切 chunk（≤4/批）；单条不数组包装
            chunks = [exprs[i:i+CHUNK_SIZE] for i in range(0, len(exprs), CHUNK_SIZE)]
            print(f"共 {len(exprs)} 条，分 {len(chunks)} 批（每批≤{CHUNK_SIZE}）", file=sys.stderr, flush=True)

            # 并发口径（2026-11-17）：n_jobs 由请求体下传（挖掘引擎/面板旋钮，与
            # executors.ts 受限并发池、family-defs 的 n_jobs widget 同一词），env
            # WQ_CHUNK_PARALLEL 兜底；缺省 1 = 原串行行为零变。此前的串行模型是
            # 「一批提交→等完→下一批」：父批 8 分钟 × N 批 = 全程线性叠加，而平台
            # multi-sim 并发上限是 8 批（executors.ts 同一口径）——上限内的并行
            # 是纯吞吐，超发由 submit_chunk 的 429 退避自适应兜住。
            # 编排收口到 run_batches（auto_digger 与本入口共用一份；单条批也走它 ——
            # submit_chunk 对 1 条本就裸对象、_children_of 对裸父本就把父当唯一 child，
            # 这里此前那支「单条特路」是与 run_chunk 平行的第二份实现，删）。
            _nj = req.get("n_jobs") if req.get("n_jobs") is not None else os.getenv("WQ_CHUNK_PARALLEL")
            try:
                parallel = max(1, min(8, int(_nj) if _nj is not None else 1))
            except (TypeError, ValueError):
                parallel = 1
            chunks = [exprs[i:i + CHUNK_SIZE] for i in range(0, len(exprs), CHUNK_SIZE)]
            print(f"共 {len(exprs)} 条，分 {len(chunks)} 批（每批≤{CHUNK_SIZE}）", file=sys.stderr, flush=True)
            all_results, last_remaining = run_batches(
                s, chunks, settings, region, universe,
                evidence_min_sharpe=evidence_floor, overrides=overrides, parallel=parallel)

            if not any(r.get("ok") for r in all_results) and RATE_LIMITED[0]:
                # 一条都没成功 + 本轮被限流过 ⇒ 这是「通道被限流」，不是「挖了没过线」。
                # 必须报 ok:false：调用方那句 `real ?? mock 兜底` 会凭空造出一份候选，
                # 于是界面上看到「跑了 N 条没过关」，而真相是一条都没跑成。
                result = {"ok": False, "rate_limited": True, "region": region, "universe": universe,
                          "error": "BRAIN 限流（HTTP 429）：本轮未取到任何 IS/证据，未产出候选"
                                   "——这不是「挖了没过线」，一条也没跑成",
                          "results": all_results, "evidence_log": EVIDENCE_LOG[-40:]}
                with open(args.output, "w", encoding="utf-8") as f:
                    json.dump(result, f, ensure_ascii=False, indent=2)
                return

            result = {"ok": True, "region": region, "universe": universe,
                      "results": all_results, "engine": "brain",
                      "quota_remaining": last_remaining,
                      "evidence_log": EVIDENCE_LOG[-40:],
                      # 部分拦下也要说：`preflight_skipped` 原来只在「全被拦下」那条分支里带出来，
                      # 于是投 6 条、预检拦 5 条、平台只回 1 条时，应用侧读到的就是「本轮 1 条没过线」——
                      # 那 5 条根本没提交仿真（第九轮实测 stderr 原文「预检拦下 5 条」）。
                      # 计数的三个数缺一不可：投了几条 / 拦了几条 / 提交了几条。
                      "submitted": len(exprs),
                      "requested": len(req.get("expressions") or []),
                      "preflight_skipped": preflight_skipped}
        except Exception as e:
            result = {"ok": False, "error": str(e), "results": []}

    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()


def probe_channel(s, region='KOR', universe='TOP600'):  # 2026-11-14 改小宇宙：USA TOP3000 主队列独堵会造成假死判
    """通道健康定界探针（2026-11-14 加入）：跑一条历史上从未失败的简单表达式，
    返回 (status, alpha_id|None)。ERROR/CANCELLED ⇒ 平台计算时窗死（当日停发射），
    COMPLETE ⇒ 数据/表达式问题。用法：发射前单发一发判死活。"""
    settings = build_settings(region, universe, 1, 5, 'SUBINDUSTRY', truncation=0.08)
    loc, err, rem = submit_chunk(s, ['rank(ts_decay_linear(ts_backfill(returns, 120), 5))'], settings)
    u = loc if str(loc).startswith('http') else f'{API}/simulations/{loc}'
    import time as _t
    for _ in range(10):
        st, j, _h = get_json(s, u)
        if isinstance(j, list):
            j = j[0] if j else {}
        stt = (j.get('status') or j.get('result', {}).get('status') if isinstance(j, dict) else None) if isinstance(j, dict) else None
        if stt in ('COMPLETE', 'ERROR'):
            kids = j.get('children') or []
            if stt == 'COMPLETE' and kids:
                ku = kids[0] if str(kids[0]).startswith('http') else f'{API}/simulations/{kids[0]}'
                st2, ch, _h2 = get_json(s, ku)
                return 'OK', (ch or {}).get('alpha')
            return stt, None
        _t.sleep(18)
    return 'TIMEOUT', None


# ── 「这条可提交吗」的门槛唯一读口（Python 侧，2026-11-15 补齐）────────────────
# 为什么现在才补：`region-gates.json` 的 `_why` 与 TS 侧 `thresholds.ts` 都写着
# 「Python 侧 brain_client.gate_for 共读这一份」，但 `git log -S "def gate_for" --all`
# 从来没有这个函数 —— 8 个节点（wq_stock_ready / wq_ammo / wq_provenance /
# mine_sweep / wq_region_rank / wq_resim_list / wq_verdict / wq_transplant）
# 与 3 个测试一直在 import 一个不存在的接口，其中 `wq_stock_ready` 是工作流里
# 「0/4 时唯一出路」的三条件交集节点，等于整条策略路线从代码层就是断的。
_GATES_TABLE = None


def _gates_table():
    """机读 wq-blueprint/region-gates.json（与 TS 侧 thresholds.ts 同一份）。

    读不到 / 三段被改坏 ⇒ 返回 {}。调用方一律 `gate_for(...) or {}` 自行 fail-closed
    退 2，绝不退回一份内嵌常数 —— 那等于把提交闸交给一份不存在的表
    （与 thresholds.ts 的三条判据同口径）。"""
    global _GATES_TABLE
    if _GATES_TABLE is not None:
        return _GATES_TABLE
    table = {}
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        path = os.environ.get("WQ_GATES_JSON") or os.path.join(
            os.path.dirname(here), "region-gates.json")
        with open(path, "r", encoding="utf-8") as f:
            raw = json.load(f)
        if (isinstance(raw, dict)
                and all(isinstance(raw.get(k), dict) for k in ("default", "delay0", "regions"))):
            table = raw
    except (OSError, ValueError):
        pass
    _GATES_TABLE = table
    return table


def gate_for(region=None, delay=None):
    """取某一档门槛：delay=0 走 `delay0`，其余走 `default`；region 覆盖按区合并。

    返回键：sh / fit / y2 / to / to_min / pc / sc / robust，外加区级覆盖
    （CHN 的 y2=2.07、conc、robust_ratio_low/high；GLB 的 sub_region_sharpe），
    以及 `basis` 标出这一档取自表的哪一段 —— 让读数带出处，别把「本地判过」
    读成「平台会收」。无参调用回默认档（mine_sweep 的 `G = bc.gate_for()`）；
    delay 允许字符串（wq_resim_list 传 `"1"`）。表读不到回 {}，不拿默认值顶。
    """
    t = _gates_table()
    if not t:
        return {}
    try:
        is_d0 = delay is not None and float(delay) == 0
    except (TypeError, ValueError):
        is_d0 = False
    base = t["delay0"] if is_d0 else t["default"]
    key = str(region or "").strip().upper()
    ov = t["regions"].get(key) or {}
    g = dict(base)
    g.update(ov)
    g["basis"] = "region-gates:%s%s" % ("delay0" if is_d0 else "default",
                                        "+" + key if ov else "")
    return g
