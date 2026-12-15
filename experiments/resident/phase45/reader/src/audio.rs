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
pub(super) fn wav(s: Span) -> Result<Track> {
    let little = |p: Span, i| p.u32(i).map(u32::swap_bytes);
    let short = |p: Span, i| p.u16(i).map(|n| u32::from((n as u16).swap_bytes()));
    need!(s.sub(8, 12)?.bytes == b"WAVE", "expected RIFF/WAVE");
    let mut data = s.sub(12, 8 + little(s, 4)? as usize)?;
    let (mut fmt, mut n) = (None, 0);
    while data.len() > 0 {
        let size = little(data, 4)? as usize;
        let chunk = data.sub(8, 8 + size)?;
        match data.sub(0, 4)?.bytes {
            b"fmt " => fmt = Some(chunk),
            b"data" => n = size,
            _ => (),
        }
        data = data.tail(8 + size + (size & 1))?;
    }
    let fmt = fmt.ok_or("missing PCM format")?;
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
