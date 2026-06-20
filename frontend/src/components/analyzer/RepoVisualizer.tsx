import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  Position,
  useEdgesState,
  useNodesState,
  useReactFlow,
  ReactFlowProvider,
} from "reactflow";
import type { Edge, Node, NodeProps, ReactFlowInstance } from "reactflow";
import { ExternalLink, FileCode2, Network, X } from "lucide-react";

import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { Button } from "@/components/ui/Button";
import { cx, toneClasses, type Tone } from "@/lib/format";
import type { RepoVisualization, VizNode } from "@/lib/github";

const SEVERITY_TO_TONE: Record<VizNode["severity"], Tone> = {
  critical: "danger",
  high: "warning",
  medium: "amber",
  low: "success",
  safe: "neutral",
};

const SEVERITY_LABEL: Record<VizNode["severity"], string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  safe: "Safe",
};

const SEVERITY_RANK: Record<VizNode["severity"], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  safe: 1,
};

const ALLOWED_SEVERITIES: ReadonlySet<VizNode["severity"]> = new Set([
  "critical",
  "high",
  "medium",
  "low",
  "safe",
]);

function coerceSeverity(s: string | null | undefined): VizNode["severity"] {
  if (s && (ALLOWED_SEVERITIES as Set<string>).has(s)) return s as VizNode["severity"];
  return "low";
}

interface NodeData {
  label: string;
  dir: string;
  lang: string;
  loc: number;
  riskScore: number;
  severity: VizNode["severity"];
  findings: number;
  exposedSecrets: boolean;
  onInspect: (id: string) => void;
}

