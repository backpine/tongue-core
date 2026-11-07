//! Renders the frames dumped under bench/frames (display list + glyphs + images per frame),
//! prints ms per frame with a per-op breakdown, and writes each frame to bench/out/<name>.png.
//! Usage: cargo run --release --bin bench [frames dir] [iterations]   (BAND_ROWS=-1: bands as renders use)

use raster::render::op_name;
use raster::{render::Profile, Renderer};
use std::fs;
use std::path::Path;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = args.get(1).map(String::as_str).unwrap_or("bench/frames");
    let iterations: usize = args.get(2).and_then(|a| a.parse().ok()).unwrap_or(5);
    let out = Path::new(root).parent().unwrap_or(Path::new(".")).join("out");
    fs::create_dir_all(&out).expect("create bench/out");
    let mut dirs: Vec<_> = fs::read_dir(root).expect("frames dir").filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_dir()).collect();
    dirs.sort();
    let mut total = 0.0;
    for dir in &dirs {
        let name = dir.file_name().and_then(|n| n.to_str()).unwrap_or("?").to_string();
        let list = fs::read(dir.join("list.bin")).expect("list.bin");
        let word = |i: usize| u32::from_le_bytes([list[i], list[i + 1], list[i + 2], list[i + 3]]);
        let (w, h) = (word(8), word(12));
        let mut r = Renderer::new();
        r.init(w, h).expect("init");
        // BAND_ROWS as the native raster's `bands` option: -1 is "auto", what renders use.
        if let Some(rows) = std::env::var("BAND_ROWS").ok().and_then(|v| v.parse::<i64>().ok()) {
            r.set_bands(rows);
        }
        if let Ok(entries) = fs::read_dir(dir.join("glyphs")) {
            for e in entries.filter_map(|e| e.ok()) {
                let file = e.file_name().to_string_lossy().to_string();
                let stem = file.trim_end_matches(".bin");
                let mut parts = stem.split('-');
                let font: u32 = parts.next().and_then(|v| v.parse().ok()).expect("font id");
                let glyph: u32 = parts.next().and_then(|v| v.parse().ok()).expect("glyph id");
                r.define_glyph(font, glyph, &fs::read(e.path()).expect("glyph")).expect("define_glyph");
            }
        }
        if let Ok(entries) = fs::read_dir(dir.join("images")) {
            for e in entries.filter_map(|e| e.ok()) {
                let id: u32 = e.file_name().to_string_lossy().trim_end_matches(".qoi").parse().expect("image id");
                r.load_image(id, &fs::read(e.path()).expect("image")).expect("load_image");
            }
        }
        r.render(&list).expect("render");
        let t = Instant::now();
        for _ in 0..iterations {
            r.render(&list).expect("render");
        }
        let ms = t.elapsed().as_secs_f64() * 1000.0 / iterations as f64;
        total += ms;
        r.profile = Some(Profile::default());
        r.render(&list).expect("render");
        let profile = r.profile.take().unwrap_or_default();
        let t = Instant::now();
        let _ = r.yuv420().expect("yuv");
        let yuv = t.elapsed().as_secs_f64() * 1000.0;
        let t = Instant::now();
        let _ = r.rgba8();
        let rgba = t.elapsed().as_secs_f64() * 1000.0;
        let mut ops = profile.ops.clone();
        ops.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
        let breakdown: Vec<String> = ops.iter().filter(|o| o.2 >= 0.2).map(|(op, n, t)| format!("{} {}×{:.1}", op_name(*op), n, t)).collect();
        let steps: Vec<String> = profile.steps.iter().map(|(n, t)| format!("{n} {t:.1}")).collect();
        println!("{name}: {ms:6.1} ms   yuv420 {yuv:4.1}  rgba8 {rgba:4.1}   [{}] {}", breakdown.join(", "), if steps.is_empty() { String::new() } else { format!("{{{}}}", steps.join(", ")) });
        if std::env::var("BENCH_OPS").is_ok() {
            let mut each = profile.each.clone();
            each.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
            for (i, op, t) in each.iter().take(8) {
                println!("    op #{i} {} {t:.2} ms", op_name(*op));
            }
        }
        if std::env::var("BENCH_NO_PNG").is_err() {
            let png = r.png().expect("png").to_vec();
            fs::write(out.join(format!("{name}.png")), png).expect("write png");
        }
    }
    println!("mean {:.1} ms over {} frames", total / dirs.len().max(1) as f64, dirs.len());
}
