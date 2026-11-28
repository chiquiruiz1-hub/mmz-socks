import React, { useEffect, useRef } from 'react';

const VERT_GL1 = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const VERT_GL2 = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_COMMON = `
uniform vec2 uRes;
uniform vec2 uMouse;
uniform float uTime, uForce, uScroll, uCell;
float hash(float n){ return fract(sin(n*127.1)*43758.5453); }
float seg(vec2 p, vec2 a, vec2 b){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); return length(pa-ba*h); }
vec4 renderFabric(vec2 vUv){
  float asp = uRes.x/max(1.0, uRes.y);
  vec2 st = vec2(vUv.x*asp, vUv.y);
  vec2 m = vec2(uMouse.x*asp, uMouse.y);
  vec2 d = st - m; float r = length(d);
  // la tela se estira y se arruga donde la tocas
  float bulge = exp(-r*r*14.)*uForce;
  st -= d*bulge*0.55;
  st += 0.010*vec2(sin(st.y*9.+uTime*.6+uScroll*6.), cos(st.x*7.-uTime*.5));
  st += 0.02*bulge*vec2(sin(r*60.-uTime*5.), cos(r*60.-uTime*5.));
  vec2 cell = vec2(st.x*uRes.y/(uCell*.8), st.y*uRes.y/uCell);
  vec2 id = floor(cell); vec2 p = fract(cell);
  float dl = seg(p, vec2(0.,1.05), vec2(.5,-.05));
  float dr = seg(p, vec2(1.,1.05), vec2(.5,-.05));
  float dd = min(dl, dr);
  float w = .27;
  float t = clamp(dd/w, 0., 1.);
  float h = sqrt(1.-t*t)*smoothstep(1.0,.82,t);
  vec3 n = normalize(vec3(-dFdx(h)*uCell*.9, -dFdy(h)*uCell*.9, 1.));
  vec3 L = normalize(vec3(m - vec2(vUv.x*asp, vUv.y), .32));
  float diff = clamp(dot(n, L), 0., 1.);
  float rowH = hash(id.y*1.7);
  vec3 base = vec3(.12,.30,.39);
  if (rowH > .86) base = vec3(.95,.76,.31);
  else if (rowH > .74) base = vec3(.89,.44,.45);
  else if (rowH > .64) base = vec3(.16,.62,.72);
  base *= .85 + .3*hash(id.x*3.1 + id.y*7.3);
  float lit = .22 + 1.15*diff*h + .35*exp(-r*r*10.)*h;
  vec3 col = base*lit*h + base*.06;
  col += vec3(1.,.9,.7)*pow(diff,18.)*h*.25*exp(-r*r*6.);
  col *= .55 + .45*smoothstep(1.2, .2, length(vUv-.5));
  return vec4(col, 1.);
}
`;

const FRAG_GL1 = `#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec2 vUv;
${FRAG_COMMON}
void main(){ gl_FragColor = renderFabric(vUv); }
`;

