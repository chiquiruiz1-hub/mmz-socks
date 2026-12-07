import * as THREE from 'three';

interface MeshVertex {
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  u: number;
  v: number;
}

type MeshTri = [MeshVertex, MeshVertex, MeshVertex];

// Plano de corte puntera-pie extraído de calcetin-mmz.glb (normalizado)
const RAW_TOE_N: [number, number, number] = [-0.7353, -0.5305, 0.4219];
const RAW_TOE_N_LEN = Math.hypot(RAW_TOE_N[0], RAW_TOE_N[1], RAW_TOE_N[2]);
const TOE_PLANE_N: [number, number, number] = [
  RAW_TOE_N[0] / RAW_TOE_N_LEN,
  RAW_TOE_N[1] / RAW_TOE_N_LEN,
  RAW_TOE_N[2] / RAW_TOE_N_LEN,
];
const TOE_CENTER: [number, number, number] = [0.1392, 0.134, -0.027];
const TOE_PLANE_D_RAW = -(
  TOE_PLANE_N[0] * TOE_CENTER[0] +
  TOE_PLANE_N[1] * TOE_CENTER[1] +
  TOE_PLANE_N[2] * TOE_CENTER[2]
);
// Reducir la puntera ~34 % hacia delante (zona de los dedos, manteniendo corte plano limpio)
const TOE_TIP_SHIFT = 0.09474;
const TOE_PLANE_D = TOE_PLANE_D_RAW - TOE_TIP_SHIFT;

// Esfera de corte talón-pie extraída de calcetin-mmz.glb
const HEEL_SPHERE_C: [number, number, number] = [0.4711, 0.3474, -0.2212];
const HEEL_SPHERE_R = 0.1405;

export const SOCK_SEAM_PARAMS = {
  toePlaneN: TOE_PLANE_N,
  toePlaneD: TOE_PLANE_D,
  heelCenter: HEEL_SPHERE_C,
  heelRadius: HEEL_SPHERE_R,
} as const;

// Plano horizontal de corte puño-pierna extraído de calcetin-mmz.glb
const CUFF_LEG_Y = 0.88133;

const SIGN_EPS = 1e-7;
const AREA_EPS_SQ = 1e-18;

function evalToePlanePt(px: number, py: number, pz: number): number {
  return TOE_PLANE_N[0] * px + TOE_PLANE_N[1] * py + TOE_PLANE_N[2] * pz + TOE_PLANE_D;
}

function evalHeelSpherePt(px: number, py: number, pz: number): number {
  return (
    Math.hypot(px - HEEL_SPHERE_C[0], py - HEEL_SPHERE_C[1], pz - HEEL_SPHERE_C[2]) -
    HEEL_SPHERE_R
  );
}

function evalCuffPlane(v: MeshVertex): number {
  return v.py - CUFF_LEG_Y;
}

function rootCuffPlane(a: MeshVertex, b: MeshVertex): number {
  const denom = a.py - b.py;
  return Math.abs(denom) < 1e-12 ? 0.5 : (a.py - CUFF_LEG_Y) / denom;
}

function evalToePlane(v: MeshVertex): number {
  return evalToePlanePt(v.px, v.py, v.pz);
}

function rootToePlane(a: MeshVertex, b: MeshVertex): number {
  const fa = evalToePlane(a);
  const fb = evalToePlane(b);
  const denom = fa - fb;
  return Math.abs(denom) < 1e-12 ? 0.5 : fa / denom;
}

function evalHeelSphere(v: MeshVertex): number {
  return (
    Math.hypot(v.px - HEEL_SPHERE_C[0], v.py - HEEL_SPHERE_C[1], v.pz - HEEL_SPHERE_C[2]) -
    HEEL_SPHERE_R
  );
}

