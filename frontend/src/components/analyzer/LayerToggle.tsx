import { cx } from "@/lib/format";
import { Biohazard, EyeOff, GitBranch, Layers, Shield, type LucideIcon } from "lucide-react";

export type Layer = "attack" | "dead" | "dependency" | "privilege" | "data";

export const LAYERS: Array<{ id: Layer; label: string; desc: string; icon: LucideIcon }> = [
  { id: "attack", label: "Attack flow", desc: "Red thread — untrusted input to sink", icon: Biohazard },
  { id: "dead", label: "Dead code", desc: "Ghost nodes still wired to sensitive systems", icon: EyeOff },
  { id: "dependency", label: "Dependencies", desc: "Transitive CVEs that reach your code", icon: GitBranch },
  { id: "privilege", label: "Privilege", desc: "Role gaps traced through execution paths", icon: Shield },
  { id: "data", label: "Data sensitivity", desc: "PII · PCI-DSS · HIPAA touched", icon: Layers },
];

export function LayerToggle({ active, setActive }: { active: Set<Layer>; setActive: (a: Set<Layer>) => void }) {
  const toggle = (id: Layer) => {
    const next = new Set(active);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setActive(next);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {LAYERS.map((l) => {
        const Icon = l.icon;
        const on = active.has(l.id);
        return (
          <button
            key={l.id}
            type="button"
            onClick={() => toggle(l.id)}
            title={l.desc}
            className={cx(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-pill text-[12px] font-medium border transition-all duration-[160ms] ease-out-dds",
              on
                ? "bg-accent-soft text-amber-700 border-amber-200 shadow-xs"
                : "bg-surface text-ink-2 border-border hover:bg-surface-2"
            )}
          >
            <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
            {l.label}
          </button>
        );
      })}
    </div>
  );
}
