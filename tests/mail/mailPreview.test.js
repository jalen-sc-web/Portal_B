import express from "express";
import request from "supertest";
import { describe, test, expect, afterEach } from "vitest";
import {
  createMailPreviewRouter,
  isMailPreviewEnabled,
  rewriteCidAssetsForPreview,
  applyPreviewTheme,
} from "../../src/mail/previewRouter.js";
import { PREVIEW_TEMPLATE_LIST } from "../../src/mail/previewFixtures.js";
import { LOGO_CID, LOGO_FILENAME } from "../../src/mail/mailConfig.js";

describe("Mail Preview - Visor local de plantillas", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const buildApp = (mountPath = "/dev/mail-preview") => {
    const app = express();
    app.use(mountPath, createMailPreviewRouter());
    return app;
  };

  test("[S001-MPR] isMailPreviewEnabled debería respetar DEV, NODE_ENV y MAIL_PREVIEW_ENABLED", () => {
    delete process.env.MAIL_PREVIEW_ENABLED;
    process.env.DEV = "LOCAL";
    process.env.NODE_ENV = "test";
    expect(isMailPreviewEnabled()).toBe(true);

    process.env.DEV = "PRODUCTION";
    expect(isMailPreviewEnabled()).toBe(false);

    process.env.DEV = "LOCAL";
    process.env.NODE_ENV = "production";
    expect(isMailPreviewEnabled()).toBe(false);

    process.env.NODE_ENV = "test";
    process.env.MAIL_PREVIEW_ENABLED = "false";
    expect(isMailPreviewEnabled()).toBe(false);
  });

  test("[S002-MPR] GET /dev/mail-preview debería renderizar la interfaz con las 5 plantillas", async () => {
    const app = buildApp("/dev/mail-preview");
    const res = await request(app).get("/dev/mail-preview");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    for (const item of PREVIEW_TEMPLATE_LIST) {
      expect(res.text).toContain(item.key);
      expect(res.text).toContain(item.label);
    }
  });

  test("[S003-MPR] GET /dev/mail-preview/api/templates debería retornar las 5 plantillas en JSON", async () => {
    const app = buildApp("/dev/mail-preview");
    const res = await request(app).get("/dev/mail-preview/api/templates");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe(true);
    expect(res.body.data).toHaveLength(5);
  });

  test("[S004-MPR] debería renderizar las 5 plantillas en HTML reemplazando CID por asset local", async () => {
    const app = buildApp("/dev/mail-preview");
    const expectedAsset = `/dev/mail-preview/assets/${LOGO_FILENAME}`;

    for (const item of PREVIEW_TEMPLATE_LIST) {
      const res = await request(app).get(`/dev/mail-preview/${item.key}`);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.text).toContain(expectedAsset);
      expect(res.text).not.toContain(`cid:${LOGO_CID}`);
    }

    const digest = await request(app).get(
      "/dev/mail-preview/pending-quotes-digest",
    );
    expect(digest.text).toContain("Salud HCM");
    expect(digest.text).toContain("Servicios Funerarios");
    expect(digest.text).toContain("martes, 29 de diciembre de 2026");
  });

  test("[S005-MPR] debería renderizar formato texto plano con ?format=txt", async () => {
    const app = buildApp("/dev/mail-preview");
    const res = await request(app).get(
      "/dev/mail-preview/quote-resume?format=txt",
    );

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.text).toContain("1007-1124");
    expect(res.text).not.toContain("<html");
  });

  test("[S006-MPR] debería servir el logo PNG y retornar 404 para plantilla desconocida", async () => {
    const app = buildApp("/dev/mail-preview");

    const imgRes = await request(app).get(
      `/dev/mail-preview/assets/${LOGO_FILENAME}`,
    );
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers["content-type"]).toContain("image/png");

    const notFound = await request(app).get("/dev/mail-preview/desconocido");
    expect(notFound.status).toBe(404);
    expect(notFound.body.status).toBe(false);
    expect(notFound.body.available).toHaveLength(5);
  });

  test("[S007-MPR] en modo standalone (/) debería resolver logo hacia /assets/", async () => {
    const app = buildApp("/");
    const res = await request(app).get("/password-reset");

    expect(res.status).toBe(200);
    expect(res.text).toContain(`/assets/${LOGO_FILENAME}`);
    expect(res.text).not.toContain(`cid:${LOGO_CID}`);
    expect(
      rewriteCidAssetsForPreview(`<img src="cid:${LOGO_CID}">`, ""),
    ).toBe(`<img src="/assets/${LOGO_FILENAME}">`);
  });

  test("[S008-MPR] applyPreviewTheme debería alternar dark, light y auto sobre media query prefers-color-scheme", () => {
    const css = "@media (prefers-color-scheme: dark) { .mail-card { background: #131f33; } }";
    expect(applyPreviewTheme(css, "dark")).toContain("@media all");
    expect(applyPreviewTheme(css, "light")).toContain("@media not all");
    expect(applyPreviewTheme(css, "auto")).toContain(
      "@media (prefers-color-scheme: dark)",
    );
  });

  test("[S009-MPR] debería renderizar temas dark/light, meta color-scheme y tabla móvil responsiva", async () => {
    const app = buildApp("/dev/mail-preview");

    const shell = await request(app).get("/dev/mail-preview");
    expect(shell.text).toContain("Mobile (412px)");
    expect(shell.text).toContain("Claro");
    expect(shell.text).toContain("Oscuro");
    expect(shell.text).toContain("85%");
    expect(shell.text).not.toContain("btn-txt");
    expect(shell.text).not.toContain("Texto plano");

    const darkReset = await request(app).get(
      "/dev/mail-preview/password-reset?theme=dark",
    );
    expect(darkReset.status).toBe(200);
    expect(darkReset.text).toContain('name="color-scheme" content="light dark"');
    expect(darkReset.text).toContain("@media all");
    expect(darkReset.text).toContain("mail-logo-wrap");

    const lightReset = await request(app).get(
      "/dev/mail-preview/password-reset?theme=light",
    );
    expect(lightReset.status).toBe(200);
    expect(lightReset.text).toContain("@media not all");

    const darkDigest = await request(app).get(
      "/dev/mail-preview/pending-quotes-digest?theme=dark",
    );
    expect(darkDigest.status).toBe(200);
    expect(darkDigest.text).toContain("mail-digest-table");
    expect(darkDigest.text).toContain('data-label="Prima"');
  });
});
