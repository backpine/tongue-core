use std::{
    ffi::{c_char, c_void, CStr},
    sync::mpsc::{sync_channel, Receiver, SyncSender},
    thread::{self, JoinHandle},
};
extern "C" {
    fn start_video(p: *const c_char, w: i32, h: i32, fps: i32) -> *mut c_void;
    fn raw_frame(r: *mut c_void, d: *const u8);
}
struct Writer {
    tx: SyncSender<usize>,
    rx: Receiver<()>,
    pending: bool,
    handle: JoinHandle<()>,
}
#[no_mangle]
unsafe extern "C" fn new_writer(p: *const c_char, w: i32, h: i32, fps: i32) -> *mut Writer {
    let file = CStr::from_ptr(p).to_owned();
    let (tx, frames) = sync_channel::<usize>(1);
    let (ack, rx) = sync_channel::<()>(1);
    let handle = thread::spawn(move || {
        let r = start_video(file.as_ptr(), w, h, fps);
        for ptr in frames {
            raw_frame(r, ptr as *const u8);
            ack.send(()).unwrap();
        }
        raw_frame(r, std::ptr::null());
    });
    Box::into_raw(Box::new(Writer {
        tx,
        rx,
        pending: false,
        handle,
    }))
}
#[no_mangle]
unsafe extern "C" fn push_frame(writer: *mut Writer, ptr: *const u8) {
    let w = &mut *writer;
    if w.pending {
        w.rx.recv().unwrap();
    }
    w.tx.send(ptr as usize).unwrap();
    w.pending = true;
}
#[no_mangle]
unsafe extern "C" fn close_writer(writer: *mut Writer) {
    let w = Box::from_raw(writer);
    if w.pending {
        w.rx.recv().unwrap();
    }
    drop(w.tx);
    w.handle.join().unwrap();
}
