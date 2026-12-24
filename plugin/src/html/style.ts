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
.na-update { flex: none; font-size: 10px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--na-line); background: transparent; color: var(--na-muted); cursor: pointer; }
.na-update.is-ready { border-color: var(--na-accent); color: var(--na-accent); }
.na-update:hover:not(:disabled) { background: var(--na-line); color: var(--na-text); }
.na-update:disabled { cursor: default; opacity: 0.7; }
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
.na-switch--small { padding: 1px 7px 1px 2px; font-size: 10.5px; gap: 4px; }
.na-switch--small .na-switch-knob { width: 12px; height: 12px; }
.na-auto-line { margin: 0; font-size: 10.5px; line-height: 1.3; white-space: normal; color: var(--na-muted); }
.na-auto-line.is-on { color: var(--na-text); }
/* Queue bar: title row (brand, gear floats right), the controls row (badge, Auto), then the actions row:
   Jump to next and Enter, half the width each. Enter is the outlined twin of the filled Jump to next. */
.na-bar--stack { flex-direction: column; align-items: stretch; gap: 6px; }
.na-bar-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.na-bar-actions { gap: 8px; }
.na-big { flex: 1 1 0; min-width: 0; height: 36px; justify-content: center; gap: 6px; font-size: 13px; padding: 0 10px; overflow: hidden; text-overflow: ellipsis; }
.na-big .na-icon { width: 15px; height: 15px; }
.na-enter {
  display: inline-flex; align-items: center; background: transparent; color: var(--na-accent);
  border: 1.5px solid var(--na-accent); border-radius: var(--na-radius); font-weight: 600;
}
.na-enter:hover:not(:disabled) { background: color-mix(in srgb, var(--na-accent) 14%, transparent); }
.na-enter:disabled { border-color: var(--na-line); color: var(--na-muted); }
/* Back: a slim row over the big buttons. The pane's name shrinks last; its workspace and key give way first. */
.na-back {
  display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; height: 28px; padding: 0 8px; text-align: left; color: var(--na-text);
  background: var(--na-surface); border: 1px solid var(--na-line); border-radius: var(--na-radius);
}
.na-back:hover { border-color: var(--na-accent); }
.na-back .na-icon { flex: none; width: 14px; height: 14px; color: var(--na-accent); }
.na-back-label { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-back-place { flex: 0 1000 auto; min-width: 0; margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--na-muted); }
.na-back .na-kbd { flex: none; font-size: 10px; color: var(--na-muted); }
.na-back-label + .na-kbd { margin-left: auto; }
@media (max-width: 300px) { .na-back .na-kbd { display: none; } }
@media (max-width: 250px) { .na-bar-controls .na-badge { display: none; } }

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
.na-fold.is-open > .na-fold-head .na-fold-chev { transform: none; }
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
.na-list:has(> .na-item) { gap: 9px; padding-bottom: 3px; }

/* A row in line: dot, title (shrinks), state, age, Jump, chevron. Never wraps.
   Each agent is a raised 3D card: light top edge, a darker lip under it, a drop shadow; it sinks on press. */
