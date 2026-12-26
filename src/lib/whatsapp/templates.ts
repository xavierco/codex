// Plantillas de WhatsApp Cloud API (categoría utility, idioma es). Textos exactos para aprobar en Meta.
// Las variables son texto plano: nunca llevan motivo de la cita ni nada clínico.

export type TemplateKind = "r24" | "r2" | "cancel";
export type TemplateVarName = "first" | "clinic" | "date" | "time";
export type ButtonAction = "confirm" | "camino" | "cancel" | "reprog" | "stop";

export type TemplateVars = { first: string; clinic: string; date?: string; time: string };

export type TemplateDef = {
  name: string;
  language: "es";
  category: "utility";
  text: string;
  /** Variables del body, en orden {{1}}..{{n}}. */
  vars: readonly TemplateVarName[];
  buttons: readonly { text: string; action: ButtonAction }[];
};

export const TEMPLATES: Record<TemplateKind, TemplateDef> = {
  r24: {
    name: "cita_recordatorio_24h",
    language: "es",
    category: "utility",
    text: "Reciba un cordial saludo, {{1}}.\n\nLe recordamos su cita en {{2}} el *{{3}}* a las *{{4}}*\n\n¿Nos confirma su asistencia? ¡Le esperamos!",
    vars: ["first", "clinic", "date", "time"],
    buttons: [
      { text: "Sí, asistiré", action: "confirm" },
      { text: "No podré ir", action: "cancel" },
      { text: "Dejar de recibir", action: "stop" },
    ],
  },
  r2: {
    name: "cita_recordatorio_2h",
    language: "es",
    category: "utility",
    text: "Reciba un cordial saludo, {{1}}.\n\nSu cita en {{2}} es hoy a las *{{3}}*\n\nSi ya viene en camino, le agradecemos avisarnos con el botón.",
    vars: ["first", "clinic", "time"],
    buttons: [
      { text: "Estoy en camino", action: "camino" },
      { text: "No podré ir", action: "cancel" },
    ],
  },
  cancel: {
    name: "cita_cancelada",
    language: "es",
    category: "utility",
    text: "Reciba un cordial saludo, {{1}}.\n\nLe informamos que su cita en {{2}} del *{{3}}* a las *{{4}}* fue cancelada\n\nPara acordar una nueva fecha, escríbanos o comuníquese con el consultorio.",
    vars: ["first", "clinic", "date", "time"],
    buttons: [],
  },
};

/** Textos y nombres para mostrárselos a Xavier y aprobarlos en Meta. */
export const TEMPLATE_TEXTS: Record<TemplateKind, { name: string; text: string; buttons: string[] }> = {
  r24: {
    name: TEMPLATES.r24.name,
    text: TEMPLATES.r24.text,
    buttons: TEMPLATES.r24.buttons.map((b) => b.text),
  },
  r2: {
    name: TEMPLATES.r2.name,
    text: TEMPLATES.r2.text,
    buttons: TEMPLATES.r2.buttons.map((b) => b.text),
  },
  cancel: {
    name: TEMPLATES.cancel.name,
    text: TEMPLATES.cancel.text,
    buttons: [],
  },
};

export type TemplatePayload = {
  messaging_product: "whatsapp";
  to: string;
  type: "template";
  biz_opaque_callback_data?: string;
  template: {
    name: string;
    language: { code: string };
    components: (
      | { type: "body"; parameters: { type: "text"; text: string }[] }
      | {
          type: "button";
          sub_type: "quick_reply";
          index: string;
          parameters: { type: "payload"; payload: string }[];
        }
    )[];
  };
};

const MAX_VAR_LENGTH = 60;

/** Quita saltos de línea, colapsa espacios repetidos y recorta a 60 caracteres. */
export function sanitizeVar(raw: string | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_VAR_LENGTH).trim();
}

export function buildTemplatePayload(
  kind: TemplateKind,
  to: string,
  vars: TemplateVars,
  outboundId: string,
): TemplatePayload {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(outboundId)) throw new Error("outboundId inválido para el payload del botón");
  const def = TEMPLATES[kind];
  if (def.vars.includes("date") && !vars.date) throw new Error(`la plantilla ${kind} requiere date`);

  const values: Record<TemplateVarName, string> = {
    first: sanitizeVar(vars.first) || "paciente",
    clinic: sanitizeVar(vars.clinic),
    date: sanitizeVar(vars.date),
    time: sanitizeVar(vars.time),
  };

  return {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: def.name,
      language: { code: process.env.WHATSAPP_TEMPLATE_LANG || "es" },
      components: [
        { type: "body", parameters: def.vars.map((k) => ({ type: "text", text: values[k] })) },
        // Meta rechaza componentes que la plantilla aprobada no tiene: solo con WHATSAPP_TEMPLATE_BUTTONS=true.
        ...(process.env.WHATSAPP_TEMPLATE_BUTTONS === "true" ? def.buttons : []).map((b, i) => ({
          type: "button" as const,
          sub_type: "quick_reply" as const,
          index: String(i),
          parameters: [{ type: "payload" as const, payload: `o:${outboundId}:${b.action}` }],
        })),
      ],
    },
  };
}
