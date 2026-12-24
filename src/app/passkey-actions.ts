"use server";

import { revalidatePath } from "next/cache";
import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { SESSION_DAYS } from "@/lib/accounts";
import { UserError } from "@/lib/core";
import {
  finishPasskeyLogin, finishPasskeyRegistration, passkeysEnabled, removePasskey, startPasskeyLogin, startPasskeyRegistration,
} from "@/lib/passkeys";
import { requirePermiso } from "@/lib/guardas";
import { setSessionCookie } from "@/lib/session";
import type { FormState } from "@/app/actions";

type Failure = { error: string };

async function attempt<T>(fn: () => Promise<T>): Promise<T | Failure> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
}

/** Lo que llega del navegador no es de fiar: se revisa la forma antes de pasarlo a la librería. */
function looksLikeResponse(value: unknown, kind: "attestation" | "assertion"): boolean {
  if (!value || typeof value !== "object") return false;
  const v = value as { id?: unknown; response?: unknown };
  if (typeof v.id !== "string" || v.id.length > 1024 || !v.response || typeof v.response !== "object") return false;
  const r = v.response as Record<string, unknown>;
  const keys = kind === "attestation" ? ["clientDataJSON", "attestationObject"] : ["clientDataJSON", "authenticatorData", "signature"];
  return keys.every((k) => typeof r[k] === "string" && (r[k] as string).length < 20_000);
}

const BAD_RESPONSE = "No se pudo verificar la huella. Use su usuario y contraseña.";

export async function passkeyLoginOptionsAction(): Promise<{ disabled: true } | { options: PublicKeyCredentialRequestOptionsJSON; challengeId: string } | Failure> {
  if (!passkeysEnabled()) return { disabled: true };
  return attempt(() => startPasskeyLogin());
}

export async function passkeyLoginAction(challengeId: string, response: AuthenticationResponseJSON): Promise<{ ok: true } | Failure> {
  if (typeof challengeId !== "string" || !looksLikeResponse(response, "assertion")) return { error: BAD_RESPONSE };
  const result = await attempt(() => finishPasskeyLogin(challengeId, response, SESSION_DAYS));
  if (typeof result !== "string") return result;
  await setSessionCookie(result, SESSION_DAYS);
  return { ok: true };
}

export async function passkeyRegisterOptionsAction(password: string): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; challengeId: string } | Failure> {
  const user = await requirePermiso("passkeyRegisterOptionsAction");
  return attempt(() => startPasskeyRegistration(user, String(password ?? "")));
}

export async function passkeyRegisterAction(challengeId: string, response: RegistrationResponseJSON, name: string): Promise<{ ok: true } | Failure> {
  const user = await requirePermiso("passkeyRegisterAction");
  if (typeof challengeId !== "string" || !looksLikeResponse(response, "attestation")) return { error: "No se pudo registrar este equipo. Inténtelo de nuevo." };
  const result = await attempt(() => finishPasskeyRegistration(user, challengeId, response, String(name ?? "")));
  if (result && typeof result === "object" && "error" in result) return result;
  revalidatePath("/ajustes");
  return { ok: true };
}

export async function passkeyRemoveAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requirePermiso("passkeyRemoveAction");
  const result = await attempt(() => removePasskey(user, String(form.get("id") ?? "")));
  if (result && typeof result === "object" && "error" in result) return { error: result.error };
  revalidatePath("/ajustes");
  return { ok: "Equipo quitado." };
}
