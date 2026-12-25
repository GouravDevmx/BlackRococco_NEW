import { afterEach, describe, expect, it } from "vitest";
import { appOrigin, appUrlSource, configuredAppUrl } from "../lib/app-url";

const saved = { ...process.env };
const set = (values: Record<string, string | undefined>) => {
  for (const name of ["APP_URL", "NEXT_PUBLIC_APP_URL", "RAILWAY_PUBLIC_DOMAIN"]) delete process.env[name];
  for (const [name, value] of Object.entries(values)) if (value !== undefined) process.env[name] = value;
};
afterEach(() => { process.env = { ...saved }; });

describe("public address of the app, read at run time", () => {
  it("uses APP_URL first, then NEXT_PUBLIC_APP_URL, then Railway's domain", () => {
    set({ APP_URL: "https://reservas.blackrococo.mx/", NEXT_PUBLIC_APP_URL: "https://old.example", RAILWAY_PUBLIC_DOMAIN: "br.up.railway.app" });
    expect(appUrlSource()).toBe("APP_URL");
    expect(configuredAppUrl()).toBe("https://reservas.blackrococo.mx");
    set({ NEXT_PUBLIC_APP_URL: "https://old.example", RAILWAY_PUBLIC_DOMAIN: "br.up.railway.app" });
    expect(appUrlSource()).toBe("NEXT_PUBLIC_APP_URL");
    set({ RAILWAY_PUBLIC_DOMAIN: "blackrococo-production.up.railway.app" });
    expect(configuredAppUrl()).toBe("https://blackrococo-production.up.railway.app");
    expect(appOrigin()).toBe("https://blackrococo-production.up.railway.app");
  });

  it("ignores blank values and tolerates a scheme on the Railway domain", () => {
    set({ APP_URL: "  ", RAILWAY_PUBLIC_DOMAIN: "https://br.up.railway.app/" });
    expect(configuredAppUrl()).toBe("https://br.up.railway.app");
  });

  it("explains a missing or invalid address in Spanish", () => {
    set({});
    expect(configuredAppUrl()).toBeNull();
    expect(() => appOrigin()).toThrow(/Falta la dirección pública/);
    set({ APP_URL: "reservas sin esquema" });
    expect(() => appOrigin()).toThrow(/no es válida/);
    set({ APP_URL: "ftp://files.example" });
    expect(() => appOrigin()).toThrow(/no es válida/);
  });

  it("can require https in production", () => {
    set({ APP_URL: "http://reservas.example" });
    const env = process.env as Record<string, string | undefined>;
    env.NODE_ENV = "production";
    expect(() => appOrigin({ requireHttpsInProduction: true })).toThrow(/https/);
    expect(appOrigin()).toBe("http://reservas.example");
  });
});
