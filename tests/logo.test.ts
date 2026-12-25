import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { login, setupClinic, userBySession } from "@/lib/accounts";
import type { User } from "@/lib/core";
import { closeDb, sql } from "@/lib/db";
import { getLogo, hasLogo, MAX_LOGO_BYTES, removeLogo, saveLogo, setLogoShowName } from "@/lib/logo";
import { currentUser } from "@/lib/session";
import { GET } from "@/app/api/clinica/logo/route";

vi.mock("@/lib/session", () => ({ currentUser: vi.fn() }));

// Imágenes ficticias: solo la cabecera real de cada formato, el resto son ceros.
const png = (size = 64) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(size - 8).fill(0)]);
const jpeg = (size = 64) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(size - 4).fill(0)]);
const webp = (size = 64) => new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, ...new Array(size - 12).fill(0)]);
const text = (s: string) => new TextEncoder().encode(s);

let dentist: User;
let assistant: User;

beforeAll(async () => {
  process.env.DATA_DIR = "memory";
  delete process.env.DEMO_MODE;
  delete process.env.DATABASE_URL;
  await setupClinic("Consultorio Logo", "", { fullName: "Dra Logo Ficticia", username: "dra-logo", password: "clave-de-prueba-1" });
  dentist = (await userBySession(await login("dra-logo", "clave-de-prueba-1")))!;
  assistant = { ...dentist, role: "asistente" };
}, 60_000);

afterAll(async () => {
  await closeDb();
});

