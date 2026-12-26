// Única parte que toca la librería Baileys real. Las pruebas la sustituyen por un socket simulado.
import makeWASocket, { Browsers, useMultiFileAuthState } from "@whiskeysockets/baileys";
import pino from "pino";
import type { SocketFactory } from "./sessions.js";

export const baileysFactory: SocketFactory = async (_clinicId, dir) => {
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  const sock = makeWASocket({
    auth: state,
    browser: Browsers.ubuntu("Citadent"),
    logger: pino({ level: "silent" }), // nunca se registran credenciales ni contenido
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  return { sock: sock as never, saveCreds, paired: () => Boolean(state.creds.me?.id) };
};
