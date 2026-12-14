import { useEffect, useRef } from "react";

interface WaveformCanvasProps {
  analyser: AnalyserNode | null;
  isActive: boolean;
  isPaused: boolean;
  isDark: boolean;
}

export function WaveformCanvas({
  analyser,
  isActive,
  isPaused,
  isDark,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resizeCanvas = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth || 360;
      const height = canvas.clientHeight || 88;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resizeCanvas();

    const barCount = 36;
    const barGap = 4;
    const dataArray = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    let animId = 0;
    let phase = 0;

    const drawFrame = () => {
      const width = canvas.clientWidth || 360;
      const height = canvas.clientHeight || 88;
      const barWidth = Math.max(3, (width - barGap * (barCount - 1)) / barCount);

      ctx.clearRect(0, 0, width, height);

      if (analyser && dataArray && isActive && !isPaused) {
        analyser.getByteFrequencyData(dataArray);
      }

      const activeColor = isActive && !isPaused
        ? isDark
          ? "#3B82F6"
          : "#2563EB"
        : isDark
          ? "#334155"
          : "#CBD5E1";

      ctx.fillStyle = activeColor;
      phase += 0.04;

      for (let i = 0; i < barCount; i++) {
        let ratio = 0.14;
        if (analyser && dataArray && isActive && !isPaused) {
          const binIndex = Math.min(
            dataArray.length - 1,
            Math.floor((i / barCount) * (dataArray.length * 0.65))
          );
          const val = dataArray[binIndex] / 255;
          ratio = Math.max(0.12, val);
        } else if (isActive && isPaused) {
          ratio = 0.18;
        } else {
          // Subtle calm idle harmonic shape
          const centerDist = Math.abs(i - (barCount - 1) / 2) / (barCount / 2);
          const wave = Math.sin(phase + i * 0.35) * 0.06;
          ratio = Math.max(0.1, (1 - centerDist * 0.75) * 0.32 + wave);
        }

        const barH = Math.max(6, ratio * (height - 14));
        const x = i * (barWidth + barGap);
        const y = (height - barH) / 2;
        const r = Math.min(barWidth / 2, barH / 2);

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, r);
        ctx.fill();
      }

      if (isActive && !isPaused) {
        animId = requestAnimationFrame(drawFrame);
      }
    };

    drawFrame();

    const observer = new ResizeObserver(() => {
      resizeCanvas();
      if (!isActive || isPaused) {
        drawFrame();
      }
    });
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      if (animId) cancelAnimationFrame(animId);
    };
  }, [analyser, isActive, isPaused, isDark]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="waveform-canvas"
      aria-label="Audio level waveform"
      className="w-full h-[88px] block"
    />
  );
}