function FileNode({ data, id }: NodeProps<NodeData>) {
  const tone = SEVERITY_TO_TONE[data.severity];
  const t = toneClasses[tone];
  return (
    <div
      onClick={() => data.onInspect(id)}
      className={cx(
        "rounded-lg border px-3 py-2 text-left cursor-pointer min-w-[170px] max-w-[220px] shadow-sm transition-all duration-base ease-out-dds hover:shadow-md hover:-translate-y-px",
        t.bg,
        t.ink,
        t.border
      )}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} style={{ opacity: 0 }} />
      <div className="flex items-center gap-1.5 mb-1">
        <span className={cx("w-1.5 h-1.5 rounded-pill", t.dot)} />
        <span className="text-[10px] uppercase tracking-wider font-medium opacity-70">
          {SEVERITY_LABEL[data.severity]}
        </span>
        {data.exposedSecrets && (
          <span className="ml-auto text-[9px] uppercase tracking-wider font-semibold bg-danger text-ink-inv rounded-pill px-1.5 py-[1px]">
            Secret
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-70" strokeWidth={1.75} />
        <div
          className="text-[12px] font-semibold text-ink-1 leading-tight truncate"
          title={data.label}
        >
          {data.label}
        </div>
      </div>
      <div className="text-[10px] text-ink-3 truncate mt-0.5 font-mono" title={data.dir}>
        {data.dir || "./"}
      </div>
      <div className="flex items-center gap-2 mt-1.5 text-[10px] text-ink-3 tabular">
        <span className="font-mono">{data.lang}</span>
        <span>·</span>
        <span>
          {data.loc} LOC
        </span>
        {data.findings > 0 && (
          <>
            <span>·</span>
            <span className="font-semibold text-ink-1">
              {data.findings} finding{data.findings === 1 ? "" : "s"}
            </span>
          </>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} isConnectable={false} style={{ opacity: 0 }} />
    </div>
  );
}

const nodeTypes = { file: FileNode };

function layoutNodes(viz: RepoVisualization): Record<string, { x: number; y: number }> {
  // Columnar layout grouped by directory, sorted by severity (worst first).
  const byDir: Record<string, VizNode[]> = {};
  for (const n of viz.nodes) {
    const key = n.dir || "<root>";
    (byDir[key] ||= []).push(n);
  }
  const dirKeys = Object.keys(byDir).sort((a, b) => {
    const severityOf = (k: string) =>
      Math.max(0, ...byDir[k].map((n) => SEVERITY_RANK[n.severity] ?? 0));
    const da = severityOf(a);
    const db = severityOf(b);
    if (db !== da) return db - da;
    return a.localeCompare(b);
  });

  const xGap = 260;
  const yGap = 96;
  const positions: Record<string, { x: number; y: number }> = {};
  dirKeys.forEach((dir, col) => {
    const files = byDir[dir]
      .slice()
      .sort(
        (a, b) =>
          (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) ||
          a.name.localeCompare(b.name)
      );
    files.forEach((f, row) => {
      positions[f.id] = { x: col * xGap + 40, y: row * yGap + 60 };
    });
  });
  return positions;
}

/** Edge colour reflects the worst endpoint. A critical source tainting a
 *  downstream importer should stand out even when the target is clean. */
function edgeStyle(sourceSev: VizNode["severity"], targetSev: VizNode["severity"]) {
  const worst = Math.max(SEVERITY_RANK[sourceSev] ?? 0, SEVERITY_RANK[targetSev] ?? 0);
  if (worst >= SEVERITY_RANK.critical) {
    return { stroke: "#d0342c", strokeWidth: 1.6, opacity: 0.9, dashed: true };
  }
  if (worst >= SEVERITY_RANK.high) {
    return { stroke: "#d4a017", strokeWidth: 1.4, opacity: 0.85, dashed: true };
  }
  if (worst >= SEVERITY_RANK.medium) {
    return { stroke: "#f67e0e", strokeWidth: 1.2, opacity: 0.75, dashed: false };
  }
  return { stroke: "var(--dds-border-strong)", strokeWidth: 1.1, opacity: 0.5, dashed: false };
}

function VisualizerInner({ viz }: { viz: RepoVisualization }) {
  const rf = useReactFlow();
  const [inspected, setInspected] = useState<string | null>(null);
  const inspectedCb = useCallback((id: string) => setInspected(id), []);

  const nodeById = useMemo(() => {
    const m: Record<string, VizNode> = {};
    for (const n of viz.nodes) m[n.id] = n;
    return m;
  }, [viz]);

  const positions = useMemo(() => layoutNodes(viz), [viz]);

  const nodeData = useMemo<Node<NodeData>[]>(
    () =>
      viz.nodes.map((n) => ({
        id: n.id,
        type: "file",
        position: positions[n.id] ?? { x: 40, y: 40 },
        draggable: true,
        data: {
          label: n.name,
          dir: n.dir,
          lang: n.lang,
          loc: n.loc,
          riskScore: n.risk_score,
          severity: coerceSeverity(n.severity),
          findings: n.findings.length,
          exposedSecrets: n.exposed_secrets,
          onInspect: inspectedCb,
        },
      })),
    [viz, positions, inspectedCb]
  );

  const edgeData = useMemo<Edge[]>(
    () =>
      viz.edges.map((e) => {
        const srcSev = coerceSeverity(nodeById[e.source]?.severity);
        const tgtSev = coerceSeverity(nodeById[e.target]?.severity);
        const s = edgeStyle(srcSev, tgtSev);
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          animated: s.dashed,
          style: {
            stroke: s.stroke,
            strokeWidth: s.strokeWidth,
            opacity: s.opacity,
            strokeDasharray: s.dashed ? "6 4" : undefined,
          },
        };
      }),
    [viz, nodeById]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(nodeData);
  const [edges, setEdges, onEdgesChange] = useEdgesState(edgeData);

  // Re-sync whenever viz changes AND refit the viewport so the user lands
  // on the new architecture centred, not zoomed into the last repo.
  const lastShaRef = useRef<string | null>(null);
  useEffect(() => {
    setNodes(nodeData);
    setEdges(edgeData);
    if (lastShaRef.current !== viz.sha) {
      lastShaRef.current = viz.sha;
      // Let React paint, then fit — fitView before paint is a no-op.
      requestAnimationFrame(() => {
        try {
          rf.fitView({ padding: 0.18, duration: 320 });
        } catch {
          /* ReactFlow not ready yet — harmless */
        }
      });
    }
  }, [nodeData, edgeData, setNodes, setEdges, rf, viz.sha]);

  const onClose = useCallback(() => setInspected(null), []);
  const inspectedNode = inspected ? nodeById[inspected] : null;

  const sourceUrl = (path: string) =>
    `https://github.com/${viz.repo}/blob/${viz.sha}/${path}`;

  return (
    <>
      <Card>
        <CardHeader
          icon={<Network className="w-4 h-4" strokeWidth={1.75} />}
          title={`Architecture map · ${viz.repo}`}
          subtitle={`${viz.branch} · ${viz.short_sha} · ${viz.scanned_files} of ${viz.total_files} files scanned${viz.truncated ? " (tree truncated)" : ""}`}
          right={
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              {(Object.entries(viz.summary) as [keyof typeof viz.summary, number][])
                .filter(([, count]) => count > 0)
                .map(([sev, count]) => (
                  <Chip key={sev} tone={SEVERITY_TO_TONE[sev as VizNode["severity"]]} dot>
                    {count} {SEVERITY_LABEL[sev as VizNode["severity"]]}
                  </Chip>
                ))}
            </div>
          }
        />
        <CardBody className="pt-1">
          <div className="text-[12px] text-ink-3 mb-3 leading-[1.55]">
            Every node is a code file in this repo, coloured by its risk severity.
            Edges are real import relations resolved against the scanned file set — red/amber
            when they touch a high-risk file. Click any node for its findings and fix hints.
            {viz.edges.length === 0 && viz.nodes.length > 0 && (
              <span className="block mt-1 text-ink-4">
                No import edges were resolved for this file set — either the repo uses
                cross-file patterns the heuristic doesn't recognise or the imports resolve
                outside the scanned window.
              </span>
            )}
          </div>
          <div className="h-[560px] rounded-lg border border-border bg-canvas overflow-hidden">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              fitView
              fitViewOptions={{ padding: 0.18 }}
              proOptions={{ hideAttribution: true }}
              minZoom={0.3}
              maxZoom={1.6}
              onInit={(instance: ReactFlowInstance) => {
                // keep a stable reference available even before effects run
                void instance;
              }}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={18}
                size={1}
                color="var(--dds-border)"
              />
              <Controls showInteractive={false} />
              <MiniMap
                pannable
                zoomable
                maskColor="rgba(20,18,12,0.06)"
                style={{
                  background: "var(--dds-surface)",
                  border: "1px solid var(--dds-border)",
                  borderRadius: 8,
                }}
                nodeColor={(n) => {
                  const data = n.data as NodeData | undefined;
                  const tone = SEVERITY_TO_TONE[coerceSeverity(data?.severity)];
                  return {
                    success: "#0f9d58",
                    amber: "#f67e0e",
                    warning: "#d4a017",
                    danger: "#d0342c",
                    info: "#2c6ed0",
                    neutral: "#a9a191",
                  }[tone];
                }}
              />
            </ReactFlow>
          </div>
        </CardBody>
      </Card>

      <AnimatePresence>
        {inspectedNode && (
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
              animate={{
                opacity: 1,
                x: 0,
                transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] },
              }}
              exit={{ opacity: 0, x: 20, transition: { duration: 0.2 } }}
              className="fixed top-0 right-0 h-full w-full sm:max-w-[480px] z-50 bg-surface border-l border-border shadow-xl flex flex-col"
              role="dialog"
              aria-label="File details"
            >
              <div className="flex items-start gap-3 px-5 py-4 border-b border-border">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[11px] tracking-wider uppercase text-ink-3 font-medium">
                    <span>{inspectedNode.lang}</span>
                    <span>·</span>
                    <span>{inspectedNode.loc} lines</span>
                    <Chip tone={SEVERITY_TO_TONE[coerceSeverity(inspectedNode.severity)]} dot>
                      {SEVERITY_LABEL[coerceSeverity(inspectedNode.severity)]}
                    </Chip>
                    {inspectedNode.exposed_secrets && (
                      <Chip tone="danger" dot>
                        Secret
                      </Chip>
                    )}
                  </div>
                  <div
                    className="text-[16px] font-semibold text-ink-1 truncate mt-0.5"
                    title={inspectedNode.name}
                  >
                    {inspectedNode.name}
                  </div>
                  <div
                    className="text-[12px] text-ink-3 font-mono truncate"
                    title={inspectedNode.path}
                  >
                    {inspectedNode.path}
                  </div>
                  <div className="text-[11px] text-ink-4 mt-1 tabular">
                    risk score · <span className="font-mono text-ink-2">{inspectedNode.risk_score}/100</span>
                  </div>
                </div>
                <Button variant="ghost" size="sm" className="px-2" onClick={onClose}>
                  <X className="w-4 h-4" strokeWidth={1.75} />
                </Button>
              </div>
              <div className="px-5 py-4 overflow-y-auto scroll-tame flex-1 flex flex-col gap-4">
                <div className="rounded-lg border border-border bg-surface-2 px-4 py-3 text-[13px] text-ink-2">
                  {inspectedNode.summary_line || "No risk signal detected."}
                </div>

                {inspectedNode.findings.length > 0 ? (
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-ink-3 font-medium mb-2">
                      Findings ({inspectedNode.findings.length})
                    </div>
                    <ul className="flex flex-col gap-2">
                      {inspectedNode.findings.map((f, i) => {
                        const sev = coerceSeverity(f.severity);
                        const tone = SEVERITY_TO_TONE[sev];
                        return (
                          <li
                            key={i}
                            className={cx(
                              "rounded-lg border p-3 flex flex-col gap-1",
                              toneClasses[tone].bg,
                              toneClasses[tone].border
                            )}
                          >
                            <div className="flex items-start gap-2">
                              <Chip tone={tone} dot>
                                {sev}
                              </Chip>
                              <div className="text-[13px] font-medium text-ink-1 flex-1">
                                {f.title}
                              </div>
                              {f.line != null && (
                                <span className="text-[11px] font-mono text-ink-3">
                                  line {f.line}
                                </span>
                              )}
                            </div>
                            {f.category && (
                              <div className="text-[11px] font-mono text-ink-4 pl-0.5">
                                category · {f.category}
                              </div>
                            )}
                            {f.fix_hint && (
                              <div className="text-[12px] text-ink-2 pl-0.5">{f.fix_hint}</div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : (
                  <div className="text-[13px] text-ink-3">
                    No known patterns matched. Nothing to fix here.
                  </div>
                )}

                <a
                  href={sourceUrl(inspectedNode.path)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12px] text-amber-700 hover:underline mt-1"
                >
                  Open file on GitHub
                  <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                </a>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}

export function RepoVisualizer({ viz }: { viz: RepoVisualization }) {
  // ReactFlowProvider scopes the hook store to this subtree, so swapping
  // repos doesn't leak viewport state into a different component instance.
  return (
    <ReactFlowProvider>
      <VisualizerInner viz={viz} />
    </ReactFlowProvider>
  );
}
