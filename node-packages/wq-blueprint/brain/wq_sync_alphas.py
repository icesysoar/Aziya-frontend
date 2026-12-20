"""wq_sync_alphas.py — 账号同步：从 BRAIN 平台拉取账号下全部 Alpha
============================================================================
移植自旧项目 Alpha Node/web/server/alpha_sync.py 的「账号同步」核心链路。
实测校准（2026-09-29 真机）：/users/self/alphas 纯 offset 分页**硬上限 1000 条**
（offset>=1000 报 400 "Cannot display more than the first 1,000 alphas"），
账号总量可能上万 ⇒ 必须移植旧项目 F057 的**时间窗口切片 + 服务端 filter**：
  · filter 参数名 = 直传 `dateCreated>` / `dateCreated<`（旧项目三步验证法
    验证过的格式，UTC ISO 串 `YYYY-MM-DDTHH:MM:SS+00:00`）
  · 窗口内 count<=900 → offset 分页直接拉完；count>900 → 时间二分递归
    （比旧项目固定 5 天窗口更稳健：不爆量也不空转）

按本仓宪法收编：
  · 凭据复用 brain_client.find_credentials()（env 兜底 + data/wq-brain/
    credentials.json，__file__ 上溯定位——禁硬编码绝对路径，§2.6）
  · 登录复用 brain_client.login()（同一事实一处定义，§0 硬规则 2）
  · 输出走 stdout 行式 JSON（Node 侧逐行消费、逐批入库），
    不落临时文件——中途停止已入批次的也不丢

输出协议（每行一个 JSON 对象，flush=True）：
  {"type":"log","msg":"..."}                    过程日志
  {"type":"progress","page":N,"scanned":N,...}  分页进度
  {"type":"batch","alphas":[AlphaRecord...]}    一批映射后的候选（Node 即收即入库）
  {"type":"done","pulled":N,"pages":N,...}      正常结束
  {"type":"error","error":"..."}                失败结束（Node 记 failed）

字段映射（BRAIN alpha 对象 → 本仓 AlphaRecord，routes-wq-db.ts:41 为准）：
  id → alpha_id；regular.code|code → expression；settings.region/universe/
  delay/neutralization/decay → 同名字段；is.sharpe/fitness/turnover/returns/
  longCount/shortCount → 同名字段；status → status（平台提交态原值）；
  dateCreated → discovered_at；dateSubmitted → dateSubmitted；
  tier 固定 'PLATFORM'（区别于挖掘侧 SUBMITTABLE/PROMISING）；
  source 固定 'account_sync'。self_corr/prod_corr 平台列表接口不带
  ⇒ 不发明（留缺，由 vault 的 yearly_ok=0 待校验口径如实承担）。

用法：
  py wq_sync_alphas.py --mode full
  py wq_sync_alphas.py --mode incremental --cursor 2026-09-29T00:00:00Z
  py wq_sync_alphas.py --mode incremental --cursor ... --submitted-cursor 2026-10-16T00:00:00Z
    （--submitted-cursor：**已提交补扫**游标。为什么需要它——
     老行后来被提交了，dateCreated 不变而 dateSubmitted 更新；增量窗口只按
     dateCreated 切片会永远碰不到它 ⇒ 本地 status 停在旧快照（UNSUBMITTED），
     提交舱拿去撞 ALREADY_SUBMITTED（Round 17 的坑在同步面复发）。
     补扫走 dateSubmitted> 窗口把「新提交的行」再拉一轮刷新归类。
     平台是否接受 dateSubmitted> 过滤未在旧项目验证过 ⇒ 先探针
     （dateSubmitted>=2100 应 count=0；平台静默忽略未知参数时 count=全量>0，
     同样判「不支持」避免补扫退化成全量），不支持就跳过并如实说。）
============================================================================
"""
from __future__ import annotations

import argparse
import json
import random
import sys
import time
from datetime import datetime, timedelta, timezone

import brain_client

API = "https://api.worldquantbrain.com"
PAGE_SIZE = 100
MAX_PAGES = 400          # 全局页数封顶，防失控
MAX_429_RETRY = 5
WINDOW_SPLIT = 980       # 窗口内超过此数 → 二分（1000 硬限留 buffer，实测 900 会漏收割）
FULL_EPOCH = "2018-01-01T00:00:00+00:00"   # 平台足够早的起点
MIN_WINDOW_SECONDS = 60  # 二分最小窗口（同秒批量提交的爆量块无法再切，见 fetch_window 截断警告）


