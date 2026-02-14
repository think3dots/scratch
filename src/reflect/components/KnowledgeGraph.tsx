import { useEffect, useRef, useState } from "react";
import * as d3 from "d3";
import type { Entity, Relationship } from "../types";
import { XIcon } from "../../components/icons";

interface KnowledgeGraphProps {
  entities: Entity[];
  relationships: Relationship[];
  onClose: () => void;
}

const TYPE_COLORS: Record<string, string> = {
  person: "#3B82F6",
  place: "#10B981",
  organization: "#F59E0B",
  concept: "#8B5CF6",
};

interface SimNode extends d3.SimulationNodeDatum {
  id: string;
  name: string;
  type: string;
  connections: number;
}

interface SimLink extends d3.SimulationLinkDatum<SimNode> {
  weight: number;
}

export function KnowledgeGraph({
  entities,
  relationships,
  onClose,
}: KnowledgeGraphProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [filter, setFilter] = useState<string | null>(null);

  useEffect(() => {
    if (!svgRef.current || entities.length === 0) return;

    const svg = d3.select(svgRef.current);
    svg.selectAll("*").remove();

    const width = svgRef.current.clientWidth;
    const height = svgRef.current.clientHeight;

    // Filter entities
    const filteredEntities = filter
      ? entities.filter((e) => e.type === filter)
      : entities;
    const entityIds = new Set(filteredEntities.map((e) => e.id));

    const nodes: SimNode[] = filteredEntities.map((e) => ({
      id: e.id,
      name: e.name,
      type: e.type,
      connections: relationships.filter(
        (r) => r.sourceEntityId === e.id || r.targetEntityId === e.id,
      ).length,
    }));

    const links: SimLink[] = relationships
      .filter(
        (r) => entityIds.has(r.sourceEntityId) && entityIds.has(r.targetEntityId),
      )
      .map((r) => ({
        source: r.sourceEntityId,
        target: r.targetEntityId,
        weight: r.weight,
      }));

    const simulation = d3
      .forceSimulation<SimNode>(nodes)
      .force(
        "link",
        d3
          .forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance(80),
      )
      .force("charge", d3.forceManyBody().strength(-200))
      .force("center", d3.forceCenter(width / 2, height / 2));

    const g = svg.append("g");

    // Zoom
    svg.call(
      d3
        .zoom<SVGSVGElement, unknown>()
        .scaleExtent([0.2, 4])
        .on("zoom", (event) => g.attr("transform", event.transform)),
    );

    // Links
    const link = g
      .selectAll("line")
      .data(links)
      .join("line")
      .attr("stroke", "var(--color-border)")
      .attr("stroke-width", (d) => Math.max(1, d.weight * 3));

    // Nodes
    const node = g
      .selectAll<SVGCircleElement, SimNode>("circle")
      .data(nodes)
      .join("circle")
      .attr("r", (d) => Math.max(6, Math.min(16, 6 + d.connections * 2)))
      .attr("fill", (d) => TYPE_COLORS[d.type] || "#6B7280")
      .attr("stroke", "var(--color-bg)")
      .attr("stroke-width", 2)
      .attr("cursor", "pointer")
      .call(
        d3
          .drag<SVGCircleElement, SimNode>()
          .on("start", (event, d) => {
            if (!event.active) simulation.alphaTarget(0.3).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on("drag", (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on("end", (event, d) => {
            if (!event.active) simulation.alphaTarget(0);
            d.fx = null;
            d.fy = null;
          }),
      );

    // Labels
    const label = g
      .selectAll("text")
      .data(nodes)
      .join("text")
      .text((d) => d.name)
      .attr("font-size", 10)
      .attr("fill", "var(--color-text)")
      .attr("dx", 12)
      .attr("dy", 4);

    simulation.on("tick", () => {
      link
        .attr("x1", (d) => (d.source as SimNode).x!)
        .attr("y1", (d) => (d.source as SimNode).y!)
        .attr("x2", (d) => (d.target as SimNode).x!)
        .attr("y2", (d) => (d.target as SimNode).y!);

      node.attr("cx", (d) => d.x!).attr("cy", (d) => d.y!);
      label.attr("x", (d) => d.x!).attr("y", (d) => d.y!);
    });

    return () => {
      simulation.stop();
    };
  }, [entities, relationships, filter]);

  if (entities.length === 0) {
    return (
      <div className="fixed inset-0 z-50 bg-bg/90 flex items-center justify-center">
        <div className="text-center">
          <div className="text-text-muted mb-4">No entities to visualize</div>
          <button onClick={onClose} className="text-accent hover:underline text-sm">
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-bg flex flex-col">
      <div className="flex items-center justify-between px-4 py-2 border-b border-border">
        <div className="flex items-center gap-3">
          <span className="font-medium text-sm">Knowledge Graph</span>
          <div className="flex gap-1">
            {["person", "place", "organization", "concept"].map((type) => (
              <button
                key={type}
                onClick={() => setFilter(filter === type ? null : type)}
                className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors ${
                  filter === type
                    ? "border-current opacity-100"
                    : "border-border opacity-60 hover:opacity-100"
                }`}
                style={{ color: TYPE_COLORS[type] }}
              >
                {type}s
              </button>
            ))}
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded hover:bg-bg-muted text-text-muted"
        >
          <XIcon className="w-4 h-4" />
        </button>
      </div>
      <svg ref={svgRef} className="flex-1 w-full" />
    </div>
  );
}
