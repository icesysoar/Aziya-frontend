<script lang="ts">
// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// standalone/components/SettingsModal.js
// ============================================================================
// S5: 设置弹窗 (分类侧边栏)
// ============================================================================
// 结构 (ui-75 重组):
//   - 左侧分类栏: 我的 / 助手 / 记忆 / 技能 / 模型 / 通用 / 主题 / 快捷键 / 关于
//     (2026-10-04: 记忆自「我的」拆出独立分类; 技能由注册区块提供, order 与硬编分类同一序列, 排在记忆之下)
//   - 右侧内容区: 根据分类渲染对应设置项
//   - 设置持久化到 localStorage
// ui-75 变更: 主题拆独立板块 (皮肤=themeStore 唯一真相源 + 自定义色覆盖层 + 字体全局设置);
//   快捷键改为 canvas-keymap KEYMAP 派生只读表 (下线假录制/customShortcuts);
//   软件更新移入「关于」(顺带修复 setStatus 未定义 ReferenceError);
//   下线标记分类与全部零消费假控件 (enableNotifications/compactMode/syncTheme/
//   connectionMode/nodeLibraryColorScheme/showCategoryColorBlocks/sortAlphabetically/color*5)。
// ============================================================================

import { defineComponent, h, ref, watch, onMounted, onUnmounted } from 'vue';
import SettingsPathGuardPanel from './ui-SettingsPathGuardPanel.vue'
// 2026-10-26: 「设置」从助手摘要进来要直接落到 助手 这一页（跨窗口与同窗同一条落点通道）
import { readSettingsFocus, SETTINGS_FOCUS_EVENT, SETTINGS_FOCUS_KEY } from './core-settings-focus.ts'
// R155: 导航宽度拖拽收进公共件（全项目唯一实现），本窗不再自写一份
import { usePanelResize } from './composable-use-panel-resize.ts'
import { useUiStore } from './ui-store.ts';
import { getProvidersSummary, saveProviderConfig, testProvider, fetchModels, getModelRoles, saveModelRoles, getApiKey } from '../node-packages/llm/core/llm-providers.ts';
import { MODEL_ROLES, MODEL_ROLE_LABEL, MODEL_ROLE_HINT } from '../node-packages/llm/core/llm-model-roles.ts';
// ：模型清单的判据单点（输入栏 pill、助手档案卡、画布 LLM 节点、本文件的「默认模型」行共读这一处）。
// ：地址归一不在这里做（判据一处 = 后端保存那一道，响应 warnings 会点名，保存后 load() 再读回来的就是基址）。
import { modelGroupsFromSummary, providerScopeOf, providerNeedsApiKey, splitModelSources } from '../node-packages/llm/core/llm-provider-models.ts';
// AB.1.2: 模型协议下拉 (枚举/配置表/归一化/白名单)
import { protocolOptionsFor, normalizeProtocol, isApiWhitelisted } from '../node-packages/llm/core/llm-provider-apis.ts';
// AB.1.2: toast 提示 (协议不在白名单)
import { useToastStore } from './ui-toast.ts';
import { logger } from './core-logger.ts';
import { buildConnectionConfig } from './core-connection-config.ts';
// nodes-66: 主题单一真相源 = hana-theme (stores/theme.ts); 本文件只做迁移/覆盖层
// ui-75: 主题面板皮肤切换直接走 useThemeStore (setTheme = persist + DOM 回放)
import { applyThemeToDom, resolveTheme, readStoredTheme, persistTheme, useThemeStore, refreshShellTheme, isDarkThemeId } from './ui-theme.ts';
// ui-75: 快捷键唯一真相源 = canvas-keymap KEYMAP (面板只读派生, 下线双源假录制)
import { keymapDisplay, KEYMAP_GROUPS } from './node-canvas-keymap.ts';
// 关于页版本号单一真相源 = 根 package.json (Vite 原生 JSON import; 旧实现硬编码 'v0.0.1' 双源, 改版本必漏改)
// 应用壳（2026-11-27）：原指 src/package.json（LocalEngine 沙箱 esbuild 替身的壳声明）—— 该文件已随替身退役删除，
// 版本真相源改指仓库根 package.json（name/version/dependencies 同域）。
import appPackage from '../package.json';
// 版本号格式单点 (V0.N = 提交次数即次版本号): 本文件只拼 'V' 前缀, 不做第二次格式化
import { formatAppVersion } from './core-app-version.ts';
// R157: 设置读取与开机回放迁公共包（首屏不再静态背设置窗）；re-export 保留公共面
import { STORAGE_KEY, FONT_STEPS, FONT_MIN, FONT_MAX, applyFontSettings, applyCustomTheme, clearCustomTheme, applyNamedTheme, applySavedTheme, loadSettings } from './core-settings-core.ts';
export { applySavedTheme, applyCustomTheme, clearCustomTheme, applyNamedTheme, applyFontSettings, loadSettings } from './core-settings-core.ts';
// ：自定义皮肤的清单/取色/落色住在 lib 叶子，主题 store 与设置面板共读同一份
// 2026-10-21 续：内置配色（猛男粉/天空蓝/清新绿）也住在同一枚叶子 —— 面板与 store 都只认那一份定义
import { THEME_COLOR_KEYS, THEME_COLOR_GROUPS, THEME_COLOR_LABELS, clearThemeColors, currentThemeColors, toHexColor, buildThemeFile, parseThemeFile, uniqueThemeName, deriveThemeColors, paletteFromColors, themeColorsFor, findBuiltinSkin, builtinColorsFor, builtinTwinOf } from './core-custom-theme.ts';
// 续（用户 2026-10-21：「设置里面的下拉菜单还没有统一」）：设置里的下拉也吃注册表那一件，
// 未展开与展开都是同一份外观 —— 此前 __select（原生）与 __input（另一套盒子）各画一份。
import { controlOf } from './core-registry.ts';
const AnSelect = controlOf('select');

// ─── ui-43 质感升级: 内联 SVG 图标 (outline 风格, 对齐 DeepSeek harness 图标气质, currentColor 双主题) ───
const ICON_CHEVRON_DOWN = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3.5 5.25L7 8.75l3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_TRASH = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2.75 4.75h10.5M6.25 4.5V3.4a1.15 1.15 0 0 1 1.15-1.15h1.2a1.15 1.15 0 0 1 1.15 1.15v1.1M4.25 4.9l.55 7.7a1.5 1.5 0 0 0 1.5 1.4h3.4a1.5 1.5 0 0 0 1.5-1.4l.55-7.7M6.7 7.5v3.6M9.3 7.5v3.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// 导出 / 导入（对齐 ComfyUI 色彩主题那一行：同一颗按钮区，图标表意一致）
const ICON_EXPORT = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 2.5v7m0 0 2.5-2.5M8 9.5 5.5 7M3 9.5v2.7c0 .4.3.8.8.8h8.4c.5 0 .8-.4.8-.8V9.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_IMPORT = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M8 9.5v-7m0 0L5.5 5M8 2.5 10.5 5M3 9.5v2.7c0 .4.3.8.8.8h8.4c.5 0 .8-.4.8-.8V9.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

import { setLocale as i18nSetLocale, t as i18nT } from './ui-i18n.ts';
// 工作步骤展示（2026-11-19 用户令「这一档必须真能用」）：面板只是**编辑面** ——
// 策略表与判据住在 chat-dialog/transcript-view.ts（唯一落点），工具卡与对话板读那一份生效值。
// 值不进 alpha_settings_v1（那是第二份真相源），档位句子也不在这里写死（措辞只在 i18n）。
import {
  TRANSCRIPT_VIEW_MODES, COLLAPSE_TIMINGS, FOLDED_REPLIES,
  transcriptView, setTranscriptView, presentation,
} from '../node-packages/chat/core/chat-transcript-view.ts';
import { listSettingsBlocks, getSettingsBlock, registerSettingsBlock } from './core-settings-blocks.ts';

// N13: 分类树 (ui-75 重组: 主题拆独立板块; 标记/节点库随零消费假控件下线)
// order = 侧边栏全局序列（与注册区块共用一张表，见上方 skills 的 order:35）。
// 2026-10-04 新增 memory(30)：自「我的」拆出独立分类，排在「助手」之下。
const CATEGORIES = [
    { key: 'modelService', label: '模型', icon: iconModelService, order: 40 },  // ui-62: 高频分类前移 (原居末位)
    { key: 'extensions', label: '扩展', icon: iconGeneral,     order: 45 },  // 2026-10-16: 壳内浏览器扩展管理（B 案）
    { key: 'general',   label: '通用',    icon: iconGeneral,      order: 50 },
    { key: 'theme',     label: '主题',    icon: iconTheme,        order: 60 },  // ui-75: 皮肤/自定义色覆盖/字体
    { key: 'shortcuts', label: '快捷键',  icon: iconKeyboard,     order: 70 },
    { key: 'about',     label: '关于',    icon: iconInfo,         order: 80 },
    // ui-61 下线: browser/work 两分类为零消费死设置; ui-75 下线: marking/library 分类 (其设置项 src 内零消费)
];

// (Phase H): 设置中枢上盘（localStorage 降为离线兜底）
import { pushUserSettingsKey, getUserSettingsTopKey, putUserSettingsTopKey, readHydratedUserSetting, rememberHydratedUserSetting } from './core-user-settings.ts';
// 壳内 AI 浏览器那一格：键名与布尔口径都在 lib/shell-browser.ts 单点（主进程开机读同一个键）
import { SHELL_BROWSER_SETTING_KEY, isShellBrowserOn } from './sys-shell-browser-shared.ts';

export function saveSettings(settings) {
    try {
        const raw = JSON.stringify(settings);
        rememberHydratedUserSetting(STORAGE_KEY, raw);
        localStorage.setItem(STORAGE_KEY, raw);
        // -8 (S8): 设置总线广播 —— lib/group-chat-feature.ts 等响应式消费方同步（同标签页 storage 事件不触发，需手动派发）
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('alpha-settings-saved'));
        pushUserSettingsKey('alpha_settings_v1');
    } catch (e) { logger.warn('SettingsModal', '保存设置失败:', e); }
}

// ── 增量 1：外壳改 <template>，面板仍为 h()，由 VNodeHost 承载 ──
// VNodeHost：让模板能渲染「返回 VNode 的函数」（各分类图标与当前面板）。
// 后续把某个面板转成模板后，直接从这里摘掉对应 h() 函数即可，一步一提交。
// （2026-10-09）修复：原先它定义在 setup() 里靠 return 交给模板 —— 普通 <script>
// 的模板编译没有 bindingMetadata，<VNodeHost> 走运行时 resolveComponent，只查
// components 选项与全局注册，**setup 返回值不在其列** ⇒ 解析失败回退成原生
// <vnodehost> 元素（prop 变 HTML attribute），内容区与侧栏图标全空。
// 修法 = 提到模块作用域 + 进 components 选项注册；「setup 返回的组件模板能解析」
// 是 <script setup> 的编译期待遇，普通 <script> 没有。锁：settings-content-render.test.ts。
const VNodeHost = defineComponent({
    name: 'VNodeHost',
    props: { renderFn: { type: Function, required: true } },
    setup: (p: { renderFn: () => unknown }) => () => p.renderFn(),
});

