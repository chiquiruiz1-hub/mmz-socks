import * as THREE from 'three';

/**
 * Generador procedural (100 % código propio, sin archivos externos ni licencias)
 * de mapas PBR textiles (normal, roughness, oclusión), entorno de estudio PMREM
 * y sombra de contacto suave para el visor 3D de MMZ Socks.
 */

export type QualityTier = 'low' | 'medium' | 'high';

export interface ViewerQualityProfile {
  tier: QualityTier;
  maxPixelRatio: number;
  zoneTexSize: number;
  legCellPx: number;
  pbrTileSize: number;
  maxAnisotropy: number;
  normalAnisotropy: number;
  enableRealShadow: boolean;
  enableSoleRizoShader: boolean;
}

/**
 * Detecta la capacidad del dispositivo para mantener fluidez en móviles normales
 * y reducir carga GPU en equipos poco potentes.
 */
export function getViewerQualityProfile(
  renderer: THREE.WebGLRenderer,
  viewportWidth: number
): ViewerQualityProfile {
  const isMobile = viewportWidth < 768;
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : null;
  const cores = nav?.hardwareConcurrency ?? 4;
  const memGb = nav?.deviceMemory ?? 4;
  const maxTexSize = renderer.capabilities.maxTextureSize || 4096;
  const hwAniso = renderer.capabilities.getMaxAnisotropy() || 1;

  const isLowPower =
    maxTexSize < 4096 ||
    cores <= 2 ||
    memGb <= 2 ||
    (isMobile && (cores <= 4 || memGb <= 4));

  if (isLowPower) {
    return {
      tier: 'low',
      maxPixelRatio: 1.5,
      zoneTexSize: 512,
      legCellPx: 4,
      pbrTileSize: 256,
      maxAnisotropy: Math.min(4, hwAniso),
      normalAnisotropy: Math.min(2, hwAniso),
      enableRealShadow: false,
      enableSoleRizoShader: true,
    };
  }

  if (isMobile) {
    return {
      tier: 'medium',
      maxPixelRatio: 1.75,
      zoneTexSize: 1024,
      legCellPx: 5,
      pbrTileSize: 256,
      maxAnisotropy: Math.min(6, hwAniso),
      normalAnisotropy: Math.min(4, hwAniso),
      enableRealShadow: false,
      enableSoleRizoShader: true,
    };
  }

  return {
    tier: 'high',
    maxPixelRatio: 2,
    zoneTexSize: 1024,
    legCellPx: 6,
    pbrTileSize: 512,
    maxAnisotropy: Math.min(8, hwAniso),
    normalAnisotropy: Math.min(4, hwAniso),
    enableRealShadow: true,
    enableSoleRizoShader: true,
  };
}

/**
 * Hash determinista rápido [0, 1) para micro-variación orgánica de fibras.
 */
function hash2D(x: number, y: number, seed = 1337): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) ^ 0x5bf03635;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Ruido suave tileable (periódico en [0, period)) para micro-irregularidad textil sin cortes.
 */
function tileableValueNoise(x: number, y: number, periodX: number, periodY: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;

  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % periodX) + periodX) % periodX;
  const x1 = (x0 + 1) % periodX;
  const y0 = ((yi % periodY) + periodY) % periodY;
  const y1 = (y0 + 1) % periodY;

  const a = hash2D(x0, y0, seed);
  const b = hash2D(x1, y0, seed);
  const c = hash2D(x0, y1, seed);
  const d = hash2D(x1, y1, seed);

  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { dist: number; t: number } {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy || 1e-6;
  const t = Math.max(0, Math.min(1, ((px - x1) * vx + (py - y1) * vy) / lenSq));
  const dx = px - (x1 + t * vx);
  const dy = py - (y1 + t * vy);
  return { dist: Math.sqrt(dx * dx + dy * dy), t };
}

/**
 * Convierte un mapa de alturas tileable [0..1] a un Normal Map tangente limpio (sin costuras).
 */
