use super::*;

// EBML IDs retain the length marker. Sizes and track numbers discard it.
fn vint(s: Span, id: bool) -> Result<(u64, usize)> {
    let first = s.u8(0)?;
    let len = first.leading_zeros() as usize + 1;
    need!(
        len <= if id { 4 } else { 8 },
        "invalid EBML variable integer"
    );
    let raw = s.uint(0, len)?;
    let mask = (1u64 << (7 * len)) - 1;
    need!(id || raw & mask != mask, "unknown EBML length unsupported");
    Ok((if id { raw } else { raw & mask }, len))
}
fn children(mut s: Span) -> Result<Vec<(u64, Span)>> {
    let mut items = vec![];
    while s.len() > 0 {
        let (tag, n) = vint(s, true)?;
        let (size, k) = vint(s.tail(n)?, false)?;
        need!(
            size <= s.len() as u64 && items.len() < MAX_SAMPLES,
            "invalid EBML extent"
        );
        let end = n + k + size as usize;
        items.push((tag, s.sub(n + k, end)?));
        s = s.tail(end)?;
    }
    Ok(items)
}
fn field<'a>(items: &[(u64, Span<'a>)], id: u64) -> Option<Span<'a>> {
    items.iter().find(|(k, _)| *k == id).map(|x| x.1)
}
fn value(s: Span) -> Result<u64> {
    s.uint(0, s.len())
}
fn number(items: &[(u64, Span)], id: u64, default: u64) -> Result<u64> {
    Ok(field(items, id).map(value).transpose()?.unwrap_or(default))
}
fn add_block(
    t: &mut Track,
    track: u64,
    time: i64,
    block: Span,
    group: Option<&[(u64, Span)]>,
) -> Result<()> {
    let (id, n) = vint(block, false)?;
    if id != track {
        return Ok(());
    }
    let flags = block.u8(n + 2)?;
    need!(flags & 6 == 0, "laced WebM blocks unsupported");
    let pts = time + i64::from(block.u16(n)? as i16);
    let data = block.tail(n + 3)?;
    need!(
        data.len() > 0 && t.samples.len() < MAX_SAMPLES,
        "bad WebM block size"
    );
    let mut mask = 0..0;
    let mut duration = i64::from(t.scale) * i64::from(t.fps.1) / i64::from(t.fps.0);
    let mut key = flags & 128 != 0;
    if let Some(g) = group {
        key = field(g, 0xfb).is_none();
        if let Some(d) = field(g, 0x9b) {
            duration = i64::try_from(value(d)?).map_err(|_| "bad WebM duration")?;
        }
        if let Some(adds) = field(g, 0x75a1) {
            for (_, more) in children(adds)?.into_iter().filter(|(k, _)| *k == 0xa6) {
                let m = children(more)?;
                if number(&m, 0xee, 1)? == 1 {
                    let a = field(&m, 0xa5).ok_or("missing BlockAdditional")?;
                    need!(
                        mask.is_empty() && a.len() > 0,
                        "duplicate or empty VP9 alpha block"
                    );
                    mask = a.range();
                }
            }
        }
    }
    need!(
        t.alpha != mask.is_empty(),
        "WebM alpha metadata and mask disagree"
    );
    need!(
        duration > 0 && pts >= 0 && t.samples.last().is_none_or(|p| p.pts < pts),
        "invalid WebM video timing"
    );
    t.samples.push(Sample {
        bytes: data.range(),
        mask,
        pts,
        dts: pts,
        duration,
        key,
    });
    Ok(())
}
pub(super) fn tracks(file: Span) -> Result<Vec<Track>> {
    let root = children(file)?;
    let hdr = children(field(&root, 0x1a45dfa3).ok_or("missing EBML header")?)?;
    need!(
        field(&hdr, 0x4282).is_some_and(|d| d.bytes == b"webm"),
        "expected WebM"
    );
    let seg = children(field(&root, 0x18538067).ok_or("missing segment")?)?;
    let info = children(field(&seg, 0x1549a966).ok_or("missing segment info")?)?;
    let ns = number(&info, 0x2ad7b1, 1_000_000)?;
    need!(ns > 0 && 1_000_000_000 % ns == 0, "unsupported WebM clock");
    let scale = (1_000_000_000 / ns) as u32;
    let length = field(&info, 0x4489).ok_or("missing WebM duration")?;
    let duration = match length.len() {
        4 => f32::from_bits(length.u32(0)?) as f64,
        8 => f64::from_bits(value(length)?),
        _ => return Err("invalid duration"),
    };
    need!(
        duration.is_finite() && duration > 0. && duration < i64::MAX as f64,
        "invalid WebM duration"
    );
    let entries = children(field(&seg, 0x1654ae6b).ok_or("missing tracks")?)?;
    let mut selected = None;
    for (_, s) in entries.into_iter().filter(|(k, _)| *k == 0xae) {
        let fields = children(s)?;
        if number(&fields, 0x83, 0)? != 1 {
            continue;
        }
        need!(
            selected.is_none()
                && field(&fields, 0x86).is_some_and(|x| x.bytes == b"V_VP9")
                && field(&fields, 0x6d80).is_none(),
            "expected a single unencrypted VP9 video track"
        );
        let id = number(&fields, 0xd7, 0)?;
        let period = number(&fields, 0x23e383, 0)?;
        need!(
            id > 0 && period > 0 && period <= 1_000_000_000,
            "missing WebM track timing"
        );
        let vf = children(field(&fields, 0xe0).ok_or("missing video descriptor")?)?;
        let width = u32::try_from(number(&vf, 0xb0, 0)?).map_err(|_| "width too large")?;
        let height = u32::try_from(number(&vf, 0xba, 0)?).map_err(|_| "height too large")?;
        let alpha = number(&vf, 0x53c0, 0)? == 1;
        let full_range = if let Some(c) = field(&vf, 0x55b0) {
            number(&children(c)?, 0x55b9, 0)? == 2
        } else {
            false
        };
        // DefaultDuration is expressed in integer nanoseconds; recover the nominal clock.
        let rate = 1e9 / period as f64;
        let fps = if (rate - rate.round()).abs() < 0.0001 {
            (rate.round() as u32, 1)
        } else {
            let g = gcd(1_000_000_000, period as u32);
            (1_000_000_000 / g, period as u32 / g)
        };
        need!(width > 0 && height > 0, "missing WebM size");
        selected = Some((
            id,
            Track {
                codec: "vp9",
                width,
                height,
                scale,
                duration: duration.round() as i64,
                alpha,
                full_range,
                fps,
                ..Track::default()
            },
        ));
    }
    let (track, mut t) = selected.ok_or("missing VP9 track")?;
    for (_, cluster) in seg.into_iter().filter(|(k, _)| *k == 0x1f43b675) {
        let fields = children(cluster)?;
        let base = number(&fields, 0xe7, u64::MAX)?;
        need!(
            base <= i64::MAX as u64 - 32768,
            "missing or overflowing cluster clock"
        );
        for (k, s) in fields {
            match k {
                0xa3 => add_block(&mut t, track, base as i64, s, None)?,
                0xa0 => {
                    let group = children(s)?;
                    let block = field(&group, 0xa1).ok_or("missing Block")?;
                    add_block(&mut t, track, base as i64, block, Some(&group))?;
                }
                _ => (),
            }
        }
    }
    Ok(vec![t])
}
