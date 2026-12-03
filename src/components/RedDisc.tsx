"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { forceCollide, forceSimulation, forceX, forceY, type Simulation } from "d3-force";
import type { Graph } from "@/lib/graph";
import {
  clampToBand,
  discLayout,
  discRings,
  filterGraph,
  litNodes,
  ringBand,
  TYPE_PLURAL,
  type DiscKind,
  type DiscNode,
} from "@/lib/disc";
import { ITEM_TYPES, TYPE_LABEL, type ItemType } from "@/lib/types";

export const TYPE_COLOR: Record<ItemType, string> = {
  pelicula: "#38bdf8",
  serie: "#34d399",
  anime: "#f472b6",
  musica: "#fbbf24",
  libro: "#a78bfa",
};

// El mundo está centrado en (0, 0) y crece con lo que abrís; la cámara (zoom + paneo) decide qué se ve.
// SIZE es el tamaño del visor en unidades del viewBox.
const SIZE = 800;
const R_ME = 42;
const K_MIN = 0.2;
/** Hasta dónde llegan los surcos: más lejos de lo que se puede ver con el zoom mínimo, así el disco no tiene borde. */
const R_INF = 9500;

const K_MAX = 4;
/** Por debajo de este zoom se esconden los nombres de las obras para que no sea una sopa de letras. */
const K_LABELS = 0.55;

const DISC = "#111113";
const RIM = "#3f3f46";
const GROOVE = "#1b1b1f";
const GUIDE = "#2a2a30";
const VIOLET = "#8b5cf6";
const MUTED = "#52525b";

const nodeRadius = (n: DiscNode) =>
  n.kind === "type"
    ? 28 + Math.min(n.node.weight, 40) * 0.3
    : n.kind === "tag"
      ? 14 + Math.min(n.node.weight, 8) * 2.2
      : n.kind === "rec"
        ? 23
        : n.kind === "more"
          ? 16
          : 20;

const polar = (r: number, deg: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [r * Math.cos(a), r * Math.sin(a)];
};

/** Copia del set sin ese valor. */
const without = <T,>(set: Set<T>, v: T) => {
  const next = new Set(set);
  next.delete(v);
  return next;
};

const shortLabel = (s: string, n = 16) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

type SimNode = {
  id: string;
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
  tx: number;
  ty: number;
  r: number;
  /** Radios entre los que puede flotar (su anillo). */
  band: [number, number];
};

