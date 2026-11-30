#!/usr/bin/env python3
"""Validate a normalized star-map graph and generate a self-contained HTML."""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import tempfile
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / "assets"
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\Z")
PORT_KINDS = {"data", "call", "trigger"}
NODE_KINDS = {"cluster", "operation", "event", "state", "concept"}
CONSTELLATION_FORMS = {"queue", "batch", "parallel", "galaxy"}
RELATIONS = {"cause", "prerequisite", "supports", "opposes", "relates"}
PROCESSORS = {"cpu", "mixed", "gpu", "device", "host-device"}
BOTTLENECKS = {"lock", "files", "cpu", "upload", "gpu", "network", "trigger", "device"}


def require(condition, at, message):
    if not condition:
        raise ValueError(f"{at}: {message}")


def text(value):
    return isinstance(value, str) and bool(value.strip())


def records(graph, key):
    values = graph.get(key, [])
    require(isinstance(values, list), key, "expected an array")
    result = {}
    for number, record in enumerate(values):
        location = f"{key}[{number}]"
        require(isinstance(record, dict), location, "expected an object")
        identifier = record.get("id")
        require(isinstance(identifier, str) and ID.fullmatch(identifier), location, "invalid id")
        require(identifier not in result, location, f"duplicate id {identifier}")
        result[identifier] = record
    return result


def validate_claims(owner, at, sources):
    claims = owner.get("claims", [])
    require(isinstance(claims, list), at, "claims must be an array")
    for claim in claims:
        require(isinstance(claim, dict) and text(claim.get("text")), at, "invalid claim")
        refs = claim.get("sourceIds", [])
        require(isinstance(refs, list) and all(isinstance(ref, str) and ref in sources for ref in refs),
                at, "unknown source in claim")
        status = claim.get("status")
        require(status in {"fact", "inferred", "unknown"}, at, "invalid claim status")
        require(bool(refs) if status == "fact" else text(claim.get("note")), at,
                "facts need a source, inferred and unknown claims need a note")


def validate_step(step, location, sources):
    require(isinstance(step, dict), location, "step must be an object")
    if "ms" in step:
        require(type(step["ms"]) in {int, float} and 100 <= step["ms"] <= 15000,
                location, "ms must be between 100 and 15000")
    for key in ("label", "payload"):
        if key in step:
            require(text(step[key]), location, f"{key} must be non-empty text")
    validate_claims(step, location, sources)


def validate_scenario(scenario, nodes, edges, ports, sources):
    at = f"scenario {scenario['id']}"
    entry = scenario.get("entryNodeId")
    require(text(scenario.get("label")) and entry in nodes, at, "scenario needs a label and entry node")
    require(text(scenario.get("sample")) or isinstance(scenario.get("sample"), dict), at, "sample required")
    require(isinstance(scenario.get("loop", True), bool), at, "loop must be true or false")
    steps = scenario.get("steps")
    require(isinstance(steps, list) and len(steps) >= 2 and all(isinstance(s, dict) for s in steps),
            at, "expected two or more step objects")
    require(steps[0].get("kind") in {"event", "run"} and steps[0].get("nodeId") == entry,
            at, "first step must use the entry node")
    require(steps[-1].get("kind") == "finish", at, "last step must be finish")

    def walk(sequence, current, location, top_level=False):
        require(isinstance(sequence, list) and sequence, location, "expected non-empty steps")
        pending = None
        index = 0
        while index < len(sequence):
            step = sequence[index]
            here = f"{location}[{index}]"
            validate_step(step, here, sources)
            kind = step.get("kind")
            require(not pending or kind == "transfer", here, "choose must be followed by its transfer")
            if kind in {"event", "run", "finish"}:
                node = step.get("nodeId")
                require(node in nodes, here, "unknown node")
                require(kind != "event" or nodes[node]["kind"] == "event", here, "event step needs an event node")
                if kind == "finish":
                    require(top_level and index == len(sequence) - 1, here, "finish belongs at the end of the scenario")
                    require(nodes[node]["kind"] == "state", here, "finish needs a state node")
                require(kind == "event" or node == current, here, "step must operate at the current node")
                current = node
            elif kind in {"choose", "transfer"}:
                edge_id = step.get("edgeId")
                edge = edges.get(edge_id)
                require(edge is not None and edge["kind"] in PORT_KINDS, here, "expected an executable edge")
                require(ports[edge["from"]]["nodeId"] == current, here, "edge does not start at the current node")
                conditional = bool(edge.get("branchId") or edge.get("condition"))
                if kind == "choose":
                    require(conditional and text(step.get("label")), here, "choose needs a conditional edge and sample outcome")
                    pending = edge_id
                else:
                    require(pending == edge_id if conditional or pending else True, here, "transfer does not match the choice")
                    pending = None
                    current = ports[edge["to"]]["nodeId"]
            elif kind == "repeat":
                items = step.get("items")
                require(isinstance(items, list) and items, here, "repeat needs finite sample items")
                for number, item in enumerate(items, 1):
                    require(isinstance(item, dict) and text(item.get("label")), here, "sample item needs a label")
                    current = walk(item.get("steps"), current, f"{here}.items[{number}]")
            elif kind == "fork":
                branches = step.get("branches")
                join = sequence[index + 1] if index + 1 < len(sequence) else None
                require(text(step.get("id")) and isinstance(branches, list) and len(branches) >= 2,
                        here, "fork needs an id and two or more branches")
                require(isinstance(join, dict) and join.get("kind") == "join" and join.get("forkId") == step["id"],
                        here, "fork must be followed by its join")
                validate_step(join, f"{location}[{index + 1}]", sources)
                require(join.get("nodeId") in nodes, here, "unknown join node")
                seen = set()
                for branch in branches:
                    require(isinstance(branch, dict) and text(branch.get("id")) and branch["id"] not in seen,
                            here, "branches need unique ids")
                    seen.add(branch["id"])
                    end = walk(branch.get("steps"), current, f"{here}.{branch['id']}")
                    require(end == join["nodeId"], here, f"branch {branch['id']} does not reach the join")
                current = join["nodeId"]
                index += 1
            else:
                raise ValueError(f"{here}: unsupported step {kind!r}")
            index += 1
        require(not pending, location, "condition has no transfer")
        return current

    walk(steps, entry, at, top_level=True)


