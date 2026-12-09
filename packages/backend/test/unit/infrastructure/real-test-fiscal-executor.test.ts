import { App, Stack } from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { HttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpJwtAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { Table, AttributeType, StreamViewType } from "aws-cdk-lib/aws-dynamodb";
import { RealTestFiscalExecutor } from "../../../lib/constructs/domains/real-test-fiscal-executor";
jest.mock("aws-cdk-lib/aws-lambda-nodejs", () => {
  const lambda = jest.requireActual<typeof import("aws-cdk-lib/aws-lambda")>("aws-cdk-lib/aws-lambda");
  return { NodejsFunction: class extends lambda.Function { constructor(scope: import("constructs").Construct, id: string, props: import("aws-cdk-lib/aws-lambda").FunctionProps) {
    super(scope, id, { ...props, code: lambda.Code.fromInline("exports.handler = async () => ({statusCode:403})"), handler: "index.handler" });
  } } };
});
function synth(enabled = false) {
  const app = new App({ context: enabled ? { restoFiscalTestEnabled: true, restoFiscalTestOrgId: "org", restoFiscalTestConfigurationSecretArn: "arn:aws:secretsmanager:eu-west-3:123456789012:secret:private-config" } : {} });
  const stack = new Stack(app, "Security", { env: { account: "123456789012", region: "eu-west-3" } });
  const api = new HttpApi(stack, "Api");
  const authorizer = new HttpJwtAuthorizer("JWT", "https://issuer.example", { jwtAudience: ["client"] });
  const table = new Table(stack, "Platform", { partitionKey: { name: "PK", type: AttributeType.STRING }, sortKey: { name: "SK", type: AttributeType.STRING } });
  const restaurantsTable = new Table(stack, "Restaurants", { partitionKey: { name: "PK", type: AttributeType.STRING }, sortKey: { name: "SK", type: AttributeType.STRING }, stream: StreamViewType.KEYS_ONLY });
  new RealTestFiscalExecutor(stack, "Fiscal", { stage: "dev", api, authorizer, table, restaurantsTable });
  return Template.fromStack(stack);
}
function synthSalesEnabled() {
  const app = new App({ context: { salesFiscalTestEnabled: true, salesFiscalTestOrgId: "sales-org",
    salesFiscalA05ApprovalReference: "A05-record", salesFiscalB01AcceptanceReference: "B01-record",
    salesFiscalD09ApprovalReference: "D09-record", salesFiscalA15ApprovalReference: "A15-record",
    salesFiscalD15ApprovalReference: "D15-record" } });
  const stack = new Stack(app, "SalesSecurity", { env: { account: "123456789012", region: "eu-west-3" } });
  const api = new HttpApi(stack, "Api");
  const authorizer = new HttpJwtAuthorizer("JWT", "https://issuer.example", { jwtAudience: ["client"] });
  const table = new Table(stack, "Platform", { partitionKey: { name: "PK", type: AttributeType.STRING }, sortKey: { name: "SK", type: AttributeType.STRING } });
  const restaurantsTable = new Table(stack, "Restaurants", { partitionKey: { name: "PK", type: AttributeType.STRING }, sortKey: { name: "SK", type: AttributeType.STRING }, stream: StreamViewType.KEYS_ONLY });
  new RealTestFiscalExecutor(stack, "Fiscal", { stage: "dev", api, authorizer, table, restaurantsTable });
  return Template.fromStack(stack);
}
function synthAdjudication() {
  const app = new App({ context: {
    restoFiscalAdjudicationEnabled: true,
    restoFiscalTestOrgId: "org",
    restoFiscalAdjudicationOutletId: "11111111-1111-4111-8111-111111111111",
    restoFiscalAdjudicationSessionId: "22222222-2222-4222-8222-222222222222",
    restoFiscalAdjudicationInvoiceId: "33333333-3333-4333-8333-333333333333",
    restoFiscalAdjudicationReviewerUserId: "44444444-4444-4444-8444-444444444444",
    restoFiscalAdjudicationSellerNim: "TS01002103",
    restoFiscalAdjudicationCaptureReference: "a".repeat(64),
    restoFiscalAdjudicationAuthorizationReference: "PO-DGI-TEST-ADJUDICATION",
  } });
  const stack = new Stack(app, "Security", { env: { account: "123456789012", region: "eu-west-3" } });
  const api = new HttpApi(stack, "Api");
  const authorizer = new HttpJwtAuthorizer("JWT", "https://issuer.example", { jwtAudience: ["client"] });
  const table = new Table(stack, "Platform", { partitionKey: { name: "PK", type: AttributeType.STRING }, sortKey: { name: "SK", type: AttributeType.STRING } });
  const restaurantsTable = new Table(stack, "Restaurants", { partitionKey: { name: "PK", type: AttributeType.STRING }, sortKey: { name: "SK", type: AttributeType.STRING }, stream: StreamViewType.KEYS_ONLY });
  new RealTestFiscalExecutor(stack, "Fiscal", { stage: "dev", api, authorizer, table, restaurantsTable });
  return Template.fromStack(stack);
}
test("private SSE-S3 bucket retains general diagnostics for 30 days and reconciliation evidence for 7", () => {
  const template = synth();
  template.hasResourceProperties("AWS::S3::Bucket", {
    BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }] },
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    LifecycleConfiguration: { Rules: [
      { Status: "Enabled", ExpirationInDays: 30, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } },
      { Status: "Enabled", Prefix: "reconciliation/v1/", ExpirationInDays: 7 },
    ] },
  });
  template.hasResourceProperties("AWS::Lambda::Function", { Environment: { Variables: Match.objectLike({
    FISCAL_REAL_TEST_ENABLED: "0",
    FISCAL_ADJUDICATION_ENABLED: "0",
  }) } });
  const json = template.toJSON();
  const policies = Object.values(json.Resources).filter((r: unknown) => (r as { Type: string }).Type === "AWS::IAM::Policy") as { Properties: { PolicyDocument: { Statement: { Action: string | string[]; Effect: string; Condition?: unknown }[] } } }[];
  const statements = policies.flatMap(r => r.Properties.PolicyDocument.Statement);
  expect(statements.filter(s => s.Action === "s3:PutObject")).toHaveLength(1);
  expect(JSON.stringify(statements)).not.toMatch(/s3:GetObject|s3:ListBucket|s3:\*/);
  expect(JSON.stringify(statements)).toContain("s3:if-none-match");
  expect(JSON.stringify(statements)).toContain(":log-group:/aws/lambda/liass-ohada-dev-fiscal-compliance-real-test:*");
  const routes = Object.values(json.Resources).filter((r: unknown) => (r as { Type: string }).Type === "AWS::ApiGatewayV2::Route") as { Properties: { AuthorizationType: string } }[];
  expect(routes).toHaveLength(0); expect(routes.every(r => r.Properties.AuthorizationType === "JWT")).toBe(true);
  expect(JSON.stringify(template.findResources("AWS::S3::BucketPolicy"))).toContain("aws:SecureTransport");
});
test("explicit enablement keeps the gate closed by default and grants only generic SSM credential reads", () => {
  const template = synth(true);
  const json = JSON.stringify(template.toJSON());
  expect(json).toContain('"FISCAL_REAL_TEST_ENABLED":"1"'); expect(json).toContain('"FISCAL_TEST_ORG_ID":""');
  expect(json).toContain("ssm:GetParameter"); expect(json).toContain("dynamodb:LeadingKeys");
  expect(json).not.toContain("secretsmanager:GetSecretValue");
});
test("Sales activation binds one tenant and every outstanding approval gate", () => {
  const template = synthSalesEnabled();
  const executor = template.findResources("AWS::Lambda::Function");
  expect(JSON.stringify(executor)).toContain('"SALES_FISCAL_TEST_ENABLED":"1"');
  expect(JSON.stringify(executor)).toContain('"SALES_FISCAL_TEST_ORG_ID":"sales-org"');
  expect(JSON.stringify(executor)).toContain('"SALES_FISCAL_D09_APPROVAL_REFERENCE":"D09-record"');
  expect(JSON.stringify(executor)).toContain('"SALES_FISCAL_A15_APPROVAL_REFERENCE":"A15-record"');
  expect(JSON.stringify(executor)).toContain('"SALES_FISCAL_D15_APPROVAL_REFERENCE":"D15-record"');
});
test("legacy executor does not recreate its retired stream checkpoint", () => {
  synth().resourceCountIs("AWS::Lambda::EventSourceMapping", 0);
});
test("fiscal claim IAM matches Restaurants keys and guards Accounting attempts", () => {
  const resources = synth().toJSON().Resources;
  const statements = Object.values(resources).filter((r: any) => r.Type === "AWS::IAM::Policy")
    .flatMap((r: any) => r.Properties.PolicyDocument.Statement);
  const restaurantUpdate = statements.find((s: any) => s.Action === "dynamodb:UpdateItem");
  expect(restaurantUpdate.Condition).toEqual({ "ForAllValues:StringLike": {
    "dynamodb:LeadingKeys": ["ORG#*#OUT#*"],
  } });
  expect(JSON.stringify(restaurantUpdate.Resource)).toContain("Restaurants");
  expect(JSON.stringify(statements)).not.toContain("ORG#*#OUTLET#*");
  const attemptGuard = statements.find((s: any) => s.Action === "dynamodb:ConditionCheckItem");
  expect(attemptGuard.Condition).toEqual({ "ForAllValues:StringLike": {
    "dynamodb:LeadingKeys": ["ORG#*"],
  } });
  expect(JSON.stringify(attemptGuard.Resource)).toContain("Platform");
  expect(JSON.stringify(attemptGuard.Resource)).not.toContain("Restaurants");
});
test("adjudication has a distinct disabled-real-execution gate and one-object reader", () => {
  const template = synthAdjudication();
  const json = JSON.stringify(template.toJSON());
  expect(json).toContain('"FISCAL_REAL_TEST_ENABLED":"0"');
  expect(json).toContain('"FISCAL_ADJUDICATION_ENABLED":"1"');
  expect(json).toContain("s3:GetObject");
  expect(json).toContain("a".repeat(64));
  expect(json).not.toContain("s3:ListBucket");
  expect(json).not.toContain("secretsmanager:GetSecretValue");
});
