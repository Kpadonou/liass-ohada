import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
} from "aws-lambda";
import { getLocale } from "@/locales";
import en from "./locales/en.json";
import fr from "./locales/fr.json";

const salesErrorMessages = { en, fr };

type SalesHandlerResponse = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

type SalesHandler = (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
) => Promise<SalesHandlerResponse>;

export function withSalesErrorTranslations<T extends SalesHandler>(handler: T): T {
  return (async (event: Parameters<T>[0]) => {
    const response = await handler(event);
    if (
      typeof response !== "object" ||
      response === null ||
      !("statusCode" in response) ||
      !("body" in response) ||
      typeof response.statusCode !== "number" ||
      response.statusCode < 400 ||
      typeof response.body !== "string"
    ) {
      return response;
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(response.body);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return response;
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return response;
    }

    const error = body.error;
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
    if (typeof code !== "string" || !(code in salesErrorMessages.en)) {
      return response;
    }

    const locale = getLocale(event.headers?.["accept-language"] || "fr");
    const message = salesErrorMessages[locale][code as keyof typeof en];
    const previousMessage = body.message;
    body.message =
      typeof previousMessage === "object" && previousMessage !== null
        ? { ...previousMessage, code, message }
        : { code, message };

    return { ...response, body: JSON.stringify(body) };
  }) as T;
}
