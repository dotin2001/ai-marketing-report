import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { webcrypto } from "node:crypto";

// jsdom supplies randomUUID but not the browser SubtleCrypto implementation.
Object.defineProperty(crypto, "subtle", { configurable: true, value: webcrypto.subtle });

afterEach(cleanup);

