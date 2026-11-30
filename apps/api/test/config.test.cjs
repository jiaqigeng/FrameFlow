const assert = require("node:assert/strict");
const test = require("node:test");
const { getPort } = require("../dist/config.js");

test("uses the local port by default and accepts valid overrides", () => {
  assert.equal(getPort(undefined), 3001);
  assert.equal(getPort("8080"), 8080);
  assert.equal(getPort("65535"), 65535);
});

test("rejects malformed or out-of-range ports before starting the API", () => {
  for (const value of ["", "0", "65536", "-1", "3.14", "3001abc", "0x50"]) {
    assert.throws(() => getPort(value), /PORT/, value);
  }
});
