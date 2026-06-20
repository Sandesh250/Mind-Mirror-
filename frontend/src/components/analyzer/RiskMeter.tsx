import { motion } from "framer-motion";
import { useEffect, useState } from "react";

export function RiskMeter({ score, severity }: { score: number; severity: string }) {
  const [value, setValue] = useState(0);

  useEffect(() => {
    const start = performance.now();
    const duration = 700;
    const from = value;
    const to = score;
    let raf: number;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(Math.round(from + (to - from) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [score]);

  const pct = Math.max(0, Math.min(100, value)) / 100;
  const dash = 2 * Math.PI * 58;

  const color =
    score >= 80 ? "var(--dds-danger)" :
    score >= 60 ? "var(--dds-warning)" :
    score >= 40 ? "var(--dds-accent)" :
                  "var(--dds-success)";

  return (
    <div className="relative w-[160px] h-[160px]">
      <svg width="160" height="160" viewBox="0 0 160 160">
        <circle cx="80" cy="80" r="58" fill="none" stroke="var(--dds-surface-3)" strokeWidth="10" />
        <motion.circle
          cx="80"
          cy="80"
          r="58"
          fill="none"
          stroke={color}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={dash}
          strokeDashoffset={dash * (1 - pct)}
          transform="rotate(-90 80 80)"
          transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="text-center">
          <div className="font-display font-semibold text-[40px] leading-none tracking-tighter text-ink-1 tabular">
            {value}
          </div>
          <div className="text-[11px] uppercase tracking-wider text-ink-3 mt-1">{severity}</div>
        </div>
      </div>
    </div>
  );
}
