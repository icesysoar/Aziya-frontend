// 门槛唯一读口：数值只从 region-gates.json 来；旋钮只能加严，不得松到平台红线之外。
import { gateFor } from "./thresholds.js";
import { num } from "../lib/adapters/num.js";
const absent = (v) => v === undefined || v === null || v === '';
// 下限旋钮：表值是地板，旋钮只能抬高
const floorOf = (base, knob) => absent(knob) ? base : Math.max(base, num(knob, base));
// 上限旋钮：表值是天花板，旋钮只能压低
const ceilOf = (base, knob) => absent(knob) ? base : Math.min(base, num(knob, base));
export function gateLine(region, delay, knobs = {}) {
    const g = gateFor(region, delay);
    return {
        sh: floorOf(g.sh, knobs.sharpeMin),
        fit: floorOf(g.fit, knobs.fitnessMin),
        y2: floorOf(g.y2, knobs.twoYearMin),
        to: ceilOf(g.to, knobs.turnoverMax),
        toMin: floorOf(g.to_min, knobs.turnoverMin),
        sc: ceilOf(g.sc, knobs.selfCorrMax),
        pc: ceilOf(g.pc, knobs.prodCorrMax),
        basis: g.basis,
    };
}
