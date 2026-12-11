import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
} from "aws-lambda";
import { i18n } from "@/locales";
import { withSalesErrorTranslations } from "../../../lambda/domains/sales/sales-error-translations";

const event = (language: string) =>
  ({ headers: { "accept-language": language } }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

const errorResponse = (code: string) => ({
  statusCode: 409,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ message: { code, message: code }, error: { code } }),
});

describe("Sales error translations", () => {
  it("keeps Sales-only messages out of the shared locale bundle", () => {
    expect(i18n.t("SALES_CURRENCY_NOT_ENABLED", "en")).toBe(
      "SALES_CURRENCY_NOT_ENABLED",
    );
    expect(i18n.t("SALES_SETTINGS_VERSION_CONFLICT", "fr")).toBe(
      "SALES_SETTINGS_VERSION_CONFLICT",
    );
  });

  it.each([
    "SALES_FISCAL_CLASSIFICATION_REQUIRED",
    "SALES_FISCAL_TREATMENT_UNSUPPORTED",
  ])("localizes %s through the Sales locale bundle only", async (code) => {
    expect(i18n.t(code, "en")).toBe(code);
    expect(i18n.t(code, "fr")).toBe(code);

    const messages = await Promise.all(
      ["en", "fr"].map(async (language) => {
        const handler = withSalesErrorTranslations(
          async (_request: APIGatewayProxyEventV2WithJWTAuthorizer) =>
            errorResponse(code),
        );
        const response = await handler(event(language));
        const localized = JSON.parse(response.body).message as {
          code: string;
          message: string;
        };

        expect(localized.code).toBe(code);
        expect(localized.message).not.toBe(code);
        return localized.message;
      }),
    );

    expect(messages[0]).not.toBe(messages[1]);
  });

  it.each([
    ["en", "SALES_CURRENCY_NOT_ENABLED", "Enable this currency in Sales settings before using its catalog price."],
    ["fr-CA", "SALES_SETTINGS_VERSION_CONFLICT", "Les devises de vente ont changé. Actualisez-les et vérifiez votre sélection avant de réessayer."],
  ])("localizes %s Sales errors", async (language, code, expectedMessage) => {
    const handler = withSalesErrorTranslations(
      async (_request: APIGatewayProxyEventV2WithJWTAuthorizer) =>
        errorResponse(code),
    );

    const response = await handler(event(language));
    expect(typeof response).toBe("object");
    if (typeof response === "object" && response !== null && "body" in response) {
      expect(JSON.parse(response.body as string).message).toEqual({
        code,
        message: expectedMessage,
      });
    } else {
      throw new Error("Expected a structured API response");
    }
  });

  it("leaves unrelated errors unchanged", async () => {
    const original = errorResponse("SALES_INVOICE_NOT_FOUND");
    const handler = withSalesErrorTranslations(
      async (_request: APIGatewayProxyEventV2WithJWTAuthorizer) => original,
    );

    await expect(handler(event("en"))).resolves.toEqual(original);
  });
});
