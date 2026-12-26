// Marca en el id de los mensajes que envía el worker. Así, al volver como «fromMe» (eco, reconexión o reinicio),
// se distinguen de lo que recepción escribe a mano sin guardar nada más.
import { randomBytes } from "node:crypto";

const PREFIX = "3EB0C17ADE47"; // «3EB0» es el comienzo habitual de WhatsApp Web; lo demás es la marca

export const newMessageId = () => PREFIX + randomBytes(7).toString("hex").toUpperCase();
export const isWorkerMessageId = (id: string) => id.startsWith(PREFIX);
