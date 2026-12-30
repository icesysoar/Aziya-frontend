//! T10: Rust 求解器内核 PoC —— 与 `src/core-particle-solver.ts` (T4) 等价的确定性粒子步进。
//!
//! 语义对齐 T4：
//! - `age += dt`；`P += v * dt`（本结构体 `p` 即 T4 的 `P`）；
//! - 剩余寿命比例 `remain(a) = max(0, 1 - a / life)`；
//! - `weight' = (weight / remain(age)) * remain(age + dt)`（remain(age) > 0 时）；
//! - `age + dt >= life` 终止并从 point 层移除，存活点按原序压缩，同步 `detail_count`；
//! - 纯函数：输入只读、无时钟/随机数、不依赖键序，结果可按 f64 位模式逐位重现。
//!
//! 双目标接缝：`#[repr(C)]` 全 f64 `Particle` + `step_particles_raw_rs(&[Particle], ..)`，
//! WASM 下由 `wasm` 模块暴露线性内存视图入口，`feature = "napi"` 下由 `napi_bridge` 预留
//! napi-rs 绑定入口；均不引入任何外部 crate，离线可编译。

pub const PARTICLE_SOLVER_VERSION: &str = "particle-solver.v1";
pub const DEFAULT_PARTICLE_LIFE: f64 = 10.0;

/// 与 T4 `levels.point[i]` 的数值字段一一对应；`life` 为 NaN/非有限/<=0 时表示无点级覆盖。
#[repr(C)]
#[derive(Clone, Debug, PartialEq)]
pub struct Particle {
    pub id: f64,
    pub age: f64,
    pub v: [f64; 3],
    pub p: [f64; 3],
    pub weight: f64,
    pub life: f64,
    pub cd: [f64; 3],
}

impl Particle {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        id: f64,
        age: f64,
        v: [f64; 3],
        p: [f64; 3],
        weight: f64,
        life: f64,
        cd: [f64; 3],
    ) -> Self {
        Self { id, age, v, p, weight, life, cd }
    }
}

/// 与 T4 `DataCarrier` 的 point 层 + `detail[0].count` 对应（points 按升序 point 索引排列）。
#[derive(Clone, Debug, PartialEq)]
pub struct ParticleCarrier {
    pub points: Vec<Particle>,
    pub detail_count: usize,
}

impl ParticleCarrier {
    pub fn new(points: Vec<Particle>) -> Self {
        let detail_count = points.len();
        Self { points, detail_count }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StepOptions {
    /// 对应 T4 `options.life`；None 时用 `DEFAULT_PARTICLE_LIFE`
    pub life: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SolverError {
    InvalidDt,
    InvalidLife,
}

fn finite_or(value: f64, fallback: f64) -> f64 {
    if value.is_finite() {
        value
    } else {
        fallback
    }
}

fn finite_vec3(v: &[f64; 3]) -> [f64; 3] {
    if v.iter().all(|x| x.is_finite()) {
        *v
    } else {
        [0.0; 3]
    }
}

fn remaining_fraction(age: f64, life: f64) -> f64 {
    (1.0 - age / life).max(0.0)
}

/// 单个离散时间步（T4 `step_particles` 的 Rust 等价实现）。
pub fn step_particles_rs(
    input: &ParticleCarrier,
    dt: f64,
    options: StepOptions,
) -> Result<ParticleCarrier, SolverError> {
    if !dt.is_finite() || dt < 0.0 {
        return Err(SolverError::InvalidDt);
    }
    let default_life = match options.life {
        Some(life) => {
            if !life.is_finite() || life <= 0.0 {
                return Err(SolverError::InvalidLife);
            }
            life
        }
        None => DEFAULT_PARTICLE_LIFE,
    };

    // 纯函数：只克隆数值字段，不修改输入载体
    let mut points = Vec::with_capacity(input.points.len());
    let mut expired = false;
    for mut p in input.points.iter().cloned() {
        let age = finite_or(p.age, 0.0).max(0.0);
        let next_age = age + dt;
        let life = if p.life.is_finite() && p.life > 0.0 {
            p.life
        } else {
            default_life
        };
        if next_age >= life {
            expired = true;
            continue;
        }
        let weight = finite_or(p.weight, 1.0);
        let before = remaining_fraction(age, life);
        let base_weight = if before > 0.0 {
            weight / before
        } else {
            weight
        };
        let v = finite_vec3(&p.v);
        let pos = finite_vec3(&p.p);
        p.age = next_age;
        p.p = [pos[0] + v[0] * dt, pos[1] + v[1] * dt, pos[2] + v[2] * dt];
        p.weight = base_weight * remaining_fraction(next_age, life);
        points.push(p);
    }
    let detail_count = if expired { points.len() } else { input.detail_count };
    Ok(ParticleCarrier { points, detail_count })
}

/// 连续 `steps` 步后的终态（T4 `step_particles_many` 等价）。
pub fn step_particles_many_rs(
    input: &ParticleCarrier,
    steps: usize,
    dt: f64,
    options: StepOptions,
) -> Result<ParticleCarrier, SolverError> {
    let mut cur = step_particles_rs(input, dt, options)?;
    for _ in 1..steps {
        cur = step_particles_rs(&cur, dt, options)?;
    }
    Ok(cur)
}

/// 目标无关的切片入口：供 WASM / napi-rs 适配层直接复用，零外部依赖。
pub fn step_particles_raw_rs(
    input: &[Particle],
    dt: f64,
    default_life: Option<f64>,
) -> Result<Vec<Particle>, SolverError> {
    Ok(step_particles_rs(
        &ParticleCarrier::new(input.to_vec()),
        dt,
        StepOptions { life: default_life },
    )?
    .points)
}

/// 规范化位串：detail_count + 每个粒子的 13 个 f64 的 IEEE-754 大端位模式，
/// 用于逐位确定性与 T4 跨语言等价比对。
pub fn canonical_bits_rs(carrier: &ParticleCarrier) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(13 * 16 * carrier.points.len() + 16);
    let _ = write!(out, "{}:", carrier.detail_count);
    for (i, p) in carrier.points.iter().enumerate() {
        if i > 0 {
            out.push('|');
        }
        let fields = [
            p.id, p.age, p.v[0], p.v[1], p.v[2], p.p[0], p.p[1], p.p[2], p.weight, p.life,
            p.cd[0], p.cd[1], p.cd[2],
        ];
        for f in fields {
            let _ = write!(out, "{:016x}", f.to_bits());
        }
    }
    out
}

/// 对规范位串做 FNV-1a 64 哈希，便于与 T4 产出的黄金值比对。
pub fn canonical_hash_rs(carrier: &ParticleCarrier) -> String {
    let mut hash: u64 = 0xcbf29ce4_8422_2325;
    for byte in canonical_bits_rs(carrier).bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100_0000_01b3); // FNV-1a 64 prime = 1099511628211
    }
    format!("{hash:016x}")
}

