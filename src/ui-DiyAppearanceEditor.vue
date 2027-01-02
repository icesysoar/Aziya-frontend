<template>
  <div class="dae-root" data-diy-editor :data-diy-node-id="props.nodeId || ''">
    <div class="dae-target-row">
      <span class="dae-target-label" data-diy-target-title :title="props.nodeTitle || props.nodeId">面板：{{ props.nodeTitle || props.nodeId || '未选择模块' }}</span>
      <div class="dae-head-actions">
        <button type="button" class="dae-btn dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-undo :disabled="!undoStack.length" title="撤销上一步造型" @click="undo">↶ 撤销</button>
        <button type="button" class="dae-btn dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-redo :disabled="!redoStack.length" title="重做" @click="redo">↷</button>
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-reset title="清除此面板的全部 DIY 外观，恢复壳默认" @click="onReset">还原默认</button>
      </div>
    </div>
    <div v-if="statusMsg" class="dae-status" data-diy-status>{{ statusMsg }}</div>

    <!-- 一、整体风格套装：看图选风格，一键换装 -->
    <div class="dae-sec-head"><span class="dae-sec-title">整套风格</span><span class="dae-sec-hint">点卡片直接换</span></div>
    <div class="dae-theme-grid">
      <button
        v-for="t in generalThemes"
        :key="t.id"
        type="button"
        class="dae-theme-card azb__btn an-control-btn"
        data-shell-control="button"
        :data-diy-theme-card="t.id"
        :title="t.desc"
        @click="applyGeneralTheme(t)"
      >
        <span class="dae-theme-preview" :style="themePreviewStyle(t.preview)"><i class="dae-theme-bar"></i><i class="dae-theme-dot"></i></span>
        <span class="dae-theme-name">{{ t.name }}</span>
      </button>
    </div>
    <div class="dae-preset-row">
      <select v-model="selectedPresetId" class="dae-select an-select azb__select" data-diy-preset-select>
        <option value="" disabled>更多风格方案（含 DSH / WorkBuddy / Trae / EvoX）…</option>
        <optgroup label="通用与内置方案">
          <option v-for="t in generalThemes.filter((x) => x.spec)" :key="'gen-opt-' + t.id" :value="'general:' + t.id">{{ t.name }}</option>
          <option v-for="p in builtinPresets" :key="p.id" :value="'builtin:' + p.id">{{ p.name }}</option>
        </optgroup>
        <optgroup v-if="customPresets.length" label="我的造型方案">
          <option v-for="p in customPresets" :key="p.id" :value="'custom:' + p.id">{{ p.name }}</option>
        </optgroup>
      </select>
      <button type="button" class="dae-btn azb__btn an-control-btn" data-shell-control="button" data-diy-apply-preset :disabled="!selectedPresetId" @click="applySelectedPreset">套用</button>
    </div>

    <!-- 二、已选零件换装台（游戏式换零件：点哪个零件就换哪个） -->
    <div v-if="focusSelector" ref="focusCardEl" class="dae-focus-card" data-diy-focus-card>
      <div class="dae-focus-head">
        <span class="dae-focus-name">{{ focusPartLabel }}</span>
        <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-focus-clear title="清除此零件的全部 DIY" @click="clearFocusRule">重置零件</button>
      </div>
      <div v-if="focusGroupSelector" class="dae-seg-row" role="group" aria-label="作用范围">
        <button type="button" class="dae-seg azb__btn an-control-btn" :class="{ 'is-on': focusScope === 'single' }" data-shell-control="button" data-diy-scope-single @click="focusScope = 'single'">只改这个</button>
        <button type="button" class="dae-seg azb__btn an-control-btn" :class="{ 'is-on': focusScope === 'group' }" data-shell-control="button" data-diy-scope-group @click="focusScope = 'group'">改所有同类</button>
      </div>
      <code class="dae-focus-sel" data-diy-focus-selector :title="activeFocusSelector">{{ shortFocusSelector }}</code>

      <div class="dae-sub-title">一键换皮肤</div>
      <div class="dae-skin-grid" data-diy-skin-list>
        <button
          v-for="skin in availableSkins"
          :key="skin.id"
          type="button"
          class="dae-skin-card azb__btn an-control-btn"
          data-shell-control="button"
          :data-diy-skin-card="skin.id"
          :title="skin.group === 'custom' ? '我的零件皮肤 · ' + skin.name : '换上「' + skin.name + '」样式'"
          @click="applySkin(skin)"
        >
          <span class="dae-skin-stage">
            <span class="dae-skin-chip" :style="skinPreviewStyle(skin)">{{ previewTextOf(skin) }}</span>
          </span>
          <span class="dae-skin-name">{{ skin.name }}</span>
          <span
            v-if="skin.group === 'custom'"
            class="dae-skin-del"
            :data-diy-del-skin="skin.id"
            title="删除这张自定义皮肤"
            @click.stop="removeCustomSkin(skin.id)"
          >×</span>
        </button>
      </div>

      <div class="dae-skin-save-row">
        <input v-model="skinNameInput" class="dae-input azb__input" type="text" placeholder="把当前零件存成皮肤…" data-diy-skin-name />
        <button type="button" class="dae-btn dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-save-skin @click="saveCurrentAsSkin">存皮肤</button>
      </div>
      <label class="dae-check-line">
        <input v-model="skinForAllKinds" type="checkbox" data-diy-skin-all-kinds /> 存为所有类型零件都能用的皮肤
      </label>

      <div class="dae-sub-title">颜色（取自壳色板，随主题变化）</div>
      <div class="dae-swatch-row">
        <span class="dae-swatch-label">底色</span>
        <button
          v-for="sw in surfaceSwatches"
          :key="'bg-' + sw.token"
          type="button"
          class="dae-dot azb__btn an-control-btn"
          :class="{ 'is-on': tokenOf(activeFocusDecls['background-color']) === sw.token }"
          :style="{ background: sw.value }"
          data-shell-control="button"
          :data-diy-swatch-bg="sw.token"
          :title="sw.label"
          @click="setFocusColorProp('background-color', sw.token)"
        ></button>
        <button type="button" class="dae-mini-clear azb__btn an-control-btn" data-shell-control="button" data-diy-swatch-bg-clear @click="setFocusColorProp('background-color', '')">默认</button>
      </div>
      <div class="dae-swatch-row">
        <span class="dae-swatch-label">文字</span>
        <button
          v-for="sw in textSwatches"
          :key="'fg-' + sw.token"
          type="button"
          class="dae-dot azb__btn an-control-btn"
          :class="{ 'is-on': tokenOf(activeFocusDecls['color']) === sw.token }"
          :style="{ background: sw.value }"
          data-shell-control="button"
          :data-diy-swatch-color="sw.token"
          :title="sw.label"
          @click="setFocusColorProp('color', sw.token)"
        ></button>
        <button type="button" class="dae-mini-clear azb__btn an-control-btn" data-shell-control="button" data-diy-swatch-color-clear @click="setFocusColorProp('color', '')">默认</button>
      </div>
      <div class="dae-swatch-row">
        <span class="dae-swatch-label">边框</span>
        <button
          v-for="sw in borderSwatches"
          :key="'bd-' + sw.token"
          type="button"
          class="dae-dot azb__btn an-control-btn"
          :class="{ 'is-on': tokenOf(activeFocusDecls['border-color']) === sw.token }"
          :style="{ background: sw.value }"
          data-shell-control="button"
          :data-diy-swatch-border="sw.token"
          :title="sw.label"
          @click="applyBorderSwatch(sw.token)"
        ></button>
        <button type="button" class="dae-mini-clear azb__btn an-control-btn" data-shell-control="button" data-diy-swatch-border-none @click="patchFocusDecl('border', 'none')">无框</button>
      </div>

      <div class="dae-sub-title">造型微调</div>
      <div class="dae-slider-row">
        <span class="dae-swatch-label">圆角</span>
        <input type="range" class="dae-range" min="0" max="32" step="1" :value="focusPxNum('border-radius')" data-diy-slider-radius @change="setFocusPx('border-radius', $event)" />
        <span class="dae-num-badge">{{ Math.round(focusPxNum('border-radius')) }}px</span>
      </div>
      <div class="dae-chip-row">
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" @click="patchFocusDecl('border-radius', '0px')">直角</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-radius-dec @click="nudgeFocusPx('border-radius', -4, 0)">圆角 -4</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-radius-inc @click="nudgeFocusPx('border-radius', 4, 0)">圆角 +4</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-radius-pill @click="patchFocusDecl('border-radius', '999px')">胶囊</button>
      </div>

      <div class="dae-slider-row">
        <span class="dae-swatch-label">字号</span>
        <input type="range" class="dae-range" min="10" max="28" step="1" :value="focusPxNum('font-size')" data-diy-slider-fontsize @change="setFocusPx('font-size', $event)" />
        <span class="dae-num-badge">{{ Math.round(focusPxNum('font-size')) }}px</span>
      </div>
      <div class="dae-chip-row">
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-font-dec @click="nudgeFocusPx('font-size', -1, 10)">字号 -1</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-font-inc @click="nudgeFocusPx('font-size', 1, 10)">字号 +1</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-weight="400" :class="{ 'is-on': activeFocusDecls['font-weight'] === '400' }" @click="patchFocusDecl('font-weight', '400')">常规</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-weight="700" :class="{ 'is-on': activeFocusDecls['font-weight'] === '700' }" @click="patchFocusDecl('font-weight', '700')">加粗</button>
      </div>

      <div class="dae-chip-row">
        <span class="dae-swatch-label">内衬</span>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-pad-tight @click="patchFocusDecl('padding', '4px 8px')">紧凑</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-pad-normal @click="patchFocusDecl('padding', '8px 12px')">标准</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-pad-loose @click="patchFocusDecl('padding', '16px 24px')">宽松</button>
      </div>
      <div class="dae-chip-row">
        <span class="dae-swatch-label">宽度</span>
        <button v-for="w in WIDTH_OPTIONS" :key="'w-' + w.label" type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" :data-diy-width="w.val" :class="{ 'is-on': w.val === '' ? !activeFocusDecls['width'] : activeFocusDecls['width'] === w.val }" @click="setWidthOption(w.val)">{{ w.label }}</button>
      </div>
      <div class="dae-chip-row">
        <span class="dae-swatch-label">对齐</span>
        <button v-for="a in ALIGN_OPTIONS" :key="'a-' + a.val" type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" :data-diy-align="a.val" :class="{ 'is-on': activeFocusDecls['text-align'] === a.val }" @click="patchFocusDecl('text-align', a.val)">{{ a.label }}</button>
      </div>
      <div class="dae-chip-row">
        <span class="dae-swatch-label">阴影</span>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-shadow="none" @click="patchFocusDecl('box-shadow', 'none')">无</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-shadow="light" @click="patchFocusDecl('box-shadow', '0 2px 6px var(--an-border)')">轻</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-shadow="deep" @click="patchFocusDecl('box-shadow', '0 6px 18px var(--an-border)')">深</button>
        <button type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" data-diy-focus-border @click="patchFocusDecl('border', '1px solid var(--an-border)')">细边框</button>
      </div>
      <div class="dae-focus-actions">
        <button type="button" class="dae-btn dae-focus-hide azb__btn an-control-btn" data-shell-control="button" data-diy-focus-toggle-hide @click="toggleFocusHidden">{{ (activeFocusDecls['display'] || focusElementStyle?.display) === 'none' ? '恢复显示此零件' : '隐藏此零件' }}</button>
      </div>
    </div>

    <!-- 三、整个面板的底色 / 文字 / 圆角（不点零件也能直接调） -->
    <div class="dae-module-card">
      <div class="dae-sec-head"><span class="dae-sec-title">面板整体调色与圆角</span></div>
      <div class="dae-swatch-row">
        <span class="dae-swatch-label">底色</span>
        <button
          v-for="sw in surfaceSwatches"
          :key="'rbg-' + sw.token"
          type="button"
          class="dae-dot azb__btn an-control-btn"
          :class="{ 'is-on': tokenOf(localRoot.background) === sw.token }"
          :style="{ background: sw.value }"
          data-shell-control="button"
          :data-diy-root-bg-swatch="sw.token"
          :title="sw.label"
          @click="setBgToken(tokenOf(localRoot.background) === sw.token ? '' : sw.token)"
        ></button>
      </div>
      <div class="dae-swatch-row">
        <span class="dae-swatch-label">文字</span>
        <button
          v-for="sw in textSwatches"
          :key="'rfg-' + sw.token"
          type="button"
          class="dae-dot azb__btn an-control-btn"
          :class="{ 'is-on': tokenOf(localRoot.color) === sw.token }"
          :style="{ background: sw.value }"
          data-shell-control="button"
          :data-diy-root-color-swatch="sw.token"
          :title="sw.label"
          @click="setColorToken(tokenOf(localRoot.color) === sw.token ? '' : sw.token)"
        ></button>
      </div>
      <div class="dae-chip-row">
        <span class="dae-swatch-label">圆角</span>
        <button v-for="r in ROOT_RADIUS_OPTIONS" :key="'rr-' + r.label" type="button" class="dae-chip azb__btn an-control-btn" data-shell-control="button" :data-diy-root-radius="r.val" :class="{ 'is-on': localRoot['border-radius'] === r.val }" @click="setRootProp('border-radius', r.val)">{{ r.label }}</button>
      </div>
      <div class="dae-hint-line">{{ focusSelector ? '小提示：在上方舞台空白处点一下「取消选中」，或继续点其它零件换装' : '直接在舞台里点击任意按钮 / 卡片 / 文字，即可给那个零件换皮肤' }}</div>
    </div>

    <!-- 四、高级与代码（默认折叠收起；小白无需看见，专业用户与测试锚点完整保留） -->
    <details class="dae-adv" data-diy-advanced>
      <summary>高级设置（精确数值 / 选择器规则 / 自定义 CSS / 导入导出）</summary>
      <div class="dae-adv-body">
        <div class="dae-preset-save-row">
          <input v-model="newPresetName" class="dae-input azb__input" type="text" placeholder="方案名（存后可跨模块复用）" data-diy-preset-name />
          <button type="button" class="dae-btn dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-save-preset @click="saveAsPreset">存为方案</button>
          <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-toggle-io @click="ioOpen = !ioOpen">{{ ioOpen ? '收起导入导出' : '导入/导出 JSON' }}</button>
        </div>
        <div v-if="ioOpen" class="dae-io-box">
          <textarea v-model="ioText" class="dae-textarea" rows="4" placeholder="粘贴 DiyAppearanceSpec JSON（颜色仅 var(--an-*)）…" data-diy-io-text></textarea>
          <div class="dae-io-actions">
            <button type="button" class="dae-btn dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-import @click="importJson">导入 JSON</button>
            <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-export @click="exportJson">导出当前</button>
          </div>
        </div>

        <div class="dae-sub-title">整个模块精确参数</div>
        <div class="dae-quick-grid">
          <label class="dae-quick-item">
            <span class="dae-quick-label">背景表面 token</span>
            <select class="dae-select an-select azb__select" data-diy-token-bg :value="tokenOf(localRoot.background || localTokens['--an-card'])" @change="setBgToken(($event.target as HTMLSelectElement).value)">
              <option value="">（跟随默认）</option>
              <option v-for="t in SURFACE_TOKENS" :key="t" :value="t">{{ t }}</option>
            </select>
          </label>
          <label class="dae-quick-item">
            <span class="dae-quick-label">文字色 token</span>
            <select class="dae-select an-select azb__select" data-diy-token-color :value="tokenOf(localRoot.color)" @change="setColorToken(($event.target as HTMLSelectElement).value)">
              <option value="">（跟随默认）</option>
              <option v-for="t in TEXT_TOKENS" :key="t" :value="t">{{ t }}</option>
            </select>
          </label>
          <label v-for="f in LENGTH_FIELDS" :key="f.key" class="dae-quick-item">
            <span class="dae-quick-label">{{ f.label }}</span>
            <input
              class="dae-input azb__input"
              type="text"
              :value="localRoot[f.prop] || ''"
              :placeholder="f.placeholder"
              :data-diy-quick="f.key"
              @change="setRootProp(f.prop, ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>

        <div class="dae-sub-title">已选零件精确 token 下拉</div>
        <div class="dae-quick-grid">
          <select class="dae-select an-select azb__select" data-diy-focus-bg :disabled="!focusSelector" @change="setFocusBg(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value=''">
            <option value="">选壳背景 token…</option>
            <option v-for="t in SURFACE_TOKENS" :key="'fbg-' + t" :value="t">{{ t }}</option>
          </select>
          <select class="dae-select an-select azb__select" data-diy-focus-color :disabled="!focusSelector" @change="setFocusColor(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value=''">
            <option value="">选壳文字 token…</option>
            <option v-for="t in TEXT_TOKENS" :key="'fcl-' + t" :value="t">{{ t }}</option>
          </select>
        </div>

        <div class="dae-section-head">
          <span class="dae-sub-title">元素与区域规则</span>
          <button type="button" class="dae-btn dae-btn--sm azb__btn an-control-btn" data-shell-control="button" data-diy-add-rule @click="addRule">+ 规则</button>
        </div>
        <div v-if="!localRules.length" class="dae-empty">暂无自定义规则。点选舞台元素或直接点「+ 规则」微调。</div>
        <div v-for="(rule, rIdx) in localRules" :key="rIdx" class="dae-rule" :data-diy-rule-index="rIdx">
          <div class="dae-rule-head">
            <input
              class="dae-input dae-mono azb__input"
              type="text"
              :value="rule.selector"
              placeholder="相对选择器，如 .card"
              :data-diy-rule-selector="rIdx"
              @change="setRuleSelector(rIdx, ($event.target as HTMLInputElement).value)"
            />
            <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" :data-diy-del-rule="rIdx" title="删除此规则" @click="removeRule(rIdx)">×</button>
          </div>
          <div v-for="(decl, dIdx) in rule.decls" :key="dIdx" class="dae-decl-row">
            <input
              class="dae-input dae-mono dae-decl-prop azb__input"
              type="text"
              :value="decl.prop"
              placeholder="属性"
              :data-diy-decl-prop="`${rIdx}-${dIdx}`"
              @change="setDeclProp(rIdx, dIdx, ($event.target as HTMLInputElement).value)"
            />
            <input
              class="dae-input dae-mono dae-decl-val azb__input"
              type="text"
              :value="decl.value"
              placeholder="颜色仅 var(--an-*)"
              :data-diy-decl-val="`${rIdx}-${dIdx}`"
              @change="setDeclValue(rIdx, dIdx, ($event.target as HTMLInputElement).value)"
            />
            <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" @click="removeDecl(rIdx, dIdx)">×</button>
          </div>
          <div class="dae-rule-foot">
            <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" :data-diy-add-decl="rIdx" @click="addDecl(rIdx)">+ 属性</button>
            <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" @click="applyRulePreset(rIdx, 'card')">圆角卡片</button>
            <button type="button" class="dae-btn dae-btn--ghost dae-btn--sm azb__btn an-control-btn" data-shell-control="button" @click="applyRulePreset(rIdx, 'hide')">隐藏</button>
          </div>
        </div>

        <div class="dae-sub-title">自定义 CSS（限定本面板作用域，颜色仅 var(--an-*)）</div>
        <textarea
          class="dae-textarea dae-mono"
          rows="3"
          :value="localCss"
          placeholder=".card { border-radius: 16px; }"
          data-diy-css
          @change="setRawCss(($event.target as HTMLTextAreaElement).value)"
        ></textarea>
      </div>
    </details>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { normalizeDiyAppearance, type DiyAppearanceSpec } from './core-diy-appearance.ts'
