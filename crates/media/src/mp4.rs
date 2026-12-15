use super::*;

// Parse only the box levels we understand. Every span carries a file offset for
// subsequent reads, so stco/co64 offsets are checked against real mdat extents.
struct Boxes<'a>(Vec<(&'a [u8], Span<'a>)>);
impl<'a> Boxes<'a> {
    fn parse(mut s: Span<'a>) -> Result<Self> {
        let mut out = vec![];
        while s.len() > 0 {
            let tag = s.sub(4, 8)?.bytes;
            let (header, end) = match s.u32(0)? {
                0 => (8, s.len()),
                1 => (
                    16,
                    usize::try_from(s.uint(8, 8)?).map_err(|_| "oversized box")?,
                ),
                x => (8, x as usize),
            };
            out.push((tag, s.sub(header, end)?));
            need!(out.len() <= 65536, "too many boxes");
            s = s.tail(end)?;
        }
        Ok(Self(out))
    }
    fn get(&self, k: &[u8]) -> Option<Span<'a>> {
        self.0.iter().find(|(tag, _)| *tag == k).map(|e| e.1)
    }
    fn require(&self, k: &[u8]) -> Result<Span<'a>> {
        self.get(k).ok_or("missing required MP4 box")
    }
    fn children(&self, k: &[u8]) -> Result<Self> {
        Self::parse(self.require(k)?)
    }
}
fn entries(s: Span, stride: usize) -> Result<usize> {
    let n = s.u32(4)? as usize;
    need!(
        n > 0 && n <= MAX_SAMPLES && s.len() == 8 + n * stride,
        "bad MP4 table size"
    );
    Ok(n)
}
fn table_runs(s: Span, n: usize, mut f: impl FnMut(usize, u32) -> Result<()>) -> Result<()> {
    let mut at = 0;
    for i in 0..entries(s, 8)? {
        let num = s.u32(8 + 8 * i)? as usize;
        let val = s.u32(12 + 8 * i)?;
        need!(num != 0 && at + num <= n, "invalid time run");
        for j in at..at + num {
            f(j, val)?;
        }
        at += num;
    }
    need!(at == n, "incomplete MP4 time table");
    Ok(())
}
fn clock(md: Span) -> Result<(u32, i64)> {
    let (i, n) = match md.u8(0)? {
        0 => (12, 4),
        1 => (20, 8),
        _ => return Err("unsupported mdhd version"),
    };
    let scale = md.u32(i)?;
    need!(
        scale > 0 && scale <= i32::MAX as u32,
        "invalid track timescale"
    );
    Ok((
        scale,
        i64::try_from(md.uint(i + 4, n)?).map_err(|_| "duration out of bounds")?,
    ))
}
fn edit(tr: &Boxes) -> Result<i64> {
    let Some(edts) = tr.get(b"edts") else {
        return Ok(0);
    };
    let e = Boxes::parse(edts)?.require(b"elst")?;
    let width = match e.u8(0)? {
        0 => 4,
        1 => 8,
        _ => return Err("bad edit list version"),
    };
    need!(
        entries(e, 2 * width + 4)? == 1 && e.u32(8 + 2 * width)? == 65536,
        "multiple or non-unit edits unsupported"
    );
    let shift = e.uint(8 + width, width)?;
    need!(shift <= i32::MAX as u64, "empty or oversized edit");
    Ok(shift as i64)
}
fn descriptor(mut s: Span, tag: u8) -> Result<Span> {
    need!(s.u8(0)? == tag, "invalid MPEG-4 descriptor");
    s = s.tail(1)?;
    let mut len = 0;
    for _ in 0..4 {
        let b = s.u8(0)?;
        s = s.tail(1)?;
        len = (len << 7) | (b as usize & 127);
        if b & 128 == 0 {
            return s.sub(0, len);
        }
    }
    Err("bad MPEG-4 length")
}
fn sample_entry(stsd: Span, video: bool, t: &mut Track) -> Result<()> {
    need!(stsd.u32(4)? == 1, "changing MP4 configuration unsupported");
    let list = Boxes::parse(stsd.tail(8)?)?;
    need!(list.0.len() == 1, "invalid sample description");
    let (name, s) = list.0[0];
    need!(s.u16(6)? == 1, "unsupported external data reference");
    if video {
        t.width = s.u16(24)?;
        t.height = s.u16(26)?;
        need!(t.width > 0 && t.height > 0, "bad picture size");
        let children = Boxes::parse(s.tail(78)?)?;
        let cfg = match name {
            b"avc1" | b"avc3" => {
                t.codec = "h264";
                children.require(b"avcC")?
            }
            b"hvc1" | b"hev1" => {
                t.codec = "hevc";
                children.require(b"hvcC")?
            }
            _ => return Err("unsupported MP4 video codec"),
        };
        need!(
            cfg.u8(0)? == 1
                && cfg.len() >= if t.codec == "hevc" { 23 } else { 7 }
                && cfg.len() <= 1024 * 1024,
            "bad decoder configuration"
        );
        t.config = cfg.range();
        if let Some(col) = children.get(b"colr") {
            if col.sub(0, 4)?.bytes == b"nclx" {
                t.full_range = col.u8(10)? & 128 != 0;
            }
        }
    } else {
        need!(
            name == b"mp4a" && s.u16(8)? == 0,
            "only AAC LC audio is supported in MP4"
        );
        let esds = Boxes::parse(s.tail(28)?)?.require(b"esds")?;
        let es = descriptor(esds.tail(4)?, 3)?;
        need!(es.u8(2)? & 0xe0 == 0, "extended ES descriptor unsupported");
        let cfg = descriptor(es.tail(3)?, 4)?;
        need!(cfg.u8(0)? == 0x40, "expected MPEG-4 audio");
        let asc = descriptor(cfg.tail(13)?, 5)?;
        let header = asc.u16(0)?;
        let rate = [
            96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
        ];
        need!(
            header >> 11 == 2 && rate.get(((header >> 7) & 15) as usize) == Some(&t.scale),
            "expected AAC LC with matching clock"
        );
        t.channels = (header >> 3) & 15;
        need!((1..=2).contains(&t.channels), "expected mono or stereo");
        t.codec = "aac";
        t.config = asc.range();
    }
    Ok(())
}
fn locations(st: &Boxes, media: &[Range<usize>], samples: &mut [Sample]) -> Result<()> {
    let sizes = st.require(b"stsz")?;
    let fixed = sizes.u32(4)? as usize;
    need!(
        sizes.len() == 12 + if fixed == 0 { samples.len() * 4 } else { 0 },
        "invalid stsz table"
    );
    let (off, stride) = if let Some(wide) = st.get(b"co64") {
        (wide, 8)
    } else {
        (st.require(b"stco")?, 4)
    };
    let chunks = entries(off, stride)?;
    let sc = st.require(b"stsc")?;
    let changes = entries(sc, 12)?;
    let (mut next, mut per, mut idx) = (0, 0, 0);
    for chunk in 1..=chunks {
        if next < changes && sc.u32(8 + next * 12)? as usize == chunk {
            per = sc.u32(12 + next * 12)? as usize;
            need!(
                sc.u32(16 + next * 12)? == 1,
                "unexpected sample description"
            );
            next += 1;
        }
        need!(
            per > 0 && idx + per <= samples.len(),
            "invalid sample-to-chunk map"
        );
        let mut at = usize::try_from(off.uint(8 + (chunk - 1) * stride, stride)?)
            .map_err(|_| "invalid chunk offset")?;
        let m = media.partition_point(|r| r.end <= at);
        let extent = media.get(m).ok_or("chunk outside mdat")?;
        need!(extent.contains(&at), "chunk outside mdat");
        for _ in 0..per {
            let len = if fixed > 0 {
                fixed
            } else {
                sizes.u32(12 + idx * 4)? as usize
            };
            need!(
                len > 0 && len <= 32 * 1024 * 1024 && len <= extent.end - at,
                "invalid MP4 sample extent"
            );
            samples[idx].bytes = at..at + len;
            at += len;
            idx += 1;
        }
    }
    need!(
        next == changes && idx == samples.len(),
        "incomplete MP4 chunk map"
    );
    Ok(())
}
// Only the movie metadata needs to be resident. Seek over even multi-gigabyte mdat boxes.
pub(super) fn tracks(file: &mut (impl Read + Seek), len: usize) -> Result<Vec<Track>> {
    let mut pos = 0;
    let mut movie = None;
    let mut media = Vec::new();
    for _ in 0..65536 {
        if pos == len {
            break;
        }
        let mut header = [0; 8];
        read_at(file, pos, &mut header)?;
        let raw = Span {
            bytes: &header,
            at: pos,
        }
        .u32(0)?;
        let (skip, size) = match raw {
            0 => (8, len - pos),
            1 => {
                let mut wide = [0; 8];
                read_at(file, pos + 8, &mut wide)?;
                (
                    16,
                    usize::try_from(u64::from_be_bytes(wide)).map_err(|_| "oversized box")?,
                )
            }
            size => (8, size as usize),
        };
        need!(size >= skip && size <= len - pos, "invalid root box length");
        let range = pos + skip..pos + size;
        match &header[4..] {
            b"moov" => {
                need!(
                    movie.is_none() && range.len() <= 64 * 1024 * 1024,
                    "duplicate or oversized moov"
                );
                let mut data = vec![0; range.len()];
                read_at(file, range.start, &mut data)?;
                movie = Some((range.start, data));
            }
            b"mdat" => media.push(range),
            b"moof" => return Err("fragmented MP4 unsupported"),
            _ => (),
        }
        pos += size;
    }
    need!(pos == len, "too many MP4 boxes");
    let (at, bytes) = movie.ok_or("missing moov")?;
    let moov = Boxes::parse(Span { bytes: &bytes, at })?;
    need!(moov.get(b"mvex").is_none(), "fragmented MP4 unsupported");
    let mut out = vec![];
    let mut total = 0;
    for (_, s) in moov.0.iter().filter(|(k, _)| *k == b"trak") {
        let tr = Boxes::parse(*s)?;
        let md = tr.children(b"mdia")?;
        let video = match md.require(b"hdlr")?.sub(8, 12)?.bytes {
            b"vide" => true,
            b"soun" => false,
            _ => continue,
        };
        need!(out.len() < 8, "too many MP4 tracks");
        let st = md.children(b"minf")?.children(b"stbl")?;
        let (scale, duration) = clock(md.require(b"mdhd")?)?;
        let mut t = Track {
            scale,
            duration,
            ..Track::default()
        };
        sample_entry(st.require(b"stsd")?, video, &mut t)?;
        let count = st.require(b"stsz")?.u32(8)? as usize;
        total += count;
        need!(count > 0 && total <= MAX_SAMPLES, "invalid sample count");
        t.samples.resize(count, Sample::default());
        locations(&st, &media, &mut t.samples)?;
        let shift = edit(&tr)?;
        let mut dts = -shift;
        let mut step = 0;
        table_runs(st.require(b"stts")?, count, |i, delta| {
            need!(delta > 0, "zero sample duration");
            step = gcd(step, delta);
            let p = &mut t.samples[i];
            p.dts = dts;
            p.pts = dts;
            p.duration = i64::from(delta);
            dts += p.duration;
            Ok(())
        })?;
        if let Some(ct) = st.get(b"ctts") {
            let version = ct.u8(0)?;
            need!(version <= 1, "ctts version");
            table_runs(ct, count, |i, delta| {
                t.samples[i].pts += if version == 1 {
                    i64::from(delta as i32)
                } else {
                    i64::from(delta)
                };
                Ok(())
            })?;
        }
        if let Some(sync) = st.get(b"stss") {
            let mut prev = 0;
            for i in 0..entries(sync, 4)? {
                let number = sync.u32(8 + 4 * i)? as usize;
                need!(number > prev && number <= count, "invalid sync sample");
                t.samples[number - 1].key = true;
                prev = number;
            }
        } else {
            for p in &mut t.samples {
                p.key = true;
            }
        }
        if video {
            // Some variable-rate MP4s carry different decode and presentation
            // spans. The edited PTS clock is authoritative for the visible duration.
            let last = t.samples.iter().map(|p| p.pts).max().unwrap();
            need!(
                duration == dts + shift || duration == last + i64::from(step),
                "inconsistent presentation duration"
            );
            let g = gcd(scale, step);
            t.fps = (scale / g, step / g);
        } else {
            need!(duration == dts + shift, "inconsistent audio duration");
            t.duration -= shift;
        }
        out.push(t);
    }
    Ok(out)
}
