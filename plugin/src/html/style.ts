// The HTML panel's styles: orange and black for this panel only. Orca's app theme stays as it is;
// fonts, radius and the light/dark switch come from the frame's `--orca-*` variables and `<html>` class.
export const PANEL_CSS = `
:root {
  --na-orange: #ff7a1a;
  --na-orange-soft: #ff9a4d;
  --na-bg: #0b0b0b;
  --na-surface: #151210;
  --na-raise: #1f1813;
  --na-line: #2b2420;
  --na-text: #f2e8dc;
  --na-muted: #9a8c80;
  --na-red: #ff4d3d;
  --na-amber: #ffb547;
  --na-radius: var(--orca-radius, 6px);
}
html.light {
  --na-bg: #fffaf4;
  --na-surface: #fff1e3;
  --na-raise: #ffe6cc;
  --na-line: #f0d6bd;
  --na-text: #1a120b;
  --na-muted: #7a6656;
  --na-orange: #e85d00;
  --na-orange-soft: #c44f00;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--na-bg); color: var(--na-text); }
body { font: 12px/1.35 var(--orca-font-sans, system-ui, sans-serif); }
button { font: inherit; cursor: pointer; }
button:focus-visible, .na-row:focus-visible { outline: 2px solid var(--na-orange); outline-offset: 1px; }

.na-root { padding: 8px; display: flex; flex-direction: column; gap: 10px; }
.na-bar { display: flex; align-items: center; gap: 8px; }
.na-brand { font-weight: 700; letter-spacing: 0.12em; font-size: 10px; color: var(--na-orange); flex: 1; }
.na-next {
  background: var(--na-orange); color: #0b0b0b; border: 0; border-radius: var(--na-radius);
  padding: 4px 10px; font-weight: 600;
}
.na-next:hover { background: var(--na-orange-soft); }
.na-next:disabled { opacity: 0.4; cursor: default; }

.na-note {
  display: flex; gap: 6px; align-items: start; padding: 6px 8px; border-radius: var(--na-radius);
  border: 1px solid var(--na-orange); background: var(--na-raise);
}
.na-note span { flex: 1; }
.na-note button { background: none; border: 0; color: var(--na-muted); padding: 0 2px; }

.na-head {
  display: flex; justify-content: space-between; margin: 0 0 4px; font-size: 10px; font-weight: 600;
  text-transform: uppercase; letter-spacing: 0.08em; color: var(--na-muted);
  border-bottom: 1px solid var(--na-line); padding-bottom: 3px;
}
.na-section[data-section="needs"] .na-head { color: var(--na-orange); border-color: var(--na-orange); }
.na-count { font-variant-numeric: tabular-nums; }
.na-empty { margin: 2px 0; color: var(--na-muted); }
.na-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }

.na-row {
  position: relative; display: grid; grid-template-columns: 8px 1fr auto auto auto; align-items: center;
  gap: 6px; padding: 3px 4px 3px 6px; border-radius: 4px; background: var(--na-surface); min-height: 24px;
}
.na-row:hover, .na-row:focus-within { background: var(--na-raise); }
.na-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--na-muted); }
.na-row--blocked .na-dot { background: var(--na-red); }
.na-row--waiting .na-dot { background: var(--na-orange); }
.na-row--done .na-dot, .na-row--idle .na-dot { background: var(--na-muted); }
.na-row--working .na-dot { background: var(--na-amber); animation: na-pulse 1.6s ease-in-out infinite; }
@keyframes na-pulse { 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .na-row--working .na-dot { animation: none; } }

.na-main { min-width: 0; display: flex; gap: 6px; align-items: baseline; }
.na-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.na-pin { color: var(--na-orange); margin-right: 3px; }
.na-meta { color: var(--na-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; flex: 1; }
.na-state { font-size: 10px; color: var(--na-muted); text-transform: uppercase; letter-spacing: 0.05em; }
.na-row--blocked .na-state { color: var(--na-red); }
.na-row--waiting .na-state { color: var(--na-orange); }
.na-age { font-variant-numeric: tabular-nums; color: var(--na-muted); min-width: 24px; text-align: right; }

.na-jump {
  border: 1px solid var(--na-line); background: transparent; color: var(--na-text);
  border-radius: var(--na-radius); padding: 1px 8px; font-size: 11px;
}
.na-jump:hover { border-color: var(--na-orange); color: var(--na-orange); }
.na-jump--next { background: var(--na-orange); border-color: var(--na-orange); color: #0b0b0b; font-weight: 600; }
.na-jump--next:hover { background: var(--na-orange-soft); color: #0b0b0b; }

.na-card {
  display: none; position: absolute; left: 0; right: 0; top: 100%; z-index: 5; margin-top: 2px;
  padding: 8px; border-radius: var(--na-radius); background: var(--na-bg);
  border: 1px solid var(--na-orange); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
}
.na-row:hover .na-card, .na-row:focus-within .na-card { display: block; }
.na-card div { display: flex; gap: 6px; }
.na-card span { color: var(--na-muted); min-width: 60px; }
.na-card-label { margin-top: 6px; color: var(--na-orange); font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; }
.na-card code, .na-card pre {
  display: block; margin: 2px 0 0; font: 11px/1.4 var(--orca-font-mono, ui-monospace, monospace);
  white-space: pre-wrap; word-break: break-word; max-height: 160px; overflow: auto; color: var(--na-text);
}
`
