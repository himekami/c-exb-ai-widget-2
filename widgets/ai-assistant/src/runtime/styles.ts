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
@keyframes ai-pulse { 50% { opacity: .3; } }
@media (prefers-reduced-motion: reduce) { .ai-assistant .ai-tool.running .dot { animation: none; } }
`