function rootHeelSphere(a: MeshVertex, b: MeshVertex): number {
  const dx = b.px - a.px;
  const dy = b.py - a.py;
  const dz = b.pz - a.pz;
  const ox = a.px - HEEL_SPHERE_C[0];
  const oy = a.py - HEEL_SPHERE_C[1];
  const oz = a.pz - HEEL_SPHERE_C[2];

  const qa = dx * dx + dy * dy + dz * dz;
  if (qa > 1e-14) {
    const qb = 2 * (ox * dx + oy * dy + oz * dz);
    const qc = ox * ox + oy * oy + oz * oz - HEEL_SPHERE_R * HEEL_SPHERE_R;
    const disc = Math.max(0, qb * qb - 4 * qa * qc);
    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-qb - sqrtDisc) / (2 * qa);
    const t2 = (-qb + sqrtDisc) / (2 * qa);
    if (t1 >= -1e-6 && t1 <= 1 + 1e-6) return Math.max(0, Math.min(1, t1));
    if (t2 >= -1e-6 && t2 <= 1 + 1e-6) return Math.max(0, Math.min(1, t2));
  }

  const fa = evalHeelSphere(a);
  const fb = evalHeelSphere(b);
  const denom = fa - fb;
  return Math.abs(denom) < 1e-12 ? 0.5 : fa / denom;
}

function intersectEdge(
  a: MeshVertex,
  b: MeshVertex,
  rootFn: (p0: MeshVertex, p1: MeshVertex) => number
): MeshVertex {
  const swap =
    a.px > b.px || (a.px === b.px && (a.py > b.py || (a.py === b.py && a.pz > b.pz)));
  const p0 = swap ? b : a;
  const p1 = swap ? a : b;
  const t = Math.max(0, Math.min(1, rootFn(p0, p1)));
  const omt = 1 - t;

  const nx = p0.nx * omt + p1.nx * t;
  const ny = p0.ny * omt + p1.ny * t;
  const nz = p0.nz * omt + p1.nz * t;
  const nLen = Math.hypot(nx, ny, nz) || 1;

  return {
    px: p0.px * omt + p1.px * t,
    py: p0.py * omt + p1.py * t,
    pz: p0.pz * omt + p1.pz * t,
    nx: nx / nLen,
    ny: ny / nLen,
    nz: nz / nLen,
    u: p0.u * omt + p1.u * t,
    v: p0.v * omt + p1.v * t,
  };
}

function clipTrisWatertight(
  tris: MeshTri[],
  evalFn: (v: MeshVertex) => number,
  rootFn: (a: MeshVertex, b: MeshVertex) => number
): { pos: MeshTri[]; neg: MeshTri[] } {
  const pos: MeshTri[] = [];
  const neg: MeshTri[] = [];
  const sgn = (f: number): -1 | 0 | 1 => (f > SIGN_EPS ? 1 : f < -SIGN_EPS ? -1 : 0);

  for (const [A, B, C] of tris) {
    const sA = sgn(evalFn(A));
    const sB = sgn(evalFn(B));
    const sC = sgn(evalFn(C));

    if (sA >= 0 && sB >= 0 && sC >= 0) {
      pos.push([A, B, C]);
      continue;
    }
    if (sA <= 0 && sB <= 0 && sC <= 0) {
      neg.push([A, B, C]);
      continue;
    }

    const verts: MeshTri = [A, B, C];
    const signs: [-1 | 0 | 1, -1 | 0 | 1, -1 | 0 | 1] = [sA, sB, sC];
    const zeroIdx = signs.indexOf(0);
    if (zeroIdx !== -1) {
      const v0 = verts[zeroIdx];
      const v1 = verts[(zeroIdx + 1) % 3];
      const v2 = verts[(zeroIdx + 2) % 3];
      const s1 = signs[(zeroIdx + 1) % 3];
      const p12 = intersectEdge(v1, v2, rootFn);
      if (s1 > 0) {
        pos.push([v0, v1, p12]);
        neg.push([v0, p12, v2]);
      } else {
        neg.push([v0, v1, p12]);
        pos.push([v0, p12, v2]);
      }
      continue;
    }

    let v0: MeshVertex;
    let v1: MeshVertex;
    let v2: MeshVertex;
    let lonePos: boolean;
    if (sA !== sB && sA !== sC) {
      v0 = A;
      v1 = B;
      v2 = C;
      lonePos = sA > 0;
    } else if (sB !== sA && sB !== sC) {
      v0 = B;
      v1 = C;
      v2 = A;
      lonePos = sB > 0;
    } else {
      v0 = C;
      v1 = A;
      v2 = B;
      lonePos = sC > 0;
    }

    const p01 = intersectEdge(v0, v1, rootFn);
    const p02 = intersectEdge(v0, v2, rootFn);
    if (lonePos) {
      pos.push([v0, p01, p02]);
      neg.push([p01, v1, v2], [p01, v2, p02]);
    } else {
      neg.push([v0, p01, p02]);
      pos.push([p01, v1, v2], [p01, v2, p02]);
    }
  }

  return { pos, neg };
}

