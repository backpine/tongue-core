//! Reading the display list. Every read is checked; bad input becomes an error, never a panic.
//! The opcode numbers match docs/display-list.md and packages/engine/src/paint/list.ts.

use crate::geom::{Affine, Homography};
use crate::layer::{Blend, Effects};
use crate::paint::{Paint, Stop};
use crate::path::Verb;

pub const MAGIC: u32 = 0x4C44_4C52;
pub const VERSION: u32 = 2;

pub const OP_END: u32 = 0;
pub const OP_TRANSFORM: u32 = 1;
pub const OP_FILL_RRECT: u32 = 2;
pub const OP_STROKE_RRECT: u32 = 3;
pub const OP_SHADOW_RRECT: u32 = 4;
pub const OP_FILL_PATH: u32 = 5;
pub const OP_GLYPHS: u32 = 6;
pub const OP_IMAGE: u32 = 7;
pub const OP_PUSH_CLIP: u32 = 8;
pub const OP_POP_CLIP: u32 = 9;
pub const OP_PUSH_LAYER: u32 = 10;
pub const OP_POP_LAYER: u32 = 11;
pub const OP_POP_MASK: u32 = 12;

const MAX_VERBS: u32 = 1 << 20;
const MAX_GLYPHS: u32 = 1 << 20;

/// An error with a stable negative code for the JS side and a message for humans.
#[derive(Debug)]
pub struct Fail {
    pub code: i32,
    pub message: String,
}

impl Fail {
    pub fn new(code: i32, message: impl Into<String>) -> Fail {
        Fail { code, message: message.into() }
    }
}

pub const E_HEADER: i32 = -1;
pub const E_TRUNCATED: i32 = -2;
pub const E_OPCODE: i32 = -3;
pub const E_VALUE: i32 = -4;
pub const E_MISSING: i32 = -5;
pub const E_BALANCE: i32 = -6;
pub const E_STATE: i32 = -7;

pub struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8]) -> Reader<'a> {
        Reader { data, pos: 0 }
    }

    pub fn offset(&self) -> usize {
        self.pos
    }

    pub fn at_end(&self) -> bool {
        self.pos >= self.data.len()
    }

    pub fn u32(&mut self) -> Result<u32, Fail> {
        match self.data.get(self.pos..self.pos + 4) {
            Some(b) => {
                self.pos += 4;
                Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            }
            None => Err(Fail::new(E_TRUNCATED, format!("display list ends early at byte {}", self.pos))),
        }
    }

    pub fn f32(&mut self) -> Result<f32, Fail> {
        let at = self.pos;
        let v = f32::from_bits(self.u32()?);
        if v.is_finite() {
            Ok(v)
        } else {
            Err(Fail::new(E_VALUE, format!("non-finite number at byte {at}")))
        }
    }

    pub fn color(&mut self) -> Result<[f32; 4], Fail> {
        Ok([self.f32()?, self.f32()?, self.f32()?, self.f32()?])
    }

    pub fn paint(&mut self) -> Result<Paint, Fail> {
        let at = self.pos;
        match self.u32()? {
            0 => Ok(Paint::Solid(self.color()?)),
            1 => {
                let (x0, y0, x1, y1) = (self.f32()?, self.f32()?, self.f32()?, self.f32()?);
                Ok(Paint::linear(x0, y0, x1, y1, self.stops()?))
            }
            2 => {
                let (cx, cy, rx, ry) = (self.f32()?, self.f32()?, self.f32()?, self.f32()?);
                Ok(Paint::radial(cx, cy, rx, ry, self.stops()?))
            }
            3 => {
                let (ridged, band) = (self.u32()? != 0, self.u32()? != 0);
                let (size, threshold, soft) = (self.f32()?, self.f32()?, self.f32()?);
                if !(size > 0.0) || !(soft > 0.0) {
                    return Err(Fail::new(E_VALUE, format!("a noise paint needs a size and softness above 0, at byte {at}")));
                }
                Ok(Paint::Noise { ridged, band, inv_size: 1.0 / size, threshold, soft, color: self.color()? })
            }
            k => Err(Fail::new(E_VALUE, format!("unknown paint kind {k} at byte {at}"))),
        }
    }

    fn stops(&mut self) -> Result<Vec<Stop>, Fail> {
        let n = self.u32()?;
        if !(2..=16).contains(&n) {
            return Err(Fail::new(E_VALUE, format!("a gradient needs 2 to 16 stops, got {n}")));
        }
        let mut stops = Vec::with_capacity(capacity(n)?);
        for _ in 0..n {
            stops.push(Stop { offset: self.f32()?, color: self.color()? });
        }
        Ok(stops)
    }

    pub fn verbs(&mut self) -> Result<Vec<Verb>, Fail> {
        let n = self.u32()?;
        if n > MAX_VERBS {
            return Err(Fail::new(E_VALUE, format!("path has too many verbs ({n})")));
        }
        let mut out = Vec::with_capacity(capacity(n.min(4096))?);
        for _ in 0..n {
            let at = self.pos;
            out.push(match self.u32()? {
                0 => Verb::Move(self.f32()?, self.f32()?),
                1 => Verb::Line(self.f32()?, self.f32()?),
                2 => Verb::Quad(self.f32()?, self.f32()?, self.f32()?, self.f32()?),
                3 => Verb::Cubic(self.f32()?, self.f32()?, self.f32()?, self.f32()?, self.f32()?, self.f32()?),
                4 => Verb::Close,
                k => return Err(Fail::new(E_VALUE, format!("unknown path verb {k} at byte {at}"))),
            });
        }
        Ok(out)
    }

    pub fn glyph_count(&mut self) -> Result<u32, Fail> {
        let n = self.u32()?;
        if n > MAX_GLYPHS {
            return Err(Fail::new(E_VALUE, format!("too many glyphs in one run ({n})")));
        }
        Ok(n)
    }
}

