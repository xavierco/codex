import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { saveRate } from "@/lib/rates";
import { dateKey } from "@/lib/time";
import { setupClinic } from "@/lib/accounts";
import { anotarFalla } from "@/lib/fallas";
import { OFRECER, sendMessage } from "@/lib/support/chat";
import { esCierreNatural, preguntaEstado, preguntaPendiente, sinAfirmarEstado } from "@/lib/support/preguntas";
import type { User } from "@/lib/core";

describe("preguntas sobre el estado de la plataforma", () => {
  it.each([
    "¿Algún problema recientemente?", "Algún problema recientemente", "algun problema", "¿Hay fallas?", "hay fallas",
    "¿Hay alguna falla?", "¿hubo fallas ayer?", "¿Está caído?", "esta caida la plataforma", "¿se cayó ayer?",
    "se cayo el sistema", "¿Funciona bien?", "¿todo funciona?", "¿Está funcionando todo?", "¿la plataforma funciona bien?",
    "¿Han tenido problemas?", "¿Cómo está la plataforma?", "como esta el sistema", "problemas recientes", "¿fallas?",
    "hola, ¿hay problemas?", "¿Hay alguna falla en la caja?", "¿falló algo ayer?", "¿el servidor está bien?",
  ])("se contesta con el registro: %s", (t) => expect(preguntaEstado(t)).not.toBeNull());

  it.each([
    "tengo un problema con la caja", "no me deja cobrar", "me sale un error", "hay un problema con mi cobro",
    "no funciona la agenda", "se me cayó el celular", "¿se cayó la corona?", "el sistema no me deja entrar",
    "ya funciona bien gracias", "funciona bien", "todo bien", "¿todo bien?", "¿cómo funciona la caja?",
    "¿funciona con whatsapp?", "¿cómo va mi solicitud?", "¿hay novedades?", "hay un error", "hay problemas con los cobros",
    "¿cómo está el paciente?", "se cayó la cita",
  ])("sigue su camino de siempre: %s", (t) => expect(preguntaEstado(t)).toBeNull());

  it("de la IA no sale ninguna afirmación sobre fallas", () => {
    expect(sinAfirmarEstado("No tengo registro de problemas recientes en esta conversación. ¿Qué pantalla te falla?")).toBe("¿Qué pantalla te falla?");
    expect(sinAfirmarEstado("No ha habido caídas. La plataforma está funcionando.\nAbre Caja y pulsa «Cobrar».")).toBe("Abre Caja y pulsa «Cobrar».");
    const pasos = "1. Abre Caja.\n2. Pulsa «Cobrar». Si hay algún problema, dime qué ves.";
    expect(sinAfirmarEstado(pasos)).toBe(pasos);
  });
});

describe("despedidas", () => {
  it.each([
    "No ninguno gracias", "ninguno", "No, gracias", "nada más", "Eso es todo", "todo bien", "listo gracias", "ok gracias",
    "perfecto", "no por ahora", "nada", "no, nada más, gracias", "Excelente, muchas gracias", "chao", "sí, eso es todo", "todo en orden",
  ])("es un cierre: %s", (t) => expect(esCierreNatural(t)).toBe(true));

  it.each([
    "no, gracias, pero...", "gracias, y otra cosa", "todo bien menos la caja", "ninguno de los pacientes aparece", "gracias",
    "ok", "no", "si gracias", "no, sigue igual", "no todavia", "perfecto, ahora como cobro", "todo bien?",
    "nada aparece en la agenda", "listo", "no gracias pero tengo una duda",
  ])("no es un cierre: %s", (t) => expect(esCierreNatural(t)).toBe(false));

  it("una pregunta concreta pendiente manda; «¿algo más?» no", () => {
    expect(preguntaPendiente("Abre Ajustes y pulsa «Guardar». ¿Te funcionó?")).toBe(true);
    expect(preguntaPendiente("¿Qué pantalla es?")).toBe(true);
    expect(preguntaPendiente("Ahora todo funciona. ¿Te ayudo con algo más?")).toBe(false);
    expect(preguntaPendiente("Hola. ¿En qué te ayudo?")).toBe(false);
    expect(preguntaPendiente("Listo.")).toBe(false);
  });
});

