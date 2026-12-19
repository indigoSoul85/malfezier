// Gear outlines for the decorative mechanisms: SVG path data centred on 0,0.
// Spur gears share a module (tooth size), so any two with the same module
// mesh when their centres sit rp1 + rp2 apart and their phases interleave.

const pt = (r, a) => `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;

/**
 * @param {{teeth:number, module?:number, spokes?:number}} g
 * @returns {{d:string, pitch:number, tip:number}} path (fill-rule evenodd) and radii
 */
export function gearPath({ teeth: N, module: m = 4, spokes = 0 }) {
  const rp = (m * N) / 2; // pitch radius: where teeth meet
  const ro = rp + m; // tip
  const rr = rp - 1.25 * m; // root
  const s = (2 * Math.PI) / N;
  const a0 = -Math.PI / 2; // first tooth points straight up at rotation 0

  let d = `M ${pt(rr, a0 - 0.5 * s)}`;
  for (let i = 0; i < N; i++) {
    const a = a0 + i * s;
    d += ` A ${rr} ${rr} 0 0 1 ${pt(rr, a - 0.27 * s)}`;
    d += ` L ${pt(ro, a - 0.13 * s)}`;
    d += ` A ${ro} ${ro} 0 0 1 ${pt(ro, a + 0.13 * s)}`;
    d += ` L ${pt(rr, a + 0.27 * s)}`;
    d += ` A ${rr} ${rr} 0 0 1 ${pt(rr, a + 0.5 * s)}`;
  }
  d += ' Z';

  // Spoked wheel: windows between the rim and the hub become holes.
  if (spokes >= 3) {
    const rim = rr - 1.3 * m;
    const hub = Math.max(rp * 0.3, 2 * m);
    const half = 0.8 * m; // half a spoke's width
    for (let k = 0; k < spokes; k++) {
      const p0 = a0 + (k * 2 * Math.PI) / spokes;
      const p1 = a0 + ((k + 1) * 2 * Math.PI) / spokes;
      const wr = half / rim, wh = half / hub;
      d += ` M ${pt(rim, p0 + wr)} A ${rim} ${rim} 0 0 1 ${pt(rim, p1 - wr)}`;
      d += ` L ${pt(hub, p1 - wh)} A ${hub} ${hub} 0 0 0 ${pt(hub, p0 + wh)} Z`;
    }
  }

  // Axle hole.
  const ax = Math.max(1.5, rp * 0.1);
  d += ` M ${ax} 0 A ${ax} ${ax} 0 1 0 ${-ax} 0 A ${ax} ${ax} 0 1 0 ${ax} 0 Z`;
  return { d, pitch: rp, tip: ro };
}

/**
 * Where to put gear B so it meshes with gear A, and how B's rotation follows A's.
 * @param {{x:number, y:number, teeth:number, module?:number}} a  gear A (centre, teeth)
 * @param {number} teethB
 * @param {number} angleDeg direction from A's centre to B's (SVG degrees, y down)
 * @returns {{x:number, y:number, follow:(rotA:number)=>number}} B's centre and rotation mapping
 */
export function meshWith(a, teethB, angleDeg) {
  const m = a.module ?? 4;
  const dist = (m * (a.teeth + teethB)) / 2;
  const th = (angleDeg * Math.PI) / 180;
  const sB = 360 / teethB;
  const ratio = a.teeth / teethB;
  // Rotation of A that puts one of its teeth on the line of centres; B must
  // then show a gap there. Gears turn in opposite directions.
  const rotA0 = angleDeg + 90;
  const rotB0 = angleDeg + 270 - sB / 2;
  const c = rotB0 + rotA0 * ratio;
  return {
    x: a.x + dist * Math.cos(th),
    y: a.y + dist * Math.sin(th),
    follow: (rotA) => c - rotA * ratio,
  };
}
