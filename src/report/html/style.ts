export const HTML_REPORT_STYLES = `    :root { color-scheme: light dark; --bg: #f8fafc; --panel: #ffffff; --subpanel: #f1f5f9; --text: #0f172a; --muted: #475569; --border: #e2e8f0; --warn: #92400e; --warn-bg: rgba(217, 119, 6, 0.14); }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #0f172a; --panel: #1e293b; --subpanel: #0f172a; --text: #f1f5f9; --muted: #94a3b8; --border: #334155; --warn: #fbbf24; --warn-bg: rgba(245, 158, 11, 0.18); }
    }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; font: 14px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif; background: var(--bg); color: var(--text); }
    .wrap { max-width: 1360px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
    h1 { margin: 0; font-size: 20px; }
    h2 { margin: 0; font-size: 15px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .sub { color: var(--muted); margin-top: 2px; word-break: break-all; }
    .review { font-weight: 600; overflow-wrap: anywhere; }
    .card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
    .card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .kpi-row { display: flex; flex-wrap: wrap; gap: 14px; color: var(--muted); padding: 8px 10px; border-radius: 6px; border: 1px solid var(--border); }
    .cov-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--subpanel); min-width: 0; }
    .cov-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 13px; }
    .cov-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 6px 12px; }
    .cov-item { color: var(--text); min-width: 0; overflow-wrap: anywhere; }
    .cov-item span { color: var(--muted); font-weight: 600; }
    .cov-item.cov-warn { color: var(--warn); }
    .cov-pill { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .cov-pill.warn { background: var(--warn-bg); color: var(--warn); }
    .cov-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; font-size: 12px; }
    .cov-note { overflow-wrap: anywhere; }
    .cov-note.warn { color: var(--warn); }
    .cov-note.info { color: var(--muted); }
    .standards-l3 { padding: 10px 12px; border-radius: 8px; border: 1px dashed var(--border); background: var(--subpanel); display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
    .standards-l3 h3 { margin: 0; font-size: 13px; color: var(--muted); }
    .standards-l3 p { margin: 0; }
    .standards-craft-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
    .score { padding: 4px 10px; border-radius: 999px; font-weight: 600; font-size: 13px; white-space: nowrap; }
    .score.pass { background: rgba(16, 185, 129, 0.14); color: #059669; }
    .score.warn { background: var(--warn-bg); color: var(--warn); }
    .score.fail { background: rgba(220, 38, 38, 0.14); color: #dc2626; }
    .ok-box { padding: 10px 12px; border-radius: 6px; background: rgba(16, 185, 129, 0.1); color: #059669; font-weight: 500; }
    .err-box { padding: 10px 12px; border-radius: 6px; background: rgba(220, 38, 38, 0.12); color: #dc2626; font-weight: 500; }
    .section-label { font-size: 13px; font-weight: 600; margin-bottom: 8px; }
    .crop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; }
    .crop-card { margin: 0; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--subpanel); display: flex; flex-direction: column; }
    .crop-zoom { all: unset; cursor: zoom-in; display: block; background: var(--panel); border-bottom: 1px solid var(--border); padding: 8px; }
    .crop-zoom img { width: 100%; max-height: 280px; object-fit: contain; display: block; border-radius: 4px; }
    .crop-card figcaption { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
    .crop-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .crop-id { font-weight: 600; }
    .crop-summary { font-size: 13px; line-height: 1.45; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
    .tag { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .tag.error { background: rgba(220, 38, 38, 0.14); color: #dc2626; }
    .tag.warn { background: rgba(217, 119, 6, 0.14); color: #d97706; }
    .plat-badge { display: inline-block; padding: 1px 7px; margin-right: 6px; border-radius: 5px; font-size: 11px; font-weight: 700; background: rgba(37, 99, 235, 0.14); color: #2563eb; vertical-align: middle; }
    .layer-badge { display: inline-block; padding: 1px 7px; margin-right: 6px; border-radius: 5px; font-size: 11px; font-weight: 600; vertical-align: middle; }
    .layer-badge.layer-base { background: rgba(100, 116, 139, 0.14); color: #475569; }
    .layer-badge.layer-overlay { background: rgba(139, 92, 246, 0.16); color: #7c3aed; }
    .full-shot summary { cursor: pointer; font-weight: 600; font-size: 13px; color: var(--muted); user-select: none; }
    .shot-wrap { margin-top: 10px; }
    .shot-wrap img { width: 100%; height: auto; border-radius: 6px; border: 1px solid var(--border); display: block; }
    dialog#zoom-dialog { border: 1px solid var(--border); border-radius: 10px; padding: 14px; background: var(--panel); color: var(--text); max-width: 92vw; max-height: 92vh; }
    dialog#zoom-dialog::backdrop { background: rgba(15, 23, 42, 0.65); }
    .zoom-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
    .zoom-close { border: 1px solid var(--border); background: var(--subpanel); color: var(--text); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
    #zoom-img { max-width: 88vw; max-height: 78vh; object-fit: contain; display: block; border-radius: 6px; }`;

export const HTML_REPORT_ZOOM_SCRIPT = `    const dlg = document.getElementById('zoom-dialog');
    const img = document.getElementById('zoom-img');
    const title = document.getElementById('zoom-title');
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.crop-zoom');
      if (!btn) return;
      img.src = btn.getAttribute('data-zoom-src') || '';
      title.textContent = btn.getAttribute('data-zoom-title') || '';
      dlg.showModal();
    });
    document.getElementById('zoom-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });`;