import {
  listBuiltinDiyPresets,
  listCustomDiyPresets,
  parseDiyPresetJson,
  saveCustomDiyPreset,
  type DiyPreset,
} from './core-diy-presets.ts'
import {
  DIY_BORDER_SWATCHES,
  DIY_SURFACE_SWATCHES,
  DIY_TEXT_SWATCHES,
  PART_KIND_LABEL,
  deleteCustomPartSkin,
  listGeneralDiyThemes,
  saveCustomPartSkin,
  skinsForPartKind,
  type DiyPartKind,
  type DiyPartSkin,
  type DiyPanelTheme,
  type DiyTokenSwatch,
} from './core-diy-parts.ts'

const props = defineProps<{
  value?: unknown
  nodeId?: string
  nodeTitle?: string
  focusSelector?: string
  focusElementStyle?: Record<string, string>
  focusGroupSelector?: string
}>()
const emit = defineEmits<{
  (e: 'update', next: Record<string, unknown> | null): void
}>()

const surfaceSwatches: DiyTokenSwatch[] = DIY_SURFACE_SWATCHES
const textSwatches: DiyTokenSwatch[] = DIY_TEXT_SWATCHES
const borderSwatches: DiyTokenSwatch[] = DIY_BORDER_SWATCHES
const SURFACE_TOKENS = surfaceSwatches.map((s) => s.token)
const TEXT_TOKENS = textSwatches.map((s) => s.token)
const LENGTH_FIELDS = [
  { key: 'radius', label: '圆角', prop: 'border-radius', placeholder: '如 12px' },
  { key: 'padding', label: '内边距', prop: 'padding', placeholder: '如 8px 12px' },
  { key: 'margin', label: '外边距', prop: 'margin', placeholder: '如 0 auto' },
  { key: 'fontSize', label: '字号', prop: 'font-size', placeholder: '如 14px' },
  { key: 'lineHeight', label: '行高', prop: 'line-height', placeholder: '如 1.5' },
  { key: 'gap', label: '元素间距', prop: 'gap', placeholder: '如 8px' },
  { key: 'maxWidth', label: '最大宽度', prop: 'max-width', placeholder: '如 720px' },
] as const
const WIDTH_OPTIONS = [
  { label: '自动', val: '' },
  { label: '半宽', val: '50%' },
  { label: '全宽', val: '100%' },
]
const ALIGN_OPTIONS = [
  { label: '居左', val: 'left' },
  { label: '居中', val: 'center' },
  { label: '居右', val: 'right' },
]
const ROOT_RADIUS_OPTIONS = [
  { label: '直角', val: '0px' },
  { label: '微圆', val: '6px' },
  { label: '圆润', val: '14px' },
  { label: '胶囊', val: '999px' },
]

