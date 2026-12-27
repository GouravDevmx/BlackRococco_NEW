import { PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { assertStrongPassword } from "../lib/passwords";
import { salonEnvironmentDefaults } from "../lib/salon-config";

const prisma = new PrismaClient();

const servicesData = [
  {
    id: "seed-manicure-gel",
    name: "Manicure gel",
    categoryId: "seed-cat-manos",
    subcategoryId: "seed-sub-gel",
    description: "Preparación, forma y gel semipermanente con acabado de larga duración.",
    priceCents: 45000,
    durationMinutes: 60,
    depositCents: 15000,
    sortOrder: 10,
  },
  {
    id: "seed-pedicure-spa",
    name: "Pedicure spa",
    categoryId: "seed-cat-pies",
    subcategoryId: "seed-sub-pedicure",
    description: "Pedicure completo con exfoliación, hidratación y esmaltado.",
    priceCents: 55000,
    durationMinutes: 75,
    depositCents: 15000,
    sortOrder: 20,
  },
  {
    id: "seed-acrilicas",
    name: "Uñas acrílicas",
    categoryId: "seed-cat-manos",
    subcategoryId: "seed-sub-extensiones",
    description: "Set completo de acrílico, limado y color liso.",
    priceCents: 75000,
    durationMinutes: 120,
    depositCents: 25000,
    sortOrder: 30,
  },
  {
    id: "seed-retiro-gel",
    name: "Retiro de gel",
    categoryId: "seed-cat-manos",
    subcategoryId: "seed-sub-retiros",
    description: "Retiro seguro de gel con cuidado de la uña natural.",
    priceCents: 18000,
    durationMinutes: 30,
    depositCents: 0,
    sortOrder: 40,
  },
];

// Categories and subcategories are two separate lists; a service picks one of each.
const categoriesData = [
  { id: "seed-cat-manos", name: "Manos", sortOrder: 10, area: "HANDS" as const },
  { id: "seed-cat-pies", name: "Pies", sortOrder: 20, area: "FEET" as const },
];
const subcategoriesData = [
  { id: "seed-sub-gel", name: "Gel", sortOrder: 10 },
  { id: "seed-sub-extensiones", name: "Extensiones", sortOrder: 20 },
  { id: "seed-sub-retiros", name: "Retiros", sortOrder: 30 },
  { id: "seed-sub-pedicure", name: "Pedicure", sortOrder: 40 },
];

const techniciansData = [
  { id: "seed-sofia", name: "Sofía" },
  { id: "seed-mariana", name: "Mariana" },
  { id: "seed-camila", name: "Camila" },
];

async function seedCatalog() {
  const salonDefaults = salonEnvironmentDefaults();
  await prisma.salonSettings.upsert({
    where: { id: "primary" },
    create: {
      id: "primary",
      ...salonDefaults,
      address:
        salonDefaults.address || "Dirección pendiente de configurar",
      manualPaymentInstructions:
        salonDefaults.manualPaymentInstructions ||
        "El salón te contactará para compartir los datos del depósito. Tu horario se conserva mientras el pago está pendiente.",
      // One deposit for every visit: $150 to hold the time.
      depositMode: "FIXED",
      depositFixedCents: 15000,
    },
    update: {},
  });

  for (const category of categoriesData) {
    await prisma.serviceCategory.upsert({ where: { id: category.id }, create: category, update: {} });
  }
  for (const subcategory of subcategoriesData) {
    await prisma.serviceSubcategory.upsert({ where: { id: subcategory.id }, create: subcategory, update: {} });
  }

  const services: Awaited<ReturnType<typeof prisma.service.upsert>>[] = [];
  for (const service of servicesData) {
    services.push(
      await prisma.service.upsert({
        where: { id: service.id },
        create: service,
        update: {},
      }),
    );
  }

  for (const technicianData of techniciansData) {
    const technician = await prisma.technician.upsert({
      where: { id: technicianData.id },
      create: technicianData,
      update: {},
    });
    for (const service of services) {
      await prisma.technicianService.upsert({
        where: {
          technicianId_serviceId: { technicianId: technician.id, serviceId: service.id },
        },
        create: { technicianId: technician.id, serviceId: service.id },
        update: {},
      });
    }

    const schedules: Array<{
      id: string;
      technicianId: string;
      dayOfWeek: number;
      startMinutes: number;
      endMinutes: number;
    }> = [];
    for (let day = 1; day <= 6; day += 1) {
      schedules.push(
        {
          id: `${technician.id}-d${day}-morning`,
          technicianId: technician.id,
          dayOfWeek: day,
          startMinutes: 600,
          endMinutes: 840,
        },
        {
          id: `${technician.id}-d${day}-afternoon`,
          technicianId: technician.id,
          dayOfWeek: day,
          startMinutes: 900,
          endMinutes: 1140,
        },
      );
    }
    for (const schedule of schedules) {
      await prisma.workSchedule.upsert({
        where: { id: schedule.id },
        create: schedule,
        update: {},
      });
    }
  }
}

async function seedOptionalOwner() {
  const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  if (!email && !password) return;
  if (!email || !password) {
    throw new Error("INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD must be supplied together.");
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("INITIAL_ADMIN_EMAIL must be a valid email address.");
  }
  assertStrongPassword(password);
  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.staffUser.upsert({
    where: { email },
    create: {
      name: process.env.INITIAL_ADMIN_NAME?.trim() || "Propietaria",
      email,
      passwordHash,
      role: Role.OWNER,
      mustChangePassword: true,
    },
    update: {},
  });
}

async function main() {
  await seedCatalog();
  await seedOptionalOwner();
  console.info("Seed completed: salon settings, catalog, team and schedules are available.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
