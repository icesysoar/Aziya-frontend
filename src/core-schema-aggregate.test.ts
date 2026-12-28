// @vitest-environment node
/**
 * core-schema-aggregate.test.ts — T09 子项1：聚合接线（TypedCarrier 转正）。
 * schema-chat.ts / schema-imagegen.ts 的注册副作用经聚合点生效：
 * import 聚合点后 getSchema 可取到四域 schema（含注册表自带的 wq.alpha）。
 */
import { describe, expect, it } from 'vitest'
import { defineSchema, getSchema } from './core-schema-registry.ts'
import './core-schema-aggregate.ts'

describe('T09 · 聚合接线：import 聚合点后 getSchema 可取', () => {
  it('1. chat 域三份 schema 可取（schema-chat.ts 的注册副作用生效）', () => {
    expect(getSchema('chat.message')?.name).toBe('chat.message')
    expect(getSchema('chat.session')?.name).toBe('chat.session')
    expect(getSchema('chat.context')?.name).toBe('chat.context')
    expect((getSchema('chat.message')?.fields.length ?? 0)).toBeGreaterThan(0)
    expect((getSchema('chat.session')?.fields.length ?? 0)).toBeGreaterThan(0)
    expect((getSchema('chat.context')?.fields.length ?? 0)).toBeGreaterThan(0)
  })

  it('2. imagegen 域 schema 可取（schema-imagegen.ts 的注册副作用生效）', () => {
    expect(getSchema('imagegen.artifact')?.name).toBe('imagegen.artifact')
    expect((getSchema('imagegen.artifact')?.fields.length ?? 0)).toBeGreaterThan(0)
  })

  it('3. wq 域 wq.alpha 不受聚合接线影响（注册表自身定义一字未动）', () => {
    expect(getSchema('wq.alpha')?.name).toBe('wq.alpha')
    expect((getSchema('wq.alpha')?.fields.length ?? 0)).toBeGreaterThanOrEqual(20)
  })

  it('4. 注册表语义未被放宽：重名注册仍抛错，未注册名仍取不到', () => {
    expect(() => defineSchema('chat.message', [{ name: 'x', type: 'string' }])).toThrow()
    expect(getSchema('chat.message')?.name).toBe('chat.message')
    expect(getSchema('no.such.schema')).toBeUndefined()
  })
})
