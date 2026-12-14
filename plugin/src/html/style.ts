// The panel's styles: Orca's own theme greys (--orca-background/card/border/foreground) with one
// accent color, used sparingly by default. `panel.theme` in config.json overrides any of these
// variables (src/html/theme.ts writes them after this sheet) and can spread the accent wider
// (`accentUsage: "full"`, the `na-accent-full` class at the end). Orca's app theme stays as it is; fonts,
// radius and the light/dark switch come from the frame's `--orca-*` variables and `<html>` class.
// Rows never wrap: each closed row is one grid line where only the title shrinks (ellipsis).
export const PANEL_CSS = `
:root {
  --na-accent: #7c5cff;
  --na-accent-soft: color-mix(in srgb, var(--na-accent) 85%, #000000);
  --na-on-accent: #ffffff;
  --na-bg: var(--orca-background, #0a0a0a);
  --na-surface: var(--orca-card, #171717);
  --na-raise: color-mix(in srgb, var(--na-surface) 88%, var(--na-text));
  --na-line: var(--orca-border, #262626);
  --na-line-strong: color-mix(in srgb, var(--na-line) 70%, var(--na-text));
  --na-text: var(--orca-foreground, #fafafa);
  --na-muted: #a1a1a1;
  --na-red: oklch(0.704 0.191 22.216);
  --na-amber: oklch(0.82 0.15 80);
  --na-green: oklch(0.6731 0.1624 144.208);
  --na-radius: var(--orca-radius, 6px);
  --na-mono: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  color-scheme: dark;
}
html.light {
  --na-bg: var(--orca-background, #ffffff);
  --na-surface: var(--orca-card, #f5f5f5);
  --na-raise: color-mix(in srgb, var(--na-surface) 92%, var(--na-text));
  --na-line: var(--orca-border, #e5e5e5);
  --na-line-strong: color-mix(in srgb, var(--na-line) 80%, var(--na-text));
  --na-text: var(--orca-foreground, #0a0a0a);
  --na-muted: #6a7282;
  --na-accent: #6941e0;
  --na-accent-soft: color-mix(in srgb, var(--na-accent) 80%, #000000);
  --na-on-accent: #ffffff;
  --na-red: oklch(0.577 0.245 27.325);
  --na-amber: oklch(0.6 0.13 65);
  --na-green: oklch(0.5234 0.1347 144.167);
  color-scheme: light;
}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--na-bg); color: var(--na-text); }
body { font: 12px/1.35 var(--orca-font-sans, system-ui, sans-serif); overflow-x: hidden; }
button, input, select { font: inherit; color: inherit; }
button { cursor: pointer; }
button:disabled { opacity: 0.4; cursor: default; }
:focus-visible { outline: 2px solid var(--na-accent); outline-offset: 1px; }
ul { list-style: none; margin: 0; padding: 0; }
p { margin: 0; }

.na-icon { width: 12px; height: 12px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.na-icon--star, .na-icon--play { fill: currentColor; }

.na-root { padding: 8px; display: flex; flex-direction: column; gap: 10px; min-width: 0; }

/* Top bar: one line; the brand drops out first when narrow. */
.na-bar { display: flex; align-items: center; gap: 6px; white-space: nowrap; min-width: 0; }
.na-brand { font-weight: 700; letter-spacing: 0.12em; font-size: 10px; color: var(--na-text); text-transform: uppercase; flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.na-badge { flex: none; font-size: 10px; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--na-line); color: var(--na-muted); }
.na-badge--hot { border-color: var(--na-accent); color: var(--na-accent); }
.na-next {
  flex: none; display: inline-flex; align-items: center; gap: 3px; background: var(--na-accent); color: var(--na-on-accent);
  border: 0; border-radius: var(--na-radius); padding: 4px 9px 4px 6px; font-weight: 600;
}
.na-next:hover:not(:disabled) { background: var(--na-accent-soft); }
.na-switch {
  flex: none; display: inline-flex; align-items: center; gap: 5px; background: transparent; border: 1px solid var(--na-line);
  border-radius: 999px; padding: 2px 8px 2px 3px; color: var(--na-muted); font-size: 11px;
}
.na-switch-knob { width: 14px; height: 14px; border-radius: 50%; background: var(--na-line); transition: background 0.15s; }
.na-switch.is-on { border-color: var(--na-accent); color: var(--na-accent); }
.na-switch.is-on .na-switch-knob { background: var(--na-accent); }
@media (max-width: 300px) { .na-brand { display: none; } }
@media (max-width: 250px) { .na-badge { display: none; } }

.na-note {
  display: flex; gap: 6px; align-items: start; padding: 6px 8px; border-radius: var(--na-radius);
  border: 1px solid var(--na-line-strong); background: var(--na-raise);
}
.na-note-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }

/* Section and group headers: one line, the count always visible. */
.na-head {
  display: flex; align-items: center; gap: 6px; width: 100%; margin: 0 0 4px; padding: 0 0 3px;
  font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: var(--na-muted);
  border: 0; border-bottom: 1px solid var(--na-line); background: none; text-align: left; white-space: nowrap;
}
.na-head-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.na-section--needs .na-head { color: var(--na-accent); border-color: var(--na-accent); }
.na-fold-head:hover { color: var(--na-text); }
.na-fold-chev { width: 10px; height: 10px; transform: rotate(-90deg); transition: transform 0.12s; }
.na-fold.is-open .na-fold-chev { transform: none; }
.na-count { flex: none; font-variant-numeric: tabular-nums; }
.na-group {
  display: flex; align-items: center; gap: 6px; margin: 6px 0 2px; font-size: 11px; font-weight: 600;
  color: var(--na-text); white-space: nowrap; min-width: 0;
}
.na-group-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.na-group .na-count { color: var(--na-muted); font-weight: 400; }
.na-empty { display: flex; align-items: center; gap: 6px; color: var(--na-muted); margin: 2px 0; }
.na-muted { color: var(--na-muted); }
.na-list { display: flex; flex-direction: column; gap: 2px; }

/* A row in line: dot, title (shrinks), state, age, Jump, chevron. Never wraps. */
.na-item { position: relative; border-radius: 4px; background: var(--na-surface); }
.na-item:hover, .na-item:focus-within, .na-item.is-open { background: var(--na-raise); }
.na-item.is-open { outline: 1px solid var(--na-line); }
.na-row {
  display: grid; grid-template-columns: 7px minmax(0, 1fr) auto auto auto auto; align-items: center;
  column-gap: 6px; padding: 3px 2px 3px 6px; min-height: 26px; cursor: pointer; white-space: nowrap; border-radius: 4px;
}
.na-row--pane { grid-template-columns: 7px minmax(0, auto) minmax(0, 1fr) auto auto; cursor: default; }
.na-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--na-muted); }
.na-item--blocked .na-dot { background: var(--na-red); }
.na-item--waiting .na-dot { background: var(--na-accent); }
.na-item--working .na-dot { background: var(--na-amber); animation: na-pulse 1.6s ease-in-out infinite; }
@keyframes na-pulse { 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .na-item--working .na-dot { animation: none; } }
.na-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.na-pin { color: var(--na-accent); margin-right: 3px; }
.na-meta { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--na-muted); font-size: 11px; }
.na-state { font-size: 10px; color: var(--na-muted); text-transform: uppercase; letter-spacing: 0.05em; }
.na-item--blocked .na-state { color: var(--na-red); }
.na-item--waiting .na-state { color: var(--na-text); }
.na-age { font-variant-numeric: tabular-nums; color: var(--na-muted); min-width: 22px; text-align: right; white-space: nowrap; }
.na-age.is-late { color: var(--na-amber); font-weight: 600; }
@media (max-width: 230px) { .na-state { display: none; } }

.na-jump {
  border: 1px solid var(--na-line); background: transparent; border-radius: var(--na-radius); padding: 1px 7px; font-size: 11px;
}
.na-jump:hover { border-color: var(--na-line-strong); color: var(--na-text); background: var(--na-raise); }
.na-jump--next { background: var(--na-accent); border-color: var(--na-accent); color: var(--na-on-accent); font-weight: 600; }
.na-jump--next:hover { background: var(--na-accent-soft); color: var(--na-on-accent); }
.na-chev, .na-icon-btn {
  display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0;
  border: 0; border-radius: 4px; background: transparent; color: var(--na-muted);
}
.na-chev:hover, .na-icon-btn:hover { color: var(--na-text); background: var(--na-line); }
.na-chev .na-icon { transform: rotate(-90deg); transition: transform 0.12s; }
.is-open > .na-row .na-chev .na-icon { transform: none; }
.na-icon-btn.is-on { color: var(--na-accent); }

/* The muted line under a closed row: place and the form's question or pending call. One line. */
.na-sub {
  display: flex; gap: 6px; padding: 0 8px 4px 19px; margin-top: -2px; font-size: 11px; color: var(--na-muted);
  white-space: nowrap; overflow: hidden; min-width: 0;
}
.na-sub-place { flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; }
.na-sub-call { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-family: var(--na-mono); font-size: 10.5px; }

/* Hover card: closed rows only; opens upward near the frame's bottom. */
.na-card {
  display: none; position: absolute; left: 0; right: 0; top: 100%; z-index: 5; margin-top: 2px;
  padding: 8px; border-radius: var(--na-radius); background: var(--na-bg); max-height: 220px; overflow: hidden;
  border: 1px solid var(--na-line-strong); box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45); pointer-events: none;
}
.na-item.is-flip .na-card { top: auto; bottom: 100%; margin: 0 0 2px; }
.na-item:not(.is-open):hover .na-card, .na-item:not(.is-open) .na-row:focus-visible ~ .na-card { display: block; }
.na-fact { display: flex; gap: 6px; min-width: 0; white-space: nowrap; }
.na-fact-label { color: var(--na-muted); min-width: 64px; }
.na-fact-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.na-card-label { margin-top: 6px; color: var(--na-muted); font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; }
.na-code {
  display: block; margin: 2px 0 0; font: 11px/1.4 var(--na-mono); white-space: pre-wrap; overflow-wrap: anywhere;
  max-height: 140px; overflow: auto; color: var(--na-text);
}

/* Open card body. Buttons may wrap here; the row line above never does. */
.na-body { display: flex; flex-direction: column; gap: 6px; padding: 2px 8px 8px 19px; }
.na-pending .na-code, .na-prompt { background: var(--na-surface); border: 1px solid var(--na-line); border-radius: 4px; padding: 4px 6px; }
.na-prompt { max-height: 140px; }
.na-prompt.is-full { max-height: none; }
.na-prompt-wrap { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.na-prompt-wrap .na-prompt { align-self: stretch; }
.na-actions { display: flex; align-items: center; gap: 6px; }
.na-answers { display: flex; flex-wrap: wrap; gap: 4px; flex: 1; min-width: 0; }
.na-holds { display: flex; gap: 2px; flex: none; }
.na-btn {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; font-size: 11px; white-space: nowrap;
  border: 1px solid var(--na-line); border-radius: var(--na-radius); background: transparent;
}
.na-btn:hover { border-color: var(--na-line-strong); color: var(--na-text); background: var(--na-raise); }
.na-btn--ghost { border-color: transparent; color: var(--na-muted); }
.na-btn--approve { background: var(--na-green); border-color: var(--na-green); color: #08130c; font-weight: 600; }
.na-btn--approve:hover { color: #08130c; filter: brightness(1.1); border-color: var(--na-green); }
.na-btn--deny { border-color: var(--na-red); color: var(--na-red); }
.na-reply {
  width: 100%; padding: 4px 6px; border-radius: var(--na-radius); border: 1px solid var(--na-line);
  background: var(--na-surface);
}
.na-reply:focus { border-color: var(--na-accent); outline: none; }

/* Stalled, Snoozed, Resolved lines: one line each. */
.na-stalled { border: 1px solid var(--na-amber); border-radius: var(--na-radius); padding: 6px 8px; background: var(--na-surface); }
.na-stalled-head { color: var(--na-amber); border-color: var(--na-amber); }
.na-line {
  display: grid; grid-template-columns: auto minmax(0, auto) minmax(0, 1fr) auto auto; align-items: center; column-gap: 6px;
  min-height: 24px; white-space: nowrap; color: var(--na-text);
}
.na-stalled .na-line { grid-template-columns: minmax(0, auto) minmax(0, 1fr) auto auto auto; }
.na-line .na-icon { color: var(--na-muted); }
.na-line--check .na-icon { color: var(--na-green); }
.na-line--close .na-icon { color: var(--na-red); }
.na-fold-body { display: flex; flex-direction: column; gap: 6px; }
/* A status bar click (panel.focusSection) lights its section in the accent for a moment. */
@keyframes na-flash { 0%, 60% { box-shadow: inset 0 0 0 2px var(--na-accent); background: color-mix(in srgb, var(--na-accent) 14%, transparent); } 100% { box-shadow: inset 0 0 0 2px transparent; background: transparent; } }
.na-section.is-flash { border-radius: var(--na-radius); animation: na-flash 1.6s ease-out; }
.na-section.is-flash > .na-head { color: var(--na-accent); }

/* More: today's stats and Group by. */
.na-more { display: flex; flex-direction: column; gap: 8px; }
.na-sub-head { margin: 0 0 4px; font-size: 11px; font-weight: 600; }
.na-kv { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px; margin: 0; }
.na-kv dt { color: var(--na-muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-kv dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
.na-kv-agent { padding-left: 8px; }
.na-select { display: flex; align-items: center; gap: 8px; }
.na-select select { flex: 1; min-width: 0; padding: 2px 4px; border-radius: var(--na-radius); border: 1px solid var(--na-line); background: var(--na-surface); }

.na-skeleton { display: flex; flex-direction: column; gap: 4px; }
.na-skeleton span { height: 26px; border-radius: 4px; background: var(--na-surface); animation: na-pulse 1.4s ease-in-out infinite; }
.na-off { padding: 16px 8px; text-align: center; display: flex; flex-direction: column; gap: 4px; }
.na-off-title { font-weight: 600; }

/* Settings view: one line per field, label shrinks, control keeps its size. */
.na-gear { flex: none; }
.na-off .na-gear { align-self: center; margin-top: 6px; }
.na-field {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 8px;
  min-height: 26px; padding: 1px 4px 1px 6px; border-radius: 4px; background: var(--na-surface); white-space: nowrap;
}
.na-field--list, .na-field--select { grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); }
.na-field--hint { background: none; grid-template-columns: minmax(0, 1fr); }
.na-field-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.na-switch--bare { padding: 2px; }
.na-input {
  min-width: 0; width: 100%; padding: 2px 5px; border-radius: var(--na-radius); border: 1px solid var(--na-line);
  background: var(--na-bg);
}
.na-input:focus { border-color: var(--na-accent); outline: none; }
.na-input--num { width: 64px; text-align: right; font-variant-numeric: tabular-nums; }
.na-kbd { font: 11px var(--na-mono); color: var(--na-text); padding: 0 5px; border: 1px solid var(--na-line); border-radius: 4px; }
.na-files { display: flex; flex-direction: column; gap: 6px; }
.na-path { display: flex; flex-direction: column; gap: 4px; padding: 6px; border: 1px solid var(--na-line); border-radius: var(--na-radius); }
.na-path-row { display: flex; gap: 4px; min-width: 0; }
.na-path-row .na-input { flex: 1; font-family: var(--na-mono); font-size: 11px; }

/* accentUsage "full": the accent also on brand text, waiting states, borders and hovers. */
html.na-accent-full .na-brand, html.na-accent-full .na-item--waiting .na-state, html.na-accent-full .na-card-label, html.na-accent-full .na-kbd { color: var(--na-accent); }
html.na-accent-full .na-note, html.na-accent-full .na-card { border-color: var(--na-accent); }
html.na-accent-full .na-jump:not(.na-jump--next):hover, html.na-accent-full .na-btn:hover { border-color: var(--na-accent); color: var(--na-accent); background: transparent; }
`
