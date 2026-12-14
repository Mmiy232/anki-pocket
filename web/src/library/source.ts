import { nav } from "../app/nav.svelte";
export function sourceTag(id: string, n: number) {
  return "pdf::" + id + "::p" + n;
}
export function openSource(tag: string) {
  const [, id, page] = tag.split("::");
  nav.push({ name: "reader", props: { id, start: Number(page.slice(1)), title: "Source" } });
}
export function sourceOf(tags: string[]) {
  return tags.find((t) => /^pdf::[a-f0-9]{64}::p\d+$/.test(t));
}
