"use strict";

const StarSky = (() => {
  const { clamp, mix, v, hash } = StarMap;
  const TAU = 2 * Math.PI;
  const colorOfKind = {
    data: "#eda5ca", call: "#aebcf2", trigger: "#f7c787", dependency: "#bdafd8",
    cause: "#efc195", prerequisite: "#acb9f0", supports: "#acdec8",
    opposes: "#efa0ba", relates: "#bac4de"
  };
  const channels = new Map(), mistTextures = new Map(), glowTextures = new Map();
  const backdropTint = "#8693d4";
  const mistPalettes = {
    "#ffc281": [[192, 114, 114], [255, 226, 170], 51],
    "#f489be": [[137, 56, 142], [255, 171, 184], 64],
    "#9e9eff": [[96, 83, 206], [231, 182, 255], 38],
    "#5cedcf": [[45, 105, 180], [156, 247, 209], 19],
    "#88b7fa": [[45, 105, 180], [179, 217, 255], 66],
    "#8ceeb9": [[38, 118, 122], [171, 255, 208], 64],
    [backdropTint]: [[44, 62, 112], [134, 147, 212], 73]
  };
  function rgb(hex) {
    if (!channels.has(hex)) channels.set(hex, [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
    return channels.get(hex);
  }
  const rgba = (hex, alpha) => "rgba(" + rgb(hex).join(",") + "," + alpha + ")";
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function segmentDistance(point, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(point.x - a.x - dx * t, point.y - a.y - dy * t);
  }

  const pointOn = (curve, t) => {
    const u = 1 - t;
    const a = u ** 3, b = t ** 3, c = 3 * u * u * t, d = 3 * u * t * t;
    return v(a * curve.a.x + c * curve.c1.x + d * curve.c2.x + b * curve.b.x,
      a * curve.a.y + c * curve.c1.y + d * curve.c2.y + b * curve.b.y, 0);
  };

  function rng(seed) {
    let state = seed || 1;
    return () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
  }

  const smoothing = t => t * t * (3 - 2 * t);
  function cloudNoise(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const tx = x - ix, ty = y - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const sample = (u, v) => {
      const n = Math.imul(u + seed, 374761393) + Math.imul(v, 668265263);
      return ((Math.imul(n ^ (n >>> 13), 1274126177) >>> 10) & 65535) / 65535;
    };
    return mix(mix(sample(ix, iy), sample(ix + 1, iy), sx), mix(sample(ix, iy + 1), sample(ix + 1, iy + 1), sx), sy);
  }

  function cloudSprite(shadow, light, seed) {
    const image = document.createElement("canvas");
    const size = image.width = image.height = 168;
    const c = image.getContext("2d");
    const pixels = c.createImageData(size, size);
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const x = col / (size - 1) * 2 - 1, y = row / (size - 1) * 2 - 1;
        const curl = y + Math.sin(x * 4 + seed) * .14;
        const envelope = Math.max(0, 1 - x * x * 1.07 - curl * curl * 1.48 - y * y * .35);
        if (!envelope) continue;
        const billows = cloudNoise(x * 3.2, y * 4.6, seed);
        const detail = .50 * cloudNoise(x * 7.6 + billows, y * 9, seed + 1)
          + .32 * cloudNoise(x * 16, y * 18, seed + 2) + .18 * cloudNoise(x * 34, y * 37, seed + 3);
        const density = Math.max(0, billows * .69 + detail * .65 - .23) ** 1.34;
        const tint = clamp((billows - .24) * 1.08 + detail * .28, 0, 1);
        const at = (row * size + col) * 4;
        for (let i = 0; i < 3; i++) pixels.data[at + i] = mix(shadow[i], light[i], tint);
        pixels.data[at + 3] = Math.min(255, 202 * envelope ** 1.85 * density);
      }
    }
    c.putImageData(pixels, 0, 0);
    return image;
  }
  function mistTexture(color) {
    if (mistTextures.has(color)) return mistTextures.get(color);
    const tone = rgb(color);
    const [shadow, light, seed] = mistPalettes[color] ||
      [tone.map(channel => channel * .55), tone.map(channel => mix(channel, 255, .24)), hash(color) % 1024];
    const tile = cloudSprite(shadow, light, seed);
    mistTextures.set(color, tile);
    return tile;
  }

  function glowTexture(color) {
    if (glowTextures.has(color)) return glowTextures.get(color);
    const tile = document.createElement("canvas");
    const radius = 56;
    tile.width = tile.height = radius * 2;
    const ctx = tile.getContext("2d");
    const glow = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius);
    glow.addColorStop(0, rgba(color, .39));
    glow.addColorStop(.20, rgba(color, .24));
    glow.addColorStop(.48, rgba(color, .079));
    glow.addColorStop(.75, rgba(color, .015));
    glow.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, tile.width, tile.height);
    glowTextures.set(color, tile);
    return tile;
  }

  function cloudPoints(next, count, mist = false) {
    return Array.from({ length: count }, (_, index) => {
      const turn = next() * TAU, depth = next() * 2 - 1;
      const ring = Math.sqrt(1 - depth * depth);
      const span = (.18 + next() * .82) ** (mist ? 1.5 : .68);
      const x = Math.cos(turn) * ring * span;
      return { x: x + (index % 3 - 1) * .11, y: Math.sin(turn) * ring * span - x * .19, z: depth * span,
        size: mist ? mix(.43, 1.12, next()) : .32 + next() ** 1.7 * 1.55,
        opacity: mix(.16, .94, next()), phase: next() * TAU };
    });
  }

  const queueStars = [
    [-1.12, -.10, .26], [-.58, .16, .12], [0, .26, -.05], [.56, .17, -.20], [1.12, -.08, -.28]
  ];
  const forkStars = [
    [-1.10, 0, .13], [-.48, .52, -.18], [.34, .48, -.24], [1.08, .04, .05],
    [.34, -.48, .15], [-.48, -.52, .26]
  ];

  function constellationCloud(id, name) {
    const next = rng(hash(id + "/constellation"));
    let anchors, paths, density;
    if (name === "queue" || name === "parallel") {
      anchors = name === "queue" ? queueStars : forkStars;
      paths = (name === "queue" ? [[0, 1, 2, 3, 4]] : [[0, 1, 2, 3], [0, 5, 4, 3]])
        .map(line => line.map(index => anchors[index]));
      density = name === "queue" ? 210 : 246;
    } else {
      const batch = name === "batch";
      anchors = batch ? [[-.48, .15, -.19], [.47, -.14, .20]] : [[0, 0, 0]];
      paths = anchors.flatMap(([x, y, z], core) => [0, Math.PI].map(phase =>
        Array.from({ length: 22 }, (_, index) => {
          const t = index / 21;
          const angle = phase + t * 4.3 - core * .70;
          const radius = .06 + t * (batch ? .69 : 1.02);
          const sweep = Math.sin(angle) * radius;
          return [x + Math.cos(angle) * radius, y + sweep * .59, z + sweep * .53];
        })));
      density = batch ? 238 : 166;
    }

    const stars = Array.from({ length: density }, (_, index) => {
      const path = paths[index % paths.length];
      const at = next() * (path.length - 1);
      const left = path[Math.floor(at)];
      const right = path[Math.ceil(at)];
      const fringe = index % 7 === 0;
      const drift = scale => (next() - next()) * scale;
      const spread = fringe ? .46 : name === "queue" ? .13 : .16;
      return {
        x: mix(left[0], right[0], at % 1) + drift(spread),
        y: mix(left[1], right[1], at % 1) + drift(spread),
        z: mix(left[2], right[2], at % 1) + drift(fringe ? .52 : .24),
        size: fringe ? .40 + next() * .54 : .43 + next() ** 1.8 * 1.12,
        opacity: fringe ? .20 + next() * .26 : .30 + next() * .61,
        phase: next() * TAU
      };
    });
    return { name, anchors, paths, stars };
  }

  function nodeCloud(node, form) {
    const next = rng(hash(node.id + "/dust"));
    const cloud = { tilt: mix(-.73, .68, next()), wisps: cloudPoints(next, 16, true) };
    if (node.kind === "cluster") cloud.constellation = constellationCloud(node.id, form ?? "galaxy");
    else cloud.stars = cloudPoints(next, 40);
    return cloud;
  }

  const nextGrain = rng(296218);
  const streamGrains = Array.from({ length: 83 }, () => ({
    gap: nextGrain(), depth: nextGrain(), spread: nextGrain() + nextGrain() - 1,
    size: nextGrain() ** 2, phase: nextGrain() * TAU
  }));

  function create(canvas, model, reducedMotion, measureInsets) {
    const ctx = canvas.getContext("2d");
    const root = model.data.rootId;
    const clouds = new Map();
    const constellations = new Map(Object.entries(model.data.layout?.constellations ?? {}));
    const dust = rng(79017);
    const skyTints = ["#a0b5dc", "#cad8f7", "#e7c8ac", "#8798c5"];
    const field = Array.from({ length: 530 }, () => ({
      point: v((dust() - .5) * 11, (dust() - .5) * 7.4, 1.35 + dust() * 3.0),
      opacity: .13 + dust() ** 1.44 * .59, size: .29 + dust() ** 2.8 * 1.40,
      tint: skyTints[Math.floor(dust() * skyTints.length)], phase: dust() * TAU
    }));
    let width = 0, height = 0, pixelRatio = 0, scope = root, vignette, frame;
    let pitch = -.12, yaw = -.16, zoom = 1;
    let camera = null, transition = null, frozenAt = null;
    let views = new Map(), paths = new Map();
    let lastTime = null, viewportKey = "", observing = false;
    let lastPaths = new Map(), fadingPaths = new Map();
    const folds = new Map(), visibility = new Map(), streamLight = new Map();
    let world = new Map();

    // Descendants share their parent's animated transform in the same world.
    function transformWorld(target, amount = 1, live = false) {
      const expanding = new Set(model.path(target));
      const result = new Map();
      for (const [id, loc] of model.positions) {
        if (id === root) {
          result.set(id, { ...loc, scale: 1, open: 1 });
          continue;
        }
        const parentId = model.parent(id);
        const parent = result.get(parentId);
        const base = model.positions.get(parentId).point;
        const goal = expanding.has(id) ? 1 : 0;
        let open = goal;
        if (live) {
          open = mix(folds.get(id) ?? 0, goal, amount);
          folds.set(id, open);
        }
        result.set(id, { ...loc, open, size: loc.size * parent.scale,
          scale: parent.scale * mix(.49, .88, open),
          point: v(parent.point.x + (loc.point.x - base.x) * parent.scale,
            parent.point.y + (loc.point.y - base.y) * parent.scale,
            parent.point.z + (loc.point.z - base.z) * parent.scale) });
      }
      return result;
    }

    function measureFrame(insets) {
      const portrait = width < 640 && height > width;
      const compact = width <= 900;
      const top = Math.min(height * .53, Math.max(87, insets.top));
      const bottom = Math.max(top + 27, compact && insets.panel ? insets.panel.y - 11 : height - 53);
      const left = compact ? 13 : insets.panel && insets.panel.x < width / 2 ? insets.panel.x + insets.panel.w + 12 : 34;
      const right = compact ? width - 13 : insets.panel && insets.panel.x > width / 2 ? insets.panel.x - 12 : width - 34;
      return { portrait, compact, left, right, top, bottom, panel: insets.panel,
        x: (left + right) / 2, y: (top + bottom) / 2,
        focal: Math.min(width * .98, height * 1.08) };
    }

    function orient() {
      const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
      return (x, y, z) => {
        const horizontal = x * cy - z * sy;
        const depth = x * sy + z * cy;
        const vertical = y * cp - depth * sp;
        return v(frame.portrait ? -vertical : horizontal, frame.portrait ? horizontal : -vertical, y * sp + depth * cp);
      };
    }

    function cameraFor(id) {
      const projectedWorld = transformWorld(id);
      const loc = projectedWorld.get(id);
      const children = (model.children.get(id) || []).map(child => projectedWorld.get(child).point);
      if (!children.length) return { ...loc.point, dist: Math.max(.10, loc.size * 1.9) };
      const turn = orient();
      const points = children.map(point => turn(point.x - loc.point.x, point.y - loc.point.y, point.z - loc.point.z));
      const midpoint = values => (Math.min(...values) + Math.max(...values)) / 2;
      const center = v(...["x", "y", "z"].map(key => midpoint(children.map(point => point[key]))));
      const offset = turn(center.x - loc.point.x, center.y - loc.point.y, center.z - loc.point.z);
      const innerWidth = Math.max(26, (frame.right - frame.left) * .5 - (frame.compact ? 42 : 68));
      const innerHeight = Math.max(23, (frame.bottom - frame.top) * .5 - (frame.portrait ? 69 : frame.compact ? 46 : 63));
      const distance = points.reduce((fit, point) => {
        const relativeDepth = point.z - offset.z;
        return Math.max(fit, frame.focal * Math.abs(point.x - offset.x) / innerWidth - relativeDepth,
          frame.focal * Math.abs(point.y - offset.y) / innerHeight - relativeDepth);
      }, Math.max(.12, loc.size * (id === root ? 1.65 : 1.45)));
      return { ...center, dist: distance };
    }

    function tickCamera(now) {
      if (!transition) return;
      const t = clamp(((frozenAt ?? now) - transition.start) / transition.ms, 0, 1);
      const ease = smoothing(t);
      const { from, to } = transition;
      camera = {
        x: mix(from.x, to.x, ease), y: mix(from.y, to.y, ease), z: mix(from.z, to.z, ease),
        dist: Math.exp(mix(Math.log(from.dist), Math.log(to.dist), ease))
      };
      if (t === 1) transition = null;
    }

    function focus(id, now, ms = 740) {
      resize(now);
      const changed = id !== scope;
      tickCamera(now);
      frozenAt = null;
      scope = id;
      zoom = 1;
      const to = cameraFor(id);
      if (changed && !reducedMotion.matches) fadingPaths = lastPaths;
      transition = ms && !reducedMotion.matches ? { from: camera, to, start: now, ms } : null;
      if (!transition) {
        camera = to;
        fadingPaths = new Map();
      }
    }

    function resize(now) {
      const bounds = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 1.8);
      const insets = measureInsets(bounds);
      const sizeChanged = bounds.width !== width || bounds.height !== height || ratio !== pixelRatio;
      const { top, panel } = insets;
      const key = [bounds.width, bounds.height, ratio, top, panel?.x, panel?.y, panel?.w, panel?.h]
        .map(value => value === undefined ? "" : Math.round(value)).join("/");
      if (key === viewportKey) return;
      viewportKey = key;
      width = bounds.width;
      height = bounds.height;
      pixelRatio = ratio;
      if (!width || !height) return;
      frame = measureFrame(insets);
      const fitted = cameraFor(scope);
      if (!camera || reducedMotion.matches) camera = fitted;
      else if (transition && frozenAt === null) {
        tickCamera(now);
        const remaining = transition ? Math.max(180, transition.start + transition.ms - now) : 350;
        transition = { from: camera, to: fitted, start: now, ms: remaining };
      } else if (!transition) {
        transition = { from: camera, to: fitted, start: now, ms: 350 };
      } else {
        transition.to = fitted;
      }
      if (!sizeChanged) return;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      vignette = ctx.createRadialGradient(width * .47, height * .61, 8, width * .49, height * .5, Math.max(width * .75, height * .86));
      vignette.addColorStop(0, "#0d142c");
      vignette.addColorStop(.52, "#080d1d");
      vignette.addColorStop(1, "#03050d");
    }

    function projection(traces = [], offset = v(0, 0, 0)) {
      const turn = orient();
      const baseDistance = camera.dist / zoom;
      let cx = camera.x, cy = camera.y, cz = camera.z;
      const tracked = traces.length === 1 && traces[0].progress !== null ? traces[0] : null;
      if (tracked && !reducedMotion.matches) {
        const a = world.get(model.represent(model.endpoint(tracked.edge, "from"), scope).id);
        const b = world.get(model.represent(model.endpoint(tracked.edge, "to"), scope).id);
        if (a && b && a !== b) {
          const p = tracked.progress;
          const weight = .56 * Math.sin(Math.PI * p);
          cx += (mix(a.point.x, b.point.x, p) - cx) * weight;
          cy += (mix(a.point.y, b.point.y, p) - cy) * weight;
          cz += (mix(a.point.z, b.point.z, p) - cz) * weight;
        }
      }
      return point => {
        const axis = turn(point.x - cx, point.y - cy, point.z - cz);
        const scale = frame.focal / Math.max(baseDistance + axis.z, camera.dist * .25);
        return { x: frame.x + offset.x + axis.x * scale, y: frame.y + offset.y + axis.y * scale,
          depth: axis.z, scale, visible: baseDistance + axis.z > camera.dist * .12 };
      };
    }

    function sceneEmphasis(scene, selected, traces, activeNodes, guided, calm) {
      const nodes = new Set(activeNodes.map(({ id }) => model.represent(id, scope).id));
      const edges = new Set(traces.map(trace => trace.edge.id));
      if (!guided && selected !== scope && scene.entries.has(selected)) nodes.add(selected);
      if (!calm) {
        for (const link of scene.links) {
          if (link.edges.some(edge => edges.has(edge.id))) {
            nodes.add(link.from.id);
            nodes.add(link.to.id);
          }
        }
      }
      const neighbors = new Set();
      if (!guided || !edges.size) {
        for (const link of scene.links) {
          if (nodes.has(link.from.id)) neighbors.add(link.to.id);
          if (nodes.has(link.to.id)) neighbors.add(link.from.id);
        }
      }
      return { nodes, neighbors, edges, guided };
    }

    function roleOf(entry, emphasis) {
      if (emphasis.nodes.has(entry.id)) return "focus";
      if (!entry.local || entry.id === scope) return "context";
      if (!emphasis.guided) return "primary";
      if (emphasis.neighbors.has(entry.id) || !emphasis.nodes.size) return "context";
      return "background";
    }

    function nodeAppearance(node, span, role, zoomFactor) {
      const space = Math.min(width, height);
      const hierarchy = node.kind === "cluster" ? 1 : .43;
      const radius = Math.round(clamp(span * hierarchy, 8, Math.max(12, space * .110 * hierarchy)));
      const [opacity, captionOpacity] = { focus: [1, 1], primary: [1, .95], context: [.46, .68],
        background: [.20, 0], preview: [.56, .68], latent: [.27, 0], departing: [0, 0] }[role];
      return { radius, core: node.kind === "cluster" ? 2.2 : 3.35,
        dustCount: clamp(Math.round(radius * 1.78), 13, 40),
        mistCount: node.kind === "cluster" ? 11 : 6, opacity, captionOpacity,
        captionScale: clamp(zoomFactor, .79, 1.10), captionOffset: node.kind === "cluster" ? radius * .62 + 4 : 12 };
    }

    function projectNodes(scene, project, emphasis, amount, overlapLayers) {
      const result = new Map();
      const localIds = new Set((model.children.get(scope) || []));
      const entries = new Map(scene.entries);
      const addContext = (id, layer) => {
        if (id !== root && !entries.has(id)) entries.set(id, { id, local: false, linked: false, layer });
      };
      const chain = model.path(scope);
      for (const ancestor of chain.slice(1)) {
        for (const peer of model.children.get(model.parent(ancestor)) || []) {
          if (peer !== ancestor && !localIds.has(peer)) addContext(peer, "background");
        }
      }
      for (const id of localIds) {
        for (const child of model.children.get(id) || []) addContext(child, overlapLayers ? "preview" : "latent");
      }
      if (scope !== root) addContext(scope, "background");
      for (const [id, state] of visibility) {
        if (state.opacity > .022 && !entries.has(id)) addContext(id, "departing");
      }
      for (const entry of entries.values()) {
        const location = world.get(entry.id);
        const node = model.nodes.get(entry.id);
        const origin = project(location.point);
        const role = entry.layer || (!entry.local ? "background" : roleOf(entry, emphasis));
        const appearance = nodeAppearance(node, origin.scale * location.size, role, origin.scale * location.size / 100 + .60);
        const parent = world.get(model.parent(entry.id));
        const targetOpacity = appearance.opacity * (role === "latent" ? mix(1, .28, parent.open) : 1);
        const old = visibility.get(entry.id);
        const initial = !observing ? targetOpacity : 0;
        const opacity = mix(old?.opacity ?? initial, targetOpacity, amount);
        const captionOpacity = entry.local || role === "preview"
          ? mix(old?.captionOpacity ?? (!observing ? appearance.captionOpacity : 0), appearance.captionOpacity, amount) : 0;
        if (opacity > .018 || targetOpacity > .018) visibility.set(entry.id, { opacity, captionOpacity });
        else visibility.delete(entry.id);
        appearance.opacity = opacity;
        appearance.captionOpacity = captionOpacity;
        result.set(entry.id, { ...origin, ...entry, origin, location, node, appearance, role,
          navigable: entry.local || role === "preview" });
      }
      return result;
    }

    const longitudinal = point => frame.portrait ? point.y : point.x;
    const transverse = point => frame.portrait ? point.x : point.y;
    const screenPoint = (along, across) => frame.portrait ? v(across, along, 0) : v(along, across, 0);

    function localPort(entry, slot, side) {
      const radius = entry.appearance.radius;
      const step = Math.min(14, radius * 1.34 / Math.max(1, slot.count - 1));
      const offset = (slot.index - (slot.count - 1) / 2) * step;
      const reach = Math.sqrt(Math.max(0, (radius * .80) ** 2 - offset ** 2));
      const direction = side === "from" ? 1 : -1;
      return screenPoint(longitudinal(entry) + direction * reach, transverse(entry) + offset);
    }

    function placeBoundary(links, entries) {
      const ends = new Map();
      for (const side of ["from", "to"]) {
        const local = side === "from" ? "to" : "from";
        const boundary = links.filter(link => !link[side].local && entries.get(link[local].id).visible)
          .map(link => ({ link, anchor: localPort(entries.get(link[local].id), link.ports[local], local) }));
        if (!boundary.length) continue;
        boundary.sort((a, b) => transverse(a.anchor) - transverse(b.anchor) || a.link.id.localeCompare(b.link.id));
        const low = frame.portrait ? 33 : frame.top + 10;
        const high = frame.portrait ? width - 33 : frame.bottom - 10;
        const gap = Math.min(frame.portrait ? 22 : 26, (high - low) / Math.max(1, boundary.length - 1));
        const starts = boundary.map(({ anchor }) => longitudinal(anchor));
        const reach = frame.portrait ? clamp(height * .14, 47, 102) : clamp(width * .16, 78, 203);
        const outer = side === "from" ? Math.min(...starts) - reach : Math.max(...starts) + reach;
        const along = clamp(outer, frame.portrait ? frame.top + 8 : frame.left + 25, frame.portrait ? frame.bottom - 7 : frame.right - 25);
        let previous = low - gap;
        boundary.forEach(({ link, anchor }, index) => {
          const across = clamp(transverse(anchor), previous + gap, high - (boundary.length - 1 - index) * gap);
          previous = across;
          const tooClose = Math.hypot(along - longitudinal(anchor), across - transverse(anchor)) < 15;
          const shifted = tooClose ? clamp(across + (across < (low + high) / 2 ? -23 : 23), low, high) : across;
          const point = screenPoint(along, shifted);
          ends.set(link.id, point);
        });
      }
      return ends;
    }

    function makeCurve(a, b, bundle) {
      const length = distance(a, b);
      if (length < 9) return null;
      const dx = b.x - a.x, dy = b.y - a.y;
      const lane = bundle.lane;
      const randomArc = (hash(bundle.id + "/arc") % 7 - 3) * .021;
      const cross = bundle.from.local !== bundle.to.local;
      const bend = cross ? randomArc : clamp(lane * (frame.compact ? .12 : .15), -.58, .58) + randomArc;
      const c1 = v(a.x + dx * .33 - dy * bend, a.y + dy * .33 + dx * bend, 0);
      const c2 = v(b.x - dx * .33 - dy * bend * .72, b.y - dy * .33 + dx * bend * .72, 0);
      return { a, b, c1, c2, length: length + Math.abs(bend * length) * .34, bundle };
    }

    function curveFor(bundle, entries, outer) {
      const from = entries.get(bundle.from.id), to = entries.get(bundle.to.id);
      if (!from || !to || (bundle.from.local && !from.visible) || (bundle.to.local && !to.visible)) return null;
      const a = bundle.from.local ? localPort(from, bundle.ports.from, "from") : outer;
      const b = bundle.to.local ? localPort(to, bundle.ports.to, "to") : outer;
      return a && b ? makeCurve(a, b, bundle) : null;
    }

    const transferProgress = progress => mix(progress, smoothing(progress), .32);

    function followCurve(curve, progress, lens) {
      const p = transferProgress(progress);
      const point = pointOn(curve, p);
      if (!curve.outer) {
        const strength = .72 * Math.sin(Math.PI * p);
        lens.x = (mix(curve.a.x, curve.b.x, p) - point.x) * strength;
        lens.y = (mix(curve.a.y, curve.b.y, p) - point.y) * strength;
      }
      const margin = frame.compact ? 14 : 23;
      const x = point.x + lens.x, y = point.y + lens.y;
      lens.x += clamp(x, frame.left + margin, frame.right - margin) - x;
      lens.y += clamp(y, frame.top + margin, frame.bottom - margin) - y;
    }

    function circle(x, y, radius, fill) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fill();
    }

    function aura(x, y, radius, color, opacity) {
      ctx.globalAlpha = clamp(opacity, 0, 1);
      ctx.drawImage(glowTexture(color), x - radius, y - radius, radius * 2, radius * 2);
      ctx.globalAlpha = 1;
    }

    function spark(point, radius, color, opacity) {
      aura(point.x, point.y, radius * 6.8, color, opacity * .80);
      circle(point.x, point.y, radius, rgba(color, opacity));
      circle(point.x, point.y, radius * .42, rgba("#fff4ed", opacity * .92));
    }

    function drawField(project, time) {
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
      for (const star of field) {
        const point = project(star.point);
        if (!point.visible || point.x < -8 || point.x > width + 8 || point.y < -8 || point.y > height + 8) continue;
        const opacity = star.opacity * (.94 + .06 * Math.sin(star.phase + time * .34));
        if (star.size > 1.26 && star.opacity > .47) spark(point, star.size, star.tint, opacity);
        else circle(point.x, point.y, star.size, rgba(star.tint, opacity * .85));
      }
    }

    function drawMist(point, image, w, h, angle, opacity) {
      ctx.save();
      ctx.translate(point.x, point.y);
      ctx.rotate(angle);
      ctx.globalAlpha = clamp(opacity, 0, 1);
      ctx.drawImage(image, -w / 2, -h / 2, w, h);
      ctx.restore();
    }

    function cloudFor(entry) {
      if (!clouds.has(entry.id)) clouds.set(entry.id, nodeCloud(entry.node, constellations.get(entry.id)));
      return clouds.get(entry.id);
    }

    // Edge previews use the same projected grain shape around their clamped screen anchor.
    function placeGrain(entry, projection, shift = 1) {
      const { origin, location, appearance } = entry;
      const ratio = appearance.radius / Math.max(1, origin.scale * location.size) * shift;
      return {
        x: entry.x + (projection.x - origin.x) * ratio,
        y: entry.y + (projection.y - origin.y) * ratio,
        scale: clamp(projection.scale / origin.scale, .63, 1.34)
      };
    }

    function projectDust(entry, grain, project) {
      const { point, size } = entry.location;
      const projection = project(v(point.x + grain.x * size, point.y + grain.y * size, point.z + grain.z * size));
      return placeGrain(entry, projection);
    }

    function nodeOpacity(entry, selected) {
      return clamp(entry.appearance.opacity * (entry.id === selected ? 1.15 : 1), 0, 1);
    }

    function drawNodeMist(entry, project, selected, time) {
      const { tilt, wisps } = cloudFor(entry);
      const { radius, mistCount } = entry.appearance;
      const color = entry.location.color;
      const opacity = nodeOpacity(entry, selected);
      const cluster = entry.node.kind === "cluster";
      const density = opacity * (cluster ? mix(1, .24, entry.location.open) : .46) *
        (entry.id === selected ? 1.27 : 1);
      const angle = tilt + (frame.portrait ? Math.PI / 2 : 0) + yaw * .14;
      const texture = mistTexture(color);
      if (entry.role === "latent") {
        if (cluster) drawMist(entry, texture, radius * 3.12, radius * 2.47, angle, density * .56);
        return;
      }
      aura(entry.x, entry.y, radius * 1.775, color, Math.min(1, density * .50));
      drawMist(entry, texture, radius * 4.12, radius * 3.47, angle, Math.min(1, density * 1.1));
      drawMist({ x: entry.x - radius * .14, y: entry.y + radius * .14 },
        texture, radius * 3.22, radius * 2.30, angle + 2.3, density * .65);
      for (const wisp of wisps.slice(0, mistCount)) {
        const point = projectDust(entry, wisp, project);
        const shimmer = .90 + Math.sin(wisp.phase + time * .22) * .10;
        aura(point.x, point.y, radius * (.345 + wisp.size * .225), color, density * wisp.opacity * shimmer * .15);
      }
    }

    function drawConstellation(entry, constellation, project, opacity, time) {
      const color = entry.location.color;
      const radius = entry.appearance.radius;
      const drawPoint = ([x, y, z]) => projectDust(entry, { x, y, z }, project);
      const guideAlpha = opacity * (constellation.name === "queue" || constellation.name === "parallel" ? .16 : .07);
      ctx.save();
      ctx.strokeStyle = rgba(color, guideAlpha);
      ctx.lineWidth = .65;
      ctx.lineCap = "round";
      for (const path of constellation.paths) {
        ctx.beginPath();
        for (const [index, anchor] of path.entries()) {
          const point = drawPoint(anchor);
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();
      }
      ctx.restore();

      const maxStars = Math.round(clamp(radius * (opacity < .32 ? 2.4 : 5.2), 28, constellation.stars.length));
      const stars = constellation.stars.slice(0, maxStars).map(star => ({ star, point: projectDust(entry, star, project) }));
      stars.sort((a, b) => a.point.scale - b.point.scale);
      for (const { star, point } of stars) {
        const depth = clamp(.65 + (point.scale - 1) * 1.7 - star.z * .35, .28, 1);
        const light = .92 + Math.sin(star.phase + time * .30) * .08;
        const size = clamp(star.size * point.scale * (.68 + depth * .41), .31, 1.72);
        const tint = depth > .78 && star.size > 1.23 ? "#fff2e0" : color;
        circle(point.x, point.y, size, rgba(tint, opacity * light * star.opacity * depth));
      }
      for (const [index, anchor] of constellation.anchors.entries()) {
        const point = drawPoint(anchor);
        const size = clamp(radius * .049 * point.scale, 1.23, constellation.name === "batch" ? 2.72 : 2.15);
        const brightness = constellation.name === "queue" ? .56 + .083 * index : .88;
        spark(point, size, color, opacity * brightness);
      }
    }

    function drawNodeStars(entry, project, selected, time) {
      const { core, dustCount } = entry.appearance;
      const color = entry.location.color;
      const opacity = nodeOpacity(entry, selected);
      if (entry.role === "latent") {
        spark(entry, entry.node.kind === "cluster" ? 1.8 : 1.48, color, opacity * .85);
        return;
      }
      const cloud = cloudFor(entry);
      if (cloud.constellation) {
        drawConstellation(entry, cloud.constellation, project, opacity, time);
        return;
      }
      const grains = opacity < .26 ? Math.ceil(dustCount * .46) : dustCount;
      for (const star of cloud.stars.slice(0, grains)) {
        const point = projectDust(entry, star, project);
        const light = .91 + Math.sin(star.phase + time * .30) * .08;
        circle(point.x, point.y, clamp(star.size * point.scale, .34, 1.62), rgba(color, opacity * light * star.opacity * .68));
      }
      spark(entry, core, color, opacity);
      if (entry.node.kind === "state" || entry.id === selected) {
        ctx.strokeStyle = rgba(color, opacity * .56);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(entry.x, entry.y, core * 2.13, core * 1.77, -.22, 0, TAU);
        ctx.stroke();
      }
    }

    function drawIlluminatedStars(glows) {
      if (reducedMotion.matches) return;
      const levels = new Map();
      for (const { children, progress, strength } of glows) {
        children.forEach((id, index) => {
          const offset = .60 * index / Math.max(1, children.length - 1);
          const level = strength * smoothing(clamp((progress - offset) / .34, 0, 1));
          if (level > (levels.get(id) || 0)) levels.set(id, level);
        });
      }
      for (const [id, level] of levels) {
        const star = views.get(id);
        if (star?.visible && (star.role === "latent" || star.role === "preview")) {
          spark(star, star.node.kind === "cluster" ? 1.8 : 1.48, star.location.color, .53 * level);
        }
      }
    }

    function grainPoint(curve, at, spread) {
      const point = pointOn(curve, at);
      const before = pointOn(curve, Math.max(0, at - .022));
      const after = pointOn(curve, Math.min(1, at + .022));
      const length = distance(before, after) || 1;
      point.x += (before.y - after.y) / length * spread;
      point.y += (after.x - before.x) / length * spread;
      return point;
    }

    function drawPath(curve, emphasis, time, moving, trail = 0) {
      if (emphasis < .024) return;
      const { color, length, bundle } = curve;
      const phase = moving ? time * .105 : 0;
      const index = hash(bundle.id);
      const count = clamp(Math.round(length * .20), 9, 57);
      const spread = clamp(length * .13, 6, curve.outer ? 16 : 21);
      for (let i = 0; i < count; i++) {
        const grain = streamGrains[(i + index % streamGrains.length) % streamGrains.length];
        const t = ((i + grain.gap) / count + (index % 61) / 61 + phase) % 1;
        const taper = Math.sin(Math.PI * t) ** .55;
        const drift = grain.spread * .78 + Math.sin(grain.phase + t * 8) * .22;
        const p = grainPoint(curve, t, drift * spread * taper);
        const twinkle = .76 + Math.sin(grain.phase + time * 1.6) * .24;
        const light = clamp(emphasis * (.54 + grain.depth * .46) * twinkle * (moving ? taper : .37 + taper * .63), 0, 1);
        const size = .43 + grain.size * 1.42;
        if (grain.size > .45) spark(p, size, color, light);
        else circle(p.x, p.y, size, rgba(color, light * .84));
      }
      const heads = clamp(Math.ceil(length / 66), 2, 7);
      const spacing = clamp(4.6 / Math.max(1, length), .008, .065);
      for (let i = 0; i < heads; i++) {
        const t = ((i + .5) / heads + phase) % 1;
        const light = emphasis * Math.min(1, t * 12, (1 - t) * 12);
        if (trail > .03) {
          for (let tail = 4; tail > 0 && t >= tail * spacing; tail--) {
            const p = pointOn(curve, t - tail * spacing), fade = 1 - tail / 5;
            circle(p.x, p.y, mix(.52, 1.34, fade), rgba(color, light * fade * .84 * trail));
          }
        }
        spark(pointOn(curve, t), mix(1.25, 1.85, trail), color, Math.min(1, light));
      }
    }

    function foldedTransfer(edge) {
      const from = model.represent(model.endpoint(edge, "from"), scope).id;
      const to = model.represent(model.endpoint(edge, "to"), scope).id;
      const entry = [views.get(to), views.get(from)].find(candidate => candidate?.local && candidate.visible);
      if (!entry) return null;
      const r = entry.appearance.radius;
      const center = longitudinal(entry), across = transverse(entry);
      // A folded handoff stays inside its visible star and follows the flow axis.
      return {
        a: screenPoint(center - r * .60, across + r * .23),
        c1: screenPoint(center - r * .28, across - r * .56),
        c2: screenPoint(center + r * .22, across - r * .55),
        b: screenPoint(center + r * .59, across + r * .06),
        length: r * 1.46
      };
    }

    function portPulse(point, color, age) {
      const radius = 4 + age * 15;
      ctx.lineWidth = 1.15;
      ctx.strokeStyle = rgba(color, (1 - age) * .56);
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, TAU);
      ctx.stroke();
    }

    function drawPacket(curve, point, progress, color, isData, calm) {
      if (curve && isData) {
        const span = clamp(76 / curve.length, .14, .58);
        const count = 18;
        for (let index = count; index > 0; index--) {
          const fraction = index / count;
          const at = progress - span * fraction;
          if (at < 0) continue;
          const tail = grainPoint(curve, at, Math.sin(index * 2.57) * (1 + fraction * 3.4));
          const alpha = (1 - fraction) ** 1.4;
          if (fraction < .54) spark(tail, 1 + alpha * 2, color, alpha * .87);
          else circle(tail.x, tail.y, .72 + alpha, rgba(color, alpha * .8));
        }
        if (!calm && progress < .20) portPulse(curve.a, color, progress / .20);
        if (!calm && progress > .82) portPulse(curve.b, color, (progress - .82) / .18);
        aura(point.x, point.y, calm ? 23 : 34, color, calm ? .39 : .69);
      }
      spark(point, isData ? (calm ? 3.4 : 4.75) : 2.45, color, calm ? .85 : 1);
    }

    function render(now, { selected, hoverId, traces, activeNodes = [], glows = [], carry, guided = false,
      overlapLayers = false, held = false, calm = false, motion = 0 }) {
      resize(now);
      if (!width || !height) return { nodes: views, paths, packets: [], width: 0, height: 0 };
      tickCamera(now);
      const elapsed = Math.min(64, lastTime === null ? 16 : now - lastTime);
      const amount = held ? 0 : reducedMotion.matches || !observing ? 1 : 1 - Math.exp(-elapsed / 125);
      lastTime = now;
      world = transformWorld(scope, amount, true);
      const lens = v(0, 0, 0);
      const project = projection(guided ? traces : [], lens);
      const scene = model.scene(scope);
      const emphasis = sceneEmphasis(scene, selected, traces, activeNodes, guided, calm);
      views = projectNodes(scene, project, emphasis, amount, overlapLayers);
      const links = model.displayLinks(scope, emphasis.edges, overlapLayers);
      let boundary = placeBoundary(links, views);
      const transfer = guided && !reducedMotion.matches && traces.length === 1 && traces[0].progress !== null ? traces[0] : null;
      if (transfer) {
        const bundle = links.find(link => link.edges.includes(transfer.edge));
        const outer = bundle && boundary.get(bundle.id);
        const curve = bundle && curveFor(bundle, views, outer);
        if (curve) {
          curve.outer = outer;
          followCurve(curve, transfer.progress, lens);
          if (Math.abs(lens.x) + Math.abs(lens.y) > .1) {
            for (const entry of views.values()) {
              entry.x += lens.x;
              entry.y += lens.y;
              entry.origin.x += lens.x;
              entry.origin.y += lens.y;
            }
            boundary = placeBoundary(links, views);
          }
        }
      }
      paths = new Map();
      const time = reducedMotion.matches ? 0 : motion;
      drawField(project, time);
      ctx.globalCompositeOperation = "screen";
      const span = Math.max(width, height);
      drawMist({ x: width * .52, y: height * .51 }, mistTexture(backdropTint), span * 1.55,
        span * .69, frame.portrait ? -1.02 : -.40, .35);
      const visible = [...views.values()].filter(entry => entry.visible && entry.appearance.opacity > .025 &&
        entry.x > -170 && entry.x < width + 170 && entry.y > -170 && entry.y < height + 170)
        .sort((a, b) => b.depth - a.depth);
      const skyTime = calm ? time * .70 : time;
      for (const entry of visible) drawNodeMist(entry, project, selected, skyTime);
      ctx.globalCompositeOperation = "source-over";

      const fade = transition ? smoothing(clamp(((frozenAt ?? now) - transition.start) / transition.ms, 0, 1)) : 1;
      function drawLink(bundle, alpha = 1, interactive = true) {
        const from = views.get(bundle.from.id), to = views.get(bundle.to.id);
        const outer = interactive ? boundary.get(bundle.id) : null;
        const curve = curveFor(bundle, views, outer);
        if (!curve) return;
        const edge = bundle.edges[0];
        const active = bundle.edges.some(item => emphasis.edges.has(item.id));
        const related = emphasis.nodes.has(from.id) || emphasis.nodes.has(to.id);
        const color = edge.kind === "data" ? (bundle.lane < 0 && from.location.color !== to.location.color ? to.location.color : from.location.color)
          : colorOfKind[edge.relation || edge.kind];
        const lightTarget = active ? 1 : 0;
        const previousLight = streamLight.get(bundle.id) ?? 0;
        const activity = calm && !reducedMotion.matches && interactive
          ? mix(previousLight, lightTarget, 1 - Math.exp(-elapsed / 280)) : lightTarget;
        if (interactive) streamLight.set(bundle.id, activity);
        const background = hoverId === bundle.id ? .74 : guided ? (related ? .29 : .16) : .39;
        const brightness = mix(background, 1, activity);
        Object.assign(curve, { color, outer, active });
        drawPath(curve, brightness * alpha, time, !reducedMotion.matches && (active || !guided), activity);
        if (outer) spark(outer, 2.4, color, brightness);
        if (interactive) paths.set(bundle.id, curve);
      }
      for (const bundle of links) drawLink(bundle, fadingPaths.has(bundle.id) ? 1 : Math.max(.24, fade));
      if (overlapLayers) {
        // Preview neighboring operations with their actual links.
        for (const child of model.children.get(scope) || []) {
          if (model.nodes.get(child).kind !== "cluster") continue;
          for (const bundle of model.scene(child).links) {
            if (bundle.from.local && bundle.to.local && !paths.has(bundle.id)) drawLink(bundle, .42, false);
          }
        }
      }
      if (fade < 1) {
        for (const curve of fadingPaths.values()) {
          if (!paths.has(curve.bundle.id) && !curve.outer) drawLink(curve.bundle, (1 - fade) * .62, false);
        }
      } else if (fadingPaths.size) fadingPaths = new Map();
      for (const entry of visible) drawNodeStars(entry, project, selected, skyTime);
      if (glows.length) drawIlluminatedStars(glows);
      for (const { id } of activeNodes) {
        const representative = model.represent(id, scope).id;
        const point = views.get(representative) || project(world.get(id).point);
        if (!point.visible) continue;
        spark(point, (point.appearance?.core || 2.3) * 1.19, world.get(representative).color, 1);
      }
      const packets = [];
      for (const trace of traces) {
        if (trace.progress === null) continue;
        const curve = [...paths.values()].find(path => path.bundle.edges.includes(trace.edge)) || foldedTransfer(trace.edge);
        if (!curve) continue;
        const progress = transferProgress(trace.progress);
        const point = pointOn(curve, progress);
        const isData = trace.edge.kind === "data";
        const color = curve.color || world.get(model.endpoint(trace.edge, "from")).color;
        drawPacket(curve, point, progress, color, isData, calm);
        if (isData) packets.push({ ...point, label: trace.label, id: trace.id, edgeId: trace.edge.id, color });
      }
      if (carry && !packets.length) {
        const representative = model.represent(carry.node, scope).id;
        const entry = views.get(representative);
        const curve = [...paths.values()].find(path => path.bundle.edges.includes(carry.edge));
        const point = curve ? curve[carry.side === "from" ? "a" : "b"] : entry?.visible ? entry : null;
        if (point) {
          const color = curve?.color || entry.location.color;
          const x = clamp(point.x, frame.left + 11, frame.right - 11);
          const y = clamp(point.y, frame.top + 11, frame.bottom - 11);
          spark(v(x, y, 0), 3, color, .97);
          packets.push({ x, y, id: carry.id, edgeId: carry.edge.id, label: carry.label, color });
        }
      }
      observing = true;
      lastPaths = paths;
      return { nodes: views, paths, packets, width, height, frame, settled: !transition };
    }

    function hits(x, y, touch) {
      const point = v(x, y, 0);
      const threshold = touch ? 22 : 12;
      const routes = [];
      for (const curve of paths.values()) {
        let closest = Infinity;
        const samples = Math.max(16, Math.ceil(curve.length / 7));
        let previous = pointOn(curve, .05);
        for (let i = 1; i <= samples; i++) {
          const next = pointOn(curve, .05 + .9 * i / samples);
          closest = Math.min(closest, segmentDistance(point, previous, next));
          previous = next;
        }
        if (closest <= threshold) routes.push({ bundle: curve.bundle, distance: closest });
      }
      routes.sort((a, b) => a.distance - b.distance);
      const candidates = touch ? routes : routes.filter(route => route.distance <= routes[0].distance + 6);
      return candidates.map(route => route.bundle);
    }

    function starAt(x, y) {
      const targets = [...views.values()].filter(entry => entry.visible && entry.navigable);
      targets.sort((a, b) => distance(a, { x, y }) - distance(b, { x, y }));
      const target = targets[0];
      return target && distance(target, { x, y }) <= clamp(target.appearance.radius * .56, 13, 42) ? target.id : null;
    }

    return {
      focus, render, hits, starAt,
      freeze(now) { tickCamera(now); frozenAt = now; },
      resume(now) {
        if (transition && frozenAt !== null) transition.start += now - frozenAt;
        frozenAt = null;
      },
      cancel(now) {
        tickCamera(now);
        transition = null;
        frozenAt = null;
      },
      orbit(dx, dy) {
        yaw = (yaw + dx * .008) % TAU;
        pitch = clamp(pitch + dy * .008, -1.24, 1.24);
      },
      scale(factor) { zoom = clamp(zoom * factor, .63, 2.7); }
    };
  }

  return { create };
})();
