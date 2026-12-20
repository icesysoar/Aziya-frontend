export const WQ_BOARD_CONFIGS = {
    'wq/strategy': {
        type: 'wq/strategy',
        title: 'WQ 开局指挥',
        zone: 'main',
        fields: [
            // 这三个是 dataset_id/region/universe 的**真实人点名口**：strategyExec 产 directives 时
            // 从本节点 widget 回显这三个值（executors.ts strategyExec），scope/digging 全链路以
            // directives 优先 —— 此前面板没暴露它们，用户改 scope/digging 的同名字段会被裁定盖掉
            // （死旋钮）。下拉选项来自离线目录（零配额），选了即随 directives 生效。
            { key: 'region', label: '区域', kind: 'combo', dynamic: 'catalog-region' },
            { key: 'universe', label: '股票池', kind: 'combo', dynamic: 'catalog-universe' },
            // allowEmpty：留空＝不指定数据集，交给数据源目录挑（否则数据源目录的候选永远被这里的值压过）。
            { key: 'dataset_id', label: '数据集（留空=由数据源目录挑）', kind: 'combo', dynamic: 'catalog-dataset', allowEmpty: true },
            { key: 'delay', label: '延迟', kind: 'combo', options: ['0', '1'] },
            { key: 'target_submittable', label: '目标可提交数', kind: 'number', min: 0, max: 100, step: 1 },
            { key: 'max_rounds', label: '最大轮次', kind: 'number', min: 1, max: 100, step: 1 },
            { key: 'streak_threshold', label: '同路径连败阈值', kind: 'number', min: 1, max: 10, step: 1 },
            { key: 'family_cap', label: '单族过线上限', kind: 'number', min: 1, max: 50, step: 1 },
        ],
        business: 'state',
        action: { label: '开局', hint: '开局裁定：读库内命中与禁投格，定本轮路径' },
        outputs: ['decision', 'stop'],
    },
    'wq/vault': {
        type: 'wq/vault',
        title: 'WQ 库内优选',
        zone: 'left',
        fields: [
            // 2026-12-02：只剩「本轮挑几条」。筛选线（sharpe≥1.58 / 换手 0.01–0.40 /
            // 自相关≤0.40 / 生产相关≤0.70 / 年度证据必须齐）是平台红线，不给控件；
            // 卡在哪一道由 skip.reason 如实报出。yearly_required 一并撤下 —— 它是
            // 「放行未验证候选」的开关，属红线 8 禁止的入口。
            { key: 'pool_limit', label: '每轮挑几条', kind: 'number', min: 1, max: 50, step: 1 },
            // 2026-12-02 合并「读取阿尔法数据库」后新增：本节点自己从库取多少条来筛。
            { key: 'scan_limit', label: '读库条数', kind: 'number', min: 50, max: 2000, step: 50 },
        ],
        business: 'vault',
        action: { label: '优选', hint: '读本地库并过筛：能直接复用的挑出来，不能的说明卡在哪一道' },
        outputs: ['hits', 'skip', 'read', 'candidates'],
    },
    'wq/pyramid': {
        type: 'wq/pyramid',
        title: 'WQ 点亮矩阵',
        group: 'core',
        zone: 'right',
        // cell_cap 2026-12-06 回归面板（用户裁定）：它是禁投线唯一真相源（submit 跟随格上 cap）。
        fields: [
            { key: 'per_cell_exprs', label: '每格试几条', kind: 'number', min: 1, max: 50, step: 1 },
            { key: 'cell_cap', label: '单格上限', kind: 'number', min: 1, max: 10, step: 1, title: '每格点亮数≥此值即禁投；提交舱跟随此值' },
        ],
        business: 'pyramid',
        action: { label: '刷新', hint: '刷新点亮矩阵：可投格与禁投格' },
        outputs: ['target_cells', 'blocked', 'matrix', 'matrix_meta'],
    },
    'wq/data-source': {
        type: 'wq/data-source',
        title: 'WQ 数据源目录',
        group: 'core',
        zone: 'left',
        fields: [
            // 2026-12-02 收口：本轮口径默认跟随「开局指挥」裁定（区/池/数据集/延迟同源），
            // 下面四个面板值只在「跟随=关闭」或本轮无裁定时生效。
            // 面板上那排联动下拉（延迟/区域/股票池/中性化/数据集）是**浏览筛选**，只影响列表，
            // 不影响节点输出 —— 两者不再混为一谈（此前它们看着像执行参数，改了不起作用）。
            { key: 'follow_directives', label: '跟随开局裁定', kind: 'combo', options: ['true', 'false'] },
            { key: 'region', label: '区域(覆盖)', kind: 'combo', dynamic: 'catalog-region', advanced: true },
            { key: 'universe', label: '股票池(覆盖)', kind: 'combo', dynamic: 'catalog-universe', advanced: true },
            { key: 'delay', label: '延迟(覆盖)', kind: 'combo', options: ['0', '1'], advanced: true },
            { key: 'top_n', label: '候选数据集数', kind: 'number', min: 1, max: 100, step: 1 },
            { key: 'min_coverage', label: '最小覆盖率', kind: 'number', min: 0, max: 1, step: 0.05 },
            // 用户 2026-10-12「用户不打字」：原 text 手输 min,max 改预设下拉（留空=不过滤在首项）
            { key: 'alpha_band', label: 'alphaCount 区间', kind: 'combo', options: ['', '0,50', '0,500', '0,5000', '50,500', '500,5000'] },
        ],
        business: 'catalog',
        action: { label: '取目录', hint: '读离线目录：候选数据集清单' },
        outputs: ['datasets'],
    },
    'wq/scope': {
        type: 'wq/scope',
        title: 'WQ 范围探索',
        zone: 'left',
        fields: [
            // 与数据源目录/挖掘引擎同构的跟随开关；关掉后下面三个覆盖项才渲染（advanced 的语义就是「仅跟随关闭时显示」）。
            { key: 'follow_directives', label: '跟随开局裁定', kind: 'combo', options: ['true', 'false'] },
            { key: 'path', label: '路径', kind: 'combo', options: ['A', 'B', 'C'] },
            // 目录联动下拉：单跑本节点（无 strategy 裁定）时此值生效；有裁定则以裁定为准
            //（scopeExec 优先级 directives ＞ 目录首选 ＞ widget，见 executors.ts PATH_B 注）。
            { key: 'dataset_id', label: '数据集（裁定优先）', kind: 'combo', dynamic: 'catalog-dataset' },
            { key: 'region', label: '区域(覆盖)', kind: 'combo', dynamic: 'catalog-region', advanced: true },
            { key: 'universe', label: '股票池(覆盖)', kind: 'combo', dynamic: 'catalog-universe', advanced: true },
            { key: 'delay', label: '延迟(覆盖)', kind: 'combo', options: ['0', '1'], advanced: true },
            { key: 'shortlist_size', label: '候选字段数', kind: 'number', min: 1, max: 200, step: 1 },
            // 不写死枚举：本仓没有平台 instrumentType 权威清单，做成下拉等于替平台编可选项；与画布侧 text 一致。
            { key: 'instrument_type', label: '标的类型', kind: 'text', placeholder: 'EQUITY' },
            { key: 'registry_min_sharpe', label: '种子最低夏普', kind: 'number', min: 0, max: 5, step: 0.1 },
        ],
        business: 'directive',
        action: { label: '探索', hint: '范围探索：圈定候选字段' },
        outputs: ['fields', 'exclude'],
    },
    'wq/hypothesis': {
        type: 'wq/hypothesis',
        title: 'WQ 假设生成',
        zone: 'left',
        fields: [
            { key: 'hypothesis_count', label: '假设数', kind: 'number', min: 1, max: 10, step: 1 },
            { key: 'min_skeleton_families', label: '最小骨架族数', kind: 'number', min: 1, max: 10, step: 1 },
            { key: 'template', label: '表达式模板', kind: 'textarea', placeholder: 'rank(ts_delta({field}, {window}))' },
            // 窗口集自由填（原固定下拉拼不出语料白名单 5/22/66/120/252/504）；与画布侧 text 一致。
            { key: 'windows', label: '回看窗口集', kind: 'text', placeholder: '22,66,120（白名单 5/22/66/120/252/504）' },
            { key: 'prior_art_self_load', label: '自取库存骨架', kind: 'combo', options: ['true', 'false'] },
            // 自取父骨架的本地库门槛；与范围探索的「种子最低夏普」独立（一个挑父本、一个挑种子）。
            { key: 'registry_min_sharpe', label: '父骨架最低夏普', kind: 'number', min: 0, max: 5, step: 0.1 },
            { key: 'rewrite_limit', label: '改写上限', kind: 'number', min: 0, max: 5, step: 1 },
            // 通道名必须与执行器 CHANNELS_ALL 逐字一致；旧选项写 mutate/coldstart ⇒ 选中后被静默丢弃。
            { key: 'channels', label: '生成通道', kind: 'combo', options: ['auto', 'template', 'mutation', 'crossover', 'recipe', 'memory', 'cold'] },
            { key: 'bandit_learning', label: 'bandit 窗口学习', kind: 'combo', options: ['false', 'true'] },
        ],
        business: 'exprs',
        action: { label: '生成假设', hint: '假设生成：产出候选表达式集' },
        outputs: ['exprs'],
    },
    'wq/launcher': {
        type: 'wq/launcher',
        title: 'WQ 表达式储存器',
        group: 'core',
        zone: 'right',
        fields: [
            { key: 'chunk_size', label: '每批条数', kind: 'number', min: 1, max: 10, step: 1 },
            // 攒够几条就发（按**同一兼容组**数；0 = 按「每批条数」攒）
            { key: 'emit_at', label: '攒够几条就发(0=按每批条数)', kind: 'number', min: 0, max: 200, step: 1 },
            // 队列容量（0 = 不限）；超了只报「装满」，不自动丢
            { key: 'capacity', label: '队列容量(0=不限)', kind: 'number', min: 0, max: 100000, step: 10 },
            { key: 'strict_mode', label: '语法门(严格/放行)', kind: 'combo', options: ['true', 'false'] },
            { key: 'max_wait_s', label: '兜底等待(秒)', kind: 'number', min: 0, max: 86400, step: 10 },
            { key: 'drain', label: '余数单发', kind: 'combo', options: ['false', 'true'] },
        ],
        business: 'launcher',
        action: { label: '组批', hint: '表达式入队组批发射' },
        outputs: ['batch', 'packets', 'launch_stats', 'pending'],
    },
    'wq/digging': {
        type: 'wq/digging',
        title: 'WQ 挖掘引擎',
        zone: 'right',
        fields: [
            // 2026-12-02：区/池/延迟/数据集默认跟随「开局指挥」裁定（与「数据源目录」同一口径）。
            // 关闭跟随、或本轮无裁定时，下面三个才生效（单独跑本节点的场合）。
            { key: 'follow_directives', label: '跟随开局裁定', kind: 'combo', options: ['true', 'false'] },
            { key: 'region', label: '区域(覆盖)', kind: 'combo', dynamic: 'catalog-region', advanced: true },
            { key: 'universe', label: '股票池(覆盖)', kind: 'combo', dynamic: 'catalog-universe', advanced: true },
            { key: 'delay', label: '延迟(覆盖)', kind: 'combo', options: ['0', '1'], advanced: true },
            { key: 'neutralization', label: '中性化', kind: 'combo', dynamic: 'catalog-neutralization' },
            // decay 与 fitness_th 曾「执行器真读、面板不给控件」：decay 直接进 /simulations 的
            // settings.decay（且 repair 把「调 truncation/decay」写进处置建议），
            // fitness_th 是挖掘批的第二道本地门。两侧补齐（画布侧见 family-defs.ts 同名字段）。
            { key: 'decay', label: '衰减', kind: 'number', min: 0, max: 50, step: 1 },
            { key: 'max_run', label: '最大运行数', kind: 'number', min: 1, max: 100, step: 1 },
            // ★ 2026-10-14 Python Alpha 前端化（xA18gYaq ACTIVE 打通后）：语言切换 + 源码编辑器。
            //   PYTHON 时语言切换 + 源码编辑器（textarea）+ lookback 生效；FASTEXPR 照旧。
            { key: 'language', label: '语言', kind: 'combo', options: ['FASTEXPR', 'PYTHON'] },
            { key: 'python_code', label: 'Python 源码（language=PYTHON 时生效）', kind: 'textarea' },
            { key: 'lookback', label: '回看窗口(仅PYTHON)', kind: 'number', min: 1, max: 512, step: 1 },
            { key: 'n_jobs', label: '并发批数', kind: 'number', min: 1, max: 8, step: 1 },
            { key: 'batch_mode', label: '批量模式', kind: 'combo', options: ['single', 'batch'] },
            { key: 'sharpe_th', label: '挖掘批 Sharpe 阈值', kind: 'number', min: 0, max: 5, step: 0.01 },
            { key: 'fitness_th', label: '挖掘批 Fitness 阈值', kind: 'number', min: 0, max: 5, step: 0.01 },
        ],
        business: 'digging',
        action: { label: '投测', hint: '投测：批量回测表达式' },
        outputs: ['result'],
    },
    'wq/gate': {
        type: 'wq/gate',
        title: 'WQ 质量门',
        zone: 'right',
        fields: [
            { key: 'sharpe_min', label: 'Sharpe 下限', kind: 'number', min: 0, max: 5, step: 0.01 },
            { key: 'fitness_min', label: 'Fitness 下限', kind: 'number', min: 0, max: 5, step: 0.01 },
            { key: 'two_year_sharpe_min', label: '两年 Sharpe 下限', kind: 'number', min: 0, max: 5, step: 0.01 },
            { key: 'margin_min_bp', label: '边际下限(bp)', kind: 'number', min: 0, max: 1000, step: 1 },
            { key: 'self_corr_max', label: '自相关上限（有效门 0.4）', kind: 'number', min: 0, max: 1, step: 0.01 },
            { key: 'prod_corr_max', label: '生产相关上限', kind: 'number', min: 0, max: 1, step: 0.01 },
            { key: 'turnover_min', label: '换手下限', kind: 'number', min: 0, max: 1, step: 0.01 },
            { key: 'turnover_max', label: '换手上限', kind: 'number', min: 0, max: 1, step: 0.01 },
            { key: 'yearly_required', label: '年度数据期硬闸', kind: 'combo', options: ['true', 'false'] },
        ],
        business: 'gate',
        action: { label: '判门', hint: '质量门：分泳道判定' },
        outputs: ['submittable', 'promising', 'reject'],
    },
    'wq/harden': {
        type: 'wq/harden',
        title: 'WQ 稳健审计',
        zone: 'right',
        fields: [
            { key: 'stability_window', label: '稳定性窗口(周)', kind: 'number', min: 1, max: 52, step: 1 },
            { key: 'stability_min', label: '稳定性下限', kind: 'number', min: 0, max: 3, step: 0.05 },
            { key: 'sub_universe_list', label: '子域清单', kind: 'combo', options: ['TOP100,TOP300', 'TOP500,TOP1000', 'TOP200,TOP1000'] },
        ],
        business: 'harden',
        action: { label: '审计', hint: '稳健审计：稳定性与子域存活' },
        outputs: ['confirmed', 'downgrade'],
    },
    'wq/repair': {
        type: 'wq/repair',
        title: 'WQ 归因修复',
        zone: 'right',
        fields: [
            { key: 'repair_variant_count', label: '变体数', kind: 'number', min: 1, max: 10, step: 1 },
            { key: 'candidate_pool', label: '候选池', kind: 'number', min: 1, max: 20, step: 1 },
            { key: 'fusion_cross_corr_max', label: '融合相关上限', kind: 'number', min: 0, max: 1, step: 0.01 },
        ],
        business: 'repair',
        action: { label: '修复', hint: '归因修复：产变体重判' },
        outputs: ['variants'],
    },
    'wq/submit': {
        type: 'wq/submit',
        title: 'WQ 提交舱',
        zone: 'main',
        fields: [
            { key: 'per_region_limit', label: '单区上限', kind: 'number', min: 1, max: 10, step: 1 },
            { key: 'pyramid_cell_cap', label: '金字塔格点亮上限', kind: 'number', min: 1, max: 10, step: 1 },
        ],
        business: 'submit',
        action: { label: '提交', hint: '提交：平台核验与点塔闸' },
        outputs: ['result', 'forbidden'],
    },
    'wq/memory': {
        type: 'wq/memory',
        title: 'WQ 记忆复盘',
        zone: 'left',
        fields: [
            { key: 'review_interval', label: '复盘间隔(轮)', kind: 'number', min: 1, max: 20, step: 1 },
        ],
        business: 'memory',
        action: { label: '结算并下一轮', hint: '结算本轮并写教训' },
        outputs: ['state', 'lessons', 'lessons_structured'],
    },
    'wq/alphas-db': {
        type: 'wq/alphas-db',
        title: 'Alpha 数据库',
        group: 'core',
        zone: 'right',
        // 写入开关直接放在这块表格的上方（2026-10-06 用户要求：原独立的 wq/ingest 节点已删除，
        // 它的唯一旋钮并到这里）。表头区在上、表格在下，旋钮与它服务的对象同屏可见。
        fields: [
            { key: 'also_store_promising', label: '连 PROMISING 一起落库', kind: 'combo', options: ['true', 'false'] },
            // 2026-10-07：`补数据每批条数` / `只补缺读数的` 两格已摘 —— 执行器从不读它们（假旋钮，
            // 由 wq-widget-wiring 测 A 点名）。补数据这件事现在只有面板那颗按钮一条真路（打
            // /api/wq/backfill）。接回来的前提见 family-defs 里同一段注释。
        ],
        business: 'db',
        action: { label: '刷新', hint: '刷新本地 Alpha 库视图' },
        outputs: ['rows', 'ingested', 'skipped'],
    },
};
/** 按 zone 归组（应用态三栏兜底显示） */
export const WQ_ZONE_ORDER = ['left', 'main', 'right'];
