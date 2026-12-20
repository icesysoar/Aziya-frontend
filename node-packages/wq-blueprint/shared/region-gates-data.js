// 自动生成：region-gates.json 的 ESM 形态（构建期从原版 JSON 生成，勿手改）
const gatesRaw = {
    "_why": "WQ「这条可提交吗」的门槛，跨运行时唯一表（Python 侧 brain_client.gate_for 与 Node 侧 wq-blueprint/thresholds.ts 共读这一份）。2026-10-29 收口：五个 mine_*.py 曾各写 pc=0.78 的同一行，把 0.70<PC≤0.78 涂成绿；而一把 1.58 量全区会让 d0/CHN 的候选在本地「过线」、在平台被拒。",
    "_evidence": {
        "pc": "平台检查表自己写 limit: 0.7（实拍 E5VjvaGG FAIL value=0.7802/0.7；88RqXKVl 0.7015 → POST 403）",
        "delay0": "2026-10-21 实测 d0 收口 57 发 / 4 区：LOW_SHARPE 2.69 / FITNESS 1.5 / LOW_2Y_SHARPE 2.69",
        "chn": "2026-10-29 实测：LOW_2Y_SHARPE limit 2.07；CONCENTRATED_WEIGHT 0.1；LOW_ROBUST_UNIVERSE_SHARPE 比值档 1.05~1.61",
        "glb": "GLB 总闸之外，AMER/EMEA/APAC 各分区 ≥1.0 才放行（实拍 image 权重 <0.40 时 AMER 掉到 0.9x）",
        "to_min": "2026-11-03 09:45Z 现读 `xAmvgJXW` 才看见的另一半：平台有 `LOW_TURNOVER` 下限 0.01（该行 TO=0.0091 ⇒ FAIL）。原先门表只记上限 0.4，把「换手太低」的载体一路当绿 —— 这不是放宽，是把同一道门的另一半补上"
    },
    "default": {
        "sh": 1.58,
        "fit": 1,
        "y2": 1.58,
        "to": 0.4,
        "to_min": 0.01,
        "pc": 0.7,
        "sc": 0.7,
        "robust": 1
    },
    "delay0": {
        "sh": 2.69,
        "fit": 1.5,
        "y2": 2.69,
        "to": 0.4,
        "to_min": 0.01,
        "pc": 0.7,
        "sc": 0.7,
        "robust": 1
    },
    "regions": {
        "GLB": {
            "sub_region_sharpe": 1
        },
        "CHN": {
            "y2": 2.07,
            "conc": 0.1,
            "robust_ratio_low": 1.05,
            "robust_ratio_high": 1.61
        }
    }
};
export default gatesRaw;
