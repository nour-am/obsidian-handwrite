// Frame-rate check, worker side: redraws a moving bar as often as it can
// (every 4 ms). If the worker path really bypasses the page's ~60 fps cap,
// the display shows about twice as many bar positions per second.
let ctx, w, h, speed, draws = 0;
onmessage = (e) => {
  const c = e.data.canvas;
  w = c.width; h = c.height; speed = e.data.speed;
  ctx = c.getContext("2d");
  ctx.fillStyle = e.data.color;
  setInterval(() => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillRect(((performance.timeOrigin + performance.now()) / 1000 * speed) % w, 0, e.data.bar, h);
    draws++;
  }, 4);
  setInterval(() => { postMessage(draws); draws = 0; }, 1000);
};
