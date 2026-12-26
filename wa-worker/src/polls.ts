// Encuesta nativa de WhatsApp bajo el recordatorio. El voto llega descifrado por Baileys (messages.update) y aquí solo
// se traduce a una de las tres opciones. El texto escrito por el paciente sigue funcionando igual.
import { randomBytes } from "node:crypto";
import { getAggregateVotesInPollMessage } from "@whiskeysockets/baileys";

export const POLL_QUESTION = "¿Confirma su asistencia?";
export const POLL_OPTIONS = ["Confirmar cita", "Reprogramar", "Cancelar cita"] as const;
export type PollOption = (typeof POLL_OPTIONS)[number];

export const newPollSecret = () => randomBytes(32);

export const pollContent = (secret: Uint8Array) => ({
  poll: { name: POLL_QUESTION, values: [...POLL_OPTIONS], selectableCount: 1, messageSecret: secret },
});

/** La encuesta tal como se envió, para que Baileys pueda descifrar el voto aunque haya perdido su copia del secreto. */
export const pollMessage = (secretB64: string, options: string[]) => ({
  messageContextInfo: { messageSecret: Buffer.from(secretB64, "base64") },
  pollCreationMessageV3: { name: POLL_QUESTION, selectableOptionsCount: 1, options: options.map((optionName) => ({ optionName })) },
});

/** Opción elegida según las huellas del voto. Null si quitó el voto o no coincide con ninguna. */
export function votedOption(update: unknown): PollOption | null {
  const votes = getAggregateVotesInPollMessage({
    message: { pollCreationMessageV3: { options: POLL_OPTIONS.map((optionName) => ({ optionName })) } },
    pollUpdates: [update as never],
  });
  const chosen = votes.filter((v) => v.voters.length > 0);
  if (chosen.length !== 1) return null;
  return POLL_OPTIONS.find((o) => o === chosen[0].name) ?? null;
}
