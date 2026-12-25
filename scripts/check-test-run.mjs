#!/usr/bin/env node
// Fails the build when a test run skipped anything. Database suites skip themselves when
// RUN_DATABASE_TESTS or DATABASE_URL is missing, which would otherwise look like a green run.
// Usage: vitest run --reporter=default --reporter=json --outputFile=<file>; node scripts/check-test-run.mjs <file>
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/check-test-run.mjs <vitest-json-report>");
  process.exit(2);
}
const report = JSON.parse(readFileSync(file, "utf8"));
const skipped = [];
for (const suite of report.testResults ?? []) {
  for (const test of suite.assertionResults ?? []) {
    if (test.status !== "passed" && test.status !== "failed") skipped.push(`${suite.name.replace(process.cwd() + "/", "")} › ${test.fullName}`);
  }
}
const files = (report.testResults ?? []).length;
console.log(`${files} files, ${report.numTotalTests} tests: ${report.numPassedTests} passed, ${report.numFailedTests} failed, ${skipped.length} skipped`);
if (report.numFailedTests > 0 || report.success === false) process.exit(1);
if (skipped.length > 0) {
  console.error(`Skipped tests are not allowed here (is RUN_DATABASE_TESTS=true with a DATABASE_URL?):\n  ${skipped.slice(0, 20).join("\n  ")}`);
  process.exit(1);
}
