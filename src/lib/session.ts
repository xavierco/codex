import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { hasUsers, SESSION_DAYS, userBySession } from "./accounts";
import type { User } from "./core";

const COOKIE = "odonto_sesion";

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  return token ? userBySession(token) : null;
}

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (user) return user;
  redirect((await hasUsers()) ? "/ingresar" : "/inicio");
}

/** Las páginas clínicas son solo del odontólogo. */
export async function requireDentistPage(): Promise<User> {
  const user = await requireUser();
  if (user.role !== "odontologo") redirect("/pacientes");
  return user;
}

export async function setSessionCookie(token: string, days: number = SESSION_DAYS) {
  const https = (await headers()).get("x-forwarded-proto") === "https";
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: https, path: "/", maxAge: days * 86_400 });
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
