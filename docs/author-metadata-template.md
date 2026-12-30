# 作者元数据模板（极简清单）

> 本文件由 `scripts/render-author-docs.mjs::renderAuthorDocs` 从 `src/author-metadata-schema.ts` 与 `src/hda-appearance-registry.ts` 真实实现渲染；校验入口 `scripts/check-author-artifacts.mjs`。

## A1-四字段必填

一份作者极简清单只声明四件事，四字段全部必填：`workflow`（六个工作流闭表之一）、`requirements`（非空需求列表）、`dataFlow`（非空数据流转映射列表）、`appearance`（四套原版外观档之一或 `null`）。`appearance` 是显式必填字段：校验器用 `hasOwnProperty` 检查字段是否存在，缺字段报「缺 appearance（外观档选择必填，无档须显式 null）」；无外观档的工作流必须显式写 `null`，不得省略、不得猜测默认值。

`whitelistOverrides` 为可选对象；未声明时 `parseAuthorManifest` 归一化为四格齐全的空覆盖（`panelVariants: []`、`metrics: {}`、`semanticRoles: []`、`accentToken` 取本档默认强调色或 `null`）。`validateAuthorManifest(raw)` 返回全部错误数组（空数组 = 合规），`parseAuthorManifest(raw)` 先校验、有错即抛「作者极简清单判红：…」，通过后返回深度冻结的归一化清单；二者均为纯函数、入参只读、不写全局状态。

## A2-闭表事实来源

闭表不另立副本，唯一真相源如下：

- 六个工作流闭表 `PARTICLE_WORKFLOWS`（值：dsh、chat、evox、workbuddy、trae、orca）与六类事件闭表 `PARTICLE_EVENT_KINDS`（值：session、message、input、tool、context、file）来自 `src/core-particle-schema.ts`；`AUTHOR_WORKFLOWS` 直接复用 `PARTICLE_WORKFLOWS`，不另抄副本。
- 六个工作流字段分派口径（旧事件字段 → aziya.geo.v1 point 属性）见 `src/core-workflow-adapters.ts`；作者清单的 `dataFlow[].kind` 必须落六类事件闭表。
- 四套原版 HDA 外观档闭表、面板变体白名单、度量白名单与语义 token 角色白名单来自 `src/hda-appearance-registry.ts`。
- 外观全归壳、档外硬编码色值与私有 CSS 变量判红见 `node-packages/PACKAGE-CONTRACT.md` §9.4.1。

闭表外的一律判红，不静默降级、不自动改写。

## A3-需求与映射结构

- `requirements` 必须是非空数组；每项含 `requirements[].id`（正则 `^[a-z][a-z0-9._-]*$`，清单内唯一）与 `requirements[].text`（非空一句话描述，必填）。
- `dataFlow` 必须是非空数组；每项含 `dataFlow[].source`、`dataFlow[].target`、`dataFlow[].kind`。
- `dataFlow[].source` 是工作流原始事件字段路径，只允许点分或数组下标形式（正则 `^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*|\[\d+\])*$`，不区分大小写），同一清单内 source 不得重复。
- `dataFlow[].target` 必须命中白名单 `AUTHOR_DATA_FLOW_TARGETS`（T3 通用事件字段 ∪ aziya.geo.v1 point 属性名）：id、kind、workflow、step、ts、age、weight、name、payload、v、Cd、P；白名单外一律判红（target 不在白名单）。
- `dataFlow[].kind` 必须命中六类事件闭表 `PARTICLE_EVENT_KINDS`（session、message、input、tool、context、file），闭表外判红。

受控映射在 S10/S11 落地：`buildFieldMap` 由作者清单编译 `aziya.geo.v1` 映射表，`migrateToParticleCarrier` 依映射把旧工作流事件迁成载体；作者清单不直接写 CSS、不写硬编码色值、不定义私有 CSS 变量。

## A4-外观档与无档规则

四套原版外观档闭表 `AUTHOR_APPEARANCE_PROFILES`（与 `HDA_APPEARANCE_PROFILE_IDS` 同源）：dsh、workbuddy、evox、trae。有档工作流的 `appearance` 必须等于 `workflow` 本身（dsh→dsh、workbuddy→workbuddy、evox→evox、trae→trae），不一致报「appearance 与 workflow 不一致」。

chat / orca 属于六个工作流但没有 HDA 外观档，`appearance` 必须显式写 `null`；若给非 null 档名报「workflow chat 无 HDA 外观档，appearance 必须为 null」。未知档名报「未知外观档」；有档工作流若写 `appearance: null` 报「workflow <id> 必须选择对应外观档 appearance」。外观档选择只认闭表与 null，禁止猜测、禁止省略。

## A5-白名单覆盖四格

`whitelistOverrides` 只允许四个键（`AUTHOR_WHITELIST_OVERRIDE_KEYS`）：panelVariants、metrics、semanticRoles、accentToken；多一格即报「未知覆盖键」判红。规则来自 `src/author-metadata-schema.ts::validateAuthorManifest`：

- `panelVariants`：非空数组且不重复，每项必须过 `isAllowedHdaPanelVariant`（白名单 = 规范四槽 ∪ 官方面板九型）。
- `metrics`：非空对象，每个键必须落在 `HDA_METRIC_WHITELIST.keys` 且值过 `isAllowedHdaMetric`（对应枚举值或白名单壳度量 token）。
- `semanticRoles`：非空数组且不重复，每项须在 `HDA_SEMANTIC_TOKEN_ROLES` 内且本档可经 `resolveHdaSemanticToken` 解析出壳语义 token。
- `accentToken`：必须是本档壳语义 token，恰等于 `resolveHdaSemanticToken(profile, 'accent')`，不得跨档。

无档时禁覆盖：`appearance 为 null 时不允许白名单覆盖`（四格任一键出现即判红）。S14 外观档生成器 `src/hda-appearance-generator.ts` 只在白名单四格内允许 DIY，沿 S9 四类插槽解析与壳原版基线合成外观档，不产出 CSS 声明、不写硬编码色值、不定义私有 CSS 变量；四格之外越权一律判红不静默降级。

## A6-合法清单示例

以下 JSON 示例通过 `validateAuthorManifest` 校验（返回空错误数组），可直接交给 `parseAuthorManifest` 得到深度冻结的归一化清单；S14 外观档生成器会再沿 S9 四类插槽解析与壳原版基线合成外观档：

```json
{
  "workflow": "dsh",
  "requirements": [
    {
      "id": "dsh.r1",
      "text": "会话流转为粒子"
    },
    {
      "id": "dsh.r2",
      "text": "流式消息进对话区"
    }
  ],
  "dataFlow": [
    {
      "source": "type",
      "target": "kind",
      "kind": "message"
    },
    {
      "source": "sessionId",
      "target": "name",
      "kind": "session"
    },
    {
      "source": "content",
      "target": "payload",
      "kind": "message"
    },
    {
      "source": "ts",
      "target": "ts",
      "kind": "message"
    }
  ],
  "appearance": "dsh",
  "whitelistOverrides": {
    "panelVariants": [
      "sessionList",
      "conversation"
    ],
    "metrics": {
      "density": "compact"
    },
    "semanticRoles": [
      "accent"
    ],
    "accentToken": "var(--an-el-deepseek-accent)"
  }
}
```

校验口径：`validateAuthorManifest(raw)` 返回全部错误（空数组 = 合规），`parseAuthorManifest(raw)` 有错即抛、通过后深度冻结；以上示例的四格覆盖只使用壳白名单与 `--an-*` 语义 token，无硬编码色值、无私有 CSS 变量。
