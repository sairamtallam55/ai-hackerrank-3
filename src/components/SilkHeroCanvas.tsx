import React, { useEffect, useRef, useState } from 'react';

interface SilkHeroCanvasProps {
  lowPowerMode: boolean;
  children: React.ReactNode;
}

interface RibbonPoint {
  x: number;
  y: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  pinned: boolean;
}

/**
 * Interactive hanging silk cloth surface for CampaignIQ AI Hero.
 * - Top edge pinned along a subtle hanging bar; smooth curved vertical silk pleats.
 * - Pointer (mouse/touch/stylus) pulls nearby silk pleats smoothly with Gaussian falloff
 *   and spring-damper return.
 * - Zero React re-renders during pointer movement; pauses when hidden or off-screen.
 * - Automatically falls back to an attractive static silk drape under
 *   prefers-reduced-motion, lowPowerMode, or sustained slow frame times.
 */
export function SilkHeroCanvas({ lowPowerMode, children }: SilkHeroCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number; active: boolean; down: boolean }>({
    x: -9999,
    y: -9999,
    active: false,
    down: false,
  });

  const [renderMode, setRenderMode] = useState<'interactive' | 'static_fallback'>('interactive');
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);

  useEffect(() => {
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMotionQuery.matches) {
      setRenderMode('static_fallback');
      setFallbackReason('Reduced motion preference active');
      return;
    }
    if (lowPowerMode) {
      setRenderMode('static_fallback');
      setFallbackReason('Low Power Mode active');
      return;
    }
    setRenderMode('interactive');
    setFallbackReason(null);
  }, [lowPowerMode]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    // 14 vertical silk pleats x 7 vertical control points -> ultra-fast smooth bezier cloth
    const PLEATS = 14;
    const ROWS = 7;
    let width = container.clientWidth || 1200;
    let height = container.clientHeight || 300;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const points: RibbonPoint[] = [];

    const initCloth = () => {
      width = Math.max(320, container.clientWidth || 1200);
      height = Math.max(240, container.clientHeight || 300);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      points.length = 0;
      const stepX = width / (PLEATS - 1);
      const stepY = height / (ROWS - 1);
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < PLEATS; c++) {
          const x = c * stepX;
          const y = r * stepY;
          points.push({
            x,
            y,
            ox: x,
            oy: y,
            vx: 0,
            vy: 0,
            pinned: r === 0,
          });
        }
      }
    };

    const drawSmoothSilk = (timeSec: number) => {
      // Base deep midnight-navy silk backdrop
      const baseGrad = ctx.createLinearGradient(0, 0, width, height);
      baseGrad.addColorStop(0, '#070D1A');
      baseGrad.addColorStop(0.5, '#0D1A36');
      baseGrad.addColorStop(1, '#102147');
      ctx.fillStyle = baseGrad;
      ctx.fillRect(0, 0, width, height);

      // Draw each hanging pleated silk strip as a smooth quadratic curve
      for (let c = 0; c < PLEATS - 1; c++) {
        const leftCol: RibbonPoint[] = [];
        const rightCol: RibbonPoint[] = [];
        for (let r = 0; r < ROWS; r++) {
          leftCol.push(points[r * PLEATS + c]);
          rightCol.push(points[r * PLEATS + c + 1]);
        }

        const midL = leftCol[Math.floor(ROWS / 2)];
        const midR = rightCol[Math.floor(ROWS / 2)];
        const stretch = (midR.x - midL.x) / (width / (PLEATS - 1));
        const foldPhase = Math.sin(c * 0.9 + timeSec * 0.75) * 0.5 + 0.5;
        const displaceGlow = Math.min(0.4, Math.abs(midL.x - midL.ox) * 0.015);
        const lum = Math.max(0.08, Math.min(0.95, 0.25 + foldPhase * 0.4 + (stretch - 1) * 0.6 + displaceGlow));

        const stripGrad = ctx.createLinearGradient(midL.x, 0, midR.x, height * 0.2);
        const rDark = Math.round(10 + lum * 12);
        const gDark = Math.round(22 + lum * 32);
        const bDark = Math.round(52 + lum * 70);

        const rPeak = Math.round(24 + lum * 42);
        const gPeak = Math.round(58 + lum * 78);
        const bPeak = Math.round(128 + lum * 105);

        stripGrad.addColorStop(0, `rgb(${rDark}, ${gDark}, ${bDark})`);
        stripGrad.addColorStop(0.46, `rgb(${rPeak}, ${gPeak}, ${bPeak})`);
        stripGrad.addColorStop(1, `rgb(${rDark}, ${gDark}, ${bDark})`);

        ctx.fillStyle = stripGrad;
        ctx.beginPath();
        ctx.moveTo(leftCol[0].x, leftCol[0].y);

        // Smooth left fold edge downward
        for (let r = 1; r < ROWS - 1; r++) {
          const xc = (leftCol[r].x + leftCol[r + 1].x) * 0.5;
          const yc = (leftCol[r].y + leftCol[r + 1].y) * 0.5;
          ctx.quadraticCurveTo(leftCol[r].x, leftCol[r].y, xc, yc);
        }
        ctx.lineTo(leftCol[ROWS - 1].x, leftCol[ROWS - 1].y + 12);
        ctx.lineTo(rightCol[ROWS - 1].x, rightCol[ROWS - 1].y + 12);

        // Smooth right fold edge upward
        for (let r = ROWS - 2; r >= 1; r--) {
          const xc = (rightCol[r].x + rightCol[r - 1].x) * 0.5;
          const yc = (rightCol[r].y + rightCol[r - 1].y) * 0.5;
          ctx.quadraticCurveTo(rightCol[r].x, rightCol[r].y, xc, yc);
        }
        ctx.lineTo(rightCol[0].x, rightCol[0].y);
        ctx.closePath();
        ctx.fill();

        // Delicate specular silk crest line
        ctx.strokeStyle = `rgba(191, 219, 254, ${0.06 + lum * 0.14})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo((leftCol[0].x + rightCol[0].x) * 0.5, 0);
        for (let r = 1; r < ROWS - 1; r++) {
          const mx = (leftCol[r].x + rightCol[r].x) * 0.5;
          const my = (leftCol[r].y + rightCol[r].y) * 0.5;
          const nmx = (leftCol[r + 1].x + rightCol[r + 1].x) * 0.5;
          const nmy = (leftCol[r + 1].y + rightCol[r + 1].y) * 0.5;
          ctx.quadraticCurveTo(mx, my, (mx + nmx) * 0.5, (my + nmy) * 0.5);
        }
        ctx.stroke();
      }

      // Subtle hanging top hem shadow (silk hangs naturally from upper edge)
      const topShadow = ctx.createLinearGradient(0, 0, 0, 32);
      topShadow.addColorStop(0, 'rgba(3, 7, 18, 0.72)');
      topShadow.addColorStop(1, 'rgba(3, 7, 18, 0)');
      ctx.fillStyle = topShadow;
      ctx.fillRect(0, 0, width, 32);

      // Left-side readability scrim for crisp white typography
      const scrim = ctx.createLinearGradient(0, 0, width * 0.78, 0);
      scrim.addColorStop(0, 'rgba(7, 13, 26, 0.84)');
      scrim.addColorStop(0.58, 'rgba(7, 13, 26, 0.48)');
      scrim.addColorStop(1, 'rgba(7, 13, 26, 0.12)');
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, width, height);
    };

    initCloth();

    if (renderMode === 'static_fallback') {
      for (let r = 1; r < ROWS; r++) {
        const depth = r / (ROWS - 1);
        for (let c = 0; c < PLEATS; c++) {
          const p = points[r * PLEATS + c];
          p.x = p.ox + Math.sin(c * 0.75 + r * 0.4) * 10 * depth;
          p.y = p.oy + Math.cos(c * 0.5) * 4 * depth;
        }
      }
      drawSmoothSilk(1.1);
      const ro = new ResizeObserver(() => {
        initCloth();
        drawSmoothSilk(1.1);
      });
      ro.observe(container);
      return () => ro.disconnect();
    }

    let rafId = 0;
    let lastDrawTime = 0;
    let slowFrames = 0;
    let sampleFrames = 0;
    let isVisible = true;
    let disposed = false;

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    io.observe(container);

    const step = (nowMs: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(step);

      if (document.hidden || !isVisible) return;

      const ptr = pointerRef.current;
      // Adaptive frame pacing: 60fps while pointer interacts, calm 28fps ambient sway when idle
      const minIntervalMs = ptr.active ? 16 : 36;
      const elapsed = nowMs - lastDrawTime;
      if (elapsed < minIntervalMs) return;

      if (lastDrawTime > 0 && ptr.active) {
        sampleFrames++;
        if (elapsed > 52) slowFrames++;
        if (sampleFrames >= 30) {
          if (slowFrames >= 18) {
            setRenderMode('static_fallback');
            setFallbackReason('Automatic performance fallback (low FPS detected)');
            return;
          }
          sampleFrames = 0;
          slowFrames = 0;
        }
      }
      lastDrawTime = nowMs;

      const timeSec = nowMs * 0.001;
      const influenceRadius = Math.min(width, height) * 0.65;
      const radiusSq = influenceRadius * influenceRadius;

      for (let r = 1; r < ROWS; r++) {
        const depth = r / (ROWS - 1);
        for (let c = 0; c < PLEATS; c++) {
          const p = points[r * PLEATS + c];
          if (p.pinned) continue;

          const breezeX = Math.sin(timeSec * 1.1 + c * 0.55 + r * 0.32) * 9.5 * depth;
          const breezeY = Math.cos(timeSec * 0.85 + c * 0.45) * 3.5 * depth;

          let ax = (p.ox + breezeX - p.x) * 0.095;
          let ay = (p.oy + breezeY - p.y) * 0.095;

          if (ptr.active) {
            const dx = ptr.x - p.x;
            const dy = ptr.y - p.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < radiusSq) {
              const falloff = Math.exp(-distSq / (radiusSq * 0.28));
              const pull = ptr.down ? 0.26 : 0.15;
              ax += dx * pull * falloff * depth;
              ay += dy * pull * falloff * depth;
            }
          }

          p.vx = (p.vx + ax) * 0.82;
          p.vy = (p.vy + ay) * 0.82;
          p.x += Math.max(-20, Math.min(20, p.vx));
          p.y += Math.max(-14, Math.min(14, p.vy));
        }
      }

      drawSmoothSilk(timeSec);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      pointerRef.current.x = e.clientX - rect.left;
      pointerRef.current.y = e.clientY - rect.top;
      pointerRef.current.active = true;
    };

    const handlePointerDown = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      pointerRef.current.x = e.clientX - rect.left;
      pointerRef.current.y = e.clientY - rect.top;
      pointerRef.current.active = true;
      pointerRef.current.down = true;
    };

    const handlePointerUp = () => {
      pointerRef.current.down = false;
    };

    const handlePointerLeave = () => {
      pointerRef.current.active = false;
      pointerRef.current.down = false;
    };

    container.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('pointerup', handlePointerUp, { passive: true });
    container.addEventListener('pointerleave', handlePointerLeave, { passive: true });

    const ro = new ResizeObserver(() => initCloth());
    ro.observe(container);

    // Paint initial frame immediately so first paint is crisp
    drawSmoothSilk(0);
    rafId = window.requestAnimationFrame(step);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      io.disconnect();
      ro.disconnect();
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      container.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [renderMode]);

  return (
    <section
      ref={containerRef}
      aria-label="CampaignIQ AI Interactive Overview"
      className="relative overflow-hidden rounded-xl border border-slate-800/80 bg-[#070D1A] text-white"
    >
      <canvas
        ref={canvasRef}
        data-testid="silk-hero-canvas"
        data-mode={renderMode}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
      <div className="relative z-10 px-6 py-8 sm:px-8 sm:py-10">
        {children}
        {fallbackReason && (
          <p className="mt-4 text-xs text-slate-300">
            Silk cloth display mode: Static fallback · {fallbackReason}
          </p>
        )}
      </div>
    </section>
  );
}