function extractTriangles(mesh: THREE.Mesh, out: MeshTri[]): void {
  const geo = mesh.geometry;
  const posAttr = geo.attributes.position;
  if (!posAttr) return;
  const normAttr = geo.attributes.normal;
  const uvAttr = geo.attributes.uv;
  const idxAttr = geo.index;

  const readVertex = (vi: number): MeshVertex => ({
    px: posAttr.getX(vi),
    py: posAttr.getY(vi),
    pz: posAttr.getZ(vi),
    nx: normAttr ? normAttr.getX(vi) : 0,
    ny: normAttr ? normAttr.getY(vi) : 1,
    nz: normAttr ? normAttr.getZ(vi) : 0,
    u: uvAttr ? uvAttr.getX(vi) : 0,
    v: uvAttr ? uvAttr.getY(vi) : 0,
  });

  if (idxAttr) {
    for (let i = 0; i + 2 < idxAttr.count; i += 3) {
      out.push([
        readVertex(idxAttr.getX(i)),
        readVertex(idxAttr.getX(i + 1)),
        readVertex(idxAttr.getX(i + 2)),
      ]);
    }
  } else {
    for (let i = 0; i + 2 < posAttr.count; i += 3) {
      out.push([readVertex(i), readVertex(i + 1), readVertex(i + 2)]);
    }
  }
}

