import { UserError } from "@/lib/core";
import { daySchedule } from "@/lib/schedule";
import { currentUser } from "@/lib/session";
import { isDateKey } from "@/lib/time";

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("No autorizado", { status: 401 });
  const params = new URL(request.url).searchParams;
  const fecha = params.get("fecha") ?? "";
  const min = params.get("min") ?? "45";
  if (!isDateKey(fecha)) return new Response("Fecha no válida", { status: 400 });
  if (!/^\d{1,3}$/.test(min)) return new Response("Duración no válida", { status: 400 });
  const ignorar = params.get("ignorar") ?? undefined;
  if (ignorar !== undefined && !/^[\w-]{1,64}$/.test(ignorar)) return new Response("Cita no válida", { status: 400 });
  try {
    const schedule = await daySchedule(user, fecha, Number(min), new Date(), ignorar);
    return Response.json(schedule, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof UserError) return new Response(error.message, { status: 400 });
    throw error;
  }
}
