import { SalesSettingsMulticurrencyRepository } from "@/lambda/domains/sales/settings/sales-settings-multicurrency-repository";
import { SalesSettingsMulticurrencyService } from "@/lambda/domains/sales/settings/sales-settings-multicurrency-service";
import { SalesSettingsSchema } from "@liass-ohada/shared/sales-multicurrency";

const timestamp = "2026-12-09T12:00:00.000Z";
const current = { orgId: "org-1", defaultCurrency: "XOF", enabledCurrencies: ["XOF"], version: 1, createdAt: timestamp, updatedAt: timestamp };

describe("SalesSettingsMulticurrencyService", () => {
  afterEach(() => jest.restoreAllMocks());

  test("normalizes legacy settings to their existing default currency", () => {
    expect(SalesSettingsSchema.parse({ ...current, enabledCurrencies: undefined }).enabledCurrencies).toEqual(["XOF"]);
  });

  test("updates enabled currencies with an expected version and validates supported currencies", async () => {
    const update = jest.spyOn(SalesSettingsMulticurrencyRepository, "update").mockResolvedValue({
      ...current, defaultCurrency: "USD", enabledCurrencies: ["XOF", "USD"], version: 2,
    });
    const result = await SalesSettingsMulticurrencyService.update("org-1", {
      expectedVersion: 1, defaultCurrency: "USD", enabledCurrencies: ["XOF", "USD"],
    });
    expect(result).toMatchObject({ defaultCurrency: "USD", enabledCurrencies: ["XOF", "USD"], version: 2 });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org-1", expectedVersion: 1 }));
    await expect(SalesSettingsMulticurrencyService.update("org-1", {
      expectedVersion: 1, defaultCurrency: "ZZZ", enabledCurrencies: ["ZZZ"],
    })).rejects.toMatchObject({ messageCode: "UNSUPPORTED_CURRENCY" });
  });

  test("requires the default currency in the unique enabled list", async () => {
    await expect(SalesSettingsMulticurrencyService.update("org-1", {
      expectedVersion: 1, defaultCurrency: "XOF", enabledCurrencies: ["USD"],
    })).rejects.toThrow();
    await expect(SalesSettingsMulticurrencyService.update("org-1", {
      expectedVersion: 1, defaultCurrency: "XOF", enabledCurrencies: ["XOF", "XOF"],
    })).rejects.toThrow();
  });
});
