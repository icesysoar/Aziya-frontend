// ============================================================================
// lib/settings-core.ts — 设置读取与开机回放的公共包（R157 从 SettingsModal 迁出）
// ============================================================================
// 病根（治理 R157）：main.ts 与 CanvasPanel 静态 import SettingsModal.vue 只为拿
// applySavedTheme / loadSettings ⇒ 整个设置窗（三百余行模板 + 全部设置块）被拽进首屏
// 合体 chunk，懒加载失效。回放闭包与 UI 无关，迁公共包后设置窗才能真正按需加载。
// 迁出内容逐字保持行为：STORAGE_KEY / DEFAULT_SETTINGS / 字体六档 / 自定义色覆盖层 /
// 命名主题 / 开机回放。SettingsModal 以 re-export 保留公共面（既有测试照旧指它）。
// ============================================================================
import { logger } from './core-logger.ts';
import { readHydratedUserSetting } from './core-user-settings.ts';
import { applyThemeToDom, resolveTheme, readStoredTheme, persistTheme, isDarkThemeId, refreshShellTheme } from './ui-theme.ts';
import { applyThemeColors, clearThemeColors, findCustomTheme, findBuiltinSkin, themeColorsFor, builtinColorsFor, deriveThemeColors } from './core-custom-theme.ts';
import { clearCanvasTokens } from '../node-packages/common/canvas-tokens.ts';

export const STORAGE_KEY = 'alpha_settings_v1';

export const DEFAULT_SETTINGS = {
    // ─── 通用 (ui-61 下线量化残留; ui-75 下线零消费项) ──

    showGrid: true,
    snapToGrid: true,
    theme: 'dark',                  // ui-75: 仅 'custom' 有语义 = 自定义色覆盖层开关; 基底皮肤真相源 = hana-theme
    language: 'zh',
    fontSizes: {},                // ui-75: 六档字号覆盖(每档一个数字); 空 = 全用 typography.css §2 默认值
    fontStack: 'system',            // ui-75 新增: 'system' | 'serif' | 'mono' → --font-family-body
    wheelBehavior: 'zoom',          // 'zoom' | 'pan'
    // ─── 自定义主题覆盖层 (E5: 拾色器写入 :root CSS 变量, 与基底皮肤共存) ─────
    customColors: {
        '--an-primary':                 '#2D9089',
        '--an-background':              '#F2F2F7',
        '--an-card':                    '#FFFFFF',
        '--an-header':                  '#FFFFFF',
        '--an-input':                   '#F2F2F7',
        '--an-card-foreground':         '#1D1D1F',
        '--an-muted-foreground':        '#8E8E93',
        '--an-border':                  '#E5E5EA',
        '--lite-node-default-bgcolor':  '#F5F5F7',
    },
    // 用户存下来的皮肤（下拉里显示）；形状见 lib/custom-theme.ts
    customThemes: [],
    // ─── 黑白主题预设 (ui-75: 自定义色覆盖层快速切换) ───
    darkTheme: {
        '--an-primary':                 '#000000',
        '--bg-color':                   '#0a0a0a',
        '--an-card-foreground':         '#ffffff',
        '--border-default':             '#333333',
        '--lite-node-default-bgcolor':  '#1a1a1a',
    },
    lightTheme: {
        '--an-primary':                 '#333333',
        '--bg-color':                   '#ffffff',
        '--an-card-foreground':         '#333333',
        '--border-default':             '#e5e5e5',
        '--lite-node-default-bgcolor':  '#f5f5f5',
    },
    // ─── AA1.3: 助手 扩展分类 (ui-61 下线 browser/work 段: 零消费死设置) ─────
    agent: {
        name: '自定义助手',
        model: '',
        system_prompt: '你是 OpenAziya Agent, 一个由节点图驱动的智能助手。',
        enable_skills: true,
    },
};

