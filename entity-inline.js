// entity-inline.js — mount a vector entity INTO the host document.
// The entities used to live in <iframe>s, which some preview/embed contexts
// paint as opaque white boxes instead of compositing the transparent child
// document. Inlining the SVG removes that failure mode entirely (and lets the
// proximity code use the parent's own coordinate space).
//
// window.mountEntity(container, url) -> Promise<void>
(function () {
  "use strict";
  if (window.mountEntity) return;

  var cache = Object.create(null);
  function fetchDoc(url) {
    if (!cache[url]) {
      cache[url] = fetch(url).then(function (r) { return r.text(); });
    }
    return cache[url];
  }

  var styleDone = Object.create(null);
  // Copy the entity document's own <style> rules across once per source file,
  // rescoping #entity so several entities can coexist in one document.
  function adoptStyles(doc, url) {
    if (styleDone[url]) return;
    styleDone[url] = true;
    var css = "";
    doc.querySelectorAll("head style").forEach(function (s) { css += s.textContent + "\n"; });
    // These stylesheets come from STANDALONE pages, so they carry rules meant to
    // size a full-window drawing: body{overflow:hidden}, .stage layout, and
    // viewport-relative sizing on #entity. Injected into the host they leak —
    // the body rule in particular kills native scrolling on mobile. Parse the
    // rules properly (regex kept missing multiline variants) and keep only what
    // is safe to apply inside the host document.
    var sheetEl = document.createElement("style");
    sheetEl.textContent = css.replace(/#entity\b/g, ".fig-entity");
    document.head.appendChild(sheetEl);
    var keep = [];
    try {
      var rules = sheetEl.sheet.cssRules;
      for (var i = 0; i < rules.length; i++) {
        var rule = rules[i];
        var sel = rule.selectorText || "";
        // page-level and standalone-shell selectors never belong in the host
        if (/(^|[\s,])(html|body)($|[\s,:])/i.test(sel)) continue;
        if (/\.stage\b/.test(sel)) continue;
        if (sel === ":root" || !sel) { keep.push(rule.cssText); continue; }
        // strip viewport-unit sizing that would fight the mount's inline size
        var text = rule.cssText.replace(/[a-z-]+\s*:\s*[^;{}]*\d(?:vh|vw|vmin|vmax)[^;{}]*;?/gi, "");
        keep.push(text);
      }
    } catch (e) {
      keep = [];
    }
    document.head.removeChild(sheetEl);
    css = keep.join("\n");
    var el = document.createElement("style");
    el.setAttribute("data-entity-style", url);
    css += "\n.fig-entity{contain:paint;}\n";
    el.textContent = css;
    document.head.appendChild(el);
  }

  // The browser repaints a whole <svg> whenever any one of its paths changes,
  // so with ~100 moving lines among 1,300 every animation frame redrew all of
  // them. The animator lists the lines it moves (svg.__movingPaths); those go
  // into a second <svg> stacked exactly on top (same size, viewBox, styles and
  // group transforms), and the still lines stay behind in a layer of their own
  // that is painted once and then reused. Looks the same; only the moving
  // layer is repainted. ?entitysplit=0 turns this off (for comparison).
  var SPLIT = !/[?&]entitysplit=0/.test(location.search);
  function splitLayers(container, svg) {
    var moving = svg.__movingPaths;
    if (!SPLIT || !moving || !moving.length) return;
    // worth it only when most lines are still (the small entity: 35 of 1,317
    // move); the large one is nearly all moving tendrils (25 of 28)
    if (moving.length > svg.querySelectorAll("path").length / 2) return;
    var top = svg.cloneNode(false);              // same attributes: viewBox, class, inline style
    top.removeAttribute("id");
    top.setAttribute("aria-hidden", "true");
    svg.querySelectorAll("defs").forEach(function (d) { top.appendChild(d.cloneNode(true)); });
    // rebuild each moving path's chain of parent groups (transforms, stroke
    // and fill settings, classes) so it renders exactly as before
    var clones = new Map();
    clones.set(svg, top);
    function cloneOf(el) {
      if (clones.has(el)) return clones.get(el);
      var parent = cloneOf(el.parentNode);
      var c = el.cloneNode(false);
      c.removeAttribute("id");
      parent.appendChild(c);
      clones.set(el, c);
      return c;
    }
    moving.forEach(function (p) { if (p.parentNode) cloneOf(p.parentNode).appendChild(p); });
    if (getComputedStyle(container).position === "static") container.style.position = "relative";
    top.style.position = "absolute";
    top.style.left = "0"; top.style.top = "0";
    svg.style.willChange = "transform";          // keep the still layer's pixels cached
    top.style.willChange = "transform";
    container.appendChild(top);
  }

  window.mountEntity = function (container, url) {
    if (!container) return Promise.resolve();
    if (container.__entityMounted && container.querySelector("svg.fig-entity")) return Promise.resolve();
    container.__entityMounted = true;
    return fetchDoc(url).then(function (txt) {
      var doc = new DOMParser().parseFromString(txt, "text/html");
      var svg = doc.getElementById("entity");
      if (!svg) return;
      adoptStyles(doc, url);

      svg = document.adoptNode(svg);
      svg.classList.add("fig-entity");
      svg.removeAttribute("width");
      svg.removeAttribute("height");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.style.width = "100%";
      svg.style.height = "100%";
      svg.style.display = "block";
      svg.style.overflow = "visible";

      container.textContent = "";
      container.appendChild(svg);

      // The animator resolves its root via document.getElementById("entity").
      // Two entities mount in parallel (mountEntity is async), so a shared id
      // would race. Rewrite that lookup to a parameter instead and hand each
      // animator its own element.
      svg.id = "entity-" + Math.random().toString(36).slice(2);
      var code = "";
      doc.querySelectorAll("script").forEach(function (s) { code += s.textContent + "\n"; });
      code = code.replace(/document\s*\.\s*getElementById\(\s*["']entity["']\s*\)/g, "__ENTITY_EL__");
      try {
        (new Function("__ENTITY_EL__", code))(svg);
        splitLayers(container, svg);
      } catch (e) {
        if (window.console) console.warn("[entity] animator failed for " + url, e);
      }

    }).catch(function (e) {
      container.__entityMounted = false;
      if (window.console) console.warn("[entity] load failed " + url, e);
    });
  };

  // warm the cache for an entity that will be shown later
  window.mountEntity.prefetch = function (url) { fetchDoc(url).catch(function () { delete cache[url]; }); };

})();
