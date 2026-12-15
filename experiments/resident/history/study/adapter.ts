import { dlopen, FFIType as T } from 'bun:ffi';
const native=process.env.STUDY==='lib'?dlopen(process.env.TONGUE_STUDY_LIB!,{
   new_writer:{args:[T.ptr,T.i32,T.i32,T.i32],returns:T.ptr},
   push_frame:{args:[T.ptr,T.ptr],returns:T.void},
   close_writer:{args:[T.ptr],returns:T.void},
}):null;
function trial(target:EncodeTarget): Encoder{
 const x=native!.symbols;
 const w=x.new_writer(Buffer.from(target.out+'\0'),target.width,target.height,target.fps);
 let active:Uint8Array|null=null;
 return {
   async write(frame:Uint8Array){
     x.push_frame(w,frame);
     active=frame;
   },
   async finish(){
     x.close_writer(w);
     if(!active) throw new Error('no frames');
     active=null;
   }
 }
}
