import { RealTestFiscalExecutor } from "../constructs/domains/real-test-fiscal-executor";
import { RestaurantsEndpoints } from "../constructs/domains/restaurants-endpoints";
import { FiscalComplianceEndpoints } from "../constructs/domains/fiscal-compliance-endpoints";
import { NestedStack, NestedStackProps } from "aws-cdk-lib";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { DeploymentStage } from "../config/deployment";
import { AccountingEndpoints } from "../constructs/domains/accounting-endpoints";
import { IdentityEndpoints } from "../constructs/domains/identity-endpoints";
import { ProjectEndpoints } from "../constructs/domains/project-endpoints";
import { SalesEndpoints } from "../constructs/domains/sales-endpoints";
import { TreasuryEndpoints } from "../constructs/domains/treasury-endpoints";

interface ApiDomainStackProps extends NestedStackProps {
  api: apigwv2.HttpApi;
  authorizer?: apigwv2.IHttpRouteAuthorizer;
  lambdaRole: iam.IRole;
  stage: DeploymentStage;
  table: dynamodb.ITable;
}

interface SalesApiStackProps extends ApiDomainStackProps {
  documentBucket: s3.IBucket;
  fiscalTestExecutor?: lambda.IFunction;
}

export class IdentityApiStack extends NestedStack {
  constructor(scope: Construct, id: string, props: ApiDomainStackProps & { cognitoIssuer: string }) {
    super(scope, id, props);
    new IdentityEndpoints(this, "IdentityModule", props);
  }
}

export class AccountingApiStack extends NestedStack {
  constructor(scope: Construct, id: string, props: ApiDomainStackProps) {
    super(scope, id, props);
    new AccountingEndpoints(this, "AccountingModule", props);
  }
}

export class ProjectApiStack extends NestedStack {
  constructor(scope: Construct, id: string, props: ApiDomainStackProps) {
    super(scope, id, props);
    new ProjectEndpoints(this, "ProjectModule", props);
  }
}

export class TreasuryApiStack extends NestedStack {
  constructor(scope: Construct, id: string, props: ApiDomainStackProps) {
    super(scope, id, props);
    new TreasuryEndpoints(this, "TreasuryModule", props);
  }
}

export class SalesApiStack extends NestedStack {
  constructor(scope: Construct, id: string, props: SalesApiStackProps) {
    super(scope, id, props);
    new SalesEndpoints(this, "SalesModule", {
      ...props,
      documentBucket: props.documentBucket,
      fiscalTestExecutor: props.fiscalTestExecutor,
    });
  }
}

/** Durable fiscal ownership: local configuration now, provider evidence and recovery later. */
export class FiscalComplianceApiStack extends NestedStack {
  public readonly testExecutor?: lambda.IFunction;
  constructor(scope: Construct, id: string, props: ApiDomainStackProps & { restaurantsTable?: dynamodb.ITable }) {
    super(scope, id, props);
    if (props.stage !== "prod" && props.restaurantsTable && props.authorizer)
      this.testExecutor = new RealTestFiscalExecutor(this, "RealTestExecutor", { ...props, stage: props.stage, restaurantsTable: props.restaurantsTable, authorizer: props.authorizer }).executionFunction;
    new FiscalComplianceEndpoints(this, "FiscalComplianceModule", props);
  }
}

/** RESTAURANTS owns setup/menu APIs and expected operational domain growth. */
export class RestaurantsApiStack extends NestedStack {
  constructor(
    scope: Construct,
    id: string,
    props: Omit<ApiDomainStackProps, "lambdaRole"> & {
      restaurantsTable: dynamodb.ITable;
      fiscalTestExecutor?: lambda.IFunction;
    },
  ) {
    super(scope, id, props);
    new RestaurantsEndpoints(this, "RestaurantsModule", props);
  }
}