const FRAG_GL2 = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
${FRAG_COMMON}
void main(){ outColor = renderFabric(vUv); }
`;

/**
 * Fondo de tejido interactivo en WebGL nativo (sin cargar Three.js en la portada).
 * Arranca tras el primer pintado para no bloquear el LCP y se pausa fuera de pantalla o en pestaña oculta.
 */
export const FabricBg: React.FC<{ className?: string }> = ({ className }) => {
  const cv = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = cv.current;
    if (!canvas) return;

    let cancelled = false;
    let cleanupWebGL: (() => void) | null = null;
    let idleId: number | null = null;
    let timerId: number | null = null;

    const startWebGL = () => {
      if (cancelled || cleanupWebGL) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const mobile = window.innerWidth < 768;

      const ctxOpts: WebGLContextAttributes = {
        antialias: false,
        alpha: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
      };
      const gl2 = canvas.getContext('webgl2', ctxOpts);
      const gl: WebGLRenderingContext | WebGL2RenderingContext | null =
        gl2 || canvas.getContext('webgl', ctxOpts);
      if (!gl) return;

      const isWebGL2 = Boolean(gl2);
      if (!isWebGL2) {
        const ext = gl.getExtension('OES_standard_derivatives');
        if (!ext) return;
      }

      const vertSrc = isWebGL2 ? VERT_GL2 : VERT_GL1;
      const fragSrc = isWebGL2 ? FRAG_GL2 : FRAG_GL1;

      const compile = (type: number, src: string) => {
        const sh = gl.createShader(type);
        if (!sh) return null;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };

      const vs = compile(gl.VERTEX_SHADER, vertSrc);
      const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
      if (!vs || !fs) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        return;
      }

      const program = gl.createProgram();
      if (!program) {
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return;
      }
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        return;
      }
      gl.useProgram(program);

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      );
      const aPos = gl.getAttribLocation(program, 'aPos');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      const uRes = gl.getUniformLocation(program, 'uRes');
      const uMouse = gl.getUniformLocation(program, 'uMouse');
      const uTime = gl.getUniformLocation(program, 'uTime');
      const uForce = gl.getUniformLocation(program, 'uForce');
      const uScroll = gl.getUniformLocation(program, 'uScroll');
      const uCell = gl.getUniformLocation(program, 'uCell');

      let cellSize = mobile ? 20 : 26;
      const resize = () => {
        const pr = Math.min(window.devicePixelRatio || 1, mobile ? 1 : 1.5);
        const w = Math.max(1, Math.round(canvas.clientWidth * pr));
        const h = Math.max(1, Math.round(canvas.clientHeight * pr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        cellSize = (mobile ? 20 : 26) * pr;
        gl.uniform2f(uRes, w, h);
        gl.uniform1f(uCell, cellSize);
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(canvas);

      let targetX = 0.7, targetY = 0.5;
      let curX = 0.7, curY = 0.5;
      let lastInput = -10, force = 0.3, raf = 0;
      let visible = true, tabVisible = document.visibilityState !== 'hidden';
      let last = performance.now(), t = 0;

      const onMove = (e: PointerEvent) => {
        const r = canvas.getBoundingClientRect();
        if (e.clientY < r.top || e.clientY > r.bottom || r.width <= 0 || r.height <= 0) return;
        targetX = (e.clientX - r.left) / r.width;
        targetY = 1 - (e.clientY - r.top) / r.height;
        lastInput = t;
      };
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerdown', onMove, { passive: true });

      const frame = (now: number) => {
        raf = 0;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        t += dt;
        if (t - lastInput > 2.5) {
          targetX = 0.62 + Math.sin(t * 0.5) * 0.3;
          targetY = 0.5 + Math.cos(t * 0.37) * 0.25;
        }
        const px = curX, py = curY;
        const k = Math.min(1, dt * 7);
        curX += (targetX - curX) * k;
        curY += (targetY - curY) * k;
        const speed = Math.hypot(curX - px, curY - py) / Math.max(dt, 0.001);
        force += (Math.min(1.3, 0.35 + speed * 1.6) - force) * Math.min(1, dt * 5);

        gl.uniform2f(uMouse, curX, curY);
        gl.uniform1f(uForce, force);
        gl.uniform1f(uTime, t);
        gl.uniform1f(uScroll, Math.min(1.5, window.scrollY / 800));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        if (visible && tabVisible && !reduce) {
          raf = requestAnimationFrame(frame);
        }
      };

      const resumeIfActive = () => {
        if (visible && tabVisible && !raf) {
          last = performance.now();
          raf = requestAnimationFrame(frame);
        } else if ((!visible || !tabVisible) && raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      };

      const io = new IntersectionObserver(([en]) => {
        visible = en.isIntersecting;
        resumeIfActive();
      });
      io.observe(canvas);

      const onVisibility = () => {
        tabVisible = document.visibilityState !== 'hidden';
        resumeIfActive();
      };
      document.addEventListener('visibilitychange', onVisibility);

      raf = requestAnimationFrame(frame);

      cleanupWebGL = () => {
        if (raf) cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerdown', onMove);
        gl.deleteBuffer(buf);
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
      };
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const onEarlyInteract = () => {
      if (idleId !== null && win.cancelIdleCallback) {
        win.cancelIdleCallback(idleId);
        idleId = null;
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      startWebGL();
    };
    window.addEventListener('pointerdown', onEarlyInteract, { once: true, passive: true });
    window.addEventListener('pointermove', onEarlyInteract, { once: true, passive: true });

    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(
        () => {
          idleId = null;
          startWebGL();
        },
        { timeout: 450 }
      );
    } else {
      timerId = window.setTimeout(() => {
        timerId = null;
        startWebGL();
      }, 150);
    }

    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', onEarlyInteract);
      window.removeEventListener('pointermove', onEarlyInteract);
      if (idleId !== null && win.cancelIdleCallback) {
        win.cancelIdleCallback(idleId);
      }
      if (timerId !== null) window.clearTimeout(timerId);
      cleanupWebGL?.();
    };
  }, []);

  return (
    <canvas
      ref={cv}
      className={className}
      style={{ background: 'radial-gradient(circle at 65% 45%, #194456 0%, #0d2633 55%, #081720 100%)' }}
      aria-hidden="true"
    />
  );
};
