// One read-only index and two reusable compressed buffers per decoder. The codec borrows
// bytes until the next read. Seeking does not retain any uncompressed frames.
use super::*;
use std::{
    ffi::{c_char, CStr},
    fs::File,
    ptr,
};

// The host passes paths as NUL-terminated bytes: raw on Unix, UTF-8 on Windows.
#[cfg(unix)]
fn native_path(bytes: &[u8]) -> Option<&Path> {
    use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
    Some(Path::new(OsStr::from_bytes(bytes)))
}
#[cfg(windows)]
fn native_path(bytes: &[u8]) -> Option<&Path> {
    std::str::from_utf8(bytes).ok().map(Path::new)
}

#[repr(C)]
pub struct Description {
    codec: u32,
    width: u32,
    height: u32,
    scale: u32,
    alpha: u32,
    full_range: u32,
    count: u32,
    config_size: u32,
    duration: i64,
    origin: i64,
    config: *const u8,
}
#[repr(C)]
pub struct Packet {
    data: *const u8,
    mask: *const u8,
    size: u32,
    mask_size: u32,
}
pub struct Reader {
    file: File,
    track: Track,
    config: Vec<u8>,
    data: Vec<u8>,
    mask: Vec<u8>,
}
fn bytes(file: &mut File, range: &Range<usize>, buffer: &mut Vec<u8>) -> Result<()> {
    need!(
        range.len() <= 32 * 1024 * 1024,
        "compressed packet exceeds budget"
    );
    buffer.resize(range.len(), 0);
    if !buffer.is_empty() {
        read_at(file, range.start, buffer)?;
    }
    Ok(())
}
impl Reader {
    fn open(path: &Path) -> Result<Self> {
        let mut file = File::open(path).map_err(|_| "cannot open video")?;
        need!(
            file.metadata().is_ok_and(|m| m.is_file()),
            "expected a regular video file"
        );
        let mut tracks = Input::read(&mut file)?
            .tracks
            .into_iter()
            .filter(Track::video);
        let track = tracks.next().ok_or("video track missing")?;
        need!(tracks.next().is_none(), "multiple video tracks");
        let mut config = Vec::new();
        bytes(&mut file, &track.config, &mut config)?;
        Ok(Self {
            file,
            track,
            config,
            data: Vec::new(),
            mask: Vec::new(),
        })
    }
    fn description(&self) -> Result<Description> {
        let t = &self.track;
        Ok(Description {
            codec: match t.codec {
                "h264" => 1,
                "hevc" => 2,
                "vp9" => 3,
                _ => return Err("unsupported video codec"),
            },
            width: t.width,
            height: t.height,
            scale: t.scale,
            alpha: t.alpha.into(),
            full_range: t.full_range.into(),
            count: u32::try_from(t.samples.len()).map_err(|_| "packet extent overflow")?,
            config_size: u32::try_from(self.config.len()).map_err(|_| "packet extent overflow")?,
            duration: t.duration,
            origin: t.samples.iter().map(|p| p.pts).min().ok_or("empty track")?,
            config: self.config.as_ptr(),
        })
    }
    fn read(&mut self, index: usize) -> Result<Packet> {
        let p = self
            .track
            .samples
            .get(index)
            .ok_or("packet outside track")?;
        bytes(&mut self.file, &p.bytes, &mut self.data)?;
        bytes(&mut self.file, &p.mask, &mut self.mask)?;
        Ok(Packet {
            data: self.data.as_ptr(),
            mask: self.mask.as_ptr(),
            size: u32::try_from(self.data.len()).map_err(|_| "packet extent overflow")?,
            mask_size: u32::try_from(self.mask.len()).map_err(|_| "packet extent overflow")?,
        })
    }
}

/// # Safety
/// Path must be NUL terminated. Output and error storage must be writable and distinct.
#[no_mangle]
pub unsafe extern "C" fn tongue_input_open(
    path: *const c_char,
    out: *mut Description,
    err: *mut u8,
    cap: usize,
) -> *mut Reader {
    if path.is_null() || out.is_null() {
        return ptr::null_mut();
    }
    let path = native_path(CStr::from_ptr(path).to_bytes());
    let result = std::panic::catch_unwind(|| -> Result<_> {
        let reader = Box::new(Reader::open(path.ok_or("input path is not UTF-8")?)?);
        *out = reader.description()?;
        Ok(reader)
    })
    .unwrap_or(Err("invalid input index"));
    match result {
        Ok(r) => Box::into_raw(r),
        Err(e) => {
            if !err.is_null() && cap > 0 {
                let n = e.len().min(cap - 1);
                ptr::copy_nonoverlapping(e.as_ptr(), err, n);
                *err.add(n) = 0;
            }
            ptr::null_mut()
        }
    }
}
/// # Safety
/// Pass an open reader once. All returned byte views expire on close.
#[no_mangle]
pub unsafe extern "C" fn tongue_input_close(handle: *mut Reader) {
    if !handle.is_null() {
        drop(Box::from_raw(handle))
    }
}
/// # Safety
/// The reader must be live. The two output pointers must be writable.
#[no_mangle]
pub unsafe extern "C" fn tongue_input_time(
    handle: *const Reader,
    index: u32,
    pts: *mut i64,
    key: *mut u32,
) -> bool {
    let Ok(index) = usize::try_from(index) else {
        return false;
    };
    let Some(sample) = handle.as_ref().and_then(|r| r.track.samples.get(index)) else {
        return false;
    };
    if pts.is_null() || key.is_null() {
        return false;
    }
    *pts = sample.pts;
    *key = sample.key.into();
    true
}
/// # Safety
/// The handle must be exclusively owned and the output writable. Discard prior views before reading.
#[no_mangle]
pub unsafe extern "C" fn tongue_input_read(
    handle: *mut Reader,
    index: u32,
    out: *mut Packet,
) -> bool {
    let Some(r) = handle.as_mut() else {
        return false;
    };
    if out.is_null() {
        return false;
    }
    let Ok(index) = usize::try_from(index) else {
        return false;
    };
    match r.read(index) {
        Ok(packet) => {
            *out = packet;
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn random_access_is_bounded_and_alpha_tracks_remain_paired() {
        let file = Path::new("../../tools/certify/assets/stripe.webm");
        let mut reader = Reader::open(file).unwrap();
        for n in [20, 0, 20, 29] {
            let packet = reader.read(n).unwrap();
            assert!(packet.mask_size > 0 && packet.size > 0);
        }
        assert!(reader.read(30).is_err());
        assert!(reader.read(0).is_ok());
    }
}
