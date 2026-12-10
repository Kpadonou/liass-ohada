import { z } from "zod";
import { createAuthenticatedHandler } from "@/lambda/shared/middleware/handler-wrapper";
import { BENIN_DGI_TAX_GROUPS } from "../references/benin-tax-groups";

export const handler = createAuthenticatedHandler(
  z.object({}).strict(),
  async () => ({ data: BENIN_DGI_TAX_GROUPS }),
);