/// One decoded op.
pub enum Op {
    Transform(Affine),
    FillRRect { rect: [f32; 4], radii: [f32; 4], paint: Paint },
    StrokeRRect { rect: [f32; 4], radii: [f32; 4], width: f32, paint: Paint },
    Shadow { rect: [f32; 4], radius: f32, sigma: f32, color: [f32; 4] },
    FillPath { even_odd: bool, paint: Paint, verbs: Vec<Verb> },
    Glyphs { font: u32, size: f32, color: [f32; 4], run: Vec<(u32, f32, f32)> },
    Image { id: u32, src: [f32; 4], dst: [f32; 4], radius: f32, opacity: f32 },
    PushClip { rect: [f32; 4], radius: f32 },
    PopClip,
    PushLayer { rect: [f32; 4], effects: Effects },
    PopLayer { projective: Option<Homography> },
    /// Pops a layer and multiplies its parent by its alpha (inverted: by one minus its alpha).
    PopMask { invert: bool },
}

/// Reads the header and decodes the ops.
pub fn parse(bytes: &[u8], width: u32, height: u32) -> Result<([f32; 4], Vec<Op>), Fail> {
    let mut r = Reader::new(bytes);
    if r.u32()? != MAGIC {
        return Err(Fail::new(E_HEADER, "not a tongue display list (bad magic)"));
    }
    let version = r.u32()?;
    if version != VERSION {
        return Err(Fail::new(E_HEADER, format!("display list version {version}, raster speaks {VERSION}")));
    }
    let (w, h) = (r.u32()?, r.u32()?);
    if w != width || h != height {
        return Err(Fail::new(E_HEADER, format!("display list is {w}x{h} but the surface is {}x{}", width, height)));
    }
    let clear = r.color()?;
    let ops = decode(&mut r)?;
    if !r.at_end() {
        return Err(Fail::new(E_VALUE, format!("{} stray bytes after END", bytes.len() - r.offset())));
    }
    Ok((clear, ops))
}