type DeclRow = { prop: string; value: string }
type RuleRow = { selector: string; decls: DeclRow[] }

const builtinPresets = listBuiltinDiyPresets()
const generalThemes = listGeneralDiyThemes()
const customPresets = ref<DiyPreset[]>(listCustomDiyPresets())
const customSkinRev = ref(0)
const selectedPresetId = ref('')
const newPresetName = ref('')
const skinNameInput = ref('')
const skinForAllKinds = ref(false)
const statusMsg = ref('')
const ioOpen = ref(false)
const ioText = ref('')
const focusScope = ref<'single' | 'group'>('single')

const localRoot = ref<Record<string, string>>({})
const localTokens = ref<Record<string, string>>({})
const localRules = ref<RuleRow[]>([])
const localCss = ref('')
const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T }

let lastEmittedNormalized = ''
let lastWatchedNodeId = ''

function applySpecToLocal(spec: DiyAppearanceSpec | null): void {
  localRoot.value = spec?.root ? clone(spec.root) : {}
  localTokens.value = spec?.tokens ? clone(spec.tokens) : {}
  localCss.value = spec?.css || ''
  localRules.value = spec?.rules
    ? Object.entries(spec.rules).map(([sel, d]) => ({
        selector: sel,
        decls: Object.entries(d).map(([prop, value]) => ({ prop, value })),
      }))
    : []
}

