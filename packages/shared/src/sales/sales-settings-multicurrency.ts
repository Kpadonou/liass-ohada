import { z } from "zod";
import { CurrencyCodeSchema, SalesSettingsSchema as V1SalesSettingsSchema } from "./sales-settings";

export const SalesSettingsStoredSchema = V1SalesSettingsSchema.extend({
  enabledCurrencies: z.array(CurrencyCodeSchema).min(1).max(30).optional(),
});

export const SalesSettingsSchema = SalesSettingsStoredSchema.transform((settings) => ({
  ...settings,
  enabledCurrencies: settings.enabledCurrencies ?? [settings.defaultCurrency],
})).refine((settings) => settings.enabledCurrencies.includes(settings.defaultCurrency), {
  message: "Default currency must be enabled",
  path: ["defaultCurrency"],
});

export const UpdateSalesSettingsRequestSchema = z.object({
  expectedVersion: z.number().int().positive(),
  defaultCurrency: CurrencyCodeSchema,
  enabledCurrencies: z.array(CurrencyCodeSchema).min(1).max(30),
}).strict()
  .refine((settings) => new Set(settings.enabledCurrencies).size === settings.enabledCurrencies.length, {
    message: "Enabled currencies must be unique", path: ["enabledCurrencies"],
  })
  .refine((settings) => settings.enabledCurrencies.includes(settings.defaultCurrency), {
    message: "Default currency must be enabled", path: ["defaultCurrency"],
  });

export const SalesSettingsResponseSchema = z.object({
  settings: SalesSettingsSchema,
  availableCurrencies: z.array(CurrencyCodeSchema).min(1),
}).strict();
export { CurrencyCodeSchema };
export type { CurrencyCode } from "./sales-settings";
export type SalesSettings = z.infer<typeof SalesSettingsSchema>;
export type UpdateSalesSettingsRequest = z.infer<typeof UpdateSalesSettingsRequestSchema>;
export type SalesSettingsResponse = z.infer<typeof SalesSettingsResponseSchema>;
