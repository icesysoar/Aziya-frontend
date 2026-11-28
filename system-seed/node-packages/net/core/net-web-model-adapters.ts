/**
 * web-model-adapters.ts — 网页 AI 的页面适配表 + 注入脚本（单一定义处）
 * ============================================================================
 * 谁在用：内置 AI 浏览器的 webview（ShellBrowserView）与后端 web-model bridge。
 * 参考 \\<host>\<share>\ai-group-chat\content.js 的适配器，改成「同一份表 + 通用实现」：
 *   · 平台元数据（域名 / 输入框 / 发送钮 / 回复节点 / 停止钮）只在这里写一遍；
 *   · 注入脚本由这张表现场生成，页面里只保留一个 `window.__aziyaWebModel` 门面
 *     （detect / send / read），宿主用 executeJavaScript 调它，不往页面里塞 React 逻辑。
 * 只认「已经打开、已经登录」的网页模型；没有输入框（登录页）就如实报 ok:false，不猜。
 */

export interface WebModelPlatform {
  id: string
  label: string
  icon: string
  domains: string[]
  /** 页面里可能出现的输入框（textarea / contentEditable） */
  inputs: string[]
  /** 发送按钮（找不到就回退 Enter 键序列） */
  send: string[]
  /** 最新回复所在的节点（取最后一个） */
  responses: string[]
  /** 消息条数（优先用；没有就退回 responses 的条数） */
  count?: string[]
  /** 生成中会出现的东西（停止按钮等） */
  stop?: string[]
}

export const WEB_MODEL_PLATFORMS: WebModelPlatform[] = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    icon: '🧠',
    domains: ['chatgpt.com', 'chat.openai.com'],
    inputs: ['#prompt-textarea', 'textarea[data-id="root"]', 'textarea'],
    send: ['[data-testid="send-button"]', 'button[aria-label*="Send"]', 'button[aria-label*="发送"]'],
    responses: ['[data-message-author-role="assistant"]', 'article'],
    stop: ['[data-testid="stop-button"]', 'button[aria-label*="Stop"]'],
  },
  {
    id: 'claude',
    label: 'Claude',
    icon: '🟣',
    domains: ['claude.ai'],
    inputs: ['.ProseMirror[contenteditable="true"]', '[contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="Send"]', 'button[aria-label*="发送"]'],
    responses: ['[data-testid*="message"] .prose', '.font-claude-message', '.prose'],
    stop: ['button[aria-label*="Stop"]', 'button[aria-label*="停止"]'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    icon: '🟢',
    domains: ['chat.deepseek.com'],
    inputs: ['#chat-input', 'textarea', '[contenteditable="true"]'],
    send: ['[data-testid="send-button"]', 'div[role="button"][aria-label*="Send"]', 'div[role="button"][aria-label*="发送"]'],
    responses: ['.ds-markdown', '[data-role="assistant"]'],
    count: ['.ds-message', '.ds-markdown'],
    stop: ['[class*="stop"]', '[aria-label*="停止"]', '[aria-label*="Stop"]'],
  },
  {
    id: 'kimi',
    label: 'Kimi',
    icon: '🌙',
    domains: ['kimi.moonshot.cn', 'kimi.com'],
    inputs: ['#chat-input', 'textarea.chat-input', 'textarea', '.chat-input-editor', '[contenteditable="true"]'],
    send: ['[data-testid="send-button"]', '.send-button:not(.disabled)'],
    responses: ['.markdown-body', '.markdown', '.segment-content'],
    count: ['.segment-content', '.chat-item'],
    stop: ['[class*="stop"]', '[aria-label*="Stop"]', '[aria-label*="停止"]'],
  },
  {
    id: 'doubao',
    label: '豆包',
    icon: '🫘',
    domains: ['doubao.com', 'www.doubao.com'],
    // 2026-10-26 实页对过：输入框换成了 tiptap（contenteditable），发送钮只在有字时挂载；
    // 助手气泡的可靠锚点是 [class*=blockLayout] 里的 .md-box-root —— 用户气泡没有 blockLayout 祖先，
    // 直接取 .md-box-root 会把刚发出去的话当成回复。
    inputs: ['.tiptap.ProseMirror', 'textarea.semi-input-textarea', 'textarea', '[contenteditable="true"]'],
    send: ['.send-btn-wrapper button', 'button[class*="send-msg-btn"]'],
    responses: ['[class*="blockLayout"] .md-box-root', '[class*="blockLayout"]'],
    count: ['[class*="blockLayout"]'],
    stop: ['[class*="stop"]', '[aria-label*="停止"]', '[aria-label*="Stop"]'],
  },
  {
    id: 'tongyi',
    label: '通义千问',
    icon: '☁️',
    domains: ['tongyi.aliyun.com', 'qianwen.aliyun.com', 'qianwen.com'],
    inputs: ['textarea.message-input-textarea', 'textarea', '[contenteditable="true"]'],
    send: ['button[aria-label*="发送"]', 'button[class*="send"]'],
    responses: ['.markdown', '[class*="answer"]'],
    stop: ['[data-testid="stop-button"]', 'button[aria-label*="Stop"]', 'button[aria-label*="停止"]'],
  },
  {
    id: 'yiyan',
    label: '文心一言',
    icon: '🧩',
    domains: ['yiyan.baidu.com', 'chat.baidu.com'],
    inputs: ['#dialogue-input', 'textarea', '[contenteditable="true"]'],
    send: ['button[aria-label*="发送"]', 'button[class*="send"]'],
    responses: ['[class*="answerBox__"]', '[class*="answer"]'],
    stop: ['[class*="thinking"]', '[class*="stop"]'],
  },
  {
    id: 'gemini',
    label: 'Gemini',
    icon: '✨',
    domains: ['gemini.google.com'],
    inputs: ['rich-textarea [contenteditable="true"]', 'textarea'],
    send: ['button[aria-label*="Send"]', 'button.send-button'],
    responses: ['model-response', 'message-content .markdown'],
    stop: ['button[aria-label*="Stop"]'],
  },
  {
    id: 'lab',
    label: '本地测试页',
    icon: '🧪',
    // 识别靠页面 meta（<meta name="aziya-web-model" content="lab">），不靠域名
    domains: [],
    inputs: ['#wm-input'],
    send: ['#wm-send'],
    responses: ['#wm-log .wm-assistant'],
    count: ['#wm-log .wm-msg'],
    stop: ['#wm-stop'],
  },
]

