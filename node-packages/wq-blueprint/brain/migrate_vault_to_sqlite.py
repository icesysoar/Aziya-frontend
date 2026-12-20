"""migrate_vault_to_sqlite.py — 旧项目 alpha_vault.db → 本仓 alphas.db 一次性迁移
============================================================================
把旧项目（Alpha Node）sqlite 库的 alpha_vault 表映射成本仓 AlphaRecord 形状，
写进 .aziya/wq-brain/alphas.db（node:sqlite 读取）。同库并入现有 alphas_db.json
（平台账号同步已拉的记录），按 alpha_id 去重。

用法（旧库路径必须走参数——宪法 §2.11/T-02：Python 内禁 [A-Z]:\\ 盘符字面量）：
  py migrate_vault_to_sqlite.py --src "<旧库 alpha_vault.db 的完整路径>"
  py migrate_vault_to_sqlite.py --src ... --dest ...   # 离盘测试时覆盖目标
  py migrate_vault_to_sqlite.py --src ... --json-off   # 跳过并入现有 alphas_db.json

字段映射（snake → 本仓 AlphaRecord）：
  long_count→longCount short_count→shortCount self_correlation→self_corr
  prod_correlation→prod_corr date_created→discovered_at date_submitted→dateSubmitted
  check_fail_names→checks_fail grade→grade(列) 其余杂项→extra(JSON)
  tier 固定 'VAULT' source 固定 'legacy_vault'（区别于 PLATFORM/挖掘侧）
============================================================================
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.normpath(os.path.join(HERE, "..", "..", "..", ".."))


def default_dest() -> str:
    # WQ 运行域已于 2026-10-04 迁入隐私根 .aziya/wq-brain；env AZIYA_PRIVATE_ROOT 可改指别处，
    # 与 runtime-data.ts 的 PRIVATE_ROOT 同口径 —— 迁移产物要落在应用真正读取的位置。
    # （实测撞过：多拼一层导致迁移写到 <root>/data/wq-brain/ 而 node 读 <root>/wq-brain/，两边各开一个库）
    root = os.getenv("AZIYA_PRIVATE_ROOT")
    if root:
        return os.path.join(root, "wq-brain", "alphas.db")
    return os.path.join(DEFAULT_ROOT, ".aziya", "wq-brain", "alphas.db")


def default_json() -> str:
    root = os.getenv("AZIYA_PRIVATE_ROOT")
    if root:
        return os.path.join(root, "wq-brain", "alphas_db.json")
    return os.path.join(DEFAULT_ROOT, ".aziya", "wq-brain", "alphas_db.json")


SCHEMA = """
CREATE TABLE IF NOT EXISTS alphas (
  alpha_id TEXT PRIMARY KEY,
  expression TEXT, region TEXT, universe TEXT, delay REAL,
  sharpe REAL, fitness REAL, turnover REAL, returns REAL,
  long_count REAL, short_count REAL, neutralization TEXT, decay REAL,
  tier TEXT, status TEXT, date_submitted TEXT, discovered_at TEXT, source TEXT,
  two_year_sharpe REAL, sub_universe_sharpe REAL, self_corr REAL, prod_corr REAL,
  yearly_ok INTEGER, data_years INTEGER, margin_zero_years INTEGER,
  grade TEXT, extra TEXT
);
CREATE INDEX IF NOT EXISTS idx_alphas_region ON alphas(region);
CREATE INDEX IF NOT EXISTS idx_alphas_sharpe ON alphas(sharpe);
CREATE INDEX IF NOT EXISTS idx_alphas_discovered ON alphas(discovered_at);
"""

INSERT = """
INSERT OR IGNORE INTO alphas
 (alpha_id, expression, region, universe, delay, sharpe, fitness, turnover, returns,
  long_count, short_count, neutralization, decay, tier, status, date_submitted,
  discovered_at, source, two_year_sharpe, sub_universe_sharpe, self_corr, prod_corr,
  yearly_ok, data_years, margin_zero_years, grade, extra)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
