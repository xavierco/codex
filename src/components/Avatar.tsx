/** Círculo con las iniciales; el color sale del nombre, así cada persona conserva el suyo. */
export default function Avatar({ name, large }: { name: string; large?: boolean }) {
  const words = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter((w) => !/^(dr|dra|sr|sra|lic|ing)\.?$/i.test(w) && !/^(de|del|la)$/i.test(w));
  const initials = ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length > 3 ? 2 : 1][0] : "")).toUpperCase();
  const tone = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 4;
  return <span className={`avatar tone-${tone}${large ? " large" : ""}`} aria-hidden="true">{initials}</span>;
}
