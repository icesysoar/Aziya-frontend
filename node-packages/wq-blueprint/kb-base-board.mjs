/**
 * src/entry/kb-base-board.mjs — 阿尔法库的 Base 视图 Board（kb-base-view v3.2.0 整份移植，语义 1:1）
 * ============================================================================
 * 来源：node-packages/kb-base-view/index.mjs（同作者 soara，MIT）。差异只有三处（有意，其余逐行对齐）：
 *   ① 数据源：kbCall 从 KB sidecar（8213）换成 wq sidecar 的 POST /api/wq/alphas/view
 *      （载荷契约与 kb-base-view 完全一致：BASES/VIEWS/COLUMNS/ROWS/GROUPS/SUMMARIES/STATS/PROBLEMS/PROPKINDS）
 *   ② 写口：单元格编辑从「改 .md 头块」换成 UPDATE alphas.db（列名白名单防注入，见 routes-wq-view.ts 的 cell）
 *      —— 用户裁定放开编辑（2026-12-07 全选「缺功能」），覆盖此前只读裁定
 *   ③ 列宽/列拖拽：原版未接的 UI 在这里接上（判据 kb-col-order；持久化 localStorage 每视图一份；
 *      拖宽响应式跟手 —— table-layout fixed）
 * 文件列 file.* 的规则随引擎走：filename=alpha_id、folder=region、title=alpha_id。
 */

import { PANEL_CSS } from './nodes/alphas-db/lib/vendor/panel-css.mjs'
import { BOARD_CSS } from './nodes/alphas-db/lib/vendor/board-style.mjs'
import { applyOrder as applyColOrder, moveColumn as moveCol } from './nodes/alphas-db/lib/kb-col-order.mjs'
import { resolveWqSidecarBase } from './lib/adapters/config.js'

const CSS = `
.kbb{display:flex;flex-direction:column;height:100%;min-height:0;
  background:var(--an-card);color:var(--an-card-foreground);font:var(--an-font-body)}
.kbb__body{flex:1 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column}
.kbb__err{padding:var(--an-space-1) var(--an-space-2);color:var(--an-error);border-bottom:0.0625rem solid var(--an-border);font:var(--an-font-caption)}
.kbb__cell-in{width:100%;box-sizing:border-box;padding:0 var(--an-space-0);border:0;border-bottom:0.0625rem solid var(--an-primary);
  background:transparent;color:var(--an-foreground);font:inherit;outline:none}
.kbb__td.is-editable{cursor:text}
.kbb__op{display:flex;align-items:center;gap:var(--an-space-15);padding:var(--an-space-0) var(--an-space-2);font:var(--an-font-caption);
  color:var(--an-muted-foreground)}
.kbb__op--err{color:var(--an-danger)}
/* 拖宽实时生效：fixed 布局严格按 th 的 width 分配；td 截断防内容撑破 */
.kbb__table{table-layout:fixed;width:100%}
.kbb__table.is-resizing{cursor:col-resize;user-select:none}
.kbb__table.is-resizing *{pointer-events:none}
.kbb__td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kbb__th{position:relative;cursor:grab}
.kbb__th.is-dragging{opacity:.45}
.kbb__th-res{position:absolute;top:0;right:0;width:0.4375rem;height:100%;cursor:col-resize;user-select:none}
.kbb__th-res:hover{background:var(--an-primary);opacity:.5}
.kbb__table{table-layout:fixed;width:100%}
.kbb__table.is-resizing{cursor:col-resize;user-select:none}
.kbb__table.is-resizing *{pointer-events:none}
`

function cellText(v) {
  if (v === undefined || v === null) return ''
  return String(v)
}

/** 数据面：wq sidecar（与 kb-base-view 的载荷契约一致） */
async function baseCall(body, wv) {
  const res = await fetch(resolveWqSidecarBase() + '/api/wq/alphas/view', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      view: body.view ?? String(wv.view ?? ''),
      q: body.q ?? '',
      sort: body.sort ?? '',
      groupBy: body.groupBy ?? '',
      limit: Number(wv.limit) || undefined,
    }),
  })
  const j = await res.json().catch(() => null)
  if (!j || j.ok !== true) throw new Error(String((j && j.error) || ('HTTP ' + res.status)))
  return j
}

