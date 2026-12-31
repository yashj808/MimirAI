from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from app.api.v1.meta import get_system_architecture
from app.config import settings
from app.db.session import get_db
from app.schemas.meta import SystemArchitectureResponse

dev_router = APIRouter(prefix="/dev", tags=["developer"])

ARCHITECTURE_HTML = """<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Developer Observability — System Architecture &amp; Data Flow</title>
  <style>
    :root {
      --bg: #f8fafc;
      --card: #ffffff;
      --muted: #f1f5f9;
      --fg: #0f172a;
      --fg-muted: #64748b;
      --border: #e2e8f0;
      --primary: #0ab1ba;
      --emerald: #10b981;
      --amber: #f59e0b;
    }
    html.dark {
      --bg: #0b1120;
      --card: #111827;
      --muted: #1e293b;
      --fg: #f8fafc;
      --fg-muted: #94a3b8;
      --border: #263245;
      --primary: #0ab1ba;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.45;
    }
    .wrap { max-width: 1400px; margin: 0 auto; padding: 20px; display: flex; flex-direction: column; gap: 18px; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px;
    }
    .row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    h1 { margin: 0; font-size: 20px; }
    h2 { margin: 0 0 4px; font-size: 16px; }
    .sub { font-size: 12px; color: var(--fg-muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .btn {
      border: 1px solid var(--border);
      background: var(--muted);
      color: var(--fg);
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn:hover { border-color: var(--primary); color: var(--primary); }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-top: 14px; }
    .kpi { background: var(--muted); border: 1px solid var(--border); border-radius: 10px; padding: 10px; text-align: center; }
    .kpi-l { font-size: 10px; text-transform: uppercase; color: var(--fg-muted); font-family: ui-monospace, monospace; }
    .kpi-v { font-size: 20px; font-weight: 700; color: var(--primary); font-family: ui-monospace, monospace; }
    .svg-box { overflow-x: auto; border: 1px solid var(--border); border-radius: 12px; background: var(--muted); padding: 10px; margin-top: 12px; }
    svg { width: 100%; min-width: 1040px; height: auto; display: block; user-select: none; }
    .inspector {
      margin-top: 14px;
      border: 1px solid var(--primary);
      background: rgba(10, 177, 186, 0.08);
      border-radius: 12px;
      padding: 14px;
    }
    .io-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; margin-top: 10px; }
    .io-box { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 10px; }
    .io-tag { font-size: 10px; font-weight: 700; text-transform: uppercase; font-family: ui-monospace, monospace; margin-bottom: 4px; }
    .io-in { color: var(--emerald); }
    .io-out { color: var(--primary); }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-word; }
    .pill {
      display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600;
      font-family: ui-monospace, monospace; background: rgba(10,177,186,0.16); color: var(--primary);
    }
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; margin-top: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { background: var(--muted); color: var(--fg-muted); text-align: left; padding: 8px 10px; font-family: ui-monospace, monospace; }
    td { border-top: 1px solid var(--border); padding: 9px 10px; vertical-align: top; }
    tr.clickable { cursor: pointer; }
    tr.clickable:hover { background: var(--muted); }
    tr.active { background: rgba(10, 177, 186, 0.12); }
    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 18px; }
    pre {
      margin: 12px 0 0; background: var(--muted); border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; overflow: auto; font-size: 11px; max-height: 280px;
    }
    .badge-dev {
      background: rgba(245, 158, 11, 0.16); color: var(--amber); padding: 2px 8px;
      border-radius: 999px; font-size: 11px; font-weight: 700; font-family: ui-monospace, monospace;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <section class="card">
      <div class="row">
        <div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <h1>System Architecture &amp; Live Data Flow</h1>
            <span class="badge-dev">DEV OBSERVABILITY ENDPOINT · /dev/architecture</span>
          </div>
          <div id="meta-line" class="sub" style="margin-top:4px;">Loading live telemetry from /dev/architecture/data...</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-all" class="btn" style="display:none;" type="button">Show All Flows</button>
          <button id="btn-refresh" class="btn" type="button">Refresh Telemetry</button>
          <button id="btn-theme" class="btn" type="button">Toggle Light / Dark</button>
        </div>
      </div>
      <div id="kpis" class="kpis"></div>
    </section>

    <section class="card">
      <h2>Interactive Information &amp; Data Flow Diagram</h2>
      <div class="sub">Click any system block to filter its connected flows, or click any I/O arrow badge to inspect exact Input → Output formats.</div>
      <div class="svg-box">
        <svg id="arch-svg" viewBox="0 0 1320 655" role="region" aria-label="System Architecture and Data Flow Diagram"></svg>
      </div>
      <div id="inspector" class="inspector" aria-label="Selected Data Flow I/O Contract"></div>
    </section>

    <section class="card">
      <h2 id="matrix-title">Block-to-Block Information Flow &amp; I/O Formats</h2>
      <div class="sub">Exact data contract at every boundary. Click any row to highlight it on the diagram.</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Flow (Source → Target)</th>
              <th>Protocol</th>
              <th>Input Format (IN)</th>
              <th>Output Format (OUT)</th>
            </tr>
          </thead>
          <tbody id="edge-tbody"></tbody>
        </table>
      </div>
    </section>

    <div class="two-col">
      <section class="card">
        <h2 id="routes-title">Live Registered Backend Routes</h2>
        <div class="sub">Introspected live from FastAPI OpenAPI schema.</div>
        <div class="table-wrap" style="max-height:290px;overflow-y:auto;">
          <table>
            <thead><tr><th>Method</th><th>Path</th></tr></thead>
            <tbody id="routes-tbody"></tbody>
          </table>
        </div>
      </section>
      <section class="card">
        <h2>Live Mermaid Source</h2>
        <div class="sub">Copy directly into Markdown or architecture docs.</div>
        <pre id="mermaid-pre"></pre>
      </section>
    </div>
  </div>

  <script>
    const NODE_LAYOUTS = {
      frontend:     { x: 20,   y: 135, w: 235, h: 112 },
      localstorage: { x: 20,   y: 355, w: 235, h: 112 },
      api:          { x: 365,  y: 245, w: 235, h: 116 },
      rules:        { x: 710,  y: 58,  w: 245, h: 88 },
      projection:   { x: 710,  y: 162, w: 245, h: 88 },
      insights:     { x: 710,  y: 266, w: 245, h: 88 },
      optimizer:    { x: 710,  y: 370, w: 245, h: 88 },
      refresh:      { x: 710,  y: 474, w: 245, h: 90 },
      sqlite:       { x: 1065, y: 150, w: 235, h: 114 },
      fpl_api:      { x: 1065, y: 385, w: 235, h: 114 },
    };
    const LAYER_COLORS = {
      client: "#0ab1ba", backend: "#6366f1", service: "#10b981",
      ingestion: "#f59e0b", storage: "#3b82f6", external: "#ec4899",
    };

    let archData = null;
    let selectedEdgeId = "fe-api";
    let selectedNodeId = null;

    function esc(s) {
      return String(s ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;" }[c]));
    }

    function computePath(edgeId, src, dst) {
      if (edgeId === "api-db") {
        const x1 = src.x + src.w / 2, y1 = src.y, x2 = dst.x + dst.w / 2, y2 = dst.y, topY = 38;
        return { d: `M ${x1} ${y1} C ${x1} ${topY}, ${x2} ${topY}, ${x2} ${y2}`, mx: (x1 + x2) / 2, my: topY + 6 };
      }
      if (edgeId === "api-fpl") {
        const x1 = src.x + src.w / 2, y1 = src.y + src.h, x2 = dst.x + dst.w / 2, y2 = dst.y + dst.h, botY = 620;
        return { d: `M ${x1} ${y1} C ${x1} ${botY}, ${x2} ${botY}, ${x2} ${y2}`, mx: (x1 + x2) / 2, my: botY - 4 };
      }
      if (Math.abs(src.x - dst.x) < 40) {
        const x = src.x + src.w / 2, y1 = src.y + src.h, y2 = dst.y;
        return { d: `M ${x} ${y1} L ${x} ${y2}`, mx: x, my: (y1 + y2) / 2 };
      }
      const x1 = src.x + src.w, y1 = src.y + src.h / 2, x2 = dst.x, y2 = dst.y + dst.h / 2;
      const cx1 = x1 + (x2 - x1) * 0.48, cx2 = x2 - (x2 - x1) * 0.48;
      return { d: `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
    }

    function getActiveEdge() {
      if (!archData) return null;
      if (selectedEdgeId) return archData.edges.find(e => e.id === selectedEdgeId) || archData.edges[0];
      if (selectedNodeId) return archData.edges.find(e => e.source === selectedNodeId || e.target === selectedNodeId) || archData.edges[0];
      return archData.edges[0];
    }

    function render() {
      if (!archData) return;
      const nodesById = new Map(archData.nodes.map(n => [n.id, n]));
      const activeEdge = getActiveEdge();

      document.getElementById("btn-all").style.display = selectedNodeId ? "inline-block" : "none";
      document.getElementById("meta-line").textContent =
        `Season ${archData.season} · Freshness: ${archData.is_stale ? "STALE" : "LIVE"} · ` +
        `Auto-Refresh: ${archData.auto_refresh_enabled ? archData.refresh_interval_minutes + "m" : "OFF"} · ` +
        `Generated: ${new Date(archData.generated_at).toLocaleString()}`;

      const m = archData.database_metrics;
      const kpiItems = [
        ["Players", m.players], ["Fixtures", m.fixtures], ["Teams", m.teams],
        ["Gameweeks", m.gameweeks], ["History Rows", m.player_gameweek_stats],
        ["Snapshots", m.data_snapshots], ["API Routes", archData.routes.length],
      ];
      document.getElementById("kpis").innerHTML = kpiItems.map(([l, v]) =>
        `<div class="kpi"><div class="kpi-l">${esc(l)}</div><div class="kpi-v">${esc(v)}</div></div>`
      ).join("");

      // Build SVG
      const geom = archData.edges.map(e => {
        const s = NODE_LAYOUTS[e.source], t = NODE_LAYOUTS[e.target];
        return s && t ? { edge: e, ...computePath(e.id, s, t) } : null;
      }).filter(Boolean);

      const lanes = [
        [137, "1. CLIENT LAYER"], [482, "2. API GATEWAY"],
        [832, "3. DOMAIN & INGESTION"], [1182, "4. STORAGE & UPSTREAM"],
      ];

      let svg = `
        <defs>
          <marker id="arr-def" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8" />
          </marker>
          <marker id="arr-act" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#0ab1ba" />
          </marker>
        </defs>`;

      for (const [x, label] of lanes) {
        svg += `<text x="${x}" y="18" text-anchor="middle" fill="var(--fg-muted)" font-family="ui-monospace,monospace" font-size="11" font-weight="700">${esc(label)}</text>`;
      }

      // Layer 1: Paths
      for (const { edge, d } of geom) {
        const hi = (activeEdge && activeEdge.id === edge.id) ||
          (selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId));
        const op = selectedNodeId && !hi ? 0.2 : 0.92;
        const dash = edge.source === "refresh" ? ' stroke-dasharray="6 4"' : "";
        svg += `<path d="${d}" fill="none" stroke="${hi ? "#0ab1ba" : "#94a3b8"}" stroke-width="${hi ? 2.6 : 1.5}"${dash} marker-end="url(#${hi ? "arr-act" : "arr-def"})" opacity="${op}" />`;
      }

      // Layer 2: Nodes
      for (const node of archData.nodes) {
        const b = NODE_LAYOUTS[node.id];
        if (!b) continue;
        const active = selectedNodeId === node.id || (activeEdge && (activeEdge.source === node.id || activeEdge.target === node.id));
        const stroke = active ? "#0ab1ba" : (LAYER_COLORS[node.layer] || "#10b981");
        const dot = node.status === "stale" ? "#f59e0b" : "#10b981";
        const summary = (node.metrics_summary || "");
        const trimmed = summary.length > 35 ? summary.slice(0, 35) + "…" : summary;
        svg += `
          <g data-node="${esc(node.id)}" role="button" tabindex="0" aria-label="Filter flows for ${esc(node.label)}" style="cursor:pointer;">
            <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="12" fill="var(--card)" stroke="${stroke}" stroke-width="${active ? 2.6 : 1.5}" />
            <circle cx="${b.x + b.w - 14}" cy="${b.y + 16}" r="4.5" fill="${dot}" />
            <text x="${b.x + 12}" y="${b.y + 19}" fill="var(--fg-muted)" font-family="ui-monospace,monospace" font-size="9.5" font-weight="700">${esc(node.layer.toUpperCase())}</text>
            <text x="${b.x + 12}" y="${b.y + 42}" fill="var(--fg)" font-size="12.5" font-weight="600">${esc(node.label)}</text>
            <text x="${b.x + 12}" y="${b.y + 63}" fill="#0ab1ba" font-family="ui-monospace,monospace" font-size="9.5">${esc(trimmed)}</text>
            <text x="${b.x + 12}" y="${b.y + b.h - 10}" fill="var(--fg-muted)" font-family="ui-monospace,monospace" font-size="8.5">Click to filter I/O flows</text>
          </g>`;
      }

      // Layer 3: Edge I/O Badges (on top)
      for (const { edge, mx, my } of geom) {
        const hi = (activeEdge && activeEdge.id === edge.id) ||
          (selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId));
        const op = selectedNodeId && !hi ? 0.3 : 1;
        const text = `${edge.protocol.split(" ")[0]} · I/O`;
        const pw = Math.max(84, text.length * 6.2 + 16);
        svg += `
          <g data-edge="${esc(edge.id)}" role="button" tabindex="0" aria-label="Inspect I/O flow: ${esc(edge.source)} to ${esc(edge.target)} (${esc(edge.label)})" style="cursor:pointer;" opacity="${op}">
            <rect x="${mx - pw / 2}" y="${my - 11}" width="${pw}" height="22" rx="7" fill="${hi ? "#0ab1ba" : "var(--card)"}" stroke="${hi ? "#0ab1ba" : "var(--border)"}" stroke-width="1.2" />
            <text x="${mx}" y="${my + 3.5}" text-anchor="middle" fill="${hi ? "#ffffff" : "var(--fg)"}" font-family="ui-monospace,monospace" font-size="9.5" font-weight="600">${esc(text)}</text>
          </g>`;
      }

      const svgEl = document.getElementById("arch-svg");
      svgEl.innerHTML = svg;
      svgEl.querySelectorAll("[data-node]").forEach(el => {
        const id = el.getAttribute("data-node");
        const act = () => { selectedNodeId = selectedNodeId === id ? null : id; selectedEdgeId = null; render(); };
        el.addEventListener("click", act);
        el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
      });
      svgEl.querySelectorAll("[data-edge]").forEach(el => {
        const id = el.getAttribute("data-edge");
        const act = () => { selectedEdgeId = id; selectedNodeId = null; render(); };
        el.addEventListener("click", act);
        el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
      });

      // Inspector
      if (activeEdge) {
        const sLabel = nodesById.get(activeEdge.source)?.label || activeEdge.source;
        const tLabel = nodesById.get(activeEdge.target)?.label || activeEdge.target;
        document.getElementById("inspector").innerHTML = `
          <div class="row">
            <div style="font-size:14px;font-weight:700;">
              ${esc(sLabel)} <span style="color:var(--primary);">→</span> ${esc(tLabel)}
              <span class="pill" style="margin-left:8px;">${esc(activeEdge.protocol)}</span>
            </div>
            <div class="sub">${esc(activeEdge.label)}</div>
          </div>
          <div class="io-grid">
            <div class="io-box">
              <div class="io-tag io-in">Input / Request Format (IN)</div>
              <code>${esc(activeEdge.input_format)}</code>
            </div>
            <div class="io-box">
              <div class="io-tag io-out">Output / Response Format (OUT)</div>
              <code>${esc(activeEdge.output_format)}</code>
            </div>
          </div>`;
      }

      // Matrix table
      const filtered = selectedNodeId
        ? archData.edges.filter(e => e.source === selectedNodeId || e.target === selectedNodeId)
        : archData.edges;
      document.getElementById("matrix-title").textContent = selectedNodeId
        ? `Block-to-Block Information Flow & I/O Formats (Filtered: ${nodesById.get(selectedNodeId)?.label || selectedNodeId})`
        : "Block-to-Block Information Flow & I/O Formats";

      const tbody = document.getElementById("edge-tbody");
      tbody.innerHTML = filtered.map(e => {
        const sLabel = nodesById.get(e.source)?.label || e.source;
        const tLabel = nodesById.get(e.target)?.label || e.target;
        const isAct = activeEdge && activeEdge.id === e.id;
        return `
          <tr class="clickable ${isAct ? "active" : ""}" data-row-edge="${esc(e.id)}">
            <td><strong>${esc(sLabel)} → ${esc(tLabel)}</strong><div class="sub">${esc(e.label)}</div></td>
            <td style="color:var(--primary);font-family:ui-monospace,monospace;">${esc(e.protocol)}</td>
            <td><code>${esc(e.input_format)}</code></td>
            <td><code>${esc(e.output_format)}</code></td>
          </tr>`;
      }).join("");
      tbody.querySelectorAll("[data-row-edge]").forEach(tr => {
        tr.addEventListener("click", () => {
          selectedEdgeId = tr.getAttribute("data-row-edge");
          render();
        });
      });

      // Routes & Mermaid
      document.getElementById("routes-title").textContent = `Live Registered Backend Routes (${archData.routes.length})`;
      document.getElementById("routes-tbody").innerHTML = archData.routes.map(r =>
        `<tr><td style="color:var(--primary);font-weight:700;font-family:ui-monospace,monospace;">${esc(r.methods.join(", "))}</td><td><code>${esc(r.path)}</code></td></tr>`
      ).join("");
      document.getElementById("mermaid-pre").textContent = archData.mermaid;
    }

    async function load() {
      const res = await fetch("/dev/architecture/data");
      if (!res.ok) throw new Error("HTTP " + res.status);
      archData = await res.json();
      render();
    }

    document.getElementById("btn-refresh").addEventListener("click", () => load().catch(console.error));
    document.getElementById("btn-all").addEventListener("click", () => { selectedNodeId = null; render(); });
    document.getElementById("btn-theme").addEventListener("click", () => document.documentElement.classList.toggle("dark"));
    load().catch(err => { document.getElementById("meta-line").textContent = "Error: " + err.message; });
  </script>
</body>
</html>
"""


@dev_router.get("/architecture", response_class=HTMLResponse, include_in_schema=False)
def get_dev_architecture_page() -> HTMLResponse:
    """Standalone developer observability UI for system architecture & block-to-block I/O flows."""
    if not settings.dev_endpoints_enabled:
        raise HTTPException(status_code=404, detail="Not found.")
    return HTMLResponse(content=ARCHITECTURE_HTML)


@dev_router.get("/architecture/data", response_model=SystemArchitectureResponse)
def get_dev_architecture_data(
    request: Request,
    db: Session = Depends(get_db),
) -> SystemArchitectureResponse:
    """Live JSON backing the standalone /dev/architecture developer observability page."""
    return get_system_architecture(request, db)
