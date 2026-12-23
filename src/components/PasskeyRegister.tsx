"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startRegistration } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { passkeyRegisterAction, passkeyRegisterOptionsAction } from "@/app/passkey-actions";
import PasswordInput from "@/components/PasswordInput";

type Prepared = { options: PublicKeyCredentialCreationOptionsJSON; challengeId: string };

/**
 * Registro en dos pasos: 1) contraseña y nombre, 2) un botón aparte que abre la huella directo
 * desde el toque (iPhone no permite abrirla después de esperar al servidor).
 */
export default function PasskeyRegister() {
  const router = useRouter();
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  async function step1(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setDone("");
    if (!window.isSecureContext || !browserSupportsWebAuthn() || !(await platformAuthenticatorIsAvailable().catch(() => false))) {
      setError("Este equipo no permite entrar con huella. Pruebe desde Chrome o Safari en su celular.");
      return;
    }
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const result = await passkeyRegisterOptionsAction(String(data.get("current") ?? ""));
      if ("error" in result) setError(result.error);
      else setPrepared(result);
    } finally {
      setBusy(false);
    }
  }

  async function step2() {
    if (!prepared || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await startRegistration({ optionsJSON: prepared.options });
      const result = await passkeyRegisterAction(prepared.challengeId, response, name);
      if ("error" in result) {
        setError(result.error);
      } else {
        setDone("Listo: este equipo ya puede entrar con huella o Face ID.");
        setPrepared(null);
        setName("");
        router.refresh();
      }
    } catch (e) {
      const kind = e instanceof Error ? e.name : "";
      if (kind === "InvalidStateError") setError("Este equipo ya estaba registrado.");
      else if (kind !== "NotAllowedError" && kind !== "AbortError") setError("No se pudo registrar este equipo.");
      setPrepared(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {!prepared ? (
        <form className="stack" onSubmit={step1}>
          <label>Nombre del equipo (opcional) <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Mi celular" /></label>
          <label>Contraseña actual <PasswordInput name="current" autoComplete="current-password" required /></label>
          <button className="button primary" disabled={busy}>{busy ? "Verificando…" : "Continuar"}</button>
        </form>
      ) : (
        <div className="stack">
          <p>Contraseña correcta. Ahora toque el botón y confirme con su huella, Face ID o el PIN del equipo.</p>
          <button type="button" className="button primary" onClick={step2} disabled={busy}>
            {busy ? "Esperando…" : "Registrar con huella o Face ID"}
          </button>
        </div>
      )}
      {error && <p className="notice warn" role="alert">{error}</p>}
      {done && <p className="notice ok" role="status">{done}</p>}
    </div>
  );
}
