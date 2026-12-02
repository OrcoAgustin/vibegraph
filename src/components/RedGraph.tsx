"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type cytoscape from "cytoscape";
import type { Core, ElementDefinition, StylesheetJson } from "cytoscape";
import type { Graph, GraphNode } from "@/lib/graph";
import { ITEM_TYPES, TYPE_LABEL, type ItemType } from "@/lib/types";

export const TYPE_COLOR: Record<ItemType, string> = {
  pelicula: "#38bdf8",
  serie: "#34d399",
  anime: "#f472b6",
  musica: "#fbbf24",
  libro: "#a78bfa",
};

/** ¿Se ve este nodo con los clusters abiertos y los filtros actuales? (puro, testeado) */
export function isNodeVisible(
  node: Pick<GraphNode, "kind" | "clusters" | "itemType">,
  expanded: Set<string>,
  types: Set<ItemType>,
  showAll: boolean,
): boolean {
  if (node.kind === "tag") return true;
  if (node.itemType && !types.has(node.itemType)) return false;
  return showAll || node.clusters.some((c) => expanded.has(c));
}

const STYLE: StylesheetJson = [
  {
    selector: "node",
    style: {
      label: "data(label)",
      color: "#e5e5e5",
      "font-size": 9,
      "text-wrap": "ellipsis",
      "text-max-width": "90px",
      "text-valign": "bottom",
      "text-margin-y": 4,
      "min-zoomed-font-size": 7,
    },
  },
  {
    selector: "node[kind = 'tag']",
    style: {
      shape: "ellipse",
      width: "mapData(weight, 1, 20, 34, 90)",
      height: "mapData(weight, 1, 20, 34, 90)",
      "background-color": "#262626",
      "border-width": 1.5,
      "border-color": "#525252",
      "font-size": 11,
      "font-weight": "bold",
      "text-valign": "center",
      "text-margin-y": 0,
      "text-max-width": "120px",
      "text-wrap": "wrap",
    },
  },
  {
    selector: "node[kind = 'tag'].expanded",
    style: { "border-color": "#8b5cf6", "border-width": 3 },
  },
  {
    selector: "node[kind = 'like'], node[kind = 'rec']",
    style: {
      shape: "round-rectangle",
      width: 30,
      height: 42,
      "background-color": "data(color)",
      "background-fit": "cover",
      // "null" = no pedir CORS: así cargan pósters de CDNs que no mandan cabeceras CORS.
      "background-image-crossorigin": "null" as unknown as "anonymous",
      "border-width": 2,
      "border-color": "data(color)",
    },
  },
  { selector: "node[image]", style: { "background-image": "data(image)" } },
  {
    selector: "node[kind = 'rec']",
    style: { width: 36, height: 50, "border-width": 3, "border-color": "#8b5cf6", "border-style": "double" },
  },
  {
    selector: "edge",
    style: {
      width: 1,
      "line-color": "#404040",
      "curve-style": "bezier",
      opacity: 0.7,
    },
  },
  {
    selector: "edge[kind = 'path'], edge[kind = 'tag-rec']",
    style: {
      width: 1.5,
      "line-color": "#8b5cf6",
      "line-style": "dashed",
      "target-arrow-shape": "triangle",
      "target-arrow-color": "#8b5cf6",
      "arrow-scale": 0.7,
    },
  },
  {
    selector: "edge.highlight",
    style: {
      label: "data(label)",
      "font-size": 8,
      color: "#c4b5fd",
      "text-background-color": "#0a0a0a",
      "text-background-opacity": 0.8,
      "text-background-padding": "2px",
      width: 2.5,
      opacity: 1,
      "line-style": "solid",
    },
  },
  { selector: ".hidden", style: { display: "none" } },
  { selector: ".faded", style: { opacity: 0.12 } },
];

function toElements(graph: Graph): ElementDefinition[] {
  return [
    ...graph.nodes.map((n) => ({
      group: "nodes" as const,
      data: {
        id: n.id,
        kind: n.kind,
        label: n.label,
        weight: n.weight,
        color: n.itemType ? TYPE_COLOR[n.itemType] : "#525252",
        ...(n.image ? { image: n.image } : {}),
      },
    })),
    ...graph.edges.map((e) => ({
      group: "edges" as const,
      data: { id: e.id, source: e.source, target: e.target, kind: e.kind, label: e.label ?? "" },
    })),
  ];
}

let registered = false;

