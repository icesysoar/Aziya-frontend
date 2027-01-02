//! 纯 std NDJSON 求解器 sidecar（Issue #26 / T03）：
//! stdin 每行一个 JSON 请求，stdout 每行一个 JSON 响应；不 panic、不因单条坏请求退出主循环。
//!
//! 协议字段口径（与 DataCarrier point 属性对齐）：
//! - 请求公共字段：`id`（string|number，原样回显）、`op`、`dt`（step 必需，有限且 >= 0）、
//!   `default_life`（可选，有限正数；null/缺省用 lib.rs DEFAULT_PARTICLE_LIFE）、
//!   `points`（点对象数组）、`dop_step`/`dop_time`（可选，默认 0）。
//! - 点字段：`id`、`age`、`v`([x,y,z])、`P`([x,y,z]，兼容别名 `p`)、`weight`、
//!   `life`（有限正数表示点级寿命覆盖；null/缺省/<=0 表示无覆盖，内部记为 NaN）、`Cd`（兼容别名 `cd`）。
//! - 响应（ok:true）：`id`、`ok`、`op`、`points`、`count`、`detail_count`、`dop_step`、`dop_time`、`dop_version`；
//!   `canonical_hash` / `canonical_dop_hash` 额外返回 `hash`（16 位小写十六进制 FNV-1a 64）。
//! - 响应（ok:false）：`id`（无法解析时 null）、`ok:false`、`error`。

use solver_core::{
    canonical_dop_hash_rs, canonical_hash_rs, step_dop_rs, step_particles_rs, DopCarrier, Particle,
    ParticleCarrier, StepOptions, DOP_SOLVER_VERSION,
};
use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};

// ───────────────────────────── 极简 JSON（纯 std） ─────────────────────────────

#[derive(Clone, Debug)]
enum Json {
    Null,
    Bool(bool),
    Num(f64, String),
    Str(String),
    Arr(Vec<Json>),
    Obj(BTreeMap<String, Json>),
}

impl Json {
    fn as_obj(&self) -> Option<&BTreeMap<String, Json>> {
        match self {
            Json::Obj(m) => Some(m),
            _ => None,
        }
    }
}

struct Parser {
    chars: Vec<char>,
    pos: usize,
}