function buildGeometryFromTris(tris: MeshTri[]): THREE.BufferGeometry {
  const valid: MeshTri[] = [];
  for (const tri of tris) {
    const [a, b, c] = tri;
    const ux = b.px - a.px;
    const uy = b.py - a.py;
    const uz = b.pz - a.pz;
    const vx = c.px - a.px;
    const vy = c.py - a.py;
    const vz = c.pz - a.pz;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz > AREA_EPS_SQ) {
      valid.push(tri);
    }
  }

  const vCount = valid.length * 3;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);

  let pOff = 0;
  let uOff = 0;
  for (const [a, b, c] of valid) {
    for (const v of [a, b, c]) {
      positions[pOff] = v.px;
      positions[pOff + 1] = v.py;
      positions[pOff + 2] = v.pz;
      normals[pOff] = v.nx;
      normals[pOff + 1] = v.ny;
      normals[pOff + 2] = v.nz;
      pOff += 3;

      uvs[uOff] = v.u;
      uvs[uOff + 1] = v.v;
      uOff += 2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Recorta de forma estanca la unión pie-puntera (plano recto alrededor del pie)
 * y pie-talón (curva limpia del talón) sin alterar la forma 3D ni las normales del modelo.
 */
export function refineSockFootToeHeelSeams(
  footMesh: THREE.Mesh,
  toeMesh: THREE.Mesh,
  heelMesh: THREE.Mesh
): void {
  const allTris: MeshTri[] = [];
  extractTriangles(footMesh, allTris);
  extractTriangles(toeMesh, allTris);
  extractTriangles(heelMesh, allTris);
  if (allTris.length === 0) return;

  const { pos: toeTris, neg: restTris } = clipTrisWatertight(allTris, evalToePlane, rootToePlane);
  const { pos: footTris, neg: heelTris } = clipTrisWatertight(
    restTris,
    evalHeelSphere,
    rootHeelSphere
  );

  if (footTris.length === 0 || toeTris.length === 0 || heelTris.length === 0) {
    return;
  }

  const assignGeometry = (mesh: THREE.Mesh, tris: MeshTri[]) => {
    const oldGeo = mesh.geometry;
    mesh.geometry = buildGeometryFromTris(tris);
    oldGeo.dispose();
  };

  assignGeometry(footMesh, footTris);
  assignGeometry(toeMesh, toeTris);
  assignGeometry(heelMesh, heelTris);
}

/**
 * Recorta de forma limpia y estanca la unión puño-pierna (`cuff` y `leg`)
 * por un plano horizontal alrededor de la caña sin dientes de sierra ni grietas.
 */
export function refineSockCuffLegSeam(cuffMesh: THREE.Mesh, legMesh: THREE.Mesh): void {
  const allTris: MeshTri[] = [];
  extractTriangles(cuffMesh, allTris);
  extractTriangles(legMesh, allTris);
  if (allTris.length === 0) return;

  const { pos: cuffTris, neg: legTris } = clipTrisWatertight(
    allTris,
    evalCuffPlane,
    rootCuffPlane
  );
  if (cuffTris.length === 0 || legTris.length === 0) return;

  const oldCuff = cuffMesh.geometry;
  cuffMesh.geometry = buildGeometryFromTris(cuffTris);
  oldCuff.dispose();

  const oldLeg = legMesh.geometry;
  legMesh.geometry = buildGeometryFromTris(legTris);
  oldLeg.dispose();
}

function runGeodesicDijkstra(seeds: number[], graph: Map<number, number>[], nodeCount: number): Float64Array {
  const dist = new Float64Array(nodeCount);
  dist.fill(Infinity);
  const heapIdx: number[] = [];
  const heapDist: number[] = [];

  const push = (id: number, d: number) => {
    let i = heapIdx.length;
    heapIdx.push(id);
    heapDist.push(d);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapDist[p] <= heapDist[i]) break;
      [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
      [heapDist[p], heapDist[i]] = [heapDist[i], heapDist[p]];
      i = p;
    }
  };

  const pop = (): [number, number] => {
    const topId = heapIdx[0];
    const topD = heapDist[0];
    const lastId = heapIdx.pop()!;
    const lastD = heapDist.pop()!;
    if (heapIdx.length > 0) {
      heapIdx[0] = lastId;
      heapDist[0] = lastD;
      let i = 0;
      const len = heapIdx.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let s = i;
        if (l < len && heapDist[l] < heapDist[s]) s = l;
        if (r < len && heapDist[r] < heapDist[s]) s = r;
        if (s === i) break;
        [heapIdx[i], heapIdx[s]] = [heapIdx[s], heapIdx[i]];
        [heapDist[i], heapDist[s]] = [heapDist[s], heapDist[i]];
        i = s;
      }
    }
    return [topId, topD];
  };

  for (const s of seeds) {
    dist[s] = 0;
    push(s, 0);
  }
  while (heapIdx.length > 0) {
    const [u, d] = pop();
    if (d > dist[u] + 1e-12) continue;
    for (const [v, w] of graph[u]) {
      const nd = d + w;
      if (nd < dist[v]) {
        dist[v] = nd;
        push(v, nd);
      }
    }
  }
  return dist;
}

/**
 * Proyecta UVs tubulares unificadas, continuas y conformes (Conformal-ARAP sobre pierna+pie soldados)
 * manteniendo la misma proporción alto/ancho de puntada desde la caña hasta el empeine,
 * sin raya en el tobillo ni filas perdidas.
 */
