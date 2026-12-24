// @vitest-environment jsdom
/**
 * 两级报错统一契约：节点级报错（.an-node-error）与全局报错（黑屏红字恢复面板 /
 * 节点定义加载失败 / 全局错误边界）使用同一份视觉结构、同一份定位字段、
 * 同一份「一键复制给 Agent」诊断文本，且每次报错至少包含一条具体信息。
 */
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildNodeErrorElement } from './node-error-view.ts';
import { shellErrorReportText } from './shell-error-report.ts';

const REPO = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(REPO, f), 'utf8');

describe('两级报错统一：节点级 / 全局级共用具体信息与一键复制', () => {
  it('诊断报告至少含一条具体信息：报错类别 / 报错位置 / 具体信息原文', () => {
    const text = shellErrorReportText({
      category: '界面启动失败',
      origin: '启动看门狗（模块脚本加载）',
      target: '应用主界面',
      message: 'Uncaught SyntaxError: Unexpected token',
      meta: [['已自动重试', '2/2']],
      hint: '检查最近一次改动',
    });
    expect(text).toContain('【Aziya 报错诊断】');
    expect(text).toContain('报错类别：界面启动失败');
    expect(text).toContain('报错位置：启动看门狗（模块脚本加载）');
    expect(text).toContain('具体信息：\nUncaught SyntaxError: Unexpected token');
    expect(text).toContain('已自动重试：2/2');
  });

  it('即使调用方只给空串，报告也给出具体定位而不是空白', () => {
    const text = shellErrorReportText({
      category: '界面启动失败',
      origin: '启动看门狗',
      message: '',
    });
    expect(text).toContain('报错位置：启动看门狗');
    expect(text).toMatch(/具体信息：\n\S/);
  });

  it('节点错误视图带「复制给 Agent」按钮，点击复制完整诊断（含具体报错原文）', () => {
    const el = buildNodeErrorElement({
      kind: 'runtime',
      kindLabel: '节点执行失败',
      nodeTitle: 'file1',
      nodeType: 'common/seed',
      origin: '节点执行（执行器返回错误）',
      nodeId: 'err-1',
      packageName: 'common',
      message: 'Unable to open file "E:/weixin/1.fbx"',
    });
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.length).toBe(1);
    expect(buttons[0].classList.contains('an-node-error__copy')).toBe(true);
    expect(buttons[0].textContent).toContain('复制给 Agent');

    let copied = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (s: string) => { copied = s; return Promise.resolve(); } },
    });
    buttons[0].click();
    expect(copied).toContain('报错类别：节点执行失败');
    expect(copied).toContain('报错位置：节点执行（执行器返回错误）');
    expect(copied).toContain('Unable to open file "E:/weixin/1.fbx"');
    expect(copied).toContain('节点标识：err-1');
  });

  it('全局黑屏红字恢复面板与节点错误视图同构：一枚三角、定位字段、具体信息、一键复制给 Agent', () => {
    const html = read('src/index.html');
    const js = html.slice(html.indexOf('function fatalReportText('), html.indexOf('window.__openaziyaFatal__ = function'));
    expect(js).toContain("className = 'an-node-error'");
    expect(js).toContain("an-node-error__kind");
    expect(js).toContain("an-node-error__meta-row");
    expect(js).toContain("an-node-error__message");
    expect(js).toContain("an-node-error__copy");
    expect(js).toContain('复制给 Agent');
    expect(js).toContain('【Aziya 报错诊断】');
    // 每个失败入口都写明具体报错位置，不再只给一句笼统提示
    expect(html).toContain('模块脚本加载');
    expect(html).toContain('未处理的 Promise 拒绝');
    expect(html).toContain('主视图空白巡检');
    expect(html).toContain('后端就绪等待');
    // 恢复面板样式内联在 head，模块脚本未加载时也能保持同一套错误视图
    const headStyle = html.slice(0, html.indexOf('</style>'));
    expect(headStyle).toContain('.an-node-error');
    // 面板在 .node-editor-shell 之外，必须自带壳错误色令牌，避免三角变黑
    expect(headStyle).toMatch(/\[data-oa-fatal\]\s*\{[^}]*--an-error-badge:\s*#e75d63/);
  });

  it('节点定义加载失败屏与全局错误边界都走统一错误视图并给出原始具体信息', () => {
    const shell = read('src/ui-NodeEditorShell.vue');
    expect(shell).toContain('NodeErrorView');
    expect(shell).toContain('loadErrorRaw');
    expect(shell).toContain('节点定义加载（loadAndRegisterAll / /object_info）');
    expect(read('src/node-error-view.ts')).toContain('an-node-error__copy');

    const boundary = read('src/ui-ErrorBoundary.vue');
    expect(boundary).toContain('NodeErrorView');
    expect(boundary).toContain('主视图渲染边界');
    expect(boundary).toContain('重试');
    const content = read('src/node-content.ts');
    expect(content).toContain('buildNodeErrorElement');
    expect(read('src/ui-NodeEditorShell.vue')).toContain('NodeErrorView');
  });

  it('统一错误视图样式对全局与节点三处宿主同时生效', () => {
    const css = read('src/node-alpha-node-layout-fix.css');
    expect(css).toMatch(/\.an-node-error\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(/\.an-node-error__copy\s*\{/);
    expect(css).toMatch(/\.an-error-tri\s*\{/);
  });
});