watch(() => [props.value, props.nodeId], () => {
  const norm = normalizeDiyAppearance(props.value)
  const normJson = JSON.stringify(norm ?? null)
  if (props.nodeId === lastWatchedNodeId && lastEmittedNormalized && normJson === lastEmittedNormalized) return
  const isNodeSwitch = (props.nodeId || '') !== lastWatchedNodeId
  lastWatchedNodeId = props.nodeId || ''
  if (isNodeSwitch) {
    undoStack.value = []
    redoStack.value = []
  }
  applySpecToLocal(norm)
}, { immediate: true, deep: true })

function buildCandidate(): Record<string, unknown> {
  const rules: Record<string, Record<string, string>> = {}
  for (const r of localRules.value) {
    const sel = r.selector.trim()
    if (!sel) continue
    const decls: Record<string, string> = {}
    for (const d of r.decls) {
      if (d.prop.trim() && d.value.trim()) decls[d.prop.trim()] = d.value.trim()
    }
    if (Object.keys(decls).length) rules[sel] = decls
  }
  const candidate: Record<string, unknown> = { version: 1 }
  if (Object.keys(localTokens.value).length) candidate.tokens = clone(localTokens.value)
  if (Object.keys(localRoot.value).length) candidate.root = clone(localRoot.value)
  if (Object.keys(rules).length) candidate.rules = rules
  if (localCss.value.trim()) candidate.css = localCss.value
  return candidate
}