export function applyUnifiedSockBodyUvs(
  legMesh: THREE.Mesh,
  footMesh: THREE.Mesh,
  _heelMesh?: THREE.Mesh | null
): void {
  const ensureNonIndexed = (mesh: THREE.Mesh) => {
    if (mesh.geometry.index) {
      const oldGeo = mesh.geometry;
      mesh.geometry = oldGeo.toNonIndexed();
      oldGeo.dispose();
    }
  };
  ensureNonIndexed(legMesh);
  ensureNonIndexed(footMesh);

  const legPos = legMesh.geometry.attributes.position;
  const footPos = footMesh.geometry.attributes.position;
  if (!legPos || !footPos) return;

  // 1. Soldar pierna + pie en un grafo único continuo sin costura en el tobillo
  const vertMap = new Map<string, number>();
  const verts: [number, number, number][] = [];
  const triIdx: [number, number, number][] = [];
  const legVertIds = new Int32Array(legPos.count);
  const footVertIds = new Int32Array(footPos.count);

  const getVid = (x: number, y: number, z: number): number => {
    const k = `${Math.round(x * 20000)},${Math.round(y * 20000)},${Math.round(z * 20000)}`;
    let id = vertMap.get(k);
    if (id === undefined) {
      id = verts.length;
      vertMap.set(k, id);
      verts.push([x, y, z]);
    }
    return id;
  };

  for (let i = 0; i + 2 < legPos.count; i += 3) {
    const a = getVid(legPos.getX(i), legPos.getY(i), legPos.getZ(i));
    const b = getVid(legPos.getX(i + 1), legPos.getY(i + 1), legPos.getZ(i + 1));
    const c = getVid(legPos.getX(i + 2), legPos.getY(i + 2), legPos.getZ(i + 2));
    legVertIds[i] = a;
    legVertIds[i + 1] = b;
    legVertIds[i + 2] = c;
    triIdx.push([a, b, c]);
  }
  for (let i = 0; i + 2 < footPos.count; i += 3) {
    const a = getVid(footPos.getX(i), footPos.getY(i), footPos.getZ(i));
    const b = getVid(footPos.getX(i + 1), footPos.getY(i + 1), footPos.getZ(i + 1));
    const c = getVid(footPos.getX(i + 2), footPos.getY(i + 2), footPos.getZ(i + 2));
    footVertIds[i] = a;
    footVertIds[i + 1] = b;
    footVertIds[i + 2] = c;
    triIdx.push([a, b, c]);
  }

  const N = verts.length;
  if (N === 0) return;

  // Base ortonormal (s, y, w) alineada con el plano de la puntera
  const hLen = Math.hypot(TOE_PLANE_N[0], TOE_PLANE_N[2]) || 1;
  const Sx = TOE_PLANE_N[0] / hLen;
  const Sz = TOE_PLANE_N[2] / hLen;
  const Wx = -Sz;
  const Wz = Sx;

  // 2. Identificar bordes puño, puntera y bolsillo del talón
  const isCuff = new Uint8Array(N);
  const isToe = new Uint8Array(N);
  const cuffIds: number[] = [];
  const toeIds: number[] = [];
  const heelTop: { id: number; w: number }[] = [];
  const heelBot: { id: number; w: number }[] = [];

  for (let i = 0; i < N; i++) {
    const [x, y, z] = verts[i];
    if (Math.abs(y - CUFF_LEG_Y) < 0.0008) {
      isCuff[i] = 1;
      cuffIds.push(i);
    }
    if (Math.abs(evalToePlanePt(x, y, z)) < 0.0008) {
      isToe[i] = 1;
      toeIds.push(i);
    }
    if (Math.abs(evalHeelSpherePt(x, y, z)) < 0.0008) {
      const w = Wx * x + Wz * z;
      if (y >= HEEL_SPHERE_C[1]) heelTop.push({ id: i, w });
      else heelBot.push({ id: i, w });
    }
  }

  // 3. Grafo geodésico con puentes virtuales sobre el talón (pasadas cortas reales)
  const adjGeo: Map<number, number>[] = Array.from({ length: N }, () => new Map());
  for (const [i, j, k] of triIdx) {
    for (const [a, b] of [
      [i, j],
      [j, k],
      [k, i],
    ] as const) {
      if (a === b || adjGeo[a].has(b)) continue;
      const d = Math.hypot(
        verts[a][0] - verts[b][0],
        verts[a][1] - verts[b][1],
        verts[a][2] - verts[b][2]
      );
      adjGeo[a].set(b, d);
      adjGeo[b].set(a, d);
    }
  }
  for (const top of heelTop) {
    let bestId = -1;
    let bestDw = Infinity;
    for (const bot of heelBot) {
      const dw = Math.abs(bot.w - top.w);
      if (dw < bestDw) {
        bestDw = dw;
        bestId = bot.id;
      }
    }
    if (bestId !== -1 && bestDw < 0.02) {
      adjGeo[top.id].set(bestId, bestDw);
      adjGeo[bestId].set(top.id, bestDw);
    }
  }

  const dCuff = runGeodesicDijkstra(cuffIds, adjGeo, N);
  const dToe = runGeodesicDijkstra(toeIds, adjGeo, N);

  const vVal = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const dc = dCuff[i];
    const dt = dToe[i];
    vVal[i] =
      dc + dt > 1e-9 && Number.isFinite(dc) && Number.isFinite(dt) ? dc / (dc + dt) : 0.5;
  }

  // 4. Inicializar u alrededor de la línea central suave en 32 cortes
  const NV = 32;
  const scX = new Float64Array(NV);
  const scY = new Float64Array(NV);
  const scZ = new Float64Array(NV);
  const scCnt = new Int32Array(NV);
  for (let i = 0; i < N; i++) {
    const vi = Math.min(NV - 1, Math.max(0, Math.floor(vVal[i] * NV)));
    scX[vi] += verts[i][0];
    scY[vi] += verts[i][1];
    scZ[vi] += verts[i][2];
    scCnt[vi]++;
  }
  const smooth1D = (arr: number[]): number[] =>
    arr.map(
      (v, i) => 0.25 * arr[Math.max(0, i - 1)] + 0.5 * v + 0.25 * arr[Math.min(arr.length - 1, i + 1)]
    );

  const rawS = new Array<number>(NV);
  const rawY = new Array<number>(NV);
  const rawW = new Array<number>(NV);
  for (let i = 0; i < NV; i++) {
    const cnt = scCnt[i];
    rawS[i] = cnt > 0 ? (Sx * scX[i] + Sz * scZ[i]) / cnt : -0.25;
    rawY[i] = cnt > 0 ? scY[i] / cnt : 0.5;
    rawW[i] = cnt > 0 ? (Wx * scX[i] + Wz * scZ[i]) / cnt : -0.045;
  }
  const centerS = smooth1D(smooth1D(rawS));
  const centerY = smooth1D(smooth1D(rawY));
  const centerW = smooth1D(smooth1D(rawW));

  const normS = new Array<number>(NV);
  const normY = new Array<number>(NV);
  for (let i = 0; i < NV; i++) {
    const i0 = Math.max(0, i - 1);
    const i1 = Math.min(NV - 1, i + 1);
    const ts = centerS[i1] - centerS[i0];
    const ty = centerY[i1] - centerY[i0];
    const len = Math.hypot(ts, ty) || 1;
    normS[i] = -ty / len;
    normY[i] = ts / len;
  }
  const sample1D = (arr: number[], v: number): number => {
    const f = Math.max(0, Math.min(arr.length - 1, v * arr.length - 0.5));
    const i0 = Math.floor(f);
    const i1 = Math.min(arr.length - 1, i0 + 1);
    const fr = f - i0;
    return arr[i0] * (1 - fr) + arr[i1] * fr;
  };

  const uVal = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const [x, y, z] = verts[i];
    const v = vVal[i];
    const s = Sx * x + Sz * z;
    const w = Wx * x + Wz * z;
    const dn = (s - sample1D(centerS, v)) * sample1D(normS, v) + (y - sample1D(centerY, v)) * sample1D(normY, v);
    const dw = w - sample1D(centerW, v);
    uVal[i] = ((Math.atan2(dw, -dn) / (2 * Math.PI)) % 1 + 1) % 1;
  }

  // 5. Relajación Conformal-ARAP (local-global similarity) para igualar la relación alto/ancho en pierna y empeine
  const K = 1.15;
  const V = new Float64Array(N);
  for (let i = 0; i < N; i++) V[i] = vVal[i] * K;

  const adjCot: Map<number, number>[] = Array.from({ length: N }, () => new Map());
  interface TriLocal {
    i0: number;
    i1: number;
    i2: number;
    x1: number;
    x2: number;
    y2: number;
    w01: number;
    w12: number;
    w20: number;
  }
  const triData: TriLocal[] = [];

  for (const [i0, i1, i2] of triIdx) {
    const A = verts[i0];
    const B = verts[i1];
    const C = verts[i2];
    const e1x = B[0] - A[0];
    const e1y = B[1] - A[1];
    const e1z = B[2] - A[2];
    const x1 = Math.hypot(e1x, e1y, e1z);
    if (x1 < 1e-8) continue;

    const e2x = C[0] - A[0];
    const e2y = C[1] - A[1];
    const e2z = C[2] - A[2];
    const x2 = (e1x * e2x + e1y * e2y + e1z * e2z) / x1;
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const y2 = Math.hypot(cx, cy, cz) / x1;
    if (y2 < 1e-8) continue;

    const w01 = Math.max(0.05, (-x2 * (x1 - x2) + y2 * y2) / (x1 * y2));
    const w12 = Math.max(0.05, x2 / y2);
    const w20 = Math.max(0.05, (x1 - x2) / y2);
    triData.push({ i0, i1, i2, x1, x2, y2, w01, w12, w20 });

    adjCot[i0].set(i1, (adjCot[i0].get(i1) || 0) + w01);
    adjCot[i1].set(i0, (adjCot[i1].get(i0) || 0) + w01);
    adjCot[i1].set(i2, (adjCot[i1].get(i2) || 0) + w12);
    adjCot[i2].set(i1, (adjCot[i2].get(i1) || 0) + w12);
    adjCot[i2].set(i0, (adjCot[i2].get(i0) || 0) + w20);
    adjCot[i0].set(i2, (adjCot[i0].get(i2) || 0) + w20);
  }

  const nbrs = adjCot.map((m) => Array.from(m.keys()));
  const wts = adjCot.map((m) => Array.from(m.values()));
  const invWSum = wts.map((arr) => {
    let sum = 0;
    for (let k = 0; k < arr.length; k++) sum += arr[k];
    return 1 / (sum || 1);
  });

  // Anclar un solo vértice en la parte trasera del puño para evitar rotación global sin restringir el contorno
  let anchorU = cuffIds.length > 0 ? cuffIds[0] : -1;
  let bestAnchorDist = Infinity;
  for (const id of cuffIds) {
    const du = Math.min(uVal[id], 1 - uVal[id]);
    if (du < bestAnchorDist) {
      bestAnchorDist = du;
      anchorU = id;
    }
  }

  const rhsU = new Float64Array(N);
  const rhsV = new Float64Array(N);
  const wrapDelta = (du: number) => (du > 0.5 ? du - 1 : du < -0.5 ? du + 1 : du);

  for (let outer = 0; outer < 20; outer++) {
    rhsU.fill(0);
    rhsV.fill(0);

    for (let t = 0; t < triData.length; t++) {
      const { i0, i1, i2, x1, x2, y2, w01, w12, w20 } = triData[t];
      const u0 = uVal[i0];
      const u1 = u0 + wrapDelta(uVal[i1] - u0);
      const u2 = u0 + wrapDelta(uVal[i2] - u0);
      const v0 = V[i0];
      const v1 = V[i1];
      const v2 = V[i2];

      const dpx01 = x1;
      const dpy01 = 0;
      const du01 = u1 - u0;
      const dv01 = v1 - v0;
      const dpx12 = x2 - x1;
      const dpy12 = y2;
      const du12 = u2 - u1;
      const dv12 = v2 - v1;
      const dpx20 = -x2;
      const dpy20 = -y2;
      const du20 = u0 - u2;
      const dv20 = v0 - v2;

      const den =
        w01 * (dpx01 * dpx01 + dpy01 * dpy01) +
        w12 * (dpx12 * dpx12 + dpy12 * dpy12) +
        w20 * (dpx20 * dpx20 + dpy20 * dpy20);
      const numA =
        w01 * (dpx01 * du01 - dpy01 * dv01) +
        w12 * (dpx12 * du12 - dpy12 * dv12) +
        w20 * (dpx20 * du20 - dpy20 * dv20);
      const numB =
        w01 * (dpy01 * du01 + dpx01 * dv01) +
        w12 * (dpy12 * du12 + dpx12 * dv12) +
        w20 * (dpy20 * du20 + dpx20 * dv20);

      const invDen = 1 / (den || 1e-12);
      const a = numA * invDen;
      const b = numB * invDen;

      const tu01 = a * dpx01 + b * dpy01;
      const tv01 = b * dpx01 - a * dpy01;
      const tu12 = a * dpx12 + b * dpy12;
      const tv12 = b * dpx12 - a * dpy12;
      const tu20 = a * dpx20 + b * dpy20;
      const tv20 = b * dpx20 - a * dpy20;

      rhsU[i0] += -w01 * tu01 + w20 * tu20;
      rhsV[i0] += -w01 * tv01 + w20 * tv20;
      rhsU[i1] += w01 * tu01 - w12 * tu12;
      rhsV[i1] += w01 * tv01 - w12 * tv12;
      rhsU[i2] += w12 * tu12 - w20 * tu20;
      rhsV[i2] += w12 * tv12 - w20 * tv20;
    }

    const omega = 1.72;
    for (let inner = 0; inner < 14; inner++) {
      for (let i = 0; i < N; i++) {
        const nb = nbrs[i];
        const wt = wts[i];
        const invW = invWSum[i];

        if (!isCuff[i] && !isToe[i]) {
          let sv = rhsV[i];
          for (let k = 0; k < nb.length; k++) sv += wt[k] * V[nb[k]];
          V[i] = Math.max(0.001 * K, Math.min(0.999 * K, V[i] + omega * (sv * invW - V[i])));
        }
        if (i !== anchorU) {
          const ui = uVal[i];
          let su = rhsU[i];
          for (let k = 0; k < nb.length; k++) su += wt[k] * wrapDelta(uVal[nb[k]] - ui);
          uVal[i] = ((ui + omega * (su * invW)) % 1 + 1) % 1;
        }
      }
    }
  }

  for (let i = 0; i < N; i++) {
    vVal[i] = Math.max(0.001, Math.min(0.999, V[i] / K));
  }

  // 6. Volcar UVs unificadas a `legMesh` y `footMesh` y corregir cruce u = 0 / u = 1 por triángulo
  const writeMeshUvs = (mesh: THREE.Mesh, vertIds: Int32Array) => {
    let uvAttr = mesh.geometry.attributes.uv;
    if (!uvAttr) {
      uvAttr = new THREE.BufferAttribute(new Float32Array(vertIds.length * 2), 2);
      mesh.geometry.setAttribute('uv', uvAttr);
    }

    for (let i = 0; i < vertIds.length; i++) {
      const vid = vertIds[i];
      uvAttr.setXY(i, uVal[vid], vVal[vid]);
    }

    for (let i = 0; i + 2 < uvAttr.count; i += 3) {
      const u0 = uvAttr.getX(i);
      const u1 = uvAttr.getX(i + 1);
      const u2 = uvAttr.getX(i + 2);
      const maxU = Math.max(u0, u1, u2);
      const minU = Math.min(u0, u1, u2);
      if (maxU - minU > 0.5) {
        if (u0 < 0.5) uvAttr.setX(i, u0 + 1);
        if (u1 < 0.5) uvAttr.setX(i + 1, u1 + 1);
        if (u2 < 0.5) uvAttr.setX(i + 2, u2 + 1);
      }
    }

    uvAttr.needsUpdate = true;
  };

  writeMeshUvs(legMesh, legVertIds);
  writeMeshUvs(footMesh, footVertIds);
}
