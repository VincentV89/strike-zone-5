// A hand-built template that satisfies every checker: the positive control for the negative
// tests (security-design section 6). It imitates the shape aws-cdk-lib is recalled to emit, with
// short logical ids. Each negative test takes a fresh copy from goodTemplate() and breaks one
// thing, so a checker that never fires cannot pass (DP-3). Not a test file, so Vitest does not
// collect it and it is outside the coverage scope.

import { MANAGED_CACHING_OPTIMIZED_ID, cspString } from '../lib/policy.js';
import type { CheckContext } from '../lib/check-types.js';

type Json = Record<string, unknown>;

const ref = (id: string): Json => ({ Ref: id });
const getAtt = (id: string, attribute: string): Json => ({ 'Fn::GetAtt': [id, attribute] });
const join = (...parts: unknown[]): Json => ({ 'Fn::Join': ['', parts] });

const BASIC_EXECUTION = join('arn:', ref('AWS::Partition'), ':iam::aws:policy/service-role/AWSLambdaBasicExecutionRole');

/** Action sets with a trailing wildcard that the good template uses. A reviewer lists these at MS-SITE-PINS. */
export const GOOD_PARTIAL_SETS: readonly (readonly string[])[] = [
  ['s3:PutBucketPolicy', 's3:GetBucket*', 's3:List*', 's3:DeleteObject*'],
  ['s3:GetObject*', 's3:GetBucket*', 's3:List*'],
  ['s3:GetObject*', 's3:GetBucket*', 's3:List*', 's3:DeleteObject*', 's3:PutObject', 's3:Abort*'],
];

/** Context for the good template: the partial wildcard sets above are listed, nothing else changes. */
export function goodContext(overrides: Partial<CheckContext> = {}): CheckContext {
  return { mode: 'cdk-helpers', partialWildcardSets: GOOD_PARTIAL_SETS, ...overrides };
}

