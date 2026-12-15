use serde_json::json;
use std::{
    env,
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
};
use tongue_input::Input;
// Copy compressed AAC only. Use the same framed format as the encoder and retain the edit.
fn extract_audio(input: &Input, source: &Path, output: &Path) -> Result<(), &'static str> {
    let mut tracks = input.tracks.iter().filter(|t| t.codec == "aac");
    let t = tracks.next().ok_or("missing AAC track")?;
    if tracks.next().is_some() || t.scale != 48000 || t.duration > 7200 * 48000 {
        return Err("expected one 48 kHz AAC track up to two hours");
    }
    let delay = -t.samples.first().ok_or("missing AAC samples")?.pts;
    if !(0..=8192).contains(&delay)
        || t.samples
            .iter()
            .enumerate()
            .any(|(i, p)| p.pts != i as i64 * 1024 - delay || p.duration > 1024)
    {
        return Err("unsupported AAC packet timing");
    }
    let mut file = File::open(source).map_err(|_| "cannot read AAC input")?;
    let mut out = File::create_new(output).map_err(|_| "cannot create audio spool")?;
    let write_error = |_| "cannot write audio spool";
    out.write_all(&(delay as u32).to_be_bytes())
        .map_err(write_error)?;
    out.write_all(&(t.duration as u32).to_be_bytes())
        .map_err(write_error)?;
    let mut bytes = [0; 8192];
    for range in std::iter::once(&t.config).chain(t.samples.iter().map(|p| &p.bytes)) {
        let n = range.len();
        if n == 0 || n > bytes.len() {
            return Err("AAC packet too large");
        }
        file.seek(SeekFrom::Start(range.start as u64))
            .and_then(|_| file.read_exact(&mut bytes[..n]))
            .map_err(|_| "cannot read AAC packet")?;
        out.write_all(&(n as u32).to_be_bytes())
            .and_then(|_| out.write_all(&bytes[..n]))
            .map_err(write_error)?;
    }
    Ok(())
}

fn run() -> Result<(), &'static str> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let input = Input::open(Path::new(args.first().ok_or("inspect FILE [--packets]")?))?;
    let page = match args.len() {
        1 => None,
        3 if args[1] == "--aac" => {
            return extract_audio(&input, Path::new(&args[0]), Path::new(&args[2]))
        }
        3 if args[1] == "--packets" => Some(
            args[2]
                .to_string_lossy()
                .parse::<usize>()
                .map_err(|_| "invalid packet offset")?,
        ),
        _ => return Err("expected FILE [--packets START]"),
    };
    let mut streams = vec![];
    let mut duration = 0f64;
    for t in &input.tracks {
        duration = duration.max(t.seconds());
        let mut item = json!({"codec_type":if t.video(){"video"}else{"audio"},"codec_name":t.codec,
    "duration":format!("{:.6}",t.seconds()),"time_base":format!("1/{}",t.scale),
    "duration_ts":t.duration,"config_offset":t.config.start,"config_length":t.config.len()});
        if !t.samples.is_empty() {
            item["nb_frames"] = json!(t.samples.len().to_string());
        }
        if t.video() {
            item["full_range"] = json!(t.full_range);
            item["width"] = json!(t.width);
            item["height"] = json!(t.height);
            item["r_frame_rate"] = json!(format!("{}/{}", t.fps.0, t.fps.1));
            item["keyframes"] = json!(t.samples.iter().filter(|s| s.key).count());
            item["masks"] = json!(t.samples.iter().filter(|s| !s.mask.is_empty()).count());
            if t.alpha {
                item["tags"] = json!({"alpha_mode":"1"});
            }
        } else {
            item["sample_rate"] = json!(t.scale.to_string());
            item["channels"] = json!(t.channels);
        }
        if let Some(start) = page {
            item["packets"] = json!(t
                .samples
                .iter()
                .skip(start)
                .take(1024)
                .map(|p| json!({"offset":p.bytes.start,"size":p.bytes.len(),
    "pts":p.pts,"dts":p.dts,"duration":p.duration,"key":p.key,
    "mask_offset":p.mask.start,"mask_size":p.mask.len()}))
                .collect::<Vec<_>>());
        }
        streams.push(item);
    }
    println!(
        "{}",
        json!({"protocol":1,"streams":streams,"format":{"format_name":input.kind,"duration":format!("{duration:.6}")}})
    );
    Ok(())
}
fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(1)
    }
}
