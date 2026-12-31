import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (name) => readFileSync(new URL(name, root), "utf8");

const PUBLIC_FILES = [
  "README.md",
  "SECURITY.md",
  "package.json",
  "docs/ARCHITECTURE.md",
  "src/index.js",
  "src/paychain-profile.js",
  "src/evm-transfer.js",
  "src/receipt-adapter.js",
  "src/standard-receipt.js",
  "src/bounded-reader.js",
  "demo/run-demo.mjs",
  "demo/run-standards-demo.mjs",
  "demo/demo-data.mjs",
];

test("package metadata declares Apache-2.0 and pins the neutral @softledgers/verify core", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.name, "@softledgers/paychain-receipt-adapter");
  assert.equal(pkg.license, "Apache-2.0");
  assert.equal(pkg.type, "module");
  assert.match(pkg.version, /^0\.2\./);
  assert.match(pkg.description, /PayChain v2/);
  assert.match(pkg.author, /Blockwave Labs/);
  assert.match(pkg.dependencies["@softledgers/verify"], /minikwave\/softledger-verify#/);
  assert.equal(Object.keys(pkg.dependencies).length, 1);
});

test("LICENSE is the Apache License 2.0 and names PayChain v2 and the maintainer", () => {
  const license = read("LICENSE");
  assert.match(license, /Apache License\s+Version 2\.0, January 2004/);
  assert.match(license, /Copyright 2026 Blockwave Labs/);
  assert.match(license, /PayChain v2/);
  assert.match(license, /@minikwave/);
});

test("README carries the AI-assistance notice, core link and independence disclaimer", () => {
  const readme = read("README.md");
  assert.match(readme, /AI-assisted/i);
  assert.match(readme, /https:\/\/github\.com\/minikwave\/softledger-verify/);
  assert.match(readme, /independent/i);
  assert.match(readme, /not affiliated/i);
  assert.match(readme, /endorsed/i);
  assert.match(readme, /Apache-2\.0/);
  assert.match(readme, /The corporate card for AI agents/);
  assert.match(readme, /eip155:42472/);
  assert.match(readme, /USD-TEST/);
  assert.match(readme, /PayChain v2/);
  assert.match(readme, /Blockwave Labs/);
  assert.match(readme, /@minikwave/);
  assert.match(readme, /Built from our upstream work/);
});

test("README maps the three layers and names SoftCard and SoftAccess", () => {
  const readme = read("README.md");
  for (const token of ["SoftAgent", "SoftLedger", "PayChain v2", "SoftCard", "SoftAccess"]) {
    assert.match(readme, new RegExp(token), token);
  }
  assert.match(readme, /three layers/i);
  assert.match(read("docs/ARCHITECTURE.md"), /three layers/i);
});

test("SECURITY.md exists and names a reporting contact", () => {
  const security = read("SECURITY.md");
  assert.match(security, /Reporting a vulnerability/i);
  assert.match(security, /contact@blockwavelabs\.io/);
});

test("no placeholder tokens remain in public package files", () => {
  // Tokens are assembled from fragments so this test file itself stays clean
  // under the same scan.
  const placeholder = new RegExp(
    [
      "TO" + "DO",
      "T" + "BD",
      "FIX" + "ME",
      "XX" + "X",
      "PLACE" + "HOLDER",
      "\\[" + "FILL",
      "<" + "your[-_ ]",
      "your" + "-org",
    ].join("|"),
    "i",
  );
  for (const file of PUBLIC_FILES) {
    assert.equal(placeholder.test(read(file)), false, file);
  }
});

const scanPath = fileURLToPath(new URL("../verification/scan.mjs", import.meta.url));
test(
  "the secret / partner-name / internal-domain / URL scan reports zero hits",
  { skip: !existsSync(scanPath) && "local verification folder not present" },
  () => {
    const output = execFileSync(process.execPath, [scanPath], { encoding: "utf8" });
    const report = JSON.parse(output);
    assert.equal(report.hits.length, 0, JSON.stringify(report.hits, null, 2));
    assert.ok(report.filesScanned >= 11);
  },
);