function buildNormalTextureFromHeight(
  heightField: Float32Array,
  size: number,
  strength: number,
  anisotropy: number
): THREE.CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  // Filtro Sobel 3x3 periódico para normales suaves sin diente de sierra ni efecto muaré
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const tl = heightField[ym * size + xm];
      const t = heightField[ym * size + x];
      const tr = heightField[ym * size + xp];
      const l = heightField[y * size + xm];
      const r = heightField[y * size + xp];
      const bl = heightField[yp * size + xm];
      const b = heightField[yp * size + x];
      const br = heightField[yp * size + xp];

      const dx = ((tr + 2 * r + br) - (tl + 2 * l + bl)) * 0.25 * strength;
      const dy = ((bl + 2 * b + br) - (tl + 2 * t + tr)) * 0.25 * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crea un mapa escalar (roughness o AO) en CanvasTexture tileable.
 */
function buildScalarTexture(
  values: Float32Array,
  size: number,
  anisotropy: number
): THREE.CanvasTexture | null {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(values[i] * 255)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export interface KnitPbrMapSet {
  normalMap: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
  aoMap: THREE.CanvasTexture | null;
  dispose: () => void;
}

/**
 * Genera el set PBR de punto jersey (lazadas en V de algodón real con torsión de hilo
 * y variación orgánica suave) para caña, pie, talón y puntera.
 * Tile de 8x8 puntadas: fácil de alinear con 168/200 agujas.
 */
export function createJerseyKnitPbrMaps(size = 512, anisotropy = 4): KnitPbrMapSet {
  const cols = 8;
  const rows = 8;
  const cellW = size / cols;
  const cellH = size / rows;

  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const ao = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const rowIdx = Math.floor(y / cellH);
    const v = (y % cellH) / cellH;
    const nyNorm = y / size;

    for (let x = 0; x < size; x++) {
      const colIdx = Math.floor(x / cellW);
      const u = (x % cellW) / cellW;
      const nxNorm = x / size;

      // Dos patas redondeadas de la puntada en V (\/)
      const left = distToSegment(u, v, 0.16, 0.03, 0.45, 0.97);
      const right = distToSegment(u, v, 0.84, 0.03, 0.55, 0.97);

      const tubeR = 0.255;
      const best = left.dist < right.dist ? left : right;
      const isLeft = left.dist < right.dist;

      // Doble escala textil:
      // 1) Puntada en V individual (nítida al acercarse)
      // 2) Relieve de columna vertical (wale) + ligera ondulación de pasada (course) y slub de hilo
      //    que sobreviven al mipmapping a distancia normal sin producir cuadros ni efecto muaré.
      const yarnVar = (hash2D(colIdx, rowIdx, 41) - 0.5) * 0.11;
      const waleWave = 0.5 + 0.5 * Math.cos((u - 0.5) * Math.PI * 2);
      const macroWale = 0.5 + 0.5 * Math.cos(nxNorm * Math.PI * 2 * 4); // 4 columnas suaves por tile
      const macroCourse = 0.5 + 0.5 * Math.cos(nyNorm * Math.PI * 2 * 4);
      const slub = tileableValueNoise(
        x * 0.05,
        y * 0.11,
        Math.max(4, Math.round(size * 0.05)),
        Math.max(4, Math.round(size * 0.11)),
        131
      );
      const fuzz = tileableValueNoise(x * 0.20, y * 0.20, Math.round(size * 0.20), Math.round(size * 0.20), 79);

      let hVal: number;
      let rVal: number;
      let aoVal: number;

      if (best.dist < tubeR) {
        const normR = best.dist / tubeR;
        const crown = Math.sqrt(Math.max(0, 1 - normR * normR));
        const arch = 0.65 + 0.35 * Math.sin(best.t * Math.PI);

        // Torsión helicoidal fina de la hebra de hilo
        const twistPhase = (isLeft ? u * 12 - v * 15 : -u * 12 - v * 15) * Math.PI;
        const twist = 0.065 * Math.sin(twistPhase);

        hVal = Math.max(
          0,
          Math.min(
            1,
            0.22 +
              0.48 * crown * arch +
              0.12 * waleWave +
              0.10 * macroWale +
              0.04 * macroCourse +
              twist +
              yarnVar +
              (slub - 0.5) * 0.10 +
              (fuzz - 0.5) * 0.06
          )
        );
        // Corona ligeramente menos áspera (0.76) y surcos muy mates (0.99)
        rVal = Math.max(0.74, Math.min(1.0, 0.97 - 0.19 * crown * arch + (fuzz - 0.5) * 0.07));
        aoVal = Math.max(0.74, Math.min(1.0, 0.85 + 0.15 * crown * arch));
      } else {
        // Valle entre columnas de punto (profundidad real sin ensuciar el blanco)
        const gap = Math.min(1, (best.dist - tubeR) / 0.20);
        hVal = Math.max(
          0,
          0.16 - 0.15 * gap + 0.06 * macroWale + 0.03 * waleWave + (fuzz - 0.5) * 0.05
        );
        rVal = 1.0;
        aoVal = 0.72 - 0.12 * gap;
      }

      const k = y * size + x;
      height[k] = hVal;
      rough[k] = rVal;
      ao[k] = aoVal;
    }
  }

  const normalMap = buildNormalTextureFromHeight(height, size, 4.9, anisotropy);
  const roughnessMap = buildScalarTexture(rough, size, anisotropy);
  const aoMap = buildScalarTexture(ao, size, anisotropy);

  return {
    normalMap,
    roughnessMap,
    aoMap,
    dispose: () => {
      normalMap?.dispose();
      roughnessMap?.dispose();
      aoMap?.dispose();
    },
  };
}