export default defineComponent({
    name: 'SettingsModal',
    components: { VNodeHost },
    props: {
        open: { type: Boolean, default: false },
        // 调用方可指定打开时停在哪一页 (如节点里点「管理服务」→ 'modelService')；缺省仍落「我的」
        initialCategory: { type: String, default: '' },
        /**
         * 2026-11-12：嵌进主窗那层「设置/日志/仓库」合体浮窗时置真 ——
         * 不再自己铺满整扇窗（position:fixed），只填内容区，左侧页签栏由外层统一画。
         * 独立窗（#/aux/settings、#/settings）仍走缺省的整页档。
         */
        embedded: { type: Boolean, default: false },
    },
    emits: ['close', 'update'],
    setup(props, { emit }) {
        const activeCategory = ref(props.initialCategory || 'my');  // N13: 默认打开"我的"
        // 弹窗常驻挂载 (App 侧只切 :open) → 带分类再打开必须跟着跳转，
        // 否则第二次以后永远停在上一次那一页。
        watch(
            () => [props.open, props.initialCategory] as [boolean, string],
            ([open, cat]) => { if (open && cat) activeCategory.value = cat },
        );
        // 落点只在「刚写下的那一次」生效（按 at 去重）—— 否则 60s 内从顶栏再开设置会被旧纸条带偏
        let lastFocusAt = 0;
        function applySettingsFocus() {
            const f = readSettingsFocus();
            if (!f || f.at <= lastFocusAt) return;
            lastFocusAt = f.at;
            if (f.category) activeCategory.value = f.category;
        }
        function onFocusStorage(e) { if (e?.key === SETTINGS_FOCUS_KEY) applySettingsFocus(); }
        onMounted(() => {
            applySettingsFocus();
            window.addEventListener(SETTINGS_FOCUS_EVENT, applySettingsFocus);
            window.addEventListener('storage', onFocusStorage);
        });
        onUnmounted(() => {
            window.removeEventListener(SETTINGS_FOCUS_EVENT, applySettingsFocus);
            window.removeEventListener('storage', onFocusStorage);
        });
        watch(() => props.open, (on) => { if (on) applySettingsFocus(); });
        const settings = ref(loadSettings());
        const ui = useUiStore();
        // ui-75: 皮肤切换唯一真相源 (hana-theme via themeStore); 更新按钮状态本地化
        const themeStore = useThemeStore();
        const updaterStatus = ref('');
        // 2026-09-26 关于页重构: 检查中态 (防连点) + 结果着色类型 (ok=主色 / error=红 / info=灰)
        const updaterChecking = ref(false);
        const updaterStatusKind = ref<'ok' | 'error' | 'info'>('info');
        // 2026-10-16 更新二态: available=检查发现主线领先 (露出「更新到主线」按钮),
        // updating=更新执行中 (防连点)。原 updater:status 事件流随死桥一并删除。
        const updaterAvailable = ref(false);
        const updaterUpdating = ref(false);
        const fontOpen = ref(false);      // 字号六档区折叠态 (概览一行 ⇄ 六个数字框)
        const customThemeName = ref('');  // 「保存为皮肤」的名字草稿
        const themeMsg = ref('');         // 导入/导出的结果（就地提示，不弹窗打断）
        const themeDetailOpen = ref<Record<string, boolean>>({}); // 每组「分别调色」的展开态

        // AA1.5 / R155: 左侧导航宽度可拖 (160~280px, 持久化) — 拖拽实现收进公共包
        // usePanelResize（与侧栏同一枚）；参数与旧版逐字同：同存储键 / 同上下限 / 同缺省。
        const sidebarResize = usePanelResize({ storageKey: 'alpha_settings_sidebar_w', min: 160, max: 280, defaultWidth: 180 });
        const sidebarWidth = sidebarResize.width;
        const onResizerDown = sidebarResize.start;

        // E5 + P18-B: 启动时回放主题 (custom 拾色器 / 命名主题); 应用初始化已回放, 此处保设置面板打开时一致
        onMounted(() => {
            applySavedTheme();
        });

        // AA1.1: ESC 关闭之一 (App.vue/AgentChatView 实例均无 Esc, 统一在此兜底)
        // P4 修复: 改 document **capture** 阶段监听。CanvasPanel 在 document capture 用
        // stopPropagation 拦截 Escape (防 vue-flow 重选中), 原 window bubble 监听永远收不到;
        // 同为 document+capture 的监听器不受 stopPropagation 影响 (仅 stopImmediatePropagation 才拦),
        // 故 ESC 能同时 取消选中 + 关闭设置浮窗。
        function onWindowKeydown(e) {
            if (e.key === 'Escape' && props.open) {
                emit('close');
            }
        }
        onMounted(() => document.addEventListener('keydown', onWindowKeydown, true));
        onUnmounted(() => document.removeEventListener('keydown', onWindowKeydown, true));

        function close() {
            emit('close');
        }

        function update(key, value) {
            settings.value = { ...settings.value, [key]: value };
            saveSettings(settings.value);
            // E5 + ui-75: theme 键仅作「自定义色覆盖层」开关; 基底皮肤 = themeStore.setTheme 直写
            if (key === 'theme') {
                if (value === 'custom') applyCustomTheme(settings.value);
                else clearCustomTheme();
            } else if (key === 'fontSizes' || key === 'fontStack') {
                // ui-75: 字号六档/字体栈实时写入 :root CSS 变量
                applyFontSettings(settings.value);
            } else if (key && key.startsWith('customColors.')) {
                // 单个 customColors 子键变更 → 实时写入 :root
                if (settings.value.theme === 'custom') applyCustomTheme(settings.value);
            } else if (key === 'logLevel') {
                // PA4: 日志级别受 Settings 控制 → 同步 Logger + ui-store
                ui.setLogLevel(value);
            } else if (key === 'language') {
                // PF4: 语言切换 — 调用 i18n.setLocale (localStorage 持久化 + 全局响应式)
                // 八报审计: 原此处误用 locale 串调 logger.setLevel (日志级别被脏值覆盖), 已删
                try {
                    i18nSetLocale(value)
                } catch (e) { logger.warn('SettingsModal', 'setLocale 失败:', e) }
            }
            emit('update', { key, value, settings: settings.value });
        }

        // E5: 自定义主题拾色器行 (写入 customColors[cssVar])
        function borderFallback() {
            // 边框 token 是 rgba(…, 0.10)，拾色器只能给实色；用同深度的一档近似，别拿纯黑冒充
            return themeStore.isDark() ? '#3A3A3C' : '#E5E5EA';
        }
        function themeModeDark() { return themeStore.isDark() }
        function currentOverrides() {
            const ov = settings.value.customOverrides || {};
            return { light: { ...(ov.light || {}) }, dark: { ...(ov.dark || {}) } };
        }
        function effectiveThemeColor(cssVar) {
            const colors = settings.value.customColors || {};
            const actual = currentThemeColors()[cssVar] || '';
            return colors[cssVar] || (cssVar === '--an-border' && (!actual || actual === '#000000') ? borderFallback() : actual) || '#000000';
        }
        /**
         * 写「色位 + 分档细节」并重新推导当前档的九个 token。
         * 存色位而不是只存九个十六进制，就是为了顶栏切明暗时还能在用户那套色上推出另一档。
         * ⚠ 只写覆盖层，**绝不回写那颗配色本身**（自定义的与内置的都一样）：拾色器动的是工作副本，
         *   要留下就得走「另存为新皮肤」（用户 2026-10-21：「编辑只是临时调整，而不是修改我们已经
         *   调过色的那个自定义样式」）。原先那一支把改动直接 map 回 customThemes 的写法已删。
         */
        function applyPaletteEdit(nextPalette, nextOverrides) {
            const dark = themeModeDark();
            const colors = deriveThemeColors(nextPalette, nextOverrides, dark, settings.value.customColors);
            settings.value = { ...settings.value, customPalette: nextPalette, customOverrides: nextOverrides, customColors: colors };
            saveSettings(settings.value);
            if (settings.value.theme === 'custom') applyCustomTheme(settings.value);
        }
        function setPaletteColor(key, value) {
            applyPaletteEdit({ ...(settings.value.customPalette || {}), [key]: value }, currentOverrides());
        }
        function setDetailColor(cssVar, value) {
            const mode = themeModeDark() ? 'dark' : 'light';
            const ov = currentOverrides();
            ov[mode] = { ...ov[mode], [cssVar]: value };
            applyPaletteEdit({ ...(settings.value.customPalette || {}) }, ov);
        }
        function renderThemeColor(label, cssVar, desc = '', indented = false) {
            const value = effectiveThemeColor(cssVar);
            return h('div', { class: 'alpha-settings__row', style: indented ? 'padding-left:24px' : '' }, [
                h('div', { class: 'alpha-settings__row-info' }, [
                    h('div', { class: 'alpha-settings__row-label' }, label),
                    desc ? h('div', { class: 'alpha-settings__row-desc' }, desc) : null,
                ]),
                h('label', { class: 'alpha-settings__color' }, [
                    h('input', {
                        type: 'color',
                        value,
                        onChange: (e) => setDetailColor(cssVar, e.target.value),
                    }),
                    h('span', { class: 'alpha-settings__color-value' }, value.toUpperCase()),
                ]),
            ]);
        }
        /** 5 个色位（4 主色 + 强调色）：改色位=整套按档重推；勾「分别调色」才铺开逐格覆盖 */
        function renderThemeGroup(group) {
            const palette = settings.value.customPalette || {};
            const value = palette[group.key] || effectiveThemeColor(group.main);
            const hasDetails = group.tokens.length > 1;
            const open = !!themeDetailOpen.value[group.key];
            const rows = [
                h('div', { class: 'alpha-settings__row' }, [
                    h('div', { class: 'alpha-settings__row-info' }, [
                        h('div', { class: 'alpha-settings__row-label' }, group.label),
                        h('div', { class: 'alpha-settings__row-desc' }, group.desc),
                    ]),
                    h('div', { style: 'display:flex;gap:10px;align-items:center' }, [
                        hasDetails ? h('label', {
                            style: 'display:inline-flex;gap:5px;align-items:center;white-space:nowrap;font:var(--an-font-caption);color:var(--an-muted-foreground)',
                            title: '勾选后展开这一组的每个细节，可分别调色',
                        }, [
                            h('input', {
                                type: 'checkbox',
                                checked: open,
                                onChange: (e) => { themeDetailOpen.value = { ...themeDetailOpen.value, [group.key]: e.target.checked }; },
                            }),
                            '分别调色',
                        ]) : null,
                        h('label', { class: 'alpha-settings__color' }, [
                            h('input', {
                                type: 'color',
                                value,
                                onChange: (e) => setPaletteColor(group.key, e.target.value),
                            }),
                            h('span', { class: 'alpha-settings__color-value' }, value.toUpperCase()),
                        ]),
                    ]),
                ]),
            ];
            if (hasDetails && open) {
                for (const token of group.tokens) {
                    rows.push(renderThemeColor(THEME_COLOR_LABELS[token] || token, token, token, true));
                }
            }
            return rows;
        }

        // 字号六档 —— 默认折叠成一行概览 (对齐下方「模型」区的 编辑/收起 口径),
        // 点「编辑字号」才铺开六个数字框。每档实时写 :root --an-text-*。
        // 概览行显示的数**取自 :root 当前生效值**，所以「改了没变」当场可辨。
        function effectiveFontPx(step) {
            const raw = (settings.value.fontSizes || {})[step.key];
            if (raw != null && raw !== '') return raw;
            const n = Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue(step.cssVar)));
            return Number.isFinite(n) ? String(n) : '';
        }
        function renderFontSizeRow(step) {
            const sizes = settings.value.fontSizes || {};
            return h('div', { class: 'alpha-settings__row' }, [
                h('div', { class: 'alpha-settings__row-info' }, [
                    h('div', { class: 'alpha-settings__row-label' }, step.label),
                    h('div', { class: 'alpha-settings__row-desc' }, `${step.hint} · ${FONT_MIN}–${FONT_MAX}px，清空 = 回落默认`),
                ]),
                h('input', {
                    class: 'alpha-settings__input',
                    style: 'width:72px;flex:none;text-align:right',
                    type: 'number',
                    min: String(FONT_MIN),
                    max: String(FONT_MAX),
                    step: '1',
                    value: effectiveFontPx(step),
                    onInput: (e) => update('fontSizes', { ...sizes, [step.key]: e.target.value }),
                }),
            ]);
        }
        function renderFontSection() {
            const open = fontOpen.value;
            return [
                h('div', { class: 'alpha-settings__row' }, [
                    h('div', { class: 'alpha-settings__row-info' }, [
                        h('div', { class: 'alpha-settings__row-label' }, '字号阶梯'),
                        h('div', { class: 'alpha-settings__row-desc' },
                            FONT_STEPS.map((s) => `${s.label.split(' ')[0]} ${effectiveFontPx(s)}`).join(' · ') + '（当前生效值）'),
                    ]),
                    h('div', { style: 'display:flex;gap:6px;flex:none' }, [
                        h('button', {
                            class: 'alpha-settings__btn' + (open ? ' alpha-settings__btn--primary' : ''),
                            style: 'cursor:pointer',
                            onClick: () => { fontOpen.value = !open },
                        }, [open ? '收起' : '编辑字号']),
                        h('button', {
                            class: 'alpha-settings__btn',
                            style: 'cursor:pointer',
                            title: '清空六个覆盖值，回落到 typography.css 默认阶梯',
                            onClick: () => update('fontSizes', {}),
                        }, ['恢复默认']),
                    ]),
                ]),
                ...(open ? FONT_STEPS.map((step) => renderFontSizeRow(step)) : []),
            ];
        }

        function renderToggle(label, key, desc = '') {
            const checked = !!settings.value[key];
            return h('div', { class: 'alpha-settings__row' }, [
                h('div', { class: 'alpha-settings__row-info' }, [
                    h('div', { class: 'alpha-settings__row-label' }, label),
                    desc ? h('div', { class: 'alpha-settings__row-desc' }, desc) : null,
                ]),
                h('label', { class: 'alpha-switch' }, [
                    h('input', {
                        type: 'checkbox',
                        checked,
                        onChange: (e) => update(key, e.target.checked),
                    }),
                    h('span', { class: 'alpha-switch__slider' }),
                ]),
            ]);
        }

        function renderSelect(label, key, options, desc = '') {
            return h('div', { class: 'alpha-settings__row' }, [
                h('div', { class: 'alpha-settings__row-info' }, [
                    h('div', { class: 'alpha-settings__row-label' }, label),
                    desc ? h('div', { class: 'alpha-settings__row-desc' }, desc) : null,
                ]),
                h(AnSelect, {
                    class: 'alpha-settings__dd',
                    modelValue: settings.value[key] || '',
                    options: options.map((opt) => ({ value: String(opt.value), label: String(opt.label) })),
                    'onUpdate:modelValue': (v) => update(key, v),
                }),
            ]);
        }

        // 工作步骤展示的三行：控件本体走注册表那一件（§2.20），值绑的是 transcript-view 的 store。
        // 与上面 renderSelect 的区别不是样式，是**真相源**：这一族的生效值由渲染层读，
        // 把档位塞进 settings 那团就多了第二份定义（改这里、渲染层不认）。
        function renderBoundSelect(labelKey, descKey, current, options, onPick) {
            return h('div', { class: 'alpha-settings__row' }, [
                h('div', { class: 'alpha-settings__row-info' }, [
                    h('div', { class: 'alpha-settings__row-label' }, i18nT(labelKey)),
                    h('div', { class: 'alpha-settings__row-desc' }, i18nT(descKey)),
                ]),
                h(AnSelect, {
                    class: 'alpha-settings__dd',
                    modelValue: current,
                    options: options.map((opt) => ({ value: String(opt.value), label: String(opt.label) })),
                    'onUpdate:modelValue': (v) => onPick(String(v)),
                }),
            ]);
        }

        // ui-75 下线: renderShortcutHints (docs/shortcuts.md 死引用; 键位说明并入快捷键分类真表)、
        // renderColor (标记分类随零消费 color* 设置下线)。

        // PE2 → ui-75: 检查更新移入「关于」。2026-10-16 重写: 原实现调用未定义的
        // setStatus (点击必抛 ReferenceError), 后补的 electron-updater 实现又因该包不在
        // dependencies 而必崩; 新实现 = 主进程 updater.ts (git 主线提交数比对 + fetch +
        // merge --ff-only), preload 两个真通道 (updaterCheck/updaterUpdate)。重启生效。
        function renderUpdaterRow() {
            return h('div', { class: 'alpha-settings__about-group-row alpha-settings__about-group-row--update' }, [
                h('div', { class: 'alpha-settings__about-update-info' }, [
                    h('div', { class: 'alpha-settings__row-label' }, '软件更新'),
                    h('div', { class: 'alpha-settings__row-desc' }, '与 GitHub 主线（icesysoar/OpenAziya · master）比对提交数；更新 = 快进到主线最新，重启应用后生效。'),
                    updaterStatus.value
                        ? h('span', {
                              class: 'alpha-settings__about-update-status alpha-settings__about-update-status--' + updaterStatusKind.value,
                          }, updaterStatus.value)
                        : null,
                ]),
                h('div', { class: 'alpha-settings__about-update-actions' }, [
                    h('button', {
                        class: 'alpha-settings__btn',
                        disabled: updaterChecking.value,
                        onClick: doUpdaterCheck,
                    }, updaterChecking.value ? '检查中…' : '检查更新'),
                    updaterAvailable.value
                        ? h('button', {
                              class: 'alpha-settings__btn alpha-settings__btn--primary',
                              disabled: updaterUpdating.value,
                              onClick: doUpdaterUpdate,
                          }, updaterUpdating.value ? '更新中…' : '更新到主线')
                        : null,
                ]),
            ]);
        }

        // 检查更新 (只读): 主线领先 → 报差量 + 露出「更新到主线」; 一致 → 报提交总数。
        async function doUpdaterCheck() {
            if (updaterChecking.value) return;
            if (!(window.electron && window.electron.updaterCheck)) {
                updaterAvailable.value = false;
                updaterStatusKind.value = 'info';
                updaterStatus.value = '当前环境不支持自动更新（需桌面端）';
                return;
            }
            updaterChecking.value = true;
            updaterStatus.value = '';
            try {
                const r = await window.electron.updaterCheck();
                if (r.ok) {
                    updaterAvailable.value = !!r.available;
                    updaterStatusKind.value = 'ok';
                    if (r.available) {
                        const ahead = r.remoteCommits != null && r.localCommits != null
                            ? r.remoteCommits - r.localCommits
                            : null;
                        updaterStatus.value = ahead != null
                            ? '主线领先 ' + ahead + ' 个提交（本地 ' + r.localCommits + ' / 主线 ' + r.remoteCommits + '）'
                            : '主线有新的提交，点「更新到主线」升级';
                    } else {
                        // 本地领先（有未推送提交）与「真的一致」是两件事 —— 不许把前者说成"已是最新版本"
                        if (r.localAhead && r.localCommits != null && r.remoteCommits != null) {
                            updaterStatusKind.value = 'info';
                            updaterStatus.value = '本地领先主线 ' + (r.localCommits - r.remoteCommits) + ' 个提交（有未推送的本地提交）—— 主线暂无新内容';
                        } else {
                            updaterStatus.value = r.localCommits != null
                                ? '已是最新版本（与主线一致，共 ' + r.localCommits + ' 个提交）'
                                : '已是最新版本';
                        }
                    }
                } else {
                    updaterAvailable.value = false;
                    updaterStatusKind.value = 'error';
                    updaterStatus.value = '检查更新失败: ' + (r.error || '未知');
                }
            } catch (e) {
                updaterAvailable.value = false;
                updaterStatusKind.value = 'error';
                updaterStatus.value = '检查更新失败: ' + (e?.message || e);
            } finally {
                updaterChecking.value = false;
            }
        }

        // 执行更新 (写操作): ff-only 快进。非 git / 工作区脏 / 离线都在主进程侧被拒,
        // 这里只如实转呈 error —— 不假装成功 (用户口径: 别搞假按钮)。
        async function doUpdaterUpdate() {
            if (updaterUpdating.value) return;
            if (!(window.electron && window.electron.updaterUpdate)) {
                updaterStatusKind.value = 'info';
                updaterStatus.value = '当前环境不支持自动更新（需桌面端）';
                return;
            }
            updaterUpdating.value = true;
            try {
                const r = await window.electron.updaterUpdate();
                if (r.ok && r.updated) {
                    updaterAvailable.value = false;
                    updaterStatusKind.value = 'ok';
                    updaterStatus.value = '已快进到主线最新（' + r.localCommits + ' 个提交）—— 重启应用后生效';
                } else if (r.ok && !r.updated) {
                    updaterAvailable.value = false;
                    updaterStatusKind.value = 'info';
                    updaterStatus.value = '无需更新：已与主线一致';
                } else {
                    updaterStatusKind.value = 'error';
                    updaterStatus.value = '更新失败: ' + (r.error || '未知');
                }
            } catch (e) {
                updaterStatusKind.value = 'error';
                updaterStatus.value = '更新失败: ' + (e?.message || e);
            } finally {
                updaterUpdating.value = false;
            }
        }


        // ─── 通用 (ui-75 精简: 主题/字体项移入「主题」分类; 零消费假控件下线) ───
        // ─── 壳内 AI 浏览器开关（2026-10-09）───────────────────────────────
        // 这一格**不住**在 settings 那团 localStorage 对象里：主进程读的是 user-settings 文档的
        // 顶层键（main.ts 开机读那一次决定要不要起领帧循环），所以走 get/putUserSettingsTopKey。
        // 缺省关是 2026-10-08 那条裁定的一部分，这里只是把「人也能打开它」这条路补上，不改缺省值。
        const shellBrowserOn = ref(false);
        const shellBrowserKnown = ref(false);
        const shellBrowserMsg = ref('');
        async function loadShellBrowser() {
            const raw = await getUserSettingsTopKey(SHELL_BROWSER_SETTING_KEY);
            shellBrowserOn.value = isShellBrowserOn(raw);
            shellBrowserKnown.value = true;
        }
        async function saveShellBrowser(next) {
            shellBrowserMsg.value = '';
            const ok = await putUserSettingsTopKey(SHELL_BROWSER_SETTING_KEY, next ? '1' : '0');
            if (!ok) { shellBrowserMsg.value = '没写进去：后端不可达，这一格还是上一次的值'; return; }
            shellBrowserOn.value = next;
            shellBrowserMsg.value = next ? '已打开 —— 重启应用壳后生效' : '已关闭 —— 重启应用壳后生效';
        }
        watch(() => props.open, (v) => { if (v) void loadShellBrowser(); });
        function renderShellBrowserRow() {
            return h('div', { class: 'alpha-settings__row' }, [
                h('div', { class: 'alpha-settings__row-info' }, [
                    h('div', { class: 'alpha-settings__row-label' }, '壳内 AI 浏览器（供工作流落点「应用壳内」）'),
                    h('div', { class: 'alpha-settings__row-desc' },
                        '闲鱼采集这类流程里那颗「打开网页」把落点选成「应用壳内」时，页会开在我们自己那扇独立窗里（独立资料夹：登录态单独保存、Agent 与你共用）。改这一格要重启应用壳才生效。'
                        + (shellBrowserKnown.value ? '' : '（正在读当前值…）')
                        + (shellBrowserMsg.value ? ' · ' + shellBrowserMsg.value : '')),
                ]),
                h('label', { class: 'alpha-switch' }, [
                    h('input', {
                        type: 'checkbox',
                        checked: shellBrowserOn.value,
                        onChange: (e) => { void saveShellBrowser((e.target as HTMLInputElement).checked) },
                    }),
                    h('span', { class: 'alpha-switch__slider' }),
                ]),
            ]);
        }

        function renderGeneralPanel() {
            return h('div', { class: 'alpha-settings__panel' }, [
                h('h3', { class: 'alpha-settings__panel-title' }, '通用'),
                // ui-61 下线: showPassRate/showTaskProgress —— Alpha Noise 量化项目残留
                // ui-75 下线: 通知/紧凑模式/同步后端主题/连线曲线类型 (src 内零读取方)
                renderToggle('显示画布网格', 'showGrid', '在画布背景显示对齐网格'),
                renderToggle('节点对齐网格', 'snapToGrid', '拖拽节点时自动吸附到网格'),
                renderShellBrowserRow(),
                renderSelect('界面语言', 'language', [
                    { value: 'zh', label: '中文' },
                    { value: 'en', label: 'English' },
                ]),
                renderSelect('日志级别', 'logLevel', [
                    { value: 'debug', label: '调试 (全部)' },
                    { value: 'info',  label: '信息 (info/warn/error)' },
                    { value: 'warn',  label: '警告 (warn/error)' },
                    { value: 'error', label: '错误 (仅 error)' },
                ], 'PA4: 控制画布/节点库/蓝图的日志输出级别; 低于该级别的日志被过滤'),
                renderSelect('滚轮行为', 'wheelBehavior', [
                    { value: 'pan',  label: '滚轮平移 (Ctrl+滚轮缩放)' },
                    { value: 'zoom', label: '滚轮缩放 (Ctrl+滚轮平移)' },
                ], '对齐原版 ComfyUI 默认: 滚轮平移, Ctrl+滚轮缩放'),
                // 工作步骤展示（2026-11-19）：三行绑的是 store 生效值，渲染层读同一个 policy。
                // 锁 transcript-view.test.ts ③ 钉住"面板改的就是渲染层读的那一份"。
                renderBoundSelect('chat.transcript.title', 'chat.transcript.description', transcriptView.value.mode,
                    TRANSCRIPT_VIEW_MODES.map((m) => ({ value: m, label: i18nT(`chat.transcript.${m}`) })),
                    (v) => setTranscriptView({ mode: v })),
                renderBoundSelect('chat.transcript.collapseTitle', 'chat.transcript.collapseDesc', transcriptView.value.collapseTiming,
                    COLLAPSE_TIMINGS.map((c) => ({ value: c, label: i18nT(`chat.transcript.collapse${c === 'completion' ? 'AtCompletion' : 'AtNextInput'}`) })),
                    (v) => setTranscriptView({ collapseTiming: v })),
                // 那一档从不折叠（策略表里 foldCompletedTurns = false）⇒ 这一行没有读数可改，
                // 按下去不动 = 假控件（§2.12），所以整行不给。判据读的是那一处，不在宿主写死档名。
                ...(presentation.value.foldCompletedTurns ? [
                    renderBoundSelect('chat.transcript.foldedTitle', 'chat.transcript.foldedDesc', transcriptView.value.foldedReplies,
                        FOLDED_REPLIES.map((r) => ({ value: r, label: i18nT(`chat.transcript.folded${r === 'all' ? 'All' : 'Final'}`) })),
                        (v) => setTranscriptView({ foldedReplies: v })),
                ] : []),
                // 路径闸档位编辑器（2026-10-24 吸收收尾）：判据与 REST 口都不在这里，
                // 本组件只是 settings/path-guard.json 的编辑面（挂「通用」不另开分类）。
                h(SettingsPathGuardPanel),
            ]);
        }

        // ─── ui-75: 主题 (皮肤 = themeStore/hana-theme 唯一真相源 + 自定义色覆盖层 + 全局字体) ───
        /**
         * 把「一颗配色」折成同一个形状：用户存的与内置的走同一条口，差别只剩 builtin 这一旗
         * （内置不可删、导出它自己的色位；两者都不接编辑回写 —— 见 applyPaletteEdit）。
         * 没色位的老皮肤按屏幕上那九格反推（与 themeColorsFor 同一把尺）。
         */
        function skinById(id) {
            if (!id) return null;
            const ct = themeStore.customThemes.find((t) => t.id === id);
            if (ct) {
                return {
                    id: ct.id,
                    name: ct.name,
                    base: ct.base,
                    palette: ct.palette && Object.keys(ct.palette).length ? { ...ct.palette } : paletteFromColors(ct.colors || {}),
                    overrides: ct.overrides ? { light: { ...ct.overrides.light }, dark: { ...ct.overrides.dark } } : { light: {}, dark: {} },
                    colors: { ...(ct.colors || {}) },
                    dark: !!ct.dark,
                    builtin: false,
                };
            }
            const sk = findBuiltinSkin(id);
            if (!sk) return null;
            return {
                id: sk.id, name: sk.name, base: sk.base, palette: { ...sk.palette },
                overrides: { light: {}, dark: {} },
                colors: builtinColorsFor(sk, isDarkThemeId(resolveTheme(sk.base))),
                dark: isDarkThemeId(resolveTheme(sk.base)),
                builtin: true,
            };
        }
        /**
         * 此刻生效的那颗配色。
         * 开着覆盖层时「是哪一颗」记在 activeThemeId（hana-theme 存的是基底，顶栏切明暗才推得对）；
         * 老数据里 hana-theme 直接是皮肤 id，那条也认。
         * 与内置同色又同名的那颗（builtinTwinOf）在显示上折回内置那一档：下拉里不出现第二份猛男粉。
         */
        function currentSkin() {
            const active = settings.value.activeThemeId;
            if (active && settings.value.theme === 'custom') {
                const byActive = skinById(active);
                if (byActive) return byActive;
            }
            return skinById(themeStore.current);
        }
        /** 下拉显示哪一档：有一颗配色在（存的或内置的）就显示它，否则显示基底 */
        function themeSelectValue() {
            const sk = currentSkin();
            if (!sk) return themeStore.current;
            // 与内置同色又同名 ⇒ 折回内置那一档的 id：列表里只有那一份，下拉必须指得中
            return sk.builtin ? sk.id : (builtinTwinOf(sk)?.id || sk.id);
        }
        /** 当前基底（配色档取它自己的 base；跟随系统解析成具体档） */
        function currentBaseId() {
            return currentSkin()?.base || resolveTheme(themeStore.current) || 'warm-paper';
        }
        /** 把当前实际生效的颜色收成一份可编辑调色板；force=true 全量重取（“回到当前皮肤”）。 */
        function seededCustomColors(force = false) {
            const actual = currentThemeColors();
            const prev = settings.value.customColors || {};
            const next = force ? {} : { ...prev };
            for (const key of THEME_COLOR_KEYS) {
                if (!force && next[key]) continue;
                let hex = actual[key] || toHexColor(getComputedStyle(document.documentElement).getPropertyValue(key).trim());
                // 边框是半透明色，转 hex 会丢 alpha ⇒ 用同深度的一档近似（纯黑会像给所有边缘描了黑边）
                if (key === '--an-border' && (!hex || hex === '#000000')) hex = borderFallback();
                if (hex) next[key] = hex;
            }
            return next;
        }
        function setColorOverlay(on) {
            if (on) {
                // 首次开启先对齐当前皮肤：否则一开就跳到一批不相干的默认色（用户会读成"没生效"）
                const colors = seededCustomColors(true);
                settings.value = {
                    ...settings.value,
                    customPalette: paletteFromColors(colors),
                    customOverrides: { light: {}, dark: {} },
                    customColors: colors,
                    activeThemeId: null,
                };
                saveSettings(settings.value);
                update('theme', 'custom');
            } else {
                settings.value = { ...settings.value, activeThemeId: null };
                update('theme', currentBaseId());
            }
        }
        /**
         * 下拉选皮肤：
         *   · 选基底（暖纸白/曜石黑/跟随系统）= 关掉自定义覆盖层，回到默认那一套；
         *   · 选一颗配色（内置或已存）= 把它的色位与细节**复制**进覆盖层并开着覆盖层
         *     （这样顶栏切明暗还会跟着推导）。**只复制、不接回写**：那一颗存好的色位从此不再动，
         *     用户在下面的拾色器里调的是工作副本（用户 2026-10-21 点名这一条）。
         */
        function selectTheme(id) {
            const sk = skinById(id);
            if (!sk) {
                settings.value = { ...settings.value, theme: id, activeThemeId: null };
                saveSettings(settings.value);
                clearCustomTheme();
                themeStore.setTheme(id);
                return;
            }
            const dark = isDarkThemeId(resolveTheme(sk.base));
            const palette = { ...sk.palette };
            const overrides = { light: { ...sk.overrides.light }, dark: { ...sk.overrides.dark } };
            const colors = deriveThemeColors(palette, overrides, dark, sk.colors);
            settings.value = {
                ...settings.value,
                theme: 'custom',
                activeThemeId: sk.id,
                customPalette: palette,
                customOverrides: overrides,
                customColors: colors,
            };
            saveSettings(settings.value);
            themeStore.setTheme(sk.base);
            applySavedTheme(); // 以刚写回的设置文档为准（setTheme 可能已按新档重推过颜色）
        }
        /**
         * 「另存为」永远造一颗新的（新 id），从不覆盖已有的那一颗 —— 用户 2026-10-21：
         * 「我选择了某个自定义样式后，在里面进行的编辑只是临时调整，而不是修改我们已经调过色的那个」。
         * 名字撞了内置那三枚时不改名、照存：那颗与内置同名同色的在**显示**层折回内置那一份
         * （allThemes 用 builtinTwinOf 过滤），他真调过色就自动回到下拉里，盘上的数据也不动。
         */
        function saveCurrentAsTheme() {
            const colors = seededCustomColors(true);
            const palette = { ...(settings.value.customPalette || {}), ...paletteFromColors(colors) };
            const overrides = currentOverrides();
            const base = currentBaseId();
            const name = (customThemeName.value || '').trim() || `我的皮肤 ${themeStore.customThemes.length + 1}`;
            const id = 'ct-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
            const theme = { id, name, base, dark: themeStore.isDark(), colors, palette, overrides };
            const list = [...themeStore.customThemes, theme];
            settings.value = {
                ...settings.value,
                customThemes: list,
                customPalette: palette,
                customOverrides: overrides,
                customColors: colors,
                theme: 'custom',
                activeThemeId: id,
            };
            saveSettings(settings.value);
            themeStore.setCustomThemes(list);
            applyCustomTheme(settings.value);
            customThemeName.value = '';
            themeMsg.value = `已存成新皮肤「${name}」，可在上方下拉选择（原来那颗没动）`;
        }
        function deleteCurrentCustomTheme() {
            const ct = currentSkin();
            if (!ct || ct.builtin) return;
            const list = themeStore.customThemes.filter((t) => t.id !== ct.id);
            settings.value = { ...settings.value, customThemes: list, theme: ct.base, activeThemeId: null };
            saveSettings(settings.value);
            themeStore.setCustomThemes(list);
            clearCustomTheme();
            themeStore.setTheme(ct.base);
            themeMsg.value = `已删除「${ct.name}」，回到默认配色`;
        }
        /** 放弃临时调整：把覆盖层换回那颗配色**存好的**那一套（内置的即代码里的那份色位） */
        function revertToSavedSkin() {
            const sk = currentSkin();
            if (!sk) return;
            const dark = isDarkThemeId(resolveTheme(sk.base));
            const palette = { ...sk.palette };
            const overrides = { light: { ...sk.overrides.light }, dark: { ...sk.overrides.dark } };
            settings.value = {
                ...settings.value,
                customPalette: palette,
                customOverrides: overrides,
                customColors: deriveThemeColors(palette, overrides, dark, sk.colors),
            };
            saveSettings(settings.value);
            applyCustomTheme(settings.value);
            themeMsg.value = `已放弃临时调整，回到「${sk.name}」存好的配色`;
        }

        function safeFileName(name) {
            return String(name || 'theme').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60);
        }

        function downloadThemeFile(name, text) {
            const blob = new Blob([text], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = safeFileName(name) + '.theme.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 0);
        }

        /** 导出当前主题：配色档（内置与自定义都算）导出**它本身**的色位，基底档导出屏幕现值 */
        function exportCurrentTheme() {
            const sk = currentSkin();
            const meta = themeStore.allThemes.find((t) => t.id === themeSelectValue()) || themeStore.allThemes.find((t) => t.id === themeStore.current);
            const name = sk ? sk.name : (meta ? meta.name : themeStore.current);
            const base = sk ? sk.base : currentBaseId();
            const dark = themeStore.isDark();
            let payload;
            if (sk) {
                payload = { name, base, dark: sk.dark, colors: { ...sk.colors }, palette: { ...sk.palette }, overrides: sk.overrides };
            } else {
                const overlay = settings.value.theme === 'custom';
                if (overlay) clearThemeColors();
                const colors = currentThemeColors();
                if (overlay) applyCustomTheme(settings.value);
                payload = { name, base, dark, colors, palette: paletteFromColors(colors) };
            }
            if (!Object.keys(payload.colors || {}).length) {
                themeMsg.value = '导出失败：当前皮肤没有读到任何颜色';
                return;
            }
            downloadThemeFile(name, buildThemeFile(payload));
            themeMsg.value = `已导出「${name}」`;
        }

        /** 导入只会**新增一颗自定义皮肤**，不会覆盖基底档与内置配色（那几个是代码里的规范） */
        function importThemeFile() {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.json,application/json';
            input.onchange = async () => {
                const file = input.files && input.files[0];
                if (!file) return;
                let text = '';
                try {
                    text = await file.text();
                } catch (e) {
                    themeMsg.value = '导入失败：文件读不出来';
                    return;
                }
                const parsed = parseThemeFile(text);
                if (!parsed.ok) {
                    themeMsg.value = `导入失败：${parsed.error}`;
                    return;
                }
                const name = uniqueThemeName(parsed.theme.name, themeStore.customThemes.map((t) => t.name));
                const id = 'ct-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
                const theme = { ...parsed.theme, id, name };
                const list = [...themeStore.customThemes, theme];
                settings.value = { ...settings.value, customThemes: list, customColors: theme.colors, theme: theme.base };
                saveSettings(settings.value);
                themeStore.setCustomThemes(list);
                themeStore.setTheme(id);
                themeMsg.value = `已导入「${name}」，已选中，可在上方下拉切换`;
            };
            input.click();
        }

        function renderThemePanel() {
            const overlayOn = settings.value.theme === 'custom';
            const sk = currentSkin();
            const editingSaved = !!sk;
            const editingColors = overlayOn || editingSaved;
            const children = [
                h('h3', { class: 'alpha-settings__panel-title' }, '主题'),
                h('div', { class: 'alpha-settings__panel-desc' }, '基底皮肤切换立即生效 (写入唯一真相源 hana-theme)；自定义色是 :root 覆盖层，可与任意皮肤共存。选中一颗配色后在下方调的只是临时调整，要留下请按「另存为新皮肤」。'),
                h('div', { class: 'alpha-settings__row' }, [
                    h('div', { class: 'alpha-settings__row-info' }, [
                        h('div', { class: 'alpha-settings__row-label' }, '色彩主题'),
                        h('div', { class: 'alpha-settings__row-desc' }, '暖纸白 / 曜石黑 / 跟随系统，三枚内置配色（猛男粉、天空蓝、清新绿），以及你自己保存或导入的皮肤。内置的那些只能导出，不能被导入覆盖。'),
                    ]),
                    h('div', { style: 'display:flex;gap:6px;align-items:center;min-width:0' }, [
                        h(AnSelect, {
                            class: 'alpha-settings__dd',
                            modelValue: themeSelectValue(),
                            options: themeStore.allThemes.map((t) => ({ value: t.id, label: `${t.name} · ${t.mode}` })),
                            'onUpdate:modelValue': (v) => selectTheme(String(v)),
                        }),
                        h('button', {
                            class: 'alpha-settings__icon-btn',
                            type: 'button',
                            title: '导出当前主题为 JSON（内置与自定义都可导出）',
                            innerHTML: ICON_EXPORT,
                            onClick: exportCurrentTheme,
                        }),
                        h('button', {
                            class: 'alpha-settings__icon-btn',
                            type: 'button',
                            title: '导入主题：只会新增自定义皮肤，不会覆盖内置配色与基底档',
                            innerHTML: ICON_IMPORT,
                            onClick: importThemeFile,
                        }),
                        editingSaved && !sk.builtin ? h('button', {
                            class: 'alpha-settings__icon-btn alpha-settings__icon-btn--danger',
                            type: 'button',
                            title: `删除「${sk.name}」（内置配色与基底档不可删除）`,
                            innerHTML: ICON_TRASH,
                            onClick: deleteCurrentCustomTheme,
                        }) : null,
                    ]),
                ]),
                themeMsg.value ? h('div', { class: 'alpha-settings__row-desc', style: 'padding-left:2px' }, themeMsg.value) : null,
                h('div', { class: 'alpha-settings__row' }, [
                    h('div', { class: 'alpha-settings__row-info' }, [
                        h('div', { class: 'alpha-settings__row-label' }, '另存为新皮肤'),
                        h('div', { class: 'alpha-settings__row-desc' }, '把当前这一套颜色存成一颗新的命名皮肤（原来那颗一个字不动），之后可在上方下拉直接选（存在本机设置里）'),
                    ]),
                    h('div', { style: 'display:flex;gap:8px;align-items:center;min-width:0' }, [
                        h('input', {
                            class: 'alpha-settings__input',
                            style: 'width:150px',
                            placeholder: '皮肤名（如：暖灰）',
                            value: customThemeName.value,
                            onInput: (e) => { customThemeName.value = e.target.value },
                        }),
                        h('button', { class: 'alpha-settings__btn', type: 'button', onClick: saveCurrentAsTheme }, '另存为'),
                    ]),
                ]),
                h('div', { class: 'alpha-settings__row' }, [
                    h('div', { class: 'alpha-settings__row-info' }, [
                        h('div', { class: 'alpha-settings__row-label' }, editingSaved ? `临时调整「${sk.name}」` : '自定义颜色覆盖'),
                        h('div', { class: 'alpha-settings__row-desc' }, editingSaved
                            ? `正在「${sk.name}」上试色：改动只落在这份临时副本上，${sk.builtin ? '这枚内置配色' : '这颗已存皮肤'}存好的那一份不会被改`
                            : '开启后用下方拾色器覆盖当前皮肤的 4 个主色（可展开细节单独调）'),
                    ]),
                    h('div', { style: 'display:flex;gap:8px;align-items:center' }, [
                        editingSaved ? h('button', {
                            class: 'alpha-settings__btn',
                            type: 'button',
                            title: `丢掉现在的试色，换回「${sk.name}」存好的那一套`,
                            onClick: revertToSavedSkin,
                        }, '放弃临时调整') : null,
                        overlayOn && !editingSaved ? h('button', {
                            class: 'alpha-settings__btn',
                            type: 'button',
                            title: '把调色板重置为当前皮肤实际生效的颜色',
                            onClick: () => {
                                const colors = seededCustomColors(true);
                                settings.value = { ...settings.value, customColors: colors };
                                saveSettings(settings.value);
                                applyCustomTheme(settings.value);
                            },
                        }, '从当前皮肤取色') : null,
                        editingSaved ? null : h('label', { class: 'alpha-switch' }, [
                            h('input', {
                                type: 'checkbox',
                                checked: overlayOn,
                                onChange: (e) => setColorOverlay(e.target.checked),
                            }),
                            h('span', { class: 'alpha-switch__slider' }),
                        ]),
                    ]),
                ]),
            ];
            if (editingColors) {
                for (const group of THEME_COLOR_GROUPS) children.push(...renderThemeGroup(group));
            }
            // 无障碍：端口按数据类型形状区分（色盲友好；opt-in）。读 ui.colorBlindShapes，
            // onChange 走 toggleColorBlindShapes 唯一写口 —— 与画布那两处消费（houdini-edge /
            // widget-renderers）同一真相源，不另立第二份状态。
            children.push(
                h('div', { class: 'alpha-settings__row' }, [
                    h('div', { class: 'alpha-settings__row-info' }, [
                        h('div', { class: 'alpha-settings__row-label' }, '端口按类型显示形状'),
                        h('div', { class: 'alpha-settings__row-desc' }, '色盲友好：端口点用形状（方/圆/菱）区分数据类型，不只靠颜色'),
                    ]),
                    h('label', { class: 'alpha-switch' }, [
                        h('input', {
                            type: 'checkbox',
                            checked: !!ui.colorBlindShapes,
                            onChange: () => ui.toggleColorBlindShapes(),
                        }),
                        h('span', { class: 'alpha-switch__slider' }),
                    ]),
                ]),
            );
            children.push(
                ...renderFontSection(),
                renderSelect('字体', 'fontStack', [
                    { value: 'system', label: 'Inter + 系统 (默认)' },
                    { value: 'serif',  label: '衬线 (阅读)' },
                    { value: 'mono',   label: '等宽 (代码)' },
                ], '西文数字用 Inter(自托管), 中文回退系统字体; 切换实时生效'),
            );
            return h('div', { class: 'alpha-settings__panel' }, children);
        }

        // ─── 快捷键 (ui-75: KEYMAP 派生只读真表; 原「点击录制」写 customShortcuts 但运行时
        //     从不读取 = 假控件, 随之下线; 真实自定义绑定为后续任务) ─
        // 2026-09-26 视觉重构 v2: 对齐 WorkBuddy 快捷键页范式 = 搜索栏 + 计数徽标 +
        //     表格卡(命令/按键绑定两列, 分组小节标签) + 键帽 chips; 只读语义不变。
        const shortcutQuery = ref('');
        // ─── 2026-10-16 B 案: 壳内浏览器扩展管理 ─────────────────────────
        // 数据口 = preload.shellExtensionsList/Enable/Disable（主进程 shell-extensions.ts）。
        // 启用=装载进壳浏览器 partition（即时生效）；停用=removeExtension+写 disabled.json
        //（重启不再装）；移除=停用+删目录。装不上（MV3 SW 等）只报错不阻断。
        const extRows = ref<Array<{ dir: string; name: string; version: string; enabled: boolean; loaded: boolean }>>([]);
        const extBusy = ref(false);
        const extErr = ref('');
        /** 在途闸：renderExtensionsPanel 在**渲染函数**里触发首查（面板一挂上来就要有数据），
         *  而渲染函数会被任何响应式变化反复重跑 —— 没有这道闸，每一次重渲染都会再发一次
         *  shell-extensions:list IPC（extBusy 一翻、别的 ref 一动就重跑），在途期间能叠出
         *  好几份并发列表请求。提为 ref：刷新按钮的 disabled 要能跟着它变（点了有反应）。 */
        const extListing = ref(false);
        /** 一次性首查标志（2026-10-18 补，治自养环）：首查条件「列表为空且无错」在**空结果**
         *  回填后仍然成立（extRows=[] 是新引用 ⇒ 触发重渲染 ⇒ 条件再成立 ⇒ 再查），在途闸只挡
         *  并发挡不住这种顺序自养 —— 新用户默认态（一个插件都没装）一进扩展页就持续磁盘扫描，
         *  移除唯一插件后同样复环。试过一次就再也不自动查（失败态要用户手动点「刷新」重试）。 */
        let extFetched = false;
        async function refreshExtensions() {
            const w = window as unknown as { electron?: { shellExtensionsList?: () => Promise<any> } };
            if (!w.electron?.shellExtensionsList) { extErr.value = '当前运行环境没有壳浏览器（非桌面壳调试态）'; return; }
            if (extListing.value) return;
            extListing.value = true;
            try {
                const r = await w.electron.shellExtensionsList();
                // 主进程回的不是数组（异常形状）时按空表处理，别把对象塞进 extRows ——
                // 下面 rowView 的 .map 会当场抛，把整颗设置窗画崩
                extRows.value = Array.isArray(r) ? r : [];
                extErr.value = '';
            } catch (e) { extErr.value = String((e as Error)?.message || e); }
            finally { extListing.value = false; }
        }
        async function toggleExtension(row: { dir: string; enabled: boolean }) {
            const w = window as unknown as { electron?: { shellExtensionsEnable?: (d: string) => Promise<any>; shellExtensionsDisable?: (d: string, r?: boolean) => Promise<any> } };
            if (!w.electron || extBusy.value) return;
            extBusy.value = true;
            try {
                const r = row.enabled
                    ? await w.electron.shellExtensionsDisable!(row.dir)
                    : await w.electron.shellExtensionsEnable!(row.dir);
                // 2026-10-18：失败（主进程回 {ok:false} 不抛）时**不再刷新**——刷新成功会把
                // 这一句错误清掉，用户看着「点了没反应」而行状态还停在旧值（假成功体感）。
                // 错误留在屏上等人处理；extBusy 走 finally 复位，按钮不会卡死。
                if (r && r.ok === false) { extErr.value = String(r.error || '操作失败'); return; }
                extErr.value = '';
                await refreshExtensions();
            } catch (e) { extErr.value = String((e as Error)?.message || e); }
            finally { extBusy.value = false; }
        }
        async function removeExtension(row: { dir: string }) {
            const w = window as unknown as { electron?: { shellExtensionsDisable?: (d: string, r?: boolean) => Promise<any> } };
            if (!w.electron || extBusy.value) return;
            if (!window.confirm(`移除插件「${row.name}」？目录会一起删掉，不可恢复。`)) return;
            extBusy.value = true;
            try {
                const r = await w.electron.shellExtensionsDisable!(row.dir, true);
                if (r && r.ok === false) { extErr.value = String(r.error || '移除失败'); return; }
                await refreshExtensions();
            } catch (e) { extErr.value = String((e as Error)?.message || e); }
            finally { extBusy.value = false; }
        }
        function renderExtensionsPanel() {
            if (!extFetched && !extRows.value.length && !extErr.value) { extFetched = true; void refreshExtensions(); }
            const rowView = (r: any) => h('div', { class: 'alpha-settings__provider', style: 'display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--border-default,#3a3a3a);border-radius:8px' }, [
                h('div', { style: 'flex:1;min-width:0' }, [
                    h('div', { style: 'font-size:13px;font-weight:600' }, `${r.name}  v${r.version}`),
                    h('div', { class: 'alpha-settings__panel-desc', style: 'font-size:11px;word-break:break-all' }, r.dir),
                    h('div', { class: 'alpha-settings__panel-desc', style: 'font-size:11px' },
                        r.enabled ? (r.loaded ? '已启用（本会话已装载）' : '已启用（重启后生效，或本次装载失败——看主进程日志）') : '已停用'),
                ]),
                h('button', { class: 'alpha-settings__btn', type: 'button', disabled: extBusy.value, onClick: () => toggleExtension(r) },
                    r.enabled ? '停用' : '启用'),
                h('button', { class: 'alpha-settings__btn', type: 'button', disabled: extBusy.value, onClick: () => removeExtension(r) }, '移除'),
            ]);
            return h('div', { class: 'alpha-settings__panel' }, [
                h('h3', { class: 'alpha-settings__panel-title' }, '浏览器扩展'),
                h('div', { class: 'alpha-settings__panel-desc' },
                    '装在壳内「AI 浏览器」（顶栏 🌐）上的插件，人与 Agent 共用。装法：把带 manifest.json 的插件文件夹放进用户工作区 ~/.aziya/extensions/<名字>/ 后点下方刷新（或重启）。⚠️ MV3 插件的页面增强层在壳内生效；依赖后台 service worker 的跨页汇总功能壳内不可用。'),
                extErr.value ? h('div', { class: 'alpha-settings__panel-desc', style: 'color:var(--an-danger,#e5484d)' }, extErr.value) : null,
                ...extRows.value.map(rowView),
                !extRows.value.length && !extErr.value ? h('div', { class: 'alpha-settings__panel-desc' }, '还没有插件——把文件夹放进用户工作区 ~/.aziya/extensions/ 后刷新。') : null,
                h('div', { style: 'display:flex;gap:8px;margin-top:8px' }, [
                    h('button', { class: 'alpha-settings__btn', type: 'button', disabled: extBusy.value || extListing.value, onClick: () => void refreshExtensions() }, '刷新'),
                ]),
            ]);
        }
        function renderShortcutsPanel() {
            const allRows = keymapDisplay();
            const q = shortcutQuery.value.trim().toLowerCase();
            const hit = (r) => !q || r.desc.toLowerCase().includes(q) || r.keys.toLowerCase().includes(q);
            const groups = KEYMAP_GROUPS
                .map(g => ({ key: g.key, label: g.label, rows: allRows.filter(r => r.group === g.key && hit(r)) }))
                .filter(g => g.rows.length);
            const total = groups.reduce((n, g) => n + g.rows.length, 0);
            const kbd = (label) => h('kbd', { class: 'alpha-settings__kbd' }, label);
            const keysCell = (r) => h('span', { class: 'alpha-settings__sc-keys' }, [
                ...r.mods.flatMap((m, i) => i === 0 ? [kbd(m)] : [h('span', { class: 'alpha-settings__sc-plus' }, '+'), kbd(m)]),
                ...(r.mods.length ? [h('span', { class: 'alpha-settings__sc-plus' }, '+')] : []),
                ...r.keyChips.map(kbd),
            ]);
            return h('div', { class: 'alpha-settings__panel' }, [
                h('h3', { class: 'alpha-settings__panel-title' }, '快捷键'),
                h('div', { class: 'alpha-settings__panel-desc' }, '节点编辑器画布快捷键（与 canvas-keymap 单一真相源自动同步, 只读）。⚠️ 仅在编辑器画布聚焦时生效, 输入框内不触发; 主界面/聊天页不响应。'),
                h('div', { class: 'alpha-settings__sc-toolbar' }, [
                    h('div', { class: 'alpha-settings__sc-search' }, [
                        h('span', { class: 'alpha-settings__sc-search-icon' }, [iconSearch()]),
                        h('input', {
                            class: 'alpha-settings__sc-search-input',
                            value: shortcutQuery.value,
                            placeholder: '搜索快捷键',
                            onInput: (ev) => { shortcutQuery.value = ev.target.value; },
                        }),
                    ]),
                    h('span', { class: 'alpha-settings__sc-count' }, q ? `匹配 ${total} / ${allRows.length} 项` : `共 ${allRows.length} 项`),
                ]),
                h('div', { class: 'alpha-settings__sc-table' }, [
                    h('div', { class: 'alpha-settings__sc-head' }, [
                        h('span', null, '命令'),
                        h('span', null, '按键绑定'),
                    ]),
                    ...groups.flatMap(g => [
                        h('div', { key: 'g:' + g.key, class: 'alpha-settings__sc-group' }, g.label),
                        ...g.rows.map(r => h('div', { key: r.action, class: 'alpha-settings__sc-row' }, [
                            h('span', { class: 'alpha-settings__sc-cmd' }, r.desc),
                            keysCell(r),
                        ])),
                    ]),
                    total === 0 ? h('div', { class: 'alpha-settings__sc-empty' }, '没有匹配的快捷键') : null,
                ]),
            ]);
        }

        // ─── ui-75 下线: renderLibraryPanel (3 项设置 src 内零消费) 与
        //     renderMarkingPanel (color* 5 项徽章配色零消费; 队列徽章实际用 CSS 类) ───

        // ─── 关于 (ui-75: 软件更新从「通用」迁入本板块) ───────────────────
        // 2026-09-26 视觉重构 v2: 双卡结构 = Hero 品牌卡 + 信息分组卡 + 版权收底。
        // 2026-10-16 专业化改版 (用户: 「数据都是老的」「像专业的软件一样」):
        //   ① 版本徽章 V0.N —— 提交次数即次版本号 (formatAppVersion 单点, lib/app-version.ts);
        //   ② Hero 补构建指纹行 (提交 #N · 短 SHA · 构建时间) —— 每次构建自带可核验指纹,
        //      「数据老」的根治是让人看出这份构建的新旧, 不是靠人眼比对;
        //   ③ 技术栈双色调网格 (name + version 分列; 版本取不到的行整行过滤, 不留 '?');
        //   ④ 运行时行 (process.versions 直传, 非 Electron 环境整行隐藏);
        //   ⑤ 行序 = 技术栈 / 运行时 / 软件更新 / 关注作者。
        function renderAboutPanel() {
            // 技术栈单一真相源 = package.json：版本号实时派生, 依赖一升级关于页自动同步
            // (旧实现硬编码 'Vue 3.5'/'Electron 33' 等, 与真实版本漂移且需手工维护)。
            const pkg = appPackage as unknown as {
                dependencies: Record<string, string>
                devDependencies: Record<string, string>
            }
            // 去掉 semver 范围前缀 (^3.5.40 → 3.5.40) —— 专业软件展示干净版本号
            const pick = (k: string): string =>
                (pkg.dependencies[k] ?? pkg.devDependencies[k] ?? '').replace(/^[\^~>=<\s]+/, '')
            const techStack: Array<[string, string]> = [
                ['Vue', pick('vue')],
                ['Vite', pick('vite')],
                ['Pinia', pick('pinia')],
                ['TypeScript', pick('typescript')],
                ['Electron', pick('electron')],
                ['vue-tsc', pick('vue-tsc')],
                ['Vitest', pick('vitest')],
                ['@vue-flow/core', pick('@vue-flow/core')],
                ['dockview-vue', pick('dockview-vue')],
                ['ECharts', pick('echarts')],
                ['markdown-it', pick('markdown-it')],
                ['DOMPurify', pick('dompurify')],
            ].filter((pair): pair is [string, string] => !!pair[1])
            // 构建指纹: 提交数 + 短 SHA + 构建时间 (三者都由 vite.config.ts define 同源注入)
            const fmtBuildTime = (iso: string): string => {
                const d = new Date(iso)
                if (Number.isNaN(d.getTime())) return ''
                const p = (n: number) => String(n).padStart(2, '0')
                return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
            }
            const buildMeta = [
                '提交 #' + String(__APP_COMMITS__),
                __APP_COMMIT_SHA__ ? 'SHA ' + __APP_COMMIT_SHA__ : '',
                __APP_BUILD_TIME__ ? '构建于 ' + fmtBuildTime(__APP_BUILD_TIME__) : '',
            ].filter((s) => !!s).join(' · ')
            // 运行时版本: preload 直传的 process.versions (不过 IPC); 非 Electron 环境整行隐藏
            const runtime = window.electron && window.electron.runtimeVersions
            const runtimeStack: Array<[string, string]> = runtime
                ? ([
                    ['Electron', runtime.electron],
                    ['Chromium', runtime.chrome],
                    ['Node.js', runtime.node],
                    ['V8', runtime.v8],
                  ] as Array<[string, string]>).filter((pair): pair is [string, string] => !!pair[1])
                : []
            const stackCell = (name: string, version: string) =>
                h('div', { key: name, class: 'alpha-settings__about-stack-item' }, [
                    h('span', { class: 'alpha-settings__about-stack-name' }, name),
                    h('span', { class: 'alpha-settings__about-stack-version' }, version),
                ])
            // 关注作者: 社媒直链复刻自旧项目「Alpha Node」的关于页 (E:\WorkBuddy\Alpha节点化系统\Alpha Node)。
            // 下载本项目时关于页即展示, 给作者引流打广告。硬编码作者公开主页, 非隐私数据。
            const socialLinks = [
                { label: 'B站',   href: 'https://space.bilibili.com/4363558',                                            cls: 'alpha-settings__about-social-link--bilibili' },
                { label: '小红书', href: 'https://www.xiaohongshu.com/user/profile/62f19d1c000000001b0004a2',        cls: 'alpha-settings__about-social-link--xhs' },
                { label: '抖音',   href: 'https://v.douyin.com/6qdo-hMuc1Q/',                                          cls: 'alpha-settings__about-social-link--douyin' },
                { label: 'GitHub', href: 'https://github.com/icesysoar/Alpha-Node',                                    cls: 'alpha-settings__about-social-link--github' },
            ];
            // 关注作者链必须在系统默认浏览器打开 (用户 2026-10-16): Electron 壳内
            // <a target=_blank> 要么没反应要么在壳内开窗, 壳内打开的社媒链等于没人点。
            // 有桥走 shell.openExternal (preload→main), 无桥 (纯浏览器/dev) 回落 window.open。
            const openExternal = (url: string): void => {
                const w = window as unknown as { electron?: { openExternal?: (u: string) => Promise<unknown> } };
                if (w.electron && typeof w.electron.openExternal === 'function') {
                    // 2026-10-18：主进程失败是回 {ok:false,error} 而不抛（main.ts shell:openExternal）
                    // —— 返回值整个丢掉的话，「打开失败」对用户就是死链无提示（§1.6：不许有点了
                    // 没反应的控件）。接了返回值，失败当场 toast。
                    void Promise.resolve(w.electron.openExternal(url)).then((r) => {
                        if (r && typeof r === 'object' && (r as { ok?: boolean }).ok === false) {
                            useToastStore().showToast('error', '打开失败: ' + String((r as { error?: string }).error || '未知错误'))
                        }
                    }).catch((e) => { useToastStore().showToast('error', '打开失败: ' + String((e as Error)?.message || e)) });
                } else {
                    window.open(url, '_blank', 'noopener,noreferrer');
                }
            };
            return h('div', { class: 'alpha-settings__panel' }, [
                h('h3', { class: 'alpha-settings__panel-title' }, '关于'),
                h('div', { class: 'alpha-settings__about' }, [
                    h('div', { class: 'alpha-settings__about-hero' }, [
                        h('img', {
                            class: 'alpha-settings__about-logo-img',
                            src: './logo.svg',
                            alt: 'OpenAziya',
                            draggable: false,
                        }),
                        h('div', { class: 'alpha-settings__about-hero-text' }, [
                            h('div', { class: 'alpha-settings__about-name-row' }, [
                                h('span', { class: 'alpha-settings__about-name' }, 'OpenAziya'),
                                // 版本号 = V + 0.N (提交次数即次版本号, formatAppVersion 单点)
                                h('span', { class: 'alpha-settings__about-version-badge' }, 'V' + formatAppVersion(__APP_COMMITS__)),
                            ]),
                            h('div', { class: 'alpha-settings__about-desc' }, '以节点为核心的可扩展编辑器框架：一切皆节点，把节点连起来，再由节点生成页面与功能。'),
                            // 构建指纹: 让人一眼看出这份构建的新旧 (提交数 / 短 SHA / 构建时间)
                            buildMeta ? h('div', { class: 'alpha-settings__about-build-meta' }, buildMeta) : null,
                        ]),
                    ]),
                    // 信息分组卡: 技术栈 / 运行时 / 软件更新 / 关注作者 (行间 border 分隔, 同卡归属)
                    h('div', { class: 'alpha-settings__about-group' }, [
                        h('div', { class: 'alpha-settings__about-group-row alpha-settings__about-group-row--stack' }, [
                            h('div', { class: 'alpha-settings__about-group-label' }, '技术栈'),
                            h('div', { class: 'alpha-settings__about-stack' }, techStack.map((pair) => stackCell(pair[0], pair[1]))),
                        ]),
                        // 运行时行: 非 Electron 环境 (无桥) 整行隐藏, 不留空占位
                        runtimeStack.length > 0
                            ? h('div', { class: 'alpha-settings__about-group-row alpha-settings__about-group-row--runtime' }, [
                                h('div', { class: 'alpha-settings__about-group-label' }, '运行时'),
                                h('div', { class: 'alpha-settings__about-runtime' }, runtimeStack.map((pair) =>
                                    h('span', { key: pair[0], class: 'alpha-settings__about-runtime-item' }, [
                                        h('b', null, pair[0] + ' '),
                                        pair[1],
                                    ])
                                )),
                            ])
                            : null,
                        renderUpdaterRow(),
                        // 关注作者行: 作者社媒直链, 新开页, 给作者引流打广告
                        h('div', { class: 'alpha-settings__about-group-row alpha-settings__about-group-row--social' }, [
                            h('div', { class: 'alpha-settings__about-group-label' }, '关注作者'),
                            h('div', { class: 'alpha-settings__about-social' }, socialLinks.map((s) =>
                                h('a', {
                                    key: s.href,
                                    class: 'alpha-settings__about-social-link ' + s.cls,
                                    href: s.href,
                                    rel: 'noopener noreferrer',
                                    onClick: (e: MouseEvent) => { e.preventDefault(); openExternal(s.href); },
                                }, s.label)
                            )),
                        ]),
                    ]),
                ]),
                h('div', { class: 'alpha-settings__about-footer' }, '© 2026 OpenAziya · 版本随提交自动迭代'),
            ]);
        }

        // ─── Z2.4 → ui-43: 模型服务 (照 DC harness 两态模式: 列表一行卡片 / 编辑展开表单) ──
        // P8 修复: 模型服务面板状态 refs 提升到 setup 作用域 (仅创建一次)。
            // 原实现把 refs 声明在 renderModelServicePanel 内部 → 每次渲染重建 refs,
            // 延迟 load() 异步 resolve 触发重渲染 → 又新建 refs(loaded=false) → 再排 load,
            // 形成「加载中→重渲染→再请求」无限循环 → 整页主线程冻结 (P8 实测)。
            const modelSvcCfg = buildConnectionConfig();
            const providers = ref({});
            const edits = ref({});        // id -> { display_name, base_url, api_key, auth_type, models, models_disabled }
            // ：分组后的**可选项**（判据走 lib/provider-models 单点：models ∪ custom_models 去重、
            // 扣掉永久隐藏、禁用的一位整组不进）与「从模板添加」那张表（summary 一并带回，零新端点）。
            const groups = ref([]);
            const templates = ref([]);
            /** 「从模板添加」那个 select 的当前选择（纯 UI 态；添加完就清空，不让它停在已选那项上） */
            const tplPick = ref('');
            const testResults = ref({});  // id -> { ok, msg }
            const showKey = ref({});      // id -> bool
            const loaded = ref(false);
            const loading = ref(false);
            // ui-43 (照 DC 两态): editingId = 编辑中的 provider (null = 列表态);
            // editForm.models = 模型对象数组 { id, name, context, maxOutput } (providers.json 兼容 models 结构)。
            const editingId = ref(null);
            const customOpen = ref(false);     // 编辑态「自定义设置」折叠
            const advOpen = ref({});           // 编辑态: 模型行高级字段 (上下文窗口/最大输出) 展开
            // 「默认模型」那一格的 refs 已随整枚撤除（第十一步）—— 屏上没有这一行、后端没有那两个口、
            // 兜底链不再读它，留一份 ref 就是留一个"看着像还有这回事"的空壳。
            // platform-30 (M3): 「在线/本地」分类页签 + ComfyUI 模型区块状态
            // （refs 同 P8 纪律：提升 setup 作用域，渲染函数纯读取）
            // : 第三档「接管」—— 用户要的就是与在线/本地**平级**的那一格（不是藏在某个角落的开关）。
            const scopeTab = ref<'online' | 'local'>('online');
            function modelAdvFields(id: string, m: Record<string, any>, patch: (p: Record<string, unknown>) => void) {
                // 2026-11-07 口径更正（用户明确要求：**留空默认 256K**）：
                // · 留空 ⇒ 先按 256K 估算（不超过这颗 GGUF 自带的 context_length）；若权重 + KV 在卡上装不下，
                //   后端（planLocalContext）会自动降到这颗真跑得起来的上限，并在下面那行提示里说明「实际生效多少、为什么」。
                // · 填了值 ⇒ 一个字都不改（装不下也照填不误）。
                const isLocal = scopeOf(id) === 'local'
                const ctxPlaceholder = isLocal && !m.context
                    ? '如 256000（留空 = 默认 256K；装不下会自动降到能跑的上限）'
                    : '如 1M / 128000'
                // 后端 summary 给「留空时实际会生效多少、为什么」的同一句话（填了就不显示，输入框自己说话）；
                // 引擎不认这个架构时后端只给 contextNote（没有 effectiveContext）——这行照样要显示，
                // 否则用户看不到「需要升级 llama.cpp」，会以为只是窗口调小了。
                const ctxNote = isLocal
                    ? String(m.contextNote || (Number(m.effectiveContext) > 0 ? `留空 ⇒ 实际生效 ${m.effectiveContext} tok` : ''))
                    : ''
                return h('div', { class: 'alpha-settings__model-edit-adv' }, [
                    h('div', { class: 'alpha-settings__field' }, [
                        h('label', { class: 'alpha-settings__field-label' }, ['上下文窗口']),
                        h('input', {
                            class: 'alpha-settings__input',
                            'data-model-field': 'context',
                            value: m.context || '',
                            placeholder: ctxPlaceholder,
                            onInput: (ev: Event) => patch({ context: (ev.target as HTMLInputElement).value }),
                        }),
                        // 「实际生效多少、为什么降」：留空时由后端算好随 summary 一起回（与 serve 的日志同一句话）
                        ctxNote ? h('div', { class: 'alpha-settings__models-hint', style: 'margin-top:4px', 'data-model-ctx-note': '1' }, [ctxNote]) : null,
                    ]),
                    h('div', { class: 'alpha-settings__field' }, [
                        h('label', { class: 'alpha-settings__field-label' }, ['最大输出 token 数']),
                        h('input', {
                            class: 'alpha-settings__input',
                            'data-model-field': 'maxOutput',
                            value: m.maxOutput || '',
                            placeholder: '如 256K',
                            onInput: (ev: Event) => patch({ maxOutput: (ev.target as HTMLInputElement).value }),
                        }),
                    ]),
                ])
            }

            function renderModelServicePanel() {
            const cfg = modelSvcCfg;

            function load() {
                if (loading.value) return
                loading.value = true
                getProvidersSummary(cfg)
                    .then((r) => {
                        const ps = r.providers || {}
                        providers.value = ps
                        // ：可选项与模板都从同一份 summary 现算（判据在 lib/provider-models，
                        // 不在本文件再写一遍）；模板 = providerPresets 那张表，零新端点带上来。
                        groups.value = modelGroupsFromSummary(ps)
                        templates.value = Array.isArray(r.templates) ? r.templates : []
                        const e = {}
                        for (const [id, p] of Object.entries(ps)) {
                            // ：目录与手加两份来源分开水合（判据在 lib/provider-models 的
                            // splitModelSources 单点 —— 摘要在发现成功时会把 custom_models 并进 models 回给
                            // 下拉，编辑态照单全收就等于把手加的几条搬到「下一次发现会被整块替换」的位置，
                            // 那就是「我加的模型又没了」的机制）
                            const rows = splitModelSources(p)
                            e[id] = {
                                display_name: p.display_name || id,
                                base_url: p.base_url || '',
                                // ：摘要里的 `api_key` 是**占位**（有密钥就回 '********'，不带真值）。
                                // 原实现直接拿它水合编辑框 ⇒ ① 用户看到的长串被换回 8 个星号（他报的
                                // 「输入跳回原来的」），② 保存时这份占位又被原样 PUT 回去，把真密钥覆盖掉
                                // （盘上实证：providers.json 里 custom-1 的 api_key 长度正好是 8）。
                                // 现在草稿里只放两种东西：空 = 「没动过」，真值 = 「用户重新粘的」。
                                api_key: '',
                                // 盘上到底有没有密钥 —— 界面上那颗绿点与「不改动」的说明都读这个，
                                // 不再用 `!!草稿值` 判（草稿恒空就会全都显示「未配置密钥」= 另一句假话）。
                                has_key: p.has_credentials === true || !!p.api_key,
                                key_dirty: false,
                                key_note: '',
                                auth_type: p.auth_type || 'api-key',
                                api: p.api || id,
                                enabled: p.enabled !== false,
                                // ：徽标与保存都要用到的两位 —— 摘要此前不带 custom，
                                // 于是「自定义」徽标从来不出现、编辑一次就把这行当成内置模板行。
                                custom: p.custom === true,
                                scope: p.scope || (id === 'ollama' ? 'local' : 'online'),
                                // ui-43: 模型对象数组 (id/name/context/maxOutput; 兼容存量 string[] → 归一)
                                // ：两份来源分开（见上方 splitModelSources 那段注释）—— 手加的进
                                // `custom_models`，目录的进 `models`，各自有各自的删除语义。
                                custom_models: rows.hand,
                                models: rows.catalog,
                                // ：「永久隐藏」的名单要能在编辑态看到并逐条恢复 —— 它就是
                                // 「删了又出现」的那味药：发现成功时远端整表会盖掉你删掉的那条，
                                // 只有落进这份名单才真的从此不进选择面。
                                models_disabled: (Array.isArray(p.models_disabled) ? p.models_disabled : []).slice(),
                            }
                        }
                        // ：未保存的草稿必须活过任何一次刷新/重取 —— 否则他在表单里打到一半，
                        // 别处一次 load() 就把这行连同他写的字一起抹掉（那就是他说的"操作后就没了"）。
                        for (const did of (draftIds.value || [])) {
                            const keep = (edits.value as Record<string, unknown>)[did]
                            if (keep) e[did] = keep
                            else draftIds.value = (draftIds.value || []).filter((x) => x !== did)
                        }
                        edits.value = e
                        loaded.value = true
                    })
                    .catch(() => { loaded.value = true })
                    .finally(() => { loading.value = false })
            }
            // 「默认模型」那一行已整枚撤除（第十一步，用户 2026-10-27：「现在我们不需要设置默认模型了」）。
            // 原来这里是 getDefaultModel 水合 + saveDefault 即时写回；后端那两个口与前端这一行一起撤，
            // 免得留下"屏后还有一格能写但没人读"的第二份缺省 —— 回落链现在是「角色 → 会话当前」，
            // 判据在 mock/llm-runtime.ts 的 pickDefaultModel（那里也同时不再读那一格）。
            // 五角色分工（2026-10-24 吸收收尾）：五格映射，空 = 跟会话当前那颗（由调用方带进来）
            const roleModels = ref<Record<string, string>>({});
            const roleModelsLoaded = ref(false);
            getModelRoles(cfg).then((r) => { roleModels.value = r || {}; roleModelsLoaded.value = true }).catch((e) => {
                // 读失败时若允许保存，PUT 的是半张表 ⇒ 会把盘上其它角色一起抹掉。宁可拒写并说清原因。
                useToastStore().showToast('error', '角色模型读取失败：' + ((e && e.message) || '未知错误') + ' —— 这次改动不会保存，以免覆盖盘上其它角色。');
            });
            function saveRoleModel(role: string, model: string) {
                if (!roleModelsLoaded.value) {
                    useToastStore().showToast('error', '角色模型尚未从盘上读出，这次改动没有保存（避免覆盖其它角色）。');
                    return;
                }
                roleModels.value = { ...roleModels.value, [role]: model };
                saveModelRoles(cfg, roleModels.value).catch((e) => {
                    useToastStore().showToast('error', '角色模型保存失败：' + ((e && e.message) || '未知错误') + ' —— 盘上还是原来那份。');
                });
            }
            // Z8.1 修复: 原实现 `if (!loaded.value) load()` 在渲染期间同步改 loading ref,
            // 触发 Vue "Maximum recursive updates" 递归更新告警(单测环境直接抛错)。
            // 推迟到渲染完成后的微任务里加载, 渲染函数保持纯读取。
            if (!loaded.value && !loading.value) Promise.resolve().then(load)

            function patchEdit(id, patch) {
                edits.value = { ...edits.value, [id]: { ...edits.value[id], ...patch } }
            }
            /**
             * 进编辑态时把**真密钥**取回来填进框（）。
             * 摘要里的 `api_key` 是占位（`********`），拿它水合就会造成「打进去的长串一保存就跳回 8 个星号」，
             * 而且下一次保存会把这份占位当真值写回去 = 把密钥毁掉。既有 `GET /api/providers/:id/api-key`
             * 就是给这条路用的（此前全仓零消费者 —— 口一直开着，只是没人接）。
             * 取不到不假装取到：留空 + 一句实话，并且这次保存**不带**这一键（见 saveOne）。
             */
            function loadKeyIntoDraft(id) {
                // 新建的那位盘上什么都没有 ⇒ 不去打那个读真值的口（打了会拿一个 404 回来，
                // 然后在界面上显示一句「现有密钥没读到」—— 那是一句假话，从没存过当然读不到）
                if (isDraft(id)) return
                patchEdit(id, { api_key: '', key_dirty: false, key_note: '' })
                getApiKey(cfg, id)
                    .then((r) => {
                        const real = (r && typeof r.api_key === 'string') ? r.api_key : ''
                        // 只在用户还没开始打字时回填，别覆盖他已经敲进去的那一串
                        const cur = edits.value[id]
                        if (cur && !cur.key_dirty) patchEdit(id, { api_key: real, key_note: '' })
                    })
                    .catch((e) => {
                        patchEdit(id, { key_note: `现有密钥没读到（${(e && e.message) || '请求失败'}）—— 什么都不改就不会动它；要换就重新粘贴完整的一串。` })
                    })
            }
            function saveOne(id) {
                const e = edits.value[id]
                const fresh = isDraft(id)
                if (!String(e.display_name || '').trim()) {
                    // 名字必须由人给：原实现程序替他起一个「自定义提供方 N」，于是列表里出现的第一个
                    // 东西是他没要过的名字，而这一行还没有模型 → 在任何模型下拉里都找不到（他报的第一条）
                    useToastStore().showToast('error', '先给它起个名字（这一格不能空）—— 名字会出现在提供方列表与下拉分组里')
                    return
                }
                if (!isApiWhitelisted(id, e.api)) {
                    useToastStore().showToast('error', `协议「${e.api}」不在白名单, 已取消保存`)
                    return
                }
                if (!String(e.base_url || '').trim() && id !== 'ollama') {
                    useToastStore().showToast('error', 'Base URL 不能为空（本地 Ollama 可留空）')
                    return
                }
                /**
                 * 2026-11-12：两份来源在落盘前去重（判据与 splitModelSources 同口径）——
                 * 同一 id 同时躺在 `models` 与 `custom_models` 时，界面会把它藏在手加区，
                 * 目录区看起来「模型没了」。这里把附加位补进目录行、手加那一份摘掉，
                 * 落盘后只剩一行；hydrate 时 `splitModelSources` 也不会再把它藏起来。
                 */
                const saveCatalog = (e.models || []).map((m) => ({ ...m }))
                const saveCatalogById = new Map(saveCatalog.map((m) => [String(m.id || ''), m]))
                const saveCustom = []
                for (const m of (e.custom_models || [])) {
                    const mid = String(m.id || '')
                    if (!mid) continue
                    const c = saveCatalogById.get(mid)
                    if (!c) { saveCustom.push(m); continue }
                    for (const k of ['context', 'maxOutput']) {
                        const blank = (v) => v === undefined || v === null || String(v).trim() === ''
                        if (blank(c[k]) && !blank(m[k])) c[k] = m[k]
                    }
                }
                const modelOut = (m) => ({ id: m.id, name: m.name || m.id, ...(m.context ? { context: m.context } : {}), ...(m.maxOutput ? { maxOutput: m.maxOutput } : {}) })
                saveProviderConfig(cfg, id, {
                    display_name: e.display_name.trim(), base_url: e.base_url,
                    // ：只有用户在框里真动过才发这一键。没动 = 「这次不改密钥」，
                    // 而不是把摘要那份占位原样发回去（发回去就是把真密钥覆盖成 8 个星号）。
                    // 新草稿没有要保护的东西 ⇒ 框里是什么就发什么（含"留空 = 真的没密钥"）。
                    ...(e.key_dirty || fresh ? { api_key: e.api_key } : {}),
                    auth_type: e.auth_type, api: normalizeProtocol(id, e.api),
                    // 这两位（自建/在线）要随保存带回：新建的那位必须是 custom，否则下次编辑会以为
                    // 它是内置模板行；scope 决定它出现在「在线 / 本地」哪一栏，不带回就每次保存都漂回在线。
                    custom: e.custom === true,
                    scope: e.scope || 'online',
                    models: saveCatalog.map(modelOut),
                    // ：**手加的**那一份走 custom_models 落盘。写进 `models` 的话，端点一旦能列目录，
                    // summary 就用发现结果整块替换 `models`（只并 `custom_models`），手加的会被静默吞掉；
                    // 而这一键此前没有 HTTP 写口 —— 所以「本地页添加模型」在数据面上原来是不存在的。
                    custom_models: saveCustom.map(modelOut),
                    // ：隐藏名单随这次保存一起落盘（此前 PUT 不收这个键，所以「删掉一条模型」
                    // 在下一拍实时发现时被原样塞回来）。
                    models_disabled: e.models_disabled || [],
                    enabled: e.enabled !== false,
                }).then((r) => {
                    // 后端把占位挡下来时会回 warnings（例如别的调用方原样 PUT 了掩码）—— 转给用户看，别吞
                    const w = r && Array.isArray(r.warnings) ? r.warnings : []
                    if (w.length) useToastStore().showToast('error', w.join(' '))
                    if (fresh) draftIds.value = (draftIds.value || []).filter((x) => x !== id)
                    load(); editingId.value = null
                    if (!(e.models || []).length && !(e.custom_models || []).length) {
                        // 保存成功但一位模型都没有 ⇒ 说清"它现在还不会出现在模型下拉里"，
                        // 并给出下一步（这是用户第一条抱怨的另一半：他以为没生效，其实是空的正当状态）。
                        // 两个来源都要数 —— 手加那条现在落在 custom_models，只数 models 会在他明明填过之后
                        // 还说「一条都没有」，那就是界面在否认他刚做的事。
                        useToastStore().showToast('info', `「${e.display_name.trim()}」已保存，但还没有模型，所以不会出现在模型下拉里 —— 点「拉取模型」；本地服务不列目录就在「手动添加的模型」里填 id。`)
                    }
                }).catch((e2) => {
                    // 原实现是 `.catch(() => {})` —— 保存失败界面上一声不吭，用户只能猜（他报的
                    // 「报错后就没了」有一半是这个：没有任何一处说这次没写进去）。
                    useToastStore().showToast('error', '保存失败：' + ((e2 && e2.message) || '未知错误') + ' —— 盘上还是原来那份。')
                })
            }
            function removeOne(id) {
                // 草稿没落过盘 ⇒ 没有要删的东西，丢回本地就行（发 PUT null 反而会在 _deleted 里
                // 留下一个从没存在过的 id，重启后它会替那位"挡着"模板/同名行 —— 那是自己造的坑）
                if (isDraft(id)) { cancelEdit(id); return }
                saveProviderConfig(cfg, id, {}, true).then(load).catch((e) => {
                    useToastStore().showToast('error', '删除失败：' + ((e && e.message) || '未知错误') + ' —— 盘上那一份还在。')
                })
            }
            /**
             * 草稿 = 只在编辑态存在、还没落盘的提供方。
             * 为什么要有这一层（用户 2026-09-30 实测报的两条）：原「＋ 自建提供方」是**先 PUT 建一行**
             * `custom-N / 自定义提供方 N`，再打开表单 —— 于是：① 名字是程序替他起的，他自己那个名字
             * 没地方填（表单里压根没有「名称」这一行）；② 这一行此时还没有任何模型，而模型下拉的规矩是
             * 「空清单的提供方不占一格」⇒ 他刚加的这位在输入栏、档案卡、画布节点里**全都找不到**，
             * 看起来就像"加了个幽灵"。改成草稿先填后存：不落盘就没有行，保存那一刻才成真。
             */
            const draftIds = ref([]);
            const isDraft = (id) => (draftIds.value || []).includes(id);
            /**
             * 新建一位提供方（草稿）。`scope` 由**当前页签**给 —— 原来这里写死 `'online'`，
             * 于是本地服务只能挂到在线页签下面（：llama.cpp / vLLM 这类就该出现在「本地」里，
             * 而且默认不需要密钥）。
             */
            function addProvider(scope: 'online' | 'local' = 'online') {
                let n = 1
                while (providers.value[`custom-${n}`] || edits.value[`custom-${n}`]) n++
                const id = `custom-${n}`
                draftIds.value = [...draftIds.value, id]
                // key_dirty 直接为真：新草稿没有「盘上存着的那一份」要保护，框里是什么就发什么
                // （留空就是把密钥留空，语义无歧义 —— 与已存在的行不同，那边的空必须读作「没说」）
                edits.value = {
                    ...edits.value,
                    [id]: {
                        display_name: '', base_url: '', api_key: '', key_dirty: true, has_key: false, key_note: '',
                        // 本地服务默认「无密钥可用」（Ollama / llama.cpp 的缺省形状）；在线默认要密钥。
                        // 这一格错了，状态点就会永远红着说「未配置密钥」，而它本来根本没坏。
                        auth_type: scope === 'local' ? 'optional' : 'api-key', api: 'openai-chat',
                        enabled: true, custom: true, scope,
                        models: [], custom_models: [], models_disabled: [],
                    },
                }
                editingId.value = id
                customOpen.value = true
            }
            /**
             * ：按模板添加一位提供方（`providerPresets` 那张表从此**只在这条路上出现** ——
             * 它不再开机自动灌进列表，所以那 6 行不会「删了又回来」；要哪一行就点哪一行）。
             * 同样是**草稿**（见 addProvider 的注释）：先让他把名字与密钥填完，保存那一刻才落盘；
             * 落盘走既有 `PUT /api/config`（零新端点，且服务端会把这一位从 `_deleted` 里撤销）。
             */
            function addFromTemplate(tid) {
                const t = (templates.value || []).find((x) => x.id === tid)
                tplPick.value = ''
                if (!t) return
                if (providers.value[t.id]) {
                    useToastStore().showToast('error', `「${t.display_name || t.id}」已经在列表里了（要改它就点那一行的编辑）`)
                    return
                }
                draftIds.value = [...draftIds.value, t.id]
                edits.value = {
                    ...edits.value,
                    [t.id]: {
                        display_name: t.display_name || t.id, base_url: t.base_url || '', api_key: '',
                        key_dirty: true, has_key: false, key_note: '',
                        auth_type: t.auth_type || 'api-key', api: t.api || 'openai-chat',
                        enabled: true, custom: false, scope: t.scope || 'online',
                        models: [], custom_models: [], models_disabled: [],
                    },
                }
                editingId.value = t.id
                customOpen.value = true
            }
            /** 取消编辑：草稿直接丢弃（没落盘过，丢弃不欠任何人一句解释）；已存在的行只是收起表单 */
            function cancelEdit(id) {
                editingId.value = null
                if (!isDraft(id)) { load(); return }
                draftIds.value = (draftIds.value || []).filter((x) => x !== id)
                const rest = { ...edits.value }
                delete rest[id]
                edits.value = rest
            }
            // ui-43: 模型级管理 (编辑态表单内) —— 模型行对象数组 { id, name, context?, maxOutput? }
            function patchModelRow(id, idx, patch) {
                const e = edits.value[id]
                const models = (e.models || []).map((m, i) => i === idx ? { ...m, ...patch } : m)
                patchEdit(id, { models })
            }
            function removeModelRow(id, idx) {
                const e = edits.value[id]
                const row = (e.models || [])[idx]
                const models = (e.models || []).filter((_, i) => i !== idx)
                // ：删一条模型 = 落进「永久隐藏」名单，而不只是从这份草稿里划掉一行。
                // 只删草稿的话，端点实时发现下一拍会把整张远目录再塞回来 —— 那正是用户报的
                // 「刷新后又出现」在模型级的版本（名单落盘后，选择面从此不再出现它）。
                const hid = [...(e.models_disabled || [])]
                const mid = row && (typeof row === 'string' ? row : row.id)
                if (mid && !hid.includes(mid)) hid.push(mid)
                patchEdit(id, { models, models_disabled: hid })
            }
            /** 恢复一条永久隐藏的模型（从名单里摘掉；保存后重新进入三处下拉与画布候选） */
            function restoreHiddenModel(id, mid) {
                const e = edits.value[id]
                patchEdit(id, { models_disabled: (e.models_disabled || []).filter((s) => s !== mid) })
            }
            // ：手加的模型走 `custom_models` 这一格（原因见 saveOne 的注释：写进 `models` 的那几条
            // 会在端点能列目录时被发现结果整块替换掉）。旧 `addModelRow` 写的就是 `models`，所以删掉它，
            // 不留两个「添加模型」按钮指向两个不同落点 —— 那只会让人猜哪个是真的。
            function addCustomModelRow(id) {
                const e = edits.value[id]
                patchEdit(id, { custom_models: [...(e.custom_models || []), { id: '', name: '' }] })
            }
            function patchCustomModelRow(id, idx, patch) {
                const e = edits.value[id]
                const rows = (e.custom_models || []).map((m, i) => i === idx ? { ...m, ...patch } : m)
                patchEdit(id, { custom_models: rows })
            }
            /** 手加的那条删掉就是**真删** —— 它不是远端目录里的东西，不需要「永久隐藏」那层 */
            function removeCustomModelRow(id, idx) {
                const e = edits.value[id]
                patchEdit(id, { custom_models: (e.custom_models || []).filter((_, i) => i !== idx) })
            }
            /**
             * 模型目录的一行（id + 显示名 + 箭头「上下文窗口/最大输出」+ 删除）。
             * 2026-11-07 用户裁定：本地与在线必须是**同一套行**，不另起第二套渲染 ——
             * 所以在线编辑态与本地「路径与引擎」页都调这一个函数，展开区都是 `modelAdvFields`。
             */
            function renderCatalogModelRow(id: string, m: Record<string, any>, i: number,
                opts: { removeTitle?: string; idReadonly?: boolean } = {}) {
                const advKey = `${id}:${i}`
                // key 带上提供方 id：本地那一块会把多处 local 档的行拼在同一个父容器里，
                // 只按 m.id 做 key 时同名的 .gguf 会撞成 Vue 的重复 key 告警。
                return h('div', { class: 'alpha-settings__model-edit', key: `${id}:${m.id || i}` }, [
                    h('div', { class: 'alpha-settings__model-edit-row' }, [
                        // 本地那一侧：左边是磁盘上的 .gguf 文件名 —— 改它就和文件对不上（下次扫盘会把原名再扫回来），
                        // 所以只读；要让它在下拉里叫别的名字，改右边那格（显示名）。
                        opts.idReadonly
                            ? h('input', { class: 'alpha-settings__input', value: m.id, readOnly: true, title: '磁盘上的模型文件名（不可改；改显示名用右边那格）', style: 'opacity:.7;cursor:not-allowed' })
                            : h('input', { class: 'alpha-settings__input', value: m.id, placeholder: '模型 id', onInput: (ev) => patchModelRow(id, i, { id: (ev.target as HTMLInputElement).value }) }),
                        h('input', { class: 'alpha-settings__input', value: m.name || '', placeholder: opts.idReadonly ? '显示名（下拉里看到的名字）' : '显示名', onInput: (ev) => patchModelRow(id, i, { name: (ev.target as HTMLInputElement).value }) }),
                        h('div', { class: 'alpha-settings__model-ops' }, [
                            h('button', { class: 'alpha-settings__icon-btn' + (advOpen.value[advKey] ? ' is-open' : ''), title: '上下文窗口 / 最大输出', onClick: () => { advOpen.value = { ...advOpen.value, [advKey]: !advOpen.value[advKey] } }, innerHTML: ICON_CHEVRON_DOWN }),
                            h('button', {
                                class: 'alpha-settings__icon-btn alpha-settings__icon-btn--danger',
                                title: opts.removeTitle || '删除模型',
                                onClick: () => {
                                    if (opts.removeTitle && !window.confirm(`从这份清单里移除「${m.name || m.id}」？\n\n只从下拉里拿掉，磁盘上的 .gguf 文件不会被删，随时可以在下面「已隐藏」里恢复。`)) return
                                    removeModelRow(id, i)
                                },
                                innerHTML: ICON_TRASH,
                            }),
                        ]),
                    ]),
                    advOpen.value[advKey] ? modelAdvFields(id, m, (p) => patchModelRow(id, i, p)) : null,
                ])
            }
            function testOne(id) {
                const e = edits.value[id]
                testProvider(cfg, { name: id, base_url: e.base_url, api: e.api, api_key: e.api_key })
                    .then((r) => {
                        testResults.value = { ...testResults.value, [id]: r.ok ? { ok: true, msg: '可用，模型数 ' + (r.models ?? 0) } : { ok: false, msg: r.error || '测活失败' } }
                    })
                    .catch((err) => {
                        testResults.value = { ...testResults.value, [id]: { ok: false, msg: (err && err.message) || '测活异常' } }
                    })
            }
            // 对齐 DeepSeek「获取可用模型」: 探测当前端点, 把模型列表填入本行 (Ollama 走真实本地发现)
            function fetchModelsOne(id) {
                const e = edits.value[id]
                if (!e) return
                fetchModels(cfg, { name: id, base_url: e.base_url, api: e.api, api_key: e.api_key })
                    .then((r) => {
                        const ids = (r.models || []).map((m) => (typeof m === 'string' ? m : m.id)).filter(Boolean)
                        if (r.error) { testResults.value = { ...testResults.value, [id]: { ok: false, msg: r.error } }; return }
                        if (!ids.length) { testResults.value = { ...testResults.value, [id]: { ok: false, msg: '未发现模型' } }; return }
                        /**
                         * 2026-11-12（用户报「LocalEngine 的模型老是消失、每次都要重新获取，填过的上下文又变未知」）：
                         * 旧实现直接 `models: ids.map({id,name})` —— 拉取回来的行只有 id/name，
                         * 用户填过的 `context / maxOutput` 被整段抹掉；保存后盘上那份也一起变成空值。
                         * 现在：① 按 id 把旧行的附加位原样搬回来；② 同一个 id 若曾在「手动添加」里，
                         * 合并进目录后从 `custom_models` 摘掉（否则 splitModelSources 会把它从目录里藏起来，
                         * 看起来就是「拉取完了列表里的模型消失了」）。
                         */
                        const prevRows = [...(e.models || []), ...(e.custom_models || [])]
                        const byId = new Map(prevRows.map((m) => [String(m.id || ''), m]))
                        const fetched = new Set(ids)
                        const models = ids.map((m) => {
                          const old = byId.get(m)
                          return old
                            ? { ...old, id: m, name: old.name || m }
                            : { id: m, name: m }
                        })
                        const customModels = (e.custom_models || []).filter((m) => !fetched.has(String(m.id || '')))
                        patchEdit(id, { models, custom_models: customModels })
                        testResults.value = { ...testResults.value, [id]: { ok: true, msg: `已获取 ${ids.length} 个模型` } }
                    })
                    .catch((err) => {
                        testResults.value = { ...testResults.value, [id]: { ok: false, msg: (err && err.message) || '获取模型失败' } }
                    })
            }

            function renderRow(label, control) {
                return h('div', { class: 'alpha-settings__row' }, [
                    h('div', { class: 'alpha-settings__row-info' }, [h('div', { class: 'alpha-settings__row-label' }, label)]),
                    control,
                ])
            }

            if (!loaded.value) {
                return h('div', { class: 'alpha-settings__panel' }, [h('div', { class: 'alpha-settings__panel-desc' }, '加载中…')])
            }

            // ui-43 (照 DC harness 两态): 列表态 = 一行卡片 (名+绿点+自定义badge+编辑/删除);
            // 编辑态 = 点「编辑」展开表单 (API密钥 / ∨自定义设置(API地址/协议/认证/启用) /
            // 模型目录逐行(id+显示名+高级: 上下文窗口/最大输出+删除) / 取消|保存)。
            // platform-30 (M3): 「在线/本地」分类页签（MS-5 §1.2 口径；Ollama 迁入本地 = 展示分组，
            // 数据仍住 providersStore 单一真相源——M3-1 裁定）。
            function renderScopeTabs() {
                // 应用壳（2026-11-27）：两档 —— 在线提供方 / 模型用途（角色分工）。
                // 接管页签与 ComfyUI 本地引擎页随功能域剥离移除（原项目可取回）。
                const segs: Array<{ key: 'online' | 'local'; label: string }> = [
                    { key: 'online', label: '在线' },
                    { key: 'local', label: '模型用途' },
                ]
                const seg = (key: 'online' | 'local', label: string) => h('button', {
                    class: 'alpha-settings__btn' + (scopeTab.value === key ? ' alpha-settings__btn--primary' : ''),
                    style: 'cursor:pointer;flex:1;justify-content:center',
                    onClick: () => { scopeTab.value = key },
                }, [label])
                return h('div', { style: 'display:flex;gap:6px;margin:6px 0 10px' }, segs.map((s) => seg(s.key, s.label)))
            }
            function renderLocalFetchBlock() {
                const rows = Object.entries(edits.value).filter(([id]) => scopeOf(id) === 'local')
                const total = rows.reduce((n, [, e]) => n + (Array.isArray(e.models) ? e.models.filter((m) => m && m.id).length : 0), 0)
                return h('div', { class: 'alpha-settings__block' }, [
                    h('div', { class: 'alpha-settings__provider-head' }, [
                        h('span', { class: 'alpha-settings__provider-name' }, '本地模型'),
                        h('span', { class: 'alpha-settings__models-hint', style: 'margin-left:8px' }, `已获取 ${total} 颗`),
                        h('span', { style: 'flex:1' }),
                        h('button', {
                            class: 'alpha-settings__btn', style: 'cursor:pointer',
                            onClick: () => { void Promise.resolve(load()).then(() => useToastStore().showToast('success', '已重新获取本地模型')) },
                        }, ['获取模型']),
                    ]),
                    h('div', { class: 'alpha-settings__panel-desc' }, '获取 = 重新扫「路径与引擎 → 模型目录 → 生文本（LLM/gguf）」里配的那些目录下的 .gguf。扫到的会出现在下面各角色的下拉里（分组「内置 · 内置 llama.cpp」）。左边那格是磁盘上的文件名（只读）；要改它在下拉里显示的名字，用右边那格，改完点这一块下面的「保存」。'),
                    total
                        ? h('div', { class: 'alpha-settings__models' }, [
                            ...rows.flatMap(([pid, e]) => (e.models || [])
                                .filter((m) => m && m.id)
                                .map((m, i) => renderCatalogModelRow(pid, m, i, {
                                    idReadonly: true,
                                    removeTitle: '从这个列表移除（不删磁盘上的 .gguf 文件）',
                                }))),
                        ])
                        : h('div', { class: 'alpha-settings__models-hint', style: 'margin-top:6px' }, '还没扫到 .gguf：先去「路径与引擎 → 模型目录 → 生文本（LLM/gguf）」加一条目录路径，再回来点「获取模型」。'),
                    // 「已隐藏」与在线那一份同构（）：移除只是从选择面拿掉，落盘的是
                    // models_disabled 名单 —— 名单必须看得见、能逐条恢复，否则就成了「消失了但没人知道为什么」。
                    ...rows.flatMap(([pid, e]) => ((e.models_disabled || []).length
                        ? [h('div', { class: 'alpha-settings__models-hint', key: `hid-${pid}`, style: 'margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center' }, [
                            h('span', null, `已隐藏 ${e.models_disabled.length} 条（不进模型下拉，磁盘文件仍在）：`),
                            ...(e.models_disabled || []).map((mid: string) => h('button', {
                                class: 'alpha-settings__btn alpha-settings__btn--ghost', key: `restore-${pid}-${mid}`, style: 'cursor:pointer',
                                title: `把「${mid}」放回选择面（保存后生效）`,
                                onClick: () => restoreHiddenModel(pid, mid),
                            }, [`${mid} · 恢复`])),
                        ])]
                        : [])),
                    total
                        ? h('div', { class: 'alpha-settings__edit-ops', style: 'margin-top:8px' }, [
                            h('span', { class: 'alpha-settings__models-hint', style: 'flex:1;min-width:0' }, '显示名就是下面各角色下拉里看到的名字；窗口留空 = 默认 256K，装不下时后端自动降到能跑的上限（填了值就以填的为准）。'),
                            ...rows.map(([pid]) => h('button', {
                                class: 'alpha-settings__btn alpha-settings__btn--primary', key: `save-${pid}`, style: 'cursor:pointer',
                                onClick: () => void saveOne(pid),
                            }, ['保存'])),
                        ])
                        : null,
                ])
            }

            return h('div', { class: 'alpha-settings__panel' }, [
                h('h3', { class: 'alpha-settings__panel-title' }, '模型'),
                h('div', { class: 'alpha-settings__panel-desc' }, '填入各提供方的 API 密钥即可使用其模型。'),
                renderScopeTabs(),
                // : 第三档「接管」**整块换面板** —— 不是让下面那个按 scope 的过滤器在
                // 第三档变成谁都匹配不到的空列表（拿空数组冒充「这里有内容」正是 记过的那类假成功）。
                ...(scopeTab.value === 'local' ? [] : [
                ...Object.entries(edits.value).filter(([id]) => isDraft(id) || editingId.value === id || scopeOf(id) === scopeTab.value).map(([id, e]) => {
                    const tr = testResults.value[id]
                    // ui-43 (用户 2026-09-13 口径): 全部提供方均可删除 (预设 OpenAI/Anthropic 等
                    // 不再受 can_delete:false 限制——用户「OpenAI 和其他的都不能用, 要给这些添加可删除按钮」)
                    const canDelete = true
                    const isEditing = editingId.value === id
                    // 绿点判据改读 `has_key`（盘上到底有没有），而不是草稿里那份值 ——
                    // 草稿现在默认是空的，用 `!!e.api_key` 会把每一位都显示成「未配置密钥」。
                    // ：**不需要密钥的那一档**（本地 Ollama / llama.cpp 走 optional/none）不能再拿
                    // 「有没有密钥」判 —— 否则每一位本地服务都永远挂着一句「未配置密钥」，看着像坏了，
                    // 而它本来就是好的。判据住 lib/provider-models 的 providerNeedsApiKey 单点。
                    const needsKey = providerNeedsApiKey(e)
                    const configured = needsKey ? (!!e.has_key || !!e.api_key) : true
                    const custom = isDraft(id) ? e.custom === true : !!(providers.value[id] && providers.value[id].custom)
                    const dot = h('span', { class: 'alpha-settings__dot' + (configured ? ' alpha-settings__dot--ok' : ''), title: needsKey ? (configured ? '已配置 API 密钥' : '未配置密钥') : '这一档不需要密钥（本地服务）' })
                    if (!isEditing) {
                        // ── 列表态: 一行卡片 ──
                        // platform-10 V1: advisory 目录徽标（已发现 N = 端点实时发现；内置目录 = 回退）+ 发现错误诊断
                        const pv = providers.value[id] as { discovered?: boolean; error?: string | null; models?: unknown[] } | undefined
                        const discoBadge = pv && pv.discovered
                            ? h('span', { class: 'alpha-settings__badge', style: 'color:#4CA19B', title: '模型目录来自端点实时发现' }, '已发现 ' + ((pv.models || []).length))
                            : (pv && pv.error && configured
                                ? h('span', { class: 'alpha-settings__badge', style: 'color:#9D3636', title: pv.error }, '目录未发现')
                                : null)
                        return h('div', { class: 'alpha-settings__provider', key: id }, [
                            h('div', { class: 'alpha-settings__provider-head' }, [
                                h('span', { class: 'alpha-settings__provider-name' }, (e.display_name || (isDraft(id) ? '（未命名）' : id))),
                                dot,
                                discoBadge,
                                (custom || isDraft(id)) ? h('span', { class: 'alpha-settings__badge' }, isDraft(id) ? '未保存' : '自定义') : null,
                                h('span', { style: 'flex:1' }),
                                h('button', { class: 'alpha-settings__btn', style: 'cursor:pointer', onClick: () => { editingId.value = id; customOpen.value = false; loadKeyIntoDraft(id) } }, ['编辑']),
                                canDelete ? h('button', { class: 'alpha-settings__btn alpha-settings__btn--danger', style: 'cursor:pointer', onClick: () => removeOne(id) }, [isDraft(id) ? '丢弃' : '删除']) : null,
                            ]),
                            tr ? h('div', { class: 'alpha-settings__provider-test', style: tr.ok ? 'color:#4CA19B' : 'color:#9D3636' }, tr.msg) : null,
                            !tr && pv && pv.error && configured ? h('div', { class: 'alpha-settings__provider-test', style: 'color:#9D3636' }, pv.error) : null,
                        ])
                    }
                    // ── 编辑态: 展开表单 ──
                    return h('div', { class: 'alpha-settings__provider alpha-settings__provider--editing', key: id }, [
                        h('div', { class: 'alpha-settings__provider-head' }, [
                            h('span', { class: 'alpha-settings__provider-name' }, e.display_name || id),
                            dot,
                            h('span', { style: 'flex:1' }),
                            h('button', { class: 'alpha-settings__btn', style: 'cursor:pointer', onClick: () => testOne(id) }, ['测活']),
                            // platform-10 V2: 测试连接 = 未保存草稿直连探询（dsh LlmModelDiscoveryRequest 语义），发现结果直接填入本行模型目录
                            h('button', { class: 'alpha-settings__btn', style: 'cursor:pointer', onClick: () => fetchModelsOne(id) }, ['拉取模型']),
                        ]),
                        // ：名字必须由人给，且随时能改（原表单**没有这一行** —— 想改名只能把整行删了重建；
                        // 而新增时程序替他起的「自定义提供方 N」又直接落盘，于是列表里先多出一行他没要过的名字）。
                        renderRow('名称', h('input', {
                            class: 'alpha-settings__input', value: e.display_name,
                            placeholder: '如 SenseNova（这个名字会出现在提供方列表与模型下拉的分组里）',
                            onInput: (ev) => patchEdit(id, { display_name: (ev.target as HTMLInputElement).value }),
                        })),
                        // ：这一格现在只放两种东西 —— 空（没动过，保存时不发这一键）或用户重新粘的真值。
                        // 摘要那份占位再也不会进到这里，所以「打完一长串、保存后跳回 8 个星号」这条路断了。
                        renderRow('API 密钥', h('div', { style: 'display:flex;gap:6px;min-width:0;align-items:center' }, [
                            h('input', {
                                class: 'alpha-settings__input', style: 'flex:1;min-width:0',
                                type: showKey.value[id] ? 'text' : 'password',
                                value: e.api_key,
                                placeholder: e.has_key ? '（已存有密钥 · 不重新粘贴就不改动它）' : '如 sk-…',
                                onInput: (ev) => patchEdit(id, { api_key: (ev.target as HTMLInputElement).value, key_dirty: true, key_note: '' }),
                            }),
                            h('button', {
                                class: 'alpha-settings__btn', style: 'cursor:pointer',
                                title: showKey.value[id] ? '改为隐藏' : '显示出来核一遍（这是本机应用自己的密钥，不回网络）',
                                onClick: () => { showKey.value = { ...showKey.value, [id]: !showKey.value[id] } },
                            }, [showKey.value[id] ? '隐藏' : '显示']),
                        ])),
                        e.key_note ? h('div', { class: 'alpha-settings__provider-test', style: 'color:#9D3636' }, e.key_note) : null,
                        h('button', { class: 'alpha-settings__adv-toggle' + (customOpen.value ? ' is-open' : ''), onClick: () => { customOpen.value = !customOpen.value } }, [
                            h('span', { class: 'alpha-settings__adv-toggle-icon', innerHTML: ICON_CHEVRON_DOWN }),
                            h('span', null, '自定义设置'),
                        ]),
                        customOpen.value ? h('div', { class: 'alpha-settings__adv' }, [
                            renderRow('API 地址', h('div', { style: 'display:flex;flex-direction:column;gap:4px;min-width:0' }, [
                                h('input', { class: 'alpha-settings__input', value: e.base_url, placeholder: '填到基址即可，如 https://api.example.com/v1 或 http://localhost:8080/v1', onInput: (ev) => patchEdit(id, { base_url: ev.target.value }) }),
                                // 这一句是本仓第三次踩同一件事之后写的（SenseNova、基元律动、llama.cpp）：
                                // 粘 curl 示例里的整条端点 ⇒ 应用再拼一次 /chat/completions ⇒ HTTP 404「目录未发现」。
                                // 后端现在会剥掉路由尾段并在保存响应里点名，所以这句写的是「会被剥」而不是「请小心」。
                                h('div', { class: 'alpha-settings__models-hint' }, '只填基址（到 `/v1` 为止）。多写的 `/chat/completions` 保存时会被剥掉并当场说明 —— 应用自己会拼那一段。'),
                            ])),
                            renderRow('协议', h(AnSelect, {
                                class: 'alpha-settings__dd',
                                modelValue: normalizeProtocol(id, e.api),
                                options: (protocolOptionsFor(id)).map((p) => ({ value: p, label: p })),
                                'onUpdate:modelValue': (v) => patchEdit(id, { api: String(v) }),
                            })),
                            renderRow('认证类型', h(AnSelect, {
                                class: 'alpha-settings__dd',
                                modelValue: e.auth_type,
                                options: [
                                    { value: 'api-key', label: 'API Key' },
                                    { value: 'optional', label: '可选' },
                                    { value: 'oauth', label: 'OAuth' },
                                ],
                                'onUpdate:modelValue': (v) => patchEdit(id, { auth_type: String(v) }),
                            })),
                            renderRow('启用', h('label', { class: 'alpha-settings__provider-toggle' }, [
                                h('input', { type: 'checkbox', checked: e.enabled !== false, onChange: (ev) => patchEdit(id, { enabled: ev.target.checked }) }),
                                h('span', null, '关掉的提供方不进入模型下拉；还没有任何模型的提供方也一样不出现（点「拉取模型」或「＋ 添加模型」之后才会出现）'),
                            ])),
                        ]) : null,
                        h('div', { class: 'alpha-settings__models-title' }, ['模型目录']),
                        h('div', { class: 'alpha-settings__models-hint' }, ['正在使用适配默认模型']),
                        h('div', { class: 'alpha-settings__models' }, [
                            // 同一套行（2026-11-07）：本地页「路径与引擎」也调这一个函数，展开区都是 modelAdvFields
                            ...(e.models || []).map((m, i) => renderCatalogModelRow(id, m, i)),
                        ]),
                        // ── 手加的模型（本地服务不列目录时的唯一出路；在线那位只在「发现确实失败过」后才出现）──
                        // 为什么不常驻：在线那位本来有 `/models` 可拉，给一个谁都需要按的按钮就是第二条
                        // 容易填错的路（名字打错 = 选得上但调不通）；为什么不能干脆删掉：llama.cpp、
                        // vLLM 单模型档、Open WebUI 代理这类端点**不给目录**，没有这条路就只能永远空着。
                        (scopeOf(id) === 'local' || (providers.value[id] && (providers.value[id] as { error?: string | null }).error) || (testResults.value[id] && testResults.value[id].ok === false))
                            ? h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, [
                                h('div', { class: 'alpha-settings__models-title' }, ['手动添加的模型']),
                                h('div', { class: 'alpha-settings__models-hint' }, scopeOf(id) === 'local'
                                    ? '本地服务常常不对外列目录（llama.cpp / vLLM 单模型档 / Open WebUI 代理）—— 这里填的 id 必须与 `--alias`（或 Ollama 的模型名）逐字一致，写错了选得上但调不通。'
                                    : '这一位的端点没能列出目录，所以给你留一条手填的路：id 要和上游真正认的名字一致。能拉取时请优先点「拉取模型」。'),
                                ...(e.custom_models || []).map((m, i) => {
                                    // 手加行与目录行同一套展开器（2026-11-07 用户裁定）：落点是 custom_models，
                                    // 保存链路本来就保留 context / maxOutput 两键（saveOne 与后端 PUT 都不做白名单裁切）。
                                    const advKey = `cm-${id}:${i}`
                                    return h('div', { class: 'alpha-settings__model-edit', key: `cm-${m.id || i}` }, [
                                        h('div', { class: 'alpha-settings__model-edit-row' }, [
                                            h('input', { class: 'alpha-settings__input', value: m.id, placeholder: '模型 id（如 qwen3.8-27b）', onInput: (ev) => patchCustomModelRow(id, i, { id: ev.target.value }) }),
                                            h('input', { class: 'alpha-settings__input', value: m.name || '', placeholder: '显示名（留空 = 用 id）', onInput: (ev) => patchCustomModelRow(id, i, { name: ev.target.value }) }),
                                            h('div', { class: 'alpha-settings__model-ops' }, [
                                                h('button', { class: 'alpha-settings__icon-btn' + (advOpen.value[advKey] ? ' is-open' : ''), title: '上下文窗口 / 最大输出', onClick: () => { advOpen.value = { ...advOpen.value, [advKey]: !advOpen.value[advKey] } }, innerHTML: ICON_CHEVRON_DOWN }),
                                                h('button', { class: 'alpha-settings__icon-btn alpha-settings__icon-btn--danger', title: '删掉这一条（手加的就是真删，不进隐藏名单）', onClick: () => removeCustomModelRow(id, i), innerHTML: ICON_TRASH }),
                                            ]),
                                        ]),
                                        advOpen.value[advKey] ? modelAdvFields(id, m, (p) => patchCustomModelRow(id, i, p)) : null,
                                    ])
                                }),
                                h('button', { class: 'alpha-settings__btn alpha-settings__btn--ghost', style: 'cursor:pointer;align-self:stretch;justify-content:center', onClick: () => addCustomModelRow(id) }, ['＋ 添加模型']),
                              ])
                            : null,
                        // ：永久隐藏的名单必须看得见、能逐条恢复 —— 否则「删了又出现」修完就换成
                        // 「消失了但没人知道为什么」，那是同一种界面不说真话。
                        (e.models_disabled || []).length
                            ? h('div', { class: 'alpha-settings__models-hint', style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center' }, [
                                h('span', null, `已永久隐藏 ${e.models_disabled.length} 条（端点再次发现也不会进模型下拉）：`),
                                ...(e.models_disabled || []).map((mid: string) => h('button', {
                                    class: 'alpha-settings__btn alpha-settings__btn--ghost', key: mid, style: 'cursor:pointer',
                                    title: `把「${mid}」放回选择面（保存后生效）`,
                                    onClick: () => restoreHiddenModel(id, mid),
                                }, [`${mid} · 恢复`])),
                              ])
                            : null,
                        tr ? h('div', { class: 'alpha-settings__provider-test', style: tr.ok ? 'color:#4CA19B' : 'color:#9D3636' }, tr.msg) : null,
                        !isApiWhitelisted(id, e.api) ? h('div', { class: 'alpha-settings__provider-test', style: 'color:#9D3636' }, `协议「${e.api}」不在白名单`) : null,
                        h('div', { class: 'alpha-settings__edit-ops' }, [
                            h('button', { class: 'alpha-settings__btn', style: 'cursor:pointer', onClick: () => cancelEdit(id) }, ['取消']),
                            h('button', { class: 'alpha-settings__btn alpha-settings__btn--primary', style: 'cursor:pointer', onClick: () => saveOne(id) }, ['保存']),
                        ]),
                    ])
                }),
                // ：添加入口两档页签**都有**（原来只有在线有，本地页签整块换成 ComfyUI 块 ——
                // 于是 llama.cpp / vLLM 这类本地服务在界面上没有任何添加路径，这正是用户那句
                // 「本地模型里面没办法再添加了」）。区分的是**加进来的那位属于哪一档**，
                // 不是「只有一档能加」：模板按页签的 scope 过滤，自建的那位也按页签落 scope。
                (() => {
                    const tabScope: 'online' | 'local' = scopeTab.value === 'local' ? 'local' : 'online'
                    const tplList = (templates.value || []).filter((t) => ((t.scope === 'local' ? 'local' : 'online') === tabScope))
                    return h('div', { class: 'alpha-settings__addrow' }, [
                        // ：那 6 家（OpenAI/Anthropic/Gemini/DeepSeek/通义/Ollama）从此**只在这条下拉里出现**。
                        // 此前它们每次开机自动灌进列表，而「删除」那条路是断的（deletedProviderIds 漏传 ⇒ 500），
                        // 于是用户看到的是「删了又出现」。现在要哪家就点哪家，没配的不再占行。
                        // 原「＋ 添加提供方」（建一个空白「新提供方 N」）与「＋ 添加自定义提供方」是同一件事的两种叫法，
                        // 合成一条：模板列表里挑不到就自建。
                        tplList.length
                            ? h(AnSelect, {
                                class: 'alpha-settings__dd', style: 'flex:1;min-width:0',
                                modelValue: tplPick.value,
                                options: [
                                    { value: '', label: tabScope === 'local' ? '＋ 从模板添加本地服务…' : '＋ 从模板添加提供方…' },
                                    ...tplList.map((t) => ({ value: t.id, label: t.display_name || t.id })),
                                ],
                                'onUpdate:modelValue': (v) => { const s = String(v || ''); if (s) addFromTemplate(s) },
                            })
                            : h('div', { class: 'alpha-settings__models-hint', style: 'flex:1' }, tabScope === 'local' ? '本地这一档没有内置模板可挑（自建即可，或先在别处加过）' : '模板清单还没读到'),
                        h('button', {
                            class: 'alpha-settings__btn alpha-settings__btn--ghost', style: 'cursor:pointer;justify-content:center',
                            // 第一步的连带：本机回环上的引擎（Ollama / vLLM / LM Studio / LocalEngine）
                            // 从此归在线 —— 文案要说清"加它们就在这儿"，否则用户按老习惯去本地页找添加入口。
                            title: tabScope === 'local' ? '建一位本地服务（llama.cpp / vLLM / LM Studio…）：默认不需要密钥，且带「手动添加的模型」入口' : '自建一家在线提供方（模板列表里没有的）。本机自己跑的引擎也算这一档：Ollama / vLLM / LM Studio / LocalEngine 都是填端点走协议的，只有应用自带的那台 llama.cpp 归「本地模型」',
                            onClick: () => addProvider(tabScope),
                        }, [tabScope === 'local' ? '＋ 自建本地服务' : '＋ 自建提供方']),
                    ])
                })(),
                ]),
                // ─── 模型用途页（应用壳 2026-11-27：原「本地模型」两页中的角色用途页保留；
                // 「路径与引擎」ComfyUI 块随功能域剥离移除，原项目可取回）───
                ...(scopeTab.value === 'local' ? [
                // 用途表的一句话口径（用户 2026-10-27：②③ 本来就是一回事 —— 一行 = 一类活用它那颗模型）。
                // 读数的实话：空着不是"没生效"，是跟会话当前选的那颗。
                h('div', { class: 'alpha-settings__panel-desc' }, '每一行是一类活用它自己的模型；留空就跟会话当前选的那颗。'),
                // ──「默认模型」那一行整枚撤除（第十一步，用户 2026-10-27：「现在我们不需要设置默认
                // 模型了，那些默认模型的东西好像也不需要了」）。原来它是全局第一顺位：没点名的调用先读它。
                // 现在这一页剩下的每一行空着就是「跟会话当前那颗」—— 那件事本来就该由调用方把自己那条
                // 会话的模型带进来，不该由一份全局缺省替他决定（撤的完整依据写在 mock/llm-runtime.ts）。
                // 原来这里 那段"候选吃 groups、给已存的值留说实话的兜底选项"的判据一根没丢 ——
                // 它挪到下面五角色那五行上，同一个 AnSelect、同一份 groups。
                // 「获取模型」（2026-11-07 用户口径：加完目录路径要有「获取模型」这一步，跟在线模型一样）
                renderLocalFetchBlock(),
                // 五角色分工（2026-10-24 吸收收尾）：没点名的调用按角色查这张表；某一格空着 = 跟会话当前那颗
                ...MODEL_ROLES.map((role) => {
                    const flat = groups.value.flatMap((g) => (g.models || []).map((m) => ({ value: m.id, label: `${g.providerName} / ${m.name}` })));
                    const cur = roleModels.value[role] || '';
                    return renderRow(`角色模型 · ${MODEL_ROLE_LABEL[role]}`, h('div', { style: 'display:flex;gap:6px;min-width:0;flex-direction:column' }, [
                        h(AnSelect, {
                            class: 'alpha-settings__dd', style: 'min-width:0',
                            modelValue: cur,
                            title: MODEL_ROLE_HINT[role],
                            options: [
                                { value: '', label: '跟随会话当前' },
                                ...flat,
                                ...(cur && !flat.some((o) => o.value === cur) ? [{ value: cur, label: `${cur}（已不在清单里）` }] : []),
                            ],
                            'onUpdate:modelValue': (v) => saveRoleModel(role, String(v)),
                        }),
                        h('div', { class: 'alpha-settings__models-hint' }, MODEL_ROLE_HINT[role]),
                        // 选中的是机内那颗（内置 llama.cpp）时，就地给上下文窗口这一格（2026-11-07 用户口径）
                        renderRoleContextEditor(cur),
                    ]));
                }),
                ] : []),
            ])
        }

        const panels = {
            general:   renderGeneralPanel,
            theme:     renderThemePanel,   // ui-75: 主题 (皮肤/覆盖层/字体)
            shortcuts: renderShortcutsPanel,
            about:     renderAboutPanel,
            modelService: renderModelServicePanel,
            extensions: renderExtensionsPanel, // 2026-10-16: 壳内浏览器扩展管理（B 案）
            // ui-61 下线: work/browser 面板; ui-75 下线: library/marking 面板 (零消费死设置)
        };

        // Z4.3: 注册表驱动的分类 (来自 settings-blocks, 区分类别 icon 适配为函数)
        // 带上 order：侧边栏要把硬编分类与注册区块放进**同一条序列**排序，
        // 否则 concat 只能把区块整体追加到末尾（skills 就永远压不了位）。
        const extCategories = listSettingsBlocks().map(b => ({
            key: b.key,
            label: b.label,
            icon: () => settingsBlockIcon(b.icon),
            order: b.order,
            isBlock: true,
        }));

        // 2026-10-04: 合并后按 order 升序（order 缺失者排到末尾，兼容旧注册调用）。
        const sidebarCategories = CATEGORIES.concat(extCategories)
            .slice()
            .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));

        // Z4.3: 内容区优先渲染注册区块; 否则走原有的硬编分类
        function renderActiveContent() {
            const block = getSettingsBlock(activeCategory.value);
            if (block) {
                return h(block.component, { settings: settings.value, onClose: close });
            }
            return (panels[activeCategory.value] || renderGeneralPanel)();
        }

        // ── 增量 1：外壳改 <template>，面板仍为 h()，由 VNodeHost 承载 ──
        // VNodeHost 已上移到模块作用域并注册进 components 选项（：setup 返回值
        // 不参与运行时组件解析，留在 setup 里模板解析不到 ⇒ 内容区全空）。

        return {
            activeCategory,
            sidebarCategories,
            sidebarWidth,
            onResizerDown,
            close,
            renderActiveContent,
        };
    },
});

