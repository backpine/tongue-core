//! Machine throughput: N workers, each with its own renderer, render the dumped frames (display
//! list → I420, as a video render does) round-robin; prints frames per second for the machine.
//! Usage: cargo run --release --bin throughput [frames dir] [workers] [rounds] [threads per frame]

use raster::Renderer;
use std::fs;
use std::path::PathBuf;
use std::time::Instant;

struct Frame {
    list: Vec<u8>,
    glyphs: Vec<(u32, u32, Vec<u8>)>,
    images: Vec<(u32, Vec<u8>)>,
}

fn load(dir: &PathBuf) -> Frame {
    let list = fs::read(dir.join("list.bin")).expect("list.bin");
    let mut glyphs = Vec::new();
    if let Ok(entries) = fs::read_dir(dir.join("glyphs")) {
        for e in entries.filter_map(|e| e.ok()) {
            let file = e.file_name().to_string_lossy().to_string();
            let mut parts = file.trim_end_matches(".bin").split('-');
            let font: u32 = parts.next().and_then(|v| v.parse().ok()).expect("font id");
            let glyph: u32 = parts.next().and_then(|v| v.parse().ok()).expect("glyph id");
            glyphs.push((font, glyph, fs::read(e.path()).expect("glyph")));
        }
    }
    let mut images = Vec::new();
    if let Ok(entries) = fs::read_dir(dir.join("images")) {
        for e in entries.filter_map(|e| e.ok()) {
            let id: u32 = e.file_name().to_string_lossy().trim_end_matches(".qoi").parse().expect("image id");
            images.push((id, fs::read(e.path()).expect("image")));
        }
    }
    Frame { list, glyphs, images }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = args.get(1).map(String::as_str).unwrap_or("bench/samples-1");
    let workers: usize = args.get(2).and_then(|a| a.parse().ok()).unwrap_or(1);
    let rounds: usize = args.get(3).and_then(|a| a.parse().ok()).unwrap_or(2);
    let threads: usize = args.get(4).and_then(|a| a.parse().ok()).unwrap_or(1);
    let mut dirs: Vec<PathBuf> = fs::read_dir(root).expect("frames dir").filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_dir()).collect();
    dirs.sort();
    let frames: Vec<Frame> = dirs.iter().map(load).collect();
    let word = |l: &[u8], i: usize| u32::from_le_bytes([l[i], l[i + 1], l[i + 2], l[i + 3]]);
    let (w, h) = (word(&frames[0].list, 8), word(&frames[0].list, 12));
    let t = Instant::now();
    let total: usize = std::thread::scope(|s| {
        let handles: Vec<_> = (0..workers)
            .map(|k| {
                let frames = &frames;
                s.spawn(move || {
                    let mut r = Renderer::new();
                    r.init(w, h).expect("init");
                    r.set_threads(threads);
                    if let Some(rows) = std::env::var("BAND_ROWS").ok().and_then(|v| v.parse::<i64>().ok()) {
                        r.set_bands(rows);
                    }
                    for f in frames {
                        for (font, glyph, b) in &f.glyphs {
                            if !r.has_glyph(*font, *glyph) {
                                r.define_glyph(*font, *glyph, b).expect("glyph");
                            }
                        }
                        for (id, b) in &f.images {
                            if !r.has_image(*id) {
                                r.load_image(*id, b).expect("image");
                            }
                        }
                    }
                    let mut yuv = vec![0u8; (w * h * 3 / 2) as usize];
                    let mut n = 0;
                    // Each worker starts at a different frame, as a frame-parallel render would.
                    for i in 0..rounds * frames.len() {
                        let f = &frames[(i + k * 7) % frames.len()];
                        r.render_yuv420(&f.list, &mut yuv).expect("render");
                        n += 1;
                    }
                    n
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().expect("worker")).sum()
    });
    let secs = t.elapsed().as_secs_f64();
    println!("{w}x{h} workers {workers} threads/frame {threads}: {total} frames in {secs:.2} s = {:.1} fps ({:.1} ms/frame/worker)", total as f64 / secs, secs * 1000.0 * workers as f64 / total as f64);
}
