import type { ItemType, SearchResult } from "./types";

// Búsqueda en APIs gratuitas. Todo corre en el servidor (las keys no llegan al navegador).
// - Pelis y series: TMDB (necesita TMDB_API_KEY, gratis)
// - Anime: AniList (sin key)
// - Libros: Open Library (sin key)
// - Música: Deezer (sin key)

const LIMIT = 8;

const yearOf = (date?: string | null) => {
  const y = date ? Number(date.slice(0, 4)) : NaN;
  return Number.isFinite(y) && y > 0 ? y : null;
};

async function getJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  const host = new URL(url).host;
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(6000) });
    if (!res.ok) {
      console.error(`[búsqueda] ${host} respondió ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return null;
    }
    return (await res.json()) as T;
  } catch (e) {
    console.error(`[búsqueda] no se pudo conectar con ${host}:`, e);
    return null;
  }
}

type TmdbResult = {
  id: number;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  original_title?: string;
  original_name?: string;
};

async function searchTmdb(q: string, kind: "movie" | "tv"): Promise<SearchResult[]> {
  const key = process.env.TMDB_API_KEY?.trim();
  if (!key) {
    console.error("[búsqueda] Falta TMDB_API_KEY en .env.local (y reiniciá npm run dev)");
    return [];
  }
  // Acepta la "API Key" corta (v3) o el "API Read Access Token" largo (empieza con eyJ).
  const isToken = key.startsWith("eyJ");
  const base = `https://api.themoviedb.org/3/search/${kind}?language=es-AR&query=${encodeURIComponent(q)}`;
  const data = await getJson<{ results: TmdbResult[] }>(
    isToken ? base : `${base}&api_key=${key}`,
    isToken ? { headers: { Authorization: `Bearer ${key}` } } : undefined,
  );
  return (data?.results ?? []).slice(0, LIMIT).map((r) => {
    const title = (kind === "movie" ? r.title : r.name) ?? "";
    const original = kind === "movie" ? r.original_title : r.original_name;
    return {
      type: kind === "movie" ? "pelicula" : "serie",
      title,
      subtitle: original && original !== title ? original : null,
      year: yearOf(kind === "movie" ? r.release_date : r.first_air_date),
      image_url: r.poster_path ? `https://image.tmdb.org/t/p/w185${r.poster_path}` : null,
      source: "tmdb",
      external_id: `${kind}:${r.id}`,
    };
  });
}

type AniListMedia = {
  id: number;
  title: { romaji: string | null; english: string | null };
  seasonYear: number | null;
  format: string | null;
  coverImage: { medium: string | null };
};

async function searchAnime(q: string): Promise<SearchResult[]> {
  const query = `query ($s: String) { Page(perPage: ${LIMIT}) { media(search: $s, type: ANIME, sort: SEARCH_MATCH) { id title { romaji english } seasonYear format coverImage { medium } } } }`;
  const data = await getJson<{ data: { Page: { media: AniListMedia[] } } }>(
    "https://graphql.anilist.co",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables: { s: q } }),
    },
  );
  return (data?.data.Page.media ?? []).map((m) => {
    const title = m.title.english || m.title.romaji || "";
    return {
      type: "anime",
      title,
      subtitle: m.title.romaji && m.title.romaji !== title ? m.title.romaji : m.format,
      year: m.seasonYear,
      image_url: m.coverImage.medium,
      source: "anilist",
      external_id: String(m.id),
    };
  });
}

type OpenLibraryDoc = {
  key: string;
  title: string;
  author_name?: string[];
  first_publish_year?: number;
  cover_i?: number;
};

async function searchBooks(q: string): Promise<SearchResult[]> {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=${LIMIT}&fields=key,title,author_name,first_publish_year,cover_i`;
  const data = await getJson<{ docs: OpenLibraryDoc[] }>(url, {
    headers: { "User-Agent": "RedDeGustos/0.1 (proyecto personal)" },
  });
  return (data?.docs ?? []).map((d) => ({
    type: "libro",
    title: d.title,
    subtitle: d.author_name?.slice(0, 2).join(", ") ?? null,
    year: d.first_publish_year ?? null,
    image_url: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null,
    source: "openlibrary",
    external_id: d.key,
  }));
}

type DeezerAlbum = { id: number; title: string; artist: { name: string }; cover_medium: string };
type DeezerTrack = { id: number; title: string; artist: { name: string }; album: { cover_medium: string } };

async function searchMusic(q: string): Promise<SearchResult[]> {
  const enc = encodeURIComponent(q);
  const [albums, tracks] = await Promise.all([
    getJson<{ data: DeezerAlbum[] }>(`https://api.deezer.com/search/album?q=${enc}&limit=5`),
    getJson<{ data: DeezerTrack[] }>(`https://api.deezer.com/search/track?q=${enc}&limit=5`),
  ]);
  const a: SearchResult[] = (albums?.data ?? []).map((x) => ({
    type: "musica",
    title: x.title,
    subtitle: `Álbum · ${x.artist.name}`,
    year: null,
    image_url: x.cover_medium,
    source: "deezer",
    external_id: `album:${x.id}`,
  }));
  const t: SearchResult[] = (tracks?.data ?? []).map((x) => ({
    type: "musica",
    title: x.title,
    subtitle: `Canción · ${x.artist.name}`,
    year: null,
    image_url: x.album.cover_medium,
    source: "deezer",
    external_id: `track:${x.id}`,
  }));
  return [...a, ...t];
}

export async function searchItems(type: ItemType, q: string): Promise<SearchResult[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  switch (type) {
    case "pelicula":
      return searchTmdb(query, "movie");
    case "serie":
      return searchTmdb(query, "tv");
    case "anime":
      return searchAnime(query);
    case "libro":
      return searchBooks(query);
    case "musica":
      return searchMusic(query);
  }
}
