/** Minúsculas, sin tildes ni signos: para comparar títulos y tipos. */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** ¿Dos títulos refieren a lo mismo? Tolera "La ciudad de las estrellas (La La Land)" vs "La La Land". */
export function sameTitle(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length > 3 && long.includes(short);
}
