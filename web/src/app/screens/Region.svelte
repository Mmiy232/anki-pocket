<script lang="ts">
  import { addImage } from "../../engine/notes";
  import { nav } from "../nav.svelte";
  let { url, source, close }: { url: string; source: string; close: () => void } = $props();
  type Rect = { x: number; y: number; w: number; h: number };
  let img: HTMLImageElement,
    drag = $state<{ x: number; y: number }>(),
    rect = $state<Rect>(),
    masks = $state<Rect[]>([]),
    error = $state(""),
    busy = $state(false);
  function point(e: PointerEvent) {
    const b = img.getBoundingClientRect(),
      clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((e.clientX - b.left) / b.width), y: clamp((e.clientY - b.top) / b.height) };
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    const p = point(e);
    rect = {
      x: Math.min(p.x, drag.x),
      y: Math.min(p.y, drag.y),
      w: Math.abs(p.x - drag.x),
      h: Math.abs(p.y - drag.y),
    };
  }
  function up(e: PointerEvent) {
    if (!drag) return;
    move(e);
    drag = undefined;
    if (rect && rect.w > 0.01 && rect.h > 0.01) masks.push(rect);
    rect = undefined;
  }
  async function save(io: boolean) {
    busy = true;
    try {
      const box = io ? { x: 0, y: 0, w: 1, h: 1 } : masks[0];
      const c = document.createElement("canvas");
      c.width = Math.ceil(img.naturalWidth * box.w);
      c.height = Math.ceil(img.naturalHeight * box.h);
      c.getContext("2d")!.drawImage(img, -box.x * img.naturalWidth, -box.y * img.naturalHeight);
      const blob = await new Promise<Blob>((resolve, reject) =>
        c.toBlob((b) => (b ? resolve(b) : reject(Error("Crop failed"))), "image/png"),
      );
      const picture = await addImage(blob, "lecture-" + crypto.randomUUID() + ".png");
      const masksText = io
        ? masks
            .map(
              (m, i) =>
                "{{c" +
                (i + 1) +
                "::image-occlusion:rect:left=" +
                m.x.toFixed(5) +
                ":top=" +
                m.y.toFixed(5) +
                ":width=" +
                m.w.toFixed(5) +
                ":height=" +
                m.h.toFixed(5) +
                ":oi=1}}",
            )
            .join("<br>")
        : "";
      nav.push({
        name: "editor",
        props: { title: "Image card", source, picture, masksText, preview: URL.createObjectURL(blob) },
      });
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
</script>

<section>
  <small>Drag one rectangle to crop a picture or table. Draw more for one card per mask.</small>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="draw"
    role="img"
    aria-label="Draw masks"
    onpointerdown={(e) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag = point(e);
    }}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={() => {
      drag = undefined;
      rect = undefined;
    }}
  >
    <img bind:this={img} src={url} alt="Source page" draggable="false" />
    {#each rect ? [...masks, rect] : masks as m}<i
        style={"left:" + m.x * 100 + "%;top:" + m.y * 100 + "%;width:" + m.w * 100 + "%;height:" + m.h * 100 + "%"}
      ></i>{/each}
  </div>
  <div class="line">
    <button onclick={close}>Cancel</button><button disabled={!masks.length} onclick={() => masks.pop()}
      >Undo</button
    >
  </div>
  <button disabled={busy || masks.length !== 1} onclick={() => save(false)}>Crop image</button>
  <button class="primary" disabled={busy || !masks.length} onclick={() => save(true)}
    >Image Occlusion · {masks.length}</button
  >
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  .draw {
    position: relative;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  img {
    display: block;
    width: 100%;
    pointer-events: none;
  }
  i {
    position: absolute;
    background: #ec5a51ba;
    outline: 1px solid #de392c;
    pointer-events: none;
  }
</style>
