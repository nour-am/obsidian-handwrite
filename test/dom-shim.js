// Minimal stand-in for Obsidian's DOM helpers so the standalone test pages
// (harness.html, demo.html, plugin-stub.html) can load engine.js without Obsidian.
(() => {
  const make = (doc, tag, o, cb) => {
    const el = doc.createElement(tag);
    if (typeof o === "string") el.className = o;
    else if (o) {
      if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(" ") : o.cls;
      if (o.text) el.textContent = o.text;
      if (o.href) el.setAttribute("href", o.href);
      if (o.attr) for (const k in o.attr) el.setAttribute(k, String(o.attr[k]));
    }
    if (cb) cb(el);
    return el;
  };
  if (!HTMLElement.prototype.createEl) {
    Object.assign(HTMLElement.prototype, {
      createEl(tag, o, cb) { return this.appendChild(make(this.ownerDocument, tag, o, cb)); },
      createDiv(o, cb) { return this.createEl("div", o, cb); },
      createSpan(o, cb) { return this.createEl("span", o, cb); },
    });
  }
  if (!window.createEl) window.createEl = (tag, o, cb) => make(document, tag, o, cb);
})();