// E5: 把 customColors 写入 :root CSS 变量 (启动回放 + 实时切换)
export function applyCustomTheme(settings: any) {
    if (!settings || settings.theme !== 'custom') return;
    // 存了色位就按当前档推导（只存 customColors 的老数据照旧原样用）
    let dark = false;
    try { dark = isDarkThemeId(document.documentElement.getAttribute('data-theme') || ''); } catch { /* 非浏览器 */ }
    const palette = settings.customPalette;
    const colors = palette && Object.keys(palette).length
        ? deriveThemeColors(palette, settings.customOverrides, dark, settings.customColors)
        : (settings.customColors || {});
    applyThemeColors(colors);
    clearCanvasTokens();
    refreshShellTheme(); // 自定义色可能改了 --an-header：原生标题栏也要立刻跟上
}

// E5: 清除 :root 上由 applyCustomTheme 写入的 CSS 变量 (切回 dark/light 时调用)
export function clearCustomTheme() {
    const root = document.documentElement;
    // 这里保留一份静态键表给 canvas-theme-follow 锁做「写清对称」判据；
    // 动态写过的键（含 --alpha-primary / --fg-color 这类旧 token）由叶子统一清。
    const keys = [
        '--an-primary',
        '--an-background',
        '--an-card',
        '--an-header',
        '--an-input',
        '--an-card-foreground',
        '--an-muted-foreground',
        '--an-border',
        '--border-default',
        '--lite-node-default-bgcolor',
        '--comfy-menu-bg',
        '--comfy-menu-secondary-bg',
        '--comfy-input-bg',
        '--input-bg',
        '--an-code-bg',
        '--input-text',
        '--descrip-text',
        '--bg-color',
        '--base-background',
    ];
    for (const k of keys) root.style.removeProperty(k);
    clearThemeColors();
    clearCanvasTokens();
    refreshShellTheme();
}

// AA1.4: 命名主题切换入口 (设置下拉 dark/light/paper 消费)。
// nodes-66: 不再直接写 data-theme —— 归一化到皮肤 id 后写入唯一真相源 hana-theme,
// DOM 回放统一走 stores/theme.ts applyThemeToDom (data-theme + 明暗类同步)。
export function applyNamedTheme(theme: string) {
    const id = theme === 'light' || theme === 'paper' ? theme : 'bolt-dark';
    persistTheme(id);
    applyThemeToDom(resolveTheme(id));
    return id;
}

// ui-75: 全局字体真实生效层 —— 字号是**六档独立数字**（不是单旋钮也不是下拉），
// 每档写 :root 一个 --an-text-* 变量，默认值与语义见 styles/typography.css §2。
// 字体栈覆盖 --font-family-body (styles/typography.css §1 定义, 全应用消费)。
export const FONT_STACKS: Record<string, string> = {
    serif: "Georgia, 'Cambria', 'Times New Roman', 'Source Han Serif SC', 'Songti SC', 'SimSun', serif",
    mono: "'Cascadia Code', Consolas, 'SF Mono', Menlo, monospace",
};
// 字号六档 = 设置面板「主题 → 字号」的六行数字输入, 也是 applyFontSettings 写
// :root 的清单。合法区间 8..40：6px 以下肉眼已无差别, 把下限抬到 8 让阶梯真的可辨；
// 旧的越界值会被 readFontSizePx 拒掉, 自动回落 CSS 默认, 不需要额外迁移。
export const FONT_MIN = 8;
export const FONT_MAX = 40;
export const FONT_STEPS = [
    { key: 'xs',   cssVar: '--an-text-xs',   label: '极小 micro',    hint: '角标计数 / 时间戳 / 空态标题' },
    { key: 'sm',   cssVar: '--an-text-sm',   label: '次级 caption',  hint: '描述 / meta / 顶栏页签' },
    { key: 'base', cssVar: '--an-text-base', label: '正文 body',     hint: '正文 / 节点内容 / 输入框 / 顶栏名' },
    { key: 'lg',   cssVar: '--an-text-lg',   label: '标题 heading',  hint: '卡片分组标题 / 节点标题栏' },
    { key: 'xl',   cssVar: '--an-text-xl',   label: '大标题 title',  hint: '面板 / 弹窗区块标题' },
    { key: 'xl2',  cssVar: '--an-text-2xl',  label: '特大 display',  hint: '页面级大标题' },
];
function readFontSizePx(raw: unknown): number | null {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < FONT_MIN || n > FONT_MAX) return null;
    return n;
}
export function applyFontSettings(settings: any) {
    const root = document.documentElement;
    const sizes = settings?.fontSizes || {};
    for (const step of FONT_STEPS) {
        const raw = sizes[step.key];
        if (raw === '' || raw == null) { root.style.removeProperty(step.cssVar); continue; }
        // 越界或半截输入（清空后正在打第 1 位）→ 维持上一次生效值, 不重置,
        // 否则打字过程中整条阶梯会闪回默认值
        const px = readFontSizePx(raw);
        if (px !== null) root.style.setProperty(step.cssVar, `${px}px`);
    }
    const stack = FONT_STACKS[settings?.fontStack];
    if (stack) {
        root.style.setProperty('--font-family-body', stack);
    } else {
        root.style.removeProperty('--font-family-body');
    }
}