function role(): Json {
  return {
    Type: 'AWS::IAM::Role',
    Properties: {
      AssumeRolePolicyDocument: {
        Version: '2012-10-17',
        Statement: [{ Action: 'sts:AssumeRole', Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' } }],
      },
      ManagedPolicyArns: [BASIC_EXECUTION],
    },
  };
}

function logGroup(): Json {
  return {
    Type: 'AWS::Logs::LogGroup',
    Properties: { RetentionInDays: 7 },
    DeletionPolicy: 'Delete',
    UpdateReplacePolicy: 'Delete',
  };
}

function fn(roleId: string, groupId: string, runtime: string): Json {
  return {
    Type: 'AWS::Lambda::Function',
    Properties: {
      Handler: 'index.handler',
      Role: getAtt(roleId, 'Arn'),
      Runtime: runtime,
      LoggingConfig: { LogGroup: ref(groupId) },
    },
    DependsOn: [roleId, groupId],
  };
}

export function goodTemplate(): Json {
  const bucketArn = getAtt('SiteBucket', 'Arn');
  const bucketObjects = join(bucketArn, '/*');
  const sourceArn = join('arn:', ref('AWS::Partition'), ':cloudfront::', ref('AWS::AccountId'), ':distribution/', ref('SiteDistribution'));
  return {
    Parameters: { BootstrapVersion: { Type: 'AWS::SSM::Parameter::Value<String>', Default: '/cdk-bootstrap/hnb659fds/version' } },
    Resources: {
      SiteBucket: {
        Type: 'AWS::S3::Bucket',
        Properties: {
          BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] },
          OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
          PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
        },
        DeletionPolicy: 'Delete',
        UpdateReplacePolicy: 'Delete',
      },
      SiteBucketPolicy: {
        Type: 'AWS::S3::BucketPolicy',
        Properties: {
          Bucket: ref('SiteBucket'),
          PolicyDocument: {
            Version: '2012-10-17',
            Statement: [
              {
                Action: 's3:*',
                Condition: { Bool: { 'aws:SecureTransport': 'false' } },
                Effect: 'Deny',
                Principal: { AWS: '*' },
                Resource: [bucketArn, bucketObjects],
              },
              {
                Action: ['s3:PutBucketPolicy', 's3:GetBucket*', 's3:List*', 's3:DeleteObject*'],
                Effect: 'Allow',
                Principal: { AWS: getAtt('DeleteRole', 'Arn') },
                Resource: [bucketArn, bucketObjects],
              },
              {
                Action: 's3:GetObject',
                Condition: { StringEquals: { 'AWS:SourceArn': sourceArn } },
                Effect: 'Allow',
                Principal: { Service: 'cloudfront.amazonaws.com' },
                Resource: bucketObjects,
              },
            ],
          },
        },
      },
      SiteOac: {
        Type: 'AWS::CloudFront::OriginAccessControl',
        Properties: {
          OriginAccessControlConfig: {
            Name: 'site-oac',
            OriginAccessControlOriginType: 's3',
            SigningBehavior: 'always',
            SigningProtocol: 'sigv4',
          },
        },
      },
      SiteHeaders: {
        Type: 'AWS::CloudFront::ResponseHeadersPolicy',
        Properties: {
          ResponseHeadersPolicyConfig: {
            Name: 'site-headers',
            SecurityHeadersConfig: {
              ContentSecurityPolicy: { ContentSecurityPolicy: cspString(), Override: true },
              ContentTypeOptions: { Override: true },
              FrameOptions: { FrameOption: 'DENY', Override: true },
              ReferrerPolicy: { Override: true, ReferrerPolicy: 'no-referrer' },
              StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, IncludeSubdomains: false, Override: true, Preload: false },
            },
          },
        },
      },
      SiteDistribution: {
        Type: 'AWS::CloudFront::Distribution',
        Properties: {
          DistributionConfig: {
            CustomErrorResponses: [
              { ErrorCachingMinTTL: 10, ErrorCode: 403, ResponseCode: 200, ResponsePagePath: '/index.html' },
              { ErrorCachingMinTTL: 10, ErrorCode: 404, ResponseCode: 200, ResponsePagePath: '/index.html' },
            ],
            DefaultCacheBehavior: {
              AllowedMethods: ['GET', 'HEAD'],
              CachePolicyId: MANAGED_CACHING_OPTIMIZED_ID,
              CachedMethods: ['GET', 'HEAD'],
              Compress: true,
              ResponseHeadersPolicyId: ref('SiteHeaders'),
              TargetOriginId: 'origin1',
              ViewerProtocolPolicy: 'redirect-to-https',
            },
            DefaultRootObject: 'index.html',
            Enabled: true,
            HttpVersion: 'http2',
            Origins: [
              {
                DomainName: getAtt('SiteBucket', 'RegionalDomainName'),
                Id: 'origin1',
                OriginAccessControlId: getAtt('SiteOac', 'Id'),
                S3OriginConfig: { OriginAccessIdentity: '' },
              },
            ],
            PriceClass: 'PriceClass_100',
          },
        },
      },
      DeleteRole: role(),
      CustomS3AutoDeleteObjectsCustomResourceProviderHandler9D90184F: fn('DeleteRole', 'DeleteHandlerLogGroup', 'nodejs22.x'),
      DeleteHandlerLogGroup: logGroup(),
      SiteBucketAutoDeleteObjectsCustomResource: {
        Type: 'Custom::S3AutoDeleteObjects',
        Properties: {
          ServiceToken: getAtt('CustomS3AutoDeleteObjectsCustomResourceProviderHandler9D90184F', 'Arn'),
          BucketName: ref('SiteBucket'),
        },
        DeletionPolicy: 'Delete',
        UpdateReplacePolicy: 'Delete',
      },
      DeployRole: role(),
      DeployRolePolicy: {
        Type: 'AWS::IAM::Policy',
        Properties: {
          PolicyName: 'deploy',
          Roles: [ref('DeployRole')],
          PolicyDocument: {
            Version: '2012-10-17',
            Statement: [
              { Action: ['s3:GetObject*', 's3:GetBucket*', 's3:List*'], Effect: 'Allow', Resource: [bucketArn, bucketObjects] },
              {
                Action: ['s3:GetObject*', 's3:GetBucket*', 's3:List*', 's3:DeleteObject*', 's3:PutObject', 's3:Abort*'],
                Effect: 'Allow',
                Resource: [bucketArn, bucketObjects],
              },
              { Action: ['cloudfront:GetInvalidation', 'cloudfront:CreateInvalidation'], Effect: 'Allow', Resource: '*' },
            ],
          },
        },
      },
      CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C81C01536: fn('DeployRole', 'DeployFnLogGroup', 'python3.13'),
      DeployFnLogGroup: logGroup(),
      SiteContentCustomResource: {
        Type: 'Custom::CDKBucketDeployment',
        Properties: {
          ServiceToken: getAtt('CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C81C01536', 'Arn'),
          DestinationBucketName: ref('SiteBucket'),
          Prune: false,
          DistributionId: ref('SiteDistribution'),
          DistributionPaths: ['/*'],
        },
        DeletionPolicy: 'Delete',
        UpdateReplacePolicy: 'Delete',
      },
    },
    Outputs: {
      SiteUrl: { Value: join('https://', getAtt('SiteDistribution', 'DomainName')) },
      DistributionId: { Value: ref('SiteDistribution') },
    },
  };
}

/** Deep copy, so a test can change one property of a fresh template. */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Navigate to `Resources.<id>` of a template built by goodTemplate(). */
export function resource(template: Json, id: string): Json {
  const resources = template.Resources as Record<string, Json>;
  const found = resources[id];
  if (found === undefined) throw new Error(`no resource ${id} in the test template`);
  return found;
}

export function properties(template: Json, id: string): Json {
  return resource(template, id).Properties as Json;
}
