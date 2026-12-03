"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Graph, GraphNode } from "@/lib/graph";
import { norm360, wheelLayout, type WheelRec } from "@/lib/wheel";
import { ITEM_TYPES, TYPE_LABEL, type ItemType } from "@/lib/types";

export const TYPE_COLOR: Record<ItemType, string> = {
  pelicula: "#38bdf8",
  serie: "#34d399",
  anime: "#f472b6",
  musica: "#fbbf24",
  libro: "#a78bfa",
};

// Geometría del disco (unidades del viewBox). El radio se adapta a cuántas obras hay:
// con pocas, el disco es chico y se ve casi entero con el centro del CD; con muchas, crece
// y se ve un tramo del borde. La separación entre pósters en pantalla queda siempre parecida.
const VW = 900;
const VH = 560;
const CX = VW / 2;
const ITEM_PX = 64; // separación entre pósters de gustos
const REC_PX = 100; // separación entre recomendaciones (su título es más ancho)
const LIKE_W = 38;
const LIKE_H = 52;
const REC_W = 42;
const REC_H = 58;
const AUTO_SPEED = 2.5; // grados por segundo

export type Geom = ReturnType<typeof makeGeom>;

export function makeGeom(rLike: number) {
  const R_LIKE = Math.ceil(rLike);
  const R_EDGE = R_LIKE + 45;
  return {
    R_LIKE,
    R_EDGE,
    R_LIKE_LABEL: R_LIKE - 41,
    R_BAND1: R_LIKE - 63,
    R_TAG_TEXT: R_LIKE - 103,
    R_BAND2: R_LIKE - 133,
    R_REC: R_LIKE - 190,
    R_REC_LABEL: R_LIKE - 232,
    R_INNER: R_LIKE - 255,
    CY: R_EDGE + 24, // el borde del disco queda 24 unidades debajo del techo
    /** Grados que ocupan `px` unidades sobre el anillo de gustos / de recomendaciones. */
    likeDeg: (px: number) => (px / R_LIKE) * (180 / Math.PI),
    recDeg: (px: number) => (px / (R_LIKE - 190)) * (180 / Math.PI),
  };
}

/**
 * Elige el radio del anillo de gustos para que entren los pósters de afuera y las recomendaciones
 * de adentro con buena separación (entre 470 y 1500 unidades).
 */
export function chooseRadius(likeSlots: number, recCount: number): number {
  const forLikes = (likeSlots * ITEM_PX) / (2 * Math.PI);
  const forRecs = (recCount * REC_PX) / (2 * Math.PI) + 190; // el anillo de recs está 190 más adentro
  return Math.min(1500, Math.max(470, forLikes, forRecs));
}

const DISC = "#111113";
const RING = "#3f3f46";
const GROOVE = "#1d1d21";
const VIOLET = "#8b5cf6";

const r2 = (n: number) => Math.round(n * 100) / 100;

const polar = (g: Geom, r: number, deg: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [r2(CX + r * Math.cos(a)), r2(g.CY + r * Math.sin(a))];
};

