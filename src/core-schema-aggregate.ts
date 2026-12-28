/**
 * core-schema-aggregate.ts — T09：schema 聚合接线点（TypedCarrier 转正，子项1）。
 * ============================================================================
 * 为什么要有这个模块：chat / imagegen 两域的 schema 住在独立模块（schema-chat.ts /
 * schema-imagegen.ts），注册靠 import 副作用；此前没有任何启动路径装载它们，注册
 * 从未在应用里生效。wq.alpha 的先例是注册表自带定义（core-schema-registry.ts 末尾），
 * 注册表被谁先装载是自由的 —— 所以聚合只能住在这两域模块与注册表**之外**：
 * 若把 import 直接塞进 core-schema-registry.ts，注册表先装载时 schema-chat 会在
 * `registry` 常量初始化前调用 defineSchema（TDZ），整条加载链炸掉。
 *
 * 装载次序即语义：先注册表（wq.alpha 落表）→ 再各域 schema（登进同一张表）。
 * 应用启动路径（sys-main.ts）装载本模块 ⇒ getSchema 四域全取；单测/后端按需装载。
 * 注册表自身的定义一字未动，这里只追加 import。
 */
import './core-schema-registry.ts'
import './schema-chat.ts'
import './schema-imagegen.ts'

export { defineSchema, getSchema } from './core-schema-registry.ts'
export type { Schema, SchemaField, SchemaFieldType } from './core-schema-registry.ts'