describe("logo del consultorio", () => {
  it("acepta PNG, JPEG y WebP con firma válida", async () => {
    await saveLogo(dentist, { type: "image/png", bytes: png() });
    expect((await getLogo(dentist.clinicId))?.mime).toBe("image/png");
    await saveLogo(dentist, { type: "image/jpeg", bytes: jpeg() });
    expect((await getLogo(dentist.clinicId))?.mime).toBe("image/jpeg");
    await saveLogo(dentist, { type: "image/webp", bytes: webp() });
    expect((await getLogo(dentist.clinicId))?.mime).toBe("image/webp");
  });

  it("rechaza SVG, GIF, PNG con otra firma y tipos desconocidos", async () => {
    const msg = "Sube una imagen PNG, JPG o WebP de hasta 400 KB.";
    await expect(saveLogo(dentist, { type: "image/svg+xml", bytes: text("<svg xmlns='http://www.w3.org/2000/svg'></svg>") })).rejects.toThrow(msg);
    await expect(saveLogo(dentist, { type: "image/gif", bytes: text("GIF89a") })).rejects.toThrow(msg);
    await expect(saveLogo(dentist, { type: "image/png", bytes: jpeg() })).rejects.toThrow(msg);
    await expect(saveLogo(dentist, { type: "application/pdf", bytes: text("%PDF-1.4") })).rejects.toThrow(msg);
  });

  it("rechaza más de 400 KB", async () => {
    await expect(saveLogo(dentist, { type: "image/png", bytes: png(MAX_LOGO_BYTES + 1) })).rejects.toThrow("400 KB");
    await saveLogo(dentist, { type: "image/png", bytes: png(MAX_LOGO_BYTES) });
  });

  it("solo el odontólogo puede subir o quitar", async () => {
    await expect(saveLogo(assistant, { type: "image/png", bytes: png() })).rejects.toThrow("Solo el odontólogo");
    await expect(removeLogo(assistant)).rejects.toThrow("Solo el odontólogo");
  });

  it("upsert reemplaza el logo anterior", async () => {
    await saveLogo(dentist, { type: "image/png", bytes: png(100) });
    await saveLogo(dentist, { type: "image/jpeg", bytes: jpeg(200) });
    const logo = await getLogo(dentist.clinicId);
    expect(logo?.mime).toBe("image/jpeg");
    expect(logo?.content.length).toBe(200);
    const rows = await sql<{ n: number }>("select count(*)::int as n from clinic_logos where clinic_id = $1", [dentist.clinicId]);
    expect(rows[0].n).toBe(1);
    const audits = await sql<{ n: number }>("select count(*)::int as n from audit_log where clinic_id = $1 and action = 'logo_subido'", [dentist.clinicId]);
    expect(audits[0].n).toBeGreaterThanOrEqual(2);
  });

  it("hasLogo no trae bytes y refleja presencia", async () => {
    await saveLogo(dentist, { type: "image/webp", bytes: webp() });
    const info = await hasLogo(dentist.clinicId);
    expect(info.has).toBe(true);
    expect(info.version).toBeGreaterThan(0);
    expect(Object.keys(info).sort()).toEqual(["has", "showName", "version"]);
  });

  it("saveLogo con showName false lo guarda y hasLogo lo refleja", async () => {
    await saveLogo(dentist, { type: "image/png", bytes: png() }, false);
    expect((await hasLogo(dentist.clinicId)).showName).toBe(false);
    await saveLogo(dentist, { type: "image/png", bytes: png() });
    expect((await hasLogo(dentist.clinicId)).showName).toBe(true);
  });

  it("setLogoShowName cambia el valor sin volver a subir la imagen", async () => {
    await saveLogo(dentist, { type: "image/png", bytes: png(80) });
    await setLogoShowName(dentist, false);
    expect((await hasLogo(dentist.clinicId)).showName).toBe(false);
    expect((await getLogo(dentist.clinicId))?.content.length).toBe(80);
    await setLogoShowName(dentist, true);
    expect((await hasLogo(dentist.clinicId)).showName).toBe(true);
    const audits = await sql<{ n: number }>("select count(*)::int as n from audit_log where clinic_id = $1 and action = 'logo_nombre'", [dentist.clinicId]);
    expect(audits[0].n).toBeGreaterThanOrEqual(2);
  });

  it("setLogoShowName solo para el odontólogo", async () => {
    await expect(setLogoShowName(assistant, false)).rejects.toThrow("Solo el odontólogo");
  });

  it("setLogoShowName sin logo lanza error", async () => {
    await removeLogo(dentist);
    await expect(setLogoShowName(dentist, false)).rejects.toThrow("Primero sube un logo.");
    expect(await hasLogo(dentist.clinicId)).toEqual({ has: false, version: 0, showName: true });
  });

  it("quitar funciona", async () => {
    await removeLogo(dentist);
    expect(await getLogo(dentist.clinicId)).toBeNull();
    expect(await hasLogo(dentist.clinicId)).toEqual({ has: false, version: 0, showName: true });
  });

  it("la ruta responde 401 sin sesión, 404 sin logo y 200 con cabeceras de seguridad", async () => {
    vi.mocked(currentUser).mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(401);
    vi.mocked(currentUser).mockResolvedValue(dentist);
    expect((await GET()).status).toBe(404);
    await saveLogo(dentist, { type: "image/png", bytes: png() });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'");
    expect(res.headers.get("cache-control")).toBe("private, max-age=300");
    expect(res.headers.get("content-disposition")).toBe("inline");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png());
  });

  it("migración 011 se aplica dos veces sin error", async () => {
    const file = path.join(process.cwd(), "migrations", "011_logo.sql");
    const statements = readFileSync(file, "utf8").split(";").map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < 2; i++) for (const statement of statements) await expect(sql(statement)).resolves.toBeDefined();
  });

  it("migración 012 se aplica dos veces sin error", async () => {
    const file = path.join(process.cwd(), "migrations", "012_logo_nombre.sql");
    const statements = readFileSync(file, "utf8").split(";").map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < 2; i++) for (const statement of statements) await expect(sql(statement)).resolves.toBeDefined();
  });

  it("el layout usa showName para ocultar el nombre junto al logo", () => {
    const layout = readFileSync(path.join(process.cwd(), "src", "app", "(app)", "layout.tsx"), "utf8");
    expect(layout).toContain("logo.showName");
    expect(layout).toContain("visually-hidden");
  });
});