def validate(graph):
    require(isinstance(graph, dict), "graph", "expected an object")
    require(type(graph.get("schemaVersion")) is int and graph["schemaVersion"] == 1, "graph", "expected schemaVersion 1")
    require(graph.get("mode") in {"code", "thought"} and text(graph.get("title")), "graph", "mode and title are required")
    nodes, ports, edges, sources, scenarios = (records(graph, key) for key in
                                               ("nodes", "ports", "edges", "sources", "scenarios"))
    root = graph.get("rootId")
    require(root in nodes and nodes[root].get("kind") == "cluster", "rootId", "expected a root cluster")
    if "description" in graph:
        require(text(graph["description"]), "description", "expected non-empty text")
    for source in sources.values():
        require(text(source.get("locator")) and text(source.get("kind")), source["id"], "source needs kind and locator")
        if "excerpt" in source:
            require(text(source["excerpt"]), source["id"], "excerpt must be non-empty text")
    for identifier, node in nodes.items():
        require(node.get("kind") in NODE_KINDS and text(node.get("label")), identifier, "invalid node kind or label")
        parent = node.get("parentId")
        require(parent is None if identifier == root else parent in nodes and nodes[parent]["kind"] == "cluster",
                identifier, "parent must be a cluster, only the root may have no parent")
        require(isinstance(node.get("details", {}), dict), identifier, "details must be an object")
        details = node.get("details", {})
        if "processor" in details:
            processor = details["processor"]
            require(isinstance(processor, dict) and isinstance(processor.get("kind"), str)
                    and processor["kind"] in PROCESSORS and ("detail" not in processor or text(processor["detail"])),
                    f"{identifier}.details.processor", "expected a processor kind and optional description")
        if isinstance(details.get("bottleneck"), dict):
            risk = details["bottleneck"]
            kinds = risk.get("kinds")
            require(isinstance(kinds, list) and kinds and all(isinstance(kind, str) and kind in BOTTLENECKS for kind in kinds)
                    and len(set(kinds)) == len(kinds) and text(risk.get("reason")),
                    f"{identifier}.details.bottleneck", "expected distinct bottleneck kinds and a reason")
        seen = set()
        current = identifier
        while current != root:
            require(current not in seen and current in nodes, identifier, "cyclic or disconnected hierarchy")
            seen.add(current)
            current = nodes[current].get("parentId")
        validate_claims(node, identifier, sources)
    for identifier, port in ports.items():
        require(port.get("nodeId") in nodes and port.get("direction") in {"in", "out"}, identifier, "invalid port owner or direction")
        require(port.get("kind") in PORT_KINDS and text(port.get("payloadType")) and text(port.get("label")),
                identifier, "invalid port kind, label or payload type")
        if "fields" in port:
            fields = port["fields"]
            require(isinstance(fields, dict) and fields and all(text(name) and text(description) for name, description in fields.items()),
                    f"{identifier}.fields", "expected field names and descriptions")
    for identifier, edge in edges.items():
        kind = edge.get("kind")
        require(text(edge.get("label")), identifier, "edge needs a label")
        for key in ("branchId", "condition"):
            if key in edge:
                require(text(edge[key]), identifier, f"{key} must be non-empty text")
        if kind in PORT_KINDS:
            a, b = ports.get(edge.get("from")), ports.get(edge.get("to"))
            require(a and b, identifier, "unknown port")
            require(a["direction"] == "out" and b["direction"] == "in", identifier, "expected output to input")
            require(a["kind"] == b["kind"] == kind, identifier, "port and edge kinds differ")
            require(a["payloadType"] == b["payloadType"] or "unknown" in {a["payloadType"], b["payloadType"]},
                    identifier, "incompatible payload types")
        else:
            require(kind in {"dependency", "thought"} and edge.get("from") in nodes and edge.get("to") in nodes,
                    identifier, "dependency and thought edges need node endpoints")
            require(kind != "thought" or edge.get("relation") in RELATIONS, identifier, "invalid thought relation")
        validate_claims(edge, identifier, sources)
    for scenario in scenarios.values():
        validate_claims(scenario, scenario["id"], sources)
        validate_scenario(scenario, nodes, edges, ports, sources)
    layout = graph.get("layout", {})
    require(isinstance(layout, dict) and isinstance(layout.get("positions", {}), dict), "layout", "invalid layout")
    require(type(layout.get("seed", 0)) is int, "layout", "seed must be an integer")
    for identifier, position in layout.get("positions", {}).items():
        require(identifier in nodes and isinstance(position, list) and len(position) == 3 and
                all(type(x) in {int, float} and math.isfinite(x) and abs(x) <= 1.2 for x in position),
                identifier, "expected a known node and three local coordinates in ±1.2")

    colors = layout.get("colors", {})
    require(isinstance(colors, dict), "layout.colors", "expected an object")
    for identifier, color in colors.items():
        require(identifier in nodes and isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color),
                identifier, "expected a known node and a six-digit hex color")
    constellations = layout.get("constellations", {})
    require(isinstance(constellations, dict), "layout.constellations", "expected an object")
    for identifier, form in constellations.items():
        location = f"layout.constellations.{identifier}"
        require(identifier in nodes and nodes[identifier]["kind"] == "cluster", location, "expected a cluster ID")
        require(isinstance(form, str) and form in CONSTELLATION_FORMS,
                location, "expected queue, batch, parallel, or galaxy")
    if "primaryScenario" in layout:
        require(isinstance(layout["primaryScenario"], str) and layout["primaryScenario"] in scenarios,
                "layout.primaryScenario", "expected a known scenario")
    if "overviewScenarios" in layout:
        playlist = layout["overviewScenarios"]
        require(isinstance(playlist, list) and playlist
                and all(isinstance(scenario, str) and scenario in scenarios for scenario in playlist)
                and len(set(playlist)) == len(playlist), "layout.overviewScenarios", "expected distinct known scenario IDs")
    if "overviewEdges" in layout:
        overview = layout["overviewEdges"]
        require(isinstance(overview, list) and all(isinstance(edge, str) and edge in edges for edge in overview)
                and len(set(overview)) == len(overview), "layout.overviewEdges", "expected distinct known edge IDs")


