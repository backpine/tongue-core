// Metal consumes the same validated command stream, glyphs and mip levels as GLES.
// The worker owns a single device context. Texture IDs never cross worker boundaries.
#[derive(Default)]
pub struct GpuRaster {
    width: u32,
    height: u32,
    root: u32,
    glyphs: HashMap<u64, Vec<Verb>>,
    images: HashMap<u32, GpuImage>,
    params: Vec<[f32; 4]>,
    segs: Vec<[f32; 4]>,
    instances: Vec<[i32; 12]>,
    covers: Vec<Vec<[i32; 12]>>,
    seq: i32,
    cmds: Vec<Cmd>,
    rects: Vec<IRect>,
    scratch: Vec<Seg>,
}
extern "C" {
    fn metal_texture(w: usize, h: usize, levels: usize) -> u32;
    fn metal_release(tex: u32);
    fn metal_upload(tex: u32, level: usize, data: *const u8, len: usize) -> bool;
    fn metal_begin(
        p: *const [f32; 4],
        np: usize,
        s: *const [f32; 4],
        ns: usize,
        instances: *const [i32; 12],
        n: usize,
    ) -> bool;
    fn metal_clear(tex: u32, color: *const f32);
    fn metal_copy(src: u32, dst: u32);
    fn metal_draw(
        tex: u32,
        x: i32,
        y: i32,
        start: usize,
        count: usize,
        image: u32,
        layer: u32,
        backdrop: u32,
        blend: u32,
    );
    fn metal_blur(tex: u32, region: *const i32, weights: *const f32, n: usize) -> bool;
    fn metal_end() -> bool;
}

fn texture(w: usize, h: usize, levels: usize) -> Result<u32, String> {
    let id = unsafe { metal_texture(w, h, levels) };
    if id == 0 {
        Err("Metal texture allocation failed".into())
    } else {
        Ok(id)
    }
}

impl GpuRaster {
    pub fn init_surface(&mut self, w: u32, h: u32) -> Result<(), String> {
        if self.root != 0 || w == 0 || h == 0 || w > 4096 || h > 4096 {
            return Err("Invalid Metal target".into());
        }
        self.root = texture(usize::try_from(w).unwrap(), usize::try_from(h).unwrap(), 0)?;
        self.width = w;
        self.height = h;
        Ok(())
    }
    pub fn composite_texture(&self) -> u32 {
        self.root
    }
    pub fn release_video(&mut self, id: u32) {
        if let Some(old) = self.images.remove(&id) {
            unsafe { metal_release(old.tex) }
        }
    }
    pub fn video_texture(&mut self, id: u32, width: u32, height: u32) -> u32 {
        let (Ok(mut w), Ok(mut h)) = (usize::try_from(width), usize::try_from(height)) else {
            return 0;
        };
        if w == 0 || h == 0 || w > 4096 || h > 4096 || w * h > 4096 * 2160 || self.root == 0 {
            return 0;
        }
        if let Some(i) = self.images.get(&id) {
            return if i.levels.first() == Some(&(w, h)) {
                i.tex
            } else {
                0
            };
        }
        let mut levels = vec![(w, h)];
        while w > 1 || h > 1 {
            w = (w / 2).max(1);
            h = (h / 2).max(1);
            levels.push((w, h));
        }
        let Ok(tex) = texture(levels[0].0, levels[0].1, levels.len()) else {
            return 0;
        };
        self.images.insert(id, GpuImage { tex, levels });
        tex
    }
    pub fn load_image(&mut self, id: u32, bytes: &[u8]) -> Result<(), String> {
        let image = Image::from_bytes(bytes)?;
        let tex = texture(image.width(), image.height(), image.level_count())?;
        let mut levels = Vec::new();
        for i in 0..image.level_count() {
            let level = image.level(i).ok_or("Missing image level")?;
            if !unsafe { metal_upload(tex, i, level.data.as_ptr(), level.data.len()) } {
                unsafe { metal_release(tex) };
                return Err("Invalid Metal mip level".into());
            }
            levels.push((level.w, level.h));
        }
        self.release_video(id);
        self.images.insert(id, GpuImage { tex, levels });
        Ok(())
    }
    pub fn render(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.build(bytes).map_err(|e| e.message)?;
        let mut targets = vec![0; self.rects.len()];
        targets[0] = self.root;
        let alloc = |i: usize| {
            let r = self.rects[i];
            texture(r.width().max(1), r.height().max(1), 0)
        };
        // Metal preserves instance order for premultiplied blending. Occluder
        // depth prepasses are a GLES optimization and are not required here.
        unsafe {
            if !metal_begin(
                self.params.as_ptr(),
                self.params.len(),
                self.segs.as_ptr(),
                self.segs.len(),
                self.instances.as_ptr(),
                self.instances.len(),
            ) {
                return Err("Metal buffer allocation failed".into());
            }
            for command in &self.cmds {
                match *command {
                    Cmd::Clear { target, color, .. } => {
                        if targets[target] == 0 {
                            targets[target] = alloc(target)?;
                        }
                        metal_clear(targets[target], color.as_ptr());
                    }
                    Cmd::Backdrop { from, to } => {
                        targets[to] = alloc(to)?;
                        metal_copy(targets[from], targets[to]);
                    }
                    Cmd::Draw {
                        target,
                        first,
                        count,
                        image,
                        layer,
                        how,
                    } => {
                        let (blend, backdrop) = match how {
                            DrawHow::Over(b) => (0, b.map_or(0, |i| targets[i])),
                            DrawHow::Plus => (1, 0),
                            DrawHow::Mask => (2, 0),
                        };
                        let r = self.rects[target];
                        let tex = image.and_then(|i| self.images.get(&i)).map_or(0, |i| i.tex);
                        metal_draw(
                            targets[target],
                            r.x0,
                            r.y0,
                            first,
                            count,
                            tex,
                            layer.map_or(0, |i| targets[i]),
                            backdrop,
                            blend,
                        );
                    }
                    Cmd::Blur {
                        target,
                        region,
                        sigma,
                    } => {
                        let r = self.rects[target];
                        let b = [
                            region.x0 - r.x0,
                            region.y0 - r.y0,
                            region.x1 - r.x0,
                            region.y1 - r.y0,
                        ];
                        let pass = |weights: &[f32], n| {
                            if metal_blur(
                                targets[target],
                                b.as_ptr(),
                                if weights.is_empty() {
                                    std::ptr::null()
                                } else {
                                    weights.as_ptr()
                                },
                                n,
                            ) {
                                Ok(())
                            } else {
                                Err("Metal blur failed".to_owned())
                            }
                        };
                        if sigma <= 3.0 {
                            let k = kernel(sigma);
                            pass(&k, k.len())?;
                        } else {
                            for n in boxes(sigma) {
                                pass(&[], n)?;
                            }
                        }
                    }
                    Cmd::Release { target } => metal_release(std::mem::take(&mut targets[target])),
                }
            }
            for t in targets.into_iter().skip(1).filter(|t| *t != 0) {
                metal_release(t);
            }
            if !metal_end() {
                return Err("Metal frame failed".into());
            }
        }
        Ok(())
    }
}

impl Drop for GpuRaster {
    fn drop(&mut self) {
        unsafe {
            for image in self.images.values() {
                metal_release(image.tex);
            }
            metal_release(self.root);
        }
    }
}