/// WASM 目标接缝（std-only）：调用方在自身线性内存中提供输入/输出数组，
/// 返回存活粒子数；参数非法或输出容量不足返回 -1。
#[cfg(target_arch = "wasm32")]
pub mod wasm {
    use super::*;

    #[no_mangle]
    pub extern "C" fn step_particles_wasm(
        input: *const Particle,
        len: usize,
        out: *mut Particle,
        out_capacity: usize,
        dt: f64,
        default_life: f64,
    ) -> isize {
        if input.is_null() || out.is_null() {
            return -1;
        }
        let slice = unsafe { std::slice::from_raw_parts(input, len) };
        let life = if default_life.is_finite() && default_life > 0.0 {
            Some(default_life)
        } else {
            None
        };
        match step_particles_raw_rs(slice, dt, life) {
            Ok(points) if points.len() <= out_capacity => {
                unsafe { std::ptr::copy_nonoverlapping(points.as_ptr(), out, points.len()) };
                points.len() as isize
            }
            _ => -1,
        }
    }
}

/// napi-rs 预留接缝：启用 `feature = "napi"` 后提供纯 std 的 raw 入口，
/// 后续绑定 napi crate 时只需把 JS TypedArray 映射到 `&[Particle]` / `Vec<Particle>`。
#[cfg(feature = "napi")]
pub mod napi_bridge {
    use super::*;