export function webModelPlatform(id: string): WebModelPlatform | null {
  return WEB_MODEL_PLATFORMS.find((p) => p.id === id) || null
}

/**
 * 注入到 webview 的脚本：装一个门面，返回 detect() 的结果。
 * 重复注入无副作用（已装过就直接报当前页面的检测结果）。
 */
export const WEB_MODEL_PAGE_SCRIPT = `(() => {
  const PROFILES = ${JSON.stringify(WEB_MODEL_PLATFORMS)};
  /**
   * DOM 探测这一族调用（querySelector / focus / execCommand / InputEvent）在目标页面里本来就会抛
   * （选择器写错、webview 太老、文档没焦点）。抛了就跳这一条是对的，**但不许无声**：
   * 选择器打错字时，界面表现是「满屏 null / 插不进字」，没有一行日志就只能靠猜。
   * 这一句把失败的名字与原因留在 webview 控制台里。
   * ⚠ 本段在**注入页面的脚本字符串**里（不是模块代码）⇒ 只能用字符串拼接，别写模板字符串。
   */
  const noteDomProbeFailure = (what, e) => { console.warn('[web-model-adapters] ' + what + ' 失败：' + ((e && e.message) || String(e))) };
  const first = (sels) => {
    for (const s of (sels || [])) { try { const el = document.querySelector(s); if (el) return el } catch (e) { noteDomProbeFailure('querySelector(' + s + ')', e) } }
    return null;
  };
  const last = (sels) => {
    for (const s of (sels || [])) { try { const list = document.querySelectorAll(s); if (list.length) return list[list.length - 1] } catch (e) { noteDomProbeFailure('querySelectorAll(' + s + ')', e) } }
    return null;
  };
  const count = (sels) => {
    for (const s of (sels || [])) { try { const n = document.querySelectorAll(s).length; if (n) return n } catch (e) { noteDomProbeFailure('querySelectorAll(' + s + ')', e) } }
    return 0;
  };
  const textOf = (el) => String((el && (el.innerText || el.textContent)) || '').replace(/\\u200b/g, '').trim();
  const profileOf = () => {
    const meta = document.querySelector('meta[name="aziya-web-model"]');
    const marker = meta && meta.getAttribute('content');
    if (marker) { const p = PROFILES.find((x) => x.id === marker); if (p) return p; }
    const host = location.hostname || '';
    return PROFILES.find((p) => (p.domains || []).some((d) => host === d || host.endsWith('.' + d))) || null;
  };
  const setValue = (el, text) => {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
      try { el.focus(); el.select && el.select(); } catch (e) { noteDomProbeFailure('focus/select', e) }
      if (setter) setter.call(el, text); else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el.isContentEditable) {
      el.focus();
      try { document.execCommand('selectAll', false, null); document.execCommand('insertText', false, text); } catch (e) { noteDomProbeFailure('execCommand(insertText)', e) }
      // 文档没焦点时 execCommand 会静默失效（豆包 webview 在后台实测：字没进 DOM，
      // 发送钮看着能点实则禁用）—— 插完当场核对，没插进去就补写并补事件。
      if (!textOf(el)) {
        el.textContent = String(text || '');
        try { el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: String(text || ''), bubbles: true, composed: true })) } catch (e) { noteDomProbeFailure('beforeinput 事件', e) }
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('compositionend', { bubbles: true }));
      return true;
    }
    return false;
  };
  const enter = (el) => {
    if (!el) return false;
    el.focus();
    // ProseMirror/tiptap 一类的编辑器（豆包新版输入框）在选区不在框内时会直接忽略 Enter，
    // 先把光标落到正文末尾再派发，否则合成按键等于没按。
    try {
      if (el.isContentEditable) {
        const sel = window.getSelection();
        const r = document.createRange();
        r.selectNodeContents(el); r.collapse(false);
        sel.removeAllRanges(); sel.addRange(r);
      }
    } catch (e) { noteDomProbeFailure('回车键派发', e) }
    const props = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
    ['keydown', 'keypress', 'keyup'].forEach((type) => el.dispatchEvent(new KeyboardEvent(type, props)));
    return true;
  };
  const detect = () => {
    const p = profileOf();
    if (!p) return { ok: false, platform: '', label: '', reason: 'not_supported' };
    const path = String(location.pathname || '').toLowerCase();
    if (path.includes('sign_in') || path.includes('sign-in') || path.includes('/login')) {
      return { ok: false, platform: p.id, label: p.label, icon: p.icon, url: location.href, reason: 'login_required' };
    }
    const input = first(p.inputs);
    return { ok: !!input, platform: p.id, label: p.label, icon: p.icon, url: location.href, reason: input ? '' : 'no_input' };
  };
  // fill / fire 拆成两步：长文本插进 React/ProseMirror 的输入框后，状态更新要一两拍才完成，
  // 同一拍里点发送会被当成「框里没字」吞掉（豆包实测：短话能发、群聊长提示词卡在框里）。
  // 宿主填完后隔几百毫秒再 fire，就能把这拍让出来。send 保留同步一体版给简单站点用。
  const fill = (text) => {
    const p = profileOf();
    if (!p) return { ok: false, error: 'not_supported' };
    const input = first(p.inputs);
    if (!input) return { ok: false, error: 'no_input' };
    if (!setValue(input, String(text || ''))) return { ok: false, error: 'no_set' };
    return { ok: true };
  };
  const fire = () => {
    const p = profileOf();
    if (!p) return { ok: false, error: 'not_supported' };
    const input = first(p.inputs);
    if (!input) return { ok: false, error: 'no_input' };
    const btn = first(p.send);
    let method = 'enter';
    if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') { btn.click(); method = 'button'; }
    else enter(input);
    // 刻意不同步核对输入框：发送生效后 DOM 清空要晚一两拍（豆包实测），
    // 在这里读到「还剩字」就补发会连发两条。核对交给宿主的 pending()，隔一拍再看。
    return { ok: true, method: method };
  };
  const pending = () => {
    const p = profileOf();
    if (!p) return { ok: false, left: '' };
    const input = first(p.inputs);
    return { ok: true, left: input ? textOf(input).slice(0, 40) : '' };
  };
  const send = (text) => {
    const p = profileOf();
    if (!p) return { ok: false, error: 'not_supported' };
    const before = count(p.count) || count(p.responses);
    const prev = last(p.responses);
    const beforeText = prev ? textOf(prev) : '';
    const f = fill(text);
    if (!f.ok) return f;
    const r = fire();
    if (!r.ok) return r;
    return { ok: true, count: before, beforeText: beforeText, method: r.method };
  };
  const read = () => {
    const p = profileOf();
    if (!p) return { ok: false, text: '', count: 0, streaming: false };
    const el = last(p.responses);
    return {
      ok: true,
      text: el ? textOf(el) : '',
      count: count(p.count) || count(p.responses),
      streaming: !!(p.stop && first(p.stop)),
    };
  };
  window.__aziyaWebModel = { version: 3, detect: detect, send: send, read: read, fill: fill, fire: fire, pending: pending };
  return detect();
})()`
