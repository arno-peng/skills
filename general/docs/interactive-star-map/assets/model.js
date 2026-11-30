"use strict";

const StarMap = (() => {
  const portKinds = new Set(["data", "call", "trigger"]);
  const colors = ["#ffc281", "#f489be", "#9e9eff", "#5cedcf", "#88b7fa", "#8ceeb9"];
  const mix = (a, b, t) => a + (b - a) * t;
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const v = (x, y, z) => ({ x, y, z });
  function hash(text) {
    let h = 2166136261;
    for (const char of String(text)) {
      h ^= char.codePointAt(0);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function graph(data) {
    const maps = Object.fromEntries(["nodes", "ports", "edges", "scenarios", "sources"].map(key =>
      [key, new Map((data[key] || []).map(item => [item.id, item]))]));
    const defaultScenario = maps.scenarios.get(data.layout?.primaryScenario) || maps.scenarios.values().next().value;
    const children = new Map();
    for (const node of maps.nodes.values()) {
      if (!children.has(node.parentId)) children.set(node.parentId, []);
      children.get(node.parentId).push(node.id);
    }
    const pathCache = new Map();
    function path(id) {
      if (!pathCache.has(id)) {
        const result = [];
        for (let cursor = maps.nodes.get(id); cursor; cursor = maps.nodes.get(cursor.parentId)) result.unshift(cursor.id);
        pathCache.set(id, result);
      }
      return pathCache.get(id);
    }
    const endpoint = (edge, side) => portKinds.has(edge.kind) ? maps.ports.get(edge[side]).nodeId : edge[side];
    const parent = id => maps.nodes.get(id).parentId || data.rootId;
    const scopeOf = id => maps.nodes.get(id).kind === "cluster" ? id : parent(id);
    function common(ids) {
      const paths = ids.map(id => path(scopeOf(id)));
      return paths[0].findLast((cluster, index) => paths.every(parts => parts[index] === cluster)) || data.rootId;
    }

    function represent(id, scope) {
      const chain = path(id);
      const index = chain.indexOf(scope);
      if (index >= 0) return { id: chain[index + 1] || scope, local: true };
      const focus = path(scope);
      return { id: chain.find((item, depth) => item !== focus[depth]) || id, local: false };
    }

    const bundlesByScope = new Map();
    function bundles(scope) {
      if (bundlesByScope.has(scope)) return bundlesByScope.get(scope);
      const result = new Map();
      for (const edge of maps.edges.values()) {
        const from = represent(endpoint(edge, "from"), scope), to = represent(endpoint(edge, "to"), scope);
        if (from.id === to.id || (!from.local && !to.local)) continue;
        const crossing = from.local !== to.local;
        const atPort = (side, representative) => portKinds.has(edge.kind)
          && (crossing || endpoint(edge, side) === representative.id) ? edge[side] : "";
        const key = [from.id, to.id, edge.kind, edge.relation, edge.branchId || edge.condition,
          atPort("from", from), atPort("to", to)].join("/");
        if (!result.has(key)) result.set(key, { id: key, from, to, edges: [] });
        result.get(key).edges.push(edge);
      }
      const grouped = new Map();
      for (const bundle of result.values()) {
        const key = [bundle.from.id, bundle.to.id].sort().join("/");
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(bundle);
      }
      for (const list of grouped.values()) {
        list.sort((a, b) => a.id.localeCompare(b.id));
        list.forEach((bundle, index) => {
          const direction = bundle.from.id < bundle.to.id ? 1 : -1;
          bundle.lane = (index - (list.length - 1) / 2) * direction;
        });
      }
      const all = [...result.values()].sort((a, b) => a.id.localeCompare(b.id));
      bundlesByScope.set(scope, all);
      return all;
    }

    const positions = new Map([[data.rootId, { point: v(0, 0, 0), size: 1, color: colors[0] }]]);
    const entryOrder = new Map();
    [...maps.scenarios.values()].forEach((scenario, index) => {
      for (const id of path(scenario.entryNodeId)) {
        if (!entryOrder.has(id)) entryOrder.set(id, index);
      }
    });
    const compareNodes = (a, b) => (entryOrder.get(a) ?? maps.scenarios.size) - (entryOrder.get(b) ?? maps.scenarios.size)
      || a.localeCompare(b);

    function place(scope) {
      const parent = positions.get(scope);
      const members = [...(children.get(scope) || [])].sort(compareNodes);
      if (!members.length) return;
      const flows = bundles(scope).filter(link => link.from.local && link.to.local
        && link.from.id !== scope && link.to.id !== scope);
      const directed = flows.filter(link => link.edges.some(edge => portKinds.has(edge.kind)
        || (edge.kind === "thought" && edge.relation !== "relates")));
      const locations = arrange(members, directed.length ? directed : flows, compareNodes, data.layout?.seed ?? 0);
      const size = parent.size * clamp(.61 / Math.sqrt(members.length), .14, .43);
      [...locations.keys()].forEach((id, index) => {
        const [x, y, z] = data.layout?.positions?.[id] || locations.get(id);
        const point = v(parent.point.x + x * parent.size, parent.point.y + y * parent.size, parent.point.z + z * parent.size);
        const inherited = scope === data.rootId ? colors[index % colors.length] : parent.color;
        positions.set(id, { point, size, color: data.layout?.colors?.[id] || inherited });
        place(id);
      });
    }
    place(data.rootId);

    const scenes = new Map();
    function scene(scope) {
      if (scenes.has(scope)) return scenes.get(scope);
      const entries = new Map((children.get(scope) || []).map(id => [id, { id, local: true, linked: false }]));
      const links = bundles(scope).map(bundle => ({ ...bundle, ports: {} }));
      const ports = new Map();
      for (const link of links) {
        for (const side of ["from", "to"]) {
          const owner = link[side];
          entries.set(owner.id, { ...owner, linked: true });
          const opposite = link[side === "from" ? "to" : "from"];
          const portIds = [...new Set(link.edges.map(edge => portKinds.has(edge.kind) ? edge[side] : edge.id))].sort();
          const groupKey = owner.id + "/" + side;
          const id = portIds.join("|");
          if (!ports.has(groupKey)) ports.set(groupKey, new Map());
          const group = ports.get(groupKey);
          if (!group.has(id)) group.set(id, { id, portIds, peers: [] });
          const port = group.get(id);
          port.peers.push(positions.get(opposite.id).point.y);
          link.ports[side] = port;
        }
      }
      for (const group of ports.values()) {
        const ordered = [...group.values()];
        const mean = port => port.peers.reduce((sum, y) => sum + y, 0) / port.peers.length;
        ordered.sort((a, b) => mean(b) - mean(a) || a.id.localeCompare(b.id));
        ordered.forEach((port, index) => {
          port.index = index;
          port.count = ordered.length;
        });
      }
      const value = { entries, links };
      scenes.set(scope, value);
      return value;
    }

    const overview = new Set();
    const prescribed = data.layout?.overviewEdges;
    const overviewLinks = scene(data.rootId).links;
    if (data.mode === "code") {
      if (prescribed) {
        const ids = new Set(prescribed);
        for (const link of overviewLinks) {
          if (link.edges.some(edge => ids.has(edge.id))) overview.add(link.id);
        }
      } else {
        const transferIds = new Set();
        function collectTransfers(steps) {
          for (const step of steps) {
            if (step.kind === "transfer") transferIds.add(step.edgeId);
            for (const part of step.branches || step.items || []) collectTransfers(part.steps);
          }
        }
        if (defaultScenario) collectTransfers(defaultScenario.steps);

        // Keep the sample route and enough real cross-cluster handoffs to connect the overview.
        const sets = new Map();
        const head = id => sets.has(id) ? head(sets.get(id)) : id;
        const connected = new Set();
        function include(link) {
          overview.add(link.id);
          connected.add(link.from.id + "/" + link.to.id);
          const from = head(link.from.id), to = head(link.to.id);
          if (from !== to) sets.set(from, to);
        }
        for (const link of overviewLinks) {
          if (link.edges.some(edge => transferIds.has(edge.id)) && !connected.has(link.from.id + "/" + link.to.id)) include(link);
        }
        const weight = ({ kind, condition, branchId }) => (kind === "data" ? 3 : kind === "call" ? 2 : kind === "trigger" ? 1 : 0)
          - (condition || branchId ? .6 : 0);
        const candidates = overviewLinks.filter(link => link.edges.some(edge => portKinds.has(edge.kind)))
          .sort((a, b) => Math.max(...b.edges.map(weight)) - Math.max(...a.edges.map(weight)));
        for (const link of candidates) {
          if (head(link.from.id) !== head(link.to.id)) include(link);
        }
        if (!overview.size) for (const link of overviewLinks) overview.add(link.id);
      }
    }

    function displayLinks(scope, focused = new Set(), all = false) {
      const links = scene(scope).links;
      if (all || scope !== data.rootId || data.mode === "thought") return links;
      return links.filter(link => overview.has(link.id) || link.edges.some(edge => focused.has(edge.id)));
    }

    return { ...maps, data, children, path, parent, scopeOf, common, endpoint, positions, represent, bundles,
      scene, displayLinks, defaultScenario };
  }

  // Rank each connected component along its relations and keep separate lanes for independent paths.
  function arrange(members, links, compare, seed) {
    const incoming = new Map(members.map(id => [id, new Set()]));
    const outgoing = new Map(members.map(id => [id, new Set()]));
    for (const { from, to } of links) {
      outgoing.get(from.id).add(to.id);
      incoming.get(to.id).add(from.id);
    }
    const unassigned = new Set(members);
    const rows = new Map();
    const locations = new Map();
    let widest = 0, laneCount = 0;

    for (const start of members) {
      if (!unassigned.delete(start)) continue;
      const component = [start];
      for (const id of component) {
        for (const neighbor of [...incoming.get(id), ...outgoing.get(id)]) {
          if (unassigned.delete(neighbor)) component.push(neighbor);
        }
      }
      component.sort(compare);
      const pending = new Set(component);
      const waiting = new Map(component.map(id => [id, incoming.get(id).size]));
      const ranks = new Map(component.map(id => [id, 0]));
      const ready = component.filter(id => waiting.get(id) === 0);
      const columns = new Map();
      // Picking a stable starting node for cycles leaves the feedback edges visible.
      while (pending.size) {
        const id = ready.shift() ?? pending.values().next().value;
        pending.delete(id);
        const rank = ranks.get(id);
        if (!columns.has(rank)) columns.set(rank, []);
        columns.get(rank).push(id);
        for (const next of [...outgoing.get(id)].sort(compare)) {
          if (!pending.has(next)) continue;
          ranks.set(next, Math.max(ranks.get(next), rank + 1));
          waiting.set(next, waiting.get(next) - 1);
          if (waiting.get(next) === 0) ready.push(next);
        }
      }

      const band = Math.max(...[...columns.values()].map(column => column.length));
      const laneOf = new Map();
      const predecessorLane = id => {
        const prior = [...incoming.get(id)].filter(other => laneOf.has(other));
        return prior.length ? prior.reduce((sum, other) => sum + laneOf.get(other), 0) / prior.length : (band - 1) / 2;
      };
      for (const [rank, column] of [...columns].sort((a, b) => a[0] - b[0])) {
        column.sort((a, b) => predecessorLane(a) - predecessorLane(b) || compare(a, b));
        column.forEach((id, index) => {
          const lane = column.length > 1 ? index * (band - 1) / (column.length - 1) : predecessorLane(id);
          laneOf.set(id, lane);
          rows.set(id, { rank, lane: lane + laneCount });
        });
        widest = Math.max(widest, rank);
      }
      laneCount += band;
    }

    for (const id of members) {
      const { rank, lane } = rows.get(id);
      const noise = hash(seed + "/" + id) / 4294967296 - .5;
      const x = widest ? mix(-.78, .78, rank / widest) : 0;
      const y = laneCount > 1 ? mix(.64, -.64, lane / (laneCount - 1)) : 0;
      locations.set(id, [x, y + Math.sin(rank * 1.65) * .055, noise * .21]);
    }
    return locations;
  }

  function plan(model, scenario, { overview = false } = {}) {
    const actions = [];
    let scope = model.data.rootId;
    let arrival = null;
    function moveCamera(target, departure, arriving) {
      if (scope === target) return;
      const from = model.path(scope), to = model.path(target);
      const bound = from.findLastIndex((id, index) => to[index] === id);
      for (let i = from.length - 2; i >= bound; i--) {
        actions.push({ kind: "camera", scope: from[i], carry: departure || arriving,
          label: "收起 · " + model.nodes.get(from[i + 1]).label, ms: 600 });
      }
      for (const next of to.slice(bound + 1)) {
        actions.push({ kind: "camera", scope: next, carry: arriving || departure,
          label: "展开 · " + model.nodes.get(next).label, ms: 760 });
      }
      scope = target;
    }

    function sequence(steps, result, guided, context = "") {
      const append = (part, target, claims) => {
        const label = context && part.kind !== "parallel" ? context + " · " + part.label : part.label;
        if (guided) {
          const dataTransfer = part.kind === "transfer" && part.edge.kind === "data";
          const departure = dataTransfer ? { node: part.node, edge: part.edge, side: "from", label } : null;
          const arriving = part.kind !== "event" && arrival && (arrival.node === part.node ||
            (!part.node && model.path(arrival.node).includes(target))) ? arrival : null;
          moveCamera(target, departure, arriving);
          if (part.kind === "transfer") {
            arrival = dataTransfer ? { node: model.endpoint(part.edge, "to"), edge: part.edge, side: "to", label } : null;
          } else if (part.kind === "event" || (part.node && part.node !== arrival?.node)) {
            arrival = null;
          }
        }
        result.push({ ...part, label, claims, scope: guided ? scope : target });
      };
      for (let index = 0; index < steps.length; index++) {
        const step = steps[index];
        const ms = step.ms;
        if (step.kind === "repeat") {
          step.items.forEach((item, itemIndex) => sequence(item.steps, result, guided,
            ["批次 " + (itemIndex + 1) + "/" + step.items.length + " " + item.label, context].filter(Boolean).join(" · ")));
          continue;
        }
        if (step.kind === "fork") {
          const join = steps[++index];
          const branches = step.branches.map(branch => {
            const path = [];
            sequence(branch.steps, path, false, context);
            return { id: branch.id, actions: time(path) };
          });
          const tracks = branches.flatMap(branch => branch.actions.steps);
          const related = tracks.flatMap(part => part.edge
            ? [model.endpoint(part.edge, "from"), model.endpoint(part.edge, "to")]
            : [part.node || part.scope]);
          const cluster = model.common([join.nodeId, ...related]);
          append({ kind: "parallel", label: "并行处理 · 等待 " + branches.length + " 路汇合",
            branches, ms: Math.max(...branches.map(branch => branch.actions.total)) }, cluster, step.claims);
          append({ kind: "join", node: join.nodeId, label: "已汇合 · " + model.nodes.get(join.nodeId).label,
            ms: join.ms ?? 720 }, model.scopeOf(join.nodeId), join.claims);
          continue;
        }
        if (step.kind === "transfer" || step.kind === "choose") {
          const edge = model.edges.get(step.edgeId);
          const source = model.endpoint(edge, "from"), target = model.endpoint(edge, "to");
          const transfer = step.kind === "transfer";
          append({ kind: step.kind, edge, node: source, label: step.payload || step.label || edge.label,
            ms: ms ?? (transfer ? 1020 : 700) }, transfer ? model.common([source, target]) : model.scopeOf(source), step.claims);
          continue;
        }
        const kindLabel = { event: "触发", finish: "完成", run: "处理" }[step.kind];
        append({ kind: step.kind, node: step.nodeId, label: step.label || kindLabel + " · " + model.nodes.get(step.nodeId).label,
          ms: ms ?? (step.kind === "finish" ? 1650 : 850) }, model.scopeOf(step.nodeId), step.claims);
      }
    }

    sequence(scenario.steps, actions, !overview);
    return time(actions);
  }

  // Project the same trace onto the visible layer. Folded work gets one short
  // illumination, bounded independently of the detailed processing duration.
  function overviewPlan(model, samples, scope = model.data.rootId) {
    const projection = id => model.represent(id, scope);
    const folded = ({ id, local }) => local && id !== scope && (model.children.get(id) || []).length > 0;
    const atScope = id => projection(id).local;
    const layered = scope === model.data.rootId ||
      (model.children.get(scope) || []).some(id => model.nodes.get(id).kind === "cluster");

    function stepNodes(step) {
      if (step.kind === "parallel") {
        return step.branches.flatMap(branch => branch.actions.steps.flatMap(stepNodes));
      }
      if (step.kind === "transfer") return [step.node, model.endpoint(step.edge, "to")];
      return step.node ? [step.node] : [];
    }

    function summarize(steps) {
      const result = [];
      let pending = null;
      function flush() {
        if (!pending) return null;
        const { id, children, claims, label } = pending;
        const actualChildren = [...children];
        const glow = { id, children: actualChildren.length ? actualChildren : model.children.get(id) };
        result.push({ kind: "illuminate", scope, node: id, glow, label: label || model.nodes.get(id).label + " · 本轮处理",
          claims: [...claims], ms: clamp(520 + glow.children.length * 64, 580, 1060) });
        pending = null;
        return glow;
      }
      function record(owner, nodes, claims, label) {
        if (pending?.id !== owner.id) {
          flush();
          pending = { id: owner.id, children: new Set(), claims: new Set(), label };
        }
        if (label && !pending.label) pending.label = label;
        for (const id of nodes) {
          const child = model.path(id)[model.path(owner.id).length];
          if (child) pending.children.add(child);
        }
        for (const claim of claims || []) pending.claims.add(claim);
      }

      for (const step of steps) {
        const nodes = stepNodes(step);
        if (!nodes.some(atScope)) continue;
        const owner = projection(nodes[0]);
        const contained = folded(owner) && nodes.every(id => projection(id).id === owner.id);
        if (layered && contained && step.kind !== "finish") {
          record(owner, nodes, step.claims, step.kind === "event" ? step.label : undefined);
          continue;
        }
        if (step.kind === "parallel") {
          flush();
          const branches = step.branches.map(branch => ({ id: branch.id, actions: time(summarize(branch.actions.steps)) }));
          result.push({ ...step, branches, ms: Math.max(...branches.map(branch => branch.actions.total)) });
        } else if (step.kind === "transfer" && layered) {
          const departure = flush();
          const targetNode = nodes[1];
          const receiver = projection(targetNode);
          if (owner.id !== receiver.id) {
            result.push({ ...step, departure: departure?.id === owner.id ? departure : undefined,
              ms: clamp(step.ms * .82, 690, 1030) });
            if (folded(receiver)) record(receiver, [targetNode], []);
          }
        } else if (layered && step.kind === "choose") {
          // The selected edge remains present in the transfer itself.
          continue;
        } else {
          flush();
          result.push(layered ? { ...step, ms: Math.min(step.ms, step.kind === "finish" ? 980 : 480) } : step);
        }
      }
      flush();
      return result;
    }

    const scenarios = Array.isArray(samples) ? samples : [samples];
    return time(scenarios.flatMap(scenario => summarize(plan(model, scenario, { overview: true }).steps)));
  }

  function inletPlan(model, { steps }, scope, portId) {
    const local = id => model.represent(id, scope).local;
    const start = steps.findIndex(step => step.kind === "transfer" && step.edge.to === portId && !local(step.node));
    if (start < 0) return null;
    let end = start + 1;
    while (end < steps.length) {
      const step = steps[end];
      // Stop at the next visit, even when this visit had no outgoing transfer.
      if (step.kind === "transfer" && !local(step.node)) break;
      end++;
      if (step.kind === "finish" || (step.kind === "transfer" && !local(model.endpoint(step.edge, "to")))) break;
    }
    return time(steps.slice(start, end));
  }

  function time(actions) {
    let total = 0;
    const steps = actions.map(action => {
      const start = total;
      total += action.ms;
      return { ...action, start, end: total };
    });
    return { steps, total };
  }

  function at(timeline, elapsed) {
    let lo = 0, hi = timeline.steps.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (elapsed >= timeline.steps[mid].end) lo = mid + 1;
      else hi = mid;
    }
    return timeline.steps[lo];
  }

  return { graph, plan, overviewPlan, inletPlan, at, hash, mix, clamp, v };
})();
