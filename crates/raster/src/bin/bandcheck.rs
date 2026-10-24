//! Band renders must equal whole-frame renders byte for byte. Renders every dumped frame both
//! ways (several band heights and thread counts) and reports any difference with its extent.
//! Usage: cargo run --release --bin bandcheck [frames dir]

use raster::Renderer;
use std::fs;
use std::path::PathBuf;

fn setup(r: &mut Renderer, dir: &PathBuf, w: u32, h: u32) {
    r.init(w, h).expect("init");
    if let Ok(entries) = fs::read_dir(dir.join("glyphs")) {
        for e in entries.filter_map(|e| e.ok()) {
            let file = e.file_name().to_string_lossy().to_string();
            let mut parts = file.trim_end_matches(".bin").split('-');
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
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = args.get(1).map(String::as_str).unwrap_or("bench/samples-1");
    let mut dirs: Vec<PathBuf> = fs::read_dir(root).expect("frames dir").filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_dir()).collect();
    dirs.sort();
    if let Ok(only) = std::env::var("DESCRIBE") {
        let dir = PathBuf::from(root).join(only);
        let list = fs::read(dir.join("list.bin")).expect("list.bin");
        let word = |i: usize| u32::from_le_bytes([list[i], list[i + 1], list[i + 2], list[i + 3]]);
        let mut r = Renderer::new();
        r.init(word(8), word(12)).expect("init");
        for (i, line) in r.describe(&list).expect("describe").iter().enumerate() {
            println!("{i:4} {line}");
        }
        return;
    }
    let configs = [(1usize, 16i64), (1, 2), (1, -1), (4, 0), (16, 6)];
    let mut bad = 0;
    for dir in &dirs {
        let list = fs::read(dir.join("list.bin")).expect("list.bin");
        let word = |i: usize| u32::from_le_bytes([list[i], list[i + 1], list[i + 2], list[i + 3]]);
        let (w, h) = (word(8), word(12));
        let mut whole = Renderer::new();
        setup(&mut whole, dir, w, h);
        whole.render(&list).expect("render");
        let want = whole.rgba8().expect("rgba").to_vec();
        let mut want_yuv = vec![0u8; (w * h * 3 / 2) as usize];
        whole.yuv420_into(&mut want_yuv).expect("yuv");
        for (threads, rows) in configs {
            let mut r = Renderer::new();
            setup(&mut r, dir, w, h);
            r.set_threads(threads);
            r.set_bands(rows);
            r.render(&list).expect("render banded");
            let got = r.rgba8().expect("rgba").to_vec();
            let mut yuv = vec![0u8; want_yuv.len()];
            r.render_yuv420(&list, &mut yuv).expect("render yuv");
            let name = dir.file_name().and_then(|n| n.to_str()).unwrap_or("?");
            if got != want {
                bad += 1;
                let (mut x0, mut y0, mut x1, mut y1, mut n) = (u32::MAX, u32::MAX, 0, 0, 0);
                for (i, (a, b)) in got.chunks_exact(4).zip(want.chunks_exact(4)).enumerate() {
                    if a != b {
                        let (x, y) = (i as u32 % w, i as u32 / w);
                        x0 = x0.min(x);
                        y0 = y0.min(y);
                        x1 = x1.max(x);
                        y1 = y1.max(y);
                        n += 1;
                    }
                }
                println!("{name} threads {threads} rows {rows}: {n} pixels differ in x {x0}..={x1}, y {y0}..={y1}");
            } else if yuv != want_yuv {
                bad += 1;
                println!("{name} threads {threads} rows {rows}: rgba equal, fused yuv differs");
            }
        }
    }
    println!("{} frames × {} configs: {}", dirs.len(), configs.len(), if bad == 0 { "all identical".to_string() } else { format!("{bad} differ") });
    std::process::exit(if bad == 0 { 0 } else { 1 });
}