function emitFromLocal(): void {
  const clean = normalizeDiyAppearance(buildCandidate())
  lastEmittedNormalized = JSON.stringify(clean ?? null)
  emit('update', clean ? (clean as unknown as Record<string, unknown>) : null)
}

function runWithHistory(fn: () => void): void {
  const before = JSON.stringify(buildCandidate())
  fn()
  undoStack.value.push(before)
  if (undoStack.value.length > 40) undoStack.value.shift()
  redoStack.value = []
  emitFromLocal()
}

function undo(): void {
  const prev = undoStack.value.pop()
  if (!prev) return
  redoStack.value.push(JSON.stringify(buildCandidate()))
  applySpecToLocal(normalizeDiyAppearance(JSON.parse(prev)))
  emitFromLocal()
  statusMsg.value = '已撤销上一步'
}

function redo(): void {
  const next = redoStack.value.pop()
  if (!next) return
  undoStack.value.push(JSON.stringify(buildCandidate()))
  applySpecToLocal(normalizeDiyAppearance(JSON.parse(next)))
  emitFromLocal()
  statusMsg.value = '已重做'
}

function applySpecWhole(nextSpec: DiyAppearanceSpec | null, message: string): void {
  const clean = nextSpec ? normalizeDiyAppearance(nextSpec) : null
  runWithHistory(() => { applySpecToLocal(clean) })
  statusMsg.value = message
}

// 选中一个新零件时把换装卡带进可视区（不改动舞台自身滚动几何，只在换零件时触发）
const focusCardEl = ref<HTMLElement | null>(null)
watch(() => props.focusSelector, (sel, prev) => {
  if (sel && sel !== prev) {
    nextTick(() => {
      try { focusCardEl.value?.scrollIntoView({ block: 'nearest', behavior: 'auto' }) } catch { /* jsdom/旧内核容错 */ }
    })
  }
})

const focusGroupSelector = computed(() =>
  (props.focusGroupSelector || props.focusElementStyle?.groupSelector || '').trim())
const activeFocusSelector = computed(() =>
  (focusScope.value === 'group' && focusGroupSelector.value)
    ? focusGroupSelector.value
    : String(props.focusSelector || '').trim())
const shortFocusSelector = computed(() =>
  activeFocusSelector.value.length > 48 ? '…' + activeFocusSelector.value.slice(-46) : activeFocusSelector.value)

const VALID_KINDS = new Set(Object.keys(PART_KIND_LABEL))
const focusPartKind = computed<DiyPartKind>(() => {
  const k = String(props.focusElementStyle?.partKind || '')
  return (VALID_KINDS.has(k) ? k : 'box') as DiyPartKind
})
const focusPartLabel = computed(() => {
  const label = String(props.focusElementStyle?.partLabel || '').trim()
  return label || PART_KIND_LABEL[focusPartKind.value]
})

