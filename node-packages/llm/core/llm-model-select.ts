// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// ui/controls/model-select.ts — 可编辑的 provider / 模型下拉（从 widgets.ts 搬来，一字未改）
// ============================================================================
// 与 select.ts 的分工：这一型是"值可以不在名单里"（自由输入），那一型是"值必须来自名单"。
// 弹层 markup 不自己写，走 select-menu.ts 那一份。
import { defineComponent, h, ref, computed, onBeforeUnmount, onMounted, nextTick, Teleport } from 'vue'
import { getHttpBase } from '../../../src/core-connection-config.ts'
import { providerModelsOf, providerScopeOf, scopeTabsOf } from './llm-provider-models.ts'
import { fetchLlmModelChoices } from './llm-model-choices.ts'
import { skillOptions } from '../../skill/core/skill-choices.ts'
import { menuAnchorStyle } from '../../../src/ui-menu-anchor.ts'
import { selectMenuChildren, MENU_FILTER_MIN, MENU_SEARCH_H } from '../../../src/node-select-menu.ts'
const REST_BASE = (typeof process !== 'undefined' && process.env && process.env.ALPHA_REST_BASE) || getHttpBase();
let _providerModelsCache = null;
let _providerModelsAt = 0;
let _providerIdsCache = null;
let _providerIdsAt = 0;
async function fetchProviderOptions(mode = 'model') {
  // ：同一件下拉多两种「来源」—— 本机 models/LLM 的主模型档 / 视觉投影档。
  // 走 lib/llm-model-choices 那一份（三处消费口共读），判据不在这里重写。
  if (mode === 'llm-model' || mode === 'llm-mmproj') {
    const c = await fetchLlmModelChoices();
    return (mode === 'llm-model' ? c.main : c.mmproj).map((id) => ({ id, name: id }));
  }
  // 技能加载器那一格（）：候选 = **应用自己的技能库**（GET /api/skills），判据住 lib/skill-choices 一处。
  // 为什么复用这一件而不是再造一个下拉：这一格要的正是「真清单 + 可搜 + 够不着就上翻」，
  // 而 数出来全仓已经有五件各写一遍的模型下拉 —— 第六件从这里长出来最省事，也最坏。
  if (mode === 'skill') return await skillOptions();
  const now = Date.now();
  if (mode === 'model' && _providerModelsCache && now - _providerModelsAt < 60000) return _providerModelsCache;
  if (mode === 'provider' && _providerIdsCache && now - _providerIdsAt < 60000) return _providerIdsCache;
  try {
    const resp = await fetch(`${REST_BASE}/api/providers/summary`);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const j = await resp.json();
    const providers = (j && j.providers) || {};
    if (mode === 'provider') {
      // nodes-45: 返回 provider ID 列表 (去重排序), 用于显式选 provider
      // 2026-09-14 清理: 不再强塞 'demo' 假 provider（用户口径「不能再有演示模式的东西」）
      const ids = Object.keys(providers).sort();
      _providerIdsCache = ids;
      _providerIdsAt = now;
      return _providerIdsCache;
    }
    // model 模式: 每位的清单走单点 providerModelsOf（models ∪ custom_models 去重、扣掉永久隐藏的），
    // 且禁用的那位整组不进 —— 与此前此处自己那份「两个数组平摊 + 再补一个 'gpt-4o'」的区别是：
    // 那份补的名字是手抄演示名，用户在设置里删什么都删不掉它（）。
    // ★ 2026-10-20 用户裁定「所有模型统一一个下拉、里面有分类」：不再平摊成扁平 Set——
    //   每位提供方一组（group = 「内置 · 显示名」/「在线 · 显示名」），select-menu 的分组标题渲染照
    //   `it.group` 变化插行（settings 页/输入栏 pill/助手卡同款口径 modelGroupsFromSummary，
    //   scope 判据单点在 providerScopeOf：应用自带的 llama.cpp = 内置，其余（含本机回环上的
    //   Ollama/LocalEngine/vLLM）= 在线 —— 2026-10-27 用户重划）。
    const groups = [];
    const seen = new Set();
    for (const [pid, p] of Object.entries(providers)) {
      if (!p || p.enabled === false) continue;
      const ms = providerModelsOf(p);
      if (!ms.length) continue;
      // 档位判据单点在 providerScopeOf（2026-10-27 重划：内置 = 应用自带那台运行时，其余全在线）。
      // 这里不再自己写一份「pid === 'ollama'」——那正是旧划法留下第二份判据的地方。
      const scope = providerScopeOf(p) === 'local' ? '内置' : '在线';
      const groupName = scope + ' · ' + String(p.display_name || pid);
      for (const m of ms) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        groups.push({ id: m.id, name: m.name || m.id, group: groupName });
      }
    }
    // ★ 本地 GGUF 档并进同一下拉（2026-10-20 用户裁定「本地在线统一一个下拉」）：
    //   models/LLM 主模型档 + serve 中的模型 —— 判据走 lib/llm-model-choices 那一份单点
    //   （与「主模型/mmproj」两格同源），这里不重写目录扫描。已在 providers 里的名字去重跳过。
    try {
      const c = await fetchLlmModelChoices();
      const gg = (c.main || [])
        .filter((id) => id && !seen.has(id))
        .map((id) => ({ id, name: id, group: '内置 · GGUF (llama-server)' }));
      groups.push(...gg);
    } catch { /* 拉不到就不出现这一组，不伪造 */ }
    groups.sort((a, b) => (a.group === b.group ? a.id.localeCompare(b.id) : (a.group < b.group ? -1 : 1)));
    _providerModelsCache = groups.filter((g) => g.id);
    _providerModelsAt = now;
    return _providerModelsCache;
  } catch {
    // 2026-09-14 清理: 拉取失败不再回填假 provider 列表（['demo','ollama','openai']）——
    // 诚实返回「当前已知的 provider」（可能为空），由上层显示空态，禁止伪造可用项。
    if (mode === 'provider') {
      _providerIdsCache = _providerIdsCache || [];
      return _providerIdsCache;
    }
    _providerModelsCache = _providerModelsCache || [];
    return _providerModelsCache;
  }
}

