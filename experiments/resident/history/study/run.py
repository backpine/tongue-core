import os,subprocess,time,json,sys,resource
os.chdir(os.path.dirname(os.path.abspath(__file__)))
def bench(mode,frm,n,workers=8,tag=''):
    path=os.getcwd()+'/'+mode+tag+'.mp4'
    req=dict(film=os.getcwd()+'/film',sources={},out=path,**{'from':frm,'to':frm+n},scale=1,workers=workers,raster='native',encoder='x264',settings={'preset':'veryfast','threads':2,'crf':14})
    def cpu():
        r=resource.getrusage(resource.RUSAGE_CHILDREN)
        return r.ru_stime+r.ru_utime
    a=cpu()
    t=time.monotonic()
    result=subprocess.check_output(['bun','tools/render-bench/child.ts',json.dumps(req)],env={**os.environ,'STUDY':mode},timeout=90,text=True)
    s=time.monotonic()-t
    c=cpu()-a
    res=json.loads(result.strip().splitlines()[-1])
    print(mode,frm,n,workers,round(s,3),round(c,3),res['profile']['pieces'],round(res['profile']['wall']['join'],3),os.stat(path).st_size,flush=True)
    with open('results.jsonl','a') as f: f.write(json.dumps(dict(mode=mode,frm=frm,n=n,workers=workers,wall=s,cpu=c,result=res))+'\n')
if __name__=='__main__':bench(sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4]))
