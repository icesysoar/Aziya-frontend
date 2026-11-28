/**
 * sandbox-scope.ts — 包代码在 apply(scope) 里能拿到什么。一句话：**包只能登记清理，不能自己拆房子。**
 * CapabilityScope 三个成员里 dispose 只有装载器该持有（生命周期归装载器：define/load/unload/级联挂起/自动重载）——
 * 包若能在 apply 里调 scope.dispose()，就能在被装载的当口把自己撤掉：池里还留着记录、注册表已清空，
 * 除了 verifyZeroResidue 没人知道发生了半卸载。本模块把这个边界写成类型，让「拿不到」在编译期就成立。
 * 为什么是纯类型而不是运行时 Proxy：本期包全是编译期静态 TS 模块（进仓就过 R1-R18 与 review），
 * 真正需要运行时不信任的动态执行路径还没开通（PackageSpec.code 只留 fail-closed 桩），
 * 存量包实测对 dispose 零命中 ⇒ 两种做法在本期威胁模型下保证等价，而 Proxy 是白加的运动部件。
 * 等 new Function realm 真上线那期：类型收窄继续留着（挡静态包）+ Proxy 再叠一层（挡动态代码拿 scope 之外的东西）。
 * 与 QA4 权限沙箱正交、两层都要：QA4（node-package/permissions.ts）管「能力」能不能调网络/文件/python/llm，
 * 本模块管「触达」= 包代码手里握着哪些对象。叶子模块：只有类型、零运行时导出，任何环境可安全引用。
 */
import type { CapabilityScope } from './core-capability-scope.ts'
/**
 * 交给 apply(scope) 的那一份 scope：只保留登记清理的能力。
 *
 * 装载器内部仍持有完整 CapabilityScope 并在卸载时调 dispose()，这里是**结构子类型**而非拷贝：
 * 直接把真 scope 传进去即可（CapabilityScope 天然满足 SandboxScope），运行时零包装零开销。
 */
export type SandboxScope = Pick<CapabilityScope, 'effect' | 'disposed'>
