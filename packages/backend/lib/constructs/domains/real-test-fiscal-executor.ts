import { ArnFormat, Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as api from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { Construct } from "constructs";
import * as path from "node:path";
import { DynamoEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { RESTAURANT_FISCAL_ROUTES } from "../../../lambda/domains/restaurants/fiscal-routes";
export const fiscalTestExecutorFunctionName = (stage: "dev" | "test") =>
  `liass-ohada-${stage}-fiscal-compliance-real-test`;
export class RealTestFiscalExecutor extends Construct {
  public readonly executionFunction: lambda.IFunction;
  constructor(scope: Construct, id: string, props: { stage: "dev" | "test"; api: api.HttpApi;
    authorizer: api.IHttpRouteAuthorizer; table: dynamodb.ITable; restaurantsTable: dynamodb.ITable }) {
    super(scope, id);
    const enabled = this.node.tryGetContext("restoFiscalTestEnabled") === true ||
      this.node.tryGetContext("restoFiscalTestEnabled") === "true";
    const salesEnabled = this.node.tryGetContext("salesFiscalTestEnabled") === true ||
      this.node.tryGetContext("salesFiscalTestEnabled") === "true";
    const salesOrg = this.node.tryGetContext("salesFiscalTestOrgId") as string | undefined;
    const salesA05 = this.node.tryGetContext("salesFiscalA05ApprovalReference") as string | undefined;
    const salesB01 = this.node.tryGetContext("salesFiscalB01AcceptanceReference") as string | undefined;
    const salesD09 = this.node.tryGetContext("salesFiscalD09ApprovalReference") as string | undefined;
    const salesA15 = this.node.tryGetContext("salesFiscalA15ApprovalReference") as string | undefined;
    const salesD15 = this.node.tryGetContext("salesFiscalD15ApprovalReference") as string | undefined;
    const org = this.node.tryGetContext("restoFiscalTestOrgId") as string | undefined;
    const adjudicationEnabled = this.node.tryGetContext("restoFiscalAdjudicationEnabled") === true ||
      this.node.tryGetContext("restoFiscalAdjudicationEnabled") === "true";
    const adjudication = {
      outletId: this.node.tryGetContext("restoFiscalAdjudicationOutletId") as string | undefined,
      sessionId: this.node.tryGetContext("restoFiscalAdjudicationSessionId") as string | undefined,
      invoiceId: this.node.tryGetContext("restoFiscalAdjudicationInvoiceId") as string | undefined,
      reviewerUserId: this.node.tryGetContext("restoFiscalAdjudicationReviewerUserId") as string | undefined,
      sellerNim: this.node.tryGetContext("restoFiscalAdjudicationSellerNim") as string | undefined,
      captureReference: this.node.tryGetContext("restoFiscalAdjudicationCaptureReference") as string | undefined,
      authorizationReference: this.node.tryGetContext("restoFiscalAdjudicationAuthorizationReference") as string | undefined,
    };
    // Execution is generic: a source-bound, expiring authorization selects the
    // tenant connection at runtime.  No tenant or credential is pinned in CDK.
    if (enabled && adjudicationEnabled) throw new Error("Real execution and capture adjudication are mutually exclusive");
    if (salesEnabled && (!salesOrg || !/^[A-Za-z0-9_-]{1,200}$/.test(salesOrg) ||
      !salesA05?.trim() || !salesB01?.trim() || !salesD09?.trim() || !salesA15?.trim() || !salesD15?.trim() ||
      [salesA05, salesB01, salesD09, salesA15, salesD15].some((value) => value.length > 200 || /[\r\n\u0000]/.test(value))))
      throw new Error("Sales TEST activation requires one organization and recorded A05/B01/D09/A15/D15 approval references");
    if (org && !/^[A-Za-z0-9_-]{1,200}$/.test(org)) throw new Error("Invalid TEST organization");
    if (adjudicationEnabled && (!org || Object.values(adjudication).some((value) => !value)))
      throw new Error("Pinned adjudication organization, reviewer, source and capture required");
    if (adjudicationEnabled && !/^[a-f0-9]{64}$/.test(adjudication.captureReference!))
      throw new Error("Invalid adjudication capture reference");
    const bucket = new s3.Bucket(this, "DiagnosticResponses", {
      bucketName: `liass-ohada-${props.stage}-fiscal-test-diagnostics-${Stack.of(this).account}-${Stack.of(this).region}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL, encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true, versioned: false, removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [
        { expiration: Duration.days(30), abortIncompleteMultipartUploadAfter: Duration.days(1) },
        { prefix: "reconciliation/v1/", expiration: Duration.days(7) },
      ],
    });
    const role = new iam.Role(this, "ExecutionRole", { roleName: `liass-ohada-${props.stage}-fiscal-test-execution`, assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com") });
    const functionName = fiscalTestExecutorFunctionName(props.stage);
    const fn = new NodejsFunction(this, "Executor", {
      functionName,
      entry: path.join(__dirname, "../../../lambda/domains/restaurants/real-test-fiscal-handler.ts"),
      runtime: lambda.Runtime.NODEJS_24_X, role, timeout: Duration.seconds(45), memorySize: 256,
      retryAttempts: 0, bundling: { bundleAwsSDK: true },
      environment: { STAGE: props.stage, FISCAL_EXECUTION_MODE: "REAL_TEST", FISCAL_REAL_TEST_ENABLED: enabled || salesEnabled ? "1" : "0",
        FISCAL_ADJUDICATION_ENABLED: adjudicationEnabled ? "1" : "0",
        SALES_FISCAL_TEST_ENABLED: salesEnabled ? "1" : "0",
        SALES_FISCAL_TEST_ORG_ID: salesEnabled ? salesOrg! : "",
        SALES_FISCAL_A05_APPROVAL_REFERENCE: salesEnabled ? salesA05! : "",
        SALES_FISCAL_B01_ACCEPTANCE_REFERENCE: salesEnabled ? salesB01! : "",
        SALES_FISCAL_D09_APPROVAL_REFERENCE: salesEnabled ? salesD09! : "",
        SALES_FISCAL_A15_APPROVAL_REFERENCE: salesEnabled ? salesA15! : "",
        SALES_FISCAL_D15_APPROVAL_REFERENCE: salesEnabled ? salesD15! : "",
        SALES_FISCAL_V1_REAL_READ_ENABLED: salesEnabled ? "1" : "0",
        FISCAL_TEST_ORG_ID: "", FISCAL_TEST_CONFIGURATION_SECRET_ARN: "",
        FISCAL_DIAGNOSTIC_BUCKET: bucket.bucketName, TABLE_NAME: props.table.tableName,
        RESTAURANTS_TABLE_NAME: props.restaurantsTable.tableName,
        FISCAL_ADJUDICATION_ORG_ID: adjudicationEnabled ? org! : "",
        FISCAL_ADJUDICATION_OUTLET_ID: adjudicationEnabled ? adjudication.outletId! : "",
        FISCAL_ADJUDICATION_SESSION_ID: adjudicationEnabled ? adjudication.sessionId! : "",
        FISCAL_ADJUDICATION_INVOICE_ID: adjudicationEnabled ? adjudication.invoiceId! : "",
        FISCAL_ADJUDICATION_REVIEWER_USER_ID: adjudicationEnabled ? adjudication.reviewerUserId! : "",
        FISCAL_ADJUDICATION_SELLER_NIM: adjudicationEnabled ? adjudication.sellerNim! : "",
        FISCAL_ADJUDICATION_CAPTURE_REFERENCE: adjudicationEnabled ? adjudication.captureReference! : "",
        FISCAL_ADJUDICATION_AUTHORIZATION_REFERENCE: adjudicationEnabled ? adjudication.authorizationReference! : "",
      },
    });
    role.addToPolicy(new iam.PolicyStatement({ actions: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      resources: [Stack.of(this).formatArn({ service: "logs", resource: "log-group", resourceName: `/aws/lambda/${functionName}:*`, arnFormat: ArnFormat.COLON_RESOURCE_NAME })] }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ["dynamodb:GetItem", "dynamodb:BatchGetItem"],
      resources: [props.table.tableArn, props.restaurantsTable.tableArn] }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ["dynamodb:Query"], resources: [props.restaurantsTable.tableArn] }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ["dynamodb:UpdateItem"], resources: [props.restaurantsTable.tableArn],
      conditions: { "ForAllValues:StringLike": { "dynamodb:LeadingKeys": ["ORG#*#OUT#*"] } } }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ["dynamodb:ConditionCheckItem"], resources: [props.table.tableArn],
      conditions: { "ForAllValues:StringLike": { "dynamodb:LeadingKeys": ["ORG#*"] } } }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ["dynamodb:PutItem", "dynamodb:UpdateItem"], resources: [props.table.tableArn],
      conditions: { "ForAllValues:StringLike": { "dynamodb:LeadingKeys": ["ORG#*"] } } }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ["s3:PutObject"], resources: [bucket.arnForObjects("*")],
      conditions: { StringEquals: { "s3:x-amz-server-side-encryption": "AES256", "s3:if-none-match": "*" } } }));
    if (adjudicationEnabled)
      role.addToPolicy(new iam.PolicyStatement({
        actions: ["s3:GetObject"],
        resources: [bucket.arnForObjects(adjudication.captureReference!)],
      }));
    role.addToPolicy(new iam.PolicyStatement({ actions: ["ssm:GetParameter"],
      resources: [Stack.of(this).formatArn({ service: "ssm", resource: "parameter", resourceName: `${props.stage}/platform/fiscal/*` })] }));
    props.restaurantsTable.grantStreamRead(fn);
    // Stream consumption is owned by the additive bound-fiscal-stream CDK entry point.
    // No shared role grant, object reader, URL output, or anonymous access.
    this.executionFunction = fn;
  }
}