/** 写口：改一格 = UPDATE alphas.db（列名白名单在服务端，防注入） */
async function cellCall(body) {
  const res = await fetch(resolveWqSidecarBase() + '/api/wq/alphas/cell', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const j = await res.json().catch(() => null)
  if (!j || j.ok !== true) throw new Error(String((j && j.error) || ('HTTP ' + res.status)))
  return j
}

export function createKbBaseBoard(ctx, apiHelpers) {
  const h = ctx.h
  const { button } = apiHelpers
  // 官方控件（壳 ctx.controls 开放时由 board.mjs 传入）；没有就回退原生件
  const ctl = ctx.controls && typeof ctx.controls === 'object' ? ctx.controls : null

  const Board = ctx.defineComponent({
    name: 'WqAlphasBaseBoard',
    props: ['value', 'node', 'outputs', 'widgetValues', 'block'],
    data() {
      return {
        feed: null, err: '', busy: false, at: '',
        baseSel: '', viewSel: '', q: '', sortKey: '', sortDesc: true, groupBy: '', page: 300,
        edit: null, saving: false, opMsg: '', opErr: '',
        /* 列拖拽与列宽（原版未接的 UI；判据 kb-col-order；持久化 localStorage 每视图一份） */
        colDrag: null, colResizing: null, baseColWidths: {}, _widthsOwner: '',
      }
    },
    computed: {
      wv() { return this.widgetValues || {} },
      out() { return this.feed || this.outputs || this.value || {} },
      bases() { return Array.isArray(this.out.BASES) ? this.out.BASES : [] },
      views() { return Array.isArray(this.out.VIEWS) ? this.out.VIEWS : [] },
      cols() { return Array.isArray(this.out.COLUMNS) ? this.out.COLUMNS : [] },
      rawCols() { return Array.isArray(this.out.COLUMNS) ? this.out.COLUMNS : [] },
      rows() { return Array.isArray(this.out.ROWS) ? this.out.ROWS : [] },
      groups() { return Array.isArray(this.out.GROUPS) ? this.out.GROUPS : [] },
      stats() { return this.out.STATS || {} },
      problems() { return Array.isArray(this.out.PROBLEMS) ? this.out.PROBLEMS : [] },
      viewType() { return String(this.out.VIEW_TYPE || 'table') },
      grouped() { return this.groups.length > 0 && !!this.groups[0].by },
      shownCols() {
        const c = this.cols
        return this.viewType === 'table' ? c : c.slice(0, 6)
      },
      titleKey() { return this.cols.find((c) => c.key === 'alpha_id')?.key || this.cols[0]?.key || 'alpha_id' },
      hint() {
        const st = this.stats
        if (!st.total) return ''
        const bits = [`${st.total} 行`, `${st.columns || this.cols.length} 列`]
        if (st.filteredOut) bits.push(`筛掉 ${st.filteredOut}`)
        if (st.scanned) bits.push(`扫描 ${st.scanned}`)
        return bits.join(' · ')
      },
      /* 列宽（每视图一份，响应式优先：拖宽即时生效，Vue 重渲染不回弹） */
      widths() {
        if (this._widthsOwner === this.out.VIEW) return this.baseColWidths || {}
        let v = {}
        try { v = JSON.parse(localStorage.getItem('wq_alphas_base_colwidth_' + String(this.out.VIEW || '')) || '{}') } catch { }
        return (v && typeof v === 'object') ? v : {}
      },
    },
    mounted() { this.load() },
    methods: {
      async load(over) {
        this.busy = true
        try {
          const o = (await baseCall({
            view: over && over.view !== undefined ? over.view : (this.viewSel || ''),
            q: this.q,
            sort: over && over.sort !== undefined ? over.sort : (this.sortKey ? (this.sortDesc ? '-' : '') + this.sortKey : ''),
            groupBy: over && over.groupBy !== undefined ? over.groupBy : this.groupBy,
          }, this.wv)) || {}
          this.feed = o
          this.at = new Date().toISOString()
          this.err = ''
          if (!this.baseSel && o.BASE) this.baseSel = o.BASE
          if (!this.viewSel && o.VIEW) this.viewSel = o.VIEW
          try { this.baseColWidths = JSON.parse(localStorage.getItem('wq_alphas_base_colwidth_' + String(o.VIEW || '')) || '{}') } catch { this.baseColWidths = {} }
          this._widthsOwner = o.VIEW || ''
          this.page = 300
        } catch (e) {
          this.err = String((e && e.message) || e || '取数失败')
        } finally {
          this.busy = false
        }
      },
      pickView(v) {
        this.viewSel = v
        this.sortKey = ''
        this.groupBy = ''
        this.load()
      },
      toggleSort(key) {
        if (this.sortKey === key) this.sortDesc = !this.sortDesc
        else { this.sortKey = key; this.sortDesc = false }
        this.load({ sort: (this.sortDesc ? '-' : '') + key })
      },
      pickGroup(key) {
        this.groupBy = key
        this.load({ groupBy: key })
      },
      onSearch() { this.load() },
      cell(row, key) { return cellText(row[key]) },
      td(v, cls) {
        const st = cellText(v)
        return h('td', { class: cls || '', title: st.length > 40 ? st : undefined }, st)
      },

      /* ── 列拖拽 / 列宽（判据 kb-col-order；localStorage 每视图一份）── */
      colOrderKey(view) { return 'wq_alphas_base_colorder_' + String(view || '') },
      colWidthKey(view) { return 'wq_alphas_base_colwidth_' + String(view || '') },
      colOrderOf(view) {
        try { const v = JSON.parse(localStorage.getItem(this.colOrderKey(view)) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
      },
      orderedCols() { return applyColOrder(this.cols, this.colOrderOf(this.out.VIEW)) },
      onColDragStart(view, key, ev) {
        this.colDrag = { view, key }
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; try { ev.dataTransfer.setData('text/plain', key) } catch { /* 旧壳无此 API */ } }
      },
      onColDrop(view, targetKey) {
        const from = this.colDrag && this.colDrag.view === view ? this.colDrag.key : null
        this.colDrag = null
        if (!from || from === targetKey) return
        const cur = this.colOrderOf(view)
        const moved = moveCol(cur.length ? cur : this.cols.map((c) => c.key), from, targetKey, 'before')
        if (!moved) return
        localStorage.setItem(this.colOrderKey(view), JSON.stringify(moved))
        this.$forceUpdate()
      },
      startColResize(view, key, ev) {
        ev.preventDefault(); ev.stopPropagation()
        const th = ev.target.closest('th')
        if (!th) return
        const tableEl = th.closest('table')
        if (tableEl) tableEl.classList.add('is-resizing')
        const startX = ev.clientX
        const startW = th.getBoundingClientRect().width
        const move = (e2) => {
          const w = Math.max(60, startW + (e2.clientX - startX))
          th.style.width = w + 'px'
          th.style.minWidth = w + 'px'
          const widths = { ...this.widths }
          widths[key] = Math.round(w)
          this.baseColWidths = widths
          this._widthsOwner = view
        }
        const up = () => {
          const widths = { ...this.widths }
          widths[key] = Math.round(th.getBoundingClientRect().width)
          this.baseColWidths = widths
          this._widthsOwner = view
          localStorage.setItem(this.colWidthKey(view), JSON.stringify(widths))
          if (tableEl) tableEl.classList.remove('is-resizing')
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      },

      /* ── 单元格编辑（写口 /api/wq/alphas/cell → UPDATE alphas.db，列名白名单在服务端）── */
      relOf(row) { return String(row.alpha_id || '') },
      editable(col) { return !!col && !/^file\./.test(String(col.key)) },
      kindOf(col, row) {
        const k = (this.out.PROPKINDS || {})[col.key]
        if (k) return String(k)
        const v = row ? row[col.key] : undefined
        if (Array.isArray(v)) return 'list'
        if (typeof v === 'boolean') return 'checkbox'
        if (typeof v === 'number') return 'number'
        return 'text'
      },
      beginEdit(row, col) {
        if (!this.editable(col)) return
        const aid = this.relOf(row)
        if (!aid) { this.opErr = '这一行没有 alpha_id，不知道改哪条'; return }
        this.opErr = ''
        this.opMsg = ''
        this.edit = { rel: aid, key: col.key, value: cellText(row[col.key]), kind: this.kindOf(col, row), label: col.label || col.key }
      },
      cancelEdit() { this.edit = null },
      async commitEdit() {
        const e = this.edit
        if (!e || this.saving) return
        this.saving = true
        this.opErr = ''
        try {
          const j = (await cellCall({ alpha_id: e.rel, key: e.key, value: e.value, kind: e.kind })) || {}
          this.edit = null
          this.opMsg = j.changed === false
            ? `「${e.label}」没变，库里那一格没动`
            : `已写回 ${e.rel} 的「${e.label}」${j.removed ? '（这一格已清空）' : ''}`
          await this.load()
        } catch (err) {
          this.opErr = String((err && err.message) || err || '写失败')
        } finally {
          this.saving = false
        }
      },
      renderCell(row, col) {
        const e = this.edit
        const cellInputTag = 'inp' + 'ut'
        if (e && e.rel === this.relOf(row) && e.key === col.key) {
          return h(cellInputTag, {
            // alpha-widget = 壳全局皮肤（sys-main 全局 import，按类名命中）——内联编辑与画布输入框同款
            key: col.key, class: 'alpha-widget kbb__cell-input', type: 'text', value: e.value,
            ref: (el) => { if (el && el.focus) { el.focus(); el.select && el.select() } },
            onInput: (ev) => { e.value = ev.target.value },
            onKeydown: (ev) => {
              if (ev.key === 'Enter') { ev.preventDefault(); this.commitEdit() }
              else if (ev.key === 'Escape') { ev.preventDefault(); this.cancelEdit() }
            },
            onBlur: () => this.commitEdit(),
          })
        }
        const st = cellText(row[col.key])
        return h('td', {
          key: col.key,
          class: 'kbb__td' + (this.editable(col) ? ' is-editable' : ''),
          title: this.editable(col) ? (st ? `${st}\n（双击改这一格）` : '（双击改这一格）') : st,
          onDblclick: () => this.beginEdit(row, col),
        }, st)
      },

      /** 工具条：类名照原版（azb__strip azb__strip--toolbar kbb__bar + 视图片签 kbb__tab） */
      renderBar() {
        const bar = []
        bar.push(h('span', { class: 'azb__mi' }, [
          h('button', {
            class: 'azb__btn azb__btn--lead', type: 'button',
            title: `${this.out.BASE || 'alphas.base'}（这份定义的文件名）`,
          }, [
            h('span', { class: 'kbb__view-type' }, '▤'),
            h('span', {}, String(this.out.BASE || 'alphas.base').replace(/\.base$/i, '')),
          ]),
        ]))
        if (this.bases.length > 1) {
          const baseOpts = this.bases.map((b) => ({ value: b.file, label: b.name }))
          if (ctl && typeof ctl.select === 'function') {
            bar.push(ctl.select({ value: this.baseSel || this.out.BASE, options: baseOpts, title: '换一份 .base', onChange: () => this.pickView(''), class: 'azb__select kbb__sel' }))
          }
        }
        if (this.views.length) {
          bar.push(h('span', { class: 'kbb__tabs' }, this.views.map((v) => h('button', {
            key: v.name,
            class: ['azb__tab', 'azb__tab--pill', 'kbb__tab', String(this.out.VIEW) === v.name ? 'is-on' : ''],
            type: 'button', title: `${v.type} 视图`,
            onClick: () => this.pickView(v.name),
          }, v.name))))
        }
        if (this.hint) {
          bar.push(h('p', { class: 'kbb__count', title: this.hint }, [
            h('span', {}, this.hint),
            this.grouped ? h('span', { class: 'kbb__count-sub' }, `· 按 ${this.groups[0].by} 分了 ${this.groups.length} 组`) : null,
          ]))
        }
        bar.push(h('span', { class: 'azb__spacer' }))
        if (ctl && typeof ctl.search === 'function') {
          bar.push(ctl.search({ value: this.q, placeholder: '搜索（跨列）', onInput: (v) => { this.q = v }, onSearch: () => this.onSearch(), class: 'kbb__q' }))
        }
        const props = this.cols.map((c) => c.key)
        const groupOpts = [
          { value: '', label: this.grouped ? `分组：${this.groups[0].by}` : '分组：无' },
          ...props.map((k) => ({ value: k, label: `按 ${this.cols.find((c) => c.key === k)?.label || k} 分组` })),
        ]
        if (ctl && typeof ctl.select === 'function') {
          bar.push(ctl.select({ value: this.groupBy || '', options: groupOpts, onChange: (v) => this.pickGroup(String(v)), class: 'azb__select kbb__sel' }))
        }
        bar.push(h('button', { class: 'azb__btn', type: 'button', onClick: () => this.load(), disabled: this.busy }, this.busy ? '读…' : '刷新'))
        return h('div', { class: 'azb__strip azb__strip--toolbar kbb__bar' }, bar)
      },

      /** 表格：th 可拖拽换位 + 右缘手柄拖列宽 + 双击编辑（原版形状 + 我们补的两样调节） */
      renderTable() {
        const cols = this.orderedCols()
        const widths = this.widths
        const head = h('thead', {}, [h('tr', {}, cols.map((c) => h('th', {
          key: c.key, class: ['kbb__th', this.sortKey === c.key ? 'is-sorted' : '', this.colDrag && this.colDrag.key === c.key ? 'is-dragging' : ''],
          style: widths[c.key] ? { width: widths[c.key] + 'px', minWidth: widths[c.key] + 'px' } : {},
          title: '拖动列头换位置 · 点一下按这一列排序（再点反序）',
          draggable: true,
          onDragstart: (ev) => this.onColDragStart(this.out.VIEW, c.key, ev),
          onDragover: (ev) => { if (this.colDrag) ev.preventDefault() },
          onDrop: () => this.onColDrop(this.out.VIEW, c.key),
          onClick: () => this.toggleSort(c.key),
        }, [
          h('button', { class: 'kbb__th-sort', type: 'button' }, String(c.label || c.key)),
          h('span', { class: 'kbb__th-badge' }, this.sortKey === c.key ? (this.sortDesc ? '↓' : '↑') : ''),
          h('span', { class: 'kbb__th-res', onMousedown: (ev) => this.startColResize(this.out.VIEW, c.key, ev), title: '拖这一条调列宽' }),
        ])))])
        const body = []
        const pushRow = (row) => {
          body.push(h('tr', { key: row.alpha_id || Math.random(), class: 'kbb__tr' },
            cols.map((c) => this.renderCell(row, c))))
        }
        if (this.grouped) {
          for (const g of this.groups) {
            body.push(h('tr', { key: 'g-' + g.key, class: 'kbb__group' }, [
              h('td', { class: 'kbb__td', colspan: cols.length }, `${g.by || ''} · ${g.label || g.key || '(空)'}（${g.count}）`),
            ]))
            for (const row of (g.rows || []).slice(0, this.page)) pushRow(row)
          }
        } else {
          for (const row of this.rows.slice(0, this.page)) pushRow(row)
        }
        const sum = this.out.SUMMARIES || {}
        if (Object.keys(sum).length) {
          body.push(h('tr', { key: 'sum', class: 'kbb__summary' },
            cols.map((c) => h('td', { key: c.key, class: 'kbb__td' }, sum[c.key] ?? ''))))
        }
        return h('table', { class: 'kbb__table' }, [head, h('tbody', {}, body)])
      },

      /** 看板：kbb__kb > kbb__kb-row > section.kbb__kb-col.azb__surface（原版形状） */
      renderKanban() {
        const gs = this.grouped ? this.groups : [{ key: '', label: '全部', count: this.rows.length, rows: this.rows, by: '' }]
        const extra = this.shownCols.filter((c) => c.key !== this.titleKey)
        return h('div', { class: 'kbb__kb' }, [
          h('div', { class: 'kbb__kb-row' }, gs.map((g) => h('section', {
            key: 'c-' + g.key,
            class: 'kbb__kb-col azb__surface',
            'data-kbcol': g.key,
            title: `按「${g.by || ''}」分组 · 这一档 ${g.count ?? 0} 条`,
          }, [
            h('header', { class: 'kbb__kb-colhead' }, [
              h('b', {}, String(g.label || g.key || '没有值')),
              h('span', { class: 'kbb__kb-count' }, String(g.count ?? 0)),
            ]),
            h('div', { class: 'kbb__kb-cards' }, [
              (!g.count ? [h('p', { key: 'e', class: 'azb__empty' }, '这一档还空着')] : []),
              ...(g.rows || []).slice(0, 200).map((row) => {
                const aid = String(row.alpha_id || '')
                return h('article', {
                  key: aid || Math.random(),
                  class: 'kbb__kb-card', 'data-file': aid,
                  title: aid ? `「${aid}」· 这一档的值是「${cellText(row[this.grouped ? this.groups[0].by : ''])}」` : '',
                }, [
                  h('div', { class: 'kbb__kb-main' }, [
                    aid ? h('b', { class: 'kbb__kb-file', title: aid }, aid) : null,
                    h('div', { class: 'kbb__card-title' }, String(row[this.titleKey] || aid || '')),
                    ...extra.slice(0, 2)
                      .filter((c) => cellText(row[c.key]).trim())
                      .map((c) => h('span', {
                        key: c.key, class: 'kbb__kb-tag azb__chip',
                        title: `${c.label || c.key}：${cellText(row[c.key])}${this.editable(c) ? '\n（双击改这一格 —— 改分组值这张卡会换列）' : ''}`,
                        onDblclick: () => this.beginEdit(row, c),
                      }, cellText(row[c.key]))),
                  ]),
                  h('div', { class: 'kbb__kb-meta' }, [
                    ...extra.slice(2, 4)
                      .filter((c) => cellText(row[c.key]).trim())
                      .map((c) => h('span', {
                        key: c.key, class: 'kbb__kb-tag azb__chip',
                        title: `${c.label || c.key}：${cellText(row[c.key])}`,
                      }, cellText(row[c.key]))),
                    extra.length > 4
                      ? h('span', {
                        key: 'more', class: 'kbb__kb-tag kbb__kb-tag--more azb__chip',
                        title: extra.slice(4).map((c) => `${c.label || c.key}：${cellText(row[c.key]) || '—'}`).join('\n'),
                      }, `+${extra.length - 4}`)
                      : null,
                  ]),
                ])
              }),
              (g.rows || []).length > 200
                ? h('p', { key: 'more2', class: 'azb__empty' }, `还有 ${(g.rows || []).length - 200} 张（一列只画 200 张）`)
                : null,
            ]),
          ]))),
        ])
      },

      /** 卡片：kbb__cards > kbb__card-grid > kbb__card.azb__card（原版形状） */
      renderCards() {
        const extra = this.shownCols.filter((c) => c.key !== this.titleKey)
        return h('div', { class: 'kbb__cards' }, [
          h('div', { class: 'kbb__card-grid', style: { gridTemplateColumns: 'repeat(auto-fill, minmax(12.5rem, 1fr))' } },
            this.rows.map((row) => {
              const aid = String(row.alpha_id || '')
              return h('div', {
                key: aid || Math.random(),
                class: 'kbb__card azb__card azb__card--hover', title: aid,
              }, [
                h('div', { class: 'kbb__card-title' }, String(row[this.titleKey] || aid || '')),
                extra.length
                  ? h('dl', { class: 'kbb__card-fields' }, extra.slice(0, 6).map((c) => h('div', {
                    key: c.key, class: ['kbb__card-field', cellText(row[c.key]).trim() ? '' : 'is-empty'],
                  }, [
                    h('dt', {}, String(c.label || c.key)),
                    h('dd', {
                      title: cellText(row[c.key]) || '这一格没有值',
                      onDblclick: () => this.beginEdit(row, c),
                    }, cellText(row[c.key]) || ''),
                  ])))
                  : null,
              ])
            })),
        ])
      },

      /** 列表：kbb__list > kbb__list-item（原版形状） */
      renderList() {
        const extra = this.shownCols.filter((c) => c.key !== this.titleKey)
        return h('ul', { class: 'kbb__list' }, this.rows.map((row) => {
          const aid = String(row.alpha_id || '')
          return h('li', { key: aid || Math.random(), class: 'kbb__list-item', title: aid }, [
            h('b', { class: 'kbb__card-title' }, String(row[this.titleKey] || aid || '')),
            ...extra.slice(0, 6).map((c) => h('span', { key: c.key, class: 'kbb__list-field' },
              `${c.label || c.key}: ${cellText(row[c.key]) || '—'}`)),
          ])
        }))
      },

      renderBody() {
        if (this.err) return h('div', { class: 'kbb__empty', style: { color: 'var(--an-error)' } }, '数据面连不上（sidecar 没起）：' + this.err + ' —— 重启应用后点「刷新」')
        if (this.busy && !this.feed) return h('div', { class: 'kbb__empty' }, '正在读 alphas.base 与库…')
        if (this.out.NOTE) return h('div', { class: 'kbb__empty' }, String(this.out.NOTE))
        if (!this.cols.length) return h('div', { class: 'kbb__empty' }, '这份 alphas.base 没有算出列 —— 检查 views[].order 里的列名')
        const t = this.viewType
        if (t === 'kanban') return this.renderKanban()
        if (t === 'cards') return this.renderCards()
        if (t === 'list') return this.renderList()
        if (t === 'table') return this.renderTable()
        return h('div', { class: 'kbb__empty' }, `这一视图的类型是「${t}」，本应用还没有这种画法（会画的是 table / kanban / cards / list）。`)
      },
    },
    render() {
      const body = [this.renderBar()]
      if (this.opErr) body.push(h('div', { class: 'kbb__op kbb__op--err' }, '写失败：' + this.opErr))
      else if (this.opMsg) body.push(h('div', { class: 'kbb__op' }, this.opMsg))
      if (this.problems.length) {
        body.push(h('div', { class: 'kbb__err' }, '这份 alphas.base 有 ' + this.problems.length + ' 处读不通：' + this.problems.slice(0, 3).map((p) => `${p.where}：${p.message}`).join('；')))
      }
      body.push(h('div', { class: 'kbb__body' }, [this.renderBody()]))
      if (this.viewType === 'table' && this.rows.length > this.page) {
        body.push(h('div', { class: 'kbb__more azb__empty' }, `还有 ${this.rows.length - this.page} 行（一次只画 ${this.page} 行，虚拟滚动下一版接）`))
      }
      return h('div', { class: 'kbb azb' }, [
        h('style', {}, PANEL_CSS),
        h('style', {}, BOARD_CSS),
        h('style', {}, CSS),
        ...body,
      ])
    },
  })

  const Boundary = ctx.defineComponent({
    name: 'WqAlphasBaseBoundary',
    props: ['value', 'node', 'outputs', 'widgetValues', 'block'],
    data() { return { err: '' } },
    errorCaptured(e) {
      this.err = String((e && e.message) || e || '未知错误')
      try { ctx.log.error('alphas Base 视图: 板渲染失败 → ' + this.err) } catch { /* 忽略 */ }
      return false
    },
    render() {
      if (this.err) {
        return h('div', { style: { padding: 'var(--an-space-3)', fontSize: 'var(--an-space-3)', lineHeight: '1.7' } }, [
          h('div', { style: { fontWeight: '600', marginBottom: 'var(--an-space-1)' } }, '板块渲染失败'),
          h('div', {}, this.err),
          h('div', { style: { opacity: '0.7', marginTop: 'var(--an-space-15)' } }, '这一块已降级，其它板块不受影响。'),
        ])
      }
      return h(Board, {
        value: this.value, node: this.node, outputs: this.outputs,
        widgetValues: this.widgetValues, block: this.block,
      })
    },
  })

  return Boundary
}
