import React, { useEffect, useRef, useState } from 'react';
import { Eraser, PenTool } from 'lucide-react';

interface SignaturePadProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  readOnly?: boolean;
}

export const SignaturePad: React.FC<SignaturePadProps> = ({ value, onChange, readOnly = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const hasStrokeRef = useRef(Boolean(value));
  const lastEmittedRef = useRef<string | null>(null);
  const [hasDrawn, setHasDrawn] = useState(Boolean(value));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (value && value === lastEmittedRef.current) {
      hasStrokeRef.current = true;
      setHasDrawn(true);
      return;
    }
    const width = 320;
    const height = 104;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.3;
    ctx.strokeStyle = '#182b49';

    if (value) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
      };
      img.src = value;
      hasStrokeRef.current = true;
      setHasDrawn(true);
    } else {
      hasStrokeRef.current = false;
      setHasDrawn(false);
    }
  }, [value]);

  const getLocalPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = 320 / Math.max(rect.width, 1);
    const scaleY = 104 / Math.max(rect.height, 1);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = getLocalPoint(e);
    drawingRef.current = true;
    hasStrokeRef.current = true;
    setHasDrawn(true);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.3;
    ctx.strokeStyle = '#182b49';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.01, y + 0.01);
    ctx.stroke();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || readOnly) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    e.preventDefault();
    const { x, y } = getLocalPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore if already released
    }
    if (hasStrokeRef.current) {
      const out = canvas.toDataURL('image/png');
      lastEmittedRef.current = out;
      onChange(out);
    }
  };

  const handleClear = () => {
    if (readOnly) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, 320, 104);
    }
    hasStrokeRef.current = false;
    lastEmittedRef.current = null;
    setHasDrawn(false);
    onChange(null);
  };

  return (
    <div className="signature-pad-wrap">
      <div className="signature-pad-top">
        <span className="signature-pad-hint">
          <PenTool size={12} />
          <span>{hasDrawn ? 'Signed with love ✓' : 'Draw signature with finger or mouse'}</span>
        </span>
        {!readOnly && hasDrawn && (
          <button
            type="button"
            className="signature-clear-btn"
            aria-label="Clear signature"
            onClick={handleClear}
          >
            <Eraser size={12} />
            <span>Clear</span>
          </button>
        )}
      </div>

      <div className={`signature-canvas-box ${readOnly ? 'is-readonly' : ''}`}>
        <canvas
          ref={canvasRef}
          className="signature-canvas"
          aria-label="Signature drawing pad"
          data-testid="signature-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
        />
        {!hasDrawn && (
          <span className="signature-baseline-label" aria-hidden="true">
            Sign here…
          </span>
        )}
      </div>
    </div>
  );
};
