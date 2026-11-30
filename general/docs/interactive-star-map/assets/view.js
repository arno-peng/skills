"use strict";

(() => {
  const el = id => document.getElementById(id);
  const graph = StarMap.graph(JSON.parse(el("graph-data").textContent));
  const root = graph.data.rootId;
  const world = el("scene"), canvas = el("sky"), dock = el("dock");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const sky = StarSky.create(canvas, graph, reduced, measureInsets);
  const typeNames = {
    data: "数据", call: "调用", trigger: "触发", dependency: "依赖", thought: "关系",
    cause: "因果", prerequisite: "前提", supports: "支持", opposes: "反对", relates: "关联"
  };
  const fieldNames = { input: "输入", process: "处理", output: "输出", thread: "线程", device: "执行侧", bottleneck: "卡点" };
  const kindNames = { cluster: "星团", operation: "操作", event: "入口", state: "结果", concept: "概念" };
  const claimNames = { fact: "事实", inferred: "推断", unknown: "未知" };
  const processorNames = { cpu: "CPU", mixed: "CPU → GPU", gpu: "GPU", device: "设备固件", "host-device": "主机 ↔ 设备" };
  const bottleneckNames = { lock: "等锁", files: "文件读写", cpu: "CPU 计算", upload: "纹理上传", gpu: "GPU 绘制",
    network: "网络等待", trigger: "触发与防抖", device: "设备处理与回执" };
  const labels = new Map(), streams = new Map(), packets = new Map(), gestures = new Map();
  const ambientPlans = new Map();
  const captionStates = new WeakMap();
  const placementsByLabel = new WeakMap();
  const bottleneckNodes = new Set([...graph.nodes.values()].filter(node => node.details?.bottleneck)
    .flatMap(node => graph.path(node.id)));
  const selectedNotes = new Map();
  const notesKey = "interactive-star-map:" + StarMap.hash(graph.data.title + "/" + root);
  let scope = root, selected = root, hoverId = null;
  let playing = null, lastStep = null, detached = false, paused = false;
  let detailOpen = false, traceCollapsed = false, page = "概览", overlapping = false;
  let gestureMoved = false, pinchDistance = 0, tap = null;
  let motionTime = 0, previewElapsed = 0, previousFrame = null;

  try {
    const saved = JSON.parse(localStorage.getItem(notesKey) || "{}");
    for (const [key, text] of Object.entries(saved)) if (typeof text === "string") selectedNotes.set(key, text);
  } catch { /* Notes remain available in this session. */ }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, fn, className = "control") {
    const control = element("button", text, className);
    control.type = "button";
    control.addEventListener("click", fn);
    return control;
  }

  function titleOf(id) { return graph.nodes.get(id).label; }
  function isInside(ancestor, id) { return graph.path(id).includes(ancestor); }
  function tier(id) { return ["domain", "area", "route", "phase"][Math.min(3, graph.path(id).length - 2)]; }

  function measureInsets(bounds) {
    const hero = world.querySelector(".hero");
    const crumb = el("level-nav");
    const mast = world.querySelector(".mast");
    const top = Math.max(mast.getBoundingClientRect().bottom,
      hero.getBoundingClientRect().bottom, crumb.getBoundingClientRect().bottom) - bounds.top + 9;
    if (dock.hidden || dock.dataset.content === "collapsed") return { top, panel: null };
    const r = dock.getBoundingClientRect();
    return { top, panel: { x: r.left - bounds.left, y: r.top - bounds.top, w: r.width, h: r.height } };
  }

  function updateCrumbs() {
    const ids = graph.path(scope).slice(1);
    const crumbs = el("crumbs");
    crumbs.replaceChildren();
    for (const id of ids) {
      if (id !== ids[0]) crumbs.append(element("span", "›", "level-chevron"));
      const crumb = button(titleOf(id), () => browse(id), "control level-label");
      if (id === scope) crumb.setAttribute("aria-current", "location");
      crumbs.append(crumb);
    }
    el("level-nav").hidden = !ids.length;
    el("up").hidden = scope === root && selected === root;
    el("overview").setAttribute("aria-pressed", String(scope === root && selected === root));
    world.classList.toggle("detail-focus", scope !== root && (graph.children.get(scope)?.length || 0) > 3);
  }

  function claimList(container, claims) {
    if (!claims?.length) return;
    const list = element("ul", undefined, "claims");
    for (const claim of claims) {
      const item = element("li", "[" + claimNames[claim.status] + "] " + claim.text);
      if (claim.note) item.append(element("small", claim.note));
      for (const sourceId of claim.sourceIds || []) {
        const source = graph.sources.get(sourceId);
        if (source) item.append(element("small", source.locator + (source.excerpt ? " · " + source.excerpt : "")));
      }
      list.append(item);
    }
    container.append(list);
  }

  function disclosure(label, content) {
    const block = element("details");
    block.append(element("summary", label), content);
    return block;
  }

  function facts(entries, className) {
    const list = element("dl", undefined, className);
    for (const [label, value] of entries) {
      if (value === undefined || value === "") continue;
      const cell = element("div");
      const body = typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
      cell.append(element("dt", label), element("dd", body));
      list.append(cell);
    }
    return list;
  }

  function describeRoute(edge, direction) {
    const other = graph.endpoint(edge, direction === "in" ? "from" : "to");
    const from = graph.ports.get(edge.from), to = graph.ports.get(edge.to);
    const type = typeNames[edge.relation || edge.kind];
    const detail = from && to ? from.label + " → " + to.label + " · " + from.payloadType : edge.label;
    return { other, label: (direction === "in" ? "← " : "→ ") + titleOf(other),
      detail: type + " · " + (from ? edge.label + " · " : "") + detail + (edge.condition ? " · " + edge.condition : "") };
  }

  function routeButton(edge, direction, destination) {
    const info = describeRoute(edge, direction);
    const item = button(info.label, () => follow(edge, direction, destination));
    item.dataset.edgeId = edge.id;
    item.dataset.direction = direction;
    item.append(element("small", info.detail));
    return item;
  }

  function routesForNode(id) {
    const routes = { in: [], out: [] };
    for (const edge of graph.edges.values()) {
      const from = isInside(id, graph.endpoint(edge, "from")), to = isInside(id, graph.endpoint(edge, "to"));
      if (from !== to) routes[from ? "out" : "in"].push(edge);
    }
    return routes;
  }

  function inputOutput(node, routes) {
    const sides = ["in", "out"];
    const ports = sides.map(side => {
      const own = [...graph.ports.values()].filter(port => port.nodeId === node.id && port.direction === side);
      const crossed = routes[side].map(edge => graph.ports.get(side === "in" ? edge.to : edge.from)).filter(Boolean);
      const cards = new Map();
      for (const port of new Set(own.concat(crossed))) {
        const key = JSON.stringify([port.label, port.payloadType, port.fields]);
        if (!cards.has(key)) cards.set(key, []);
        cards.get(key).push(port);
      }
      return [...cards.values()];
    });
    const descriptions = [node.details?.input, node.details?.output];
    if (ports.every(items => !items.length) && descriptions.every(value => !value)) return null;
    const result = element("div", undefined, "io-cards");
    const toggle = element("div", undefined, "io-switch");
    toggle.setAttribute("role", "group");
    toggle.setAttribute("aria-label", "数据方向");
    const query = element("div", undefined, "io-cards");
    const names = ["输入数据", "输出数据"];
    const controls = names.map((label, index) => button(label, () => show(index)));
    function show(index) {
      controls.forEach((control, i) => control.setAttribute("aria-pressed", String(i === index)));
      query.replaceChildren();
      if (descriptions[index]) query.append(element("p", descriptions[index], "summary"));
      const plans = index === 0 && node.kind === "cluster"
        ? [...graph.scenarios.values()].map(scenario => [scenario, StarMap.overviewPlan(graph, scenario, node.id)]) : [];
      for (const group of ports[index]) {
        const [port] = group;
        const card = element("article", undefined, "io-card");
        card.append(element("h3", port.label), element("code", port.payloadType, "io-type"));
        if (port.fields) card.append(facts(Object.entries(port.fields), "io-parameters"));
        if (plans.length) {
          const replays = element("div", undefined, "inlet-replays");
          for (const [scenario, plan] of plans) {
            const entry = group.find(inlet => StarMap.inletPlan(graph, plan, node.id, inlet.id));
            if (entry) {
              const control = button("▶ 回放 · " + scenario.label, () => start(scenario.id, true, { scope: node.id, portId: entry.id }));
              control.setAttribute("aria-label", "从此输入回放 · " + scenario.label);
              replays.append(control);
            }
          }
          if (replays.children.length) card.append(replays);
        }
        query.append(card);
      }
      if (!query.children.length) query.append(element("p", "本层未定义" + names[index], "summary"));
    }
    toggle.append(...controls);
    result.append(toggle, query);
    show(ports[0].length || descriptions[0] ? 0 : 1);
    return result;
  }

  function inspectorPages(node) {
    const data = node.details || {};
    const children = graph.children.get(node.id) || [];
    const overview = element("section", undefined, "inspector-page");
    if (data.processor || data.device) {
      const sides = element("p", undefined, "processor");
      sides.append(element("span", "执行侧"), element("strong", data.processor ? processorNames[data.processor.kind] : String(data.device)));
      if (data.processor) {
        sides.dataset.processor = data.processor.kind;
        const detail = data.processor.detail || data.device;
        if (detail) sides.append(element("span", detail, "processor-detail"));
      }
      overview.append(sides);
    }
    if (data.bottleneck) {
      const card = element("section", undefined, "bottleneck");
      const heading = element("p", undefined, "bottleneck-kinds");
      heading.append(element("strong", "卡点"));
      const { kinds = [], reason = data.bottleneck } = data.bottleneck;
      for (const kind of kinds) heading.append(element("span", bottleneckNames[kind], "bottleneck-type"));
      card.append(heading, element("p", reason));
      overview.append(card);
    }
    if (data.summary) overview.append(element("p", String(data.summary), "summary"));
    const brief = Object.entries(data).filter(([key]) => ["input", "process", "output"].includes(key));
    if (brief.length) overview.append(facts(brief.map(([key, value]) => [fieldNames[key], value]), "overview-flow"));
    if (data.thread) {
      const list = element("ul", undefined, "chips");
      for (const thread of [data.thread].flat()) list.append(element("li", String(thread)));
      overview.append(list);
    }
    const entries = [...graph.scenarios.values()].filter(scenario => scenario.entryNodeId === node.id);
    if (entries.length) {
      const starts = element("div", undefined, "child-list");
      for (const scenario of entries) starts.append(button("▶ " + scenario.label, () => start(scenario.id)));
      overview.append(starts);
    }
    if (children.length) {
      const next = element("div", undefined, "child-list");
      next.setAttribute("aria-label", "下一级星团");
      for (const child of children) next.append(button(titleOf(child) + " ›", () => browse(child)));
      overview.append(next);
    }
    const pages = [["概览", overview]];
    const routes = routesForNode(node.id);
    const io = inputOutput(node, routes);
    if (io) {
      const section = element("section", undefined, "inspector-page");
      section.append(io);
      pages.push(["数据", section]);
    }
    if (routes.in.length || routes.out.length) {
      const section = element("section", undefined, "inspector-page");
      for (const [direction, edges] of Object.entries(routes)) {
        if (!edges.length) continue;
        const list = element("div", undefined, "exchange-list");
        for (const edge of edges) {
          list.append(routeButton(edge, direction));
          if (edge.claims?.length) {
            const evidence = element("div");
            claimList(evidence, edge.claims);
            list.append(disclosure("来源", evidence));
          }
        }
        section.append(disclosure(direction === "in" ? "流入" : "流出", list));
        section.lastElementChild.open = true;
      }
      pages.push(["接口", section]);
    }
    const extra = Object.entries(data).filter(([key]) => !["summary", "processor", ...Object.keys(fieldNames)].includes(key));
    if (extra.length || node.claims?.length) {
      const section = element("section", undefined, "inspector-page");
      if (extra.length) section.append(facts(extra, "inspector-facts"));
      claimList(section, node.claims);
      pages.push(["实现", section]);
    }
    const notes = element("section", undefined, "inspector-page");
    const note = element("textarea");
    note.value = selectedNotes.get(node.id) || "";
    note.placeholder = "记下这个星团的观察";
    note.setAttribute("aria-label", "星图笔记");
    const status = element("span", "", "note-status");
    notes.append(note, button("保存笔记", () => {
      selectedNotes.set(node.id, note.value);
      try {
        localStorage.setItem(notesKey, JSON.stringify(Object.fromEntries(selectedNotes)));
        status.textContent = "已保存在当前浏览器";
      } catch { status.textContent = "已保存在当前打开的页面"; }
    }), status);
    pages.push(["笔记", notes]);
    return pages;
  }

  function updateDetails() {
    const node = graph.nodes.get(selected);
    const pages = inspectorPages(node);
    const tabs = el("inspector-tabs"), details = el("details");
    el("selected").textContent = node.label;
    el("inspector-location").textContent = kindNames[node.kind];
    dock.style.setProperty("--tone", graph.positions.get(selected).color);
    if (!pages.some(([name]) => name === page) && page !== "跟踪") page = "概览";
    tabs.replaceChildren();
    details.replaceChildren();
    for (const [name, content] of pages) {
      const tab = button(name, () => showPage(name));
      tab.dataset.page = name;
      tabs.append(tab);
      content.dataset.page = name;
      details.append(content);
    }
    if (playing) {
      const traceTab = button("跟踪", () => showPage("跟踪"));
      traceTab.dataset.page = "跟踪";
      tabs.append(traceTab);
    }
    syncInspector();
  }

  function showPage(name) {
    page = name;
    traceCollapsed = false;
    if (name !== "跟踪") el("details").scrollTop = 0;
    syncInspector();
  }

  function syncInspector() {
    const trace = playing && !detached;
    const showTrace = trace && (!detailOpen || page === "跟踪");
    const collapsed = showTrace && traceCollapsed;
    dock.hidden = !detailOpen && !trace;
    dock.dataset.content = collapsed ? "collapsed" : showTrace && !detailOpen ? "trace" : "details";
    dock.classList.toggle("dock-left", !detailOpen);
    el("inspector-header").hidden = !detailOpen || collapsed;
    el("inspector-tabs").hidden = !detailOpen || collapsed;
    el("details").hidden = !detailOpen || showTrace;
    for (const content of el("details").children) content.hidden = content.dataset.page !== page;
    for (const tab of el("inspector-tabs").children) tab.setAttribute("aria-pressed", String(tab.dataset.page === page));
    el("player").hidden = !showTrace || collapsed;
    el("trace-expand").hidden = !collapsed;
    el("toggle").setAttribute("aria-expanded", String(!collapsed));
    el("trace-expand").setAttribute("aria-expanded", String(!collapsed));
  }

  function dismissRoutes() { el("routes").hidden = true; }

  function setFocus(nextScope, node, now, duration = 740) {
    const changesScope = nextScope !== scope;
    if (changesScope) {
      scope = nextScope;
      dismissRoutes();
      hoverId = null;
      el("tip").hidden = true;
    }
    if (changesScope || node !== selected) {
      selected = node;
      updateCrumbs();
    }
    if (changesScope && duration !== null) sky.focus(scope, now, duration);
  }

  function browse(id, visibleOnly = false) {
    if (visibleOnly) id = graph.represent(id, scope).id;
    if (!graph.nodes.has(id)) return;
    detachPlayback();
    dismissRoutes();
    showFollowChoices(false);
    detailOpen = id !== root;
    page = "概览";
    previewElapsed = 0;
    const now = performance.now();
    const nextScope = graph.scopeOf(id);
    const changesScope = nextScope !== scope;
    // Measure the updated panel and breadcrumbs when the flight begins.
    setFocus(nextScope, id, now, null);
    if (detailOpen) updateDetails();
    else syncInspector();
    if (changesScope) sky.focus(scope, now, 740);
  }

  function follow(edge, direction, destination) {
    browse(destination || describeRoute(edge, direction).other);
    el("selected").focus({ preventScroll: true });
  }

  function routesFor(bundle) {
    return bundle.edges.map(edge => {
      let direction = bundle.from.local ? "out" : "in";
      if (selected !== scope && isInside(selected, graph.endpoint(edge, "to"))) direction = "in";
      return { edge, direction, destination: direction === "in" ? bundle.from.id : bundle.to.id };
    });
  }

  function linkAt(bundles, x, y) {
    const routes = bundles.flatMap(routesFor);
    const destinations = new Set(routes.map(route => route.destination));
    if (destinations.size === 1 && (routes.length === 1 || bundles.length === 1)) {
      const { edge, direction, destination } = routes[0];
      follow(edge, direction, destination);
      return;
    }
    const picker = el("routes");
    picker.replaceChildren();
    picker.append(element("p", "选择星辉"), ...routes.map(({ edge, direction, destination }) => routeButton(edge, direction, destination)));
    picker.hidden = false;
    picker.setAttribute("role", "group");
    picker.setAttribute("aria-label", "选择星辉");
    picker.style.left = Math.max(8, Math.min(x - 30, canvas.clientWidth - picker.offsetWidth - 8)) + "px";
    const below = y + 13, above = y - picker.offsetHeight - 13;
    picker.style.top = Math.max(8, below + picker.offsetHeight <= canvas.clientHeight - 8 ? below : above) + "px";
    picker.querySelector("button").focus({ preventScroll: true });
  }

  function overlap(a, b) {
    return a.x < b.x + b.w + 4 && a.x + a.w + 4 > b.x && a.y < b.y + b.h + 3 && a.y + a.h + 3 > b.y;
  }

  function position(button, x, y, opacity, scale = 1) {
    const transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px) translateX(-50%) scale(" + scale.toFixed(3) + ")";
    if (button.style.transform !== transform) button.style.transform = transform;
    if (button.style.opacity !== String(opacity)) button.style.opacity = String(opacity);
    if (button.hidden) button.hidden = false;
  }

  // Give newly available space time to settle before revealing a label.
  function captionOpacity(label, target, now, delay = 180) {
    if (target <= 0) {
      captionStates.delete(label);
      return 0;
    }
    const clearSince = captionStates.get(label) ?? now;
    captionStates.set(label, clearSince);
    return now - clearSince >= delay || reduced.matches ? target : 0;
  }

  function pinnedPlacement(label, candidates, key, now, fits, settled = true) {
    let state = placementsByLabel.get(label);
    if ((!state || state.key !== key) && !settled) return { box: candidates[0], available: false };
    if (!state || state.key !== key) {
      const preferred = candidates.findIndex(fits);
      state = { key, index: Math.max(0, preferred), blockedAt: null };
      placementsByLabel.set(label, state);
    }
    let box = candidates[state.index];
    if (fits(box)) {
      state.blockedAt = null;
      return { box, available: true };
    }
    if (state.blockedAt === null) state.blockedAt = now;
    if (settled && now - state.blockedAt >= 520) {
      const preferred = candidates.findIndex(fits);
      if (preferred >= 0) {
        state.index = preferred;
        state.blockedAt = null;
        box = candidates[preferred];
        return { box, available: true };
      }
    }
    return { box, available: false };
  }

  function labelInteraction(label, available) {
    label.style.pointerEvents = available ? "" : "none";
    label.tabIndex = available ? 0 : -1;
    label.setAttribute("aria-hidden", String(!available && document.activeElement !== label));
  }

  function placementKey(frame) {
    const { top, bottom, left, right } = frame.frame;
    return [scope, frame.width, frame.height, Math.round(top), Math.round(bottom), Math.round(left), Math.round(right)].join("/");
  }

  function plotLabels(frame, occupied, now, selection) {
    const { width, height, nodes } = frame;
    const layoutKey = placementKey(frame);
    const visible = [...nodes.values()].filter(entry => entry.visible && entry.navigable &&
      entry.x >= -18 && entry.x <= width + 18 && entry.y > 18 && entry.y < height + 18);
    visible.sort((a, b) => Number(b.id === selection) - Number(a.id === selection) ||
      Number(b.local) - Number(a.local) || Number(b.node.kind === "cluster") - Number(a.node.kind === "cluster") ||
      a.id.localeCompare(b.id));
    const shown = new Set();
    for (const entry of visible) {
      const { id, node, appearance } = entry;
      const cluster = node.kind === "cluster";
      if (!labels.has(id)) {
        const control = button(undefined, () => browse(id, true), cluster ? "nebula-name aggregate-" + tier(id)
          : "star" + (node.kind === "state" ? " kind-endpoint" : node.kind === "event" ? " kind-port" : ""));
        control.dataset.nodeId = id;
        control.setAttribute("aria-label", node.label);
        if (bottleneckNodes.has(id)) control.title = node.label + " · 含卡点";
        control.style.setProperty("--tone", entry.location.color);
        if (cluster) {
          control.append(element("span", node.label, "nebula-label"));
          const children = graph.children.get(id) || [];
          if (children.length) {
            const unit = children.every(child => graph.nodes.get(child).kind !== "cluster") ? "步骤" : "星团";
            control.append(element("span", children.length + " " + unit, "nebula-tier"));
          }
        } else {
          control.caption = element("span", node.label, "star-caption");
          control.append(element("span", undefined, "star-core"), control.caption);
        }
        if (bottleneckNodes.has(id)) control.append(element("span", "◆", cluster ? "nebula-risk" : "star-risk"));
        el("labels").append(control);
        labels.set(id, control);
      }
      const label = labels.get(id);
      label.hidden = false;
      label.dataset.preview = String(entry.role === "preview");
      label.setAttribute("aria-pressed", String(selection === id));
      label.classList.toggle("trace-lit", entry.role === "focus" && Boolean(playing && !detached));
      const scale = appearance.captionScale;
      if (label.measureWidth !== width) {
        label.measureWidth = width;
        label.fullWidth = label.offsetWidth;
        label.fullHeight = label.offsetHeight;
      }
      const w = label.fullWidth * scale, h = label.fullHeight * scale;
      const x = StarMap.clamp(entry.x, w / 2 + 5, width - w / 2 - 5);
      const y = cluster ? entry.y + appearance.captionOffset : entry.y - 12;
      const box = { x: x - w / 2, y: cluster ? y : y + 24 * scale, w, h: cluster ? h : Math.max(13, h - 22 * scale) };
      const alternate = { ...box, y: entry.y - appearance.captionOffset - h };
      const choices = cluster ? [box, alternate] : [box];
      const fits = rect => rect.y >= frame.frame.top - 4 && rect.y + rect.h <= frame.frame.bottom + 24 &&
        !occupied.some(hit => overlap(hit, rect));
      const { box: caption, available } = pinnedPlacement(label, choices, layoutKey, now, fits, frame.settled);
      const target = available ? appearance.captionOpacity : 0;
      const opacity = captionOpacity(label, target, now);
      if (label.caption) {
        const faded = String(opacity);
        if (label.caption.style.opacity !== faded) label.caption.style.opacity = faded;
        label.classList.toggle("caption-muted", opacity === 0);
      }
      position(label, x, cluster ? caption.y : y, cluster ? opacity : appearance.captionOpacity, scale);
      labelInteraction(label, Boolean(opacity) || !cluster);
      if (available) occupied.push(caption);
      shown.add(id);
    }
    for (const [id, label] of labels) {
      if (shown.has(id) || label.hidden) continue;
      label.hidden = true;
      captionStates.delete(label);
    }
  }

  function plotStreams(frame, occupied, now, calm) {
    const shown = new Set();
    const layoutKey = placementKey(frame);
    const portals = [...frame.paths].filter(([, curve]) => curve.outer);
    portals.sort(([a], [b]) => a.localeCompare(b));
    for (const [id, curve] of portals) {
      const { outer, bundle, color } = curve;
      const incoming = !bundle.from.local;
      const target = incoming ? bundle.from.id : bundle.to.id;
      if (!streams.has(id)) {
        const record = { curve };
        const control = button(undefined, () => {
          const { bundle, outer } = record.curve;
          linkAt([bundle], outer.x, outer.y);
        }, "nebula-name stream-label");
        control.append(element("small", incoming ? "流入" : "流出"), element("span", titleOf(target)));
        control.setAttribute("aria-label", (incoming ? "流入 · " : "流出 · ") + titleOf(target));
        control.style.setProperty("--tone", color);
        control.style.setProperty("--stream-border", color + "59");
        record.control = control;
        streams.set(id, record);
        el("streams").append(control);
      }
      const record = streams.get(id);
      record.curve = curve;
      const label = record.control;
      label.hidden = false;
      label.classList.toggle("short-port", frame.width <= 440);
      const w = label.offsetWidth, h = label.offsetHeight;
      const x = StarMap.clamp(outer.x, w / 2 + 5, frame.width - w / 2 - 5);
      const desired = outer.y + 9;
      const clampX = value => StarMap.clamp(value, 5, frame.width - w - 5);
      const rows = [desired, outer.y - h - 7, desired + 19, outer.y - h - 29, outer.y - h - 47];
      const shift = Math.min(54, w * .48);
      const columns = [x - w / 2, x - w / 2 + shift, x - w / 2 - shift,
        x + 10, x - w - 10, x + 35, x - w - 35].map(clampX);
      const placements = rows.flatMap(y => columns.map(left =>
        ({ x: left, y: StarMap.clamp(y, frame.frame.top, frame.frame.bottom - h), w, h })));
      const { box: rect, available } = pinnedPlacement(label, placements, layoutKey, now,
        candidate => !occupied.some(hit => overlap(candidate, hit)), frame.settled);
      const opacity = captionOpacity(label, available ? (!calm && curve.active ? 1 : .76) : 0, now);
      position(label, rect.x + rect.w / 2, rect.y, opacity);
      labelInteraction(label, Boolean(opacity));
      if (available) occupied.push(rect);
      shown.add(id);
    }
    for (const [id, { control }] of streams) {
      if (shown.has(id) || control.hidden) continue;
      control.hidden = true;
      captionStates.delete(control);
    }
  }

  function plotPackets(frame, occupied, now) {
    const active = new Set();
    for (const packet of frame.packets) {
      // The same payload keeps its label while the camera crosses levels.
      const key = JSON.stringify([packet.id, packet.edgeId, packet.label]);
      active.add(key);
      if (!packets.has(key)) {
        const label = element("div", packet.label, "packet-label");
        el("packets").append(label);
        packets.set(key, { label, lastSeen: now });
      }
      const record = packets.get(key);
      const { label } = record;
      record.lastSeen = now;
      label.style.setProperty("--label-border", packet.color + "92");
      const w = label.offsetWidth, h = label.offsetHeight;
      const rect = { x: packet.x - w / 2, y: packet.y - h - 9, w, h };
      const allowed = rect.x >= 6 && rect.x + w <= frame.width - 6 && rect.y >= frame.frame.top &&
        rect.y + h <= frame.frame.bottom && !occupied.some(hit => overlap(hit, rect));
      const opacity = captionOpacity(label, allowed ? 1 : 0, now, 210);
      position(label, packet.x, rect.y, opacity);
      if (allowed) occupied.push(rect);
    }
    for (const [key, { label, lastSeen }] of packets) {
      if (active.has(key)) continue;
      label.style.opacity = String(captionOpacity(label, 0, now));
      if (now - lastSeen > 340) {
        label.remove();
        packets.delete(key);
      }
    }
  }

  function plotCue(frame, step, occupied, now) {
    const cue = el("cue");
    const target = step?.node && frame.nodes.get(graph.represent(step.node, scope).id);
    if (!target?.visible || !["event", "join", "finish"].includes(step.kind)) {
      cue.style.opacity = String(captionOpacity(cue, 0, now));
      return;
    }
    cue.hidden = false;
    const title = (step.kind === "finish" ? "✓ " : "") + step.label;
    if (cue.textContent !== title) {
      cue.textContent = title;
      captionStates.delete(cue);
    }
    cue.dataset.step = step.kind;
    const w = cue.offsetWidth, h = cue.offsetHeight;
    const x = StarMap.clamp(target.x, w / 2 + 6, frame.width - w / 2 - 6);
    const y = target.y - h - 19;
    const rect = { x: x - w / 2, y, w, h };
    const allowed = y >= frame.frame.top && !occupied.some(hit => overlap(hit, rect));
    position(cue, x, y, captionOpacity(cue, allowed ? 1 : 0, now, 210));
  }

  function showFollowChoices(open) {
    el("follow-choices").hidden = !open;
    const resume = el("follow-choices").querySelector(".resume-follow");
    if (resume) resume.hidden = playing?.phase !== "paused";
    el("follow-route").setAttribute("aria-expanded", String(open));
  }

  function updatePlayer(text) {
    if (!playing) return;
    el("play").textContent = playing.phase === "playing" ? "暂停" : playing.phase === "done" ? "重播" : "继续";
    if (text !== undefined) {
      el("status").textContent = text;
      el("status").title = text;
    }
    const percent = StarMap.clamp(playing.elapsed / playing.timeline.total, 0, 1);
    el("progress").setAttribute("aria-valuenow", String(Math.floor(percent * 100)));
    el("progress").firstElementChild.style.transform = "scaleX(" + percent.toFixed(4) + ")";
    for (const control of el("trace-choices").children) control.setAttribute("aria-pressed", String(control.dataset.scenario === playing.scenario.id));
  }

  function start(id, overview = false, inlet = null) {
    const scenario = graph.scenarios.get(id);
    if (!scenario) return;
    const now = performance.now();
    const plan = overview ? StarMap.overviewPlan(graph, scenario, inlet?.scope) : StarMap.plan(graph, scenario);
    const timeline = inlet ? StarMap.inletPlan(graph, plan, inlet.scope, inlet.portId) : plan;
    if (!timeline?.total) return;
    const initialScope = inlet?.scope || root;
    playing = { scenario, timeline, overview, inlet, elapsed: 0, phase: "playing" };
    el("trace-evidence").hidden = !timeline.steps.some(step => step.claims?.length);
    detached = false;
    paused = false;
    detailOpen = false;
    traceCollapsed = false;
    page = "跟踪";
    lastStep = null;
    dismissRoutes();
    showFollowChoices(false);
    setFocus(initialScope, initialScope, now, 0);
    if (!inlet) sky.focus(root, now, 0);
    el("trace-heading").textContent = inlet ? "从输入回放" : overview ? "全景演示" : "跟踪一份数据";
    el("trace-choices").hidden = Boolean(inlet);
    updatePlayer(scenario.label);
    syncMotion();
    syncInspector();
  }

  function pause() {
    if (!playing || playing.phase !== "playing") return;
    playing.phase = "paused";
    sky.freeze(performance.now());
    updatePlayer("已暂停 · 数据和镜头停在当前位置");
  }

  function detachPlayback() {
    if (!playing || detached) return;
    pause();
    detached = true;
    if (page === "跟踪") page = "概览";
    sky.cancel(performance.now());
    syncInspector();
  }

  function playbackTarget(step) {
    const nextScope = playing.inlet?.scope || (playing.overview ? root : step.scope);
    const projection = playing.overview && step.node ? graph.represent(step.node, nextScope) : null;
    const node = projection ? (projection.local ? projection.id : nextScope) : step.node;
    return { scope: nextScope, node: node || nextScope };
  }

  function togglePlayer() {
    if (!playing) return;
    if (playing.phase === "playing") pause();
    else if (playing.phase === "done") start(playing.scenario.id, playing.overview, playing.inlet);
    else {
      const now = performance.now();
      if (detached) {
        const target = playbackTarget(StarMap.at(playing.timeline, playing.elapsed));
        setFocus(target.scope, target.node, now, 0);
        sky.focus(target.scope, now, 0);
        detailOpen = false;
        lastStep = null;
      } else sky.resume(now);
      detached = false;
      paused = false;
      playing.phase = "playing";
      updatePlayer();
      syncMotion();
      syncInspector();
    }
  }

  function sceneAt(step, elapsed, id = "main") {
    const ms = Math.max(0, elapsed - step.start);
    if (step.kind === "illuminate") {
      return { traces: [], activeNodes: [], glows: [{ ...step.glow,
        progress: StarMap.clamp(ms / (step.ms * .84), 0, 1), strength: 1 }] };
    }
    if (step.kind === "camera" && step.carry) {
      return { traces: [], activeNodes: [{ id: step.carry.node, kind: "transfer" }], carry: { ...step.carry, id } };
    }
    if (step.kind === "parallel") {
      const tracks = step.branches.filter(branch => ms < branch.actions.total).map(branch =>
        sceneAt(StarMap.at(branch.actions, ms), ms, id + "/" + branch.id));
      return { traces: tracks.flatMap(track => track.traces), activeNodes: tracks.flatMap(track => track.activeNodes),
        glows: tracks.flatMap(track => track.glows || []) };
    }
    const traces = step.edge ? [{ edge: step.edge, id, label: step.label,
      progress: step.kind === "transfer" ? StarMap.clamp(ms / step.ms, 0, 1) : null }] : [];
    const glows = step.departure ? [{ ...step.departure, progress: 1,
      strength: 1 - StarMap.clamp(ms / (step.ms * .52), 0, 1) }] : [];
    return { traces, glows, activeNodes: step.node ? [{ id: step.node, kind: step.kind }] : [] };
  }

  function ambientPlan() {
    if (ambientPlans.has(scope)) return ambientPlans.get(scope);
    const playlist = graph.data.layout?.overviewScenarios;
    if (playlist) {
      const timeline = StarMap.overviewPlan(graph, playlist.map(id => graph.scenarios.get(id)), scope);
      if (timeline.total) {
        ambientPlans.set(scope, timeline);
        return timeline;
      }
    }
    const scenarios = [graph.defaultScenario, ...graph.scenarios.values()].filter(Boolean);
    let timeline = null;
    for (const scenario of new Set(scenarios)) {
      const plan = StarMap.overviewPlan(graph, scenario, scope);
      if (!plan.total) continue;
      timeline = plan;
      break;
    }
    ambientPlans.set(scope, timeline);
    return timeline;
  }

  function updateFrame(now) {
    const delta = previousFrame === null ? 0 : StarMap.clamp(now - previousFrame, 0, 64);
    previousFrame = now;
    if (!paused && (detached || playing?.phase !== "paused")) {
      motionTime += delta / 1000;
      previewElapsed += delta;
    }
    let step, trace = { traces: [], activeNodes: [] };
    if (playing && !detached) {
      if (playing.phase === "playing") {
        playing.elapsed += delta;
        if (playing.elapsed >= playing.timeline.total) {
          if (!playing.inlet && playing.scenario.loop !== false) {
            playing.elapsed = 0;
            setFocus(root, root, now, 660);
            lastStep = null;
          } else {
            playing.elapsed = playing.timeline.total;
            playing.phase = "done";
          }
        }
      }
      step = StarMap.at(playing.timeline, playing.elapsed);
      if (step !== lastStep) {
        lastStep = step;
        const target = playbackTarget(step);
        setFocus(target.scope, target.node, now, step.kind === "camera" ? step.ms : 420);
        updatePlayer(step.label);
        const traceEvidence = el("trace-evidence");
        traceEvidence.replaceChildren();
        if (step.claims?.length) {
          const sources = element("div", undefined, "trace-source-content");
          claimList(sources, step.claims);
          traceEvidence.append(disclosure("本步来源", sources));
        }
      } else if (playing.phase === "playing") updatePlayer();
      else if (playing.phase === "done") updatePlayer(step.label);
      trace = sceneAt(step, playing.elapsed);
    } else if (!reduced.matches) {
      const ambient = ambientPlan();
      if (ambient) {
        const elapsed = previewElapsed % ambient.total;
        step = StarMap.at(ambient, elapsed);
        trace = sceneAt(step, elapsed);
      }
    }
    const guided = Boolean(playing && !detached && !playing.overview);
    const aggregate = scope === root || graph.children.get(scope)?.some(id => graph.nodes.get(id).kind === "cluster");
    const calm = !guided && aggregate;
    const selection = calm && playing?.overview && !detached ? scope : selected;
    if (calm) {
      trace = { ...trace, activeNodes: [], traces: trace.traces.filter(({ edge, progress }) => progress !== null &&
        graph.represent(graph.endpoint(edge, "from"), scope).id !== graph.represent(graph.endpoint(edge, "to"), scope).id) };
    }
    const frame = sky.render(now, { selected: selection, hoverId, ...trace, motion: motionTime, calm,
      guided, overlapLayers: overlapping, held: guided && playing.phase === "paused" });
    if (frame.width) {
      const occupied = frame.frame.panel ? [frame.frame.panel] : [];
      plotLabels(frame, occupied, now, selection);
      plotStreams(frame, occupied, now, calm);
      plotPackets(frame, occupied, now);
      plotCue(frame, detailOpen || calm ? null : step, occupied, now);
    }
    requestAnimationFrame(updateFrame);
  }

  function localPoint(event) {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  canvas.addEventListener("pointerdown", event => {
    dismissRoutes();
    showFollowChoices(false);
    if (!gestures.size) {
      gestureMoved = false;
      tap = null;
    }
    gestures.set(event.pointerId, localPoint(event));
    if (gestures.size === 2) {
      const [a, b] = gestures.values();
      pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      gestureMoved = true;
      detachPlayback();
    }
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", event => {
    const point = localPoint(event);
    const previous = gestures.get(event.pointerId);
    if (previous) {
      const motion = { x: (previous.motion?.x || 0) + point.x - previous.x, y: (previous.motion?.y || 0) + point.y - previous.y };
      gestures.set(event.pointerId, { ...point, motion });
      if (gestures.size === 2) {
        const [a, b] = gestures.values();
        const next = Math.hypot(a.x - b.x, a.y - b.y);
        if (next > 8 && pinchDistance > 8) sky.scale(next / pinchDistance);
        pinchDistance = next;
      } else if (gestureMoved || Math.hypot(motion.x, motion.y) > 4) {
        if (!gestureMoved) detachPlayback();
        sky.orbit(gestureMoved ? point.x - previous.x : motion.x, gestureMoved ? point.y - previous.y : motion.y);
        gestureMoved = true;
        canvas.classList.add("dragging");
      }
      el("tip").hidden = true;
      return;
    }
    if (event.pointerType !== "mouse") return;
    const hits = sky.hits(point.x, point.y, false);
    hoverId = hits[0]?.id || null;
    canvas.classList.toggle("on-stream", Boolean(hoverId || sky.starAt(point.x, point.y)));
    const tip = el("tip");
    tip.hidden = !hits.length;
    if (hits.length) {
      const options = hits.flatMap(routesFor);
      const { edge, direction } = options[0];
      tip.textContent = options.length > 1 ? options.length + " 条星辉"
        : (direction === "in" ? "流入 · " : "流出 · ") + edge.label + " · " + describeRoute(edge, direction).label;
      tip.style.transform = "translate(" + Math.max(3, Math.min(point.x + 12, canvas.clientWidth - tip.offsetWidth - 3))
        + "px," + Math.max(3, Math.min(point.y + 14, canvas.clientHeight - tip.offsetHeight - 3)) + "px)";
    }
  });

  canvas.addEventListener("pointerup", event => {
    if (!gestures.delete(event.pointerId)) return;
    canvas.classList.remove("dragging");
    if (!gestureMoved && !gestures.size) tap = { touch: event.pointerType === "touch" };
  });
  canvas.addEventListener("click", event => {
    if (!tap) return;
    const { touch } = tap;
    tap = null;
    const { x, y } = localPoint(event);
    const hits = sky.hits(x, y, touch);
    if (hits.length) linkAt(hits, x, y);
    else {
      const node = sky.starAt(x, y);
      if (node) browse(node, true);
    }
  });
  canvas.addEventListener("pointercancel", event => {
    tap = null;
    gestures.delete(event.pointerId);
    canvas.classList.remove("dragging");
  });
  canvas.addEventListener("pointerleave", () => {
    hoverId = null;
    el("tip").hidden = true;
  });

  function zoom(factor) {
    detachPlayback();
    sky.scale(factor);
  }

  function syncMotion() {
    const stopped = paused || playing?.phase === "paused" && !detached;
    el("motion").textContent = stopped ? "继续流动" : "暂停流动";
    el("motion").setAttribute("aria-pressed", String(stopped));
  }

  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * .0016));
  }, { passive: false });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      dismissRoutes();
      showFollowChoices(false);
      el("tip").hidden = true;
    }
    if (event.target !== canvas) return;
    const rotation = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
    if (!rotation) return;
    event.preventDefault();
    detachPlayback();
    sky.orbit(...rotation);
  });

  document.title = graph.data.title + " · 交互星图";
  el("mode").textContent = graph.data.mode === "code" ? "交互星图" : "思维星图";
  el("title").textContent = graph.data.title;
  if (graph.data.description) {
    el("intro").textContent = graph.data.description;
    el("intro").hidden = false;
  }
  canvas.tabIndex = 0;
  el("zoom-in").onclick = () => zoom(1.25);
  el("zoom-out").onclick = () => zoom(.8);
  el("up").onclick = () => browse(selected !== scope ? scope : graph.parent(scope));
  el("overview").onclick = () => browse(root);
  el("layer-toggle").onclick = () => {
    overlapping = !overlapping;
    el("layer-toggle").setAttribute("aria-pressed", String(overlapping));
  };
  el("motion").onclick = () => {
    if (playing && !detached && playing.phase !== "done") togglePlayer();
    else paused = !paused;
    syncMotion();
  };
  el("follow-route").onclick = () => showFollowChoices(el("follow-choices").hidden);
  el("close-detail").onclick = () => {
    detailOpen = false;
    syncInspector();
    canvas.focus({ preventScroll: true });
  };
  el("play").onclick = () => { togglePlayer(); syncMotion(); };
  el("replay").onclick = () => { if (playing) start(playing.scenario.id, playing.overview, playing.inlet); };
  el("toggle").onclick = () => { traceCollapsed = true; syncInspector(); };
  el("trace-expand").onclick = () => { traceCollapsed = false; syncInspector(); };

  if (graph.scenarios.size) {
    el("follow-route").hidden = false;
    for (const scenario of graph.scenarios.values()) {
      el("follow-choices").append(button(scenario.label, () => start(scenario.id)));
      const choice = button(scenario.label, () => start(scenario.id, playing?.overview));
      choice.dataset.scenario = scenario.id;
      el("trace-choices").append(choice);
    }
    el("follow-choices").append(button("全景演示", () => start(playing?.scenario.id || graph.defaultScenario.id, true)));
    el("follow-choices").append(button("继续当前跟随", () => {
      if (playing) togglePlayer();
      showFollowChoices(false);
    }, "control resume-follow"));
    const legend = el("legend");
    for (const [symbol, label, cls] of [["✦", "串行", "serial"], ["⑂", "并行", "parallel"], ["▤", "批处理", "batch"], ["◆", "卡点", "hot"]]) {
      const item = element("span");
      item.append(element("span", symbol, "swatch " + cls), element("span", label));
      legend.append(item);
    }
    legend.hidden = false;
  }

  updateCrumbs();
  syncInspector();
  requestAnimationFrame(updateFrame);
})();