def emit(obj: dict) -> None:
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def log(msg: str) -> None:
    emit({"type": "log", "msg": msg})


def map_alpha(raw: dict) -> dict | None:
    """BRAIN alpha 对象 → 本仓 AlphaRecord。字段全量容错，缺就缺，不发明。"""
    alpha_id = str(raw.get("id") or "").strip()
    if not alpha_id:
        return None
    settings = raw.get("settings") or {}
    is_metrics = raw.get("is") or {}
    regular = raw.get("regular") or {}
    expr = str(regular.get("code") or raw.get("code") or "")

    def _num(obj: dict, key: str):
        v = obj.get(key)
        return v if isinstance(v, (int, float)) else None

    return {
        "alpha_id": alpha_id,
        "expression": expr,
        "region": str(settings.get("region") or ""),
        "universe": str(settings.get("universe") or ""),
        "delay": settings.get("delay") if isinstance(settings.get("delay"), (int, float)) else None,
        "neutralization": str(settings.get("neutralization") or "") or None,
        "decay": settings.get("decay") if isinstance(settings.get("decay"), (int, float)) else None,
        "sharpe": _num(is_metrics, "sharpe") or 0,
        "fitness": _num(is_metrics, "fitness") or 0,
        "turnover": _num(is_metrics, "turnover") or 0,
        "returns": _num(is_metrics, "returns") or 0,
        "longCount": _num(is_metrics, "longCount"),
        "shortCount": _num(is_metrics, "shortCount"),
    "status": str(raw.get("status") or ""),
    "dateSubmitted": _norm_soft(raw.get("dateSubmitted")),
        "discovered_at": str(raw.get("dateCreated") or ""),
        "tier": "PLATFORM",
        "source": "account_sync",
    }


def _norm_soft(v) -> str:
    """dateSubmitted 归一化（软兜底）：归一失败（奇形怪状的日期）原样返回，绝不抛。
    为什么归一：dateSubmitted 进本地库 date_submitted 列，增量补扫游标取
    MAX(date_submitted) 字符串比较——混着 -04:00/+00:00 偏移会让 MAX 不可靠，
    统一成 UTC +00:00 后同形可序（偏差最多几小时，多拉几行无害）。"""
    raw = str(v or "").strip()
    if not raw:
        return ""
    try:
        return _norm_cursor(raw)
    except Exception:
        return raw


def _get_with_429(s, url: str, params: dict) -> dict:
    """GET 带 429 退避。返回 json dict。403 回落 /alphas（旧项目同款）。"""
    for attempt in range(1, MAX_429_RETRY + 1):
        r = s.get(url, params=params, timeout=30)
        if r.status_code == 429:
            retry_after = r.headers.get("Retry-After")
            wait = float(retry_after) + 1 if retry_after else 12.0
            log(f"429 限流（第 {attempt}/{MAX_429_RETRY} 次），退避 {wait:.0f}s")
            time.sleep(wait)
            continue
        if r.status_code == 403 and "self" in url:
            r = s.get(f"{API}/alphas", params=params, timeout=30)
        if r.status_code != 200:
            raise RuntimeError(f"HTTP {r.status_code}: {r.text[:200]}")
        return r.json()
    raise RuntimeError(f"连续 {MAX_429_RETRY} 次 429 限流")


def probe_count(s, start: str, end: str, filter_key: str = "dateCreated") -> int:
    """窗口内 alpha 总数（limit=1 探针，服务端过滤）。filter_key 决定按哪条时间轴切窗。"""
    data = _get_with_429(s, f"{API}/users/self/alphas",
                         {"limit": 1, f"{filter_key}>": start, f"{filter_key}<": end})
    return int(data.get("count", 0) or 0)


def supports_submitted_filter(s) -> bool:
    """探针：平台是否接受 dateSubmitted> 过滤（dateCreated> 是旧项目验证过的；
    dateSubmitted> 没有——不能猜，用可判定的形状问一次）。
    判据：dateSubmitted>=2100 年的 count 必须为 0。平台若**静默忽略**未知参数
    （WQ 平台对 status 过滤就是这么干的——status:SUBMITTED 与 UNSUBMITTED 回同一批），
    count 会退化为全量总数 >0 —— 那种平台同样判「不支持」，
    避免补扫在不知情中退化成全量拉取（增量语义被无声破坏是最难查的形态）。"""
    try:
        data = _get_with_429(s, f"{API}/users/self/alphas",
                             {"limit": 1, "dateSubmitted>": "2100-01-01T00:00:00+00:00"})
        return int(data.get("count", 0) or 0) == 0
    except Exception:
        return False


