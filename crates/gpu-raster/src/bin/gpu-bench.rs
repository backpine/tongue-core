//! Renders dumped display lists (tools/gpu/dump-lists.ts) with the CPU raster and on the GPU,
//! compares the pixels and times both.
//! Usage: gpu-bench <dump dir> [iterations] [out dir]
//! Writes <out>/cpu.yuv and <out>/gpu.yuv (every frame, in order) for SSIM, and PNGs of the
//! frames that differ most.

#[cfg(target_os = "macos")]
fn main() { eprintln!("Use bun run verify:apple for Metal."); }

#[cfg(not(target_os = "macos"))]
fn main() {
    linux::run();
}

#[cfg(not(target_os = "macos"))]
mod linux {
use gpu_raster::GpuRaster;
use raster::Renderer;
use std::fs;
use std::path::Path;
use std::time::Instant;

fn files(dir: &Path) -> Vec<std::path::PathBuf> {
    let mut v: Vec<_> = fs::read_dir(dir).map(|r| r.filter_map(|e| e.ok()).map(|e| e.path()).collect()).unwrap_or_default();
    v.sort();
    v
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let root = Path::new(args.get(1).map(String::as_str).unwrap_or("lists"));
    let iterations: usize = args.get(2).and_then(|a| a.parse().ok()).unwrap_or(5);
    let out = Path::new(args.get(3).map(String::as_str).unwrap_or("gpu-out"));
    fs::create_dir_all(out).expect("out dir");
    let lists = files(&root.join("lists"));
    let first = fs::read(lists.first().expect("no lists")).expect("list");
    let word = |b: &[u8], i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let (w, h) = (word(&first, 8), word(&first, 12));

    let started = Instant::now();
    let mut gpu = GpuRaster::new().unwrap_or_else(|e| panic!("GPU: {e}"));
    gpu.init(w, h).expect("init");
    let mut cpu = Renderer::new();
    cpu.init(w, h).expect("cpu init");
    for g in files(&root.join("glyphs")) {
        let stem = g.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
        let mut parts = stem.split('-');
        let font: u32 = parts.next().and_then(|v| v.parse().ok()).expect("font");
        let glyph: u32 = parts.next().and_then(|v| v.parse().ok()).expect("glyph");
        let bytes = fs::read(&g).expect("glyph");
        gpu.define_glyph(font, glyph, &bytes).expect("glyph");
        cpu.define_glyph(font, glyph, &bytes).expect("glyph");
    }
    for i in files(&root.join("images")) {
        let id: u32 = i.file_stem().and_then(|s| s.to_str()).and_then(|s| s.parse().ok()).expect("image id");
        let bytes = fs::read(&i).expect("image");
        gpu.load_image(id, &bytes).expect("image");
        cpu.load_image(id, &bytes).expect("image");
    }
    println!("{} · {w}x{h} · {} lists · setup {:.0} ms", gpu.renderer_name(), lists.len(), started.elapsed().as_secs_f64() * 1000.0);

    let mut cpu_yuv_all = Vec::new();
    let mut gpu_yuv_all = Vec::new();
    let (mut gpu_ms, mut cpu_ms) = (0.0, 0.0);
    let mut worst = Vec::new();
    let (mut g_yuv, mut g_rgba) = (Vec::new(), Vec::new());
    for path in &lists {
        let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("?").to_string();
        let list = fs::read(path).expect("list");
        cpu.render(&list).expect("cpu render");
        let c_yuv = cpu.yuv420().expect("cpu yuv").to_vec();
        let c_rgba = cpu.rgba8().expect("cpu rgba").to_vec();
        gpu.render(&list).unwrap_or_else(|e| panic!("{name}: {e}"));
        gpu.yuv420(&mut g_yuv);
        gpu.rgba8(&mut g_rgba);
        // Timing: render + I420 readback, the encoder's input.
        let t = Instant::now();
        let (mut b, mut sub, mut exec, mut rb) = (0.0, 0.0, 0.0, 0.0);
        for _ in 0..iterations {
            gpu.finish();
            gpu.render(&list).expect("gpu render");
            b += gpu.build_ms;
            sub += gpu.submit_ms;
            let t1 = Instant::now();
            gpu.finish();
            exec += t1.elapsed().as_secs_f64() * 1000.0;
            let t2 = Instant::now();
            gpu.yuv420(&mut g_yuv);
            rb += t2.elapsed().as_secs_f64() * 1000.0;
        }
        let g = t.elapsed().as_secs_f64() * 1000.0 / iterations as f64;
        let k = iterations as f64;
        if std::env::var("PROFILE").is_ok() {
            gpu.profile = Some(Vec::new());
            gpu.render(&list).expect("gpu render");
            gpu.finish();
            let mut p = gpu.profile.take().unwrap_or_default();
            p.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
            for (what, ms) in p.iter().take(6) {
                println!("      {ms:6.2} ms  {what}");
            }
        }
        if std::env::var("SPLIT").is_ok() {
            println!("    build {:.2}  submit {:.2}  gpu {:.2}  yuv+readback {:.2}", b / k, sub / k, exec / k, rb / k);
        }
        let t = Instant::now();
        for _ in 0..iterations {
            cpu.render(&list).expect("cpu render");
            let _ = cpu.yuv420().expect("cpu yuv");
        }
        let c = t.elapsed().as_secs_f64() * 1000.0 / iterations as f64;
        gpu_ms += g;
        cpu_ms += c;
        let max = c_rgba.iter().zip(&g_rgba).map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(0);
        let off = c_rgba.iter().zip(&g_rgba).filter(|(a, b)| a.abs_diff(**b) > 1).count();
        let ny = (w * h) as usize;
        let mse: f64 = c_yuv[..ny].iter().zip(&g_yuv[..ny]).map(|(a, b)| (*a as f64 - *b as f64).powi(2)).sum::<f64>() / ny as f64;
        let psnr = if mse > 0.0 { 10.0 * (255.0f64 * 255.0 / mse).log10() } else { 99.0 };
        println!("{name}: gpu {g:6.2} ms ({} draws)  cpu {c:6.2} ms   rgba max diff {max:3}, {:.3}% channels off by >1   Y PSNR {psnr:.1} dB", gpu.draws, off as f64 * 100.0 / c_rgba.len() as f64);
        worst.push((psnr, name.clone(), c_rgba.clone(), g_rgba.clone()));
        cpu_yuv_all.extend_from_slice(&c_yuv);
        gpu_yuv_all.extend_from_slice(&g_yuv);
    }
    let n = lists.len() as f64;
    println!("mean: gpu {:.2} ms/frame, cpu {:.2} ms/frame (native, one core)", gpu_ms / n, cpu_ms / n);
    fs::write(out.join("cpu.yuv"), &cpu_yuv_all).expect("write");
    fs::write(out.join("gpu.yuv"), &gpu_yuv_all).expect("write");
    worst.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    for (psnr, name, c, g) in worst.iter().take(3) {
        fs::write(out.join(format!("{name}-cpu.png")), raster::output::png(c, w as usize, h as usize)).expect("png");
        fs::write(out.join(format!("{name}-gpu.png")), raster::output::png(g, w as usize, h as usize)).expect("png");
        println!("worst: {name} ({psnr:.1} dB) → {}", out.join(format!("{name}-gpu.png")).display());
    }
}
}
