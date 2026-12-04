import { OrganizationFiscalRules } from "../../shared/services/organization-fiscal-rules";
import { SalesTimezoneService } from "../sales/authority/sales-timezone-service";
import { requireLegalReviewer } from "../../shared/authorization/legal-review";
import { LegalIdentityProposalService as Legal } from "../../shared/services/legal-identity-proposal-service";
import { OrganizationProfileService } from "../../shared/services/organization-profile-service";
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { z } from "zod";
import { AppError } from "../../shared/app-error";
import {
  verifiedPlatformPrincipal,
  type PlatformPrincipal,
} from "../../shared/authorization/platform-admin";
import { I18nResolver } from "../../shared/i18n";
import { OrganizationFiscalRepository } from "../../shared/repositories/organization-fiscal-repository";
import { OrganizationFiscalVerificationService } from "../../shared/services/organization-fiscal-verification-service";
import { readCompanyFiscalProfile, selectCompanyFiscalRegime } from "../../shared/authority/fiscal-profiles/company-profile";
import { listFiscalRegimes } from "../../shared/authority/fiscal-profiles/profile";

export const fiscalEnvironmentForStage = (
  stage: PlatformPrincipal["stage"],
): "TEST" | "PRODUCTION" => (stage === "prod" ? "PRODUCTION" : "TEST");

function requireStageEnvironment(
  stage: PlatformPrincipal["stage"],
  value: unknown,
) {
  if (value !== fiscalEnvironmentForStage(stage)) {
    throw new AppError(400, "ERROR_INVALID_INPUT");
  }
}

