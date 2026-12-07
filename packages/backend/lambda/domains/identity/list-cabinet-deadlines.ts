import { createCabinetHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { CabinetOperationsService } from "@/lambda/shared/services/cabinet-operations-service";
import { ListCabinetDeadlinesRequestSchema } from "@liass-ohada/shared/shared";

export const handler = createCabinetHandler(
  ListCabinetDeadlinesRequestSchema,
  async (data, context) =>
    CabinetOperationsService.listDeadlines(
      {
        orgId: context.orgId,
        userId: context.userId,
        cabinetId: context.cabinetId,
        workspaceType: context.workspaceType,
      },
      data,
    ),
);
