import { describe, expect, it } from "vitest";
import { bannerFor } from "../components/AppointmentManager";

const salon = { locale: "es-MX", currency: "MXN", timezone: "America/Mexico_City" } as never;

describe("appointment page headline for each state", () => {
  const title = (status: string, totalDepositCents = 0) => bannerFor({ status, totalDepositCents, salon }).title;

  it("only a pending booking is called not yet confirmed", () => {
    expect(title("PENDING", 15000)).toBe("Reserva recibida · aún no confirmada");
    for (const status of ["CONFIRMED", "CHECKED_IN", "IN_SERVICE", "COMPLETED", "CANCELLED", "NO_SHOW", "SOMETHING_NEW"]) {
      expect(title(status)).not.toMatch(/no confirmada|recibida/i);
    }
  });

  it("arrival and service in progress have their own words", () => {
    expect(title("CHECKED_IN")).toBe("Ya estás en el salón");
    expect(title("IN_SERVICE")).toBe("Tu servicio está en curso");
  });

  it("the pending message names the deposit when there is one", () => {
    expect(bannerFor({ status: "PENDING", totalDepositCents: 15050, salon }).message).toMatch(/150\.50/);
    expect(bannerFor({ status: "PENDING", totalDepositCents: 0, salon }).message).not.toMatch(/anticipo/);
  });
});
