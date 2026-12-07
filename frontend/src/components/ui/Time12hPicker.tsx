import { Clock, X } from "lucide-react";
import { formatCurrentTime12h } from "@/features/serviceReports/serviceReportForm";
import { cn } from "@/lib/utils";

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

function splitTime(value: string): { hour: string; minute: string; meridiem: "AM" | "PM" } {
  const m = value.trim().toUpperCase().match(/^(0?[1-9]|1[0-2]):([0-5]\d)\s?(AM|PM)$/);
  if (!m) return { hour: "", minute: "", meridiem: "AM" };
  return { hour: String(parseInt(m[1], 10)).padStart(2, "0"), minute: m[2], meridiem: m[3] as "AM" | "PM" };
}

export function Time12hPicker({
  value,
  onChange,
  id,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  id?: string;
  disabled?: boolean;
}) {
  const { hour, minute, meridiem } = splitTime(value);
  const hasValue = !!hour && !!minute;

  const commit = (nextH: string, nextM: string, nextMer: "AM" | "PM") => {
    if (!nextH && !nextM) {
      onChange("");
      return;
    }
    onChange(`${nextH || "08"}:${nextM || "00"} ${nextMer}`);
  };

  return (
    <div
      id={id}
      className={cn(
        "flex items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5 shadow-[0_1px_0_rgba(15,23,42,.02)] transition",
        "focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15 hover:border-line-strong",
        disabled && "bg-sunken opacity-75",
      )}
    >
      <Clock className="h-4 w-4 shrink-0 text-faint" />

      <select
        aria-label="Hour"
        disabled={disabled}
        value={hour}
        onChange={(e) => commit(e.target.value, minute || "00", meridiem)}
        className="h-7 rounded-lg bg-transparent px-1 text-sm font-semibold tabular-nums text-ink focus:outline-none disabled:cursor-default"
      >
        <option value="">HH</option>
        {HOURS.map((h) => (
          <option key={h} value={h} className="bg-surface text-ink">{h}</option>
        ))}
      </select>

      <span className="font-bold text-faint">:</span>

      <select
        aria-label="Minute"
        disabled={disabled}
        value={minute}
        onChange={(e) => commit(hour || "08", e.target.value, meridiem)}
        className="h-7 rounded-lg bg-transparent px-1 text-sm font-semibold tabular-nums text-ink focus:outline-none disabled:cursor-default"
      >
        <option value="">MM</option>
        {MINUTES.map((m) => (
          <option key={m} value={m} className="bg-surface text-ink">{m}</option>
        ))}
      </select>

      {/* AM / PM toggle */}
      <div className="ml-1 inline-flex rounded-lg border border-line bg-sunken p-0.5" role="group" aria-label="AM or PM">
        {(["AM", "PM"] as const).map((mer) => {
          const active = hasValue && meridiem === mer;
          return (
            <button
              key={mer}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => commit(hour || "08", minute || "00", mer)}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors",
                active
                  ? "bg-accent text-accent-ink shadow-sm"
                  : "text-muted hover:text-ink",
              )}
            >
              {mer}
            </button>
          );
        })}
      </div>

      <div className="ml-auto flex items-center gap-1">
        {!disabled && (
          <button
            type="button"
            onClick={() => onChange(formatCurrentTime12h())}
            className="rounded-md px-2 py-1 text-[11px] font-semibold text-accent-strong transition hover:bg-accent-soft"
            title="Set to current time"
          >
            Now
          </button>
        )}
        {hasValue && !disabled && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="rounded-md p-1 text-faint transition hover:bg-surface-2 hover:text-ink"
            aria-label="Clear time"
            title="Clear"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
