import { describe, expect, test } from "bun:test";
import { CONNECTOR_CATALOG, CONNECTOR_CATALOG_VERSION } from "../server/src/catalog";

describe("connector capability catalogue", () => {
  test("has stable unique keys and usable capability metadata", () => {
    expect(CONNECTOR_CATALOG_VERSION).toBeGreaterThan(0);
    expect(CONNECTOR_CATALOG.length).toBeGreaterThanOrEqual(50);
    const keys = CONNECTOR_CATALOG.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);

    for (const entry of CONNECTOR_CATALOG) {
      expect(entry.key.length).toBeGreaterThan(0);
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.directions.length).toBeGreaterThan(0);
      expect(entry.directions.every((direction) =>
        direction === "inbound" || direction === "outbound"
      )).toBe(true);
      expect(entry.capabilities.length).toBeGreaterThan(0);
      expect(entry.statusSource === "reported-at-build" ||
        entry.statusSource === "not-verified").toBe(true);

      if (entry.status === "connected") {
        expect(entry.statusSource).toBe("reported-at-build");
      }
      if (entry.availability === "candidate" ||
          entry.availability === "announced-au" ||
          entry.availability === "announced-au-small-business") {
        expect(entry.status).toBe("unknown");
        expect(entry.statusSource).toBe("not-verified");
      }
    }
  });

  test("keeps the WW Gemini session distinct from the Gemini API", () => {
    const webSession = CONNECTOR_CATALOG.find((entry) => entry.key === "ww-gemini-web");
    const developerApi = CONNECTOR_CATALOG.find((entry) => entry.key === "google-gemini");
    expect(webSession).toBeDefined();
    expect(developerApi).toBeDefined();
    expect(webSession?.availability).toBe("local-bridge-required");
    expect(developerApi?.availability).toBe("api-key-required");
    expect(webSession?.key).not.toBe(developerApi?.key);
  });
});
