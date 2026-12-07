import { Eraser, PenTool, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

/**
 * E-signature capture widget supporting smooth pointer drawing (mouse, touch, stylus)
 * or uploading a PNG/JPEG/WebP signature image. Exports a compact PNG data URL.
 */
export function SignaturePad({
  value,
  onChange,
  disabled,
}: {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
}) {
  const [mode, setMode] = useState<"draw" | "upload">("draw");
  const [editing, setEditing] = useState(!value);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const drawing = useRef(false);
  const lastPt = useRef<{ x: number; y: number } | null>(null);
  const [hasStroke, setHasStroke] = useState(false);

  // If an existing signature is cleared externally, show the pad.
  useEffect(() => {
    if (!value) setEditing(true);
  }, [value]);

  const setupCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.round(rect.width));
    const h = Math.max(128, Math.round(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(dpr, dpr);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 2.2;
      }
    }
  };

  useEffect(() => {
    if (editing && mode === "draw") {
      const id = requestAnimationFrame(setupCanvas);
      return () => cancelAnimationFrame(id);
    }
  }, [editing, mode]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    setupCanvas();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const pt = point(e);
    lastPt.current = pt;
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasStroke(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || disabled) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx || !lastPt.current) return;
    const pt = point(e);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(lastPt.current.x, lastPt.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPt.current = pt;
  };

  const finishStroke = () => {
    if (!drawing.current) return;
    drawing.current = false;
    lastPt.current = null;
    const canvas = canvasRef.current;
    if (canvas) {
      onChange(canvas.toDataURL("image/png"));
    }
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasStroke(false);
    onChange(null);
  };

  const handleUpload = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      toast.error("Please upload a PNG, JPEG, or WebP signature image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Image is too large (max 2 MB).");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Resize smoothly onto a compact canvas so the stored base64 stays crisp & small
        const maxW = 560;
        const maxH = 180;
        const scale = Math.min(1, maxW / img.width, maxH / img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const url = c.toDataURL("image/png");
        if (url.length > 480_000) {
          toast.error("Compressed signature is still too large. Please use a simpler PNG.");
          return;
        }
        onChange(url);
        setEditing(false);
      };
      img.onerror = () => toast.error("Could not read that image.");
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  if (value && !editing) {
    return (
      <div className="rounded-xl border border-line bg-surface p-3">
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-4 py-3">
          <img src={value} alt="Approver e-signature" className="max-h-24 max-w-full object-contain" />
        </div>
        {!disabled && (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ok">E-signature attached</span>
            <div className="flex gap-1.5">
              <Button size="sm" variant="secondary" icon={<PenTool className="h-3.5 w-3.5" />}
                onClick={() => { setEditing(true); setHasStroke(false); }}>
                Redraw / Replace
              </Button>
              <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-soft" icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => { onChange(null); setHasStroke(false); setEditing(true); }}>
                Remove
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-line bg-sunken p-0.5 text-xs font-semibold">
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode("draw")}
            className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition",
              mode === "draw" ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
          >
            <PenTool className="h-3.5 w-3.5" /> Draw
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode("upload")}
            className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition",
              mode === "upload" ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
          >
            <Upload className="h-3.5 w-3.5" /> Upload image
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {mode === "draw" && (hasStroke || value) && !disabled && (
            <Button size="sm" variant="ghost" icon={<Eraser className="h-3.5 w-3.5" />} onClick={clearCanvas}>
              Clear
            </Button>
          )}
          {value && !disabled && (
            <Button size="sm" variant="secondary" onClick={() => setEditing(false)}>Done</Button>
          )}
        </div>
      </div>

      {mode === "draw" ? (
        <div className="relative overflow-hidden rounded-lg border border-slate-300 bg-white">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            className={cn("block h-32 w-full touch-none", disabled ? "cursor-default" : "cursor-crosshair")}
          />
          {!hasStroke && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-slate-400">
              <span className="text-xs font-medium">Sign inside this box using mouse, touch, or stylus</span>
              <span className="mt-5 w-2/3 border-b border-dashed border-slate-300" />
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line-strong bg-surface-2 px-4 py-6 text-center">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => { handleUpload(e.target.files?.[0]); e.target.value = ""; }}
          />
          <Upload className="h-6 w-6 text-muted" />
          <p className="mt-2 text-xs text-muted">Upload a transparent PNG or clean photo of the approver's signature</p>
          <Button size="sm" variant="secondary" className="mt-3" disabled={disabled} onClick={() => fileRef.current?.click()}>
            Choose image…
          </Button>
        </div>
      )}
    </div>
  );
}
