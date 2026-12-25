/**
 * 右侧属性栏 Houdini 参数编辑器视觉契约 + 三处关联同步守卫。
 *
 * 依据（本机 Houdini 21.0.440）：
 * - `config/UIDark.hcs`：`PaneTabActiveHi/Low: DRKGRADHIGH`、`PaneTabInactiveHi/Low: DRKBASE`、
 *   `PaneTabEdges: GREY(0.15)`、`PaneTabMarker: SELECTION_BASE`、`PaneBorder: GREY(0.15)`、
 *   `GroupBorder: DRKBORDER`、`TextboxBorderPrimary: EDIT_BG_OUTLINE`、`EDIT_BG: GREY(0.075)`。
 * - `config/UILight.hcs`：`PaneTabActiveHi/Low: HIGHLIGHT2`、`PaneBorder: BLACK`、
 *   `EDIT_BG: WHITE`、`EDIT_BG_ALT: HSV 42 0.001 0.92`。
 * 形态 = 方角平涂面板 + 1px 板缘 + 页签下划线标记 + 左标签右控件两列参数 + folder 细分隔条。
 *
 * 三处关联（见 .scratch/verify-aziya/1554-inspector-links/EVIDENCE.md）：
 * 1 应用板块/右栏开关、2 感叹号→NodePagePanel 错误详情、3 端口总线 PortBusPanel。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(process.cwd(), 'src');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf8');

const PANEL_CSS = read('ui-right-side-panel.css');
const PANEL_VUE = read('ui-RightPanel.vue');
const SHELL_CSS = read('node-alpha-editor-shell.css');
const NODE_PAGE_CSS = read('node-alpha-node-layout-fix.css');
const PORT_FAMILY_VUE = read('ui-PortFamilyMenu.vue');

/** 从 scoped style 段抽出样式正文（模板里的注释不参与判据） */
const scopedStyle = PANEL_VUE.slice(PANEL_VUE.indexOf('<style scoped>'));

describe('Houdini 参数编辑器：右侧属性栏视觉契约', () => {
  it('参数行是左标签右控件两列网格，不再沿用 ComfyUI 上下堆叠', () => {
    // CapabilityPanel 在属性栏作用域内改为两列；回落参数行同口径
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s+\.cap-panel__row--comfy[^{]*\{[^}]*display:\s*grid/);
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s+\.cap-panel__row--comfy[^{]*\{[^}]*grid-template-columns:/);
    expect(scopedStyle).toMatch(/\.rsp-param-row\s*\{[^}]*display:\s*grid/);
    expect(scopedStyle).toMatch(/\.rsp-param-row\s*\{[^}]*grid-template-columns:/);
    expect(scopedStyle).not.toMatch(/\.rsp-param-row\s*\{[^}]*flex-direction:\s*column/);
  });

  it('分组头是 Houdini folder 细分隔条（1px 分隔线 + 板面浅底 + 紧凑行高）', () => {
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s+\.rsp-section-head[^{]*\{[^}]*border-top:\s*1px solid var\(--an-divider\)/);
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s+\.rsp-section-head[^{]*\{[^}]*background:\s*var\(--an-bg-soft\)/);
    expect(scopedStyle).not.toMatch(/\.rsp-section-head\s*\{[^}]*padding:\s*4px 2px/);
  });

  it('页签是 Houdini PaneTab：方角 + 选中态下划线标记（PaneTabMarker）', () => {
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s+\.azb__tab\b[^{]*\{[^}]*border-radius:\s*0/);
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s+\.azb__tab\.is-on[^{]*\{[^}]*border-bottom:\s*2px solid var\(--an-primary\)/);
  });

  it('右栏容器按 Houdini PaneBorder：1px 板缘、方角、无投影', () => {
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s*\{[^}]*border-left:\s*1px solid var\(--an-plate-border\)/);
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s*\{[^}]*border-radius:\s*0/);
    expect(PANEL_CSS).toMatch(/\.right-side-panel\s*\{[^}]*box-shadow:\s*none/);
    // 容器表面随主题（--an-card），不写死明暗
    expect(SHELL_CSS).toMatch(/\.node-editor-shell \.right-side-panel\s*\{[^}]*background:\s*var\(--an-card\)/);
  });

  it('颜色铁律：右栏 scoped 样式不得写死十六进制 / rgb 颜色，全取壳 token', () => {
    const colors = scopedStyle.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) || [];
    expect(colors).toEqual([]);
  });

  it('比原版更好：搜索 / 折叠 / 重置 / 已接线 / 错误视图功能钩子全部保留', () => {
    for (const hook of [
      'showParamSearch', 'toggleAllSections', 'resetAllParams', 'rowCanReset',
      'node-content__wired', 'rsp-nodeerror', 'rsp-header-bus', 'data-port',
    ]) {
      expect(PANEL_VUE).toContain(hook);
    }
  });
});

describe('三处关联同步（应用板块 / 感叹号节点页 / 端口总线）', () => {
  it('节点独立页（感叹号入口 + 应用 DockNodePanel 共用）与属性栏同语言', () => {
    expect(NODE_PAGE_CSS).toMatch(/\.alpha-node-page\s*\{[^}]*border:\s*1px solid var\(--an-plate-border\)/);
    expect(NODE_PAGE_CSS).toMatch(/\.alpha-node-page\s*\{[^}]*border-radius:\s*var\(--an-radius-2xs\)/);
    expect(NODE_PAGE_CSS).toMatch(/\.alpha-node-page\s*\{[^}]*box-shadow:\s*none/);
    // 两处宿主的端口总线排都不被压折行
    expect(PANEL_CSS).toContain('.rsp-header-bus');
    expect(NODE_PAGE_CSS).toContain('.alpha-node-page__bus');
  });

  it('端口总线族点/下拉与属性栏同档：方角细边、无彩色光环', () => {
    expect(PORT_FAMILY_VUE).toMatch(/\.pfm__dot\s*\{[^}]*border-radius:\s*var\(--an-radius-2xs\)/);
    expect(PORT_FAMILY_VUE).not.toMatch(/\.pfm__dot\.is-open[^{]*\{[^}]*box-shadow:/);
  });
});