    pub fn step_particles_napi(
        input: &[Particle],
        dt: f64,
        default_life: Option<f64>,
    ) -> Result<Vec<Particle>, SolverError> {
        step_particles_raw_rs(input, dt, default_life)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    const DT: f64 = 0.25;
    // 黄金值取自 T4 `src/core-particle-solver.ts::step_particles_many` 的规范位串 FNV-1a 64
    const T4_SMALL_HASH: &str = "6dab94b2c624d608";
    const T4_BENCH_HASH: &str = "40a566a3faa811e3";

    fn small_carrier() -> ParticleCarrier {
        ParticleCarrier::new(vec![
            Particle::new(1.0, 0.0, [1.0, 0.0, 0.0], [0.0, 0.0, 0.0], 1.0, 1.0, [0.0; 3]),
            Particle::new(2.0, 0.0, [0.0, 1.0, 0.0], [0.0, 0.0, 0.0], 0.5, 2.0, [0.0; 3]),
            Particle::new(3.0, 0.5, [2.0, -4.0, 0.5], [1.0, 2.0, 3.0], 0.8, f64::NAN, [0.0; 3]),
        ])
    }

    fn benchmark_carrier(n: usize) -> ParticleCarrier {
        let points = (0..n)
            .map(|i| {
                let id = i as f64;
                Particle::new(
                    id,
                    (i % 5) as f64,
                    [1.0, 0.0, -0.5],
                    [id, 0.0, 0.0],
                    1.0,
                    f64::NAN,
                    [0.2, 0.4, 0.6],
                )
            })
            .collect();
        ParticleCarrier::new(points)
    }

    #[test]
    fn step_particles_rs_10k_benchmark_determinism_and_t4_equivalence() {
        assert_eq!(PARTICLE_SOLVER_VERSION, "particle-solver.v1");
        assert_eq!(DEFAULT_PARTICLE_LIFE, 10.0);

        // 小样本：寿命终止、压缩、detail.count 同步、weight 线性衰减与 T4 逐位等价
        let small = small_carrier();
        let small_before = small.clone();
        let small_out =
            step_particles_many_rs(&small, 4, DT, StepOptions { life: Some(1.0) }).unwrap();
        assert_eq!(
            canonical_bits_rs(&small),
            canonical_bits_rs(&small_before),
            "纯函数：输入载体只读"
        );
        assert_eq!(canonical_hash_rs(&small_out), T4_SMALL_HASH, "T4 小样本逐位等价");
        assert_eq!(small_out.points.len(), 1);
        assert_eq!(small_out.detail_count, 1);
        assert_eq!(small_out.points[0].id, 2.0);
        assert_eq!(small_out.points[0].age, 1.0);
        assert_eq!(small_out.points[0].p, [0.0, 1.0, 0.0]);
        assert_eq!(small_out.points[0].weight, 0.25);
        println!("[T10] T4 小样本等价断言: ok (hash={})", canonical_hash_rs(&small_out));

        // dt=0 深拷贝、非法参数、raw 切片接口与目标无关性
        let zero = step_particles_rs(&small, 0.0, StepOptions::default()).unwrap();
        assert_eq!(canonical_bits_rs(&zero), canonical_bits_rs(&small));
        assert_eq!(step_particles_rs(&small, -1.0, StepOptions::default()), Err(SolverError::InvalidDt));
        assert_eq!(step_particles_rs(&small, f64::NAN, StepOptions::default()), Err(SolverError::InvalidDt));
        assert_eq!(step_particles_rs(&small, f64::INFINITY, StepOptions::default()), Err(SolverError::InvalidDt));
        assert_eq!(step_particles_rs(&small, DT, StepOptions { life: Some(0.0) }), Err(SolverError::InvalidLife));
        assert_eq!(step_particles_rs(&small, DT, StepOptions { life: Some(f64::NAN) }), Err(SolverError::InvalidLife));
        let raw = step_particles_raw_rs(&small.points, DT, Some(1.0)).unwrap();
        let stepped = step_particles_rs(&small, DT, StepOptions { life: Some(1.0) }).unwrap();
        assert_eq!(
            canonical_bits_rs(&ParticleCarrier::new(raw)),
            canonical_bits_rs(&stepped),
            "raw 切片入口与载体入口等价"
        );

        // 10k 粒子 x 3 步基准 + 确定性重放 + T4 逐位等价（与 T4 10k 测试同一输入）
        let input = benchmark_carrier(10_000);
        let input_bits = canonical_bits_rs(&input);
        let started = Instant::now();
        let a = step_particles_many_rs(&input, 3, DT, StepOptions { life: Some(30.0) }).unwrap();
        let elapsed = started.elapsed();
        let b = step_particles_many_rs(&input, 3, DT, StepOptions { life: Some(30.0) }).unwrap();
        assert_eq!(canonical_bits_rs(&input), input_bits, "纯函数：10k 输入载体未改");
        assert_eq!(canonical_bits_rs(&a), canonical_bits_rs(&b), "确定性重放：10k 逐位一致");
        assert_eq!(canonical_hash_rs(&a), T4_BENCH_HASH, "T4 10k 等价：逐位哈希一致");
        assert_eq!(a.points.len(), 10_000);
        assert_eq!(a.detail_count, 10_000);
        let last = &a.points[9999];
        assert_eq!(last.age, 4.0 + 3.0 * DT);
        assert_eq!(last.p, [9999.0 + 3.0 * DT, 0.0, -0.5 * 3.0 * DT]);
        assert!((last.weight - 0.971153846153846).abs() < 1e-12);

        println!(
            "[T10] 10k 粒子 x 3 步基准耗时: {:.3} ms ({:?})",
            elapsed.as_secs_f64() * 1000.0,
            elapsed
        );
        println!(
            "[T10] 确定性断言: ok; T4 等价断言: ok (10k hash={}, 小样本 hash={})",
            canonical_hash_rs(&a),
            T4_SMALL_HASH
        );
    }
}
