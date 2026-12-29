import express from "express";
import { LOGO_CID, LOGO_FILENAME, MAIL_ASSETS_DIR } from "./mailConfig.js";
import { escapeHtml, renderTemplate } from "./templateEngine.js";
import { PREVIEW_TEMPLATE_LIST, getPreviewFixture } from "./previewFixtures.js";

export const isMailPreviewEnabled = () => {
  const flag = String(process.env.MAIL_PREVIEW_ENABLED || "")
    .trim()
    .toLowerCase();
  if (flag === "false" || flag === "0") {
    return false;
  }

  const devEnv = String(process.env.DEV || "")
    .trim()
    .toUpperCase();
  const nodeEnv = String(process.env.NODE_ENV || "")
    .trim()
    .toLowerCase();

  if (devEnv === "PRODUCTION" || nodeEnv === "production") {
    return false;
  }

  return true;
};

export const rewriteCidAssetsForPreview = (html, baseUrl = "") => {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  const assetUrl = `${cleanBase}/assets/${LOGO_FILENAME}`;
  return String(html || "").replaceAll(`cid:${LOGO_CID}`, assetUrl);
};

const renderPreviewShellHtml = ({ baseUrl, selectedKey }) => {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  const initialTemplate = PREVIEW_TEMPLATE_LIST.some(
    (item) => item.key === selectedKey,
  )
    ? selectedKey
    : PREVIEW_TEMPLATE_LIST[0].key;

  const listItemsHtml = PREVIEW_TEMPLATE_LIST.map((item) => {
    const isActive = item.key === initialTemplate;
    return `
      <a
        href="${escapeHtml(`${cleanBase}/?template=${encodeURIComponent(item.key)}`)}"
        data-key="${escapeHtml(item.key)}"
        class="tpl-item${isActive ? " active" : ""}"
      >
        <div class="tpl-title">${escapeHtml(item.label)}</div>
        <div class="tpl-key">${escapeHtml(item.key)}</div>
        <div class="tpl-desc">${escapeHtml(item.description)}</div>
      </a>`;
  }).join("\n");

  const safeBaseJson = JSON.stringify(cleanBase).replace(/</g, "\\u003c");
  const safeInitialJson = JSON.stringify(initialTemplate).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Visor de Correos - Seguros Constitución</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; background: #0f172a; color: #e2e8f0; height: 100vh; display: flex; overflow: hidden; }
    .sidebar { width: 320px; background: #111c32; border-right: 1px solid #23324d; display: flex; flex-direction: column; flex-shrink: 0; }
    .sidebar-header { padding: 18px 20px; border-bottom: 1px solid #23324d; }
    .sidebar-header h1 { margin: 0 0 4px 0; font-size: 16px; color: #f8fafc; }
    .sidebar-header p { margin: 0; font-size: 12px; color: #94a3b8; }
    .tpl-list { padding: 12px; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 8px; }
    .tpl-item { display: block; text-decoration: none; color: inherit; padding: 12px; border-radius: 8px; border: 1px solid #23324d; background: #16233d; transition: border-color 0.15s, background 0.15s; }
    .tpl-item:hover { border-color: #3b82f6; background: #1c2c4c; }
    .tpl-item.active { border-color: #60a5fa; background: #1e3a5f; }
    .tpl-title { font-size: 13px; font-weight: 600; color: #f8fafc; margin-bottom: 2px; }
    .tpl-key { font-family: monospace; font-size: 11px; color: #93c5fd; margin-bottom: 4px; }
    .tpl-desc { font-size: 11px; color: #94a3b8; line-height: 1.4; }
    .main { flex: 1; display: flex; flex-direction: column; min-width: 0; background: #e2e8f0; }
    .toolbar { background: #1e293b; border-bottom: 1px solid #334155; padding: 10px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .btn-group { display: flex; gap: 6px; align-items: center; }
    button, .link-btn { background: #334155; color: #f1f5f9; border: 1px solid #475569; padding: 6px 12px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; }
    button:hover, .link-btn:hover { background: #475569; }
    button.active { background: #2563eb; border-color: #3b82f6; color: #ffffff; }
    .canvas { flex: 1; overflow: auto; display: flex; justify-content: center; padding: 20px; }
    iframe { width: 760px; max-width: 100%; height: 100%; min-height: 540px; border: 1px solid #cbd5e1; border-radius: 10px; background: #f4f6fa; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18); transition: width 0.2s ease; }
    iframe.mobile { width: 375px; }
    @media (max-width: 820px) {
      body { flex-direction: column; height: auto; min-height: 100vh; overflow: auto; }
      .sidebar { width: 100%; border-right: none; border-bottom: 1px solid #23324d; }
      .canvas { padding: 12px; }
      iframe { min-height: 680px; }
    }
  </style>
</head>
<body>
  <aside class="sidebar">
    <div class="sidebar-header">
      <h1>Visor de Correos</h1>
      <p>Recarga en vivo sin caché · ${PREVIEW_TEMPLATE_LIST.length} plantillas</p>
    </div>
    <nav class="tpl-list">
      ${listItemsHtml}
    </nav>
  </aside>
  <main class="main">
    <div class="toolbar">
      <div class="btn-group">
        <button type="button" id="btn-desktop" class="active">Desktop (760px)</button>
        <button type="button" id="btn-mobile">Mobile (375px)</button>
      </div>
      <div class="btn-group">
        <button type="button" id="btn-html" class="active">HTML</button>
        <button type="button" id="btn-txt">Texto plano</button>
      </div>
      <div class="btn-group">
        <button type="button" id="btn-reload">Recargar</button>
        <a id="open-raw" class="link-btn" href="${escapeHtml(`${cleanBase}/${encodeURIComponent(initialTemplate)}`)}" target="_blank" rel="noopener">Abrir solo correo</a>
      </div>
    </div>
    <div class="canvas">
      <iframe id="preview-frame" title="Previsualización de correo" src="${escapeHtml(`${cleanBase}/${encodeURIComponent(initialTemplate)}`)}"></iframe>
    </div>
  </main>
  <script>
    (function () {
      const baseUrl = ${safeBaseJson};
      let currentKey = ${safeInitialJson};
      let currentFormat = 'html';

      const frame = document.getElementById('preview-frame');
      const openRaw = document.getElementById('open-raw');
      const btnDesktop = document.getElementById('btn-desktop');
      const btnMobile = document.getElementById('btn-mobile');
      const btnHtml = document.getElementById('btn-html');
      const btnTxt = document.getElementById('btn-txt');
      const btnReload = document.getElementById('btn-reload');
      const items = document.querySelectorAll('.tpl-item');

      function buildSrc(bustCache) {
        const params = new URLSearchParams();
        if (currentFormat === 'txt') params.set('format', 'txt');
        if (bustCache) params.set('t', String(Date.now()));
        const qs = params.toString();
        return baseUrl + '/' + encodeURIComponent(currentKey) + (qs ? '?' + qs : '');
      }

      function updateView(bustCache) {
        frame.src = buildSrc(bustCache);
        openRaw.href = buildSrc(false);
        btnHtml.classList.toggle('active', currentFormat === 'html');
        btnTxt.classList.toggle('active', currentFormat === 'txt');
        items.forEach(function (el) {
          el.classList.toggle('active', el.getAttribute('data-key') === currentKey);
        });
      }

      items.forEach(function (el) {
        el.addEventListener('click', function (ev) {
          ev.preventDefault();
          currentKey = el.getAttribute('data-key');
          const nextUrl = baseUrl + '/?template=' + encodeURIComponent(currentKey);
          window.history.replaceState(null, '', nextUrl);
          updateView(true);
        });
      });

      btnDesktop.addEventListener('click', function () {
        frame.classList.remove('mobile');
        btnDesktop.classList.add('active');
        btnMobile.classList.remove('active');
      });

      btnMobile.addEventListener('click', function () {
        frame.classList.add('mobile');
        btnMobile.classList.add('active');
        btnDesktop.classList.remove('active');
      });

      btnHtml.addEventListener('click', function () {
        currentFormat = 'html';
        updateView(true);
      });

      btnTxt.addEventListener('click', function () {
        currentFormat = 'txt';
        updateView(true);
      });

      btnReload.addEventListener('click', function () {
        updateView(true);
      });
    })();
  </script>
</body>
</html>`;
};

export const createMailPreviewRouter = () => {
  const router = express.Router();

  router.use("/assets", express.static(MAIL_ASSETS_DIR));

  router.get("/", (req, res) => {
    const selectedKey = String(req.query.template || "").trim();
    const html = renderPreviewShellHtml({
      baseUrl: req.baseUrl || "",
      selectedKey,
    });
    return res.type("html").send(html);
  });

  router.get("/api/templates", (_req, res) => {
    return res.json({
      status: true,
      data: PREVIEW_TEMPLATE_LIST,
    });
  });

  router.get("/:templateKey", (req, res) => {
    const { templateKey } = req.params;
    const fixture = getPreviewFixture(templateKey);

    if (!fixture) {
      return res.status(404).json({
        status: false,
        message: "Plantilla no encontrada.",
        available: PREVIEW_TEMPLATE_LIST.map((item) => item.key),
      });
    }

    const { html, text } = renderTemplate(templateKey, fixture.data, {
      noCache: true,
    });

    const format = String(req.query.format || "html").toLowerCase();
    if (format === "txt" || format === "text") {
      return res.type("text/plain; charset=utf-8").send(text);
    }

    const previewHtml = rewriteCidAssetsForPreview(html, req.baseUrl || "");
    return res.type("text/html; charset=utf-8").send(previewHtml);
  });

  return router;
};

export default {
  isMailPreviewEnabled,
  rewriteCidAssetsForPreview,
  createMailPreviewRouter,
};