export function RedGraph({ graph, defaultShowAll = false }: { graph: Graph; defaultShowAll?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [types, setTypes] = useState<Set<ItemType>>(new Set(ITEM_TYPES));
  const [showAll, setShowAll] = useState(defaultShowAll);
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [ready, setReady] = useState(false);
  const firstLayout = useRef(true);

  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);

  // Crear el grafo una vez.
  useEffect(() => {
    let cy: Core | null = null;
    let cancelled = false;
    Promise.all([import("cytoscape"), import("cytoscape-fcose")]).then(([{ default: cytoscape }, { default: fcose }]) => {
      if (cancelled || !container.current) return;
      if (!registered) {
        cytoscape.use(fcose);
        registered = true;
      }
      cy = cytoscape({
        container: container.current,
        elements: toElements(graph),
        style: STYLE,
        minZoom: 0.2,
        maxZoom: 3,
        wheelSensitivity: 0.3,
      });
      cyRef.current = cy;
      setReady(true);

      cy.on("tap", "node[kind = 'tag']", (evt) => {
        const tag = evt.target.data("label") as string;
        setExpanded((prev) => {
          const next = new Set(prev);
          if (next.has(tag)) next.delete(tag);
          else next.add(tag);
          return next;
        });
      });
      cy.on("tap", "node[kind = 'like'], node[kind = 'rec']", (evt) => {
        setSelected(byId.get(evt.target.id()) ?? null);
      });
      cy.on("tap", (evt) => {
        if (evt.target === cy) setSelected(null);
      });
    });
    return () => {
      cancelled = true;
      cy?.destroy();
      cyRef.current = null;
      setReady(false);
    };
  }, [graph, byId]);

  // Mostrar/ocultar según clusters abiertos y filtros, y reacomodar.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !ready) return;
    cy.batch(() => {
      cy.nodes().forEach((el) => {
        const n = byId.get(el.id());
        if (!n) return;
        el.toggleClass("hidden", !isNodeVisible(n, expanded, types, showAll));
        if (n.kind === "tag") el.toggleClass("expanded", expanded.has(n.label));
      });
    });
    cy.elements(":visible")
      .layout({
        name: "fcose",
        quality: "proof",
        animate: true,
        animationDuration: 400,
        randomize: firstLayout.current,
        fit: true,
        padding: 30,
        nodeDimensionsIncludeLabels: true,
        nodeSeparation: 60,
        idealEdgeLength: 70,
        nodeRepulsion: 6000,
        packComponents: true,
      } as cytoscape.LayoutOptions)
      .run();
    firstLayout.current = false;
  }, [expanded, types, showAll, byId, ready]);

  // Resaltar el camino del nodo seleccionado.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.elements().removeClass("faded highlight");
      if (!selected) return;
      const node = cy.getElementById(selected.id);
      const hood = selected.kind === "rec" ? node.incomers().add(node) : node.closedNeighborhood();
      cy.elements().not(hood).addClass("faded");
      hood.edges().addClass("highlight");
    });
  }, [selected]);

  const toggleType = (t: ItemType) =>
    setTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t) && next.size > 1) next.delete(t);
      else next.add(t);
      return next;
    });

  const pathTo = selected?.kind === "rec" ? graph.edges.filter((e) => e.target === selected.id) : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        {ITEM_TYPES.map((t) => (
          <button
            key={t}
            onClick={() => toggleType(t)}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1 ${
              types.has(t) ? "bg-neutral-800 text-neutral-100" : "bg-neutral-900 text-neutral-600"
            }`}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: TYPE_COLOR[t] }} />
            {TYPE_LABEL[t]}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-neutral-800" />
        <button
          onClick={() => setShowAll((s) => !s)}
          className={`rounded-full px-3 py-1 ${showAll ? "bg-violet-600" : "bg-neutral-800 text-neutral-300"}`}
        >
          {showAll ? "Ver solo clusters" : "Abrir todo"}
        </button>
        {expanded.size > 0 && !showAll && (
          <button onClick={() => setExpanded(new Set())} className="px-2 text-neutral-500 hover:text-white">
            Cerrar clusters
          </button>
        )}
      </div>

      <div className="relative">
        <div
          ref={container}
          data-testid="red-canvas"
          className="h-[600px] w-full rounded-xl border border-neutral-800 bg-neutral-950"
        />
        {selected && (
          <div className="absolute right-3 top-3 w-72 rounded-lg border border-neutral-800 bg-neutral-900/95 p-3 text-sm shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{selected.label}</p>
                <p className="text-xs text-neutral-400">
                  {selected.itemType && TYPE_LABEL[selected.itemType]}
                  {selected.kind === "rec" ? " · recomendación" : ` · ${selected.weight}/5`}
                </p>
              </div>
              <button onClick={() => setSelected(null)} className="text-neutral-500 hover:text-white">
                ✕
              </button>
            </div>
            {selected.kind === "rec" && <p className="mt-2">{selected.detail}</p>}
            {pathTo.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-neutral-300">
                {pathTo.map((e) => (
                  <li key={e.id}>
                    <span className="text-neutral-100">{byId.get(e.source)?.label}</span>
                    {e.label ? <span className="text-violet-300"> → {e.label}</span> : null}
                  </li>
                ))}
              </ul>
            )}
            {selected.kind === "like" && selected.detail && (
              <p className="mt-1 text-xs text-neutral-400">{selected.detail}</p>
            )}
          </div>
        )}
      </div>
      <p className="text-xs text-neutral-500">
        Tocá un rasgo para abrirlo. Tocá una recomendación (borde violeta) para ver de dónde sale. Rueda o pellizco
        para hacer zoom.
      </p>
    </div>
  );
}
