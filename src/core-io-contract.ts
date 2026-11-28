/**
 * io-contract.ts — 数据档案的落盘格式，一处定义（）
 * ============================================================================
 * 之前 `lib/data-io.ts` 与 `mock/data-io.ts` 各抄了一份类型标记与版本号，注释写着「改动
 * 必须两侧同改」；清单键名（sessions / channels / docs）更是写了七处：两侧各一遍，加上
 * 三域路由里的导出字面量与导入读取。手抄的同步迟早分叉，而分叉的表现不是报错，是用户在
 * 界面上看到「档案里没有任何可导入的数据」—— 数据入口那一族最难查的那种静默失败。
 * 这一格是**格式**不是实现：动这里的字符串就等于让存量档案读不回来，属破兼容的改动。
 * 零依赖叶子（不能反过来从 `lib/data-io.ts` 取 —— 那只文件带着浏览器的 fetch / Blob）。
 */

export type IoDomain = 'sessions' | 'channels' | 'knowledge'

/** 档案里的类型标记：客户端校验、服务端导出与导入都读这一处 */
export const IO_KINDS: Record<IoDomain, string> = {
  sessions: 'openaziya.sessions',
  channels: 'openaziya.channels',
  knowledge: 'openaziya.knowledge',
}

/** 档案结构版本：导出写它，导入拿它挡住「比本应用更新的档案」 */
export const IO_DOC_VERSION = 1

/** 各域清单在档案对象里的键名（导出响应与导入请求体同名，两侧共用） */
export const IO_LIST_KEYS: Record<IoDomain, string> = {
  sessions: 'sessions',
  channels: 'channels',
  knowledge: 'docs',
}