.na-item {
  --na-card-top: color-mix(in srgb, var(--na-surface) 88%, #ffffff);
  --na-card-lip: color-mix(in srgb, var(--na-bg) 60%, #000000);
  --na-card-edge: rgba(255, 255, 255, 0.08);
  --na-card-drop: rgba(0, 0, 0, 0.45);
  position: relative; border-radius: 12px;
  background: linear-gradient(180deg, var(--na-card-top) 0%, var(--na-surface) 60%);
  border: 1px solid color-mix(in srgb, var(--na-line) 92%, #ffffff);
  box-shadow: inset 0 1px 0 var(--na-card-edge), 0 3px 0 var(--na-card-lip), 0 8px 18px var(--na-card-drop);
  transition: transform 0.08s, box-shadow 0.08s;
}
html.light .na-item {
  --na-card-top: #ffffff;
  --na-card-lip: color-mix(in srgb, var(--na-line) 70%, #000000 12%);
  --na-card-edge: rgba(255, 255, 255, 0.9);
  --na-card-drop: rgba(0, 0, 0, 0.12);
}
.na-item:hover, .na-item:focus-within, .na-item.is-open { --na-card-top: color-mix(in srgb, var(--na-raise) 85%, #ffffff); }
html.light .na-item:hover, html.light .na-item:focus-within, html.light .na-item.is-open { --na-card-top: #ffffff; background: var(--na-raise); }
.na-item:active { transform: translateY(2px); box-shadow: inset 0 1px 0 var(--na-card-edge), 0 1px 0 var(--na-card-lip), 0 3px 8px var(--na-card-drop); }
@media (prefers-reduced-motion: reduce) { .na-item { transition: none; } .na-item:active { transform: none; } }
.na-row {
  display: grid; grid-template-columns: 7px minmax(0, 1fr) auto auto auto auto; align-items: center;
  column-gap: 6px; padding: 7px 5px 5px 11px; min-height: 30px; cursor: pointer; white-space: nowrap; border-radius: 12px;
}
.na-row--pane { grid-template-columns: 7px minmax(0, auto) minmax(0, 1fr) auto auto; cursor: default; }
/* One more column for the context and cache figures, only on rows that have them. */
.na-row.has-stats { grid-template-columns: 7px minmax(0, 1fr) auto auto auto auto auto; }
.na-row--pane.has-stats { grid-template-columns: 7px minmax(0, auto) minmax(0, 1fr) auto auto auto; }
.na-stats { display: inline-flex; gap: 5px; padding: 0 5px; border: 1px solid var(--na-line-strong); border-radius: 999px; font-size: 10px; color: var(--na-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.na-stat.is-low { color: var(--na-amber); font-weight: 600; }
.na-stats-problem { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--na-muted); }
.na-item--blocked .na-dot { background: var(--na-red); }
.na-item--waiting .na-dot { background: var(--na-accent); }
.na-item--working .na-dot { background: var(--na-amber); animation: na-pulse 1.6s ease-in-out infinite; }
.na-item.is-unconfirmed .na-dot { background: none; border: 1px dashed var(--na-muted); animation: none; }
.na-item.is-unconfirmed .na-title { opacity: 0.7; }
@keyframes na-pulse { 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .na-item--working .na-dot { animation: none; } }
.na-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.na-prov { display: inline-block; width: 12px; height: 12px; margin-right: 5px; vertical-align: -2px; color: var(--na-text); }
.na-prov svg { display: block; width: 100%; height: 100%; fill: currentColor; }
.na-prov--claude { color: #d97757; }
.na-prov--antigravity, .na-prov--gemini { color: #4285f4; }
.na-prov--letter { font-size: 9px; font-weight: 600; line-height: 12px; text-align: center; border-radius: 3px; background: var(--na-line); vertical-align: 0; }
.na-pin { color: var(--na-accent); margin-right: 3px; }
.na-meta { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--na-muted); font-size: 11px; }
.na-state { font-size: 10px; color: var(--na-muted); text-transform: uppercase; letter-spacing: 0.05em; }
.na-item--blocked .na-state { color: var(--na-red); }
.na-item--waiting .na-state { color: var(--na-text); }
.na-age { font-variant-numeric: tabular-nums; color: var(--na-muted); min-width: 22px; text-align: right; white-space: nowrap; }
.na-age.is-late { color: var(--na-amber); font-weight: 600; }
@media (max-width: 230px) { .na-state { display: none; } }
/* The figures take the state word's place in a narrow sidebar: the dot's color and the row's label still say it. */
@media (max-width: 400px) { .na-row.has-stats .na-state { display: none; } }

.na-jump {
  border: 1px solid var(--na-line); background: transparent; border-radius: var(--na-radius); padding: 1px 7px; font-size: 11px;
}
.na-jump:hover { border-color: var(--na-line-strong); color: var(--na-text); background: var(--na-raise); }
.na-jump--next { background: var(--na-accent); border-color: var(--na-accent); color: var(--na-on-accent); font-weight: 600; }
.na-jump--next:hover { background: var(--na-accent-soft); color: var(--na-on-accent); }
/* The closed row's answer button, one more column before Jump. What a narrow sidebar hides, and the
   column counts, keep Jump exactly where it is on a row without the button. */
.na-rowans { border: 1px solid var(--na-line-strong); background: transparent; border-radius: var(--na-radius); padding: 1px 7px; font-size: 11px; font-weight: 600; white-space: nowrap; }
.na-rowans:hover { background: var(--na-raise); color: var(--na-text); }
.na-rowans-short { display: none; }
.na-row.has-answer { grid-template-columns: 7px minmax(0, 1fr) repeat(5, auto); }
.na-row.has-stats.has-answer { grid-template-columns: 7px minmax(0, 1fr) repeat(6, auto); }
@media (min-width: 401px) and (max-width: 520px) {
  .na-row.has-stats.has-answer .na-state, .has-stats .na-rowans-long { display: none; }
  .has-stats .na-rowans-short { display: inline; }
  .na-row.has-stats.has-answer { grid-template-columns: 7px minmax(0, 1fr) repeat(5, auto); }
}
@media (max-width: 400px) {
  .na-rowans { padding: 1px 5px; }
  .na-rowans-long { display: none; }
  .na-rowans-short { display: inline; }
  .na-row.has-answer .na-state { display: none; }
  .na-row.has-answer:not(.has-stats) { grid-template-columns: 7px minmax(0, 1fr) repeat(4, auto); }
}
@media (max-width: 340px) {
  .na-row.has-stats.has-answer .na-stats { display: none; }
  .na-row.has-stats.has-answer { grid-template-columns: 7px minmax(0, 1fr) repeat(5, auto); }
}
@media (max-width: 230px) {
  .na-row.has-answer .na-age { display: none; }
  .na-row.has-answer, .na-row.has-stats.has-answer, .na-row.has-answer:not(.has-stats) { grid-template-columns: 7px minmax(0, 1fr) repeat(4, auto); }
}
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
  display: flex; gap: 6px; padding: 0 11px 8px 24px; margin-top: -2px; font-size: 11px; color: var(--na-muted);
  white-space: nowrap; overflow: hidden; min-width: 0;
}
.na-sub-place { flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; }
.na-sub-call { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-family: var(--na-mono); font-size: 10.5px; }

.na-sub-pick { flex: none; max-width: 50%; overflow: hidden; text-overflow: ellipsis; color: var(--na-text); }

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
.na-week { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.na-week th, .na-week td { padding: 1px 0 1px 6px; text-align: right; white-space: nowrap; font-size: 11px; font-weight: 400; }
.na-week th { color: var(--na-muted); }
.na-week thead th { font-size: 10px; }
/* The type column takes what is left and cuts long names. */
.na-week th:first-child { width: 100%; max-width: 0; padding-left: 0; text-align: left; overflow: hidden; text-overflow: ellipsis; }
.na-select { display: flex; align-items: center; gap: 8px; }
.na-select select { flex: 1; min-width: 0; padding: 2px 4px; border-radius: var(--na-radius); border: 1px solid var(--na-line); background: var(--na-surface); }

/* Paired hosts: one small line each, at the end of the queue. */
.na-hosts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: 10px; color: var(--na-muted); }
.na-host { display: flex; gap: 6px; white-space: nowrap; }
.na-host-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.na-host-status { flex: none; margin-left: auto; font-variant-numeric: tabular-nums; }
.na-host.is-failing .na-host-status { color: var(--na-amber); }

.na-skeleton { display: flex; flex-direction: column; gap: 4px; }
.na-skeleton span { height: 26px; border-radius: 4px; background: var(--na-surface); animation: na-pulse 1.4s ease-in-out infinite; }
.na-off { padding: 16px 8px; text-align: center; display: flex; flex-direction: column; gap: 4px; }
.na-off-title { font-weight: 600; }

/* Settings view: two lines per field (label and control, then help with the default), never cut off. */
.na-gear { flex: none; }
.na-off .na-gear { align-self: center; margin-top: 6px; }
.na-search { padding: 5px 8px; background: var(--na-surface); }
.na-intro { color: var(--na-muted); font-size: 11px; margin: -2px 0 2px; }
.na-fields { gap: 3px; }
.na-field { position: relative; display: flex; flex-direction: column; gap: 2px; padding: 6px 8px 6px 10px; border-radius: var(--na-radius); background: var(--na-surface); }
.na-field.is-changed::before { content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 2px; border-radius: 2px; background: var(--na-accent); }
.na-field.is-error { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--na-red) 55%, transparent); }
.na-field.is-off { opacity: 0.55; }
.na-field--hint { background: none; padding: 2px 4px; gap: 6px; align-items: flex-start; }
.na-field--rule { background: none; padding: 0; }
.na-field-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.na-field-label { flex: 1; min-width: 0; font-weight: 500; overflow-wrap: anywhere; }
.na-field-help { color: var(--na-muted); font-size: 11px; overflow-wrap: anywhere; }
.na-field-def { opacity: 0.75; }
.na-field-help code, .na-lock code { font: 10.5px var(--na-mono); color: var(--na-text); background: var(--na-raise); padding: 0 3px; border-radius: 3px; }
.na-field-err { display: flex; gap: 4px; align-items: flex-start; color: var(--na-red); font-size: 11px; }
.na-field-warn { display: flex; gap: 4px; align-items: flex-start; color: var(--na-amber); font-size: 11px; margin-top: 2px; }
.na-field-ok { color: var(--na-muted); font-size: 10px; }
.na-reset { flex: none; display: inline-grid; place-items: center; width: 18px; height: 18px; padding: 0; border: 0; background: none; color: var(--na-muted); }
.na-reset:hover:not(:disabled) { color: var(--na-text); }
.na-link { flex: none; border: 0; background: none; padding: 0; color: var(--na-muted); font-size: 11px; text-decoration: underline; text-underline-offset: 2px; align-self: flex-start; }
.na-link:hover { color: var(--na-text); }
.na-lock { color: var(--na-muted); font-size: 11px; padding: 6px 8px; border: 1px dashed var(--na-line); border-radius: var(--na-radius); }
.na-adv { display: flex; align-items: center; gap: 4px; border: 0; background: none; padding: 2px; color: var(--na-muted); font-size: 11px; }
.na-adv[aria-expanded="true"] .na-fold-chev { transform: none; }
.na-no-hit { padding: 4px 2px; }
.na-switch--bare { padding: 2px; }
.na-input {
  min-width: 0; width: 100%; padding: 2px 5px; border-radius: var(--na-radius); border: 1px solid var(--na-line);
  background: var(--na-bg);
}
.na-input:focus { border-color: var(--na-accent); outline: none; }
.na-input.is-bad { border-color: var(--na-red); }
.na-num { flex: none; display: inline-flex; align-items: center; height: 24px; border: 1px solid var(--na-line); border-radius: var(--na-radius); background: var(--na-bg); overflow: hidden; }
.na-num:focus-within { border-color: var(--na-accent); }
.na-num.is-bad { border-color: var(--na-red); }
.na-num.is-ghost { opacity: 0.5; }
.na-num-input { width: 48px; border: 0; background: none; padding: 0 2px; text-align: right; font-variant-numeric: tabular-nums; outline: none; }
.na-unit { color: var(--na-muted); font-size: 11px; padding: 0 4px 0 2px; white-space: nowrap; }
.na-step { width: 20px; height: 100%; border: 0; background: none; color: var(--na-muted); padding: 0; }
.na-step:hover:not(:disabled) { color: var(--na-text); background: var(--na-raise); }
.na-seg { flex: none; display: inline-flex; border: 1px solid var(--na-line); border-radius: var(--na-radius); overflow: hidden; }
.na-seg-btn { border: 0; background: none; padding: 2px 8px; color: var(--na-muted); font-size: 11px; }
.na-seg-btn + .na-seg-btn { border-left: 1px solid var(--na-line); }
.na-seg-btn.is-on { background: var(--na-raise); color: var(--na-text); }
.na-select-box { width: auto; flex: none; }
.na-chips-wrap { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.na-chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.na-chip { display: inline-flex; align-items: center; gap: 3px; padding: 1px 4px 1px 8px; border-radius: 999px; border: 1px solid var(--na-line-strong); font: 11px var(--na-mono); }
.na-chip.is-on { border-color: var(--na-text); background: var(--na-raise); }
.na-chip.is-fixed { padding: 1px 8px; color: var(--na-muted); border-color: var(--na-line); }
.na-chip-x { display: inline-grid; place-items: center; width: 14px; height: 14px; padding: 0; border: 0; background: none; color: var(--na-muted); }
.na-chip-x .na-icon { width: 9px; height: 9px; }
.na-chip-x:hover:not(:disabled) { color: var(--na-red); }
.na-chip-in { flex: 1; min-width: 110px; width: auto; border-style: dashed; border-radius: 999px; padding: 1px 8px; font: 11px var(--na-mono); }
.na-chip-add { width: auto; flex: none; border-style: dashed; border-radius: 999px; padding: 1px 6px; font-size: 11px; }
.na-chip-count { font-size: 11px; font-variant-numeric: tabular-nums; }
.na-hours { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 4px; }
.na-time { width: auto; font-variant-numeric: tabular-nums; }
.na-hours-read { font-size: 11px; }
.na-inherit { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
.na-check { flex: 1; display: flex; align-items: center; gap: 5px; color: var(--na-muted); font-size: 11px; min-width: 0; }
.na-color { flex: none; display: inline-flex; align-items: center; gap: 6px; }
.na-swatch { position: relative; width: 20px; height: 20px; border-radius: 4px; border: 1px solid var(--na-line-strong); overflow: hidden; }
.na-swatch.is-builtin { background: repeating-linear-gradient(135deg, var(--na-raise) 0 3px, var(--na-surface) 3px 6px); }
.na-swatch input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; padding: 0; border: 0; cursor: pointer; }
.na-hex { width: 78px; font: 11px var(--na-mono); }
.na-kbd { font: 11px var(--na-mono); color: var(--na-text); padding: 0 5px; border: 1px solid var(--na-line); border-radius: 4px; }
.na-files { display: flex; flex-direction: column; gap: 6px; }
.na-path { display: flex; flex-direction: column; gap: 4px; padding: 6px; border: 1px solid var(--na-line); border-radius: var(--na-radius); }
.na-path-row { display: flex; gap: 4px; min-width: 0; }
.na-path-row .na-input { flex: 1; font-family: var(--na-mono); font-size: 11px; }

/* Theme editor (src/html/theme-editor.ts). The preview draws from --p-* variables set inline. */
.na-theme { display: flex; flex-direction: column; gap: 8px; }
.na-presets { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.na-preset { display: flex; flex-direction: column; align-items: stretch; gap: 2px; padding: 6px; text-align: left; border: 1px solid var(--na-line); border-radius: var(--na-radius); background: var(--na-surface); min-width: 0; }
.na-preset:hover { border-color: var(--na-line-strong); }
.na-preset.is-on { border-color: var(--na-accent); }
.na-preset.is-add { display: grid; place-items: center; color: var(--na-muted); border-style: dashed; background: none; min-height: 52px; }
.na-sw3 { display: flex; height: 16px; border-radius: 4px; overflow: hidden; border: 1px solid var(--na-line); }
.na-sw3 i { flex: 1; }
.na-preset-name { display: flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 500; overflow-wrap: anywhere; }
.na-preset-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--na-accent); flex: none; }
.na-preset-note { color: var(--na-muted); font-size: 10px; }
.na-theme-tools { display: flex; flex-direction: column; gap: 4px; }
.na-theme-btns { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
.na-btn--danger { color: var(--na-red); }
.na-btn--primary { background: var(--na-accent); border-color: var(--na-accent); color: var(--na-on-accent); font-weight: 600; }
.na-btn--primary:hover:not(:disabled) { background: var(--na-accent-soft); border-color: var(--na-accent-soft); color: var(--na-on-accent); }
.na-confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px; border: 1px solid var(--na-line-strong); border-radius: var(--na-radius); font-size: 11px; }
.na-confirm span { flex: 1 1 160px; }
.na-import { display: flex; flex-direction: column; gap: 4px; }
.na-import-box { font: 10.5px var(--na-mono); resize: vertical; min-height: 64px; }
.na-theme-editor { display: flex; flex-direction: column; gap: 4px; }
.na-theme-mode { padding: 0 2px; }
.na-theme-preview-wrap { display: flex; flex-direction: column; gap: 4px; }
.na-tpreview { border: 1px solid var(--p-line); border-radius: var(--na-radius); padding: 8px; background: var(--p-bg); color: var(--p-text); display: flex; flex-direction: column; gap: 2px; }
.na-tp-head { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
.na-tp-brand { flex: 1; font-size: 9.5px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
.na-tpreview.is-full .na-tp-brand { color: var(--p-accent); }
.na-tp-btn { background: var(--p-accent); color: #ffffff; border-radius: 4px; padding: 1px 7px; font-size: 10px; font-weight: 600; }
.na-tp-actions { display: flex; gap: 6px; margin-bottom: 4px; }
.na-tp-actions > span { flex: 1 1 0; text-align: center; padding: 4px 7px; }
.na-tp-outline { border: 1px solid var(--p-accent); color: var(--p-accent); border-radius: 4px; font-size: 10px; font-weight: 600; }
.na-tp-ghost { border: 1px solid var(--p-line-strong); border-radius: 4px; padding: 0 6px; font-size: 10px; color: var(--p-muted); }
.na-tpreview.is-full .na-tp-ghost { border-color: var(--p-accent); color: var(--p-accent); }
.na-tp-sec { font-size: 9px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--p-accent); border-bottom: 1px solid var(--p-accent); margin: 4px 0 2px; padding-bottom: 2px; }
.na-tp-sec.is-muted { color: var(--p-muted); border-color: var(--p-line); }
.na-tp-row { display: flex; align-items: center; gap: 6px; padding: 3px 5px; border-radius: 4px; background: var(--p-surface); font-size: 11px; min-width: 0; }
.na-tp-row.is-hover { background: var(--p-raise); }
.na-tp-row b { flex: 1; font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-tp-row small { color: var(--p-muted); font-size: 10px; }
.na-tp-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--p-accent); flex: none; }
.na-tp-dot.is-work { background: var(--na-amber); }
.na-tp-switch { width: 22px; height: 12px; border-radius: 999px; background: var(--p-accent); display: inline-flex; justify-content: flex-end; padding: 1px; }
.na-tp-switch i { width: 10px; height: 10px; border-radius: 50%; background: #ffffff; }
.na-savebar { position: sticky; bottom: 0; z-index: 1; display: flex; flex-direction: column; gap: 4px; padding: 8px; margin: 0 -8px -8px; background: color-mix(in srgb, var(--na-bg) 92%, transparent); border-top: 1px solid var(--na-line); backdrop-filter: blur(4px); }
.na-savebar .na-field-line { flex-wrap: wrap; }
.na-savebar-text { flex: 1 1 120px; color: var(--na-muted); font-size: 11px; display: inline-flex; align-items: center; gap: 6px; }
.na-savebar-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--na-accent); display: inline-block; }
.na-savebar-ask { display: flex; flex-direction: column; gap: 4px; }
.na-theme-name { flex: 1 1 140px; }
/* Session types grid (src/html/types-view.ts): rows = types, columns = the eight on/off controls. */
.na-types { display: flex; flex-direction: column; gap: 6px; }
.na-legend { display: flex; flex-wrap: wrap; gap: 2px 9px; color: var(--na-muted); font-size: 10px; }
.na-legend b { color: var(--na-text); font: 500 10px var(--na-mono); }
.na-tgrid { display: flex; flex-direction: column; gap: 3px; }
.na-trow { display: grid; grid-template-columns: minmax(0, 1fr) repeat(8, 22px); align-items: stretch; border-radius: var(--na-radius); background: var(--na-surface); overflow: hidden; }
.na-trow.is-open { background: var(--na-raise); border-radius: var(--na-radius) var(--na-radius) 0 0; }
.na-trow.is-other { margin-top: 3px; }
.na-trow--head { background: none; }
.na-th { display: grid; place-items: center; font: 600 9.5px var(--na-mono); color: var(--na-muted); line-height: 1; padding-bottom: 2px; }
.na-th small { font: 8px inherit; font-weight: 400; }
.na-th.is-hatch { color: color-mix(in srgb, var(--na-muted) 60%, transparent); text-decoration: line-through; }
.na-thead-label { font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--na-muted); padding-left: 4px; align-self: end; }
.na-thead-cell { display: flex; align-items: center; gap: 2px; min-width: 0; }
.na-tmove { flex: none; display: flex; flex-direction: column; width: 13px; }
.na-tmove-btn { border: 0; background: none; padding: 0; height: 13px; font-size: 8px; line-height: 1; color: var(--na-muted); }
.na-tmove-btn:hover:not(:disabled) { color: var(--na-text); }
.na-tmove-btn:disabled { opacity: 0.25; }
.na-tname-btn { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 4px 4px 4px 0; border: 0; background: none; text-align: left; color: var(--na-text); }
.na-tname { display: flex; align-items: center; gap: 4px; max-width: 100%; font-weight: 500; overflow-wrap: anywhere; }
.na-tname .is-struck { text-decoration: line-through; color: var(--na-muted); }
.na-tmatch { max-width: 100%; font: 9.5px var(--na-mono); color: var(--na-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.na-tag { flex: none; font-size: 9px; font-weight: 400; color: var(--na-muted); border: 1px solid var(--na-line-strong); border-radius: 3px; padding: 0 3px; }
.na-tbad { color: var(--na-red); display: inline-flex; }
.na-tbad .na-icon { width: 11px; height: 11px; }
.na-tcell { display: grid; place-items: center; padding: 0; border: 0; background: none; min-height: 32px; }
.na-tcell.is-hatch { background-image: repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--na-text) 6%, transparent) 4px 8px); }
.na-cb { position: relative; display: inline-block; width: 13px; height: 13px; border-radius: 3px; border: 1px solid var(--na-line-strong); }
.na-tcell.is-on .na-cb { background: var(--na-text); border-color: var(--na-text); }
.na-tcell.is-on .na-cb::after { content: ""; position: absolute; left: 3.5px; top: 0.5px; width: 3px; height: 7px; border: solid var(--na-bg); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.na-tcell.is-inh .na-cb { opacity: 0.35; }
.na-tcell.is-warn .na-cb { box-shadow: 0 0 0 2px color-mix(in srgb, var(--na-amber) 70%, transparent); }
.na-tcell:focus-visible { outline: 1px solid var(--na-accent); outline-offset: -2px; }
.na-texp { display: flex; flex-direction: column; gap: 6px; margin-top: -3px; padding: 8px; background: var(--na-raise); border-radius: 0 0 var(--na-radius) var(--na-radius); }
.na-tinput { width: 150px; flex: none; }
.na-mono { font-family: var(--na-mono); font-size: 11px; }
.na-trule { display: flex; flex-direction: column; gap: 3px; }
.na-tk { font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--na-muted); }
.na-tnums { display: flex; flex-direction: column; gap: 3px; }
.na-texp-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
.na-tnote { font-size: 11px; }
.na-tfoot { margin-top: 2px; }
.na-tfaded { flex: 1; text-align: right; }
.na-tsub { display: flex; gap: 6px; margin-top: 8px; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--na-muted); }
.na-tsub .na-count { font-weight: 400; letter-spacing: 0; text-transform: none; }
.na-lands { display: flex; flex-direction: column; gap: 4px; }
.na-lands-list { gap: 1px; }
.na-land { display: flex; align-items: center; gap: 6px; padding: 2px 4px; font-size: 11px; color: var(--na-muted); }
.na-land-pane { flex: 1; min-width: 0; color: var(--na-text); font: 10.5px var(--na-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-land-was { flex: none; color: var(--na-amber); font-size: 10px; }
.na-tchip { flex: none; font-size: 10px; border: 1px solid var(--na-line-strong); border-radius: 999px; padding: 0 6px; color: var(--na-text); }
.na-tbar { position: sticky; bottom: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; margin: 6px -8px -8px; background: color-mix(in srgb, var(--na-bg) 92%, transparent); border-top: 1px solid var(--na-line); backdrop-filter: blur(4px); }
.na-tbar.is-asking { border-top-color: var(--na-amber); }
.na-tbar-text { flex: 1; min-width: 0; color: var(--na-muted); font-size: 11px; }
.na-tbar-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--na-accent); margin-right: 6px; vertical-align: middle; }
.na-tbar-err { display: block; color: var(--na-red); }

/* Button grid under Jump to next / Enter (src/html/grid-view.ts): the target line, then 3x3 pages with a
   full-height tap zone on each side when there is more than one page, and dots under it. */
.na-grid-wrap { display: flex; flex-direction: column; gap: 5px; min-width: 0; outline: none; }
.na-target { font-size: 11px; color: var(--na-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.na-target.is-off { color: var(--na-muted); font-style: italic; }
.na-grid-row { display: flex; align-items: stretch; gap: 4px; min-width: 0; }
.na-grid { flex: 1 1 auto; min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; }
.na-gbtn {
  --na-gbtn: var(--na-line-strong);
  min-width: 0; height: 30px; padding: 0 6px; border-radius: var(--na-radius); border: 1px solid var(--na-gbtn);
  background: var(--na-surface); color: var(--na-text); font-size: 11px; font-weight: 500;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.na-gbtn:hover:not(:disabled) { background: var(--na-raise); border-color: var(--na-accent); }
.na-gbtn:active:not(:disabled) { transform: translateY(1px); }
.na-gbtn--key { font-family: var(--na-mono); }
.na-gbtn.has-color { border-color: var(--na-gbtn); background: color-mix(in srgb, var(--na-gbtn) 16%, var(--na-surface)); }
.na-gbtn.has-color:hover:not(:disabled) { border-color: var(--na-gbtn); background: color-mix(in srgb, var(--na-gbtn) 30%, var(--na-surface)); }
.na-grid-side {
  flex: none; width: 18px; display: grid; place-items: center; padding: 0; border: 0; border-radius: var(--na-radius);
  background: transparent; color: var(--na-muted);
}
.na-grid-side:hover { background: var(--na-raise); color: var(--na-text); }
.na-flip { transform: rotate(180deg); }
.na-dots { display: flex; justify-content: center; gap: 2px; }
.na-dot-btn { width: 14px; height: 14px; padding: 0; border: 0; background: none; display: grid; place-items: center; }
.na-dot-btn::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--na-line-strong); }
.na-dot-btn.is-on::before { background: var(--na-accent); }

.na-bar-actions.is-solo .na-big { flex: 1 1 100%; }
.na-arrows { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
.na-arrow {
  height: 24px; padding: 0; border-radius: var(--na-radius); border: 1px solid var(--na-line-strong);
  background: var(--na-surface); color: var(--na-text); font-size: 13px; line-height: 1;
}
.na-arrow:hover:not(:disabled) { background: var(--na-raise); border-color: var(--na-accent); }
.na-arrow:active:not(:disabled) { transform: translateY(1px); }

/* Buttons section in the gear (src/html/buttons-view.ts): one row per button, an editor under the open one. */
.na-btns { display: flex; flex-direction: column; gap: 3px; }
.na-brow { display: flex; align-items: center; gap: 6px; padding: 3px 4px; border-radius: var(--na-radius); background: var(--na-surface); min-width: 0; }
.na-brow.is-open { background: var(--na-raise); border-radius: var(--na-radius) var(--na-radius) 0 0; }
.na-brow-main { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 6px; border: 0; background: none; padding: 0; text-align: left; }
.na-brow-swatch { flex: none; width: 8px; height: 8px; border-radius: 2px; background: var(--na-line-strong); }
.na-brow-label { flex: none; max-width: 45%; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-brow-sum { flex: 1 1 auto; min-width: 0; color: var(--na-muted); font: 11px var(--na-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-brec.is-on { border-color: var(--na-red); color: var(--na-red); }
.na-bkey { width: 150px; flex: none; font: 11px var(--na-mono); }
.na-bkey.is-rec { border-color: var(--na-red); }
.na-btext { width: 100%; min-height: 44px; resize: vertical; font: 11px var(--na-mono); }

/* Tabs under the bar: Queue, Decisions. One line, equal widths, the open one raised. */
.na-tabs { display: flex; gap: 2px; padding: 2px; border-radius: var(--na-radius); background: var(--na-surface); border: 1px solid var(--na-line); }
.na-tab {
  flex: 1 1 0; min-width: 0; padding: 3px 6px; border: 0; border-radius: 4px; background: transparent; color: var(--na-muted);
  font-size: 11px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.na-tab:hover { color: var(--na-text); }
.na-tab.is-on { background: var(--na-raise); color: var(--na-text); box-shadow: inset 0 -2px 0 var(--na-accent); }

/* Decisions tab: filter chips, then one entry per logged form, newest first. */
.na-decisions { display: flex; flex-direction: column; gap: 6px; }
.na-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.na-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11px;
  border: 1px solid var(--na-line); background: transparent; color: var(--na-muted);
}
.na-chip .na-count { font-size: 10px; opacity: 0.8; }
.na-chip.is-on { border-color: var(--na-accent); color: var(--na-accent); }
.na-decs { gap: 4px; }
.na-dec { display: flex; flex-direction: column; border-radius: var(--na-radius); background: var(--na-surface); border: 1px solid var(--na-line); }
.na-dec.is-open { background: var(--na-raise); }
.na-dec-head { display: flex; flex-direction: column; gap: 1px; width: 100%; padding: 5px 8px; border: 0; background: none; text-align: left; min-width: 0; }
.na-dec-line { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; column-gap: 6px; white-space: nowrap; min-width: 0; }
.na-dec-line:not(:has(.na-dec-dry)) { grid-template-columns: auto minmax(0, 1fr) auto; }
.na-dec-time { font-variant-numeric: tabular-nums; color: var(--na-muted); }
.na-dec-what { font-weight: 600; color: var(--na-muted); }
.na-dec-place { font-size: 10.5px; color: var(--na-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; padding-left: 2px; }
.na-dec-result { font-size: 11px; line-height: 1.35; color: var(--na-text); overflow-wrap: anywhere; padding-left: 2px; }
.na-dec--answered .na-dec-what { color: var(--na-green); }
.na-dec--left-for-mike .na-dec-what { color: var(--na-amber); }
.na-dec-dry { font-size: 10px; padding: 0 5px; border-radius: 999px; border: 1px dashed var(--na-line-strong); color: var(--na-muted); }
.na-dec-q { font: 10.5px/1.4 var(--na-mono); color: var(--na-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; padding-left: 2px; }
.na-dec-body { display: flex; flex-direction: column; gap: 6px; padding: 0 8px 8px; }
.na-dec-text { overflow-wrap: anywhere; }
.na-dec-opts { display: flex; flex-direction: column; gap: 2px; }
.na-dec-opts li { display: flex; align-items: center; gap: 6px; color: var(--na-muted); }
.na-dec-opts li.is-pick { color: var(--na-text); font-weight: 600; }
.na-dec-opts li.is-pick .na-icon { color: var(--na-green); }
.na-dec-bullet { width: 12px; flex: none; }
.na-empty-box { display: flex; flex-direction: column; gap: 2px; }

/* Events tab and the ticker: an icon per kind; the plugin's own actions in the accent. */
.na-evs { gap: 3px; }
.na-ev {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; column-gap: 6px; min-height: 24px;
  padding: 2px 6px; border-radius: var(--na-radius); border-left: 2px solid transparent; white-space: nowrap;
}
.na-ev:not(:has(.na-ev-auto)) { grid-template-columns: auto minmax(0, 1fr) auto; }
.na-ev .na-icon { color: var(--na-muted); }
.na-ev-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.na-ev.is-auto { border-left-color: var(--na-accent); background: color-mix(in srgb, var(--na-accent) 7%, transparent); }
.na-ev.is-auto .na-icon, .na-ticker-item.is-auto .na-icon { color: var(--na-accent); }
.na-ev-auto { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--na-accent); }
.na-ev--form-left .na-icon { color: var(--na-amber); }
@keyframes na-ev-in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
.na-ev.is-new { animation: na-ev-in 0.35s ease-out; }
.na-ticker {
  display: flex; flex-direction: column; gap: 1px; min-height: 36px; width: 100%; padding: 3px 8px; overflow: hidden; text-align: left;
  border: 1px solid var(--na-line); border-radius: var(--na-radius); background: var(--na-surface); color: var(--na-text);
}
.na-ticker:hover { border-color: var(--na-line-strong); }
.na-ticker-item { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; white-space: nowrap; animation: na-ticker 8s ease-out forwards; }
.na-ticker-item .na-icon { color: var(--na-muted); }
/* Slides in, stays, fades out by the end of TICKER_MS (src/html/events.ts). */
@keyframes na-ticker { 0% { opacity: 0; transform: translateY(-6px); } 5% { opacity: 1; transform: none; } 85% { opacity: 1; } 100% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .na-ev.is-new, .na-ticker-item { animation: none; } }

/* Bottom layout (panel.layout "bottom"): the same DOM, mirrored. The root is a full-height scroller
   whose start is its bottom, so the bar stays pinned there and the list grows upward from it: the
   sections, groups and lists run bottom to top (the bar's own rows keep their order), Needs you (its next agent first) sits
   nearest the bar and More is furthest. Open cards, folded sections and hover cards open upward. */
.na-root--bottom { flex-direction: column-reverse; height: 100vh; overflow-y: auto; padding-bottom: 0; }
.na-root--bottom > .na-bar { position: sticky; bottom: 0; z-index: 6; flex: none; background: var(--na-bg); padding: 6px 0 8px; border-top: 1px solid var(--na-line); }
.na-root--bottom .na-section, .na-root--bottom .na-groupbox { display: flex; flex-direction: column-reverse; }
.na-root--bottom .na-list { flex-direction: column-reverse; }
.na-root--bottom .na-head { margin: 4px 0 0; padding: 3px 0 0; border-bottom: 0; border-top: 1px solid var(--na-line); }
.na-root--bottom .na-section--needs .na-head, .na-root--bottom .na-section.is-flash > .na-head { border-top-color: var(--na-accent); }
.na-root--bottom .na-stalled-head { border-top-color: var(--na-amber); }
.na-root--bottom .na-group { margin: 2px 0 6px; }
.na-root--bottom .na-fold.is-open > .na-fold-head .na-fold-chev, .na-root--bottom .is-open > .na-row .na-chev .na-icon { transform: rotate(180deg); }
.na-root--bottom .na-item { display: flex; flex-direction: column; }
.na-root--bottom .na-body { order: -1; padding: 8px 8px 2px 19px; }
.na-root--bottom .na-card { top: auto; bottom: 100%; margin: 0 0 2px; }
.na-root--bottom .na-dec-body { order: -1; padding: 8px 8px 0; }
.na-root--bottom .na-item.is-flip .na-card { top: 100%; bottom: auto; margin: 2px 0 0; }

/* accentUsage "full": the accent also on brand text, waiting states, borders and hovers. */
html.na-accent-full .na-brand, html.na-accent-full .na-item--waiting .na-state, html.na-accent-full .na-card-label, html.na-accent-full .na-kbd { color: var(--na-accent); }
html.na-accent-full .na-note, html.na-accent-full .na-card { border-color: var(--na-accent); }
html.na-accent-full .na-jump:not(.na-jump--next):hover, html.na-accent-full .na-btn:hover { border-color: var(--na-accent); color: var(--na-accent); background: transparent; }
`
