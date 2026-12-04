// The two test-seam variables of the cdk build hook (scripts/cdk-build-hook.mjs).
// They belong to contract-web-dist-bundle and are for `npm run verify` (cdk-synth) only. The CDK
// app must treat SZ_SITE_ASSET_PATH as valid only together with SZ_SKIP_WEB_BUILD=1.
declare namespace NodeJS {
  interface ProcessEnv {
    SZ_SKIP_WEB_BUILD?: string;
    SZ_SITE_ASSET_PATH?: string;
  }
}
