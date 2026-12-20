/** 关键入站端口里有任何一个非空 → pass；全空 → empty（除非节点自有产出 passWhenAllEmpty）。 */
export function execStatusOf(ports, opts) {
    const hasAny = ports.some((p) => Array.isArray(p) ? p.length > 0 : (p !== undefined && p !== null && p !== ''));
    return hasAny ? 'pass' : (opts?.passWhenAllEmpty ? 'pass' : 'empty');
}