"""


def _f(v):
    try:
        return float(v) if v is not None and str(v).strip() != "" else None
    except (TypeError, ValueError):
        return None


def _i(v):
    f = _f(v)
    return int(f) if f is not None else None


def row_to_record(r: dict) -> tuple | None:
    """旧表行 → sqlite 插入元组。字段全量容错，缺就缺，不发明。"""
    alpha_id = str(r.get("alpha_id") or "").strip()
    if not alpha_id:
        return None
    checks_fail = r.get("check_fail_names")
    if isinstance(checks_fail, str) and checks_fail.strip():
        try:
            checks_fail = json.loads(checks_fail)
        except Exception:
            checks_fail = [s for s in checks_fail.split(",") if s.strip()]
    extra = {
        "checks_fail": checks_fail if isinstance(checks_fail, list) and checks_fail else None,
        "dataset_id": r.get("dataset_id"),
        "composite_score": _f(r.get("composite_score")),
        "margin": _f(r.get("margin")),
        "drawdown": _f(r.get("drawdown")),
        "truncation": r.get("truncation"),
        "grade_old": r.get("grade"),
    }
    extra = {k: v for k, v in extra.items() if v is not None}
    return (
        alpha_id, r.get("expression") or "", r.get("region") or "", r.get("universe") or "",
        _f(r.get("delay")), _f(r.get("sharpe")), _f(r.get("fitness")), _f(r.get("turnover")),
        _f(r.get("returns")), _f(r.get("long_count")), _f(r.get("short_count")),
        r.get("neutralization") or None, _f(r.get("decay")), "VAULT",
        r.get("status") or None, r.get("date_submitted"), r.get("date_created") or "",
        "legacy_vault", _f(r.get("two_year_sharpe")), _f(r.get("sub_universe_sharpe")),
        _f(r.get("self_correlation")), _f(r.get("prod_correlation")),
        _i(r.get("yearly_ok")), _i(r.get("data_years")), _i(r.get("margin_zero_years")),
        r.get("grade") or None,
        json.dumps(extra, ensure_ascii=False) if extra else None,
    )


def json_record_to_tuple(a: dict) -> tuple | None:
    """现有 alphas_db.json 记录（camelCase AlphaRecord）→ 插入元组。"""
    alpha_id = str(a.get("alpha_id") or "").strip()
    if not alpha_id:
        return None
    known = {
        "alpha_id", "expression", "region", "universe", "delay", "sharpe", "fitness",
        "turnover", "returns", "longCount", "shortCount", "neutralization", "decay",
        "tier", "status", "dateSubmitted", "discovered_at", "source",
        "two_year_sharpe", "sub_universe_sharpe", "self_corr", "prod_corr",
        "yearly_ok", "data_years", "margin_zero_years", "grade",
    }
    extra = {k: v for k, v in a.items() if k not in known and v is not None}
    return (
        alpha_id, a.get("expression") or "", a.get("region") or "", a.get("universe") or "",
        _f(a.get("delay")), _f(a.get("sharpe")), _f(a.get("fitness")), _f(a.get("turnover")),
        _f(a.get("returns")), _f(a.get("longCount")), _f(a.get("shortCount")),
        a.get("neutralization"), _f(a.get("decay")), a.get("tier") or None,
        a.get("status") or None, a.get("dateSubmitted"), a.get("discovered_at") or "",
        a.get("source") or "account_sync", _f(a.get("two_year_sharpe")),
        _f(a.get("sub_universe_sharpe")), _f(a.get("self_corr")), _f(a.get("prod_corr")),
        _i(a.get("yearly_ok")), _i(a.get("data_years")), _i(a.get("margin_zero_years")),
        a.get("grade") or None,
        json.dumps(extra, ensure_ascii=False) if extra else None,
    )


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="旧项目 alpha_vault.db 绝对路径（参数传入，禁硬编码）")
    ap.add_argument("--dest", default=default_dest(), help="目标 alphas.db（默认 .aziya/wq-brain/alphas.db）")
    ap.add_argument("--json-off", action="store_true", help="跳过并入现有 alphas_db.json")
    args = ap.parse_args()

    if not os.path.isfile(args.src):
        print(f"错误：源库不存在 {args.src}")
        return 1
    os.makedirs(os.path.dirname(args.dest), exist_ok=True)
    dest = sqlite3.connect(args.dest)
    dest.executescript(SCHEMA)

    total = added = 0
    src = sqlite3.connect(args.src)
    src.row_factory = sqlite3.Row
    cur = dest.cursor()
    for row in src.execute("SELECT * FROM alpha_vault"):
        rec = row_to_record(dict(row))
        total += 1
        if rec is None:
            continue
        cur.execute(INSERT, rec)
        added += cur.rowcount if cur.rowcount > 0 else 0
        if total % 20000 == 0:
            dest.commit()
            print(f"... {total} 行已处理")
    dest.commit()
    print(f"alpha_vault: 读 {total} → 入库累计 {added}")

    if not args.json_off and os.path.isfile(default_json()):
        with open(default_json(), "r", encoding="utf-8") as f:
            arr = json.load(f)
        j_added = 0
        for a in arr if isinstance(arr, list) else []:
            rec = json_record_to_tuple(a)
            if rec is None:
                continue
            cur.execute(INSERT, rec)
            j_added += cur.rowcount if cur.rowcount > 0 else 0
        dest.commit()
        print(f"alphas_db.json: 读 {len(arr)} → 新增 {j_added}")

    final = dest.execute("SELECT COUNT(*) FROM alphas").fetchone()[0]
    by_source = dest.execute("SELECT source, COUNT(*) FROM alphas GROUP BY source").fetchall()
    dest.close()
    print(f"完成：alphas.db 共 {final} 条 · 来源分布 {by_source}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