def fetch_window(s, start: str, end: str, stats: dict,
                 skip_key: str = "discovered_at", cursor: str = "") -> None:
    """拉取 (start, end) 开区间窗口内全部 alpha，batch 即发。
    count>WINDOW_SPLIT → 时间二分递归（旧项目 F057，绕 1000 深分页上限）。
    skip_key/cursor：增量跳过判据按窗口类型分派——
      dateCreated 轮用 discovered_at（新挖的行）；dateSubmitted 补扫轮用
      dateSubmitted（老行后来提交了，dateCreated 老旧，绝不能按 discovered_at 跳）。"""
    # skip_key 与过滤参数同轴：按 discovered_at 跳的轮必然按 dateCreated 切窗，
    # 按 dateSubmitted 跳的轮必然按 dateSubmitted 切窗（一条轴一套判据，不许错配）。
    filter_key = "dateSubmitted" if skip_key == "dateSubmitted" else "dateCreated"
    count = probe_count(s, start, end, filter_key)
    if count == 0:
        return
    if count > WINDOW_SPLIT:
        t0 = datetime.fromisoformat(start.replace("Z", "+00:00"))
        t1 = datetime.fromisoformat(end.replace("Z", "+00:00"))
        if (t1 - t0).total_seconds() < MIN_WINDOW_SECONDS:
            # 一小时内仍爆量：拉前 900 条并如实警告（接受截断，不伪装拉全）
            log(f"警告：窗口 {start}~{end} 内 {count} 条且跨度<1h，截断拉前 {WINDOW_SPLIT} 条")
            _fetch_window_paged(s, start, end, stats, hard_cap=WINDOW_SPLIT, skip_key=skip_key, cursor=cursor, filter_key=filter_key)
            return
        mid = (t0 + (t1 - t0) / 2).strftime("%Y-%m-%dT%H:%M:%S+00:00")
        log(f"窗口 {count} 条 > {WINDOW_SPLIT}，二分 @ {mid[:16]}")
        fetch_window(s, start, mid, stats, skip_key=skip_key, cursor=cursor)
        fetch_window(s, mid, end, stats, skip_key=skip_key, cursor=cursor)
        return
    _fetch_window_paged(s, start, end, stats, skip_key=skip_key, cursor=cursor, filter_key=filter_key)