describe("en el chat", () => {
  let dueno: User;
  let otro: User;
  const usuario = async (username: string) => {
    const [u] = await sql<{ id: string; clinic_id: string; full_name: string; name: string }>(
      "select u.id, u.clinic_id, u.full_name, c.name from users u join clinics c on c.id=u.clinic_id where u.username=$1", [username],
    );
    return { id: u.id, clinicId: u.clinic_id, clinicName: u.name, fullName: u.full_name, username, role: "odontologo" } as User;
  };
  const decir = (user: User, texto: string, chatId?: string) => sendMessage(user, chatId ?? null, texto, {});

  beforeAll(async () => {
    process.env.DATA_DIR = "memory";
    delete process.env.DATABASE_URL;
    delete process.env.SUPPORT_AI_ENABLED;
    await setupClinic("Consultorio Uno", "J-1", { fullName: "Dra. Uno Ficticia", username: "uno", password: "clave-larga-2026" });
    await sql("insert into clinics (id, name, rif) values ('cli-dos','Consultorio Dos','J-2')");
    await sql("insert into users (id, clinic_id, username, full_name, role, password_hash) select 'usr-dos','cli-dos','dos','Dr. Dos Ficticio','odontologo', password_hash from users where username='uno'");
    dueno = await usuario("uno");
    otro = await usuario("dos");
    await saveRate(dueno, dateKey(), "200,50");
    await saveRate(otro, dateKey(), "200,50");
  });

  it("sin fallas contesta el registro y no gasta IA", async () => {
    const r = await decir(dueno, "¿Algún problema recientemente?");
    expect(r.respuesta).toMatch(/^No\. (En los últimos 7 días|Desde el .+, cuando empezó el registro,) tu consultorio no tiene fallas registradas y ahora todo funciona\./);
    expect(r.respuesta).toContain("¿Te ayudo con algo más?");
  });

  it("cuenta la falla en palabras normales, sin decir quién la tuvo, y no la ve otro consultorio", async () => {
    await anotarFalla({ tipo: "pantalla", codigo: "TypeError", ruta: "/caja", clinicId: dueno.clinicId, userId: dueno.id });
    await anotarFalla({ tipo: "pantalla", codigo: "TypeError", ruta: "/caja", clinicId: dueno.clinicId, userId: dueno.id });
    const r = await decir(dueno, "¿hay fallas?");
    expect(r.respuesta).toMatch(/La pantalla «Caja»: falló dos veces, la última hoy a las .+\. No se ha repetido desde entonces\./);
    expect(r.respuesta).not.toMatch(/Ficticia|TypeError|\.\./);
    expect((await decir(otro, "¿hay fallas?")).respuesta).not.toContain("Caja");
    // Contando un problema en esa pantalla se le dice una vez y sigue su camino.
    const nota = await decir(dueno, "no me deja cobrar");
    expect(nota.respuesta).toMatch(/^(.*\n)?Tengo una falla registrada en la pantalla «Caja»\. Falló dos veces/);
  });

  it("«no ninguno gracias» despide y después sigue normal", async () => {
    const uno = await decir(otro, "¿funciona bien?");
    const adios = await decir(otro, "No ninguno gracias", uno.chatId);
    expect(adios.respuesta).toMatch(/(buen día|buena tarde|buena noche)! ?.*Aquí estamos cuando nos necesites\.$|(buen día|buena tarde|buena noche)\. Aquí estamos cuando nos necesites\.$/);
    expect((await decir(otro, "¿está caído?", uno.chatId)).respuesta).toContain("todo funciona");
  });

  it("después de ofrecer soporte, «no, gracias» se despide sin abrir solicitud", async () => {
    const uno = await decir(otro, "¿funciona bien?");
    await sql("insert into support_messages (id, chat_id, role, body, created_at) values ('m_zz_oferta', $1, 'ayuda', $2, now() + interval '1 second')", [uno.chatId, OFRECER]);
    const antes = await sql("select 1 from support_tickets where clinic_id=$1", [otro.clinicId]);
    expect((await decir(otro, "no, gracias", uno.chatId)).respuesta).toContain("Aquí estamos cuando nos necesites.");
    expect(await sql("select 1 from support_tickets where clinic_id=$1", [otro.clinicId])).toHaveLength(antes.length);
  });

  it("si se acaba de preguntar «¿Te funcionó?», «no» no despide", async () => {
    const uno = await decir(otro, "¿funciona bien?");
    await sql("insert into support_messages (id, chat_id, role, body, created_at) values ('m_zz_pregunta', $1, 'ayuda', 'Pulsa «Guardar». ¿Te funcionó?', now() + interval '1 second')", [uno.chatId]);
    const r = await decir(otro, "no, gracias", uno.chatId);
    expect(r.respuesta).not.toContain("Aquí estamos cuando nos necesites.");
  });
});
