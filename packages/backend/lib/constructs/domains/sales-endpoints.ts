import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import { ArnFormat, Duration, Stack } from "aws-cdk-lib";
import { Construct } from "constructs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as path from "path";
import { DomainConstructFactory, DomainProps } from "./domain-constructs-factory";
import { fiscalTestExecutorFunctionName } from "./real-test-fiscal-executor";
import { isApprovedSalesFiscalEvidenceBundle } from "../../../lambda/domains/fiscal-compliance/core/sales-fiscal-approval";

interface SalesDomainProps extends DomainProps {
  documentBucket: s3.IBucket;
  fiscalTestExecutor?: lambda.IFunction;
}

export class SalesEndpoints extends DomainConstructFactory {
  constructor(scope: Construct, id: string, props: SalesDomainProps) {
    super(scope, id);

    const projectRoot = path.resolve(__dirname, "..", "..", "..");
    const map = (
      method: apigw.HttpMethod,
      routePath: string,
      area: "catalog" | "customers" | "invoices" | "settings",
      handlerName: string,
      documentAccess?: "READ" | "READ_WRITE",
      runtimeOptions?: { memorySize?: number; timeout?: Duration },
      environment?: Record<string, string>,
    ) =>
      this.addRoute({
        api: props.api,
        authorizer: props.authorizer,
        domainName: "sales",
        handlerEntry: path.join(
          projectRoot,
          "lambda",
          "domains",
          "sales",
          area,
          `${handlerName}.ts`,
        ),
        idPrefix: "Sales-",
        lambdaRole: documentAccess ? undefined : props.lambdaRole,
        method,
        routePath,
        routeInDomainStack: true,
        stage: props.stage,
        table: props.table,
        ...(documentAccess
          ? {
              tableActions: documentAccess === "READ"
                ? ["dynamodb:GetItem"]
                : ["dynamodb:GetItem", "dynamodb:PutItem"],
            }
          : {}),
        ...(documentAccess
          ? { environment: { SALES_DOCUMENT_BUCKET_NAME: props.documentBucket.bucketName } }
          : {}),
        ...runtimeOptions,
        ...(environment ? { environment } : {}),
      });

    const documentRoute = (
      method: apigw.HttpMethod,
      routePath: string,
      handlerName: string,
      access: "READ" | "READ_WRITE",
    ) => {
      const fn = map(method, routePath, "invoices", handlerName, access);
      fn.addToRolePolicy(new iam.PolicyStatement({
        actions: [
          "s3:GetObject",
          ...(access === "READ_WRITE" ? ["s3:PutObject"] : []),
        ],
        resources: [props.documentBucket.arnForObjects("sales/*")],
      }));
    };

    const salesFiscalEnabled = this.node.tryGetContext("salesFiscalTestEnabled") === true ||
      this.node.tryGetContext("salesFiscalTestEnabled") === "true";
    const salesFiscalOrg = this.node.tryGetContext("salesFiscalTestOrgId") as string | undefined;
    const salesFiscalEvidenceBundle = this.node.tryGetContext("salesFiscalApprovalBundleSha256") as string | undefined;
    const salesFiscalReleaseVerified = salesFiscalEnabled && !!salesFiscalOrg &&
      isApprovedSalesFiscalEvidenceBundle(salesFiscalEvidenceBundle);
    const fiscalStatusEnvironment = props.fiscalTestExecutor ? {
      SALES_FISCAL_TEST_AVAILABLE: salesFiscalReleaseVerified ? "1" : "0",
      SALES_FISCAL_TEST_ORG_ID: salesFiscalReleaseVerified ? salesFiscalOrg! : "",
      SALES_FISCAL_APPROVAL_BUNDLE_SHA256: salesFiscalReleaseVerified ? salesFiscalEvidenceBundle! : "",
      SALES_FISCAL_TEST_ENABLED: salesFiscalReleaseVerified ? "1" : "0",
      FISCAL_REAL_TEST_ENABLED: salesFiscalReleaseVerified ? "1" : "0",
      FISCAL_EXECUTION_MODE: salesFiscalReleaseVerified ? "REAL_TEST" : "MOCK",
      STAGE: props.stage,
    } : undefined;

    map(apigw.HttpMethod.POST, "/sales/customers", "customers", "create-sales-customer");
    map(apigw.HttpMethod.GET, "/sales/customers", "customers", "list-sales-customers");
    map(apigw.HttpMethod.GET, "/sales/customers/{customerId}", "customers", "get-sales-customer");
    map(apigw.HttpMethod.PATCH, "/sales/customers/{customerId}", "customers", "update-sales-customer");
    map(apigw.HttpMethod.POST, "/sales/customers/{customerId}/activate", "customers", "activate-sales-customer");
    map(apigw.HttpMethod.POST, "/sales/customers/{customerId}/deactivate", "customers", "deactivate-sales-customer");

    map(apigw.HttpMethod.POST, "/sales/items", "catalog", "create-sales-catalog-item");
    map(apigw.HttpMethod.GET, "/sales/items", "catalog", "list-sales-catalog-items");
    map(apigw.HttpMethod.GET, "/sales/items/{itemId}", "catalog", "get-sales-catalog-item");
    map(apigw.HttpMethod.PATCH, "/sales/items/{itemId}", "catalog", "update-sales-catalog-item");
    map(apigw.HttpMethod.POST, "/sales/items/{itemId}/activate", "catalog", "activate-sales-catalog-item");
    map(apigw.HttpMethod.POST, "/sales/items/{itemId}/deactivate", "catalog", "deactivate-sales-catalog-item");

    map(apigw.HttpMethod.GET, "/sales/settings", "settings", "get-sales-settings");
    map(apigw.HttpMethod.PATCH, "/sales/settings", "settings", "update-sales-settings");

    map(
      apigw.HttpMethod.POST,
      "/sales/invoices",
      "invoices",
      "create-sales-invoice",
      undefined,
      { memorySize: 256, timeout: Duration.seconds(15) },
    );
    map(apigw.HttpMethod.GET, "/sales/invoices", "invoices", "list-sales-invoices");
    map(apigw.HttpMethod.GET, "/sales/invoices/{invoiceId}", "invoices", "get-sales-invoice",
      undefined, undefined, fiscalStatusEnvironment);
    map(apigw.HttpMethod.PATCH, "/sales/invoices/{invoiceId}", "invoices", "update-sales-invoice");
    const fiscalAutoExecutionAvailable = props.fiscalTestExecutor && props.stage === "dev" && salesFiscalReleaseVerified;
    const automaticExecutionEnvironment = fiscalAutoExecutionAvailable ? {
      SALES_FISCAL_AUTO_EXECUTION_ENABLED: "1",
      FISCAL_TEST_EXECUTOR_FUNCTION_NAME: props.fiscalTestExecutor!.functionName,
    } : undefined;
    const invokeFiscalExecutor = (fn: lambda.IFunction) => {
      if (props.stage === "prod") return;
      fn.addToRolePolicy(new iam.PolicyStatement({
        actions: ["lambda:InvokeFunction"],
        resources: [Stack.of(this).formatArn({ service: "lambda", resource: "function",
          resourceName: fiscalTestExecutorFunctionName(props.stage), arnFormat: ArnFormat.COLON_RESOURCE_NAME })],
      }));
    };
    const issueInvoice = map(apigw.HttpMethod.POST, "/sales/invoices/{invoiceId}/issue", "invoices", "issue-sales-invoice",
      undefined, { memorySize: 256, timeout: Duration.seconds(15) }, automaticExecutionEnvironment);
    const recordPayment = map(apigw.HttpMethod.POST, "/sales/invoices/{invoiceId}/payments", "invoices", "record-sales-invoice-payment",
      undefined, undefined, automaticExecutionEnvironment);
    if (automaticExecutionEnvironment) { invokeFiscalExecutor(issueInvoice); invokeFiscalExecutor(recordPayment); }
    map(apigw.HttpMethod.GET, "/sales/invoices/{invoiceId}/receivable", "invoices", "get-sales-invoice-receivable");
    map(apigw.HttpMethod.GET, "/sales/invoices/{invoiceId}/payments", "invoices", "list-sales-invoice-payments");
    map(apigw.HttpMethod.POST, "/sales/invoices/{invoiceId}/credit-notes", "invoices", "create-sales-credit-note");
    map(apigw.HttpMethod.GET, "/sales/invoices/{invoiceId}/credit-notes", "invoices", "list-sales-credit-notes");
    map(apigw.HttpMethod.GET, "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}", "invoices", "get-sales-credit-note");
    map(apigw.HttpMethod.PATCH, "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}", "invoices", "update-sales-credit-note");
    map(apigw.HttpMethod.POST, "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}/lines", "invoices", "add-sales-credit-note-line");
    map(apigw.HttpMethod.PATCH, "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}/lines/{lineId}", "invoices", "update-sales-credit-note-line");
    map(apigw.HttpMethod.DELETE, "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}/lines/{lineId}", "invoices", "remove-sales-credit-note-line");
    map(apigw.HttpMethod.POST, "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}/issue", "invoices", "issue-sales-credit-note");
    map(apigw.HttpMethod.POST, "/sales/invoices/{invoiceId}/lines", "invoices", "add-sales-invoice-line");
    map(apigw.HttpMethod.PATCH, "/sales/invoices/{invoiceId}/lines/{lineId}", "invoices", "update-sales-invoice-line");
    map(apigw.HttpMethod.DELETE, "/sales/invoices/{invoiceId}/lines/{lineId}", "invoices", "remove-sales-invoice-line");
    documentRoute(
      apigw.HttpMethod.POST,
      "/sales/invoices/{invoiceId}/documents/pdf",
      "generate-sales-invoice-pdf",
      "READ_WRITE",
    );
    documentRoute(
      apigw.HttpMethod.GET,
      "/sales/invoices/{invoiceId}/documents/pdf",
      "get-sales-invoice-pdf",
      "READ",
    );
    documentRoute(
      apigw.HttpMethod.POST,
      "/sales/invoices/{invoiceId}/documents/pdf/download-url",
      "create-sales-invoice-pdf-download-url",
      "READ",
    );
    documentRoute(
      apigw.HttpMethod.POST,
      "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}/documents/pdf",
      "generate-sales-credit-note-pdf",
      "READ_WRITE",
    );
    documentRoute(
      apigw.HttpMethod.GET,
      "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}/documents/pdf",
      "get-sales-credit-note-pdf",
      "READ",
    );
    documentRoute(
      apigw.HttpMethod.POST,
      "/sales/invoices/{invoiceId}/credit-notes/{creditNoteId}/documents/pdf/download-url",
      "create-sales-credit-note-pdf-download-url",
      "READ",
    );

    if (props.fiscalTestExecutor && props.stage !== "prod") {
      const executionEnvironment = { FISCAL_TEST_EXECUTOR_FUNCTION_NAME: props.fiscalTestExecutor.functionName };
      const execute = map(apigw.HttpMethod.POST,
        "/sales/invoices/{invoiceId}/fiscalize", "invoices", "fiscalize-sales-invoice",
        undefined, { memorySize: 256, timeout: Duration.seconds(60) }, executionEnvironment);
      execute.addToRolePolicy(new iam.PolicyStatement({ actions: ["lambda:InvokeFunction"],
        resources: [Stack.of(this).formatArn({ service: "lambda", resource: "function",
          resourceName: fiscalTestExecutorFunctionName(props.stage), arnFormat: ArnFormat.COLON_RESOURCE_NAME })] }));
      const recover = map(apigw.HttpMethod.POST,
        "/sales/invoices/{invoiceId}/fiscal/recover", "invoices", "recover-sales-fiscalization",
        undefined, { memorySize: 256, timeout: Duration.seconds(30) }, executionEnvironment);
      recover.addToRolePolicy(new iam.PolicyStatement({ actions: ["lambda:InvokeFunction"],
        resources: [Stack.of(this).formatArn({ service: "lambda", resource: "function",
          resourceName: fiscalTestExecutorFunctionName(props.stage), arnFormat: ArnFormat.COLON_RESOURCE_NAME })] }));
    }
  }
}
