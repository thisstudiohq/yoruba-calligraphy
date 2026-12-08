import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resolveSiteUrl, siteConfig } from "../../config/site";

describe("Site configuration and SEO helpers", () => {
  test("resolveSiteUrl falls back to default URL when unset or invalid", () => {
    const expectedFallback =
      process.env.NEXT_PUBLIC_SITE_URL || "https://tadawa.ibrahimraimi.xyz";
    assert.equal(resolveSiteUrl(undefined), expectedFallback);
    assert.equal(resolveSiteUrl(""), expectedFallback);
    assert.equal(resolveSiteUrl("not-a-url"), expectedFallback);
    assert.equal(resolveSiteUrl("javascript:alert(1)"), expectedFallback);
  });

  test("resolveSiteUrl normalizes valid http/https URLs to origin", () => {
    assert.equal(
      resolveSiteUrl("https://yoruba-ink.example.com/practice/"),
      "https://yoruba-ink.example.com",
    );
    assert.equal(
      resolveSiteUrl("http://127.0.0.1:4000/page"),
      "http://127.0.0.1:4000",
    );
  });

  test("siteConfig exposes non-empty metadata and creator fields", () => {
    assert.ok(siteConfig.name.length > 0);
    assert.ok(siteConfig.description.length > 20);
    assert.ok(siteConfig.keywords.length >= 5);
    assert.equal(siteConfig.author.name, "Ibrahim Raimi");
    assert.equal(siteConfig.author.url, "https://ibrahimraimi.xyz");
    assert.equal(siteConfig.author.twitter, "@ibrahimraimi_");
    assert.equal(siteConfig.creator.name, "Ibrahim Raimi");
    assert.equal(siteConfig.creator.url, "https://ibrahimraimi.xyz");
    assert.equal(siteConfig.creator.twitter, "@ibrahimraimi_");
    assert.doesNotThrow(() => new URL(siteConfig.url));
  });
});