/**
 * Genera el set PBR de canalé 2x2 vertical para el puño:
 * crestas elásticas pronunciadas + micro-puntadas textiles en cada columna.
 */
export function createCuffRibPbrMaps(size = 512, anisotropy = 4): KnitPbrMapSet {
  const ribs = 8; // 8 crestas de canalé por tile
  const stitchRows = 16;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const ao = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const vStitch = ((y / size) * stitchRows) % 1;
    const stitchArch = 0.5 + 0.5 * Math.sin(vStitch * Math.PI);

    for (let x = 0; x < size; x++) {
      const ribU = ((x / size) * ribs) % 1;
      // Perfil de canalé 2x2: cresta ancha redondeada + surco bien marcado
      const ribWave = 0.5 + 0.5 * Math.cos((ribU - 0.5) * Math.PI * 2);
      const ribProfile = Math.pow(ribWave, 0.75);

      // Dos sub-columnas de punto derecho sobre cada cresta del canalé
      const subColumn = 0.5 + 0.5 * Math.cos(ribU * Math.PI * 4);
      const microKnit = (0.65 + 0.35 * subColumn) * (0.78 + 0.22 * stitchArch);
      const fuzz = tileableValueNoise(x * 0.25, y * 0.25, Math.round(size * 0.25), Math.round(size * 0.25), 193);

      const hVal = Math.max(
        0,
        Math.min(1, ribProfile * 0.78 + microKnit * 0.16 + (fuzz - 0.5) * 0.05)
      );
      const rVal = Math.max(0.78, Math.min(1.0, 0.98 - 0.14 * ribProfile + (fuzz - 0.5) * 0.05));
      const aoVal = Math.max(0.68, Math.min(1.0, 0.72 + 0.28 * ribProfile));

      const k = y * size + x;
      height[k] = hVal;
      rough[k] = rVal;
      ao[k] = aoVal;
    }
  }

  const normalMap = buildNormalTextureFromHeight(height, size, 3.8, anisotropy);
  const roughnessMap = buildScalarTexture(rough, size, anisotropy);
  const aoMap = buildScalarTexture(ao, size, anisotropy);

  return {
    normalMap,
    roughnessMap,
    aoMap,
    dispose: () => {
      normalMap?.dispose();
      roughnessMap?.dispose();
      aoMap?.dispose();
    },
  };
}

