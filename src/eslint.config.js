import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'

/**
 * eslint.config.js — 首轮体检配置（2026-09-26）
 * 后缀：原为 eslint.config.mjs，换 .js —— package.json 已声明 "type":"module"，
 * .js 本来就是 ESM，而 ESLint v9 扁平配置默认找 eslint.config.js，于是少一个特例形状。
 * ============================================================================
 * 定位：**观察用，不进闸**。10 万行存量代码一次性上 lint 必然产出海量改动，
 * 直接把 'error' 接进 gate / pre-commit 只会教会大家 `git commit --no-verify`。
 * 口径：只挑「真错」和「几乎零成本的 hygiene」——
 *   · 风格/格式一律不管（交给编辑器与 .gitattributes，本来也不该由 eslint 管）；
 *   · `any` / 非空断言在本仓是**有记录的还账面**（与 verify:nodes 的 R11 @ts-nocheck 预算
 *     同源），只 warn 计数，等债降到阈值再逐条升 error；
 *   · @ts-nocheck 不在这里重复记账（见下 ban-ts-comment: off），避免把 110 条已知债
 *     混进本轮真正要看的量；
 *   · 未使用变量忽略 `_` 前缀（本仓有 `_xxx` 标「刻意保留」的惯例，如 server.ts 的
 *     _MCP_SEED_RETIRED）。
 * 跑法：npm run lint ／ npm run lint:fix（**先别对全仓跑 --fix**）。
 * ============================================================================
 */

/** Node 侧全局（发给 vendor/ 那几支手写 .js/.cjs/.mjs；理由见文件末尾那个配置块的注释）。 */
const NODE_GLOBALS = {
  require: 'readonly',
  module: 'writable',
  exports: 'writable',
  __dirname: 'readonly',
  __filename: 'readonly',
  process: 'readonly',
  console: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  WebAssembly: 'readonly',
  globalThis: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  queueMicrotask: 'readonly',
}

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'dist-electron/**',
      'src/electron/out/**',
      'coverage/**',
      '.workbuddy/**',
      'data/**',
      '*.config.ts',
      // ── 2026-10-08 补：生成物与临时目录不是源码，量它们等于把仪器读数污染成不可用 ──
      // 实测这一批占了 1215 条 error 里的 909 条，其中 547 条 no-undef 出自**一个**文件：
      // src/mock/mock-server.bundle.mjs（1.9MB，esbuild 即时打包的 mock 后端产物，.gitignore:100 已挡）。
      // 判据按形状而不是按名字（.gitignore:107 同一条教训）：*.bundle.mjs 而不是那一个文件名。
      '**/*.bundle.mjs',
      // 临时目录两种形状都要挡：`.gitignore:51` 的 `/.tmp-*/` 只认带连字符的，
      // 于是 `mkdtemp` 风格的 `.tmp/`（无连字符）从两边都漏了出去 —— git status 里永远是 `?? .tmp/`，
      // 而 tmp-gc 也扫不到它（它只找 `.tmp-*`）。
      '.tmp/**',
      '.tmp-*/**',
      // vite/vitest 的 timestamp 残留（.gitignore:19-21 已挡，形状同上）
      '*.timestamp-*.mjs',
      // ── 2026-10-26 补：同一族漏的第二批，量出来比第一批还大 ──
      // 现读 `npx eslint .` 修语料前报 22343 条（16076 error / 6267 warning），其中 **15108 条（68%）出自产物**：
      // `.trash/`、`build/`、`dist-run*/`、`system-seed/` 这四格就吃掉 744 只文件，
      // 最重的单只是 `build/mock-server.js`（3551 条）。挡掉之后同一支命令报 **5909 条（418 error / 5491 warning，875 只文件）**，
      // 剩下的都在 `src/**`（含 `src/node-packages/` 那些是真源码，没有被一起挡掉）。
      // 上一行不修，任何「编码规范有多少债」的读数都是不可用的，而拿着它做的决定都是错的。
      // 判据仍按形状不按名字：这些目录里被 git 跟踪的只有 README（`git ls-files` 现读），
      // 生成的包体是 `*.mjs` / `*.js`，所以挡整个目录不会藏掉任何一份人手写的源码。
      'build/**',
      'dist-run/**',
      'dist-run2/**',
      'release/**',
      'win-dist/**',
      'generated-images/**',
      '.trash/**',
      'node-packages/**',
      'system-seed/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],

  {
    files: ['**/*.ts', '**/*.tsx', '**/*.vue'],
    rules: {
      'no-unused-vars': 'off',
      // no-undef 在 TS/Vue 项目里是纯噪音（394 条）：标识符是否未定义由 tsc 负责，
      // eslint 这份不认识 import.meta / 全局类型 / SFC 作用域。typescript-eslint 官方也建议关。
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-non-null-assertion': 'warn',
      '@typescript-eslint/no-empty-object-type': 'off',
      // @ts-nocheck 的账由 verify:nodes R11 预算（只许减不许增）统一管；eslint 再报一遍
      // 只会让 110 条已知债淹没本轮真正要看的新问题。
      '@typescript-eslint/ban-ts-comment': 'off',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-prototype-builtins': 'off',
      // 存量 .vue 模板的格式类噪音，首轮不作为账
      'vue/multi-word-component-names': 'off',
      'vue/no-v-html': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/html-indent': 'off',
      'vue/attributes-order': 'off',
    },
  },

  /**
   * .vue 必须单独把 parser 钉死：上一版这里只设了 ecmaVersion/sourceType/globals，
   * 结果把 pluginVue 装好的 vue-eslint-parser 覆盖回 espree，96 个 .vue 全部
   * "Parsing error: The keyword 'interface' is reserved"（<script lang="ts"> 没走 TS 解析）。
   * 那不是代码问题，是体检仪器接错线 —— 会得出「Vue 侧零违规」的假结论。
   */
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        ecmaVersion: 'latest',
        sourceType: 'module',
        extraFileExtensions: ['.vue'],
      },
    },
  },

  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { window: 'readonly', document: 'readonly', console: 'readonly', process: 'readonly' },
    },
  },

  /**
   * 手写的 .js / .cjs / .mjs 必须自己给 Node 全局（2026-10-08 补）。
   * 上面那组 globals 只发给 ts/tsx，而 no-undef 也只对 ts/tsx/vue 关掉 —— 于是
   * `vendor/esbuild-inproc/`（进程内 esbuild 替身，本仓在受限沙箱里能跑测试的唯一原因）
   * 里的 require / module / URL / WebAssembly 全被报成未定义。
   * 这与本文件 .vue 那段是同一条教训：**仪器接错线会得出假结论**，只是这次假结论是
   * 「vendor 有 7 条错」而不是「Vue 侧零违规」。
   * 刻意不装 `globals` 包（本仓没有这个直接依赖），按既有风格点名要用的那几个。
   */
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: NODE_GLOBALS,
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: NODE_GLOBALS,
    },
    rules: {
      // .cjs 里 require 就是正确写法，不是待迁移的旧形状
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
)