/** Credentials require a dedicated sanitized boundary; never use a raw-error/request logging wrapper. */
export async function handler(event: APIGatewayProxyEventV2WithJWTAuthorizer) {
  const i18n = new I18nResolver(event.headers?.["accept-language"] ?? "fr");
  try {
    const principal = verifiedPlatformPrincipal(event);
    const orgId = Object.entries(event.headers ?? {}).find(
      ([key]) => key.toLowerCase() === "x-org-id",
    )?.[1] ?? "";
    if (event.routeKey === "GET /platform/legal-identity/capability") {
      try {await requireLegalReviewer(principal);return {statusCode:200,body:JSON.stringify({data:{canReview:true}})};}
      catch(e){if(e instanceof AppError && e.statusCode===403)return {statusCode:200,body:JSON.stringify({data:{canReview:false}})};throw e;}
    }
    if (event.routeKey === "GET /platform/organizations/{orgId}/legal-identity/context")
      return {statusCode:200,body:JSON.stringify({data:await Legal.context(z.string().min(1).parse(event.pathParameters?.orgId),principal)})};
    if (!orgId && !event.routeKey.includes("/platform/organizations/")) throw new AppError(400, "ERROR_MISSING_ORG_ID");
    if (event.routeKey.includes("/legal-identity/proposals")) {
      const admin = event.routeKey.includes("/platform/");
      const targetOrg = admin ? z.string().min(1).max(200).parse(event.pathParameters?.orgId) : orgId!;
      const proposalId = event.pathParameters?.proposalId;
      let raw: unknown = {};
      try { raw = JSON.parse(event.body ?? "{}"); } catch { throw new AppError(400, "ERROR_INVALID_INPUT"); }
      let data: unknown;
      if (event.routeKey === "POST /me/organization/legal-identity/proposals") data = await Legal.submit(targetOrg,principal.sub,raw);
      else if (event.routeKey.startsWith("GET ") && !proposalId) data = await Legal.list(targetOrg,principal.sub,event.queryStringParameters?.cursor,admin ? principal : undefined);
      else if (event.routeKey.startsWith("GET ")) data = await Legal.read(targetOrg,principal.sub,z.string().uuid().parse(proposalId),admin ? principal : undefined);
      else if (admin && event.routeKey.endsWith("/review")) data = await Legal.review(targetOrg,principal,z.string().uuid().parse(proposalId),raw);
      else if (admin && event.routeKey.endsWith("/activation")) {
        const input = z.object({expectedVersion:z.number().int().nonnegative()}).strict().parse(raw);
        data = await Legal.activate(targetOrg,principal,z.string().uuid().parse(proposalId),input.expectedVersion);
      } else throw new AppError(404,"ERROR_NOT_FOUND");
      return {statusCode:200,body:JSON.stringify({data})};
    }
    if (event.routeKey === "GET /me/organization/profile")
      return { statusCode: 200, body: JSON.stringify({ data: await OrganizationProfileService.read(orgId, principal.sub) }) };
    if (event.routeKey === "PUT /me/organization/profile") {
      let input: unknown;
      try { input = JSON.parse(event.body ?? "{}"); } catch { throw new AppError(400, "ERROR_INVALID_INPUT"); }
      return { statusCode: 200, body: JSON.stringify({ data: await OrganizationProfileService.update(orgId, principal.sub, input) }) };
    }
    if (event.routeKey === "GET /me/organization/issuance-timezone")
      return { statusCode: 200, body: JSON.stringify({ data: await SalesTimezoneService.status(orgId, principal.sub) }) };
    if (event.routeKey === "PUT /me/organization/issuance-timezone") {
      let input: unknown;
      try { input = JSON.parse(event.body ?? "{}"); } catch { throw new AppError(400, "ERROR_INVALID_INPUT"); }
      return { statusCode: 200, body: JSON.stringify({ data: await SalesTimezoneService.confirm(orgId, principal.sub, input) }) };
    }
    if (event.routeKey.endsWith("/fiscality/rules")) {
      let data: unknown;
      if (event.routeKey.startsWith("GET ")) data = await OrganizationFiscalRules.view(orgId, principal.sub);
      else {
        let raw: unknown;
        try { raw = JSON.parse(event.body ?? "{}"); } catch { throw new AppError(400, "ERROR_INVALID_INPUT"); }
        if (event.routeKey.startsWith("PUT ")) data = await OrganizationFiscalRules.approveDeclaration(orgId, principal.sub, raw);
        else if (event.routeKey.startsWith("DELETE ")) {
          const request = z.object({ expectedVersion: z.number().int().positive().safe() }).strict().parse(raw);
          await OrganizationFiscalRepository.authorize(orgId, principal.sub, true);
          await OrganizationFiscalRules.revoke(orgId, principal.sub, request.expectedVersion);
          data = await OrganizationFiscalRules.view(orgId, principal.sub);
        } else throw new AppError(404, "ERROR_NOT_FOUND");
      }
      return { statusCode: 200, body: JSON.stringify({ data }) };
    }
    if (event.routeKey === "GET /me/organization/fiscality/profile") {
      const access = await OrganizationFiscalRepository.authorize(orgId, principal.sub, false, false);
      const current = await readCompanyFiscalProfile(orgId);
      return { statusCode: 200, body: JSON.stringify({ data: {
        country: current?.country ?? null,
        selected: current?.selected ?? null,
        regimes: listFiscalRegimes(current?.country),
        canManage: access.canManage,
      } }) };
    }
    if (event.routeKey === "PUT /me/organization/fiscality/profile") {
      await OrganizationFiscalRepository.authorize(orgId, principal.sub, true, false);
      let input: unknown;
      try { input = JSON.parse(event.body ?? "{}"); }
      catch { throw new AppError(400, "ERROR_INVALID_INPUT"); }
      const data = await selectCompanyFiscalRegime(
        orgId, input, OrganizationFiscalRepository.membershipCheck(orgId, principal.sub),
      );
      return { statusCode: 200, body: JSON.stringify({ data }) };
    }
    if (event.routeKey === "GET /me/organization/fiscality/issuance-policy") {
      const issuancePointId = event.queryStringParameters?.issuancePointId;
      const data = await OrganizationFiscalRepository.readIssuancePolicy(
        orgId, principal.sub, issuancePointId ? { issuancePointId } : {},
      );
      return { statusCode: 200, body: JSON.stringify({ data }) };
    }
    if (event.routeKey === "PUT /me/organization/fiscality/issuance-policy") {
      let input: unknown;
      try { input = JSON.parse(event.body ?? "{}"); }
      catch { throw new AppError(400, "ERROR_INVALID_INPUT"); }
      const fields = z.record(z.string(), z.unknown()).parse(input);
      requireStageEnvironment(principal.stage, fields.environment);
      const data = await OrganizationFiscalRepository.putIssuancePolicy(orgId, principal.sub, fields);
      return { statusCode: 200, body: JSON.stringify({ data }) };
    }
    if (
      event.routeKey ===
      "POST /me/organization/fiscality/connections/{connectionId}/verification"
    ) {
      if (Object.keys(event.queryStringParameters ?? {}).length)
        throw new AppError(400, "ERROR_INVALID_INPUT");
      let input: unknown;
      try {
        input = JSON.parse(event.body ?? "{}");
      } catch {
        throw new AppError(400, "ERROR_INVALID_INPUT");
      }
      const fields = z.record(z.string(), z.unknown()).parse(input);
      requireStageEnvironment(principal.stage, fields.environment);
      const data = await new OrganizationFiscalVerificationService().verify(
        orgId,
        principal,
        { ...fields, connectionId: event.pathParameters?.connectionId },
      );
      return {
        statusCode: 200,
        body: JSON.stringify({
          data,
          message: i18n.getMessage(
            `PLATFORM_FISCAL_VERIFICATION_${data.status}`,
          ),
        }),
      };
    }
    if (event.routeKey === "GET /me/organization/fiscality/connections") {
      requireStageEnvironment(
        principal.stage,
        event.queryStringParameters?.environment,
      );
      const data = await OrganizationFiscalRepository.list(
        orgId,
        principal.sub,
        event.queryStringParameters ?? {},
      );
      return { statusCode: 200, body: JSON.stringify({ data }) };
    }
    const operations: Record<
      string,
      "CONFIGURE" | "STORE_CREDENTIAL" | "REVOKE_CREDENTIAL"
    > = {
      "PUT /me/organization/fiscality/connections/{connectionId}": "CONFIGURE",
      "PUT /me/organization/fiscality/connections/{connectionId}/credential":
        "STORE_CREDENTIAL",
      "DELETE /me/organization/fiscality/connections/{connectionId}/credential":
        "REVOKE_CREDENTIAL",
    };
    const kind = operations[event.routeKey];
    if (!kind) throw new AppError(404, "ERROR_NOT_FOUND");
    let body: unknown;
    try {
      body = JSON.parse(event.body ?? "{}");
    } catch {
      throw new AppError(400, "ERROR_INVALID_INPUT");
    }
    const fields = z.record(z.string(), z.unknown()).parse(body);
    requireStageEnvironment(principal.stage, fields.environment);
    const data = await OrganizationFiscalRepository.change(
      orgId,
      principal,
      kind,
      { ...fields, connectionId: event.pathParameters?.connectionId },
    );
    return {
      statusCode: 200,
      body: JSON.stringify({
        data,
        message: i18n.getMessage("PLATFORM_FISCAL_SAVED"),
      }),
    };
  } catch (error) {
    const code =
      error instanceof AppError
        ? error.messageCode
        : error instanceof z.ZodError
          ? "ERROR_INVALID_INPUT"
          : "PLATFORM_FISCAL_UNAVAILABLE";
    const statusCode =
      error instanceof AppError
        ? error.statusCode
        : error instanceof z.ZodError
          ? 400
          : 503;
    return {
      statusCode,
      body: JSON.stringify({ message: i18n.getMessage(code), error: { code } }),
    };
  }
}
