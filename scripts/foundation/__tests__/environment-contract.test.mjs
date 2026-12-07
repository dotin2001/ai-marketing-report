import assert from "node:assert/strict";
import test from "node:test";

import { validateContractTexts } from "../check-environment-contract.mjs";

const valid = {
  backendConfig: 'value: str = Field(validation_alias="SERVER_SECRET")',
  backendExample:
    "SERVER_SECRET=CHANGE_ME_PRIVATE_VALUE\nMIGRATION_DATABASE_URL=postgresql://user:secret@localhost/app\nTEST_DATABASE_URL=postgresql://user:secret@localhost/app_test\n",
  compose: "environment:\n  SERVER_SECRET: ${SERVER_SECRET:?Set SERVER_SECRET}\n",
  docs:
    "Replace SERVER_SECRET, MIGRATION_DATABASE_URL, and TEST_DATABASE_URL; set NEXT_PUBLIC_API_BASE_URL, NEXT_PUBLIC_SOURCE_CSV_MAX_BYTES, and NEXT_PUBLIC_SOURCE_TEXT_MAX_BYTES.",
  frontendExample: "NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000\nNEXT_PUBLIC_SOURCE_CSV_MAX_BYTES=10485760\nNEXT_PUBLIC_SOURCE_TEXT_MAX_BYTES=1048576\n",
  infraExample: "SERVER_SECRET=CHANGE_ME_PRIVATE_VALUE\n",
};

test("environment contract accepts aligned keys", () => {
  assert.doesNotThrow(() => validateContractTexts(valid));
});

test("an omitted setting fails with its name and not its value", () => {
  assert.throws(
    () => validateContractTexts({ ...valid, backendExample: "" }),
    (error) => {
      assert.match(error.message, /SERVER_SECRET/u);
      assert.doesNotMatch(error.message, /CHANGE_ME_PRIVATE_VALUE/u);
      return true;
    },
  );
});

test("a browser-exposed secret fails without printing its value", () => {
  assert.throws(
    () =>
      validateContractTexts({
        ...valid,
        frontendExample:
          `${valid.frontendExample}NEXT_PUBLIC_API_KEY=do-not-print-me\n`,
      }),
    (error) => {
      assert.match(error.message, /NEXT_PUBLIC_API_KEY/u);
      assert.doesNotMatch(error.message, /do-not-print-me/u);
      return true;
    },
  );
});

test("an undocumented public setting is rejected even when it is not a secret", () => {
  assert.throws(
    () => validateContractTexts({ ...valid, frontendExample: `${valid.frontendExample}NEXT_PUBLIC_UNAPPROVED=true\n` }),
    /approved public source byte limits/u,
  );
});

test("a missing public source byte limit fails the environment contract", () => {
  assert.throws(
    () => validateContractTexts({ ...valid, frontendExample: valid.frontendExample.replace(/^NEXT_PUBLIC_SOURCE_TEXT_MAX_BYTES=.*\n/mu, "") }),
    /NEXT_PUBLIC_SOURCE_TEXT_MAX_BYTES/u,
  );
});
