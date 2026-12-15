use super::*;
use std::{
    ffi::OsStr,
    ffi::{c_char, CStr},
    os::unix::ffi::OsStrExt,
};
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
    pts: i64,
    dts: i64,
    duration: i64,
    size: u32,
    mask_size: u32,
    key: u32,
}
pub struct Reader {
    input: Input,
    track: usize,
    cursor: usize,
}

// Handles and returned pointers belong to one worker. All data is borrowed
// until close, and the codec adapter copies it into padded compressed packets.
#[no_mangle]
pub unsafe extern "C" fn tongue_input_open(
    path: *const c_char,
    out: *mut Description,
    err: *mut u8,
    cap: usize,
) -> *mut Reader {
    let result = std::panic::catch_unwind(|| -> Result<Box<Reader>> {
        let path = Path::new(OsStr::from_bytes(CStr::from_ptr(path).to_bytes()));
        let input = Input::open(path)?;
        let track = input
            .tracks
            .iter()
            .position(Track::video)
            .ok_or("video track missing")?;
        let t = &input.tracks[track];
        let codec = match t.codec {
            "h264" => 1,
            "hevc" => 2,
            "vp9" => 3,
            _ => return Err("unsupported video codec"),
        };
        *out = Description {
            codec,
            width: t.width,
            height: t.height,
            scale: t.scale,
            alpha: t.alpha as u32,
            full_range: t.full_range as u32,
            count: t.samples.len() as u32,
            config_size: t.config.len() as u32,
            duration: t.duration,
            origin: t.samples.iter().map(|p| p.pts).min().unwrap_or(0),
            config: input.data[t.config.clone()].as_ptr(),
        };
        Ok(Box::new(Reader {
            input,
            track,
            cursor: 0,
        }))
    })
    .unwrap_or(Err("native input error"));
    match result {
        Ok(h) => Box::into_raw(h),
        Err(e) => {
            if cap > 0 {
                let n = e.len().min(cap - 1);
                std::ptr::copy_nonoverlapping(e.as_ptr(), err, n);
                *err.add(n) = 0;
            }
            std::ptr::null_mut()
        }
    }
}
#[no_mangle]
pub unsafe extern "C" fn tongue_input_close(handle: *mut Reader) {
    if !handle.is_null() {
        drop(Box::from_raw(handle))
    }
}
#[no_mangle]
pub unsafe extern "C" fn tongue_input_seek(handle: *mut Reader, pts: i64) -> i32 {
    let r = &mut *handle;
    if let Some(i) = r.input.tracks[r.track].previous_key(pts) {
        r.cursor = i;
        0
    } else {
        -1
    }
}
#[no_mangle]
pub unsafe extern "C" fn tongue_input_next(handle: *mut Reader, out: *mut Packet) -> i32 {
    let r = &mut *handle;
    let Some(p) = r.input.tracks[r.track].samples.get(r.cursor) else {
        return 0;
    };
    *out = Packet {
        data: r.input.data[p.bytes.clone()].as_ptr(),
        mask: r.input.data[p.mask.clone()].as_ptr(),
        pts: p.pts,
        dts: p.dts,
        duration: p.duration,
        size: p.bytes.len() as u32,
        mask_size: p.mask.len() as u32,
        key: p.key as u32,
    };
    r.cursor += 1;
    1
}
