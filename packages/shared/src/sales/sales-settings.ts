import { z } from "zod";

/** ISO 4217 alpha-code shape without embedding a currency catalogue. */
export const CurrencyCodeSchema = z.string().regex(/^[A-Z]{3}$/);

export const SalesSettingsStoredSchema = z
  .object({
    orgId: z.string().min(1),
    defaultCurrency: CurrencyCodeSchema,
    enabledCurrencies: z.array(CurrencyCodeSchema).min(1).max(30).optional(),
    version: z.number().int().positive(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const SalesSettingsSchema = SalesSettingsStoredSchema
  .transform((settings) => ({
    ...settings,
    enabledCurrencies: settings.enabledCurrencies ?? [settings.defaultCurrency],
  }))
  .refine((settings) => settings.enabledCurrencies.includes(settings.defaultCurrency), {
    message: "Default currency must be enabled",
    path: ["defaultCurrency"],
  });

export const UpdateSalesSettingsRequestSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    defaultCurrency: CurrencyCodeSchema,
    enabledCurrencies: z.array(CurrencyCodeSchema).min(1).max(30),
  })
  .strict()
  .refine((settings) => new Set(settings.enabledCurrencies).size === settings.enabledCurrencies.length, {
    message: "Enabled currencies must be unique",
    path: ["enabledCurrencies"],
  })
  .refine((settings) => settings.enabledCurrencies.includes(settings.defaultCurrency), {
    message: "Default currency must be enabled",
    path: ["defaultCurrency"],
  });

export const SalesSettingsResponseSchema = z.object({
  settings: SalesSettingsSchema,
  availableCurrencies: z.array(CurrencyCodeSchema).min(1),
}).strict();

export type CurrencyCode = z.infer<typeof CurrencyCodeSchema>;
export type SalesSettings = z.infer<typeof SalesSettingsSchema>;
export type UpdateSalesSettingsRequest = z.infer<typeof UpdateSalesSettingsRequestSchema>;
export type SalesSettingsResponse = z.infer<typeof SalesSettingsResponseSchema>;
