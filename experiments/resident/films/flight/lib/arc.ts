import { math } from "@tongue-core/film";

export const handoff = 13;
export const flight = 52;
function curve(a: number, b: number, c: number, d: number, t: number) {
  const u = 1-t;
  return a*u*u*u + 3*b*u*u*t + 3*c*u*t*t + d*t*t*t;
}

// A near pass at chest height, a narrow turn beyond the right shoulder,
// and a longer receding curve past the hat toward the upper left.
export function orbit(age: number) {
  const t = math.unlerp(0,handoff,age);
  const u = math.unlerp(handoff,flight,age);
  const side = math.sin(t*t*(3-2*t)*math.PI/2);
  const turn = side * (1-math.unlerp(0,.36,u)) ** 2;
  const settle = math.unlerp(0,.35,u);
  return {
    x: curve(1180, 1380, 1694, 1694,t) + curve(0,0,-1280,-1544,u),
    y: curve(932, 891, 847, 744,t) + curve(0,-227,-290,-724,u),
    scale: 1 - .31*side + .16*settle*(2-settle) - .24*u*u,
    turn: 57*turn - 13*math.sin(math.PI*u),
    rotate: -7*turn + 5*math.sin(math.PI*u),
    opacity: (1-.07*side) * (1 - math.unlerp(.65,1,u)),
  };
}
