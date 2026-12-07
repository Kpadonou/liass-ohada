import { createCabinetHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { CabinetOperationsService } from "@/lambda/shared/services/cabinet-operations-service";
import { CreateAccountingWorkRequestSchema } from "@liass-ohada/shared/shared";

export const handler = createCabinetHandler(
  CreateAccountingWorkRequestSchema,
  async (data, context) =>
    CabinetOperationsService.createWork(
      {
        orgId: context.orgId,
        userId: context.userId,
        cabinetId: context.cabinetId,
        workspaceType: context.workspaceType,
      },
      data,
    ),
);