/**
 * Genera el set PBR de rizo / felpa acolchada para la planta del calcetín:
 * bucles esponjosos a escala perceptible incluso sobre algodón blanco,
 * con relieve marcado y oclusión limpia entre rizos.
 */
export function createTerryRizoPbrMaps(size = 256, anisotropy = 4): KnitPbrMapSet {
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const ao = new Float32Array(size * size);

  // 7x7 bucles esponjosos por tile para que el rizo sea claramente apreciable al girar el calcetín
  const loopCells = 7;
  const cell = size / loopCells;

  for (let y = 0; y < size; y++) {
    const gy = Math.floor(y / cell);
    for (let x = 0; x < size; x++) {
      const gx = Math.floor(x / cell);

      let minDist = 10;
      let secondDist = 10;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const nx = ((gx + ox) % loopCells + loopCells) % loopCells;
          const ny = ((gy + oy) % loopCells + loopCells) % loopCells;
          const jx = (hash2D(nx, ny, 311) - 0.5) * 0.46;
          const jy = (hash2D(nx, ny, 577) - 0.5) * 0.46;
          const cx = (gx + ox + 0.5 + jx) * cell;
          const cy = (gy + oy + 0.5 + jy) * cell;
          const dx = (x - cx) / cell;
          const dy = (y - cy) / cell;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < minDist) {
            secondDist = minDist;
            minDist = d;
          } else if (d < secondDist) {
            secondDist = d;
          }
        }
      }

      // Perfil esponjoso de bucle de rizo (corona mullida + hoyuelo interior + surco entre bucles)
      const puff = Math.pow(Math.max(0, 1 - minDist * 1.32), 0.78);
      const ringCrest = Math.exp(-Math.pow((minDist - 0.24) / 0.16, 2)) * 0.24;
      const ridge = Math.min(1, (secondDist - minDist) * 2.4);
      const microFuzz = tileableValueNoise(
        x * 0.24,
        y * 0.24,
        Math.max(4, Math.round(size * 0.24)),
        Math.max(4, Math.round(size * 0.24)),
        823
      );

      const hVal = Math.max(
        0,
        Math.min(1, puff * 0.58 + ringCrest + ridge * 0.14 + microFuzz * 0.14)
      );
      const rVal = Math.max(0.84, Math.min(1.0, 0.98 - 0.09 * puff + (microFuzz - 0.5) * 0.06));
      // Oclusión limpia en los huecos entre bucles (picos = 1.0 blanco limpio, valles = 0.62)
      const aoVal = Math.max(0.60, Math.min(1.0, 0.62 + 0.38 * Math.min(1, puff * 0.88 + ringCrest * 1.1)));

      const k = y * size + x;
      height[k] = hVal;
      rough[k] = rVal;
      ao[k] = aoVal;
    }
  }

  const normalMap = buildNormalTextureFromHeight(height, size, 5.4, anisotropy);
  const roughnessMap = buildScalarTexture(rough, size, anisotropy);
  const aoMap = buildScalarTexture(ao, size, anisotropy);

  return {
    normalMap,
    roughnessMap,
    aoMap,
    dispose: () => {
      normalMap?.dispose();
      roughnessMap?.dispose();
      aoMap?.dispose();
    },
  };
}

/**
 * Crea un entorno de iluminación de estudio fotográfico (softboxes + rebote neutro)
 * mediante PMREMGenerator en tiempo real (0 KB de HDRI externo).
 * Permite que los blancos permanezcan limpios y los negros muestren volumen y punto.
 */
