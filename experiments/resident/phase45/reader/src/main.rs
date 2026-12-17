use serde_json::json;
use std::{env, path::Path};
use tongue_input::Input;
fn run() -> Result<(), &'static str> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let input = Input::open(Path::new(args.first().ok_or("inspect FILE [--packets]")?))?;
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
        if args.get(1).is_some_and(|x| x == "--packets") {
            item["packets"] = json!(t
                .samples
                .iter()
                .map(|p| json!({"offset":p.bytes.start,"size":p.bytes.len(),
    "pts":p.pts,"dts":p.dts,"duration":p.duration,"key":p.key,
    "mask_offset":p.mask.start,"mask_size":p.mask.len()}))
                .collect::<Vec<_>>());
        }
        streams.push(item);
    }
    println!(
        "{}",
        json!({"streams":streams,"format":{"format_name":input.kind,"duration":format!("{duration:.6}")}})
    );
    Ok(())
}
fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(1)
    }
}