// ============================================================================
// 图标函数 (Lucide 风格内联 SVG)
// ============================================================================

function iconGeneral() {
    // 通用: 齿轮
    return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
        h('circle', { cx: '12', cy: '12', r: '3' }),
        h('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z' }),
    ]);
}

// ui-75 下线: iconLibrary (节点库分类随零消费设置删除), iconSpider (本文件内零引用)

// ui-03 收尾: 设置区块图标渲染 (语义 key → SVG; 其余原样返回)
function settingsBlockIcon(name) {
    if (name === 'dsh') {
        // DSH 聊天 (2026-11-20: 对话气泡, 与同组 outline 描边风对齐)
        return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
            h('path', { d: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.8-3.2A8.5 8.5 0 1 1 21 11.5Z' }),
            h('path', { d: 'M8.5 10h7M8.5 13.5h4' }),
        ]);
    }
    if (name === 'ninfer') {
        // LocalEngine 引擎 (2026-11-20: 芯片+引脚, 与同组 outline 描边风对齐)
        return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
            h('rect', { x: '7', y: '7', width: '10', height: '10', rx: '1.5' }),
            h('path', { d: 'M10 2.5v3M14 2.5v3M10 18.5v3M14 18.5v3M2.5 10h3M2.5 14h3M18.5 10h3M18.5 14h3' }),
        ]);
    }
    if (name === 'bridge') {
        // 平台通道 (: 两个端点连一条线 —— 外面那一家接到我们这张图)
        return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
            h('circle', { cx: '5', cy: '12', r: '2.5' }),
            h('circle', { cx: '19', cy: '12', r: '2.5' }),
            h('path', { d: 'M7.5 12h9' }),
        ]);
    }
    if (name === 'hook') {
        // 钩子 (2026-10-05: 锚钩, 与同组 outline 描边风对齐)
        return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
            h('circle', { cx: '12', cy: '4.5', r: '2' }),
            h('path', { d: 'M12 6.5v8a4 4 0 0 1-8 0v-1' }),
            h('path', { d: 'M4 13.5l-1.6-1.4' }),
        ]);
    }
    if (name === 'devEnv') {
        // 开发环境 (2026-10-05: 终端窗 + 提示符, 与同组 outline 描边风对齐)
        return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
            h('rect', { x: '3', y: '4', width: '18', height: '16', rx: '2' }),
            h('path', { d: 'm7 9 3 3-3 3' }),
            h('path', { d: 'M13 15h4' }),
        ]);
    }
    if (name === 'database' || name === '🗄' || name === '🗃') {
        // 数据管理 (2026-10-04: 圆柱数据库, 与同组 outline 描边风对齐)
        return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
            h('ellipse', { cx: '12', cy: '5', rx: '9', ry: '3' }),
            h('path', { d: 'M21 12c0 1.66-4 3-9 3s-9-1.34-9-3' }),
            h('path', { d: 'M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5' }),
        ]);
    }
    if (name === 'sparkle' || name === '✨' || name === '✦') {
        return h('svg', { width: '16', height: '16', viewBox: '0 0 16 16', fill: 'currentColor' }, [
            h('path', { d: 'M6.1 3.1Q6.6 7.8 11.3 8.3Q6.6 8.8 6.1 13.5Q5.6 8.8 0.9 8.3Q5.6 7.8 6.1 3.1Z' }),
            h('path', { d: 'M11.9 1Q12.2 3.7 14.9 4Q12.2 4.3 11.9 7Q11.6 4.3 8.9 4Q11.6 3.7 11.9 1Z' }),
        ]);
    }
    return name || 'sparkle';
}

