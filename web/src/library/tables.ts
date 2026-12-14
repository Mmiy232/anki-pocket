import type { Run } from "./store";
// Only group consecutive lines whose separated cells have aligned starts.
export function tables(runs: Run[]) {
  const rows: Run[][] = [];
  for (const r of runs.filter((r) => r.text.trim() && Math.abs(r.angle) < 0.05).sort((a, b) => a.y - b.y)) {
    const last = rows.at(-1);
    if (last && Math.abs(last[0].y - r.y) < r.size * 0.35) last.push(r);
    else rows.push([r]);
  }
  const groups: Run[][][] = [];
  for (const row of rows) {
    const cells: Run[] = [];
    for (const r of row.sort((a, b) => a.x - b.x)) {
      const last = cells.at(-1);
      if (last && r.x - last.x - last.width < r.size) {
        last.text += " " + r.text;
        last.width = r.x + r.width - last.x;
      } else cells.push({ ...r });
    }
    const group = groups.at(-1),
      prev = group?.at(-1);
    if (
      group &&
      prev &&
      cells.length === prev.length &&
      cells.every((c, i) => Math.abs(c.x - prev[i].x) < c.size && c.y - prev[i].y < c.size * 4)
    )
      group.push(cells);
    else groups.push([cells]);
  }
  return groups
    .filter((g) => g.length >= 2 && g[0].length >= 2)
    .map((g) => g.map((row) => row.map((c) => c.text)));
}
