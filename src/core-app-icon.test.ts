import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appIconName, appIconPath } from './core-app-icon.ts'

describe('app icon path', () => {
  it('uses ico on windows and packaged png icon set elsewhere', () => {
    expect(appIconName('win32')).toBe('app-icon.ico')
    expect(appIconName('linux')).toBe(path.join('icons', '256x256.png'))
    expect(appIconName('darwin')).toBe(path.join('icons', '256x256.png'))
  })

  it('resolves icon path from dist-electron / app.asar base dir', () => {
    expect(appIconPath('/app/dist-electron', 'linux')).toBe(path.join('/app/dist-electron', 'icons', '256x256.png'))
    expect(appIconPath('/app/dist-electron', 'win32')).toBe(path.join('/app/dist-electron', 'app-icon.ico'))
  })
})