function iconKeyboard() {
    return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
        h('rect', { x: '2', y: '4', width: '20', height: '16', rx: '2' }),
        h('path', { d: 'M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10' }),
    ]);
}

function iconSearch() {
    return h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
        h('circle', { cx: '11', cy: '11', r: '8' }),
        h('path', { d: 'm21 21-4.35-4.35' }),
    ]);
}

function iconTheme() {
    // ui-75: 主题分类图标 (原「标记」调色板图标转用)
    return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
        h('circle', { cx: '13.5', cy: '6.5', r: '0.5', fill: 'currentColor' }),
        h('circle', { cx: '17.5', cy: '10.5', r: '0.5', fill: 'currentColor' }),
        h('circle', { cx: '8.5', cy: '7.5', r: '0.5', fill: 'currentColor' }),
        h('circle', { cx: '6.5', cy: '12.5', r: '0.5', fill: 'currentColor' }),
        h('path', { d: 'M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z' }),
    ]);
}

function iconInfo() {
    return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
        h('circle', { cx: '12', cy: '12', r: '10' }),
        h('line', { x1: '12', y1: '16', x2: '12', y2: '12' }),
        h('line', { x1: '12', y1: '8', x2: '12.01', y2: '8' }),
    ]);
}

function iconModelService() {
    // 模型服务: 服务器/芯片
    return h('svg', { width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
        h('rect', { x: '3', y: '4', width: '18', height: '7', rx: '2' }),
        h('rect', { x: '3', y: '13', width: '18', height: '7', rx: '2' }),
        h('line', { x1: '7', y1: '7.5', x2: '7.01', y2: '7.5' }),
        h('line', { x1: '7', y1: '16.5', x2: '7.01', y2: '16.5' }),
    ]);
}
// 2026-10-21：原 iconClose（画右上角那颗关闭钮的 ✕ 形）随按钮一并移除。
// 设置独立窗有原生关闭、嵌入态用 Esc，页内不再需要这颗图标 —— 函数留着就是死代码。