/** Arco (para el texto curvo del rasgo), en sentido horario. */
function arcPath(g: Geom, r: number, from: number, to: number) {
  const [x1, y1] = polar(g, r, from);
  const [x2, y2] = polar(g, r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M${x1} ${y1} A${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
}

/** Sector de anillo entre dos radios. */
function annularSector(g: Geom, ra: number, rb: number, from: number, to: number) {
  const [a, b] = polar(g, rb, from);
  const [c, d] = polar(g, rb, to);
  const [e, f] = polar(g, ra, to);
  const [h, i] = polar(g, ra, from);
  const large = to - from > 180 ? 1 : 0;
  return `M${a} ${b} A${rb} ${rb} 0 ${large} 1 ${c} ${d} L${e} ${f} A${ra} ${ra} 0 ${large} 0 ${h} ${i}Z`;
}

/** Camino de un gusto a una recomendación: se curva hacia el centro cuanto más lejos están. */
function edgePath(g: Geom, fromDeg: number, toDeg: number) {
  const [x1, y1] = polar(g, g.R_LIKE - LIKE_H / 2, fromDeg);
  const [x2, y2] = polar(g, g.R_REC + REC_H / 2, toDeg);
  let d = norm360(toDeg - fromDeg);
  if (d > 180) d -= 360;
  const pull = Math.min(0.6, (Math.abs(d) / 180) * 1.1);
  const [cx, cy] = polar(g, g.R_BAND2 * (1 - pull), fromDeg + d / 2);
  return `M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2}`;
}

const shortLabel = (s: string, n = 16) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Saca de la red los nodos de tipos filtrados (y sus aristas). */
export function filterGraph(graph: Graph, types: Set<ItemType>): Graph {
  const nodes = graph.nodes.filter((n) => n.kind === "tag" || (n.itemType && types.has(n.itemType)));
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}

type Selected = { kind: "like"; node: GraphNode; angle: number } | { kind: "rec"; rec: WheelRec };

export function RedWheel({ graph }: { graph: Graph }) {
  const [types, setTypes] = useState<Set<ItemType>>(new Set(ITEM_TYPES));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Selected | null>(null);
  const [playing, setPlaying] = useState(true);

  const { layout, g } = useMemo(() => {
    const filtered = filterGraph(graph, types);
    // Primera pasada sin límite de ángulo para contar cuántos lugares hacen falta.
    const probe = wheelLayout(filtered, { expanded, minItemDeg: 0.01, minRecDeg: 0 });
    const slots = probe.sectors.reduce((acc, s) => acc + s.items.length + (s.hidden ? 1 : 0) + 0.7, 0);
    const g = makeGeom(chooseRadius(slots, probe.recs.length));
    const layout = wheelLayout(filtered, {
      expanded,
      minItemDeg: g.likeDeg(ITEM_PX),
      minRecDeg: g.recDeg(REC_PX),
      padDeg: g.likeDeg(12),
      minSectorDeg: g.likeDeg(110),
    });
    return { layout, g };
  }, [graph, types, expanded]);

  // La rotación vive fuera de React (se actualiza 60 veces por segundo).
  const discRef = useRef<SVGGElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const motion = useRef({ angle: 0, target: null as number | null, hover: false, drag: null as null | { x: number; a: number; moved: boolean } });
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const cyRef = useRef(g.CY);
  cyRef.current = g.CY;

  useEffect(() => {
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) setPlaying(false);
    if (typeof window.requestAnimationFrame !== "function") return;
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const m = motion.current;
      if (m.target !== null) {
        let d = norm360(m.target - m.angle);
        if (d > 180) d -= 360;
        m.angle += d * Math.min(1, dt * 6);
        if (Math.abs(d) < 0.05) {
          m.angle = m.target;
          m.target = null;
        }
      } else if (playingRef.current && !m.hover && !m.drag) {
        m.angle -= dt * AUTO_SPEED;
      }
      discRef.current?.setAttribute("transform", `rotate(${m.angle} ${CX} ${cyRef.current})`);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Girar con la rueda del mouse (listener no pasivo para poder frenar el scroll de la página).
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      motion.current.target = null;
      motion.current.angle -= e.deltaY * 0.04;
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  const bringToTop = (angle: number) => {
    motion.current.target = -angle;
  };
  const currentSectorIndex = () => {
    const top = norm360(-motion.current.angle);
    const i = layout.sectors.findIndex((s) => top >= s.start && top < s.end);
    return i === -1 ? 0 : i;
  };
  const step = (dir: 1 | -1) => {
    if (layout.sectors.length === 0) return;
    const i = (currentSectorIndex() + dir + layout.sectors.length) % layout.sectors.length;
    bringToTop(layout.sectors[i].mid);
  };

  const select = (s: Selected | null) => {
    setSelected(s);
    if (s) {
      setPlaying(false);
      bringToTop(s.kind === "rec" ? s.rec.angle : s.angle);
    }
  };
  // Un click que fue en realidad un arrastre no selecciona.
  const clicked = (fn: () => void) => () => {
    if (!motion.current.drag?.moved) fn();
  };

  const toggleExpanded = (tag: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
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

  // Qué aristas resaltar según la selección.
  const activeEdges = new Set<string>();
  if (selected?.kind === "rec") selected.rec.sources.forEach((s) => activeEdges.add(`${s.id}->${selected.rec.id}`));
  if (selected?.kind === "like")
    layout.recs.forEach((r) => r.sources.some((s) => s.id === selected.node.id) && activeEdges.add(`${selected.node.id}->${r.id}`));
  const relatedRecs = new Set([...activeEdges].map((e) => e.split("->")[1]));
  const relatedLikes = new Set([...activeEdges].map((e) => e.split("->")[0]));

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
        <button onClick={() => step(-1)} aria-label="Rasgo anterior" className="rounded-full bg-neutral-800 px-3 py-1 hover:bg-neutral-700">
          ←
        </button>
        <button
          onClick={() => setPlaying((p) => !p)}
          aria-label={playing ? "Pausar" : "Girar"}
          className="rounded-full bg-neutral-800 px-3 py-1 hover:bg-neutral-700"
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <button onClick={() => step(1)} aria-label="Rasgo siguiente" className="rounded-full bg-neutral-800 px-3 py-1 hover:bg-neutral-700">
          →
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${VW} ${VH}`}
        role="img"
        aria-label="Tu red de gustos como un disco"
        className="w-full cursor-grab touch-none select-none rounded-xl border border-neutral-800 bg-neutral-950 active:cursor-grabbing"
        onPointerEnter={() => (motion.current.hover = true)}
        onPointerLeave={() => {
          motion.current.hover = false;
          motion.current.drag = null;
        }}
        onPointerDown={(e) => {
          motion.current.target = null;
          motion.current.drag = { x: e.clientX, a: motion.current.angle, moved: false };
        }}
        onPointerMove={(e) => {
          const d = motion.current.drag;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (Math.abs(dx) > 3) d.moved = true;
          motion.current.angle = d.a + dx * 0.06;
        }}
        onPointerUp={() => {
          // Se suelta en el próximo tick para que el click sepa si hubo arrastre.
          setTimeout(() => (motion.current.drag = null), 0);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget && !motion.current.drag?.moved) select(null);
        }}
      >
        <defs>
          <clipPath id="clip-like">
            <rect x={CX - LIKE_W / 2} y={g.CY - g.R_LIKE - LIKE_H / 2} width={LIKE_W} height={LIKE_H} rx={4} />
          </clipPath>
          <clipPath id="clip-rec">
            <rect x={CX - REC_W / 2} y={g.CY - g.R_REC - REC_H / 2} width={REC_W} height={REC_H} rx={5} />
          </clipPath>
        </defs>

        <g ref={discRef} data-testid="disc">
          {/* El disco: fondo, pistas y anillos con bordes */}
          <circle cx={CX} cy={g.CY} r={g.R_EDGE} fill={DISC} stroke={RING} strokeWidth={2} />
          {Array.from({ length: Math.max(0, Math.floor((g.R_INNER - 90) / 12)) }, (_, i) => (
            <circle key={i} cx={CX} cy={g.CY} r={g.R_INNER - 10 - i * 12} fill="none" stroke={GROOVE} strokeWidth={1} />
          ))}
          {/* Centro del CD: anillo de sujeción y agujero */}
          <circle cx={CX} cy={g.CY} r={70} fill="#18181b" stroke={RING} strokeWidth={1.25} />
          <circle cx={CX} cy={g.CY} r={44} fill="none" stroke={GROOVE} strokeWidth={6} />
          <circle cx={CX} cy={g.CY} r={18} fill="#0a0a0a" stroke={RING} strokeWidth={1.25} />
          {layout.sectors.map((s, i) => (
            <path key={s.tag} d={annularSector(g, g.R_BAND1, g.R_EDGE, s.start, s.end)} fill={i % 2 ? "#151518" : "#18181c"} />
          ))}
          {[g.R_BAND1, g.R_BAND2, g.R_INNER].map((r) => (
            <circle key={r} cx={CX} cy={g.CY} r={r} fill="none" stroke={RING} strokeWidth={1.25} />
          ))}
          {layout.sectors.map((s) => {
            const [x1, y1] = polar(g, g.R_BAND2, s.start);
            const [x2, y2] = polar(g, g.R_EDGE, s.start);
            return <line key={`div-${s.tag}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={RING} strokeWidth={1.25} />;
          })}

          {/* Nombre del rasgo, escrito en curva sobre su anillo */}
          {layout.sectors.map((s, i) => (
            <g key={`tag-${s.tag}`} className="cursor-pointer" onClick={clicked(() => toggleExpanded(s.tag))}>
              <path id={`tagarc-${i}`} d={arcPath(g, g.R_TAG_TEXT, s.start + 0.5, s.end - 0.5)} fill="none" />
              <path d={annularSector(g, g.R_BAND2, g.R_BAND1, s.start, s.end)} fill="transparent" />
              <text fontSize={15} fontWeight={600} fill="#e4e4e7" letterSpacing={0.5}>
                <textPath href={`#tagarc-${i}`} startOffset="50%" textAnchor="middle">
                  {s.tag}
                  {expanded.has(s.tag) ? " ·" : ""}
                </textPath>
              </text>
            </g>
          ))}

          {/* Caminos gusto → recomendación */}
          {layout.recs.flatMap((r) =>
            r.sources.map((s) => {
              const key = `${s.id}->${r.id}`;
              const on = activeEdges.has(key);
              return (
                <path
                  key={key}
                  data-testid={`edge-${key}`}
                  d={edgePath(g, s.angle, r.angle)}
                  fill="none"
                  stroke={VIOLET}
                  strokeWidth={on ? 2.5 : 1.2}
                  strokeDasharray={on ? undefined : "4 5"}
                  opacity={selected ? (on ? 1 : 0.08) : 0.45}
                />
              );
            }),
          )}

          {/* Gustos (anillo exterior) */}
          {layout.sectors.flatMap((s) =>
            s.items.map((it) => {
              const n = it.node;
              const dim = selected && !(selected.kind === "like" && selected.node.id === n.id) && !relatedLikes.has(n.id);
              return (
                <g
                  key={it.id}
                  transform={`rotate(${it.angle} ${CX} ${g.CY})`}
                  className="cursor-pointer"
                  opacity={dim ? 0.3 : 1}
                  onClick={clicked(() => select({ kind: "like", node: n, angle: it.angle }))}
                >
                  <title>{n.label}</title>
                  <rect
                    x={CX - LIKE_W / 2}
                    y={g.CY - g.R_LIKE - LIKE_H / 2}
                    width={LIKE_W}
                    height={LIKE_H}
                    rx={4}
                    fill={TYPE_COLOR[n.itemType!]}
                  />
                  {n.image && (
                    <image
                      href={n.image}
                      x={CX - LIKE_W / 2}
                      y={g.CY - g.R_LIKE - LIKE_H / 2}
                      width={LIKE_W}
                      height={LIKE_H}
                      preserveAspectRatio="xMidYMid slice"
                      clipPath="url(#clip-like)"
                    />
                  )}
                  <rect
                    x={CX - LIKE_W / 2}
                    y={g.CY - g.R_LIKE - LIKE_H / 2}
                    width={LIKE_W}
                    height={LIKE_H}
                    rx={4}
                    fill="none"
                    stroke={TYPE_COLOR[n.itemType!]}
                    strokeWidth={1.5}
                  />
                  <text x={CX} y={g.CY - g.R_LIKE_LABEL + 10} textAnchor="middle" fontSize={10} fill="#a1a1aa">
                    {shortLabel(n.label, 14)}
                  </text>
                </g>
              );
            }),
          )}

          {/* "+N" para los sectores con más obras */}
          {layout.sectors.map(
            (s) =>
              s.moreAngle !== null && (
                <g
                  key={`more-${s.tag}`}
                  transform={`rotate(${s.moreAngle} ${CX} ${g.CY})`}
                  className="cursor-pointer"
                  onClick={clicked(() => toggleExpanded(s.tag))}
                >
                  <title>{`Ver ${s.hidden} más de ${s.tag}`}</title>
                  <circle cx={CX} cy={g.CY - g.R_LIKE} r={17} fill="#27272a" stroke={RING} />
                  <text x={CX} y={g.CY - g.R_LIKE + 4} textAnchor="middle" fontSize={12} fontWeight={600} fill="#e4e4e7">
                    +{s.hidden}
                  </text>
                </g>
              ),
          )}

          {/* Recomendaciones (anillo interior) */}
          {layout.recs.map((r) => {
            const n = r.node;
            const isSel = selected?.kind === "rec" && selected.rec.id === r.id;
            const dim = selected && !isSel && !relatedRecs.has(r.id);
            return (
              <g
                key={r.id}
                transform={`rotate(${r.angle} ${CX} ${g.CY})`}
                className="cursor-pointer"
                opacity={dim ? 0.3 : 1}
                onClick={clicked(() => select({ kind: "rec", rec: r }))}
              >
                <title>{n.label}</title>
                <rect x={CX - REC_W / 2} y={g.CY - g.R_REC - REC_H / 2} width={REC_W} height={REC_H} rx={5} fill={TYPE_COLOR[n.itemType!]} />
                {n.image && (
                  <image
                    href={n.image}
                    x={CX - REC_W / 2}
                    y={g.CY - g.R_REC - REC_H / 2}
                    width={REC_W}
                    height={REC_H}
                    preserveAspectRatio="xMidYMid slice"
                    clipPath="url(#clip-rec)"
                  />
                )}
                <rect
                  x={CX - REC_W / 2 - 3}
                  y={g.CY - g.R_REC - REC_H / 2 - 3}
                  width={REC_W + 6}
                  height={REC_H + 6}
                  rx={7}
                  fill="none"
                  stroke={VIOLET}
                  strokeWidth={isSel ? 3 : 2}
                  strokeDasharray={isSel ? undefined : "5 3"}
                />
                <text x={CX} y={g.CY - g.R_REC_LABEL + 12} textAnchor="middle" fontSize={11} fill="#d4d4d8">
                  {shortLabel(n.label)}
                </text>
              </g>
            );
          })}
        </g>

        {/* Púa: marca el punto de lectura arriba, como en una bandeja */}
        <path d={`M${CX - 7} 4 L${CX + 7} 4 L${CX} 16 Z`} fill={VIOLET} />
      </svg>

      <div className="min-h-[76px] rounded-lg border border-neutral-800 bg-neutral-900/60 p-3 text-sm" aria-live="polite">
        {!selected && (
          <p className="text-neutral-400">
            Afuera, tus gustos agrupados por rasgo. Adentro, las recomendaciones (borde violeta). Tocá una para ver de
            dónde sale. Tocá el nombre de un rasgo o el «+N» para ver todas sus obras.
          </p>
        )}
        {selected?.kind === "rec" && (
          <div>
            <p className="font-semibold">
              {selected.rec.node.label}{" "}
              <span className="font-normal text-neutral-400">· {TYPE_LABEL[selected.rec.node.itemType!]} · recomendación</span>
            </p>
            <p className="mt-1">{selected.rec.node.detail}</p>
            <p className="mt-1 text-xs text-neutral-400">
              {selected.rec.sources.map((s, i) => (
                <span key={s.id}>
                  {i > 0 && " · "}
                  <span className="text-neutral-200">{s.label}</span>
                  {s.reason && <span className="text-violet-300"> → {s.reason}</span>}
                </span>
              ))}
            </p>
          </div>
        )}
        {selected?.kind === "like" && (
          <div>
            <p className="font-semibold">
              {selected.node.label}{" "}
              <span className="font-normal text-neutral-400">
                · {TYPE_LABEL[selected.node.itemType!]} · {selected.node.weight}/5
              </span>
            </p>
            {selected.node.detail && <p className="text-xs text-neutral-400">{selected.node.detail}</p>}
            <p className="mt-1 text-xs text-neutral-400">
              {relatedRecs.size > 0
                ? `Te llevó a ${relatedRecs.size} recomendación${relatedRecs.size > 1 ? "es" : ""}.`
                : "Todavía no te llevó a ninguna recomendación."}{" "}
              Rasgos: {selected.node.clusters.join(", ")}.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
