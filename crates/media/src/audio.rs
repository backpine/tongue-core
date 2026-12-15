use super::*;
pub(super) fn flac(s: Span) -> Result<Track> {
    need!(
        s.u8(4)? & 127 == 0 && s.uint(5, 3)? == 34 && s.len() > 42,
        "invalid FLAC STREAMINFO"
    );
    let info = s.uint(18, 8)?;
    Ok(Track {
        codec: "flac",
        scale: (info >> 44) as u32,
        channels: ((info >> 41) & 7) as u32 + 1,
        duration: (info & ((1 << 36) - 1)) as i64,
        ..Track::default()
    })
}
pub(super) fn wav(file: &mut (impl Read + Seek), len: usize) -> Result<Track> {
    let mut head = [0; 12];
    read_at(file, 0, &mut head)?;
    let little = |p: Span, i| p.u32(i).map(u32::swap_bytes);
    let short = |p: Span, i| p.u16(i).map(|n| u32::from((n as u16).swap_bytes()));
    let riff = Span {
        bytes: &head,
        at: 0,
    };
    need!(
        &head[8..] == b"WAVE" && little(riff, 4)? as usize + 8 == len,
        "invalid RIFF/WAVE extent"
    );
    let (mut pos, mut n, mut fmt) = (12, 0, None);
    for _ in 0..65536 {
        if pos == len {
            break;
        }
        let mut header = [0; 8];
        read_at(file, pos, &mut header)?;
        let size = little(
            Span {
                bytes: &header,
                at: pos,
            },
            4,
        )? as usize;
        pos += 8;
        need!(size <= len - pos, "truncated WAV chunk");
        match &header[..4] {
            b"fmt " => {
                need!(fmt.is_none() && size >= 16, "invalid WAV format");
                let mut b = [0; 16];
                read_at(file, pos, &mut b)?;
                fmt = Some(b);
            }
            b"data" => {
                need!(n == 0 && size > 0, "invalid WAV data");
                n = size;
            }
            _ => (),
        }
        pos += size + (size & 1);
        need!(pos <= len, "invalid WAV padding");
    }
    need!(pos == len, "too many WAV chunks");
    let format = fmt.ok_or("missing PCM format")?;
    let fmt = Span {
        bytes: &format,
        at: 0,
    };
    let channels = short(fmt, 2)?;
    let align = short(fmt, 12)?;
    need!(
        short(fmt, 0)? == 1
            && short(fmt, 14)? == 16
            && align > 0
            && align == channels * 2
            && n % align as usize == 0,
        "expected PCM16 WAV"
    );
    Ok(Track {
        codec: "pcm_s16le",
        scale: little(fmt, 4)?,
        channels,
        duration: (n / align as usize) as i64,
        ..Track::default()
    })
}
