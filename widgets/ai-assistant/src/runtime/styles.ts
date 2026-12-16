/** Widget styles, scoped under .ai-assistant. Theme variables fall back to neutral defaults. */
export const STYLES = `
.ai-assistant { --ai-primary: var(--sys-color-primary-main, var(--primary, #076fe5));
  --ai-bg: var(--sys-color-surface-paper, var(--white, #fff));
  --ai-bg2: var(--sys-color-surface-background, var(--light-100, #f4f5f7));
  --ai-text: var(--sys-color-surface-paper-text, var(--dark-800, #1f2329));
  --ai-muted: var(--sys-color-surface-paper-hint, #6b7280);
  --ai-border: var(--sys-color-divider-secondary, #dcdfe4);
  --ai-danger: var(--sys-color-error-main, #c62828);
  display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0;
  background: var(--ai-bg); color: var(--ai-text); font-size: 14px; position: relative; }
.ai-assistant * { box-sizing: border-box; }
.ai-assistant .ai-head { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--ai-border); }
.ai-assistant .ai-head .ai-title { font-weight: 600; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ai-assistant button { font: inherit; cursor: pointer; border-radius: 4px; }
.ai-assistant .ai-link { background: none; border: 1px solid transparent; color: var(--ai-primary); padding: 2px 6px; font-size: 12px; }
.ai-assistant .ai-link:hover, .ai-assistant .ai-link:focus-visible { border-color: var(--ai-border); }
.ai-assistant .ai-link:disabled { color: var(--ai-muted); cursor: default; }
.ai-assistant .ai-btn { background: var(--ai-primary); color: #fff; border: none; padding: 6px 14px; }
.ai-assistant .ai-btn:disabled { opacity: .5; cursor: default; }
.ai-assistant .ai-btn.ai-secondary { background: var(--ai-bg2); color: var(--ai-text); border: 1px solid var(--ai-border); }
.ai-assistant .ai-list { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
.ai-assistant .ai-msg { max-width: 92%; padding: 8px 10px; border-radius: 10px; line-height: 1.45; overflow-wrap: anywhere; }
.ai-assistant .ai-msg.user { align-self: flex-end; background: var(--ai-primary); color: #fff; border-bottom-right-radius: 3px; white-space: pre-wrap; }
.ai-assistant .ai-msg.assistant { align-self: flex-start; background: var(--ai-bg2); border-bottom-left-radius: 3px; }
.ai-assistant .ai-msg.notice { align-self: center; font-size: 12px; color: var(--ai-muted); background: none; text-align: center; }
.ai-assistant .ai-msg.notice.error { color: var(--ai-danger); }
.ai-assistant .md p { margin: 0 0 6px; } .ai-assistant .md p:last-child { margin-bottom: 0; }
.ai-assistant .md ul, .ai-assistant .md ol { margin: 0 0 6px; padding-left: 20px; }
.ai-assistant .md code { background: rgba(0,0,0,.06); padding: 0 3px; border-radius: 3px; font-size: 12px; }
.ai-assistant .md-table-wrap { overflow-x: auto; margin: 4px 0 6px; }
.ai-assistant .md-table { border-collapse: collapse; font-size: 12px; }
.ai-assistant .md-table th, .ai-assistant .md-table td { border: 1px solid var(--ai-border); padding: 2px 6px; text-align: left; }
.ai-assistant .ai-tools { display: flex; flex-direction: column; gap: 4px; margin-bottom: 6px; }
.ai-assistant .ai-tool { font-size: 12px; border: 1px solid var(--ai-border); border-radius: 6px; background: var(--ai-bg); }
.ai-assistant .ai-tool summary { padding: 3px 8px; cursor: pointer; display: flex; gap: 6px; align-items: center; list-style: none; }
.ai-assistant .ai-tool summary::-webkit-details-marker { display: none; }
.ai-assistant .ai-tool .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--ai-muted); }
.ai-assistant .ai-tool.done .dot { background: #2e7d32; } .ai-assistant .ai-tool.error .dot, .ai-assistant .ai-tool.declined .dot { background: var(--ai-danger); }
.ai-assistant .ai-tool.running .dot { animation: ai-pulse 1s infinite; }
.ai-assistant .ai-tool pre { margin: 0; padding: 4px 8px 6px; white-space: pre-wrap; font-size: 11px; max-height: 160px; overflow: auto; color: var(--ai-muted); }
.ai-assistant .ai-suggest { display: flex; flex-wrap: wrap; gap: 6px; }
.ai-assistant .ai-suggest button { background: var(--ai-bg); border: 1px solid var(--ai-border); padding: 4px 8px; font-size: 12px; border-radius: 12px; }
.ai-assistant .ai-composer { display: flex; gap: 6px; padding: 8px; border-top: 1px solid var(--ai-border); align-items: flex-end; }
.ai-assistant .ai-composer textarea { flex: 1; resize: none; min-height: 38px; max-height: 120px; padding: 8px; border: 1px solid var(--ai-border); border-radius: 6px; font: inherit; background: var(--ai-bg); color: var(--ai-text); }
.ai-assistant .ai-confirm { margin: 0 8px 8px; padding: 8px; border: 1px solid var(--ai-primary); border-radius: 6px; background: var(--ai-bg2); font-size: 13px; }
.ai-assistant .ai-confirm .row { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
.ai-assistant .ai-key { padding: 16px; display: flex; flex-direction: column; gap: 8px; }
.ai-assistant .ai-key input[type=password] { padding: 8px; border: 1px solid var(--ai-border); border-radius: 6px; font: inherit; }
.ai-assistant .ai-key small, .ai-assistant .ai-center { color: var(--ai-muted); }
.ai-assistant .ai-center { padding: 16px; text-align: center; margin: auto; }
.ai-assistant .ai-overlay { position: absolute; inset: 0; background: var(--ai-bg); display: flex; flex-direction: column; z-index: 2; }
.ai-assistant .ai-overlay .ai-list pre { font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--ai-bg2); padding: 6px; border-radius: 4px; margin: 0; }
.ai-assistant .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
/* Charts: validated categorical palette, light and dark steps (see core/viz/render.ts). */
.ai-assistant { --aia-surface: #ffffff; --aia-text: #191919; --aia-text2: #666666; --aia-grid: #e7e7e7; --aia-axis: #c2c2c2; --aia-other: #a3a3a3; --aia-hover: rgba(11,11,11,.06);
  --aia-s1: #257de0; --aia-s2: #f47230; --aia-s3: #00b894; --aia-s4: #f2a600; --aia-s5: #ee7fac; --aia-s6: #008a17; --aia-s7: #6a4ce2; --aia-s8: #ec4647;
  --aia-on-s1: #ffffff; --aia-on-s2: #ffffff; --aia-on-s3: #ffffff; --aia-on-s4: #0b0b0b; --aia-on-s5: #ffffff; --aia-on-s6: #ffffff; --aia-on-s7: #ffffff; --aia-on-s8: #ffffff; }
.ai-assistant.aia-dark { --aia-surface: #191919; --aia-text: #efefef; --aia-text2: #9c9c9c; --aia-grid: #303030; --aia-axis: #474747; --aia-other: #6b6b6b; --aia-hover: rgba(255,255,255,.08);
  --aia-s1: #338ced; --aia-s2: #e76624; --aia-s3: #00a888; --aia-s4: #d28e05; --aia-s5: #e24d8b; --aia-s6: #0aac23; --aia-s7: #9887ef; --aia-s8: #eb6263;
  --aia-on-s1: #ffffff; --aia-on-s2: #ffffff; --aia-on-s3: #ffffff; --aia-on-s4: #ffffff; --aia-on-s5: #ffffff; --aia-on-s6: #ffffff; --aia-on-s7: #ffffff; --aia-on-s8: #ffffff; }
.ai-assistant .ai-msg.has-view { max-width: 100%; width: 100%; }
.ai-assistant .aia-chart { margin: 6px 0; padding: 4px; background: var(--aia-surface); color: var(--aia-text); border: 1px solid var(--ai-border); border-radius: 8px; }
.ai-assistant .aia-toolbar { display: flex; align-items: center; gap: 2px; }
.ai-assistant .aia-grow { flex: 1; }
.ai-assistant .aia-plot { position: relative; }
.ai-assistant .aia-svg { display: block; width: 100%; height: auto; }
.ai-assistant rect.aia-mark { outline: none; }
.ai-assistant rect.aia-mark:hover, .ai-assistant rect.aia-mark:focus-visible { fill: var(--aia-hover); }
.ai-assistant rect.aia-mark:focus-visible { stroke: var(--ai-primary); stroke-width: 1.5; }
.ai-assistant circle.aia-mark:hover { stroke: var(--aia-text); }
.ai-assistant .aia-tip { position: absolute; transform: translate(-50%, calc(-100% - 10px)); pointer-events: none; z-index: 1; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis;
  background: var(--aia-surface); color: var(--aia-text); border: 1px solid var(--ai-border); border-radius: 6px; padding: 4px 8px; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,.15); }
.ai-assistant .aia-tip-head, .ai-assistant .aia-tip span { color: var(--aia-text2); }
.ai-assistant .aia-table-wrap { overflow: auto; max-height: 320px; }
.ai-assistant .aia-table-wrap caption { text-align: left; font-weight: 600; padding: 2px 0 4px; }
.ai-assistant .aia-table-wrap td { text-align: right; font-variant-numeric: tabular-nums; }
.ai-assistant .aia-note { font-size: 11px; color: var(--aia-text2); margin-top: 4px; }
.ai-assistant .aia-note.error { color: var(--ai-danger); }
.ai-assistant .aia-info { margin: 6px 0; padding: 8px 10px; background: var(--aia-surface); color: var(--aia-text); border: 1px solid var(--ai-border); border-radius: 8px; }
.ai-assistant .aia-info .aia-chart { border: none; padding: 0; }
.ai-assistant .aia-info-title { font-size: 16px; font-weight: 600; margin: 0 0 2px; }
.ai-assistant .aia-info-sub { font-size: 12px; color: var(--aia-text2); }
.ai-assistant .aia-kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; margin: 10px 0; }
.ai-assistant .aia-kpi { border: 1px solid var(--ai-border); border-radius: 6px; padding: 8px; }
.ai-assistant .aia-kpi-label { font-size: 12px; color: var(--aia-text2); }
.ai-assistant .aia-kpi-value { font-size: 22px; font-weight: 600; line-height: 1.25; overflow-wrap: anywhere; }
.ai-assistant .aia-kpi-delta { font-size: 12px; color: var(--aia-text2); }
.ai-assistant .aia-narrative { margin: 8px 0; line-height: 1.5; }
@keyframes ai-pulse { 50% { opacity: .3; } }
@media (prefers-reduced-motion: reduce) { .ai-assistant .ai-tool.running .dot { animation: none; } }
`
