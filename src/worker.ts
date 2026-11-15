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
};
