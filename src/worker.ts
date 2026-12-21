// Worker entry: runs a Renderer and executes whatever the page sends it.
import { Renderer } from "./renderer";

const renderer = new Renderer() as unknown as Record<string, (...a: unknown[]) => void>;
self.onmessage = (e: MessageEvent<{ m: string; a: unknown[] }>) => {
  if (e.data.m === "ping") {
    // Start-up probe: can this environment draw on a canvas inside a worker?
    let ok = false;
    try { ok = !!new OffscreenCanvas(1, 1).getContext("2d"); } catch { /* not supported */ }
    (self as unknown as Worker).postMessage(ok);
    return;
  }
  renderer[e.data.m](...e.data.a);
  // Messages run in order, so everything sent before the fence has been drawn,
  // but WebKit may not have published the canvases to the page yet (seen in
  // the iPad simulator: ink vanished for a frame after a zoom to 400%). Wait
  // two rendering turns here before the page starts counting its own frames.
  // This only delays the zoom reply, never live ink.
  if (e.data.m === "fence") {
    const fence = e.data.a[0];
    const reply = () => (self as unknown as Worker).postMessage({ fence });
    if (typeof self.requestAnimationFrame === "function") self.requestAnimationFrame(() => self.requestAnimationFrame(reply));
    else self.setTimeout(reply, 0);
  }
};
