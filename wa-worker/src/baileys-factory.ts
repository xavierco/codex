// Única parte que toca la librería Baileys real. Las pruebas la sustituyen por un socket simulado.
import makeWASocket, { Browsers, useMultiFileAuthState } from "@whiskeysockets/baileys";
import pino from "pino";
import { pollMessage } from "./polls.js";
import type { SocketFactory } from "./sessions.js";
import type { Store } from "./store.js";

export const baileysFactory = (store?: Store): SocketFactory => async (clinicId, dir) => {
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  const sock = makeWASocket({
    auth: state,
    browser: Browsers.ubuntu("Citadent"),
    logger: pino({ level: "silent" }), // nunca se registran credenciales ni contenido
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    getMessage: async (key) => {
      const poll = key.id ? await store?.findPoll?.(clinicId, key.id).catch(() => null) : null;
      return poll ? pollMessage(poll.secretB64, poll.options) : undefined;
    },
  });
  return { sock: sock as never, saveCreds, paired: () => Boolean(state.creds.me?.id) };
};
