import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { hasUsers, SESSION_DAYS, userBySession } from "./accounts";
import { sha256, type User } from "./core";
import { COOKIE_EQUIPO, DIAS_EQUIPO, marcaDeEquipo } from "./equipo";
import { temaDeClinica } from "./tema";
import { COOKIE_MODO, COOKIE_TEMA, type Modo, type Tema } from "./temas";

const COOKIE = "odonto_sesion";
const COOKIE_LUEGO = "citadent_correo_luego";

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  return token ? userBySession(token) : null;
}

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (user) return user;
  redirect((await hasUsers()) ? "/ingresar" : "/inicio");
}

export async function setSessionCookie(token: string, days: number = SESSION_DAYS) {
  const https = (await headers()).get("x-forwarded-proto") === "https";
  const store = await cookies();
  const comun = { httpOnly: true, sameSite: "lax", secure: https, path: "/" } as const;
  store.set(COOKIE, token, { ...comun, maxAge: days * 86_400 });
  // Todo ingreso pasa por aquí: el equipo recuerda (sin el correo) qué cuenta se usó, también tras salir.
  const user = await userBySession(token);
  if (!user) return;
  store.set(COOKIE_EQUIPO, await marcaDeEquipo(user.id), { ...comun, maxAge: DIAS_EQUIPO * 86_400 });
  await recordarTema(await temaDeClinica(user.clinicId));
}

/** Para que el ingreso se vea igual la próxima vez. Solo lleva el nombre del tema; White no deja nada. */
export async function recordarTema(tema: Tema) {
  const store = await cookies();
  if (tema === "white") return void store.delete(COOKIE_TEMA);
  const https = (await headers()).get("x-forwarded-proto") === "https";
  store.set(COOKIE_TEMA, tema, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: 365 * 86_400 });
}

/** El claro u oscuro de este equipo; sin valor, se olvida y manda el tema del consultorio. */
export async function recordarModo(modo?: Modo) {
  const store = await cookies();
  if (!modo) return void store.delete(COOKIE_MODO);
  const https = (await headers()).get("x-forwarded-proto") === "https";
  store.set(COOKIE_MODO, modo, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: 365 * 86_400 });
}

export async function marcaGuardada(): Promise<string | undefined> {
  return (await cookies()).get(COOKIE_EQUIPO)?.value;
}

export async function forgetDevice() {
  (await cookies()).delete(COOKIE_EQUIPO);
}

/** «Ahora no» vale para esta sesión y como mucho un día: otro ingreso lo vuelve a recordar. */
export async function postponeEmail() {
  (await cookies()).set(COOKIE_LUEGO, sha256(await sessionToken()).slice(0, 16), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 86_400 });
}

export async function correoPospuesto(): Promise<boolean> {
  return (await cookies()).get(COOKIE_LUEGO)?.value === sha256(await sessionToken()).slice(0, 16);
}

export async function takeSessionCookie(): Promise<string | undefined> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  store.delete(COOKIE);
  return token;
}

export async function sessionToken(): Promise<string> {
  return (await cookies()).get(COOKIE)?.value ?? "";
}
