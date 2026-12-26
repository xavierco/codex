/** Tarjeta de cita: qué botones van a la vista según el estado y la hora, qué va en «Más» y el recordatorio. */
import type { ReactNode } from "react";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => {}, usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import AppointmentCard from "@/components/AppointmentCard";
import type { Visit } from "@/lib/reminders";
import type { Status } from "@/lib/statuses";

async function html(el: ReactNode) {
  const stream = await renderToReadableStream(el);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}

type Opciones = { status?: Status; started?: boolean; visit?: Partial<Visit>; role?: "odontologo" | "asistente"; horas?: number; phone?: string | null };
async function tarjeta({ status = "Pendiente", started = false, visit = {}, role = "odontologo", horas = 30, phone = "+584141234567" }: Opciones = {}) {
  const starts_at = new Date(Date.now() + (started ? -1 : horas) * 3_600_000);
  const cita = { id: "cit_1", patient_id: "pac_1", patient_name: "Paciente Uno", starts_at, ends_at: new Date(+starts_at + 1_800_000), status, reason: "Control", phone };
  const v: Visit = { ...cita, doctor_id: null, guardian_name: null, guardian_phone: null, whatsapp_opt_in: true, created_at: new Date(0), sent: {}, ...visit };
  const todo = await html(createElement(AppointmentCard, { appointment: cita, role, started, recordar: { visit: v, data: { clinic: "C", address: "", to: "Paciente Uno", about: "", startsAt: starts_at, confirmed: false } } }));
  const trozo = (desde: string, hasta: string) => (todo.includes(desde) ? todo.slice(todo.indexOf(desde), todo.indexOf(hasta)) : "");
  const textos = (s: string) => [...s.matchAll(/<(a|button)[^>]*>([^<]+)<\/\1>/g)].map((m) => m[2]);
  return { todo, vista: textos(todo.slice(todo.indexOf('class="cita-botones"'))), mas: textos(trozo('class="mas"', 'class="person"')), textoMas: trozo('class="mas"', 'class="person"') };
}

describe("tarjeta de cita", () => {
  it.each<[string, Opciones, string[], string[]]>([
    ["pendiente", {}, ["Enviar recordatorio", "Confirmó", "En camino", "Llegó", "Canceló", "Reprogramar cita"], ["Copiar número"]],
    ["confirmada", { status: "Confirmada" }, ["Enviar recordatorio", "En camino", "Llegó", "Canceló", "Reprogramar cita"], ["Quitar confirmación", "Copiar número"]],
    ["pasada la hora", { started: true }, ["Confirmó", "No asistió", "Llegó", "Canceló", "Reprogramar cita"], ["En camino", "Copiar número"]],
    ["confirmada pasada la hora", { status: "Confirmada", started: true }, ["No asistió", "Llegó", "Canceló", "Reprogramar cita"], ["En camino", "Quitar confirmación", "Copiar número"]],
    ["en camino", { status: "En camino" }, ["Llegó", "Canceló"], ["Deshacer en camino", "Quitar confirmación", "Marcar atendida", "Copiar número"]],
    ["en camino pasada la hora", { status: "En camino", started: true }, ["No asistió", "Llegó", "Canceló"], ["Deshacer en camino", "Quitar confirmación", "Marcar atendida", "Copiar número"]],
    ["en sala", { status: "En sala", started: true }, ["Escribir evolución", "Marcar atendida"], ["Deshacer llegada", "Copiar número"]],
    ["en sala, asistente", { status: "En sala", role: "asistente" }, ["Marcar atendida"], ["Deshacer llegada", "Copiar número"]],
    ["atendida", { status: "Atendida", started: true }, ["Escribir evolución"], ["Copiar número"]],
    ["no asistió", { status: "No asistió", started: true }, ["Llegó", "Reprogramar cita"], ["Copiar número"]],
    ["cancelada", { status: "Cancelada" }, ["Reprogramar cita"], ["Copiar número"]],
  ])("%s", async (_, opciones, vista, mas) => {
    const t = await tarjeta(opciones);
    expect(t.vista).toEqual(vista);
    expect(t.mas).toEqual(mas);
  });

  it("«Llamar» es un icono solo para teléfono; el número se lee como texto en computadora", async () => {
    const { todo } = await tarjeta();
    expect(todo).toMatch(/<a class="icon-button solo-tactil" href="tel:\+584141234567" aria-label="Llamar /);
    expect(todo).toContain('class="solo-raton"');
  });

  it("recordatorio según lo que falte; ya enviado muestra la hora y deja repetir", async () => {
    expect((await tarjeta({ horas: 1 })).todo).toContain(encodeURIComponent("ESTOY EN CAMINO"));
    expect((await tarjeta()).todo).not.toContain(encodeURIComponent("ESTOY EN CAMINO"));
    const enviado = await tarjeta({ visit: { sent: { "24h": new Date() } } });
    expect(enviado.todo).toContain("Recordatorio enviado a las");
    expect(enviado.vista).not.toContain("Enviar recordatorio");
    expect(enviado.todo).toMatch(/class="repetir"[^>]*>Repetir</);
    // El de 24 h enviado no cuenta cuando ya toca el de 2 h.
    expect((await tarjeta({ horas: 1, visit: { sent: { "24h": new Date() } } })).vista).toContain("Enviar recordatorio");
  });

  it.each<[string, Opciones, string]>([
    ["sin teléfono", { phone: null }, "Sin recordatorio: sin teléfono."],
    ["número fijo", { phone: "+582121234567" }, "Sin recordatorio: teléfono fijo: llame."],
    ["no quiere mensajes", { visit: { whatsapp_opt_in: false } }, "Sin recordatorio: no quiere mensajes: llame."],
    ["sin permiso todavía", { visit: { whatsapp_opt_in: null } }, "Sin recordatorio: falta su permiso de whatsapp."],
  ])("%s: no sale el botón y «Más» dice por qué", async (_, opciones, frase) => {
    const t = await tarjeta(opciones);
    expect(t.vista).not.toContain("Enviar recordatorio");
    expect(t.textoMas).toContain(frase);
    expect(t.mas.includes("Aceptó WhatsApp")).toBe(opciones.visit?.whatsapp_opt_in === null);
  });
});
