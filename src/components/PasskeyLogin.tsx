"use client";

import { esVersionVieja } from "@/components/VersionNueva";
import { useCallback, useEffect, useRef, useState } from "react";
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication } from "@simplewebauthn/browser";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { passkeyLoginAction, passkeyLoginOptionsAction } from "@/app/passkey-actions";

type Prepared = { options: PublicKeyCredentialRequestOptionsJSON; challengeId: string };

/**
 * Botón "Entrar con huella". Las opciones se piden ANTES del toque: iPhone solo deja abrir la huella
 * si se llama directo desde el toque, sin esperar al servidor en medio. Si algo falta, el botón no
 * se muestra y el ingreso con usuario y contraseña sigue igual.
 */
export default function PasskeyLogin() {
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const prepare = useCallback(async () => {
    if (!window.isSecureContext || !browserSupportsWebAuthn()) return;
    if (!(await platformAuthenticatorIsAvailable().catch(() => false))) return;
    const result = await passkeyLoginOptionsAction().catch((e) => void esVersionVieja(e));
    if (!alive.current || !result || !("options" in result)) return;
    setPrepared(result);
  }, []);

  useEffect(() => {
    alive.current = true;
    void prepare();
    // Las opciones vencen a los 5 minutos: se renuevan antes.
    const timer = window.setInterval(() => void prepare(), 4 * 60_000);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
    };
  }, [prepare]);

  if (!prepared) return null;

  async function enter() {
    if (!prepared || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await startAuthentication({ optionsJSON: prepared.options });
      const result = await passkeyLoginAction(prepared.challengeId, response);
      if ("ok" in result) {
        window.location.assign("/");
        return;
      }
      setMessage(result.error);
      setPrepared(null);
      void prepare();
    } catch (error) {
      if (esVersionVieja(error)) return;
      const name = error instanceof Error ? error.name : "";
      setMessage(name === "NotAllowedError" || name === "AbortError" ? "" : "No se pudo usar la huella en este equipo. Use su usuario y contraseña.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack passkey-login">
      <button type="button" className="button solid" onClick={enter} disabled={busy}>
        {busy ? "Verificando…" : "Entrar con huella o Face ID"}
      </button>
      {message && <p className="notice warn" role="alert">{message}</p>}
    </div>
  );
}