def build(graph):
    encoded = json.dumps(graph, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    replacements = {"DATA": encoded, "CSS": (ASSETS / "style.css").read_text(encoding="utf-8"),
                    "MODEL": (ASSETS / "model.js").read_text(encoding="utf-8"),
                    "SKY": (ASSETS / "sky.js").read_text(encoding="utf-8"),
                    "VIEW": (ASSETS / "view.js").read_text(encoding="utf-8")}
    template = (ASSETS / "template.html").read_text(encoding="utf-8")
    return re.sub(r"@@(DATA|CSS|MODEL|SKY|VIEW)@@", lambda match: replacements[match[1]], template)


def write_output(output, html):
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", prefix=".star-map-",
                                         dir=output.parent, delete=False) as temporary:
            temporary_path = Path(temporary.name)
            temporary.write(html)
        temporary_path.replace(output)
    finally:
        if temporary_path:
            temporary_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("graph", type=Path)
    parser.add_argument("output", nargs="?", type=Path, default=Path("star-map.html"))
    parser.add_argument("--validate-only", action="store_true")
    args = parser.parse_args()
    try:
        graph = json.loads(args.graph.read_text(encoding="utf-8"))
        validate(graph)
        if args.validate_only:
            print(f"Graph valid: {args.graph}")
        else:
            require(args.graph.resolve() != args.output.resolve(), "output", "cannot overwrite the input graph")
            html = build(graph)
            write_output(args.output, html)
            print(args.output.resolve())
    except (ValueError, TypeError, KeyError, RecursionError, OSError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
