export const ITEM_TYPES = ["pelicula", "serie", "anime", "musica", "libro"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const TYPE_LABEL: Record<ItemType, string> = {
  pelicula: "Película",
  serie: "Serie",
  anime: "Anime",
  musica: "Música",
  libro: "Libro",
};

/** Resultado de búsqueda normalizado, venga de la API que venga. */
export type SearchResult = {
  type: ItemType;
  title: string;
  subtitle: string | null;
  year: number | null;
  image_url: string | null;
  source: string;
  external_id: string;
};

export type Item = SearchResult & { id: string };

export type PathStep = { desde: string; rasgo: string };
