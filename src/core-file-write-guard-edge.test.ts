// @vitest-environment node
// core-file-write-guard-edge.test.ts — T4 / G-04：
// core-file-write-guard.ts 的 UTF-8 字节计数、路径形态与 20MB 边界/异常分支守卫。
import { describe, expect, it } from 'vitest'
import {
  MAX_TEXT_WRITE_BYTES,
  isAbsoluteWritePath,
  utf8ByteLength,
  validateTextWrite,
  type TextWriteVerdict,
} from './core-file-write-guard.ts'

const ABS = '/tmp/aziya-guard-edge.txt'

function expectRejected(verdict: TextWriteVerdict, reasonFragment: string, why: string): void {
  expect(verdict.ok, `${why}：应返回 ok:false，实际 ${JSON.stringify(verdict)}`).toBe(false)
  if (!verdict.ok) {
    expect(typeof verdict.error, `${why}：error 必须是字符串`).toBe('string')
    expect(verdict.error.length, `${why}：error 不能为空，必须给出可读中文原因`).toBeGreaterThan(0)
    expect(verdict.error, `${why}：原因应包含「${reasonFragment}」，实际「${verdict.error}」`).toContain(reasonFragment)
  }
}

describe('core-file-write-guard：utf8ByteLength 精确字节计数', () => {
  it('ASCII / 2 字节 / 3 字节 / 4 字节 emoji 与合法代理对的精确字节数', () => {
    expect(utf8ByteLength(''), '空串应为 0 字节').toBe(0)
    expect(utf8ByteLength('Az09'), '4 个 ASCII 字符应各占 1 字节').toBe(4)
    expect(utf8ByteLength('é'), 'U+00E9 在 0x80~0x7FF，应占 2 字节').toBe(2)
    expect(utf8ByteLength('中'), 'U+4E2E 属 BMP 三字节区，应占 3 字节').toBe(3)
    expect(utf8ByteLength('😀'), 'U+1F600 emoji 由代理对编码，应占 4 字节').toBe(4)
    expect(utf8ByteLength('\uD83D\uDE00'), '显式合法高+低代理对应占 4 字节，与 😀 一致').toBe(4)
    expect(utf8ByteLength('Aé中😀'), '混合字符串 1+2+3+4 应合计 10 字节').toBe(10)
    expect(utf8ByteLength('A\uD83D\uDE00é'), '显式代理对与多字节混排应为 1+4+2=7 字节').toBe(7)
  })

  it('孤立高代理与孤立低代理均按 3 字节计数，且不吞掉后续码元', () => {
    expect(utf8ByteLength('\uD800'), '孤立高代理 U+D800 无低代理跟随，应计 3 字节').toBe(3)
    expect(utf8ByteLength('\uDBFF'), '孤立高代理 U+DBFF 应计 3 字节').toBe(3)
    expect(utf8ByteLength('\uDC00'), '孤立低代理 U+DC00 应计 3 字节').toBe(3)
    expect(utf8ByteLength('\uDFFF'), '孤立低代理 U+DFFF 应计 3 字节').toBe(3)
    expect(utf8ByteLength('\uD800A'), '高代理后接 ASCII 不可配对，应为 3+1=4 字节').toBe(4)
    expect(utf8ByteLength('\uDC00\uD800'), '低代理在前不可与后续高代理配对，应为 3+3=6 字节').toBe(6)
    expect(utf8ByteLength('A\uD800\uDC00\uDC00B'), '1+合法代理对4+孤立低代理3+1 应合计 9 字节').toBe(9)
  })
})

describe('core-file-write-guard：isAbsoluteWritePath 绝对路径形态', () => {
  it('空串与 null/undefined/数字/对象等非字符串输入一律拒绝', () => {
    const badInputs: Array<[string, unknown]> = [
      ['空串', ''], ['null', null], ['undefined', undefined],
      ['数字 0', 0], ['数字 42', 42], ['NaN', NaN],
      ['对象', {}], ['数组', []], ['布尔 true', true],
    ]
    for (const [label, bad] of badInputs) {
      expect(isAbsoluteWritePath(bad), `${label} 不是字符串绝对路径，必须判 false`).toBe(false)
    }
  })

  it('相对路径、盘符无斜杠、非字母盘符与前导空格一律拒绝', () => {
    const badPaths = [
      'a.txt', './a.txt', '../a.txt', 'tmp/a.json',
      'C:', 'c:', 'C:a.txt', '1:\\a.txt', 'CC:\\a.txt', ' c:/a.txt',
    ]
    for (const p of badPaths) {
      expect(isAbsoluteWritePath(p), `相对路径或缺斜杠盘符「${p}」必须判 false`).toBe(false)
    }
  })

  it('POSIX 根与 Windows 盘符（大小写、反斜杠/正斜杠）通过', () => {
    const goodPaths = [
      '/', '/tmp/a.json', '/a',
      'C:\\tmp\\a.json', 'c:\\tmp\\a.json', 'C:/tmp/a.json', 'c:/tmp/a.json', 'Z:/', 'D:\\',
    ]
    for (const p of goodPaths) {
      expect(isAbsoluteWritePath(p), `合法绝对路径「${p}」应判 true`).toBe(true)
    }
  })

  it('UNC 双反斜杠通过，单反斜杠拒绝', () => {
    expect(isAbsoluteWritePath('\\\\server\\share\\a.json'), 'UNC 双反斜杠路径应判 true').toBe(true)
    expect(isAbsoluteWritePath('\\\\server\\share'), 'UNC 根共享路径应判 true').toBe(true)
    expect(isAbsoluteWritePath('\\server\\share\\a.json'), '单反斜杠是相对路径，应判 false').toBe(false)
    expect(isAbsoluteWritePath('\\tmp\\a.json'), '单反斜杠不能当 POSIX 根或 UNC，应判 false').toBe(false)
  })
})