// AA1.4 + P18-B + nodes-66: 应用初始化/设置更新统一入口。
// 真相源 = hana-theme; 旧 alpha_settings_v1.theme 仅在 hana-theme 为空时一次性迁移
// (dark→bolt-dark, light/paper 保留)。'custom' 是 :root 内联变量覆盖层, 与基底皮肤共存。
export function applySavedTheme() {
    const settings = loadSettings();
    applyFontSettings(settings); // ui-75: 字体设置同入口回放
    let stored = readStoredTheme();

    // 用户存下来的皮肤优先于 ad-hoc 覆盖层：选了它，颜色就该是它存的那一套
    // （内置配色同一条：走 store 那条口时 hana-theme 存的就是 skin-*，开机也照它的色位回放）
    const savedCustom = stored ? findCustomTheme(stored) : null;
    const savedSkin = savedCustom ? null : findBuiltinSkin(stored || '');
    const skin = savedCustom ?? savedSkin;
    if (skin) {
        const base = skin.base;
        const concrete = resolveTheme(base);
        applyThemeToDom(concrete);
        applyThemeColors(savedCustom
            ? themeColorsFor(savedCustom, isDarkThemeId(concrete))
            : builtinColorsFor(savedSkin!, isDarkThemeId(concrete)));
        return base;
    }

    if (!stored) {
        // 一次性迁移: 只认 alpha_settings_v1 里"用户显式存过"的旧值 (DEFAULT 合并值不算)
        let legacy = '';
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) legacy = (JSON.parse(raw) || {}).theme || '';
        } catch { /* 忽略损坏数据 */ }
        if (legacy === 'dark' || legacy === 'light' || legacy === 'paper') {
            stored = applyNamedTheme(legacy); // 内含 persistTheme + DOM 回放
        }
    }
    if (!stored) return ''; // 全新安装: themeStore 初始化时回放 DEFAULT_THEME
    const concrete = resolveTheme(stored);
    // 顺序要紧：applyCustomTheme 是按**当前 data-theme** 推导色位的明暗的，
    // 先落 DOM 再上色，切档时才不会把刚推出来的一档又按旧档算一遍。
    applyThemeToDom(concrete);
    if (settings.theme === 'custom') applyCustomTheme(settings);
    else clearCustomTheme();
    return concrete;
}

export function loadSettings() {
    try {
        // 水合值优先：盘上（settings/user-settings.json）才是本轮开机的真相；
        // localStorage 可能因为写不进去而停在上一轮的旧值。
        const raw = readHydratedUserSetting(STORAGE_KEY) ?? localStorage.getItem(STORAGE_KEY);
        if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch (e) { logger.warn('settings-core', '读取设置失败:', e); }
    return { ...DEFAULT_SETTINGS };
}