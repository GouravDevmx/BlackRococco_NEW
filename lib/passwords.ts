import { AppError } from "./errors";

export function assertStrongPassword(password: string): void {
  const failures: string[] = [];
  if (password.length < 12) failures.push("12 caracteres");
  if (!/[a-z]/.test(password)) failures.push("una minúscula");
  if (!/[A-Z]/.test(password)) failures.push("una mayúscula");
  if (!/\d/.test(password)) failures.push("un número");
  if (!/[^A-Za-z0-9]/.test(password)) failures.push("un símbolo");
  if (failures.length) {
    throw new AppError(
      `La contraseña debe incluir ${failures.join(", ")}.`,
      400,
      "WEAK_PASSWORD",
    );
  }
}