fn decode(r: &mut Reader) -> Result<Vec<Op>, Fail> {
    let mut ops = Vec::new();
    loop {
        let at = r.offset();
        let op = r.u32()?;
        let f4 = |r: &mut Reader| -> Result<[f32; 4], Fail> { Ok([r.f32()?, r.f32()?, r.f32()?, r.f32()?]) };
        ops.push(match op {
            OP_END => break,
            OP_TRANSFORM => Op::Transform(Affine { a: r.f32()?, b: r.f32()?, c: r.f32()?, d: r.f32()?, e: r.f32()?, f: r.f32()? }),
            OP_FILL_RRECT => {
                let rect = f4(r)?;
                let radii = f4(r)?;
                Op::FillRRect { rect, radii, paint: r.paint()? }
            }
            OP_STROKE_RRECT => {
                let rect = f4(r)?;
                let radii = f4(r)?;
                let width = r.f32()?;
                Op::StrokeRRect { rect, radii, width, paint: r.paint()? }
            }
            OP_SHADOW_RRECT => {
                let rect = f4(r)?;
                let (radius, sigma) = (r.f32()?, r.f32()?);
                Op::Shadow { rect, radius, sigma, color: r.color()? }
            }
            OP_FILL_PATH => {
                let rule = r.u32()?;
                if rule > 1 {
                    return Err(Fail::new(E_VALUE, format!("unknown fill rule {rule} at byte {at}")));
                }
                let paint = r.paint()?;
                Op::FillPath { even_odd: rule == 1, paint, verbs: r.verbs()? }
            }
            OP_GLYPHS => {
                let font = r.u32()?;
                let size = r.f32()?;
                let color = r.color()?;
                let n = r.glyph_count()?;
                let mut run = Vec::with_capacity(capacity(n.min(65536))?);
                for _ in 0..n {
                    run.push((r.u32()?, r.f32()?, r.f32()?));
                }
                Op::Glyphs { font, size, color, run }
            }
            OP_IMAGE => {
                let id = r.u32()?;
                let src = f4(r)?;
                let dst = f4(r)?;
                Op::Image { id, src, dst, radius: r.f32()?, opacity: r.f32()? }
            }
            OP_PUSH_CLIP => {
                let rect = f4(r)?;
                Op::PushClip { rect, radius: r.f32()? }
            }
            OP_POP_CLIP => Op::PopClip,
            OP_PUSH_LAYER => {
                let rect = f4(r)?;
                let (opacity, brightness, saturate, blur) = (r.f32()?, r.f32()?, r.f32()?, r.f32()?);
                let (contrast, hue_cos, hue_sin) = (r.f32()?, r.f32()?, r.f32()?);
                let mode = r.u32()?;
                let blend = Blend::from_u32(mode).ok_or_else(|| Fail::new(E_VALUE, format!("unknown blend mode {mode} at byte {at}")))?;
                Op::PushLayer { rect, effects: Effects { opacity, brightness, saturate, blur, contrast, hue_cos, hue_sin, blend } }
            }
            OP_POP_LAYER => {
                let mode = r.u32()?;
                let projective = match mode {
                    0 => None,
                    1 => {
                        let mut m = [0.0f32; 9];
                        for v in &mut m {
                            *v = r.f32()?;
                        }
                        Some(Homography { m })
                    }
                    _ => return Err(Fail::new(E_VALUE, format!("unknown POP_LAYER mode {mode} at byte {at}"))),
                };
                Op::PopLayer { projective }
            }
            OP_POP_MASK => {
                let flag = r.u32()?;
                if flag > 1 {
                    return Err(Fail::new(E_VALUE, format!("POP_MASK flag {flag} at byte {at}")));
                }
                Op::PopMask { invert: flag == 1 }
            }
            _ => return Err(Fail::new(E_OPCODE, format!("unknown opcode {op} at byte {at}"))),
        });
    }
    Ok(ops)
}

fn capacity(count: u32) -> Result<usize, Fail> {
    usize::try_from(count).map_err(|_| Fail::new(E_VALUE, "list count exceeds host capacity"))
}
