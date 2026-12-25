'use client';

/**
 * Live orb visualizer for UniLecture Live.
 *
 * A navy orb ringed by 56 bars (Gemini-Live-style): gold and energetic while
 * Professor Uni speaks, softly rippling while listening, a rotating arc
 * while connecting, and a slow breathing idle. Pure canvas, no assets.
 * Honors prefers-reduced-motion with a single static frame.
 */

import { useEffect, useRef } from 'react';

export type LiveOrbState = 'idle' | 'speaking' | 'listening' | 'thinking';

const BARS = 56;

export function LiveOrb({ state }: { state: LiveOrbState }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<LiveOrbState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const levels = new Float32Array(BARS).fill(0.08);
    let width = 0;
    let height = 0;
    let raf = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      width = rect.width;
      height = rect.height;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const draw = (t: number) => {
      const s = stateRef.current;
      const dark = document.documentElement.classList.contains('dark');
      const tSec = t / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cx = width / 2;
      const cy = height / 2;
      const base = Math.min(width, height) * 0.21;
      const pulse =
        s === 'speaking'
          ? 1 + Math.sin(tSec * 7) * 0.03
          : s === 'listening'
            ? 1 + Math.sin(tSec * 2.2) * 0.02
            : 1 + Math.sin(tSec * 1.1) * 0.015;
      const radius = base * pulse;

      // Bars around the orb.
      for (let i = 0; i < BARS; i++) {
        const angle = (i / BARS) * Math.PI * 2 - Math.PI / 2;
        let target: number;
        if (s === 'speaking') {
          target =
            0.35 +
            0.3 * Math.abs(Math.sin(tSec * 3.1 + i * 0.9)) +
            0.2 * Math.abs(Math.sin(tSec * 7.3 + i * 2.1));
        } else if (s === 'listening') {
          target = 0.16 + 0.08 * Math.sin(tSec * 2 + i * 0.5);
        } else if (s === 'thinking') {
          target = 0.1 + 0.1 * Math.sin(tSec * 4 + i * 0.8);
        } else {
          target = 0.07 + 0.03 * Math.sin(tSec * 1.2 + i * 0.35);
        }
        levels[i] += (target - levels[i]) * 0.18;
        const len = 6 + levels[i] * (s === 'speaking' ? 30 : 16);
        const x1 = cx + Math.cos(angle) * (radius + 7);
        const y1 = cy + Math.sin(angle) * (radius + 7);
        const x2 = cx + Math.cos(angle) * (radius + 7 + len);
        const y2 = cy + Math.sin(angle) * (radius + 7 + len);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle =
          s === 'speaking'
            ? 'rgba(216, 154, 6, 0.92)'
            : dark
              ? 'rgba(255, 255, 255, 0.5)'
              : 'rgba(0, 0, 78, 0.42)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // Orb core.
      const gradient = ctx.createRadialGradient(
        cx - radius * 0.35,
        cy - radius * 0.35,
        radius * 0.1,
        cx,
        cy,
        radius * 1.15
      );
      if (dark) {
        gradient.addColorStop(0, '#2b2b8f');
        gradient.addColorStop(1, '#00004E');
      } else {
        gradient.addColorStop(0, '#23238c');
        gradient.addColorStop(1, '#00004E');
      }
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = gradient;
      ctx.fill();

      if (s === 'speaking') {
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 3, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(216, 154, 6, 0.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (s === 'thinking') {
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 13, tSec * 1.8, tSec * 1.8 + 1.4);
        ctx.strokeStyle = 'rgba(216, 154, 6, 0.9)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      if (!reduced) {
        raf = requestAnimationFrame(draw);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="h-40 w-full" aria-hidden="true" />;
}
