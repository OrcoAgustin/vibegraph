import { TYPE_LABEL, type ItemType } from "@/lib/types";

export function Poster({
  src,
  type,
  className = "h-24 w-16",
}: {
  src: string | null;
  type: ItemType;
  className?: string;
}) {
  if (!src) {
    return (
      <div
        className={`${className} flex shrink-0 items-center justify-center rounded-md bg-neutral-800 p-1 text-center text-[10px] text-neutral-500`}
      >
        {TYPE_LABEL[type]}
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={`${className} shrink-0 rounded-md object-cover`} />;
}

export function TypeBadge({ type }: { type: ItemType }) {
  const colors: Record<ItemType, string> = {
    pelicula: "bg-sky-500/15 text-sky-300",
    serie: "bg-emerald-500/15 text-emerald-300",
    anime: "bg-pink-500/15 text-pink-300",
    musica: "bg-amber-500/15 text-amber-300",
    libro: "bg-violet-500/15 text-violet-300",
  };
  return (
    <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${colors[type]}`}>
      {TYPE_LABEL[type]}
    </span>
  );
}
