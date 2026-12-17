from pathlib import Path
import csv, json, hashlib, statistics, subprocess

def digest(path, kind):
    return subprocess.check_output(["ffmpeg","-v","error","-i",str(path),"-map","0:"+kind,"-f","hash","-"],text=True).strip().split("=")[1]

def entry(row):
    z=row["result"]
    path=Path(z["out"])
    profile=z["profile"]
    return dict(file=path.name,scene="check" if row["workers"]==1 else ("graphics" if row["frm"]==0 else "footage"),
                path=row["mode"],workers=row["workers"],first_frame=row["frm"],frames=row["n"],
                render_seconds=z["seconds"],wall_seconds=row["wall"],cpu_seconds=row["cpu"],
                pieces=profile["pieces"],decoder_starts=profile["decoders"]["starts"],
                **{key+"_seconds":value for key,value in profile["wall"].items()},
                bytes=path.stat().st_size,mp4_sha256=hashlib.sha256(path.read_bytes()).hexdigest())
rows=[entry(json.loads(line)) for line in Path("results.jsonl").read_text().splitlines()]
with open("measurements.csv","w") as f:
    writer=csv.DictWriter(f,fieldnames=rows[0].keys())
    writer.writeheader()
    writer.writerows(rows)
for scene in ["graphics","footage"]:
    for field in ["render_seconds","wall_seconds","cpu_seconds","join_seconds"]:
        samples=[[r[field] for r in rows if r["scene"]==scene and r["path"]==mode] for mode in ["cli","lib"]]
        a,b=map(statistics.median,samples)
        print(f"{scene:10s} {field:15s} {a:.4f} vs {b:.4f}   {100*(b/a-1):+.2f}%   paired changes",[round(100*(y/x-1),1) for x,y in zip(*samples)])
    paired=[(r,next(s for s in rows if s["file"]=="lib"+r["file"][3:])) for r in rows if r["scene"]==scene and r["path"]=="cli"]
    print("Identical containers",sum(a["mp4_sha256"]==b["mp4_sha256"] for a,b in paired),"of",len(paired))
with open("checks.txt","w") as f:
    for stream in ["v","a"]:
        a,b=[digest(m+".mp4",stream) for m in ["cli","lib"]]
        print("60-frame test",stream,"same decoded data",a==b,a,b,file=f)
with open('checks.txt','a') as f:
    for a,b in [(r,next(s for s in rows if s["file"]=="lib"+r["file"][3:])) for r in rows if r["path"]=="cli"]:
        left,right = [Path(x['file']).read_bytes() for x in (a,b)]
        tag = b'Lavc60.31.102 libx264'
        tag = bytes([len(tag)])+tag
        tag_only=left.count(tag)==1 and left.replace(tag,bytes(len(tag)))==right
        def streams(file):
            content=subprocess.check_output(["ffmpeg","-v","error","-i",file,"-map","0:v","-map","0:a","-c","copy","-f","streamhash","-"],text=True)
            return [row.split('=')[1] for row in content.splitlines()]
        s,t=streams(a['file']), streams(b['file'])
        print(a["file"],b["file"],"only encoder tag differs",tag_only,"same video payload",s[0]==t[0],"same audio payload",s[1]==t[1],"piece counts",a["pieces"],b["pieces"],file=f)