impl Parser {
    fn new(input: &str) -> Self {
        Self { chars: input.chars().collect(), pos: 0 }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.chars.len() {
            match self.chars[self.pos] {
                ' ' | '\t' | '\n' | '\r' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    fn expect(&mut self, c: char) -> Result<(), String> {
        if self.peek() == Some(c) {
            self.pos += 1;
            Ok(())
        } else {
            Err(format!("位置 {} 期望 '{}'，实际 {:?}", self.pos, c, self.peek()))
        }
    }

    fn parse_top(&mut self) -> Result<Json, String> {
        self.skip_ws();
        let v = self.parse_value(0)?;
        self.skip_ws();
        if self.pos != self.chars.len() {
            return Err(format!("位置 {} 存在多余字符", self.pos));
        }
        Ok(v)
    }

    fn parse_value(&mut self, depth: usize) -> Result<Json, String> {
        if depth > 128 {
            return Err("JSON 嵌套深度超限".to_string());
        }
        self.skip_ws();
        match self.peek() {
            Some('{') => self.parse_obj(depth + 1),
            Some('[') => self.parse_arr(depth + 1),
            Some('"') => self.parse_str().map(Json::Str),
            Some('t') => self.parse_lit("true", Json::Bool(true)),
            Some('f') => self.parse_lit("false", Json::Bool(false)),
            Some('n') => self.parse_lit("null", Json::Null),
            Some(c) if c == '-' || c.is_ascii_digit() => self.parse_num(),
            _ => Err(format!("位置 {} 非法 JSON 值起始: {:?}", self.pos, self.peek())),
        }
    }

    fn parse_lit(&mut self, lit: &str, val: Json) -> Result<Json, String> {
        for expected in lit.chars() {
            if self.peek() != Some(expected) {
                return Err(format!("非法字面量，期望 {}", lit));
            }
            self.pos += 1;
        }
        Ok(val)
    }

    fn parse_obj(&mut self, depth: usize) -> Result<Json, String> {
        self.expect('{')?;
        let mut map = BTreeMap::new();
        self.skip_ws();
        if self.peek() == Some('}') {
            self.pos += 1;
            return Ok(Json::Obj(map));
        }
        loop {
            self.skip_ws();
            let key = self.parse_str()?;
            self.skip_ws();
            self.expect(':')?;
            let val = self.parse_value(depth)?;
            map.insert(key, val);
            self.skip_ws();
            match self.peek() {
                Some(',') => {
                    self.pos += 1;
                    self.skip_ws();
                    if self.peek() == Some('}') {
                        return Err("对象不允许尾逗号".to_string());
                    }
                }
                Some('}') => {
                    self.pos += 1;
                    return Ok(Json::Obj(map));
                }
                _ => return Err(format!("位置 {} 期望 ',' 或 '}}'", self.pos)),
            }
        }
    }

    fn parse_arr(&mut self, depth: usize) -> Result<Json, String> {
        self.expect('[')?;
        let mut arr = Vec::new();
        self.skip_ws();
        if self.peek() == Some(']') {
            self.pos += 1;
            return Ok(Json::Arr(arr));
        }
        loop {
            arr.push(self.parse_value(depth)?);
            self.skip_ws();
            match self.peek() {
                Some(',') => {
                    self.pos += 1;
                    self.skip_ws();
                    if self.peek() == Some(']') {
                        return Err("数组不允许尾逗号".to_string());
                    }
                }
                Some(']') => {
                    self.pos += 1;
                    return Ok(Json::Arr(arr));
                }
                _ => return Err(format!("位置 {} 期望 ',' 或 ']'", self.pos)),
            }
        }
    }

    fn parse_hex4(&mut self) -> Result<u32, String> {
        let mut code = 0u32;
        for _ in 0..4 {
            let c = self.peek().ok_or_else(|| "\\u 转义不完整".to_string())?;
            let d = c.to_digit(16).ok_or_else(|| format!("非法 hex 字符 '{}'", c))?;
            code = code * 16 + d;
            self.pos += 1;
        }
        Ok(code)
    }

    fn parse_str(&mut self) -> Result<String, String> {
        self.expect('"')?;
        let mut out = String::new();
        loop {
            let c = self.peek().ok_or_else(|| "字符串未闭合".to_string())?;
            self.pos += 1;
            match c {
                '"' => return Ok(out),
                '\\' => {
                    let esc = self.peek().ok_or_else(|| "转义序列不完整".to_string())?;
                    self.pos += 1;
                    match esc {
                        '"' => out.push('"'),
                        '\\' => out.push('\\'),
                        '/' => out.push('/'),
                        'b' => out.push('\u{0008}'),
                        'f' => out.push('\u{000C}'),
                        'n' => out.push('\n'),
                        'r' => out.push('\r'),
                        't' => out.push('\t'),
                        'u' => {
                            let hi = self.parse_hex4()?;
                            let code = if (0xD800..=0xDBFF).contains(&hi) {
                                if self.peek() != Some('\\')
                                    || self.chars.get(self.pos + 1).copied() != Some('u')
                                {
                                    return Err("高位代理缺少低位代理".to_string());
                                }
                                self.pos += 2;
                                let lo = self.parse_hex4()?;
                                if !(0xDC00..=0xDFFF).contains(&lo) {
                                    return Err("非法低位代理".to_string());
                                }
                                0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00)
                            } else if (0xDC00..=0xDFFF).contains(&hi) {
                                return Err("孤立低位代理".to_string());
                            } else {
                                hi
                            };
                            let ch = char::from_u32(code).ok_or_else(|| "非法 Unicode 码点".to_string())?;
                            out.push(ch);
                        }
                        _ => return Err(format!("非法转义 '\\{}'", esc)),
                    }
                }
                c if (c as u32) < 0x20 => return Err("字符串含未转义控制字符".to_string()),
                c => out.push(c),
            }
        }
    }

    fn parse_num(&mut self) -> Result<Json, String> {
        let start = self.pos;
        if self.peek() == Some('-') {
            self.pos += 1;
        }
        match self.peek() {
            Some('0') => {
                self.pos += 1;
                if matches!(self.peek(), Some(c) if c.is_ascii_digit()) {
                    return Err("数字存在前导零".to_string());
                }
            }
            Some('1'..='9') => {
                while matches!(self.peek(), Some(c) if c.is_ascii_digit()) {
                    self.pos += 1;
                }
            }
            _ => return Err(format!("位置 {} 非法数字整数部分", start)),
        }
        if self.peek() == Some('.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(c) if c.is_ascii_digit()) {
                return Err("小数点后缺少数字".to_string());
            }
            while matches!(self.peek(), Some(c) if c.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some('e' | 'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some('+' | '-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(c) if c.is_ascii_digit()) {
                return Err("指数部分缺少数字".to_string());
            }
            while matches!(self.peek(), Some(c) if c.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        let raw: String = self.chars[start..self.pos].iter().collect();
        let v: f64 = raw.parse::<f64>().map_err(|e| format!("数字解析失败 '{}': {}", raw, e))?;
        if !v.is_finite() {
            return Err(format!("数字超出有限 f64 范围: {}", raw));
        }
        Ok(Json::Num(v, raw))
    }
}

fn parse_json(input: &str) -> Result<Json, String> {
    Parser::new(input).parse_top()
}

fn push_json_str(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn fmt_num(n: f64) -> String {
    if n.is_finite() {
        format!("{}", n)
    } else {
        "null".to_string()
    }
}

fn json_to_string(v: &Json) -> String {
    match v {
        Json::Null => "null".to_string(),
        Json::Bool(b) => b.to_string(),
        Json::Num(_, raw) => raw.clone(),
        Json::Str(s) => {
            let mut out = String::new();
            push_json_str(&mut out, s);
            out
        }
        Json::Arr(arr) => {
            let items: Vec<String> = arr.iter().map(json_to_string).collect();
            format!("[{}]", items.join(","))
        }
        Json::Obj(map) => {
            let items: Vec<String> = map
                .iter()
                .map(|(k, v)| {
                    let mut key = String::new();
                    push_json_str(&mut key, k);
                    format!("{}:{}", key, json_to_string(v))
                })
                .collect();
            format!("{{{}}}", items.join(","))
        }
    }
}

// ───────────────────────────── 协议映射 ─────────────────────────────

fn get_num(map: &BTreeMap<String, Json>, key: &str) -> Option<f64> {
    match map.get(key) {
        Some(Json::Num(v, _)) if v.is_finite() => Some(*v),
        _ => None,
    }
}

fn vec3_from(v: Option<&Json>, fallback: [f64; 3]) -> [f64; 3] {
    if let Some(Json::Arr(items)) = v {
        if items.len() == 3 {
            let mut out = [0.0; 3];
            let mut ok = true;
            for (i, it) in items.iter().enumerate() {
                match it {
                    Json::Num(n, _) if n.is_finite() => out[i] = *n,
                    _ => ok = false,
                }
            }
            if ok {
                return out;
            }
        }
    }
    fallback
}

fn parse_particles(points_val: Option<&Json>) -> Result<Vec<Particle>, String> {
    let arr = match points_val {
        Some(Json::Arr(arr)) => arr,
        _ => return Err("points 必须是数组".to_string()),
    };
    let mut out = Vec::with_capacity(arr.len());
    for (idx, item) in arr.iter().enumerate() {
        let m = item.as_obj().ok_or_else(|| format!("points[{}] 必须是对象", idx))?;
        let id = get_num(m, "id").unwrap_or(0.0);
        let age = get_num(m, "age").unwrap_or(0.0);
        let v = vec3_from(m.get("v"), [0.0; 3]);
        let p = match m.get("P") {
            Some(pv) => vec3_from(Some(pv), vec3_from(m.get("p"), [0.0; 3])),
            None => vec3_from(m.get("p"), [0.0; 3]),
        };
        let weight = get_num(m, "weight").unwrap_or(1.0);
        let life = get_num(m, "life").unwrap_or(f64::NAN);
        let cd = match m.get("Cd") {
            Some(cv) => vec3_from(Some(cv), vec3_from(m.get("cd"), [0.0; 3])),
            None => vec3_from(m.get("cd"), [0.0; 3]),
        };
        out.push(Particle::new(id, age, v, p, weight, life, cd));
    }
    Ok(out)
}

fn point_to_json(p: &Particle) -> String {
    let life = if p.life.is_finite() { fmt_num(p.life) } else { "null".to_string() };
    format!(
        "{{\"id\":{},\"age\":{},\"v\":[{},{},{}],\"P\":[{},{},{}],\"weight\":{},\"life\":{},\"Cd\":[{},{},{}]}}",
        fmt_num(p.id),
        fmt_num(p.age),
        fmt_num(p.v[0]),
        fmt_num(p.v[1]),
        fmt_num(p.v[2]),
        fmt_num(p.p[0]),
        fmt_num(p.p[1]),
        fmt_num(p.p[2]),
        fmt_num(p.weight),
        life,
        fmt_num(p.cd[0]),
        fmt_num(p.cd[1]),
        fmt_num(p.cd[2]),
    )
}

fn points_to_json(points: &[Particle]) -> String {
    let items: Vec<String> = points.iter().map(point_to_json).collect();
    format!("[{}]", items.join(","))
}

fn parse_dt(m: &BTreeMap<String, Json>) -> Result<f64, String> {
    match m.get("dt") {
        Some(Json::Num(v, _)) if v.is_finite() && *v >= 0.0 => Ok(*v),
        _ => Err("dt 必须是有限非负数".to_string()),
    }
}

fn parse_default_life(m: &BTreeMap<String, Json>) -> Result<Option<f64>, String> {
    match m.get("default_life") {
        None | Some(Json::Null) => Ok(None),
        Some(Json::Num(v, _)) if v.is_finite() && *v > 0.0 => Ok(Some(*v)),
        _ => Err("default_life 必须是有限正数或 null".to_string()),
    }
}

fn solver_err_msg(e: solver_core::SolverError) -> String {
    match e {
        solver_core::SolverError::InvalidDt => "InvalidDt: dt 必须是有限非负数".to_string(),
        solver_core::SolverError::InvalidLife => "InvalidLife: life 必须是有限正数".to_string(),
    }
}

fn handle_request(req: &Json) -> Result<String, String> {
    let m = req.as_obj().ok_or_else(|| "请求必须是 JSON 对象".to_string())?;
    let op = match m.get("op") {
        Some(Json::Str(s)) => s.as_str(),
        _ => return Err("op 必须是字符串".to_string()),
    };
    match op {
        "step_particles" => {
            let dt = parse_dt(m)?;
            let life = parse_default_life(m)?;
            let pts = parse_particles(m.get("points"))?;
            let carrier = ParticleCarrier::new(pts);
            let out = step_particles_rs(&carrier, dt, StepOptions { life }).map_err(solver_err_msg)?;
            let dop_step = get_num(m, "dop_step").unwrap_or(0.0);
            let dop_time = get_num(m, "dop_time").unwrap_or(0.0);
            Ok(format!(
                "\"op\":\"step_particles\",\"points\":{},\"count\":{},\"detail_count\":{},\"dop_step\":{},\"dop_time\":{},\"dop_version\":\"{}\"",
                points_to_json(&out.points),
                out.points.len(),
                out.detail_count,
                fmt_num(dop_step),
                fmt_num(dop_time),
                DOP_SOLVER_VERSION,
            ))
        }
        "step_dop" => {
            let dt = parse_dt(m)?;
            let life = parse_default_life(m)?;
            let pts = parse_particles(m.get("points"))?;
            let carrier = DopCarrier {
                detail_count: pts.len(),
                points: pts,
                dop_step: get_num(m, "dop_step").unwrap_or(0.0),
                dop_time: get_num(m, "dop_time").unwrap_or(0.0),
                dop_version: DOP_SOLVER_VERSION.to_string(),
            };
            let out = step_dop_rs(&carrier, dt, StepOptions { life }).map_err(solver_err_msg)?;
            Ok(format!(
                "\"op\":\"step_dop\",\"points\":{},\"count\":{},\"detail_count\":{},\"dop_step\":{},\"dop_time\":{},\"dop_version\":\"{}\"",
                points_to_json(&out.points),
                out.points.len(),
                out.detail_count,
                fmt_num(out.dop_step),
                fmt_num(out.dop_time),
                out.dop_version,
            ))
        }
        "canonical_hash" => {
            let pts = parse_particles(m.get("points"))?;
            let detail_count = get_num(m, "detail_count").unwrap_or(pts.len() as f64).max(0.0) as usize;
            let carrier = ParticleCarrier { points: pts, detail_count };
            let hash = canonical_hash_rs(&carrier);
            Ok(format!(
                "\"op\":\"canonical_hash\",\"hash\":\"{}\",\"count\":{},\"detail_count\":{}",
                hash,
                carrier.points.len(),
                carrier.detail_count,
            ))
        }
        "canonical_dop_hash" => {
            let pts = parse_particles(m.get("points"))?;
            let carrier = DopCarrier {
                detail_count: get_num(m, "detail_count").unwrap_or(pts.len() as f64).max(0.0) as usize,
                points: pts,
                dop_step: get_num(m, "dop_step").unwrap_or(0.0),
                dop_time: get_num(m, "dop_time").unwrap_or(0.0),
                dop_version: DOP_SOLVER_VERSION.to_string(),
            };
            let hash = canonical_dop_hash_rs(&carrier);
            Ok(format!(
                "\"op\":\"canonical_dop_hash\",\"hash\":\"{}\",\"count\":{},\"detail_count\":{}",
                hash,
                carrier.points.len(),
                carrier.detail_count,
            ))
        }
        _ => Err(format!("未知 op: {}", op)),
    }
}

fn error_response(id_json: &str, msg: &str) -> String {
    let mut err = String::new();
    push_json_str(&mut err, msg);
    format!("{{\"id\":{},\"ok\":false,\"error\":{}}}", id_json, err)
}

fn main() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = stdin.lock();
    let mut writer = io::BufWriter::new(stdout.lock());
    let mut buf: Vec<u8> = Vec::with_capacity(8192);

    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) => break, // EOF：stdin 关闭后正常退出
            Ok(_) => {}
            Err(e) => {
                let line = error_response("null", &format!("读取 stdin 失败: {}", e));
                if writeln!(writer, "{}", line).and_then(|_| writer.flush()).is_err() {
                    break;
                }
                continue;
            }
        }
        while matches!(buf.last(), Some(b'\n' | b'\r')) {
            buf.pop();
        }
        if buf.iter().all(|b| b.is_ascii_whitespace()) {
            continue;
        }

        let response = match std::str::from_utf8(&buf) {
            Err(e) => error_response("null", &format!("非 UTF-8 输入: {}", e)),
            Ok(text) => match parse_json(text) {
                Err(e) => error_response("null", &format!("JSON 解析失败: {}", e)),
                Ok(val) => {
                    let id_json = val
                        .as_obj()
                        .and_then(|m| m.get("id"))
                        .map(json_to_string)
                        .unwrap_or_else(|| "null".to_string());
                    match handle_request(&val) {
                        Ok(fields) => format!("{{\"id\":{},\"ok\":true,{}}}", id_json, fields),
                        Err(e) => error_response(&id_json, &e),
                    }
                }
            },
        };

        if writeln!(writer, "{}", response).and_then(|_| writer.flush()).is_err() {
            // 对端关闭管道：直接退出，不 panic
            break;
        }
    }
}