/** `me`: nombre de usuario para el centro del disco. */
export function RedDisc({ graph, me }: { graph: Graph; me?: string }) {
  const uid = useId().replace(/:/g, "");
  const [types, setTypes] = useState<Set<ItemType>>(new Set(ITEM_TYPES));
  const [openTypes, setOpenTypes] = useState<Set<ItemType>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);

  const layout = useMemo(
    () => discLayout(filterGraph(graph, types), { openTypes, open, showAll }),
    [graph, types, openTypes, open, showAll],
  );
  const rings = useMemo(() => discRings(layout), [layout]);

  // Posiciones de la física: persisten entre layouts para que lo que ya estaba no salte.
  const simNodes = useRef(new Map<string, SimNode>());
  const nodes = useMemo(() => {
    const prev = simNodes.current;
    const next = new Map<string, SimNode>();
    const parentOf = (n: DiscNode): SimNode | undefined => {
      if (n.kind === "like" || n.kind === "more" || n.kind === "tag") {
        const l = layout.links.find((x) => x.source === n.id && (x.kind === "like-tag" || x.kind === "tag-type"));
        return l ? (next.get(l.target) ?? prev.get(l.target)) : undefined;
      }
      if (n.kind === "rec") {
        const l = layout.links.find((x) => x.target === n.id);
        return l ? (next.get(l.source) ?? prev.get(l.source)) : undefined;
      }
    };
    for (const n of layout.nodes) {
      const [tx, ty] = polar(rings[n.kind], n.angle);
      const old = prev.get(n.id);
      const from = old ?? parentOf(n);
      const band = ringBand(rings, n.kind);
      // Lo nuevo nace donde está su "padre", pero ya sobre su propio anillo: se ve crecer hacia afuera.
      const [sx, sy] = clampToBand(from?.x ?? tx, from?.y ?? ty, band);
      const sn: SimNode = old ?? { id: n.id, x: sx, y: sy, tx, ty, r: nodeRadius(n), band };
      sn.band = band;
      sn.tx = tx;
      sn.ty = ty;
      sn.r = nodeRadius(n);
      next.set(n.id, sn);
    }
    simNodes.current = next;
    return next;
  }, [layout, rings]);

  const svgRef = useRef<SVGSVGElement>(null);
  const nodeEls = useRef(new Map<string, SVGGElement>());
  const linkEls = useRef(new Map<string, SVGPathElement>());
  const simRef = useRef<Simulation<SimNode, undefined> | null>(null);

  const linkPath = (s: SimNode, t: SimNode, straight: boolean) => {
    if (straight) return `M${s.x.toFixed(1)} ${s.y.toFixed(1)}L${t.x.toFixed(1)} ${t.y.toFixed(1)}`;
    // Los caminos se curvan hacia el centro: se leen como "pasan por vos".
    const mx = (s.x + t.x) / 2;
    const my = (s.y + t.y) / 2;
    const k = 0.35;
    return `M${s.x.toFixed(1)} ${s.y.toFixed(1)}Q${(mx * (1 - k)).toFixed(1)} ${(my * (1 - k)).toFixed(1)} ${t.x.toFixed(1)} ${t.y.toFixed(1)}`;
  };

  const linksRef = useRef(layout.links);
  linksRef.current = layout.links;

  /** La física acomoda, pero cada nodo se queda en su anillo (la jerarquía no se rompe). */
  const keepInBands = () => {
    for (const n of simNodes.current.values()) {
      if (n.fx != null) continue;
      [n.x, n.y] = clampToBand(n.x, n.y, n.band);
    }
  };

  const paint = () => {
    for (const [id, el] of nodeEls.current) {
      const n = simNodes.current.get(id);
      if (n) el.setAttribute("transform", `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
    }
    for (const l of linksRef.current) {
      const el = linkEls.current.get(l.id);
      const s = simNodes.current.get(l.source);
      const t = simNodes.current.get(l.target);
      if (el && s && t) el.setAttribute("d", linkPath(s, t, l.kind === "like-tag" || l.kind === "tag-type"));
    }
  };

  useEffect(() => {
    const list = [...nodes.values()];
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let sim = simRef.current;
    if (!sim) {
      sim = forceSimulation<SimNode>().alphaDecay(0.03).velocityDecay(0.4).on("tick", () => {
        keepInBands();
        paint();
      });
      simRef.current = sim;
    }
    sim
      .nodes(list)
      .force("x", forceX<SimNode>((d) => d.tx).strength(0.12))
      .force("y", forceY<SimNode>((d) => d.ty).strength(0.12))
      .force("collide", forceCollide<SimNode>((d) => d.r + (d.r > 26 ? 6 : 14)).strength(0.8));
    if (reduced) {
      sim.stop();
      for (let i = 0; i < 200; i++) {
        sim.tick();
        keepInBands();
      }
      paint();
    } else {
      sim.alpha(0.9).restart();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  useEffect(() => () => void simRef.current?.stop(), []);

  // --- Cámara: zoom y paneo sobre un mundo sin bordes -------------------------------------
  const worldRef = useRef<SVGGElement>(null);
  const edgeRef = useRef(rings.edge);
  edgeRef.current = rings.edge;
  const cam = useRef({ k: 1, x: SIZE / 2, y: SIZE / 2 });
  /** Si la persona ya movió la cámara, no se la re-encuadra sola cuando cambia el disco. */
  const userMoved = useRef(false);
  const tween = useRef(0);

  const applyCamera = () => {
    // Lejos, el centro no sale del visor; cerca, se puede ir hasta el anillo de afuera.
    // Así la red nunca se pierde de vista y nunca se llega al final de los surcos.
    const reach = Math.max(0, edgeRef.current * cam.current.k - SIZE * 0.4);
    const clamp = (v: number) => Math.min(SIZE + reach, Math.max(-reach, v));
    cam.current = { ...cam.current, x: clamp(cam.current.x), y: clamp(cam.current.y) };
    const { k, x, y } = cam.current;
    worldRef.current?.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${k.toFixed(4)})`);
    svgRef.current?.classList.toggle("zoom-far", k < K_LABELS);
  };

  const fitCamera = (edge: number) => ({ k: Math.min(1.4, (SIZE / 2 - 12) / edge), x: SIZE / 2, y: SIZE / 2 });

  const moveCamera = (to: { k: number; x: number; y: number }, animate = true) => {
    cancelAnimationFrame(tween.current);
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduced || typeof requestAnimationFrame !== "function") {
      cam.current = to;
      applyCamera();
      return;
    }
    const from = { ...cam.current };
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 450);
      const e = 1 - Math.pow(1 - p, 3);
      cam.current = { k: from.k + (to.k - from.k) * e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
      applyCamera();
      if (p < 1) tween.current = requestAnimationFrame(step);
    };
    tween.current = requestAnimationFrame(step);
  };

  // Al abrir o cerrar rasgos el disco cambia de tamaño: se re-encuadra, salvo que hayas movido la cámara.
  const firstFit = useRef(true);
  useEffect(() => {
    if (firstFit.current) {
      firstFit.current = false;
      moveCamera(fitCamera(rings.edge), false);
    } else if (!userMoved.current) {
      moveCamera(fitCamera(rings.edge));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rings.edge]);

  const recenter = () => {
    userMoved.current = false;
    moveCamera(fitCamera(rings.edge));
  };

  /** Zoom manteniendo fijo el punto (px, py) del visor: lo que está bajo el cursor no se mueve. */
  const zoomAt = (px: number, py: number, factor: number, animate = false) => {
    const { k, x, y } = cam.current;
    const nk = Math.min(K_MAX, Math.max(K_MIN, k * factor));
    const f = nk / k;
    userMoved.current = true;
    moveCamera({ k: nk, x: px - (px - x) * f, y: py - (py - y) * f }, animate);
  };

  /** Coordenadas del visor (viewBox) para un punto de pantalla. */
  const toView = (clientX: number, clientY: number) => {
    const m = svgRef.current?.getScreenCTM?.();
    if (!m) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  /** Coordenadas del mundo (donde viven los nodos) para un punto de pantalla. */
  const toSvg = (clientX: number, clientY: number) => {
    const v = toView(clientX, clientY);
    if (!v) return null;
    const { k, x, y } = cam.current;
    return { x: (v.x - x) / k, y: (v.y - y) / k };
  };

  // Rueda: zoom hacia el cursor (listener no pasivo para que no scrollee la página).
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = toView(e.clientX, e.clientY) ?? { x: SIZE / 2, y: SIZE / 2 };
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(v.x, v.y, Math.exp(-delta * 0.0015));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fondo: un dedo (o el mouse) arrastra el mundo; dos dedos hacen pinch. Un toque sin mover deselecciona.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; dist?: number; mid?: { x: number; y: number } } | null>(null);
  const bgHandlers = {
    onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cancelAnimationFrame(tween.current);
      const pts = [...pointers.current.values()];
      gesture.current = {
        moved: gesture.current?.moved ?? false,
        ...(pts.length === 2 && { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) }),
      };
    },
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => {
      const prev = pointers.current.get(e.pointerId);
      const g = gesture.current;
      if (!prev || !g) return;
      const next = { x: e.clientX, y: e.clientY };
      const pts = [...pointers.current.values()];
      if (pts.length === 1) {
        if (!g.moved && Math.hypot(next.x - prev.x, next.y - prev.y) < 3) return;
        const a = toView(prev.x, prev.y);
        const b = toView(next.x, next.y);
        if (a && b) {
          g.moved = true;
          userMoved.current = true;
          cam.current = { ...cam.current, x: cam.current.x + b.x - a.x, y: cam.current.y + b.y - a.y };
          applyCamera();
        }
      } else if (pts.length === 2 && g.dist) {
        pointers.current.set(e.pointerId, next);
        const [p, q] = [...pointers.current.values()];
        const dist = Math.hypot(p.x - q.x, p.y - q.y);
        const mid = toView((p.x + q.x) / 2, (p.y + q.y) / 2);
        if (mid && dist > 0) {
          g.moved = true;
          zoomAt(mid.x, mid.y, dist / g.dist);
          g.dist = dist;
        }
        return;
      }
      pointers.current.set(e.pointerId, next);
    },
    onPointerUp: (e: React.PointerEvent<SVGSVGElement>) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size > 0) {
        // Queda un dedo: sigue como paneo, sin el pinch.
        if (gesture.current) gesture.current.dist = undefined;
        return;
      }
      if (gesture.current && !gesture.current.moved) setSelected(null);
      gesture.current = null;
    },
    onPointerCancel: (e: React.PointerEvent<SVGSVGElement>) => {
      pointers.current.delete(e.pointerId);
      if (pointers.current.size === 0) gesture.current = null;
    },
  };

  // Arrastrar un nodo lo deja flotar donde lo soltás hasta que la física lo vuelve a acomodar.
  const drag = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);

  const tap = (n: DiscNode) => {
    if (n.kind === "more") {
      setShowAll((prev) => new Set(prev).add(n.tag!));
      return;
    }
    // Tipos y rasgos se abren con un toque; tocarlos de nuevo (ya seleccionados) los cierra.
    if (n.kind === "type") {
      const t = n.node.itemType!;
      if (openTypes.has(t) && selected === n.id) {
        setOpenTypes((prev) => without(prev, t));
        // Al cerrar un tipo se cierran también sus rasgos.
        setOpen((prev) => new Set([...prev].filter((id) => !id.startsWith(`tag:${t}:`))));
        setSelected(null);
      } else {
        setOpenTypes((prev) => new Set(prev).add(t));
        setSelected(n.id);
      }
      return;
    }
    if (n.kind === "tag") {
      if (open.has(n.id) && selected === n.id) {
        setOpen((prev) => without(prev, n.id));
        setSelected(null);
      } else {
        setOpen((prev) => new Set(prev).add(n.id));
        setSelected(n.id);
      }
      return;
    }
    setSelected((s) => (s === n.id ? null : n.id));
  };

  const nodeHandlers = (n: DiscNode) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.stopPropagation();
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      drag.current = { id: n.id, x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== n.id) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
      const p = toSvg(e.clientX, e.clientY);
      const sn = simNodes.current.get(n.id);
      if (!p || !sn) return;
      if (!d.moved) simRef.current?.alphaTarget(0.25).restart();
      d.moved = true;
      // Arrastrando, el nodo se desliza por su anillo: no puede salirse de su lugar en la jerarquía.
      // Justo sobre el centro no hay ángulo: se queda donde estaba.
      if (Math.hypot(p.x, p.y) < 8) return;
      [sn.fx, sn.fy] = clampToBand(p.x, p.y, sn.band);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.stopPropagation();
      const d = drag.current;
      drag.current = null;
      const sn = simNodes.current.get(n.id);
      if (sn) {
        sn.fx = null;
        sn.fy = null;
      }
      if (d?.moved) simRef.current?.alphaTarget(0);
      else tap(n);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        tap(n);
      }
    },
  });

  const toggleType = (t: ItemType) => {
    setSelected(null);
    setTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t) && next.size > 1) next.delete(t);
      else next.add(t);
      return next;
    });
  };

  const reset = () => {
    setOpenTypes(new Set());
    setOpen(new Set());
    setShowAll(new Set());
    setSelected(null);
  };

  const lit = selected && layout.nodes.some((n) => n.id === selected) ? litNodes(layout, selected) : null;
  const sel = lit ? layout.nodes.find((n) => n.id === selected)! : null;
  const label = (id: string) => layout.nodes.find((n) => n.id === id)?.node.label ?? "";

  const startPos = (id: string) => {
    const n = nodes.get(id);
    return n ? `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})` : undefined;
  };
  const startPath = (s: string, t: string, straight: boolean) => {
    const a = nodes.get(s);
    const b = nodes.get(t);
    return a && b ? linkPath(a, b, straight) : undefined;
  };

  const clip = `disc-clip-${uid}`;
  const order: DiscKind[] = ["type", "tag", "like", "more", "rec"];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        {ITEM_TYPES.map((t) => (
          <button
            key={t}
            onClick={() => toggleType(t)}
            aria-pressed={types.has(t)}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1 ${
              types.has(t) ? "bg-neutral-800 text-neutral-100" : "bg-neutral-900 text-neutral-600"
            }`}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: TYPE_COLOR[t] }} />
            {TYPE_LABEL[t]}
          </button>
        ))}
        <span className="flex-1" />
        <button
          onClick={reset}
          disabled={openTypes.size === 0 && open.size === 0 && !selected}
          className="rounded-full bg-neutral-800 px-3 py-1 hover:bg-neutral-700 disabled:opacity-40"
        >
          Cerrar todo
        </button>
      </div>

      <div className="relative">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="group"
          aria-label="Tu red de gustos como un disco que se abre hacia afuera. Rueda o pellizco para hacer zoom, arrastrá el fondo para moverte."
          className="aspect-square w-full cursor-grab touch-none select-none rounded-xl border border-neutral-800 active:cursor-grabbing"
          style={{ background: DISC }}
          {...bgHandlers}
        >
          <defs>
            <clipPath id={clip} clipPathUnits="objectBoundingBox">
              <circle cx={0.5} cy={0.5} r={0.5} />
            </clipPath>
          </defs>

          <g ref={worldRef}>
        {/* El disco no tiene borde: los surcos siguen hasta más allá de lo que se ve, en cualquier zoom. */}
        <g data-testid="grooves">
          {Array.from({ length: Math.floor((R_INF - 120) / 30) }, (_, i) => (
            <circle key={i} r={120 + i * 30} fill="none" stroke={GROOVE} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
        </g>
        {[rings.tag, rings.like, rings.rec].map((r, i) => (
          <circle key={i} r={r} fill="none" stroke={GUIDE} strokeWidth={1} strokeDasharray="2 7" />
        ))}

        {/* Caminos */}
        <g>
          {layout.links.map((l) => {
            const on = !!lit && lit.has(l.source) && lit.has(l.target);
            const isPath = l.kind === "path" || l.kind === "tag-rec";
            return (
              <path
                key={l.id}
                ref={(el) => {
                  if (el) linkEls.current.set(l.id, el);
                  else linkEls.current.delete(l.id);
                }}
                data-testid={`edge-${l.source}->${l.target}`}
                d={startPath(l.source, l.target, !isPath)}
                fill="none"
                stroke={isPath ? VIOLET : MUTED}
                strokeWidth={on ? 2.5 : isPath ? 1.3 : 1}
                strokeDasharray={isPath && !on ? "5 5" : undefined}
                strokeLinecap="round"
                opacity={lit ? (on ? 1 : 0.06) : isPath ? 0.6 : 0.45}
              />
            );
          })}
        </g>

        {/* Vos, en el centro */}
        <g data-testid="me">
          <title>{me ? `@${me}` : "Vos"}</title>
          <circle r={R_ME + 14} fill="#18181b" stroke={RIM} strokeWidth={1} />
          <circle r={R_ME} fill="#0a0a0a" stroke={VIOLET} strokeWidth={1.5} />
          {me ? (
            <>
              <text y={-3} textAnchor="middle" fontSize={me.length > 9 ? 12 : 14} fontWeight={600} fill="#e4e4e7">
                @{shortLabel(me, 12)}
              </text>
              <text y={13} textAnchor="middle" fontSize={10} fill="#a1a1aa">
                vos
              </text>
            </>
          ) : (
            <text y={5} textAnchor="middle" fontSize={15} fontWeight={600} fill="#e4e4e7">
              vos
            </text>
          )}
        </g>

        {/* Nodos */}
        {order.flatMap((kind) =>
          layout.nodes
            .filter((n) => n.kind === kind)
            .map((n) => {
              const r = nodeRadius(n);
              const dim = !!lit && !lit.has(n.id);
              const isSel = selected === n.id;
              const color = n.kind === "tag" || n.kind === "more" ? VIOLET : TYPE_COLOR[n.node.itemType!];
              const isOpen = (n.kind === "tag" && open.has(n.id)) || (n.kind === "type" && openTypes.has(n.node.itemType!));
              const title =
                n.kind === "more"
                  ? `Ver ${n.hidden} más de ${n.node.label}`
                  : n.kind === "tag" || n.kind === "type"
                    ? `${n.node.label} (${n.node.weight})`
                    : n.node.label;
              return (
                <g
                  key={n.id}
                  ref={(el) => {
                    if (el) nodeEls.current.set(n.id, el);
                    else nodeEls.current.delete(n.id);
                  }}
                  transform={startPos(n.id)}
                  className="cursor-pointer outline-none transition-opacity duration-200 focus-visible:[&>circle:first-of-type]:stroke-white"
                  opacity={dim ? 0.18 : 1}
                  role="button"
                  tabIndex={0}
                  aria-label={title}
                  aria-pressed={n.kind === "tag" || n.kind === "type" ? isOpen : isSel}
                  onClick={(e) => e.stopPropagation()}
                  {...nodeHandlers(n)}
                >
                  <title>{n.kind === "tag" || n.kind === "type" ? n.node.label : title}</title>
                  {n.kind === "tag" && (
                    <>
                      <circle r={r} fill={VIOLET} fillOpacity={isOpen ? 0.35 : 0.2} stroke={VIOLET} strokeWidth={isOpen || isSel ? 2.5 : 1} />
                      <text y={5} textAnchor="middle" fontSize={13} fontWeight={600} fill="#ede9fe">
                        {n.node.weight}
                      </text>
                      <text
                        y={-r - 8}
                        textAnchor="middle"
                        fontSize={14}
                        fontWeight={600}
                        fill="#e4e4e7"
                        stroke={DISC}
                        strokeWidth={4}
                        paintOrder="stroke"
                      >
                        {n.node.label}
                      </text>
                    </>
                  )}
                  {n.kind === "type" && (
                    <>
                      <circle r={r} fill={color} fillOpacity={isOpen ? 0.3 : 0.16} stroke={color} strokeWidth={isOpen || isSel ? 2.5 : 1.25} />
                      <text y={5} textAnchor="middle" fontSize={14} fontWeight={600} fill="#f4f4f5">
                        {n.node.weight}
                      </text>
                      <text
                        y={-r - 9}
                        textAnchor="middle"
                        fontSize={16}
                        fontWeight={700}
                        fill="#f4f4f5"
                        stroke={DISC}
                        strokeWidth={4}
                        paintOrder="stroke"
                      >
                        {n.node.label}
                      </text>
                    </>
                  )}
                  {n.kind === "more" && (
                    <>
                      <circle r={r} fill="#27272a" stroke={RIM} />
                      <text y={4} textAnchor="middle" fontSize={12} fontWeight={600} fill="#e4e4e7">
                        +{n.hidden}
                      </text>
                    </>
                  )}
                  {(n.kind === "like" || n.kind === "rec") && (
                    <>
                      {n.kind === "rec" && (
                        <circle r={r + 6} fill="none" stroke={VIOLET} strokeWidth={isSel ? 2.5 : 1.75} strokeDasharray={isSel ? undefined : "4 3"} />
                      )}
                      <circle r={r} fill={color} />
                      {n.node.image && (
                        <image
                          href={n.node.image}
                          x={-r}
                          y={-r}
                          width={r * 2}
                          height={r * 2}
                          preserveAspectRatio="xMidYMid slice"
                          clipPath={`url(#${clip})`}
                        />
                      )}
                      <circle r={r} fill="none" stroke={color} strokeWidth={isSel ? 3 : 1.5} />
                      <text
                        y={r + (n.kind === "rec" ? 22 : 15)}
                        textAnchor="middle"
                        fontSize={11}
                        fill={n.kind === "rec" ? "#e4e4e7" : "#a1a1aa"}
                        className="[.zoom-far_&]:hidden"
                        stroke={DISC}
                        strokeWidth={3}
                        paintOrder="stroke"
                      >
                        {shortLabel(n.node.label)}
                      </text>
                    </>
                  )}
                </g>
              );
            }),
        )}
          </g>
        </svg>

        <div className="absolute right-2 top-2 flex flex-col gap-1">
          <button onClick={() => zoomAt(SIZE / 2, SIZE / 2, 1.4, true)} aria-label="Acercar" className="h-9 w-9 rounded-lg bg-neutral-800/90 text-lg hover:bg-neutral-700">
            +
          </button>
          <button onClick={() => zoomAt(SIZE / 2, SIZE / 2, 1 / 1.4, true)} aria-label="Alejar" className="h-9 w-9 rounded-lg bg-neutral-800/90 text-lg hover:bg-neutral-700">
            −
          </button>
          <button onClick={recenter} aria-label="Encuadrar todo" title="Encuadrar todo" className="h-9 w-9 rounded-lg bg-neutral-800/90 hover:bg-neutral-700">
            ⤢
          </button>
        </div>
      </div>

      <div className="min-h-[76px] rounded-lg border border-neutral-800 bg-neutral-900/60 p-3 text-sm" aria-live="polite">
        {!sel && (
          <p className="text-neutral-400">
            De adentro hacia afuera: vos, tus tipos de obra, sus rasgos, lo que viste y, en el borde, lo que te
            recomendamos. Tocá un tipo para ver sus rasgos y un rasgo para ver sus obras. Rueda o pellizco para hacer
            zoom, arrastrá el fondo para moverte y cualquier nodo para correrlo por su anillo.
          </p>
        )}
        {sel?.kind === "rec" && (
          <div>
            <p className="font-semibold">
              {sel.node.label}{" "}
              <span className="font-normal text-neutral-400">· {TYPE_LABEL[sel.node.itemType!]} · recomendación</span>
            </p>
            <p className="mt-1">{sel.node.detail}</p>
            <p className="mt-1 text-xs text-neutral-400">
              {layout.links
                .filter((l) => l.target === sel.id)
                .map((l, i) => (
                  <span key={l.id}>
                    {i > 0 && " · "}
                    <span className="text-neutral-200">{label(l.source)}</span>
                    {l.label && <span className="text-violet-300"> → {l.label}</span>}
                  </span>
                ))}
            </p>
            {layout.links.filter((l) => l.target === sel.id).length > 1 && (
              <p className="mt-1 text-xs text-violet-300">Le llegan varios caminos: es de las más firmes.</p>
            )}
          </div>
        )}
        {sel?.kind === "like" && (
          <div>
            <p className="font-semibold">
              {sel.node.label}{" "}
              <span className="font-normal text-neutral-400">
                · {TYPE_LABEL[sel.node.itemType!]} · {sel.node.weight}/5
              </span>
            </p>
            {sel.node.detail && <p className="text-xs text-neutral-400">{sel.node.detail}</p>}
            <p className="mt-1 text-xs text-neutral-400">
              {(() => {
                const recs = layout.links.filter((l) => l.source === sel.id && l.kind === "path").map((l) => label(l.target));
                return recs.length > 0 ? `Te llevó a ${recs.join(", ")}.` : "Todavía no te llevó a ninguna recomendación.";
              })()}{" "}
              Rasgos: {sel.node.clusters.join(", ")}.
            </p>
          </div>
        )}
        {sel?.kind === "type" && (
          <div>
            <p className="font-semibold">
              {sel.node.label} <span className="font-normal text-neutral-400">· {sel.node.weight} obras tuyas</span>
            </p>
            <p className="mt-1 text-xs text-neutral-400">
              {(() => {
                const tags = layout.nodes.filter((n) => n.kind === "tag" && n.node.itemType === sel.node.itemType).length;
                return `${tags} ${tags === 1 ? "rasgo" : "rasgos"}. Tocá uno para ver sus obras, o ${sel.node.label} otra vez para cerrarlo.`;
              })()}
            </p>
          </div>
        )}
        {sel?.kind === "tag" && (
          <div>
            <p className="font-semibold">
              {sel.node.label}{" "}
              <span className="font-normal text-neutral-400">
                · {sel.node.weight} {TYPE_PLURAL[sel.node.itemType!].toLowerCase()}
              </span>
            </p>
            <p className="mt-1 text-xs text-neutral-400">
              {(() => {
                const recs = layout.nodes.filter((n) => n.kind === "rec" && lit!.has(n.id)).length;
                return recs > 0
                  ? `Desde acá ${recs > 1 ? `salen ${recs} recomendaciones` : "sale 1 recomendación"}. Tocá una para ver el camino, o el rasgo otra vez para cerrarlo.`
                  : "Todavía no salió ninguna recomendación desde acá. Tocá el rasgo otra vez para cerrarlo.";
              })()}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
