import * as THREE from 'three';
import { CarBodyId } from '../types/game';

type Track = <T extends { dispose: () => void }>(item: T) => T;
type Point = [z: number, y: number];

interface Cabin {
  // Matches the hull profile: windscreen base, roof front, roof rear, rear window base.
  outline: [Point, Point, Point, Point];
  width: number;
  bevel: number;
}

const CABINS: Record<CarBodyId, Cabin> = {
  interceptor: {
    outline: [[1.12, 0.82], [0.25, 1.32], [-1.05, 1.32], [-1.78, 0.88]],
    width: 2.0,
    bevel: 0.08,
  },
  valkyrie: {
    outline: [[1.1, 0.68], [0.2, 1.12], [-1.1, 1.12], [-2.15, 0.72]],
    width: 2.06,
    bevel: 0.08,
  },
  phantom: {
    outline: [[1.15, 0.78], [0.15, 1.24], [-1.05, 1.22], [-2.12, 0.78]],
    width: 1.98,
    bevel: 0.08,
  },
  titan: {
    outline: [[0.95, 0.95], [0.35, 1.5], [-1.35, 1.5], [-1.75, 0.98]],
    width: 2.1,
    bevel: 0.09,
  },
};

/** A flat convex pane from its corners. */
function pane(corners: THREE.Vector3[], material: THREE.Material, track: Track): THREE.Mesh {
  const vertices: number[] = [];
  for (let i = 1; i < corners.length - 1; i++) {
    for (const p of [corners[0], corners[i], corners[i + 1]]) vertices.push(p.x, p.y, p.z);
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

/** Windscreen, rear window and two side windows per flank, each in a chrome frame. */
export function addWindows(
  group: THREE.Group,
  body: CarBodyId,
  glass: THREE.Material,
  trim: THREE.Material,
  track: Track
): void {
  const { outline, width, bevel } = CABINS[body];
  const [frontBase, roofFront, roofRear, rearBase] = outline;

  // Screens lie on the sloped faces, lifted just clear of the bevelled hull.
  const screen = (low: Point, high: Point, facing: number): void => {
    const dz = high[0] - low[0];
    const dy = high[1] - low[1];
    const length = Math.hypot(dz, dy);
    const nz = (facing * Math.abs(dy)) / length;
    const ny = Math.abs(dz) / length;
    const build = (from: number, to: number, half: number, lift: number) => {
      const at = (t: number, x: number) =>
        new THREE.Vector3(x, low[1] + dy * t + ny * lift, low[0] + dz * t + nz * lift);
      const taper = 0.9;
      return [at(from, -half), at(from, half), at(to, half * taper), at(to, -half * taper)];
    };
    group.add(pane(build(0.08, 0.95, width * 0.45, bevel + 0.008), trim, track));
    group.add(pane(build(0.13, 0.9, width * 0.41, bevel + 0.016), glass, track));
  };
  screen(frontBase, roofFront, 1);
  screen(rearBase, roofRear, -1);

  // Side glass follows the cabin outline, split by a centre pillar.
  const centre: Point = [
    outline.reduce((sum, p) => sum + p[0], 0) / 4,
    outline.reduce((sum, p) => sum + p[1], 0) / 4,
  ];
  const inset = (scale: number): Point[] =>
    outline.map((p) => [
      centre[0] + (p[0] - centre[0]) * scale,
      centre[1] + (p[1] - centre[1]) * scale,
    ]);

  for (const side of [-1, 1]) {
    const flat = (points: Point[], lift: number) =>
      points.map((p) => new THREE.Vector3(side * (width / 2 + bevel + lift), p[1], p[0]));
    group.add(pane(flat(inset(0.86), 0.006), trim, track));

    const [fb, rf, rr, rb] = inset(0.76);
    const along = (a: Point, b: Point, z: number): Point => [
      z,
      a[1] + ((b[1] - a[1]) * (z - a[0])) / (b[0] - a[0]),
    ];
    const pillar = (rf[0] + rr[0]) / 2;
    const front = [fb, rf, along(rf, rr, pillar + 0.05), along(fb, rb, pillar + 0.05)];
    const rear = [along(fb, rb, pillar - 0.05), along(rf, rr, pillar - 0.05), rr, rb];
    group.add(pane(flat(front, 0.012), glass, track));
    group.add(pane(flat(rear, 0.012), glass, track));
  }
}