</script>

<template>
    <div v-if="open" class="alpha-settings-modal" :class="{ 'is-embedded': embedded }">
        <div class="alpha-settings-overlay" @click="close"></div>
        <div class="alpha-settings-dialog">
            <!-- 左侧分类栏 (AA1.5: 宽度可拖) -->
            <div
                class="alpha-settings__sidebar"
                :style="{ width: sidebarWidth + 'px', flex: '0 0 ' + sidebarWidth + 'px' }"
            >
                <div class="alpha-settings__sidebar-title">设置</div>
                <div class="alpha-settings__categories">
                    <button
                        v-for="cat in sidebarCategories"
                        :key="cat.key"
                        class="alpha-settings__category"
                        :class="{ 'alpha-settings__category--active': activeCategory === cat.key }"
                        @click="activeCategory = cat.key"
                    >
                        <span class="alpha-settings__category-icon"><VNodeHost :render-fn="cat.icon" /></span>
                        <span>{{ cat.label }}</span>
                    </button>
                </div>
            </div>

            <!-- AA1.5: 侧栏拖宽把手 -->
            <div class="alpha-settings__resizer" title="拖动调整导航宽度" @pointerdown="onResizerDown"></div>

            <!-- 右侧内容区（注册区块或硬编分类面板，仍走 h()） -->
            <div class="alpha-settings__content">
                <VNodeHost :render-fn="renderActiveContent" />
            </div>

            <!-- 2026-10-21 用户裁定：本页不摆页内关闭钮。设置独立窗有原生关闭（标题栏那颗，
                 嵌入态（App.vue 的 showAppSettings）用 Esc 收 —— 页内再放一颗就是两个关闭按钮。
                 出口因此是：窗口原生 × / Esc；遮罩那层不画（display:none），不算出口。 -->
        </div>
    </div>
</template>
