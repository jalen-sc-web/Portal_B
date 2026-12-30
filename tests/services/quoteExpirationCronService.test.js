import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/config/database.js", () => ({
  getPortalConnection: vi.fn(),
  portalTable: (t) => `WEBPORTAL.${t}`,
}));

import { getPortalConnection } from "../../src/config/database.js";
import Quotes from "../../src/db/Quotes.js";
import quoteExpirationCronService from "../../src/services/quoteExpirationCronService.js";

describe("QuoteExpirationCronService y Quotes.expireOldQuotes", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    quoteExpirationCronService.__resetStateForTests();
    delete process.env.QUOTE_VALIDITY_DAYS;
    delete process.env.QUOTE_EXPIRATION_CRON_ENABLED;
    delete process.env.QUOTE_EXPIRATION_CRON_INTERVAL_MS;
    delete process.env.QUOTE_EXPIRATION_CRON_RUN_ON_START;
  });

  afterEach(() => {
    quoteExpirationCronService.__resetStateForTests();
    process.env = { ...originalEnv };
    vi.useRealTimers();
  });

  test("[S001-QEXP] expireOldQuotes debería ejecutar UPDATE sobre IDEPOL IS NULL con NUMTODSINTERVAL y cerrar conexión", async () => {
    const portalConn = {
      execute: vi.fn().mockResolvedValue({ rowsAffected: 4 }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    getPortalConnection.mockResolvedValue(portalConn);

    const res = await Quotes.expireOldQuotes({ validityDays: 12 });

    expect(res).toEqual({ updatedCount: 4 });
    expect(portalConn.execute).toHaveBeenCalledTimes(1);
    const [sql, binds, options] = portalConn.execute.mock.calls[0];
    expect(sql).toContain("SET STSCOT = 'VEN'");
    expect(sql).toContain("IDEPOL IS NULL");
    expect(sql).toContain("<> 'VEN'");
    expect(sql).toContain("NUMTODSINTERVAL(:validityDays, 'DAY')");
    expect(binds).toEqual({ validityDays: 12 });
    expect(options).toEqual({ autoCommit: true });
    expect(portalConn.close).toHaveBeenCalledTimes(1);
  });

  test("[S002-QEXP] runCycle debería usar QUOTE_VALIDITY_DAYS por defecto (10) y configurable", async () => {
    const spy = vi
      .spyOn(Quotes, "expireOldQuotes")
      .mockResolvedValueOnce({ updatedCount: 3 })
      .mockResolvedValueOnce({ updatedCount: 1 });

    const defaultRes = await quoteExpirationCronService.runCycle();
    expect(defaultRes).toEqual({
      skipped: false,
      validityDays: 10,
      expiredCount: 3,
      error: null,
    });
    expect(spy).toHaveBeenNthCalledWith(1, { validityDays: 10 });

    process.env.QUOTE_VALIDITY_DAYS = "15";
    const customRes = await quoteExpirationCronService.runCycle();
    expect(customRes).toEqual({
      skipped: false,
      validityDays: 15,
      expiredCount: 1,
      error: null,
    });
    expect(spy).toHaveBeenNthCalledWith(2, { validityDays: 15 });

    spy.mockRestore();
  });

  test("[S003-QEXP] runCycle debería omitir ejecuciones concurrentes (guard isRunning)", async () => {
    let resolvePending;
    const pendingPromise = new Promise((resolve) => {
      resolvePending = resolve;
    });
    const spy = vi
      .spyOn(Quotes, "expireOldQuotes")
      .mockReturnValueOnce(pendingPromise);

    const first = quoteExpirationCronService.runCycle();
    const second = await quoteExpirationCronService.runCycle();
    expect(second).toEqual({ skipped: true });

    resolvePending({ updatedCount: 2 });
    const firstRes = await first;
    expect(firstRes).toEqual({
      skipped: false,
      validityDays: 10,
      expiredCount: 2,
      error: null,
    });

    spy.mockRestore();
  });

  test("[S004-QEXP] runCycle debería capturar errores de BD y liberar isRunning", async () => {
    const spy = vi
      .spyOn(Quotes, "expireOldQuotes")
      .mockRejectedValueOnce(new Error("ORA-12541: TNS no listener"))
      .mockResolvedValueOnce({ updatedCount: 0 });

    const errRes = await quoteExpirationCronService.runCycle();
    expect(errRes).toEqual({
      skipped: false,
      validityDays: 10,
      expiredCount: 0,
      error: "ORA-12541: TNS no listener",
    });

    const nextRes = await quoteExpirationCronService.runCycle();
    expect(nextRes.skipped).toBe(false);
    expect(nextRes.error).toBeNull();

    spy.mockRestore();
  });

  test("[S005-QEXP] start/stop debería respetar QUOTE_EXPIRATION_CRON_ENABLED y RUN_ON_START", async () => {
    vi.useFakeTimers();
    const spy = vi
      .spyOn(Quotes, "expireOldQuotes")
      .mockResolvedValue({ updatedCount: 0 });

    process.env.QUOTE_EXPIRATION_CRON_ENABLED = "false";
    quoteExpirationCronService.start();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(spy).not.toHaveBeenCalled();

    process.env.QUOTE_EXPIRATION_CRON_ENABLED = "true";
    process.env.QUOTE_EXPIRATION_CRON_RUN_ON_START = "false";
    process.env.QUOTE_EXPIRATION_CRON_INTERVAL_MS = "3600000";
    quoteExpirationCronService.start();
    expect(spy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(spy).toHaveBeenCalledTimes(1);

    quoteExpirationCronService.stop();
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });
});
