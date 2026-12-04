// The one stack of the site (TSD-SI-03, ADR-011): a private S3 bucket behind a CloudFront
// distribution with Origin Access Control, a response headers policy with an enforced CSP, and a
// deployment of the web build. Wiring (app, tags, aspect) lives in createSiteApp so tests cover it.
//
// The stack never reads the environment: it takes the folder to publish as a prop, so template
// tests pass any directory without a web build (contract-cdk-site-stack). Every security property
// is set explicitly, and no library default is relied on. Names of aws-cdk-lib members are
// recalled and unverified until `tsc` runs against the installed pin (OI-SD-8).

import { App, Aspects, CfnOutput, Duration, RemovalPolicy, Stack, Tags, type StackProps } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';
import { SiteComplianceAspect } from './compliance-aspect.js';
import { manageFunctionLogs } from './helper-logs.js';
import {
  ERROR_CACHE_SECONDS,
  HELPER_MODE,
  INVALIDATION_PATHS,
  MULTIPART_ABORT_DAYS,
  PRUNE_OLD_FILES,
  REQUIRED_HEADERS,
  SITE_STACK_ID,
  SPA_FALLBACK_PATH,
  SPA_FALLBACK_STATUSES,
  TAGS,
  cspString,
} from './policy.js';

export interface StrikeZoneSiteStackProps extends StackProps {
  /** Absolute folder that holds the site (web/dist). Resolved by site-asset-path.ts, not here. */
  readonly siteAssetPath: string;
}

export class StrikeZoneSiteStack extends Stack {
  readonly bucket: s3.Bucket;
  readonly distribution: cloudfront.Distribution;
  readonly headersPolicy: cloudfront.ResponseHeadersPolicy;
  /** Construct paths of the functions that received a managed log group. */
  readonly managedFunctionPaths: readonly string[];

  constructor(scope: Construct, id: string, props: StrikeZoneSiteStackProps) {
    super(scope, id, props);

    this.bucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      versioned: false,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [{ abortIncompleteMultipartUploadAfter: Duration.days(MULTIPART_ABORT_DAYS) }],
    });

    this.headersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'SiteHeaders', {
      securityHeadersBehavior: {
        strictTransportSecurity: {
          accessControlMaxAge: Duration.seconds(REQUIRED_HEADERS.hstsMaxAgeSeconds),
          includeSubdomains: false,
          preload: false,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER,
          override: true,
        },
        contentSecurityPolicy: { contentSecurityPolicy: cspString(), override: true },
      },
    });

    this.distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
        responseHeadersPolicy: this.headersPolicy,
      },
      defaultRootObject: 'index.html',
      errorResponses: SPA_FALLBACK_STATUSES.map((httpStatus) => ({
        httpStatus,
        responseHttpStatus: 200,
        responsePagePath: SPA_FALLBACK_PATH,
        ttl: Duration.seconds(ERROR_CACHE_SECONDS),
      })),
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2,
    });

    new s3deploy.BucketDeployment(this, 'SiteContent', {
      sources: [s3deploy.Source.asset(props.siteAssetPath)],
      destinationBucket: this.bucket,
      distribution: this.distribution,
      distributionPaths: [...INVALIDATION_PATHS],
      prune: PRUNE_OLD_FILES,
    });

    new CfnOutput(this, 'SiteUrl', { value: `https://${this.distribution.distributionDomainName}` });
    new CfnOutput(this, 'DistributionId', { value: this.distribution.distributionId });

    // Must be the last statement: the functions of the bucket and the deployment exist only now.
    this.managedFunctionPaths = manageFunctionLogs(this, HELPER_MODE);
  }
}

export interface SiteAppOptions {
  /** Output directory of the synthesized assembly. Tests pass a temporary directory. */
  readonly outdir?: string;
  /**
   * An App that already exists. bin/app.ts creates the App first so it can read the context flag
   * through `tryGetContext`, then hands it here. Do not combine with `outdir`.
   */
  readonly app?: App;
}

export interface SiteAppParts {
  readonly app: App;
  readonly stack: StrikeZoneSiteStack;
  readonly aspect: SiteComplianceAspect;
}

/** App, stack, tags and aspect, returned as parts so tests can read the aspect statistics. */
export function createSiteAppParts(siteAssetPath: string, options: SiteAppOptions = {}): SiteAppParts {
  const app = options.app ?? new App(options.outdir === undefined ? {} : { outdir: options.outdir });
  const stack = new StrikeZoneSiteStack(app, SITE_STACK_ID, { siteAssetPath });
  for (const [key, value] of Object.entries(TAGS)) Tags.of(app).add(key, value);
  const aspect = new SiteComplianceAspect(HELPER_MODE);
  Aspects.of(app).add(aspect);
  return { app, stack, aspect };
}

/** The app that bin/app.ts synthesizes. Sets no env, no context and no explicit stack name. */
export function createSiteApp(siteAssetPath: string, options: SiteAppOptions = {}): App {
  return createSiteAppParts(siteAssetPath, options).app;
}
