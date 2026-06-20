import { useCallback, useEffect, useMemo } from "react";
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  Position,
  useEdgesState,
  useNodesState,
} from "reactflow";
import type { Edge, Node, NodeProps } from "reactflow";

import type { FlowGraph as FlowGraphType, GraphNode } from "@/lib/types";
import { riskLevelTone, toneClasses } from "@/lib/format";
import type { Layer } from "./LayerToggle";

interface NodeData {
  name: string;
  detail: string;
  risk: string;
  kind: string;
  layers: string[];
  line?: number | null;
  dimmed: boolean;
  onInspect: (n: GraphNode) => void;
  raw: GraphNode;
}

function CustomNode({ data }: NodeProps<NodeData>) {
  const tone = riskLevelTone(data.risk);
  const t = toneClasses[tone];
  return (
    <div
      onClick={() => data.onInspect(data.raw)}
      className={`rounded-lg border px-3.5 py-2.5 text-left cursor-pointer min-w-[170px] max-w-[220px] shadow-sm transition-all duration-base ease-out-dds ${t.bg} ${t.ink} ${t.border}`}
      style={{ opacity: data.dimmed ? 0.28 : 1 }}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <div className="flex items-center gap-1.5 mb-0.5">
        <span className={`w-1.5 h-1.5 rounded-pill ${t.dot}`} />
        <span className="text-[10px] uppercase tracking-wider font-medium opacity-70">{data.kind}</span>
        {data.line && <span className="ml-auto font-mono text-[10px] opacity-60">L{data.line}</span>}
      </div>
      <div className="text-[13px] font-semibold text-ink-1 leading-tight truncate">{data.name}</div>
      <div className="text-[11px] text-ink-2 mt-0.5 line-clamp-2">{data.detail || " "}</div>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  );
}

const nodeTypes = { custom: CustomNode };

export function FlowGraph({
  graph,
  activeLayers,
  onInspect,
}: {
  graph: FlowGraphType;
  activeLayers: Set<Layer>;
  onInspect: (n: GraphNode) => void;
}) {
  const anyActive = activeLayers.size > 0;

  const laidOut = useMemo(() => layout(graph), [graph]);

  const nodeData = useMemo<Node<NodeData>[]>(() => {
    return laidOut.nodes.map((n) => ({
      id: n.id,
      type: "custom",
      position: n.position,
      draggable: true,
      data: {
        name: n.name,
        detail: n.detail,
        risk: n.risk,
        kind: n.kind,
        layers: n.layers,
        line: n.line,
        dimmed: anyActive && !n.layers.some((l) => activeLayers.has(l as Layer)),
        onInspect,
        raw: n,
      },
    }));
  }, [laidOut.nodes, activeLayers, anyActive, onInspect]);

  const edgeData = useMemo<Edge[]>(() => {
    return laidOut.edges.map((e) => {
      const active = !anyActive || activeLayers.has(e.layer as Layer);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        animated: e.tainted && active,
        label: e.label ?? undefined,
        labelStyle: { fill: "var(--dds-ink-3)", fontSize: 11, fontFamily: "Geist, sans-serif" },
        style: {
          stroke: e.tainted ? "var(--dds-danger)" : "var(--dds-border-strong)",
          strokeWidth: e.tainted ? 2 : 1.2,
          opacity: active ? 1 : 0.2,
          strokeDasharray: e.tainted ? "4 4" : undefined,
        },
      };
    });
  }, [laidOut.edges, activeLayers, anyActive]);

  const [nodes, setNodes, onNodesChange] = useNodesState(nodeData);
  const [edges, setEdges, onEdgesChange] = useEdgesState(edgeData);

  useEffect(() => {
    setNodes(nodeData);
    setEdges(edgeData);
  }, [nodeData, edgeData, setNodes, setEdges]);

  const onSelect = useCallback(() => {}, []);

  return (
    <div className="h-[460px] rounded-lg border border-border bg-canvas overflow-hidden">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={onSelect}
        fitView
        fitViewOptions={{ padding: 0.25 }}
        proOptions={{ hideAttribution: true }}
        minZoom={0.4}
        maxZoom={1.6}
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
            const tone = riskLevelTone((n.data as NodeData)?.risk ?? "safe");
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
  );
}

/** Column-based layout for nodes. */
function layout(graph: FlowGraphType) {
  const cols: Record<string, number> = {
    input: 0,
    function: 1,
    dependency: 1,
    dead: 1,
    sink: 2,
  };
  const xGap = 260;
  const yGap = 120;
  const colCounters: Record<number, number> = {};
  const positioned = graph.nodes.map((n) => {
    const col = cols[n.kind] ?? 1;
    const row = colCounters[col] ?? 0;
    colCounters[col] = row + 1;
    return {
      ...n,
      position: { x: col * xGap + 40, y: row * yGap + 40 },
    };
  });
  // Drop edges that reference a node id not in the graph; ReactFlow errors on
  // dangling source/target handles and silently omits the edge otherwise.
  const nodeIds = new Set(positioned.map((n) => n.id));
  const edges = graph.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
  return { nodes: positioned, edges };
}
