import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { z } from "zod";
import { SalesFiscalRecoveryRequestSchema, SalesFiscalStatusSchema } from "@liass-ohada/shared/sales";
import { createHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { AppError } from "@/lambda/shared/app-error";

const inputSchema = SalesFiscalRecoveryRequestSchema.extend({ invoiceId: z.string().min(1).max(200) }).strict();
const client = new LambdaClient({ maxAttempts: 1 });

export const handler = createHandler(inputSchema, async ({ invoiceId, commandId, executionStopped }, context) => {
  const functionName = process.env.FISCAL_TEST_EXECUTOR_FUNCTION_NAME;
  if (!functionName) throw new AppError(503, "FISCAL_EXECUTION_UNAVAILABLE");
  let invocation;
  try {
    invocation = await client.send(new InvokeCommand({ FunctionName: functionName, InvocationType: "RequestResponse",
      Payload: Buffer.from(JSON.stringify({ type: "SALES_FISCAL_RECOVER_V1", orgId: context.orgId,
        userId: context.userId, invoiceId, commandId, executionStopped })) }));
  } catch { throw new AppError(503, "FISCAL_EXECUTION_UNAVAILABLE"); }
  if (invocation.FunctionError || !invocation.Payload) throw new AppError(503, "FISCAL_EXECUTION_UNAVAILABLE");
  let result: unknown;
  try { result = JSON.parse(Buffer.from(invocation.Payload).toString("utf8")); }
  catch { throw new AppError(503, "FISCAL_EXECUTION_UNAVAILABLE"); }
  return { message: context.i18n.getMessage("SUCCESS_SALES_FISCAL_RECOVERY"), data: SalesFiscalStatusSchema.parse(result) };
}, { action: "POST /sales/invoices/{invoiceId}/fiscal/recover", permission: "SALES_WRITE", productCode: "SALES" });
