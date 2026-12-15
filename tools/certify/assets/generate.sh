#!/usr/bin/env bash
# Maintainer tool. Bundle the committed bytes, never regenerate on a candidate host.
set -eu
cd "$(dirname "$0")"
encode() { ffmpeg -v error -y -f lavfi -i "$1" -threads 1 "${@:2}"; }
source='testsrc2=size=160x90:rate=30:duration=2'
encode "$source" -c:v libx264 -g 15 -bf 0 -crf 16 pattern.mp4
encode "$source" -vf "select='gte(n,30)+not(mod(n,3))'" -fps_mode vfr -c:v libx264 -g 10 -bf 0 variable.mp4
encode 'color=red:s=160x90:r=30:d=1,format=yuva420p,geq=lum=81:cb=90:cr=240:a=if(lt(abs(X-30-3*N)\,24)\,255\,0)' -c:v libvpx-vp9 -auto-alt-ref 0 -lossless 1 stripe.webm
encode "$source" -frames:v 1 tile.png
encode 'aevalsrc=0.48*sin(2*PI*440*t)|0.38*sin(2*PI*733*t):s=44100:d=1' -c:a pcm_s16le tones.wav
encode 'aevalsrc=if(lt(mod(n\,12000)\,96)\,0.65\,0)|if(lt(mod(n+6000\,12000)\,96)\,0.45\,0):s=48000:d=1' -c:a flac ticks.flac
