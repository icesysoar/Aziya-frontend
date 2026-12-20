import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { bundledNodeName, bundledNodePath } from './core-node-runtime.ts'

describe('bundled node runtime path', () => {
  it('uses node.exe on windows and node on linux/darwin', () => {
    expect(bundledNodeName('win32')).toBe('node.exe')
    expect(bundledNodeName('linux')).toBe('node')
    expect(bundledNodeName('darwin')).toBe('node')
  })

  it('resolves the runtime file under resources for each platform', () => {
    expect(bundledNodePath('/opt/Aziya/resources', 'linux')).toBe(path.join('/opt/Aziya/resources', 'node'))
    expect(bundledNodePath('/opt/Aziya/resources', 'win32')).toBe(path.join('/opt/Aziya/resources', 'node.exe'))
  })
})