def _fetch_window_paged(s, start: str, end: str, stats: dict, hard_cap: int | None = None,
                        skip_key: str = "discovered_at", cursor: str = "",
                        filter_key: str = "dateCreated") -> None:
    """窗口内 offset 分页拉取（窗口 count<=900，或爆量截断时 hard_cap 生效）。"""
    offset = 0
    pulled_window = 0
    while stats["pages"] < MAX_PAGES:
        params: dict = {"limit": PAGE_SIZE, "offset": offset,
                        f"{filter_key}>": start, f"{filter_key}<": end}
        data = _get_with_429(s, f"{API}/users/self/alphas", params)
        stats["pages"] += 1
        batch_raw = data.get("results", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
        if not batch_raw:
            break
        out: list[dict] = []
        for raw in batch_raw:
            rec = map_alpha(raw)
            if rec is None:
                continue
            stats["pulled"] += 1
            pulled_window += 1
            # 增量跳过：dateCreated 轮按 discovered_at（创建时间）；dateSubmitted 补扫轮
            # 按 dateSubmitted——同一行两个时间轴，跳错轴就会把「老行新提交」误跳掉
            #（那正是用户报的「已提交数据得不到更新」的根因之一）。
            val = rec.get(skip_key)
            if cursor and val and str(val) <= cursor:
                stats["skipped"] += 1
                continue
            out.append(rec)
        if out:
            emit({"type": "batch", "alphas": out})
        emit({"type": "progress", "page": stats["pages"], "scanned": stats["pulled"],
              "skipped": stats["skipped"]})
        if stats["pages"] % 5 == 0 or len(batch_raw) < PAGE_SIZE:
            log(f"已扫描 {stats['pulled']}，新增候选（待去重）{stats['pulled'] - stats['skipped']}，跳过 {stats['skipped']}")
        if hard_cap is not None and pulled_window >= hard_cap:
            break
        if len(batch_raw) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
        time.sleep(0.4 + random.random() * 0.4)


def _norm_cursor(raw: str) -> str:
    """游标规范化 → UTC 带时区 ISO 8601（平台要求 'Expected ISO 8601 datetime with timezone'）。
    实测坑：本地库挖掘侧 discovered_at 有短格式（2026-09-29T19:43，无秒无时区）、
    平台原值带偏移（-04:00）、JS toISOString 带 Z——三种形状都收，统一转
    'YYYY-MM-DDTHH:MM:SS+00:00'（旧项目三步验证法验证过的平台可接受格式）。"""
    raw = (raw or "").strip()
    if not raw:
        return ""
    t = None
    try:
        t = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        pass
    if t is None:
        # 短格式兜底：YYYY-MM-DDTHH:MM（16位）逐级补全
        for fmt in ("%Y-%m-%dT%H:%M", "%Y-%m-%d"):
            try:
                t = datetime.strptime(raw[:len(fmt) + 2], fmt)
                break
            except ValueError:
                continue
    if t is None:
        raise ValueError(f"游标格式无法解析：{raw!r}")
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    t = t.astimezone(timezone.utc).replace(microsecond=0)
    return t.strftime("%Y-%m-%dT%H:%M:%S+00:00")


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["incremental", "full"], default="incremental")
    ap.add_argument("--cursor", default="", help="增量游标（本地最新 dateCreated ISO），只拉晚于它的")
    ap.add_argument("--submitted-cursor", default="",
                    help="已提交补扫游标（本地最新 dateSubmitted ISO）；带上则增量模式在 dateCreated 轮后追加一轮 dateSubmitted> 补扫，把「老行后来提交了」的更新拉回来")
    args = ap.parse_args()

    email, password = brain_client.find_credentials()
    if not email or not password:
        emit({"type": "error", "error": "无凭据：请先在 .aziya/wq-brain/credentials.json 配置 BRAIN 账号（或设 WQ_USERNAME/WQ_PASSWORD）"})
        return 1
    log(f"登录 BRAIN（{email[:3]}***）...")
    try:
        s = brain_client.login(email, password)
    except Exception as e:
        emit({"type": "error", "error": f"登录失败：{e}"})
        return 1
    log("登录成功，开始拉取账号 Alpha...")

    now = datetime.now(timezone.utc) + timedelta(days=1)
    end = now.strftime("%Y-%m-%dT%H:%M:%S+00:00")
    cursor = ""
    if args.mode == "incremental":
        try:
            cursor = _norm_cursor(args.cursor)
        except ValueError as e:
            emit({"type": "error", "error": str(e)})
            return 1
    start = cursor if (args.mode == "incremental" and cursor) else FULL_EPOCH
    if args.mode == "incremental" and cursor:
        log(f"增量模式：只拉 dateCreated > {cursor}")
    else:
        log(f"全量模式：从 {FULL_EPOCH[:10]} 拉到 {end[:10]}")

    stats = {"pages": 0, "pulled": 0, "skipped": 0}
    try:
        # 第一轮：dateCreated 窗口（新挖的行；全量/增量共用）
        fetch_window(s, start, end, stats, skip_key="discovered_at", cursor=cursor)
        # 第二轮（仅增量 + 带补扫游标）：dateSubmitted 窗口——把「老行后来提交了」的
        # 更新拉回来（dateCreated 轮永远碰不到它们：创建时间停在游标之前）。
        # 平台是否支持 dateSubmitted> 过滤未经验证 ⇒ 先探针，不支持就如实跳过。
        if args.mode == "incremental" and (args.submitted_cursor or "").strip():
            try:
                sub_cursor = _norm_cursor(args.submitted_cursor)
            except ValueError as e:
                emit({"type": "error", "error": str(e)})
                return 1
            if supports_submitted_filter(s):
                log(f"已提交补扫：dateSubmitted > {sub_cursor}")
                before = stats["pulled"]
                fetch_window(s, sub_cursor, end, stats, skip_key="dateSubmitted", cursor=sub_cursor)
                log(f"已提交补扫完成：本轮拉到 {stats['pulled'] - before} 条")
            else:
                log("平台不接受 dateSubmitted> 过滤（探针实测），已提交补扫跳过——"
                    "建议改跑一次全量同步让已提交态归位")
    except Exception as e:
        emit({"type": "error", "error": str(e)})
        return 1

    emit({"type": "done", "pulled": stats["pulled"], "pages": stats["pages"],
          "skipped": stats["skipped"]})
    return 0


if __name__ == "__main__":
    sys.exit(main())
