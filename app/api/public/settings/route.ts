import { getSalonSettings, publicSalonSettings } from "@/lib/settings";
import { apiHandler, jsonResponse } from "@/lib/http";

export async function GET(request: Request) {
  return apiHandler(request, async () =>
    jsonResponse({ settings: publicSalonSettings(await getSalonSettings()) }),
  );
}