describe('core-file-write-guard：validateTextWrite 20MB 边界与异常输入', () => {
  it('恰好 MAX_TEXT_WRITE_BYTES 字节的 ASCII 文本通过', () => {
    const exact = 'a'.repeat(MAX_TEXT_WRITE_BYTES)
    expect(utf8ByteLength(exact), 'ASCII 串字节数应精确等于 20MB').toBe(MAX_TEXT_WRITE_BYTES)
    expect(validateTextWrite(ABS, exact), '恰好 20MB 不应被上限拒绝，应返回 ok:true').toEqual({ ok: true })
  })

  it('MAX_TEXT_WRITE_BYTES + 1 字节的 ASCII 文本拒绝且原因含「20MB」', () => {
    const over = 'a'.repeat(MAX_TEXT_WRITE_BYTES + 1)
    expect(utf8ByteLength(over), '超限串字节数应为 20MB+1').toBe(MAX_TEXT_WRITE_BYTES + 1)
    expectRejected(validateTextWrite(ABS, over), '20MB', 'ASCII 20MB+1 字节')
  })

  it('多字节文本在精确 20MB 边界与 +1 字节处的判定正确', () => {
    expect(MAX_TEXT_WRITE_BYTES % 3, '20MB 对 3 字节字符的余数应为 2，需用 2 字节字符补齐').toBe(2)
    const exactMulti = '中'.repeat(Math.floor(MAX_TEXT_WRITE_BYTES / 3)) + 'é'
    expect(utf8ByteLength(exactMulti), '中×N + é 的字节数应恰好等于 20MB').toBe(MAX_TEXT_WRITE_BYTES)
    expect(validateTextWrite(ABS, exactMulti), '恰好 20MB 的 3/2 字节混合文本应通过').toEqual({ ok: true })
    expect(utf8ByteLength(exactMulti + 'a'), '再追加 1 个 ASCII 字符应为 20MB+1 字节').toBe(MAX_TEXT_WRITE_BYTES + 1)
    expectRejected(validateTextWrite(ABS, exactMulti + 'a'), '20MB', '多字节 20MB+1 字节')

    expect(MAX_TEXT_WRITE_BYTES % 4, '20MB 可被 4 字节代理对整除').toBe(0)
    const exactEmoji = '😀'.repeat(MAX_TEXT_WRITE_BYTES / 4)
    expect(utf8ByteLength(exactEmoji), '4 字节 emoji×N 的字节数应恰好等于 20MB').toBe(MAX_TEXT_WRITE_BYTES)
    expect(validateTextWrite(ABS, exactEmoji), '恰好 20MB 的 emoji 文本应通过').toEqual({ ok: true })
    expectRejected(validateTextWrite(ABS, exactEmoji + '中'), '20MB', 'emoji 20MB + 3 字节')
  })

  it('非字符串内容（null/undefined/数组/对象/数字/布尔）拒绝并给出可读原因', () => {
    const badTexts: Array<[string, unknown]> = [
      ['null', null], ['undefined', undefined], ['数组 []', []], ['数组 ["a"]', ['a']],
      ['对象 {}', {}], ['对象 {text:"a"}', { text: 'a' }],
      ['数字 0', 0], ['数字 123', 123], ['布尔 true', true],
    ]
    for (const [label, bad] of badTexts) {
      expectRejected(validateTextWrite(ABS, bad as unknown), '字符串', `内容为 ${label}`)
    }
  })

  it('非法路径优先拒绝，合法路径下空字符串内容通过', () => {
    expectRejected(validateTextWrite('relative/a.txt', 'x'), '绝对路径', '相对路径应先被绝对路径判据拦下')
    expectRejected(validateTextWrite(null, 123 as unknown), '绝对路径', '路径与内容同时非法时应先报路径错误')
    expect(validateTextWrite(ABS, ''), '合法绝对路径下空字符串内容应通过').toEqual({ ok: true })
  })
})