export function createStudioSoftboxEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0xc8d2dc);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const addPanel = (
    w: number,
    h: number,
    colorHex: number,
    intensity: number,
    pos: [number, number, number],
    lookAt: [number, number, number] = [0, 0, 0]
  ) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    envScene.add(mesh);
    geometries.push(geo);
    materials.push(mat);
  };

  // Softbox principal superior izquierda (luz blanca neutra de estudio)
  addPanel(7, 7, 0xfffdf9, 2.2, [-5, 6, 5]);
  // Softbox de relleno suave derecha
  addPanel(6, 5, 0xf2f7fc, 1.35, [6, 3.5, 4]);
  // Tira trasera (rim light) para perfilar calcetines negros y oscuros
  addPanel(5, 8, 0xffffff, 1.9, [2.5, 4.5, -6]);
  // Rebote inferior claro (peana blanca/gris clara)
  addPanel(14, 14, 0xdde5ed, 0.9, [0, -5, 0]);
  // Techo difuso neutro
  addPanel(12, 12, 0xf6f9fc, 1.15, [0, 8, 0]);

  const rt = pmrem.fromScene(envScene, 0.04);

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  pmrem.dispose();

  return rt.texture;
}

/**
 * Sombra de contacto suave adaptada a la silueta real del calcetín apoyado sobre la peana
 * (núcleo suave bajo talón/planta + halo difuso exterior de estudio).
 */
export function createFootprintContactShadowTexture(): THREE.CanvasTexture | null {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);

  // Halo difuso amplio bajo el conjunto del calcetín
  const broad = ctx.createRadialGradient(132, 134, 10, 132, 134, 118);
  broad.addColorStop(0.0, 'rgba(15, 28, 42, 0.28)');
  broad.addColorStop(0.45, 'rgba(15, 28, 42, 0.14)');
  broad.addColorStop(0.78, 'rgba(15, 28, 42, 0.04)');
  broad.addColorStop(1.0, 'rgba(15, 28, 42, 0.0)');
  ctx.fillStyle = broad;
  ctx.fillRect(0, 0, size, size);

  // Contacto más cercano bajo la suela/puntera (elipse suave rotada según el pie)
  ctx.save();
  ctx.translate(128, 136);
  ctx.rotate(-0.35);
  ctx.scale(1.38, 0.72);
  const core = ctx.createRadialGradient(0, 0, 4, 0, 0, 62);
  core.addColorStop(0.0, 'rgba(12, 22, 34, 0.34)');
  core.addColorStop(0.5, 'rgba(12, 22, 34, 0.16)');
  core.addColorStop(1.0, 'rgba(12, 22, 34, 0.0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Calcula sheen (pelusilla aterciopelada del algodón en ángulos rasantes)
 * adaptado a la luminosidad del hilo:
 * - En negro/oscuros: sheen algo más presente y ligeramente aclarado para mostrar tejido y volumen.
 * - En blanco: sheen suave y puro para que siga viéndose blanco limpio sin agrisar.
 */
export function computeCottonSheenParams(hexColor: string): {
  sheen: number;
  sheenRoughness: number;
  sheenColor: THREE.Color;
} {
  const base = new THREE.Color(hexColor || '#FFFFFF');
  const luma = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b;

  if (luma < 0.08) {
    // Negro / Antracite / Azul noche muy oscuro: realce sutil de fibras de algodón
    const sheenColor = base.clone().lerp(new THREE.Color(0xcfd8e3), 0.34);
    return { sheen: 0.72, sheenRoughness: 0.68, sheenColor };
  }

  if (luma > 0.78) {
    // Blanco / Crudo: pelusilla limpia blanca para no apagar ni agrisar el blanco
    const sheenColor = base.clone().lerp(new THREE.Color(0xffffff), 0.75);
    return { sheen: 0.38, sheenRoughness: 0.78, sheenColor };
  }

  // Colores medios y vivos: tintado fiel hacia el propio hilo aclarado
  const sheenColor = base.clone().lerp(new THREE.Color(0xf8fafc), 0.42);
  return { sheen: 0.55, sheenRoughness: 0.72, sheenColor };
}
