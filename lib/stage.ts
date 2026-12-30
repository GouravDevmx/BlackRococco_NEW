/**
 * APP_STAGE=test marks the test site (its own Railway service and database, deployed from the
 * "testing" branch): a strip at the top says so, and Google is told not to list it. The live site
 * does not set it, so this code does nothing there.
 */
export function isTestSite() {
  return process.env.APP_STAGE?.trim().toLowerCase() === "test";
}
