import { useEffect, useId, useMemo, useRef } from 'react';
import type { AppThemeId } from '../core/types';

export type ScannerVisualState =
  | 'scanning'
  | 'idle'
  | 'success'
  | 'error'
  | 'cancelled';

interface FingerprintScannerSvgProps {
  state: ScannerVisualState;
  theme: AppThemeId;
  stage: 1 | 2;
}

/**
 * Generates the exact anatomical ridge-flow SVG paths from the provided HTML reference
 * (/public/assets/aistudio/fingerprint_layout_10265b94.html) using streamline integration
 * with central whorl singularity + bilateral deltas + Poisson spacing, then renders the
 * 60fps optical scanning line & afterglow adapted to the native EX8 Neo-Brutalist theme.
 */
function buildBiometricRidgePath(): string {
  const WIDTH = 360;
  const HEIGHT = 480;
  const CX = 180;
  const CORE_Y = 204;
  const CELL_SIZE = 4.0;
  const GRID_COLS = Math.ceil(WIDTH / CELL_SIZE);
  const GRID_ROWS = Math.ceil(HEIGHT / CELL_SIZE);
  const spatialGrid: Array<Array<{ x: number; y: number; id: number }>> = Array.from(
    { length: GRID_COLS * GRID_ROWS },
    () => []
  );

  function isInsideFinger(x: number, y: number): boolean {
    const nx = (x - 180) / 131;
    const ny = (y - 239) / 192;
    const widthFactor = ny < 0 ? 1 - 0.08 * -ny : 1 - 0.03 * ny;
    return (nx / widthFactor) * (nx / widthFactor) + ny * ny <= 1.0;
  }

  function getOrientationAngle(x: number, y: number): number {
    const u = x - CX;
    const v = (y - CORE_Y) / 1.36;

    const coreAngle = Math.atan2(v, u) + Math.PI * 0.5;
    const leftDeltaU = -76;
    const leftDeltaV = 68;
    const rightDeltaU = 76;
    const rightDeltaV = 68;

    const angleLeftDelta = -0.5 * Math.atan2(v - leftDeltaV, u - leftDeltaU);
    const angleRightDelta = -0.5 * Math.atan2(v - rightDeltaV, u - rightDeltaU);

    const distL = Math.hypot(u - leftDeltaU, v - leftDeltaV);
    const distR = Math.hypot(u - rightDeltaU, v - rightDeltaV);
    const wL = Math.exp(-(distL * distL) / 2600) * 0.42;
    const wR = Math.exp(-(distR * distR) / 2600) * 0.42;

    let cos2 = Math.cos(2 * coreAngle);
    let sin2 = Math.sin(2 * coreAngle);

    cos2 =
      cos2 * (1 - wL - wR) +
      Math.cos(2 * angleLeftDelta) * wL +
      Math.cos(2 * angleRightDelta) * wR;
    sin2 =
      sin2 * (1 - wL - wR) +
      Math.sin(2 * angleLeftDelta) * wL +
      Math.sin(2 * angleRightDelta) * wR;

    const basalBlend = Math.max(0, Math.min(1, (y - 295) / 125));
    const smoothBasal = basalBlend * basalBlend * (3 - 2 * basalBlend);
    const basalSlope = -0.24 * Math.sin(((x - CX) / 135) * Math.PI);
    const basalAngle = Math.atan(basalSlope);

    cos2 =
      cos2 * (1 - smoothBasal * 0.88) +
      Math.cos(2 * basalAngle) * (smoothBasal * 0.88);
    sin2 =
      sin2 * (1 - smoothBasal * 0.88) +
      Math.sin(2 * basalAngle) * (smoothBasal * 0.88);

    const microWave =
      0.045 * Math.sin(x * 0.031 + y * 0.014) * Math.cos(y * 0.026);

    return 0.5 * Math.atan2(sin2, cos2) + microWave;
  }

  function isTooClose(
    x: number,
    y: number,
    minDist: number,
    ignoreCurveId: number
  ): boolean {
    const gx = Math.floor(x / CELL_SIZE);
    const gy = Math.floor(y / CELL_SIZE);
    const range = Math.ceil(minDist / CELL_SIZE);
    const minDistSq = minDist * minDist;

    for (
      let ix = Math.max(0, gx - range);
      ix <= Math.min(GRID_COLS - 1, gx + range);
      ix++
    ) {
      for (
        let iy = Math.max(0, gy - range);
        iy <= Math.min(GRID_ROWS - 1, gy + range);
        iy++
      ) {
        const bucket = spatialGrid[iy * GRID_COLS + ix];
        for (let k = 0; k < bucket.length; k++) {
          const pt = bucket[k];
          if (pt.id === ignoreCurveId) continue;
          const dx = pt.x - x;
          const dy = pt.y - y;
          if (dx * dx + dy * dy < minDistSq) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function registerPoint(x: number, y: number, curveId: number): void {
    const gx = Math.floor(x / CELL_SIZE);
    const gy = Math.floor(y / CELL_SIZE);
    if (gx >= 0 && gx < GRID_COLS && gy >= 0 && gy < GRID_ROWS) {
      spatialGrid[gy * GRID_COLS + gx].push({ x, y, id: curveId });
    }
  }

  function traceBiometricRidge(
    seedX: number,
    seedY: number,
    curveId: number,
    spacing: number
  ): Array<[number, number]> | null {
    if (
      !isInsideFinger(seedX, seedY) ||
      isTooClose(seedX, seedY, spacing * 0.92, curveId)
    ) {
      return null;
    }

    const step = 2.4;
    const maxSteps = 220;

    function walk(direction: number): Array<[number, number]> {
      const pts: Array<[number, number]> = [];
      let x = seedX;
      let y = seedY;
      let prevAngle = getOrientationAngle(x, y);
      if (direction < 0) prevAngle += Math.PI;

      for (let i = 0; i < maxSteps; i++) {
        let a1 = getOrientationAngle(x, y);
        if (Math.cos(a1 - prevAngle) < 0) a1 += Math.PI;

        const mx = x + Math.cos(a1) * (step * 0.5);
        const my = y + Math.sin(a1) * (step * 0.5);

        let a2 = getOrientationAngle(mx, my);
        if (Math.cos(a2 - a1) < 0) a2 += Math.PI;

        const nx = x + Math.cos(a2) * step;
        const ny = y + Math.sin(a2) * step;

        if (!isInsideFinger(nx, ny)) break;
        if (isTooClose(nx, ny, spacing * 0.78, curveId)) break;
        if (i > 24 && Math.hypot(nx - seedX, ny - seedY) < step * 1.4) {
          pts.push([seedX, seedY]);
          break;
        }

        pts.push([nx, ny]);
        x = nx;
        y = ny;
        prevAngle = a2;
      }
      return pts;
    }

    const forward = walk(1);
    const backward = walk(-1);
    const fullPoints = backward.reverse().concat([[seedX, seedY]], forward);

    if (fullPoints.length < 7) return null;

    for (let i = 0; i < fullPoints.length; i++) {
      registerPoint(fullPoints[i][0], fullPoints[i][1], curveId);
    }
    return fullPoints;
  }

  function buildSmoothPathD(pts: Array<[number, number]>): string {
    let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
    if (pts.length === 2) {
      return d + ` L ${pts[1][0].toFixed(2)} ${pts[1][1].toFixed(2)}`;
    }
    for (let i = 1; i < pts.length - 1; i++) {
      const xc = (pts[i][0] + pts[i + 1][0]) * 0.5;
      const yc = (pts[i][1] + pts[i + 1][1]) * 0.5;
      d += ` Q ${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)}, ${xc.toFixed(
        2
      )} ${yc.toFixed(2)}`;
    }
    const last = pts[pts.length - 1];
    d += ` L ${last[0].toFixed(2)} ${last[1].toFixed(2)}`;
    return d;
  }

  const RIDGE_SPACING = 6.6;
  const paths: string[] = [];
  let curveId = 1;

  const radialSeeds: Array<[number, number]> = [];
  for (let r = 4.5; r <= 145; r += RIDGE_SPACING * 0.96) {
    radialSeeds.push([CX, CORE_Y - r * 1.32]);
    radialSeeds.push([CX, CORE_Y + r * 1.32]);
    radialSeeds.push([CX - r * 0.96, CORE_Y]);
    radialSeeds.push([CX + r * 0.96, CORE_Y]);
  }

  for (let i = 0; i < radialSeeds.length; i++) {
    const [sx, sy] = radialSeeds[i];
    const ridge = traceBiometricRidge(sx, sy, curveId++, RIDGE_SPACING);
    if (ridge) paths.push(buildSmoothPathD(ridge));
  }

  for (let y = 52; y <= 430; y += RIDGE_SPACING * 0.85) {
    for (let dx = 0; dx <= 130; dx += RIDGE_SPACING * 0.85) {
      const candidates = dx === 0 ? [CX] : [CX - dx, CX + dx];
      for (let c = 0; c < candidates.length; c++) {
        const ridge = traceBiometricRidge(
          candidates[c],
          y,
          curveId++,
          RIDGE_SPACING
        );
        if (ridge) paths.push(buildSmoothPathD(ridge));
      }
    }
  }

  return paths.join(' ');
}

export function FingerprintScannerSvg({
  state,
  theme,
  stage,
}: FingerprintScannerSvgProps) {
  const uid = useId().replace(/:/g, '');
  const combinedPathData = useMemo(() => buildBiometricRidgePath(), []);

  const laserAssemblyRef = useRef<SVGGElement | null>(null);
  const beamTrailRef = useRef<SVGRectElement | null>(null);
  const trailTopRef = useRef<SVGStopElement | null>(null);
  const trailMidRef = useRef<SVGStopElement | null>(null);
  const trailBottomRef = useRef<SVGStopElement | null>(null);
  const illumRectRef = useRef<SVGRectElement | null>(null);
  const illumGradRef = useRef<SVGLinearGradientElement | null>(null);
  const stop0Ref = useRef<SVGStopElement | null>(null);
  const stop1Ref = useRef<SVGStopElement | null>(null);
  const stop2Ref = useRef<SVGStopElement | null>(null);
  const stop3Ref = useRef<SVGStopElement | null>(null);
  const stop4Ref = useRef<SVGStopElement | null>(null);
  const stop5Ref = useRef<SVGStopElement | null>(null);

  // Theme-adaptive ridge-flow palette matching active design system
  const palette = useMemo(() => {
    const isLight = theme === 'light';
    const isCrimson = theme === 'crimson-oneui';
    const isNoir = theme === 'noir';

    if (state === 'success') {
      return {
        baseStroke: isLight ? '#15803d' : '#185838',
        baseOpacity: isLight ? 0.35 : 0.72,
        activeStroke: isLight ? '#15803d' : isCrimson || isNoir ? '#4ade80' : '#3ddc84',
        coreStroke: '#eafff3',
      };
    }
    if (state === 'error') {
      return {
        baseStroke: isLight ? '#dc2626' : '#5e1a16',
        baseOpacity: isLight ? 0.36 : 0.75,
        activeStroke: isLight ? '#dc2626' : isCrimson ? '#f43f5e' : '#ff4d3d',
        coreStroke: '#ffecea',
      };
    }
    if (state === 'cancelled') {
      return {
        baseStroke: isLight ? '#8a8a84' : '#3a3a37',
        baseOpacity: 0.48,
        activeStroke: isLight ? '#595955' : '#9a9a96',
        coreStroke: '#f4f4f2',
      };
    }
    if (isCrimson) {
      return {
        baseStroke: '#4c1018',
        baseOpacity: 0.72,
        activeStroke: '#be1830',
        coreStroke: '#f9d5da',
      };
    }
    if (isNoir) {
      return {
        baseStroke: '#383842',
        baseOpacity: 0.7,
        activeStroke: '#e4e4e7',
        coreStroke: '#ffffff',
      };
    }
    // EX8 Amber Gold (#ffb000)
    return {
      baseStroke: isLight ? '#8a6b24' : '#4a3508',
      baseOpacity: isLight ? 0.36 : 0.68,
      activeStroke: isLight ? '#d98a00' : '#ffb000',
      coreStroke: isLight ? '#ffffff' : '#fff3cc',
    };
  }, [state, theme]);

  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const TOP_Y = 44;
    const BOTTOM_Y = 436;
    const CYCLE_DURATION = state === 'scanning' ? 3800 : 5200;

    function applyScanPosition(scanY: number, isMovingDown: boolean) {
      const laserAssembly = laserAssemblyRef.current;
      const beamTrailRect = beamTrailRef.current;
      const trailTop = trailTopRef.current;
      const trailMid = trailMidRef.current;
      const trailBottom = trailBottomRef.current;
      const illuminationRect = illumRectRef.current;
      const illuminationGradient = illumGradRef.current;
      const gradStops = [
        stop0Ref.current,
        stop1Ref.current,
        stop2Ref.current,
        stop3Ref.current,
        stop4Ref.current,
        stop5Ref.current,
      ];

      if (
        !laserAssembly ||
        !beamTrailRect ||
        !trailTop ||
        !trailMid ||
        !trailBottom ||
        !illuminationRect ||
        !illuminationGradient ||
        gradStops.some((s) => !s)
      ) {
        return;
      }

      laserAssembly.setAttribute('transform', `translate(0, ${scanY.toFixed(2)})`);
      const trailHeight = 36;

      if (isMovingDown) {
        beamTrailRect.setAttribute('y', (-trailHeight).toString());
        beamTrailRect.setAttribute('height', trailHeight.toString());
        trailTop.setAttribute('stop-opacity', '0');
        trailMid.setAttribute('stop-opacity', '0.12');
        trailBottom.setAttribute('stop-opacity', '0.28');

        const topBound = scanY - 78;
        const bottomBound = scanY + 34;
        illuminationRect.setAttribute('y', topBound.toFixed(2));
        illuminationRect.setAttribute(
          'height',
          (bottomBound - topBound).toFixed(2)
        );
        illuminationGradient.setAttribute('y1', topBound.toFixed(2));
        illuminationGradient.setAttribute('y2', bottomBound.toFixed(2));

        gradStops[0]!.setAttribute('offset', '0%');
        gradStops[1]!.setAttribute('offset', '24%');
        gradStops[2]!.setAttribute('offset', '58%');
        gradStops[3]!.setAttribute('offset', '70%');
        gradStops[4]!.setAttribute('offset', '85%');
        gradStops[5]!.setAttribute('offset', '100%');
      } else {
        beamTrailRect.setAttribute('y', '0');
        beamTrailRect.setAttribute('height', trailHeight.toString());
        trailTop.setAttribute('stop-opacity', '0.28');
        trailMid.setAttribute('stop-opacity', '0.12');
        trailBottom.setAttribute('stop-opacity', '0');

        const topBound = scanY - 34;
        const bottomBound = scanY + 78;
        illuminationRect.setAttribute('y', topBound.toFixed(2));
        illuminationRect.setAttribute(
          'height',
          (bottomBound - topBound).toFixed(2)
        );
        illuminationGradient.setAttribute('y1', topBound.toFixed(2));
        illuminationGradient.setAttribute('y2', bottomBound.toFixed(2));

        gradStops[0]!.setAttribute('offset', '0%');
        gradStops[1]!.setAttribute('offset', '15%');
        gradStops[2]!.setAttribute('offset', '30%');
        gradStops[3]!.setAttribute('offset', '42%');
        gradStops[4]!.setAttribute('offset', '76%');
        gradStops[5]!.setAttribute('offset', '100%');
      }
    }

    if (reducedMotion || state === 'success') {
      applyScanPosition(224, true);
      return;
    }

    let rafId = 0;
    let startTimestamp: number | null = null;
    const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

    const frame = (timestamp: number) => {
      if (startTimestamp === null) startTimestamp = timestamp;
      const elapsed = timestamp - startTimestamp;
      const rawProgress = (elapsed % CYCLE_DURATION) / CYCLE_DURATION;
      const isMovingDown = rawProgress < 0.5;
      const halfProgress = isMovingDown
        ? rawProgress * 2
        : (rawProgress - 0.5) * 2;
      const eased = easeInOutSine(halfProgress);
      const scanY = isMovingDown
        ? TOP_Y + eased * (BOTTOM_Y - TOP_Y)
        : BOTTOM_Y - eased * (BOTTOM_Y - TOP_Y);

      applyScanPosition(scanY, isMovingDown);
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [state, stage]);

  const cleanGlowId = `bio-clean-glow-${uid}`;
  const laserGlowId = `bio-laser-glow-${uid}`;
  const anatomicalMaskId = `bio-anat-mask-${uid}`;
  const illumGradId = `bio-illum-grad-${uid}`;
  const scanMaskId = `bio-scan-mask-${uid}`;
  const beamTrailId = `bio-beam-trail-${uid}`;
  const laserFadeId = `bio-laser-fade-${uid}`;

  return (
    <div className={`bio-scanner-frame is-${state}`} aria-hidden="true">
      <svg
        className="bio-fingerprint-svg"
        viewBox="0 0 360 480"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <filter id={cleanGlowId} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="2.1" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <filter
            id={laserGlowId}
            x="-15%"
            y="-150%"
            width="130%"
            height="400%"
          >
            <feGaussianBlur stdDeviation="1.8" result="blur1" />
            <feGaussianBlur stdDeviation="5.0" result="blur2" />
            <feMerge>
              <feMergeNode in="blur2" />
              <feMergeNode in="blur1" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <mask id={anatomicalMaskId}>
            <rect x="0" y="0" width="360" height="480" fill="black" />
            <path
              d="M 180 42
                 C 254 42, 312 114, 314 228
                 C 316 336, 268 434, 180 436
                 C 92 434, 44 336, 46 228
                 C 48 114, 106 42, 180 42 Z"
              fill="white"
            />
          </mask>

          <linearGradient
            ref={illumGradRef}
            id={illumGradId}
            x1="0"
            y1="0"
            x2="0"
            y2="120"
            gradientUnits="userSpaceOnUse"
          >
            <stop ref={stop0Ref} offset="0%" stopColor="#000000" stopOpacity="0" />
            <stop
              ref={stop1Ref}
              offset="22%"
              stopColor={palette.activeStroke}
              stopOpacity="0.28"
            />
            <stop
              ref={stop2Ref}
              offset="56%"
              stopColor={palette.activeStroke}
              stopOpacity="0.95"
            />
            <stop
              ref={stop3Ref}
              offset="68%"
              stopColor={palette.coreStroke}
              stopOpacity="1"
            />
            <stop
              ref={stop4Ref}
              offset="84%"
              stopColor={palette.activeStroke}
              stopOpacity="0.32"
            />
            <stop ref={stop5Ref} offset="100%" stopColor="#000000" stopOpacity="0" />
          </linearGradient>

          <mask id={scanMaskId}>
            <rect x="0" y="0" width="360" height="480" fill="black" />
            <rect
              ref={illumRectRef}
              x="0"
              y="0"
              width="360"
              height="120"
              fill={`url(#${illumGradId})`}
            />
          </mask>

          <linearGradient id={beamTrailId} x1="0" y1="0" x2="0" y2="1">
            <stop
              ref={trailTopRef}
              offset="0%"
              stopColor={palette.activeStroke}
              stopOpacity="0"
            />
            <stop
              ref={trailMidRef}
              offset="78%"
              stopColor={palette.activeStroke}
              stopOpacity="0.12"
            />
            <stop
              ref={trailBottomRef}
              offset="100%"
              stopColor={palette.activeStroke}
              stopOpacity="0.28"
            />
          </linearGradient>

          <linearGradient id={laserFadeId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={palette.activeStroke} stopOpacity="0" />
            <stop
              offset="12%"
              stopColor={palette.activeStroke}
              stopOpacity="0.78"
            />
            <stop offset="50%" stopColor={palette.coreStroke} stopOpacity="1" />
            <stop
              offset="88%"
              stopColor={palette.activeStroke}
              stopOpacity="0.78"
            />
            <stop offset="100%" stopColor={palette.activeStroke} stopOpacity="0" />
          </linearGradient>
        </defs>

        <g mask={`url(#${anatomicalMaskId})`}>
          <g
            stroke={palette.baseStroke}
            strokeOpacity={palette.baseOpacity}
            strokeWidth="2.15"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={combinedPathData} />
          </g>
        </g>

        <g mask={`url(#${anatomicalMaskId})`}>
          <g
            mask={state === 'success' ? undefined : `url(#${scanMaskId})`}
            filter={`url(#${cleanGlowId})`}
          >
            <g
              stroke={palette.activeStroke}
              strokeWidth="2.45"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={combinedPathData} />
            </g>
          </g>
        </g>

        {state !== 'success' && (
          <g ref={laserAssemblyRef} transform="translate(0, 44)">
            <rect
              ref={beamTrailRef}
              x="32"
              y="-36"
              width="296"
              height="36"
              fill={`url(#${beamTrailId})`}
              mask={`url(#${anatomicalMaskId})`}
            />
            <line
              x1="28"
              y1="0"
              x2="332"
              y2="0"
              stroke={`url(#${laserFadeId})`}
              strokeWidth="1.75"
              filter={`url(#${laserGlowId})`}
            />
            <line
              x1="44"
              y1="0"
              x2="316"
              y2="0"
              stroke={palette.coreStroke}
              strokeWidth="0.85"
              opacity="0.95"
            />
          </g>
        )}
      </svg>
    </div>
  );
}
