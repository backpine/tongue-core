// A bounded, read-only index of compressed media. No decoder is used to open the file.
use std::{io::Read, ops::Range, path::Path};
pub type Result<T> = std::result::Result<T, &'static str>;
const MAX_SAMPLES: usize = 1_000_000;
const MAX_BYTES: u64 = 256 * 1024 * 1024;
macro_rules! need {
    ($ok:expr,$msg:expr) => {
        if !($ok) {
            return Err($msg);
        }
    };
}
mod audio;
mod bridge;
mod mp4;
mod webm;

#[derive(Clone, Copy)]
struct Span<'a> {
    bytes: &'a [u8],
    at: usize,
}
impl<'a> Span<'a> {
    fn len(self) -> usize {
        self.bytes.len()
    }
    fn sub(self, a: usize, b: usize) -> Result<Self> {
        Ok(Self {
            bytes: self
                .bytes
                .get(a..b)
                .ok_or("truncated field or invalid container length")?,
            at: self.at + a,
        })
    }
    fn tail(self, a: usize) -> Result<Self> {
        self.sub(a, self.len())
    }
    fn uint(self, i: usize, n: usize) -> Result<u64> {
        need!((1..=8).contains(&n), "invalid integer size");
        let x = self.sub(i, i.checked_add(n).ok_or("integer overflow")?)?;
        Ok(x.bytes.iter().fold(0u64, |v, &b| (v << 8) | u64::from(b)))
    }
    fn u8(self, i: usize) -> Result<u8> {
        self.bytes.get(i).copied().ok_or("missing byte")
    }
    fn u16(self, i: usize) -> Result<u32> {
        Ok(self.uint(i, 2)? as u32)
    }
    fn u32(self, i: usize) -> Result<u32> {
        Ok(self.uint(i, 4)? as u32)
    }
    fn range(self) -> Range<usize> {
        self.at..self.at + self.len()
    }
}
fn gcd(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        (a, b) = (b, a % b)
    }
    a
}
#[derive(Clone, Debug, Default)]
pub struct Sample {
    pub bytes: Range<usize>,
    pub mask: Range<usize>,
    pub pts: i64,
    pub dts: i64,
    pub duration: i64,
    pub key: bool,
}
#[derive(Default, Debug)]
pub struct Track {
    pub codec: &'static str,
    pub width: u32,
    pub height: u32,
    pub channels: u32,
    pub scale: u32,
    pub duration: i64,
    pub fps: (u32, u32),
    pub alpha: bool,
    pub full_range: bool,
    pub config: Range<usize>,
    pub samples: Vec<Sample>,
}
impl Track {
    pub fn video(&self) -> bool {
        self.width != 0
    }
    pub fn seconds(&self) -> f64 {
        self.duration as f64 / self.scale as f64
    }
    fn previous_key(&self, pts: i64) -> Option<usize> {
        self.samples
            .iter()
            .rposition(|p| p.key && p.pts <= pts)
            .or_else(|| self.samples.iter().position(|p| p.key))
    }
}
pub struct Input {
    pub data: Vec<u8>,
    pub tracks: Vec<Track>,
    pub kind: &'static str,
}
impl Input {
    pub fn open(path: &Path) -> Result<Self> {
        let file = std::fs::File::open(path).map_err(|_| "cannot open media")?;
        let len = file.metadata().map_err(|_| "cannot stat media")?.len();
        need!(
            (8..=MAX_BYTES).contains(&len),
            "short file or file exceeds 256 MiB lab bound"
        );
        let mut data = Vec::with_capacity(len as usize);
        file.take(len)
            .read_to_end(&mut data)
            .map_err(|_| "cannot read media")?;
        need!(data.len() as u64 == len, "file changed while reading");
        Self::parse(data)
    }
    pub fn parse(data: Vec<u8>) -> Result<Self> {
        let s = Span {
            bytes: &data,
            at: 0,
        };
        let (kind, tracks) = match s.sub(0, 4)?.bytes {
            b"fLaC" => ("flac", vec![audio::flac(s)?]),
            b"RIFF" => ("wav", vec![audio::wav(s)?]),
            b"\x1a\x45\xdf\xa3" => ("webm", webm::tracks(s)?),
            _ => ("mp4", mp4::tracks(s)?),
        };
        need!(!tracks.is_empty(), "no supported tracks");
        for t in &tracks {
            need!(
                t.duration > 0 && t.scale > 0 && t.scale <= i32::MAX as u32,
                "invalid media clock"
            );
            if t.video() {
                need!(
                    t.width <= 16384
                        && t.height > 0
                        && t.height <= 16384
                        && t.fps.0 > 0
                        && t.fps.1 > 0,
                    "invalid video parameters"
                );
                need!(
                    t.samples.first().is_some_and(|p| p.key),
                    "missing initial keyframe"
                );
            } else {
                need!(t.channels > 0 && t.channels <= 32, "invalid audio channels");
            }
        }
        Ok(Self { data, tracks, kind })
    }
}
