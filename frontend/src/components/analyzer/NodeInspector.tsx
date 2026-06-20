import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import type { GraphNode } from "@/lib/types";
import { Button } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { riskLevelTone, type Tone } from "@/lib/format";

export function NodeInspector({
  node,
  onClose,
}: {
  node: GraphNode | null;
  onClose: () => void;
}) {
  return (
    <AnimatePresence>
      {node && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-ink-1/20 backdrop-blur-[2px] z-40"
            onClick={onClose}
          />
          <motion.aside
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } }}
            exit={{ opacity: 0, x: 20, transition: { duration: 0.2 } }}
            className="fixed top-0 right-0 h-full w-full sm:max-w-[440px] z-50 bg-surface border-l border-border shadow-xl flex flex-col"
          >
            <div className="flex items-center gap-3 px-5 py-4 border-b border-border">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] tracking-wider uppercase text-ink-3 font-medium">
                  {node.kind}
                  {node.line ? ` · line ${node.line}` : ""}
                </div>
                <div className="text-[16px] font-semibold text-ink-1 truncate mt-0.5">{node.name}</div>
              </div>
              <Button variant="ghost" size="sm" className="px-2" onClick={onClose}>
                <X className="w-4 h-4" strokeWidth={1.75} />
              </Button>
            </div>
            <div className="px-5 py-4 overflow-y-auto scroll-tame flex-1">
              <div className="flex flex-wrap gap-2 mb-4">
                <Chip tone={riskLevelTone(node.risk)} dot>
                  {node.risk}
                </Chip>
                {node.layers.map((l) => (
                  <Chip key={l} tone="neutral" outline>
                    {l}
                  </Chip>
                ))}
              </div>
              <div className="text-[13px] leading-[1.6] text-ink-2 whitespace-pre-wrap">
                {node.detail || "No additional context."}
              </div>

              {node.data_sensitivity.length > 0 && (
                <div className="mt-5">
                  <div className="text-[11px] tracking-wider uppercase text-ink-3 font-medium mb-2">
                    Data at risk if exploited
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {node.data_sensitivity.map((d) => (
                      <Chip key={d} tone={toneKeyFor(d)} dot>
                        {d}
                      </Chip>
                    ))}
                  </div>
                </div>
              )}

              {node.line != null && (
                <div className="mt-6 text-[12px] text-ink-4 font-mono bg-surface-2 border border-border rounded-md px-3 py-2">
                  node.id = <span className="text-ink-2">{node.id}</span>
                </div>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function toneKeyFor(d: string): Tone {
  if (d === "Credentials") return "danger";
  if (d === "PCI-DSS" || d === "HIPAA") return "warning";
  if (d === "PII") return "amber";
  return "info";
}