const activeFocusDecls = computed<Record<string, string>>(() => {
  const row = localRules.value.find((r) => r.selector.trim() === activeFocusSelector.value)
  const out: Record<string, string> = {}
  for (const d of row?.decls || []) if (d.prop.trim()) out[d.prop.trim()] = d.value
  return out
})

const availableSkins = computed<DiyPartSkin[]>(() => {
  void customSkinRev.value
  return skinsForPartKind(focusPartKind.value, true)
})

function tokenOf(cssVal?: string): string {
  const m = /^var\((--an-[a-z0-9-]+)\)$/.exec(String(cssVal || '').trim())
  return m ? m[1] : ''
}

function themePreviewStyle(p: Record<string, string>): Record<string, string> {
  return { boxSizing: 'border-box', ...p }
}
function skinPreviewStyle(skin: DiyPartSkin): Record<string, string> {
  return { boxSizing: 'border-box', display: 'inline-block', maxWidth: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', ...skin.decls }
}
function previewTextOf(skin: DiyPartSkin): string {
  if (skin.kind === 'input') return '输入文字…'
  if (skin.kind === 'icon') return '★'
  if (skin.kind === 'tag') return '标签'
  if (skin.kind === 'text') return '文字 Aa'
  return skin.name.slice(0, 4)
}

function applySkin(skin: DiyPartSkin): void {
  runWithHistory(() => {
    mutateFocusRuleRaw((m) => {
      for (const [k, v] of Object.entries(skin.decls)) m.set(k, v)
    })
  })
  statusMsg.value = `已给「${focusPartLabel.value}」换上「${skin.name}」`
}

function applyGeneralTheme(t: DiyPanelTheme): void {
  applySpecWhole(t.spec, t.spec ? `已套用「${t.name}」整套风格` : '已恢复壳默认外观')
}

function setBgToken(tok: string): void {
  runWithHistory(() => {
    if (tok) {
      localRoot.value.background = `var(${tok})`
      localTokens.value['--an-card'] = `var(${tok})`
    } else {
      delete localRoot.value.background
      delete localTokens.value['--an-card']
    }
  })
}

function setColorToken(tok: string): void {
  runWithHistory(() => {
    if (tok) {
      localRoot.value.color = `var(${tok})`
      localTokens.value['--an-card-foreground'] = `var(${tok})`
    } else {
      delete localRoot.value.color
      delete localTokens.value['--an-card-foreground']
    }
  })
}

function setRootProp(prop: string, raw: string): void {
  const v = raw.trim()
  runWithHistory(() => {
    if (v) localRoot.value[prop] = v
    else delete localRoot.value[prop]
  })
}

function setRuleSelector(idx: number, sel: string): void {
  if (!localRules.value[idx]) return
  runWithHistory(() => { localRules.value[idx].selector = sel })
}
function removeRule(idx: number): void {
  runWithHistory(() => { localRules.value.splice(idx, 1) })
}
function addRule(): void {
  runWithHistory(() => {
    localRules.value.push({ selector: '.card', decls: [{ prop: 'border-radius', value: '12px' }] })
  })
}
function setDeclProp(rIdx: number, dIdx: number, prop: string): void {
  const row = localRules.value[rIdx]?.decls[dIdx]
  if (!row) return
  runWithHistory(() => { row.prop = prop })
}
function setDeclValue(rIdx: number, dIdx: number, value: string): void {
  const row = localRules.value[rIdx]?.decls[dIdx]
  if (!row) return
  runWithHistory(() => { row.value = value })
}
function addDecl(rIdx: number): void {
  const r = localRules.value[rIdx]
  if (!r) return
  runWithHistory(() => { r.decls.push({ prop: 'padding', value: '8px' }) })
}
function removeDecl(rIdx: number, dIdx: number): void {
  if (!localRules.value[rIdx]) return
  runWithHistory(() => { localRules.value[rIdx].decls.splice(dIdx, 1) })
}
function applyRulePreset(rIdx: number, kind: 'card' | 'hide'): void {
  if (!localRules.value[rIdx]) return
  runWithHistory(() => {
    localRules.value[rIdx].decls = kind === 'card'
      ? [
          { prop: 'background-color', value: 'var(--an-card)' },
          { prop: 'border', value: '1px solid var(--an-border)' },
          { prop: 'border-radius', value: '12px' },
          { prop: 'padding', value: '12px' },
        ]
      : [{ prop: 'display', value: 'none' }]
  })
}
function setRawCss(css: string): void {
  runWithHistory(() => { localCss.value = css })
}

/* ── 焦点零件规则修改（作用于 activeFocusSelector，支持单个/同类切换） ── */
function mutateFocusRuleRaw(mutate: (map: Map<string, string>) => void): void {
  const sel = activeFocusSelector.value
  if (!sel) return
  let row = localRules.value.find((r) => r.selector.trim() === sel)
  if (!row) {
    row = { selector: sel, decls: [] }
    localRules.value.push(row)
  }
  const map = new Map<string, string>()
  for (const d of row.decls) if (d.prop.trim()) map.set(d.prop.trim(), d.value)
  mutate(map)
  // 保证 border 简写在 border-color/width 等长属性之前，避免后写的简覆盖先写的长属性
  const ordered = new Map<string, string>()
  if (map.has('border')) ordered.set('border', map.get('border')!)
  for (const [k, v] of map.entries()) if (k !== 'border') ordered.set(k, v)
  row.decls = Array.from(ordered.entries()).map(([prop, value]) => ({ prop, value }))
  if (!row.decls.length) localRules.value = localRules.value.filter((r) => r !== row)
}

function mutateFocusRule(mutate: (map: Map<string, string>) => void): void {
  runWithHistory(() => { mutateFocusRuleRaw(mutate) })
}

function patchFocusDecl(prop: string, value: string): void {
  mutateFocusRule((m) => { if (value) m.set(prop, value); else m.delete(prop) })
}

function focusPxNum(prop: string): number {
  const ruleVal = activeFocusDecls.value[prop]
  const computedMap: Record<string, string> = {
    'border-radius': props.focusElementStyle?.borderRadius || '',
    'font-size': props.focusElementStyle?.fontSize || '',
  }
  const n = parseFloat(ruleVal || computedMap[prop] || '')
  if (Number.isFinite(n)) return n
  return prop === 'font-size' ? 14 : 0
}

function setFocusPx(prop: string, evt: Event): void {
  const raw = Number((evt.target as HTMLInputElement).value)
  if (!Number.isFinite(raw)) return
  patchFocusDecl(prop, `${Math.round(raw)}px`)
}

function nudgeFocusPx(prop: string, delta: number, min: number): void {
  const next = Math.max(min, Math.round(focusPxNum(prop) + delta))
  patchFocusDecl(prop, `${next}px`)
}

function setWidthOption(val: string): void {
  mutateFocusRule((m) => {
    if (val) {
      m.set('box-sizing', 'border-box')
      m.set('width', val)
    } else {
      m.delete('width')
    }
  })
}

function setFocusBg(tok: string): void {
  if (tok) patchFocusDecl('background-color', `var(${tok})`)
}
function setFocusColor(tok: string): void {
  if (tok) patchFocusDecl('color', `var(${tok})`)
}

function setFocusColorProp(prop: string, tok: string): void {
  patchFocusDecl(prop, tok ? `var(${tok})` : '')
}

function applyBorderSwatch(tok: string): void {
  mutateFocusRule((m) => {
    m.delete('border')
    m.set('border-style', 'solid')
    m.set('border-width', '1px')
    m.set('border-color', `var(${tok})`)
  })
}

function toggleFocusHidden(): void {
  if ((activeFocusDecls.value.display || props.focusElementStyle?.display) === 'none') patchFocusDecl('display', '')
  else patchFocusDecl('display', 'none')
}

function clearFocusRule(): void {
  const sel = activeFocusSelector.value
  if (!sel) return
  runWithHistory(() => {
    localRules.value = localRules.value.filter((r) => r.selector.trim() !== sel)
  })
}

function saveCurrentAsSkin(): void {
  const decls = activeFocusDecls.value
  const kind: DiyPartKind | 'all' = skinForAllKinds.value ? 'all' : focusPartKind.value
  const res = saveCustomPartSkin(skinNameInput.value, kind, decls)
  if (!res.ok) { statusMsg.value = res.error || '皮肤保存失败'; return }
  customSkinRev.value++
  skinNameInput.value = ''
  statusMsg.value = `已存零件皮肤「${res.skin?.name}」，在任何面板选中同类零件都能一键换上`
}

function removeCustomSkin(id: string): void {
  if (deleteCustomPartSkin(id)) customSkinRev.value++
}

function applySelectedPreset(): void {
  const idx = selectedPresetId.value.indexOf(':')
  const group = idx >= 0 ? selectedPresetId.value.slice(0, idx) : ''
  const id = idx >= 0 ? selectedPresetId.value.slice(idx + 1) : ''
  if (group === 'general') {
    const t = generalThemes.find((x) => x.id === id)
    if (!t) return
    applyGeneralTheme(t)
    return
  }
  const all = group === 'builtin' ? builtinPresets : customPresets.value
  const preset = all.find((p) => p.id === id)
  if (!preset) return
  applySpecWhole(preset.spec, preset.spec ? `已套用「${preset.name}」` : '已恢复壳默认外观')
}

function onReset(): void {
  runWithHistory(() => { applySpecToLocal(null) })
  statusMsg.value = '已恢复壳默认外观'
}

function saveAsPreset(): void {
  const clean = normalizeDiyAppearance(buildCandidate())
  const res = saveCustomDiyPreset(newPresetName.value, clean)
  if (!res.ok) { statusMsg.value = res.error || '保存失败'; return }
  customPresets.value = listCustomDiyPresets()
  if (res.preset) selectedPresetId.value = `custom:${res.preset.id}`
  newPresetName.value = ''
  statusMsg.value = `已保存方案「${res.preset?.name}」，可套用到任意面板`
}

function importJson(): void {
  const res = parseDiyPresetJson(ioText.value)
  if (!res.ok) { statusMsg.value = `导入失败：${res.error}`; return }
  applySpecWhole(res.spec || null, '已导入并套用 DIY 造型')
}

function exportJson(): void {
  const clean: DiyAppearanceSpec | null = normalizeDiyAppearance(buildCandidate())
  ioText.value = JSON.stringify(clean || { version: 1 }, null, 2)
}

</script>

<style scoped>
.dae-root {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 0 8px;
  font: var(--an-font-body);
  color: var(--an-card-foreground);
}
.dae-target-row, .dae-head-actions, .dae-preset-row, .dae-preset-save-row, .dae-section-head, .dae-rule-head, .dae-rule-foot, .dae-io-actions, .dae-swatch-row, .dae-slider-row, .dae-focus-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dae-target-row, .dae-section-head { justify-content: space-between; }
.dae-head-actions { flex: 0 0 auto; }
.dae-target-label {
  font-size: var(--an-text-xs);
  font-weight: 600;
  color: var(--an-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dae-sec-head { display: flex; align-items: baseline; justify-content: space-between; margin-top: 4px; }
.dae-sec-title, .dae-sub-title { font-size: var(--an-text-xs); font-weight: 600; color: var(--an-muted-foreground); }
.dae-sub-title { margin-top: 2px; }
.dae-sec-hint { font: var(--an-font-caption); color: var(--an-muted-foreground); }
.dae-input, .dae-select, .dae-textarea {
  box-sizing: border-box;
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
}
.dae-input:focus, .dae-select:focus, .dae-textarea:focus {
  outline: 1px solid var(--an-primary);
  outline-offset: -1px;
}
.dae-preset-row .dae-select { flex: 1 1 auto; }
.dae-preset-save-row .dae-input { flex: 1 1 auto; }
.dae-textarea { width: 100%; resize: vertical; }
.dae-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--an-text-xs); }
.dae-btn {
  flex: 0 0 auto;
  padding: 4px 8px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
  cursor: pointer;
}
.dae-btn:hover:not(:disabled) { background: var(--an-hover); }
.dae-btn:disabled { opacity: 0.5; cursor: default; }
.dae-btn--ghost { background: transparent; border-color: transparent; }
.dae-btn--sm { padding: 2px 6px; }
.dae-status { font: var(--an-font-caption); color: var(--an-primary); }
.dae-io-box { display: flex; flex-direction: column; gap: 4px; }
.dae-quick-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.dae-quick-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dae-quick-label { font-size: var(--an-text-xs); color: var(--an-muted-foreground); }

.dae-theme-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
.dae-theme-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 4px 2px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-card);
  color: var(--an-card-foreground);
  cursor: pointer;
  font: var(--an-font-caption);
}
.dae-theme-card:hover { border-color: var(--an-primary); background: var(--an-hover); }
.dae-theme-preview {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  width: 34px;
  height: 28px;
  gap: 4px;
}
.dae-theme-bar { display: block; height: 4px; width: 80%; background: var(--an-primary); border-radius: var(--an-radius-xs); }
.dae-theme-dot { display: block; height: 6px; width: 55%; background: var(--an-border-strong); border-radius: var(--an-radius-xs); }
.dae-theme-name { font-size: var(--an-text-xs); line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }

.dae-focus-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--an-primary);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
}
.dae-focus-head { display: flex; align-items: center; justify-content: space-between; }
.dae-focus-name { font: var(--an-font-title); font-weight: 600; color: var(--an-card-foreground); }
.dae-focus-sel {
  font-size: var(--an-text-xs);
  color: var(--an-muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dae-seg-row { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.dae-seg {
  padding: 4px 6px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-card);
  color: var(--an-muted-foreground);
  font: var(--an-font-caption);
  cursor: pointer;
}
.dae-seg.is-on { border-color: var(--an-primary); color: var(--an-primary); background: var(--an-hover); }

.dae-skin-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
.dae-skin-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  min-height: 62px;
  padding: 5px 3px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-card);
  color: var(--an-card-foreground);
  cursor: pointer;
  overflow: hidden;
}
.dae-skin-card:hover { border-color: var(--an-primary); background: var(--an-hover); }
.dae-skin-stage { display: flex; align-items: center; justify-content: center; min-height: 32px; max-width: 100%; pointer-events: none; }
.dae-skin-chip { font-size: 12px; line-height: 1.2; max-width: 76px; }
.dae-skin-name { font-size: var(--an-text-xs); color: var(--an-card-foreground); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dae-skin-del {
  position: absolute;
  top: 0;
  right: 3px;
  padding: 0 3px;
  color: var(--an-muted-foreground);
  font-size: var(--an-text-xs);
  cursor: pointer;
}
.dae-skin-del:hover { color: var(--an-primary); }

.dae-skin-save-row { display: flex; align-items: center; gap: 5px; }
.dae-skin-save-row .dae-input { flex: 1 1 auto; }
.dae-check-line { display: flex; align-items: center; gap: 4px; font: var(--an-font-caption); color: var(--an-muted-foreground); cursor: pointer; }

.dae-swatch-label { flex: 0 0 30px; font-size: var(--an-text-xs); color: var(--an-muted-foreground); }
.dae-dot {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  min-width: 0;
  padding: 0;
  border: 1px solid var(--an-border-strong);
  border-radius: var(--an-radius-pill);
  cursor: pointer;
}
.dae-dot.is-on { outline: 2px solid var(--an-primary); outline-offset: 1px; }
.dae-mini-clear {
  margin-left: auto;
  padding: 1px 5px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-xs);
  background: transparent;
  color: var(--an-muted-foreground);
  font: var(--an-font-caption);
  cursor: pointer;
}
.dae-range { flex: 1 1 auto; min-width: 0; accent-color: var(--an-primary); }
.dae-num-badge { flex: 0 0 auto; min-width: 34px; text-align: right; font: var(--an-font-caption); color: var(--an-card-foreground); }

.dae-chip-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.dae-chip {
  padding: 3px 7px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-card);
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
  cursor: pointer;
}
.dae-chip:hover { background: var(--an-hover); }
.dae-chip.is-on { border-color: var(--an-primary); color: var(--an-primary); }
.dae-focus-hide { width: 100%; justify-content: center; }

.dae-module-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-card);
}
.dae-hint-line { font: var(--an-font-caption); color: var(--an-muted-foreground); }

.dae-adv { border-top: 1px solid var(--an-border); padding-top: 4px; }
.dae-adv > summary { cursor: pointer; font: var(--an-font-caption); color: var(--an-muted-foreground); padding: 4px 0; }
.dae-adv-body { display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }
.dae-rule {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
}
.dae-rule-head .dae-input { flex: 1 1 auto; }
.dae-decl-row { display: flex; align-items: center; gap: 4px; }
.dae-decl-prop { flex: 0 0 38%; }
.dae-decl-val { flex: 1 1 auto; }
.dae-empty { font: var(--an-font-caption); color: var(--an-muted-foreground); }
</style>
