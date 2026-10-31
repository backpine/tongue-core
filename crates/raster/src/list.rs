//! Reading the display list. Every read is checked; bad input becomes an error, never a panic.
//! The opcode numbers match docs/display-list.md and packages/engine/src/paint/list.ts.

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
        let mut stops = Vec::with_capacity(n as usize);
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
        let mut out = Vec::with_capacity(n.min(4096) as usize);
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
