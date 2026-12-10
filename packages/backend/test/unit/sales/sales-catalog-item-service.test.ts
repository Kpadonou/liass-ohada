import { SalesCatalogItemService } from "@/lambda/domains/sales/catalog/sales-catalog-item-service";
import {
  SalesCatalogItemRepository,
  SalesCatalogItemWriteConflictError,
} from "@/lambda/domains/sales/catalog/sales-catalog-item-repository";
import { SalesSettingsMulticurrencyService } from "@/lambda/domains/sales/settings/sales-settings-multicurrency-service";
import { OrganizationRepository } from "@/lambda/shared/repositories/organization-repository";

const timestamp = "2026-08-28T10:00:00.000Z";
const catalogItem = {
  id: "SI-1",
  itemType: "SERVICE" as const,
  name: "Conseil",
  unit: "Heure",
  isActive: true,
  version: 1,
  createdAt: timestamp,
  updatedAt: timestamp,
};

describe("SalesCatalogItemService", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(OrganizationRepository, "getOrganization").mockResolvedValue({ country: "BJ" } as never);
    jest.spyOn(console, "info").mockImplementation(() => undefined);
    jest.spyOn(SalesSettingsMulticurrencyService, "getSalesSettings").mockResolvedValue({
      orgId: "org-123", defaultCurrency: "XOF", enabledCurrencies: ["XOF", "USD"],
      version: 1, createdAt: timestamp, updatedAt: timestamp,
    });
  });

  test.each(["PRODUCT", "SERVICE"] as const)(
    "creates an active version-one %s aggregate with normalized input",
    async (itemType) => {
      const create = jest
        .spyOn(SalesCatalogItemRepository, "create")
        .mockResolvedValue();
      const result = await SalesCatalogItemService.create(
        "org-123",
        "user-1",
        {
          itemType,
          name: "  Conseil ",
          unit: " Heure ",
          fiscalClassification: { group: "A", status: "DECLARED" },
          referenceSellingPrice: { amount: "100", currency: "XOF" },
        },
      );
      expect(result).toMatchObject({
        itemType,
        name: "Conseil",
        unit: "Heure",
        isActive: true,
        version: 1,
      });
      expect(create).toHaveBeenCalledWith("org-123", result);
    },
  );

  test("requires an eligible declared shared group for new Benin items and preserves legacy unclassified records", async () => {
    await expect(SalesCatalogItemService.create("org-123", "user-1", {
      itemType: "SERVICE", name: "Missing", unit: "Hour", referenceSellingPrice: { amount: "100", currency: "XOF" },
    })).rejects.toMatchObject({ messageCode: "SALES_FISCAL_CLASSIFICATION_REQUIRED" });
    await expect(SalesCatalogItemService.create("org-123", "user-1", {
      itemType: "SERVICE", name: "Reserved", unit: "Hour", referenceSellingPrice: { amount: "100", currency: "XOF" },
      fiscalClassification: { group: "F", status: "DECLARED" },
    })).rejects.toMatchObject({ messageCode: "SALES_FISCAL_CLASSIFICATION_REQUIRED" });
    const update = jest.spyOn(SalesCatalogItemRepository, "update").mockResolvedValue();
    jest.spyOn(SalesCatalogItemRepository, "get").mockResolvedValue(catalogItem);
    const legacy = await SalesCatalogItemService.update("org-123", "user-1", "SI-1", { expectedVersion: 1, name: "Legacy retained" });
    expect(legacy).not.toHaveProperty("fiscalClassification");
    expect(update).toHaveBeenCalledWith("org-123", legacy, 1);
  });

  test("does not require Benin classification outside Benin", async () => {
    jest.spyOn(OrganizationRepository, "getOrganization").mockResolvedValue({ country: "TG" } as never);
    jest.spyOn(SalesCatalogItemRepository, "create").mockResolvedValue();
    await expect(SalesCatalogItemService.create("org-123", "user-1", {
      itemType: "SERVICE", name: "Consulting", unit: "Hour", referenceSellingPrice: { amount: "100", currency: "XOF" },
    })).resolves.toMatchObject({ name: "Consulting" });
  });

  test("stores additional TTC prices only in enabled currencies", async () => {
    const create = jest.spyOn(SalesCatalogItemRepository, "create").mockResolvedValue();
    const result = await SalesCatalogItemService.create("org-123", "user-1", {
      itemType: "SERVICE", name: "Conseil", unit: "Heure",
      fiscalClassification: { group: "A", status: "DECLARED" },
      referenceSellingPrice: { amount: "100", currency: "XOF" },
      additionalSellingPrices: [{ amount: "2.5", currency: "USD" }],
    });
    expect(result.additionalSellingPrices).toEqual([{ amount: "2.5", currency: "USD" }]);
    expect(create).toHaveBeenCalledWith("org-123", result);
    await expect(SalesCatalogItemService.create("org-123", "user-1", {
      itemType: "SERVICE", name: "Conseil", unit: "Heure",
      fiscalClassification: { group: "A", status: "DECLARED" },
      referenceSellingPrice: { amount: "100", currency: "XOF" },
      additionalSellingPrices: [{ amount: "3", currency: "EUR" }],
    })).rejects.toMatchObject({ messageCode: "SALES_CURRENCY_NOT_ENABLED" });
  });

  test("returns canonical not-found for missing reads and mutations", async () => {
    jest.spyOn(SalesCatalogItemRepository, "get").mockResolvedValue(undefined);
    await expect(
      SalesCatalogItemService.get("org-123", "SI-1"),
    ).rejects.toMatchObject({
      statusCode: 404,
      messageCode: "SALES_ITEM_NOT_FOUND",
    });
    await expect(
      SalesCatalogItemService.update("org-123", "user-1", "SI-1", {
        expectedVersion: 1,
        name: "Changed",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_ITEM_NOT_FOUND" });
  });

  test("increments version, preserves immutable fields, and clears blank optional fields", async () => {
    jest.spyOn(SalesCatalogItemRepository, "get").mockResolvedValue(catalogItem);
    const update = jest
      .spyOn(SalesCatalogItemRepository, "update")
      .mockResolvedValue();
    const result = await SalesCatalogItemService.update(
      "org-123",
      "user-1",
      "SI-1",
      { expectedVersion: 1, name: " Changed ", unit: " " },
    );
    expect(result).toMatchObject({
      id: "SI-1",
      name: "Changed",
      createdAt: timestamp,
      version: 2,
    });
    expect(result).not.toHaveProperty("description");
    expect(update).toHaveBeenCalledWith("org-123", result, 1);
  });

  test("maps stale reads and conditional races to deterministic conflicts", async () => {
    jest.spyOn(SalesCatalogItemRepository, "get").mockResolvedValue(catalogItem);
    await expect(
      SalesCatalogItemService.update("org-123", "user-1", "SI-1", {
        expectedVersion: 2,
        name: "Changed",
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      messageCode: "SALES_ITEM_VERSION_CONFLICT",
    });

    jest
      .spyOn(SalesCatalogItemRepository, "update")
      .mockRejectedValue(new SalesCatalogItemWriteConflictError());
    await expect(
      SalesCatalogItemService.update("org-123", "user-1", "SI-1", {
        expectedVersion: 1,
        name: "Changed",
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_ITEM_VERSION_CONFLICT" });
  });

  test("deactivates and activates with conditional version increments", async () => {
    const get = jest.spyOn(SalesCatalogItemRepository, "get");
    const update = jest
      .spyOn(SalesCatalogItemRepository, "update")
      .mockResolvedValue();
    get.mockResolvedValueOnce(catalogItem).mockResolvedValueOnce({
      ...catalogItem,
      isActive: false,
      version: 2,
    });
    const inactive = await SalesCatalogItemService.deactivate(
      "org-123",
      "user-1",
      { itemId: "SI-1", expectedVersion: 1 },
    );
    const active = await SalesCatalogItemService.activate(
      "org-123",
      "user-1",
      { itemId: "SI-1", expectedVersion: 2 },
    );
    expect(inactive).toMatchObject({ isActive: false, version: 2 });
    expect(active).toMatchObject({ isActive: true, version: 3 });
    expect(update).toHaveBeenNthCalledWith(1, "org-123", inactive, 1);
    expect(update).toHaveBeenNthCalledWith(2, "org-123", active, 2);
  });

  test("treats repeated current-version lifecycle commands as no-ops", async () => {
    jest.spyOn(SalesCatalogItemRepository, "get").mockResolvedValue(catalogItem);
    const update = jest.spyOn(SalesCatalogItemRepository, "update");
    await expect(
      SalesCatalogItemService.activate("org-123", "user-1", {
        itemId: "SI-1",
        expectedVersion: 1,
      }),
    ).resolves.toEqual(catalogItem);
    expect(update).not.toHaveBeenCalled();

    await expect(
      SalesCatalogItemService.activate("org-123", "user-1", {
        itemId: "SI-1",
        expectedVersion: 2,
      }),
    ).rejects.toMatchObject({ messageCode: "SALES_ITEM_VERSION_CONFLICT" });

    jest.spyOn(SalesCatalogItemRepository, "get").mockResolvedValue({
      ...catalogItem,
      isActive: false,
    });
    await expect(
      SalesCatalogItemService.deactivate("org-123", "user-1", {
        itemId: "SI-1",
        expectedVersion: 1,
      }),
    ).resolves.toMatchObject({ isActive: false, version: 1 });
    expect(update).not.toHaveBeenCalled();
  });

  test("logs mutation metadata without catalog designation", async () => {
    const info = jest.spyOn(console, "info").mockImplementation(() => undefined);
    jest.spyOn(SalesCatalogItemRepository, "create").mockResolvedValue();
    await SalesCatalogItemService.create("org-123", "user-1", {
      itemType: "SERVICE",
      name: "Conseil",
      unit: "Heure",
      fiscalClassification: { group: "A", status: "DECLARED" },
      referenceSellingPrice: { amount: "100", currency: "XOF" },
    });
    expect(info).toHaveBeenCalledWith(
      "[SALES_ITEM_AUDIT]",
      expect.not.objectContaining({ name: expect.anything() }),
    );
  });
});
