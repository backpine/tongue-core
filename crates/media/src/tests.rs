use super::*;
use std::io::Cursor;

const AVC: &[u8] = include_bytes!("../../../tools/certify/assets/pattern.mp4");
const ALPHA: &[u8] = include_bytes!("../../../tools/certify/assets/stripe.webm");

#[test]
fn fixed_packets_and_mask_extents() {
    for (file, frames, alpha) in [(AVC, 60, false), (ALPHA, 30, true)] {
        let input = Input::read(&mut Cursor::new(file)).unwrap();
        let track = &input.tracks[0];
        assert_eq!(track.samples.len(), frames);
        assert_eq!(track.previous_key(0), Some(0));
        for s in &track.samples {
            assert!(!file[s.bytes.clone()].is_empty());
            assert_eq!(!file[s.mask.clone()].is_empty(), alpha);
        }
    }
}

#[test]
fn bad_extents_and_truncated_input_do_not_panic() {
    for file in [AVC, ALPHA] {
        for n in (0..file.len()).step_by(67) {
            assert!(Input::read(&mut Cursor::new(&file[..n])).is_err());
        }
    }
    let mut data = AVC.to_vec();
    let i = data.windows(4).position(|s| s == b"stco").unwrap();
    data[i + 12..i + 16].fill(0xff);
    assert!(Input::read(&mut Cursor::new(data)).is_err());
}

#[test]
fn skips_large_media_without_allocating_the_file() {
    use std::io::Write;
    let path = std::env::temp_dir().join(format!("tongue-sparse-{}", std::process::id()));
    let mut f = std::fs::File::create_new(&path).unwrap();
    f.write_all(AVC).unwrap();
    f.write_all(b"\0\0\0\x01mdat").unwrap();
    f.write_all(&(1u64 << 33).to_be_bytes()).unwrap();
    f.set_len(AVC.len() as u64 + (1u64 << 33)).unwrap();
    let result = Input::open(&path);
    std::fs::remove_file(path).unwrap();
    assert_eq!(result.unwrap().tracks[0].samples.len(), 60);
}