// ─── ProviderModelSelect: 可编辑模型下拉 (运行时拉 providers 候选 + 真下拉 + 自定义) ──
// ui 九轮 (2026-09-15 用户「下拉菜单不可用」): 原实现用 input+datalist —— datalist 仅在
// 输入时给浏览器建议, 点击不弹出完整候选 (Electron/部分环境更弱) = 用户观感「不可用」。
// 现改为自定义浮层下拉: 点击/聚焦展开完整候选, 输入即过滤, 任意文本可自定义。
export const ProviderModelSelect = defineComponent({
  name: 'ProviderModelSelect',
  props: {
    modelValue: { type: [String, Number], default: '' },
    disabled: { type: Boolean, default: false },
    // nodes-45: 'model' 拉模型列表, 'provider' 拉 provider ID 列表
    mode: { type: String, default: 'model' },
    // 宿主自带候选 (如设置页口径「先选服务、模型随服务收敛」) → 跳过内部全量拉取。
    // 元素可为字符串, 或 { id, name } —— name 只用于展示, 写回恒为 id。
    options: { type: Array, default: null },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const fetched = ref([]);
    const open = ref(false);
    const query = ref('');
    /** 弹层里那枚搜索行的内容。与 `query`（触发器里正在打的**值**）是两件事：
     *  触发器打字 = 写一个可能不在名单里的自定义值；搜索行 = 只挑要看哪些候选。
     *  上一笔我把这两个合成一个，理由是"同一动作两个入口"—— 那句错了，用户 2026-10-18
     *  指着这一屏问「你是不是漏这个」：它们本来就不是同一动作，参照物那形弹层顶上就是有搜索行。 */
    const filter = ref('');
    const cursor = ref(0);
    const rootRef = ref(null);
    const candId = (o) => (o && typeof o === 'object' ? String(o.id ?? o.name ?? '') : String(o));
    const candLabel = (o) => (o && typeof o === 'object' ? String(o.name || o.id || '') : String(o));
    // 传了 options (即便还是空数组=宿主加载中) 就以宿主为准, 不再叠一份内部全量候选
    const usesExternal = () => Array.isArray(props.options);
    const mode_uses_groups = computed(() => props.mode === 'model');
    onMounted(async () => { if (!usesExternal()) fetched.value = await fetchProviderOptions(props.mode); });
    const candidates = computed(() => {
      const list = usesExternal() ? props.options : fetched.value;
      return Array.isArray(list) ? list : [];
    });
    const filterable = computed(() => candidates.value.length >= MENU_FILTER_MIN);
    // ★ 2026-10-20 用户裁定「头部 tab 标签切换更容易找」：候选带 group（在线·X/本地·X）时，
    //   弹层顶上一排 tab（全部/在线/本地）先切档位，再走搜索过滤。无分组的候选（技能/纯清单）不出现 tab。
    const activeTab = ref('');
    const hasTabs = computed(() => mode_uses_groups.value && candidates.value.some((o) => o && typeof o === 'object' && o.group));
    const tabFiltered = computed(() => {
      if (!activeTab.value) return candidates.value;
      return candidates.value.filter((o) => o && typeof o === 'object' && String(o.group || '').startsWith(activeTab.value));
    });
    const filtered = computed(() => {
      const q = String(filter.value || query.value || '').trim().toLowerCase();
      const base = tabFiltered.value;
      return q
        ? base.filter((o) => candId(o).toLowerCase().includes(q) || candLabel(o).toLowerCase().includes(q))
        : base;
    });
    function onInput(e) {
      query.value = e.target.value;
      emit('update:modelValue', e.target.value);
      open.value = true;
      cursor.value = 0;
      nextTick(placeMenu); // 过滤后条数变了 → 高度与上翻判定要跟着重算
    }
    function onFilter(v) {
      filter.value = v;
      cursor.value = 0;
      nextTick(placeMenu);
    }
    function pick(o, e) {
      e.stopPropagation();
      emit('update:modelValue', candId(o));
      query.value = '';
      filter.value = '';
      open.value = false;
    }
    /** ↑/↓ 挪键盘光标、Enter 交回那一档、Esc 收 —— 与 AnSelect 同一套（参照物绑在它自己那枚搜索输入上） */
    function onSearchKeydown(e) {
      const n = filtered.value.length;
      if (e.key === 'Escape') { open.value = false; e.stopPropagation(); return; }
      if (!n) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        cursor.value = (cursor.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const it = filtered.value[cursor.value];
        if (it) pick(it, e);
      }
    }
    // ─── 浮层定位: Teleport 到 body + fixed ────────────────────────────────
    // 菜单原先 absolute 内嵌在触发器里 —— 应用态节点外壳 .alpha-node__app-shell 是
    // overflow:hidden 且只有几十 px 高, 候选列表被整条裁掉 (2026-09-24 网页端实测)。
    // 与 chat-input 模型菜单同一处置: 挂 body、按触发器视口矩形定位、下方放不下则上翻。
    // : 那段算式抽到 components/menu-anchor.ts 一处 —— AnSelect 现在也走它（两份各写
    // 一遍"够不够、朝上弹"，改一处漏一处就是有一颗下拉永远看不见候选）。
    const menuRef = ref(null);
    const menuStyle = ref({});
    function placeMenu() {
      const root = rootRef.value;
      if (!root || typeof window === 'undefined') return;
      // 搜索行的准入与 AnSelect 同一枚常量（>4 才给）—— 上一笔这里写死"这颗不给搜索行"，
      // 用户指着 LLM 调用那一屏问「你是不是漏这个」，那条例外收回了。
      menuStyle.value = menuAnchorStyle(
        root.getBoundingClientRect(), filtered.value.length,
        undefined, filterable.value ? MENU_SEARCH_H : 0);
    }
    function showMenu() {
      open.value = true;
      query.value = '';
      filter.value = '';
      cursor.value = Math.max(0, candidates.value.findIndex((o) => candId(o) === String(props.modelValue ?? '')));
      placeMenu();
    }
    function onDocClick(e) {
      if (!open.value) return;
      const t = e.target;
      // 菜单已 Teleport 出 rootRef 子树 —— 不一起放行就是「点选项先被关掉」
      if (rootRef.value && rootRef.value.contains(t)) return;
      if (menuRef.value && menuRef.value.contains(t)) return;
      open.value = false;
    }
    // 画布平移/缩放与滚动会让 fixed 浮层脱离触发器 → 直接收起来。
    // ⚠ 但**候选列表自己那一滚不算**：`scroll` 不冒泡却会被 capture 收到窗口，
    //   而列表本身就是 `overflow-y:auto`（2026-10-09 实测 59 条 = 内容 1681px / 容器 818px，
    //   不滚就够不到后半截）—— 于是「一滚菜单就没」，用户看到的就是「这个下拉选不了」。
    //   这条只存在于本组件：`AnSelect` 没挂窗口 scroll（它压根不响应视口变化），
    //   所以「两处同一判据」这句话我这次不写 —— 写了就是下一条假注释。
    function onViewportChange(e?: Event) {
      const m = menuRef.value;
      // `resize` 的 target 是 window 而**不是 Node** —— 直接把它塞进 `m.contains()` 会抛
      // TypeError（WebIDL 只收 Node），那一抛就把「该收的时候不收」变成「什么都不收」：
      // 上一版就撞在这条上，对照用例（窗口 resize 仍须收起）当场红。
      const t = e && e.target instanceof Node ? e.target as Node : null;
      if (m && t && (t === m || m.contains(t))) return; // 列表内部滚动：菜单留着，让人滚到想选的那条
      open.value = false;
    }
    document.addEventListener('click', onDocClick, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    onBeforeUnmount(() => {
      document.removeEventListener('click', onDocClick, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    });
    return () => {
      const items = filtered.value;
      return h('div', { class: 'alpha-widget alpha-widget--combo-custom', ref: rootRef }, [
        h('div', { class: 'provider-model-select__row' }, [
          h('input', {
            class: 'alpha-widget alpha-widget--text',
            type: 'text',
            value: props.modelValue == null ? '' : String(props.modelValue),
            disabled: props.disabled,
            placeholder: props.mode === 'provider' ? '选择或输入服务' : '选择或输入模型',
            onMousedown: (e) => e.stopPropagation(),
            onClick: (e) => { e.stopPropagation(); if (!props.disabled && !open.value) showMenu(); },
            onFocus: () => { if (!props.disabled && !open.value) showMenu(); },
            onInput,
          }),
          // 箭头换成与 AnSelect 同一枚 13px SVG（原来那枚是 9px 的文字 `▾`，
          // 用户 2026-10-18 指着 LLM 调用那一屏看到的"框子右边一个小点"就是它）。
          h('svg', {
            class: 'provider-model-select__chevron',
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': 2,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'aria-hidden': 'true',
            title: '展开候选',
            onMousedown: (e) => e.stopPropagation(),
            onClick: (e) => { e.stopPropagation(); if (props.disabled) return; if (open.value) open.value = false; else showMenu(); },
          }, [h('path', { d: 'M6 9l6 6 6-6' })]),
        ]),
        (() => {
          if (!(open.value && !props.disabled)) return null;
          const menuChildren = selectMenuChildren({
            host: 'provider-model-select',
            // ★ 头部 tab 切换（2026-10-20 用户裁定：tab 比滚动找分组更快）——
            //   渲染收敛进 select-menu 的 tabs 参数（一处实现，AnSelect 家族共用）；
            //   仅在有分组候选时给（provider/model 模式）；三档：全部/在线/本地。
            tabs: hasTabs.value
              ? {
                  // 档位推导单点在 lib/provider-models.scopeTabsOf（内置仅在该组存在时出现）
                  items: scopeTabsOf(candidates.value),
                  active: activeTab.value,
                  onTab: (k) => { activeTab.value = k; cursor.value = 0; nextTick(placeMenu); },
                }
              : undefined,
            // 搜索行与 AnSelect 同一枚准入常量（候选 > 4 才给）。
            // 它筛的是"要看哪些候选"，触发器那枚输入写的是"值本身（可以是名单外的自定义值）"——
            // 两件事，不是同一动作两个入口（上一笔我把它们合成一件，用户当场指出漏了这一屏）。
            filterable: filterable.value,
            query: filter.value,
            onQuery: onFilter,
            onKeydown: onSearchKeydown,
            placeholder: props.mode === 'provider' ? '搜索服务…' : '搜索模型…',
            items: filtered.value.map((o, i) => ({
              key: candId(o),
              label: candLabel(o),
              group: (o && typeof o === 'object' && o.group) ? String(o.group) : undefined,
              active: candId(o) === String(props.modelValue ?? ''),
              cursor: i === cursor.value,
            })),
            onPick: (key, e) => {
              const hit = filtered.value.find((o) => candId(o) === key);
              if (hit) pick(hit, e);
            },
            // 空候选必须是不可点的提示 —— 原实现把它塞进 items, 点一下即把
            // 「(无候选, 可直接输入自定义值)」写进 modelValue。
            emptyText: '(无候选, 可直接输入自定义值)',
          });
          return h(Teleport, { to: 'body' }, [
            h('div', {
              class: 'provider-model-select__menu alpha-select-pop',
              ref: menuRef,
              style: menuStyle.value,
              onMousedown: (e) => e.stopPropagation(),
            }, menuChildren),
          ]);
        })(),
      ]);
    };
  },
});

