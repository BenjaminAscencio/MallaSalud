// src/lib/ivr/voiceAgent.ts

import { GoogleGenAI, Type } from "@google/genai";
import {
  normalizarRut,
  extraerFragmentoNumericoRut,
  normalizarHora,
  detectarEspecialidad,
  detectarFranja,
  nombreEspecialidadLegible,
  nombreFranjaLegible,
  verificarOAgendarPorVoz,
  obtenerOpcionesPorFranjaPorVoz,
  consultarDisponibilidadPorFranja,
  confirmarBloqueSugeridoPorVoz,
  reagendarCancelandoAnteriorPorVoz,
  cancelarCitaActivaPorVoz,
} from "./ivrScheduleService";
import {
  IvrCallSession,
  IvrCallSmsContext,
  IvrExpectedInput,
  IvrFranja,
  IvrFranjaOption,
  IvrStep,
  IvrTranscriptEntry,
  VerificarOAgendarResult,
  VoiceAgentResult,
} from "@/shared/types/ivr";
import { Especialidad } from "@prisma/client";
import { formatearRut, validarRut } from "@/shared/utils/rut";

// ====================================================================
// MENSAJES BASE Y STORE EN MEMORIA POR CallSid
// ====================================================================

export const BIENVENIDA_IVR =
  "Hola, bienvenido al consultorio MallaSalud. Si prefiere usar solo el teclado, presione 1 para pedir hora o 2 para anular. Si prefiere hablarme, dígame su RUT y la hora o especialidad que necesita.";

interface GlobalIvrStore {
  callSessions: Map<string, IvrCallSession>;
}

declare global {
  // eslint-disable-next-line no-var
  var __IVR_STORE__: GlobalIvrStore | undefined;
}

function getIvrStore(): GlobalIvrStore {
  if (!globalThis.__IVR_STORE__) {
    globalThis.__IVR_STORE__ = {
      callSessions: new Map<string, IvrCallSession>(),
    };
  }
  return globalThis.__IVR_STORE__;
}

export function getOrCreateIvrSession(callSid: string): IvrCallSession {
  const store = getIvrStore();
  let session = store.callSessions.get(callSid);
  if (!session) {
    session = {
      callSid,
      transcript: [],
      step: "INICIO",
      startedAt: Date.now(),
      lastActivityAt: Date.now(),
      status: "in-progress",
    };
    store.callSessions.set(callSid, session);
  }
  return session;
}

export function addIvrTranscriptEntry(
  callSid: string,
  speaker: "user" | "bot" | "system",
  text: string
): IvrTranscriptEntry {
  const session = getOrCreateIvrSession(callSid);
  const entry: IvrTranscriptEntry = {
    id: `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    speaker,
    text,
    timestamp: Date.now(),
  };
  session.transcript.push(entry);
  session.lastActivityAt = Date.now();
  return entry;
}

export function updateIvrSession(
  callSid: string,
  updates: Partial<IvrCallSession>
): IvrCallSession {
  const session = getOrCreateIvrSession(callSid);
  Object.assign(session, updates, { lastActivityAt: Date.now() });
  return session;
}

export function getAllIvrSessions(): IvrCallSession[] {
  const store = getIvrStore();
  return Array.from(store.callSessions.values()).sort(
    (a, b) => b.lastActivityAt - a.lastActivityAt
  );
}

export function clearIvrSessions(): void {
  const store = getIvrStore();
  store.callSessions.clear();
}

export function iniciarBienvenidaIvr(
  callSid: string,
  telefonoLlamada?: string
): IvrCallSession {
  const store = getIvrStore();
  store.callSessions.delete(callSid);
  const session = getOrCreateIvrSession(callSid);
  session.step = "INICIO";
  session.modoInteraccion = undefined;
  session.modoTeclado = undefined;
  session.erroresConsecutivos = 0;
  if (telefonoLlamada) {
    session.telefonoLlamada = telefonoLlamada;
  }
  session.ultimoMensajeBot = BIENVENIDA_IVR;
  addIvrTranscriptEntry(callSid, "system", "Llamada conectada con Twilio.");
  addIvrTranscriptEntry(callSid, "bot", BIENVENIDA_IVR);
  return session;
}

export function esModoTeclado(session: IvrCallSession): boolean {
  return (
    session.modoInteraccion === "TECLADO" ||
    (session.modoInteraccion === undefined && Boolean(session.modoTeclado))
  );
}

function getSmsContext(session: IvrCallSession): IvrCallSmsContext {
  return {
    callSid: session.callSid,
    telefonoLlamada: session.telefonoLlamada,
  };
}

// ====================================================================
// UTILIDADES LINGÜÍSTICAS, DTMF Y ESTADO
// ====================================================================

export function deletrearCodigoReserva(codigo: string): string {
  return codigo
    .toUpperCase()
    .split("")
    .map((ch) => (ch === "-" ? "guion" : ch))
    .join(", ");
}

export function convertirDigitosDtmfARut(digitsRaw: string): string | null {
  const cleaned = digitsRaw.replace(/#/g, "").trim().toUpperCase();
  if (cleaned.length < 7 || cleaned.length > 9) return null;

  const cuerpo = cleaned.slice(0, -1).replace(/\*/g, "");
  const ultimo = cleaned.slice(-1);

  if (!/^\d{6,8}$/.test(cuerpo)) return null;

  if (ultimo === "*" && validarRut(`${cuerpo}-K`)) {
    return `${cuerpo}-K`;
  }
  if (/^\d$/.test(ultimo) && validarRut(`${cuerpo}-${ultimo}`)) {
    return `${cuerpo}-${ultimo}`;
  }
  if (ultimo === "0" && validarRut(`${cuerpo}-K`)) {
    return `${cuerpo}-K`;
  }
  return null;
}

function stepToExpectedInput(step?: IvrStep): IvrExpectedInput {
  switch (step) {
    case "ESPERANDO_RUT":
      return "rut";
    case "ESPERANDO_ESPECIALIDAD":
    case "ESPERANDO_FRANJA":
    case "ELIGIENDO_HORA_FRANJA":
    case "ELIGIENDO_HORA_REAGENDAMIENTO":
      return "menu";
    case "CONFIRMANDO_SUGERENCIA":
    case "CONFIRMANDO_REAGENDAMIENTO":
    case "COMPLETADO":
      return "confirmation";
    default:
      return "open";
  }
}

function formatVocativo(nombre?: string, esAdultoMayor?: boolean): string {
  if (!nombre) return "";
  return esAdultoMayor ? `Don o Señora ${nombre}` : nombre;
}

function normalizarPlano(text: string): string {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.,;!?¿¡]/g, " ")
    .trim();
}

export function esSolicitudRepeticion(text: string): boolean {
  const raw = normalizarPlano(text);
  return /\b(puede repetir|puedes repetir|repite|repiteme|repetir|no escuche|no te escuche|como dijo|otra vez|de nuevo)\b/i.test(
    raw
  );
}

export function esAceptacionOConfirmacion(text: string): boolean {
  if (!text) return false;
  const raw = normalizarPlano(text);

  if (
    /\b(no|nop|para nada|rechazo|no me sirve|muy tarde|muy temprano|no puedo|mala hora)\b/i.test(
      raw
    )
  ) {
    return false;
  }

  const patronesAfirmativos = [
    /\bsi\b/i,
    /\bsi+\b/i,
    /\bsi po\b/i,
    /\bsipo\b/i,
    /\bvale\b/i,
    /\bdale\b/i,
    /\bbueno\b/i,
    /\bbien\b/i,
    /\bok\b/i,
    /\boka\b/i,
    /\bokay\b/i,
    /\bya\b/i,
    /\bya po\b/i,
    /\byapo\b/i,
    /\bperfecto\b/i,
    /\bclaro\b/i,
    /\bobvio\b/i,
    /\bme parece\b/i,
    /\bme parece bien\b/i,
    /\bde acuerdo\b/i,
    /\bpor favor\b/i,
    /\bporfa\b/i,
    /\besta bien\b/i,
    /\bme sirve\b/i,
    /\bla tomo\b/i,
    /\btomala\b/i,
    /\bagendala\b/i,
    /\bagendar\b/i,
    /\bconfirmo\b/i,
    /\bconfirmar\b/i,
    /\bacepto\b/i,
    /\banotame\b/i,
    /\blisto\b/i,
    /\bexcelente\b/i,
  ];

  return patronesAfirmativos.some((p) => p.test(raw));
}

function esRechazo(text: string): boolean {
  if (!text) return false;
  const raw = normalizarPlano(text);
  return /\b(no|nop|mantener|manten|prefiero mantener|dejala asi|dejarla asi|ninguna|no gracias|rechazo)\b/i.test(
    raw
  );
}

function esIntencionCancelacion(text: string): boolean {
  if (!text) return false;
  const raw = normalizarPlano(text);
  const quiereAnular = /\b(anul\w*|cancel\w*|suspend\w*|dar de baja|borr\w*|elimin\w*)\b/i.test(raw);
  const quiereReagendar = /\b(reagend\w*|cambi\w*|mover\w*|otra hora|otro horario|nueva hora|nuevo horario)\b/i.test(raw);
  const niegaAnular =
    /\b(no\s+(quiero|deseo|voy a|necesito)|prefiero\s+no|mejor\s+no)\s+(anul\w*|cancel\w*)\b/i.test(
      raw
    );
  return quiereAnular && !quiereReagendar && !niegaAnular;
}

function promptMenuEspecialidad(vocativo: string, esTeclado: boolean): string {
  const saludo = vocativo ? `Hola ${vocativo}. ` : "";
  if (esTeclado) {
    return `${saludo}Para elegir especialidad, presione 1 para Medicina General, 2 para Urgencia Dental, o 3 para Matronería.`;
  }
  return `${saludo}¿Para qué especialidad necesita su hora? Tenemos Medicina General, Urgencia Dental o Matronería.`;
}

function promptMenuFranjas(especialidadNombre: string, esTeclado: boolean): string {
  if (esTeclado) {
    return `Perfecto, ${especialidadNombre}. Presione 1 para mañana temprano, 2 para media mañana, 3 para la tarde, o 4 para la primera hora disponible.`;
  }
  return `Perfecto, ${especialidadNombre}. ¿Qué horario prefiere? Puede decirme una hora exacta, o elegir mañana temprano, media mañana, la tarde, o la primera hora disponible.`;
}

function construirMensajeConfirmado(res: VerificarOAgendarResult, esTeclado: boolean): string {
  const voc = formatVocativo(res.pacienteNombre, res.esAdultoMayor);
  const codigo = res.codigoReserva || "";
  const boxTxt = res.boxNumero ? ` en ${res.boxNumero}` : "";
  const extra = esTeclado
    ? " Presione 9 si desea repetir su código, 0 para otra gestión, o puede colgar. ¡Que tenga un buen día!"
    : " ¡Que tenga un excelente día!";
  return `Perfecto ${voc}, su cita para el RUT ${res.rut} ha quedado confirmada a las ${res.horaConfirmada} en ${res.especialidadNombre}${boxTxt}, con código ${codigo}. Le enviaremos un mensaje de texto con su ticket de atención.${extra}`;
}

function limpiarSugerenciasSession(callSid: string, codigoReserva?: string) {
  updateIvrSession(callSid, {
    step: "COMPLETADO",
    estadoCita: "AGENDADO",
    status: "completed",
    erroresConsecutivos: 0,
    horaSolicitada: undefined,
    horaSugerida: undefined,
    bloqueSugeridoId: undefined,
    horaSugeridaAntes: undefined,
    bloqueSugeridoAntesId: undefined,
    horaSugeridaDespues: undefined,
    bloqueSugeridoDespuesId: undefined,
    citaExistenteId: undefined,
    horaExistente: undefined,
    citaExistenteCodigo: undefined,
    bloqueReagendarId: undefined,
    horaReagendar: undefined,
    opcionesReagendar: undefined,
    opcionesFranja: undefined,
    codigoReserva,
  });
}

function resetErroresIvr(callSid: string): void {
  updateIvrSession(callSid, { erroresConsecutivos: 0 });
}

function registrarErrorIvrYResponder(
  callSid: string,
  baseReply: string,
  step: IvrStep,
  expectedInput: IvrExpectedInput,
  extra?: Partial<VoiceAgentResult>
): VoiceAgentResult {
  const session = getOrCreateIvrSession(callSid);
  const intentos = (session.erroresConsecutivos || 0) + 1;
  if (intentos >= 3) {
    updateIvrSession(callSid, {
      step: "COMPLETADO",
      status: "completed",
      erroresConsecutivos: intentos,
    });
    return {
      replyText:
        "Disculpe, no logré captar su respuesta tras varios intentos. Puede volver a comunicarse con CESFAM MallaSalud cuando lo necesite. ¡Que tenga un buen día!",
      shouldHangup: true,
      engineUsed: extra?.engineUsed || "local_fallback",
      expectedInput: "confirmation",
      step: "COMPLETADO",
      reservaData: extra?.reservaData,
    };
  }

  updateIvrSession(callSid, {
    step,
    erroresConsecutivos: intentos,
  });
  return {
    replyText: baseReply,
    shouldHangup: false,
    engineUsed: extra?.engineUsed || "local_fallback",
    expectedInput,
    step,
    reservaData: extra?.reservaData,
  };
}

function responderNoInscritoRescatable(
  callSid: string,
  res: VerificarOAgendarResult,
  esTeclado: boolean,
  engineUsed: VoiceAgentResult["engineUsed"]
): VoiceAgentResult {
  updateIvrSession(callSid, {
    rut: undefined,
    rutParcial: undefined,
    estadoCita: "NO_INSCRITO",
  });
  const reply = esTeclado
    ? `El RUT ${res.rut} no aparece inscrito en nuestro centro de salud. Si se equivocó en un dígito, marque nuevamente su RUT completo seguido de numeral, o acérquese a ventanilla SOME.`
    : `El RUT ${res.rut} no aparece inscrito en nuestro centro de salud. Si se escuchó mal un dígito, dígame su RUT nuevamente con calma, o acérquese a ventanilla SOME.`;
  return registrarErrorIvrYResponder(callSid, reply, "ESPERANDO_RUT", "rut", {
    engineUsed,
    reservaData: res,
  });
}

function construirMensajeHoraOcupada(res: VerificarOAgendarResult, esTeclado: boolean): string {
  const vocativo = res.pacienteNombre ? `Hola ${formatVocativo(res.pacienteNombre, res.esAdultoMayor)}, ` : "";
  if (res.horaSugeridaAntes && res.horaSugeridaDespues) {
    if (esTeclado) {
      return `${vocativo}la hora de las ${res.horaSolicitada} en ${res.especialidadNombre} ya está ocupada. Puedo ofrecerle antes a las ${res.horaSugeridaAntes} presionando 1, o después a las ${res.horaSugeridaDespues} presionando 2, con ${res.profesionalNombre}.`;
    }
    return `${vocativo}la hora de las ${res.horaSolicitada} en ${res.especialidadNombre} ya está ocupada. Puedo ofrecerle antes a las ${res.horaSugeridaAntes}, o después a las ${res.horaSugeridaDespues}, con ${res.profesionalNombre}. ¿Cuál prefiere agendar?`;
  }
  const unica = res.horaSugeridaDespues || res.horaSugeridaAntes || res.horaSugerida;
  if (esTeclado) {
    return `${vocativo}la hora de las ${res.horaSolicitada} en ${res.especialidadNombre} ya está tomada, pero tengo disponible a las ${unica} con ${res.profesionalNombre}. Presione 1 para confirmar o 2 para elegir otra hora.`;
  }
  return `${vocativo}la hora de las ${res.horaSolicitada} en ${res.especialidadNombre} ya está tomada, pero tengo disponible a las ${unica} con ${res.profesionalNombre}. ¿Desea agendar esa hora?`;
}

function esConsultaDisponibilidad(text: string): boolean {
  if (!text) return false;
  const raw = normalizarPlano(text);
  return /\b(que\s+horas?\s+(tienen?|hay|quedan)|horarios?\s+disponibles?|horas?\s+disponibles?|que\s+horarios?\s+hay|cuando\s+tienen?\s+hora|ver\s+disponibilidad|consultar\s+disponibilidad|cuales\s+horas?\s+quedan|que\s+hay\s+(en\s+la|para\s+la)\s+(manana|tarde))\b/i.test(
    raw
  );
}

function construirMensajeCitaDuplicada(
  res: VerificarOAgendarResult,
  esTeclado: boolean,
  horaExplicita?: string
): string {
  const voc = formatVocativo(res.pacienteNombre, res.esAdultoMayor);
  if (horaExplicita && res.horaReagendar && res.bloqueReagendarId) {
    const difiere = horaExplicita !== res.horaReagendar;
    if (esTeclado) {
      if (difiere) {
        return `Hola ${voc}, ya tiene una cita médica agendada para hoy a las ${res.horaExistente} en ${res.especialidadNombre}, código ${res.codigoReserva}. La hora de las ${horaExplicita} no está disponible, pero puedo ofrecerle las ${res.horaReagendar}. Presione 1 para reagendar para las ${res.horaReagendar}, presione 2 para cancelar su hora actual, o presione 3 para mantenerla.`;
      }
      return `Hola ${voc}, ya tiene una cita médica agendada para hoy a las ${res.horaExistente} en ${res.especialidadNombre}, código ${res.codigoReserva}. Presione 1 para reagendar para las ${res.horaReagendar}, presione 2 para cancelar su hora actual, o presione 3 para mantenerla.`;
    }
    if (difiere) {
      return `Hola ${voc}, ya tiene una cita médica agendada para hoy a las ${res.horaExistente} en ${res.especialidadNombre}, código ${res.codigoReserva}. La hora de las ${horaExplicita} no está disponible, pero tengo libre a las ${res.horaReagendar}. ¿Desea anular la anterior de las ${res.horaExistente} y reagendar para las ${res.horaReagendar}, cancelar su hora actual, o prefiere mantenerla?`;
    }
    return `Hola ${voc}, ya tiene una cita médica agendada para hoy a las ${res.horaExistente} en ${res.especialidadNombre}, código ${res.codigoReserva}. ¿Desea anular la anterior de las ${res.horaExistente} y reagendar para las ${res.horaReagendar}, cancelar su hora actual, o prefiere mantenerla?`;
  }

  if (esTeclado) {
    return `Hola ${voc}, ya tiene una cita médica agendada para hoy a las ${res.horaExistente} en ${res.especialidadNombre}, código ${res.codigoReserva}, y solo se permite una por día. Presione 1 para reagendar en otro horario, presione 2 para cancelar su hora actual, o presione 3 para mantenerla.`;
  }
  return `Hola ${voc}, ya tiene una cita médica agendada para hoy a las ${res.horaExistente} en ${res.especialidadNombre}, código ${res.codigoReserva}, y solo se permite una por día. ¿Desea reagendar en otro horario, cancelar su hora actual, o mantenerla?`;
}

function construirMenuOpcionesReagendamiento(
  opciones: IvrFranjaOption[],
  esTeclado: boolean
): string {
  if (esTeclado) {
    const lista = opciones.map((o, i) => `presione ${i + 1} para las ${o.hora}`).join(", ");
    return `Horarios disponibles para reagendar: ${lista}, o presione 0 para volver.`;
  }
  const lista = opciones.map((o) => o.hora).join(", ");
  return `Tengo estos horarios disponibles para reagendar: ${lista}. ¿Cuál de estas horas prefiere?`;
}

function guardarPendienteReagendamientoSession(
  callSid: string,
  res: VerificarOAgendarResult,
  horaExplicita?: string
) {
  updateIvrSession(callSid, {
    step: "CONFIRMANDO_REAGENDAMIENTO",
    estadoCita: "CITA_DUPLICADA",
    rut: res.rut,
    pacienteNombre: res.pacienteNombre,
    esAdultoMayor: res.esAdultoMayor,
    especialidad: res.especialidad,
    especialidadConfirmada: true,
    horaSolicitada: horaExplicita,
    citaExistenteId: res.citaExistenteId,
    horaExistente: res.horaExistente,
    citaExistenteCodigo: res.codigoReserva,
    bloqueReagendarId: res.bloqueReagendarId,
    horaReagendar: res.horaReagendar,
    opcionesReagendar: res.opcionesReagendar,
  });
}

// ====================================================================
// ACCIONES TRANSVERSALES COMPARTIDAS (VOZ + TECLADO + GEMINI)
// ====================================================================

async function resolverHoraDirectaPorVoz(
  callSid: string,
  rutInput: string,
  horaInput: string,
  espInput: Especialidad | undefined,
  engineUsed: VoiceAgentResult["engineUsed"]
): Promise<VoiceAgentResult> {
  const session = getOrCreateIvrSession(callSid);
  const esTeclado = esModoTeclado(session);
  const res = await verificarOAgendarPorVoz(
    rutInput,
    horaInput,
    espInput || Especialidad.MEDICINA_GENERAL,
    getSmsContext(session)
  );

  if (res.status === "NO_INSCRITO") {
    return responderNoInscritoRescatable(callSid, res, esTeclado, engineUsed);
  }

  if (res.status === "CITA_DUPLICADA") {
    resetErroresIvr(callSid);
    guardarPendienteReagendamientoSession(callSid, res, horaInput);
    return {
      replyText: construirMensajeCitaDuplicada(res, esTeclado, horaInput),
      shouldHangup: false,
      engineUsed,
      expectedInput: "confirmation",
      step: "CONFIRMANDO_REAGENDAMIENTO",
      reservaData: res,
    };
  }

  if (res.status === "AGENDADO") {
    limpiarSugerenciasSession(callSid, res.codigoReserva);
    updateIvrSession(callSid, {
      rut: res.rut,
      pacienteNombre: res.pacienteNombre,
      esAdultoMayor: res.esAdultoMayor,
    });
    return {
      replyText: construirMensajeConfirmado(res, esTeclado),
      shouldHangup: !esTeclado,
      engineUsed,
      expectedInput: "confirmation",
      step: "COMPLETADO",
      reservaData: res,
    };
  }

  if (
    res.status === "OCUPADO" &&
    (res.horaSugerida || res.horaSugeridaAntes || res.horaSugeridaDespues)
  ) {
    resetErroresIvr(callSid);
    updateIvrSession(callSid, {
      step: "CONFIRMANDO_SUGERENCIA",
      rut: res.rut,
      horaSugerida: res.horaSugerida,
      bloqueSugeridoId: res.bloqueSugeridoId,
      horaSugeridaAntes: res.horaSugeridaAntes,
      bloqueSugeridoAntesId: res.bloqueSugeridoAntesId,
      horaSugeridaDespues: res.horaSugeridaDespues,
      bloqueSugeridoDespuesId: res.bloqueSugeridoDespuesId,
      horaSolicitada: res.horaSolicitada,
      pacienteNombre: res.pacienteNombre,
      profesionalNombre: res.profesionalNombre,
      especialidad: res.especialidad,
      esAdultoMayor: res.esAdultoMayor,
    });
    return {
      replyText: construirMensajeHoraOcupada(res, esTeclado),
      shouldHangup: false,
      engineUsed,
      expectedInput: "confirmation",
      step: "CONFIRMANDO_SUGERENCIA",
      reservaData: res,
    };
  }

  updateIvrSession(callSid, {
    especialidadConfirmada: false,
    horaSolicitada: undefined,
    franjaSeleccionada: undefined,
    pacienteNombre: res.pacienteNombre,
    esAdultoMayor: res.esAdultoMayor,
  });
  return registrarErrorIvrYResponder(
    callSid,
    `Lo lamento ${formatVocativo(res.pacienteNombre, res.esAdultoMayor) || ""}, no quedan horas disponibles para hoy en ${res.especialidadNombre}. ${promptMenuEspecialidad("", esTeclado)}`,
    "ESPERANDO_ESPECIALIDAD",
    "menu",
    { engineUsed, reservaData: res }
  );
}

async function resolverOpcionesFranja(
  callSid: string,
  rutInput: string,
  espInput: Especialidad | undefined,
  franja: IvrFranja,
  engineUsed: VoiceAgentResult["engineUsed"]
): Promise<VoiceAgentResult> {
  const session = getOrCreateIvrSession(callSid);
  const esTeclado = esModoTeclado(session);
  const esp = espInput || Especialidad.MEDICINA_GENERAL;
  const res = await obtenerOpcionesPorFranjaPorVoz(rutInput, esp, franja);

  if (res.status === "NO_INSCRITO") {
    return responderNoInscritoRescatable(
      callSid,
      { rut: res.rut, status: "NO_INSCRITO" },
      esTeclado,
      engineUsed
    );
  }

  if (res.status === "CITA_DUPLICADA" && res.duplicada) {
    resetErroresIvr(callSid);
    guardarPendienteReagendamientoSession(callSid, res.duplicada);
    return {
      replyText: construirMensajeCitaDuplicada(res.duplicada, esTeclado),
      shouldHangup: false,
      engineUsed,
      expectedInput: "confirmation",
      step: "CONFIRMANDO_REAGENDAMIENTO",
      reservaData: res.duplicada,
    };
  }

  if (res.status === "SIN_DISPONIBILIDAD" || res.opciones.length === 0) {
    if (res.otrasFranjasDisponibles.length > 0) {
      resetErroresIvr(callSid);
      updateIvrSession(callSid, { step: "ESPERANDO_FRANJA", especialidad: esp, especialidadConfirmada: true });

      if (esTeclado) {
        const etiquetaNum = (f: IvrFranja) =>
          f === "MANANA"
            ? "1 para mañana temprano"
            : f === "MEDIA_MANANA"
            ? "2 para media mañana"
            : "3 para la tarde";
        const altTxt = res.otrasFranjasDisponibles.map(etiquetaNum).join(", o ");
        return {
          replyText: `Lo lamento, no quedan cupos en ${res.franjaNombre} para ${res.especialidadNombre}. Tengo disponibilidad en otras franjas: presione ${altTxt}.`,
          shouldHangup: false,
          engineUsed,
          expectedInput: "menu",
          step: "ESPERANDO_FRANJA",
        };
      }

      const etiquetaVoz = (f: IvrFranja) =>
        f === "MANANA"
          ? "mañana temprano"
          : f === "MEDIA_MANANA"
          ? "media mañana"
          : "la tarde";
      const altTxtVoz = res.otrasFranjasDisponibles.map(etiquetaVoz).join(", o ");
      return {
        replyText: `Lo lamento, no quedan cupos en ${res.franjaNombre} para ${res.especialidadNombre}. Tengo disponibilidad en ${altTxtVoz}. ¿Cuál horario prefiere?`,
        shouldHangup: false,
        engineUsed,
        expectedInput: "menu",
        step: "ESPERANDO_FRANJA",
      };
    }

    updateIvrSession(callSid, {
      especialidadConfirmada: false,
      horaSolicitada: undefined,
      franjaSeleccionada: undefined,
    });
    return registrarErrorIvrYResponder(
      callSid,
      `Lo lamento ${formatVocativo(res.pacienteNombre, res.esAdultoMayor) || ""}, no nos quedan horas disponibles para hoy en ${res.especialidadNombre}. ${promptMenuEspecialidad("", esTeclado)}`,
      "ESPERANDO_ESPECIALIDAD",
      "menu",
      { engineUsed }
    );
  }

  resetErroresIvr(callSid);
  updateIvrSession(callSid, {
    step: "ELIGIENDO_HORA_FRANJA",
    rut: res.rut,
    pacienteNombre: res.pacienteNombre,
    esAdultoMayor: res.esAdultoMayor,
    especialidad: res.especialidad,
    especialidadConfirmada: true,
    franjaSeleccionada: franja,
    opcionesFranja: res.opciones,
    horaSolicitada: undefined,
  });

  if (esTeclado) {
    const listaOpciones = res.opciones
      .map((o, i) => `presione ${i + 1} para las ${o.hora}`)
      .join(", ");

    return {
      replyText: `En ${res.franjaNombre} para ${res.especialidadNombre} tengo disponible: ${listaOpciones}, o presione 0 para elegir otra franja.`,
      shouldHangup: false,
      engineUsed,
      expectedInput: "menu",
      step: "ELIGIENDO_HORA_FRANJA",
    };
  }

  const horasVoz = res.opciones.map((o) => `a las ${o.hora}`);
  const listaVoz =
    horasVoz.length === 1
      ? horasVoz[0]
      : `${horasVoz.slice(0, -1).join(", ")} o ${horasVoz[horasVoz.length - 1]}`;

  return {
    replyText: `En ${res.franjaNombre} para ${res.especialidadNombre} tengo disponible ${listaVoz}. ¿Cuál de estas horas prefiere, o desea revisar otro horario?`,
    shouldHangup: false,
    engineUsed,
    expectedInput: "menu",
    step: "ELIGIENDO_HORA_FRANJA",
  };
}

async function confirmarBloqueYResponder(
  callSid: string,
  bloqueId: string,
  rut: string,
  engineUsed: VoiceAgentResult["engineUsed"] = "fast_confirmation"
): Promise<VoiceAgentResult> {
  const session = getOrCreateIvrSession(callSid);
  const esTeclado = esModoTeclado(session);
  const res = await confirmarBloqueSugeridoPorVoz(bloqueId, rut, getSmsContext(session));
  limpiarSugerenciasSession(callSid, res.codigoReserva);
  return {
    replyText: construirMensajeConfirmado(res, esTeclado),
    shouldHangup: !esTeclado,
    engineUsed,
    expectedInput: "confirmation",
    step: "COMPLETADO",
    reservaData: res,
  };
}

async function manejarSolicitudCancelacionVoz(
  callSid: string,
  rutInput: string,
  esp?: Especialidad
): Promise<VoiceAgentResult> {
  const session = getOrCreateIvrSession(callSid);
  const esTeclado = esModoTeclado(session);
  const res = await cancelarCitaActivaPorVoz(rutInput, esp, getSmsContext(session));
  const vocativo = formatVocativo(res.pacienteNombre, res.esAdultoMayor);

  if (res.status === "NO_INSCRITO") {
    updateIvrSession(callSid, { intentCancelacion: true });
    return responderNoInscritoRescatable(callSid, res, esTeclado, "local_fallback");
  }

  if (res.status === "CANCELADO") {
    updateIvrSession(callSid, {
      step: "COMPLETADO",
      estadoCita: "CANCELADO",
      status: "completed",
      intentCancelacion: false,
      erroresConsecutivos: 0,
      codigoReserva: res.codigoReserva,
      pacienteNombre: res.pacienteNombre,
    });
    return {
      replyText: `Listo ${vocativo}, su cita de las ${res.horaExistente} en ${res.especialidadNombre} (código ${res.codigoReserva}) fue anulada oportunamente sin registrar inasistencia, y enviamos un SMS de respaldo. Que tenga un buen día.`,
      shouldHangup: true,
      engineUsed: "fast_confirmation",
      step: "COMPLETADO",
      reservaData: res,
    };
  }

  if (res.status === "CANCELACION_EXPIRADA") {
    if (session.citaExistenteId) {
      resetErroresIvr(callSid);
      updateIvrSession(callSid, { step: "CONFIRMANDO_REAGENDAMIENTO", intentCancelacion: false });
      const msg = esTeclado
        ? `Lo lamento ${vocativo}, no es posible anular la cita de las ${res.horaExistente} porque faltan menos de 30 minutos para la atención. Presione 1 para reagendar en otro horario o presione 3 para mantenerla.`
        : `Lo lamento ${vocativo}, no es posible anular la cita de las ${res.horaExistente} porque faltan menos de 30 minutos para la atención. ¿Desea reagendar en otro horario o prefiere mantenerla?`;
      return {
        replyText: msg,
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "confirmation",
        step: "CONFIRMANDO_REAGENDAMIENTO",
        reservaData: res,
      };
    }

    updateIvrSession(callSid, { step: "COMPLETADO", intentCancelacion: false, status: "completed" });
    return {
      replyText: `Lo lamento ${vocativo}, no es posible anular la cita de las ${res.horaExistente} porque faltan menos de 30 minutos para la atención. Por favor comuníquese con ventanilla SOME.`,
      shouldHangup: true,
      engineUsed: "local_fallback",
      step: "COMPLETADO",
      reservaData: res,
    };
  }

  updateIvrSession(callSid, { step: "COMPLETADO", intentCancelacion: false, status: "completed" });
  return {
    replyText: `${vocativo ? vocativo + ", " : ""}no encontramos citas médicas activas registradas para anular en su RUT. Que tenga un buen día.`,
    shouldHangup: true,
    engineUsed: "local_fallback",
    step: "COMPLETADO",
    reservaData: res,
  };
}

// ====================================================================
// RESPUESTA POR VOZ A SUGERENCIAS / MENÚS PENDIENTES
// ====================================================================

function seleccionarBloqueAlternativo(
  session: IvrCallSession,
  userSpeech: string
): string | undefined {
  const tienePendiente =
    session.bloqueSugeridoId ||
    session.bloqueSugeridoAntesId ||
    session.bloqueSugeridoDespuesId;
  if (!tienePendiente) return undefined;

  const raw = normalizarPlano(userSpeech);

  if (/\b(no puedo|ninguna|rechazo|ninguno|no me sirve)\b/i.test(raw)) {
    return undefined;
  }

  const horaDetectada = normalizarHora(userSpeech, session.rut);
  if (horaDetectada) {
    if (session.horaSugeridaAntes === horaDetectada && session.bloqueSugeridoAntesId) {
      return session.bloqueSugeridoAntesId;
    }
    if (session.horaSugeridaDespues === horaDetectada && session.bloqueSugeridoDespuesId) {
      return session.bloqueSugeridoDespuesId;
    }
  }

  if (
    /\b(antes|anterior|mas temprano|temprano|primera)\b/i.test(raw) &&
    session.bloqueSugeridoAntesId
  ) {
    return session.bloqueSugeridoAntesId;
  }

  if (
    /\b(despues|posterior|mas tarde|tarde|segunda|luego)\b/i.test(raw) &&
    session.bloqueSugeridoDespuesId
  ) {
    return session.bloqueSugeridoDespuesId;
  }

  if (esAceptacionOConfirmacion(userSpeech)) {
    return (
      session.bloqueSugeridoId ||
      session.bloqueSugeridoDespuesId ||
      session.bloqueSugeridoAntesId
    );
  }

  return undefined;
}

async function ejecutarReagendamientoYResponder(
  callSid: string,
  session: IvrCallSession,
  bloqueNuevoId: string
): Promise<VoiceAgentResult> {
  const rut = session.rut || "21758467-1";
  const esTeclado = esModoTeclado(session);
  const res = await reagendarCancelandoAnteriorPorVoz(
    session.citaExistenteId!,
    bloqueNuevoId,
    rut,
    getSmsContext(session)
  );
  limpiarSugerenciasSession(callSid, res.codigoReserva);

  const voc = formatVocativo(res.pacienteNombre, res.esAdultoMayor);
  const boxTxt = res.boxNumero ? ` en ${res.boxNumero}` : "";
  const extra = esTeclado
    ? " Presione 9 si desea repetir su código, 0 para otra gestión, o puede colgar. ¡Que tenga un buen día!"
    : " ¡Que tenga un excelente día!";
  return {
    replyText: `Perfecto ${voc}, anulamos su hora anterior de las ${res.horaExistente} y reagendamos su cita para las ${res.horaConfirmada} en ${res.especialidadNombre}${boxTxt}, con código ${res.codigoReserva}. Le enviaremos un mensaje de texto con su ticket de atención.${extra}`,
    shouldHangup: !esTeclado,
    engineUsed: "fast_confirmation",
    expectedInput: "confirmation",
    step: "COMPLETADO",
    reservaData: res,
  };
}

async function resolverEleccionReagendamientoPorVoz(
  callSid: string,
  session: IvrCallSession,
  userSpeech: string
): Promise<VoiceAgentResult | null> {
  if (session.step !== "ELIGIENDO_HORA_REAGENDAMIENTO" || !session.opcionesReagendar?.length) {
    return null;
  }

  const raw = normalizarPlano(userSpeech);
  if (/\b(volver|atras|ninguna|cancelar proceso)\b/i.test(raw)) {
    updateIvrSession(callSid, { step: "CONFIRMANDO_REAGENDAMIENTO" });
    const voc = formatVocativo(session.pacienteNombre, session.esAdultoMayor);
    const espNombre = nombreEspecialidadLegible(session.especialidad || Especialidad.MEDICINA_GENERAL);
    return {
      replyText: `Entendido ${voc}. Sobre su cita actual de las ${session.horaExistente} en ${espNombre}, ¿desea reagendar en otro horario, cancelar su hora actual, o mantenerla?`,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "confirmation",
      step: "CONFIRMANDO_REAGENDAMIENTO",
    };
  }

  const horaDicha = normalizarHora(userSpeech, session.rut);
  let elegido = horaDicha ? session.opcionesReagendar.find((o) => o.hora === horaDicha) : undefined;

  if (!elegido) {
    if (/\b(primera|primero|la 1|opcion 1|uno)\b/i.test(raw)) {
      elegido = session.opcionesReagendar[0];
    } else if (/\b(segunda|segundo|la 2|opcion 2|dos)\b/i.test(raw)) {
      elegido = session.opcionesReagendar[1];
    } else if (/\b(tercera|tercero|la 3|opcion 3|tres)\b/i.test(raw)) {
      elegido = session.opcionesReagendar[2];
    } else if (/\b(cuarta|cuarto|la 4|opcion 4|cuatro)\b/i.test(raw)) {
      elegido = session.opcionesReagendar[3];
    }
  }

  if (!elegido) return null;

  try {
    return await ejecutarReagendamientoYResponder(callSid, session, elegido.bloqueId);
  } catch {
    return {
      replyText: "Lo siento, esa hora acaba de ser ocupada. Por favor indíqueme otra de las opciones disponibles.",
      shouldHangup: false,
      engineUsed: "local_fallback",
      expectedInput: "menu",
      step: "ELIGIENDO_HORA_REAGENDAMIENTO",
    };
  }
}

async function responderDisponibilidadFranjaPorVoz(
  callSid: string,
  session: IvrCallSession,
  userSpeech: string
): Promise<VoiceAgentResult> {
  const espDetectada = detectarEspecialidad(userSpeech);
  const esp = espDetectada || session.especialidad || Especialidad.MEDICINA_GENERAL;
  const espNombre = nombreEspecialidadLegible(esp);
  const franja = detectarFranja(userSpeech);

  if (!franja) {
    updateIvrSession(callSid, {
      step: "ESPERANDO_FRANJA",
      especialidad: esp,
      especialidadConfirmada: Boolean(espDetectada || session.especialidadConfirmada),
    });
    return {
      replyText: `Con gusto. ¿Para qué horario prefiere consultar disponibilidad en ${espNombre}: mañana temprano, media mañana o en la tarde?`,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "menu",
      step: "ESPERANDO_FRANJA",
    };
  }

  const disp = await consultarDisponibilidadPorFranja(
    esp,
    franja,
    session.esAdultoMayor ?? true
  );

  if (disp.opciones.length > 0) {
    updateIvrSession(callSid, {
      step: "ELIGIENDO_HORA_FRANJA",
      especialidad: disp.especialidad,
      especialidadConfirmada: true,
      franjaSeleccionada: franja,
      opcionesFranja: disp.opciones,
    });
    const horasVoz = disp.opciones.map((o) => `a las ${o.hora}`);
    const listaVoz =
      horasVoz.length === 1
        ? horasVoz[0]
        : `${horasVoz.slice(0, -1).join(", ")} o ${horasVoz[horasVoz.length - 1]}`;
    return {
      replyText: `Para ${disp.franjaNombre} en ${disp.especialidadNombre} tenemos horas disponibles ${listaVoz}. ¿Cuál de estas horas prefiere agendar, o desea consultar otro horario?`,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "menu",
      step: "ELIGIENDO_HORA_FRANJA",
    };
  }

  if (disp.otrasFranjasDisponibles.length > 0) {
    updateIvrSession(callSid, {
      step: "ESPERANDO_FRANJA",
      especialidad: disp.especialidad,
      especialidadConfirmada: true,
    });
    const etiquetaVoz = (f: IvrFranja) =>
      f === "MANANA" ? "mañana temprano" : f === "MEDIA_MANANA" ? "media mañana" : "la tarde";
    const altTxt = disp.otrasFranjasDisponibles.map(etiquetaVoz).join(", o ");
    return {
      replyText: `No quedan horas disponibles en ${disp.franjaNombre} para ${disp.especialidadNombre}, pero tenemos disponibilidad en ${altTxt}. ¿Cuál horario prefiere consultar?`,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "menu",
      step: "ESPERANDO_FRANJA",
    };
  }

  updateIvrSession(callSid, {
    step: "ESPERANDO_ESPECIALIDAD",
    especialidadConfirmada: false,
  });
  return {
    replyText: `No quedan horas disponibles hoy en ${disp.especialidadNombre}. ${promptMenuEspecialidad("", false)}`,
    shouldHangup: false,
    engineUsed: "local_fallback",
    expectedInput: "menu",
    step: "ESPERANDO_ESPECIALIDAD",
  };
}

async function resolverPendienteReagendamiento(
  callSid: string,
  session: IvrCallSession,
  userSpeech: string
): Promise<VoiceAgentResult | null> {
  if (session.step !== "CONFIRMANDO_REAGENDAMIENTO" || !session.citaExistenteId) return null;

  const vocativo = formatVocativo(session.pacienteNombre, session.esAdultoMayor);
  const esTeclado = esModoTeclado(session);
  const raw = normalizarPlano(userSpeech);
  const horaDicha = normalizarHora(userSpeech, session.rut, {
    excluirHora: session.horaExistente,
  });

  const niegaReagendar =
    /\b(no\s+(quiero|deseo|voy a|necesito)|prefiero\s+no|mejor\s+no)\s+(reagend\w*|cambi\w*|mover\w*)\b/i.test(
      raw
    );
  const mencionaReagendar =
    !niegaReagendar &&
    (/\b(reagend\w*|cambi\w*|mover\w*|otra hora|otro horario|nueva hora|nuevo horario)\b/i.test(raw) ||
      Boolean(session.horaReagendar && horaDicha === session.horaReagendar) ||
      Boolean(horaDicha && session.opcionesReagendar?.some((o) => o.hora === horaDicha)));
  const mencionaMantener = /\b(manten\w*|dej\w*\s+asi|quedar\w*\s+con|conservar\w*)\b/i.test(raw);

  // 1. Si pide explícitamente reagendar/cambiar o menciona una hora nueva
  if (mencionaReagendar) {
    if (horaDicha && horaDicha !== session.horaExistente) {
      const opt = session.opcionesReagendar?.find((o) => o.hora === horaDicha);
      if (opt) {
        return ejecutarReagendamientoYResponder(callSid, session, opt.bloqueId);
      }
      if (horaDicha === session.horaReagendar && session.bloqueReagendarId) {
        return ejecutarReagendamientoYResponder(callSid, session, session.bloqueReagendarId);
      }
      // Si el paciente pidió una hora distinta a la precalculada (p.ej. "agendar la de la una" = 13:00), buscar esa hora exacta ahora
      const esp = session.especialidad || Especialidad.MEDICINA_GENERAL;
      const dyn = await verificarOAgendarPorVoz(
        session.rut || "21758467-1",
        horaDicha,
        esp,
        getSmsContext(session)
      );
      if (dyn.status === "CITA_DUPLICADA" && dyn.bloqueReagendarId && dyn.horaReagendar === horaDicha) {
        return ejecutarReagendamientoYResponder(callSid, session, dyn.bloqueReagendarId);
      }
      if (dyn.bloqueReagendarId && dyn.horaReagendar) {
        updateIvrSession(callSid, {
          bloqueReagendarId: dyn.bloqueReagendarId,
          horaReagendar: dyn.horaReagendar,
          horaSolicitada: horaDicha,
          opcionesReagendar: dyn.opcionesReagendar,
        });
        return {
          replyText: `La hora de las ${horaDicha} no se encuentra disponible, pero tengo libre a las ${dyn.horaReagendar}. ¿Desea reagendar para las ${dyn.horaReagendar}, cancelar su hora actual, o prefiere mantenerla?`,
          shouldHangup: false,
          engineUsed: "fast_confirmation",
          expectedInput: "confirmation",
          step: "CONFIRMANDO_REAGENDAMIENTO",
        };
      }
    }
    if (!session.horaSolicitada && session.opcionesReagendar?.length) {
      updateIvrSession(callSid, { step: "ELIGIENDO_HORA_REAGENDAMIENTO" });
      return {
        replyText: construirMenuOpcionesReagendamiento(session.opcionesReagendar, esTeclado),
        shouldHangup: false,
        engineUsed: "fast_confirmation",
        expectedInput: "menu",
        step: "ELIGIENDO_HORA_REAGENDAMIENTO",
      };
    }
    if (session.bloqueReagendarId) {
      return ejecutarReagendamientoYResponder(callSid, session, session.bloqueReagendarId);
    }
  }

  // 2. Si pide solo cancelar/anular sin reagendar (p.ej. "No, prefiero cancelarla")
  if (esIntencionCancelacion(userSpeech)) {
    const rut = session.rut || "21758467-1";
    return manejarSolicitudCancelacionVoz(callSid, rut, session.especialidad);
  }

  // 3. Si pide mantener o rechaza explícitamente sin pedir otra acción ("mantener", "no gracias", "no quiero reagendar")
  if (mencionaMantener || esRechazo(userSpeech)) {
    const horaActual = session.horaExistente;
    const codigoActual = session.citaExistenteCodigo;
    updateIvrSession(callSid, {
      step: "COMPLETADO",
      estadoCita: "AGENDADO",
      status: "completed",
      citaExistenteId: undefined,
      horaExistente: undefined,
      citaExistenteCodigo: undefined,
      bloqueReagendarId: undefined,
      horaReagendar: undefined,
      opcionesReagendar: undefined,
    });
    return {
      replyText: `Entendido ${vocativo}, mantenemos entonces su cita actual de las ${horaActual}, código ${codigoActual}. ¡Que tenga un excelente día!`,
      shouldHangup: true,
      engineUsed: "fast_confirmation",
      step: "COMPLETADO",
    };
  }

  // 4. Confirmación afirmativa genérica ("sí", "bueno", "dale", "anular la anterior")
  const quiereConfirmarReagendamiento =
    esAceptacionOConfirmacion(userSpeech) ||
    /\b(anul\w*|cancel\w*|nueva)\b/i.test(raw);

  if (!quiereConfirmarReagendamiento) return null;

  if (!session.horaSolicitada && session.opcionesReagendar?.length) {
    updateIvrSession(callSid, { step: "ELIGIENDO_HORA_REAGENDAMIENTO" });
    return {
      replyText: construirMenuOpcionesReagendamiento(session.opcionesReagendar, esTeclado),
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "menu",
      step: "ELIGIENDO_HORA_REAGENDAMIENTO",
    };
  }

  if (!session.bloqueReagendarId) return null;
  return ejecutarReagendamientoYResponder(callSid, session, session.bloqueReagendarId);
}

async function resolverEleccionFranjaPorVoz(
  callSid: string,
  session: IvrCallSession,
  userSpeech: string
): Promise<VoiceAgentResult | null> {
  if (session.step !== "ELIGIENDO_HORA_FRANJA" || !session.opcionesFranja?.length) {
    return null;
  }

  const raw = normalizarPlano(userSpeech);
  if (/\b(otra franja|otro horario|cambiar|volver|ninguna)\b/i.test(raw)) {
    updateIvrSession(callSid, { step: "ESPERANDO_FRANJA", opcionesFranja: undefined });
    const espNombre = nombreEspecialidadLegible(session.especialidad || Especialidad.MEDICINA_GENERAL);
    return {
      replyText: promptMenuFranjas(espNombre, false),
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "menu",
      step: "ESPERANDO_FRANJA",
    };
  }

  const horaDicha = normalizarHora(userSpeech, session.rut);
  let elegido = horaDicha ? session.opcionesFranja.find((o) => o.hora === horaDicha) : undefined;

  if (!elegido) {
    if (/\b(primera|primero|la 1|opcion 1|uno)\b/i.test(raw)) {
      elegido = session.opcionesFranja[0];
    } else if (/\b(segunda|segundo|la 2|opcion 2|dos)\b/i.test(raw)) {
      elegido = session.opcionesFranja[1];
    } else if (/\b(tercera|tercero|la 3|opcion 3|tres)\b/i.test(raw)) {
      elegido = session.opcionesFranja[2];
    } else if (/\b(cuarta|cuarto|la 4|opcion 4|cuatro)\b/i.test(raw)) {
      elegido = session.opcionesFranja[3];
    }
  }

  if (!elegido) {
    const otraFranja = detectarFranja(userSpeech);
    if (otraFranja) {
      return responderDisponibilidadFranjaPorVoz(callSid, session, userSpeech);
    }
    return null;
  }

  // Si consultó disponibilidad antes de dar su RUT, guardar hora elegida y pedir RUT
  if (!session.rut) {
    const esp = session.especialidad || Especialidad.MEDICINA_GENERAL;
    updateIvrSession(callSid, {
      step: "ESPERANDO_RUT",
      horaSolicitada: elegido.hora,
      opcionesFranja: undefined,
      franjaSeleccionada: undefined,
      especialidad: esp,
      especialidadConfirmada: true,
    });
    return {
      replyText: `Perfecto, para las ${elegido.hora} en ${nombreEspecialidadLegible(esp)}. Por favor dígame su RUT completo con su dígito verificador para confirmar su cita.`,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "rut",
      step: "ESPERANDO_RUT",
    };
  }

  if (session.citaExistenteId) {
    try {
      return await ejecutarReagendamientoYResponder(callSid, session, elegido.bloqueId);
    } catch {
      return {
        replyText:
          "Lo siento, esa hora acaba de ser tomada. Por favor dígame otra de las horas disponibles o si prefiere revisar otro horario.",
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "menu",
        step: "ELIGIENDO_HORA_FRANJA",
      };
    }
  }

  try {
    return await confirmarBloqueYResponder(
      callSid,
      elegido.bloqueId,
      session.rut,
      "fast_confirmation"
    );
  } catch {
    return {
      replyText:
        "Lo siento, esa hora acaba de ser tomada. Por favor dígame otra de las horas disponibles o si prefiere revisar otro horario.",
      shouldHangup: false,
      engineUsed: "local_fallback",
      expectedInput: "menu",
      step: "ELIGIENDO_HORA_FRANJA",
    };
  }
}

// ====================================================================
// MÁQUINA DE ESTADOS DTMF 100% TECLADO TELEFÓNICO
// ====================================================================

async function procesarRutValidoDtmf(
  callSid: string,
  rut: string
): Promise<VoiceAgentResult> {
  const session = getOrCreateIvrSession(callSid);
  updateIvrSession(callSid, { rut, rutParcial: undefined });

  if (session.intentCancelacion) {
    return manejarSolicitudCancelacionVoz(callSid, rut, session.especialidad);
  }

  if (session.horaSolicitada) {
    return resolverHoraDirectaPorVoz(
      callSid,
      rut,
      session.horaSolicitada,
      session.especialidad,
      "fast_confirmation"
    );
  }

  const espTarget = session.especialidadConfirmada ? session.especialidad : undefined;
  const verif = await verificarOAgendarPorVoz(rut, undefined, espTarget, getSmsContext(session));

  if (verif.status === "NO_INSCRITO") {
    return responderNoInscritoRescatable(callSid, verif, true, "local_fallback");
  }

  resetErroresIvr(callSid);
  updateIvrSession(callSid, {
    pacienteNombre: verif.pacienteNombre,
    esAdultoMayor: verif.esAdultoMayor,
  });

  if (session.especialidadConfirmada && session.especialidad) {
    if (verif.status === "CITA_DUPLICADA") {
      guardarPendienteReagendamientoSession(callSid, verif);
      return {
        replyText: construirMensajeCitaDuplicada(verif, true),
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "confirmation",
        step: "CONFIRMANDO_REAGENDAMIENTO",
        reservaData: verif,
      };
    }

    if (session.franjaSeleccionada) {
      return resolverOpcionesFranja(
        callSid,
        rut,
        session.especialidad,
        session.franjaSeleccionada,
        "fast_confirmation"
      );
    }

    updateIvrSession(callSid, { step: "ESPERANDO_FRANJA" });
    const voc = formatVocativo(verif.pacienteNombre, verif.esAdultoMayor);
    return {
      replyText: `Hola ${voc}. ${promptMenuFranjas(nombreEspecialidadLegible(session.especialidad), true)}`,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "menu",
      step: "ESPERANDO_FRANJA",
    };
  }

  updateIvrSession(callSid, { step: "ESPERANDO_ESPECIALIDAD" });
  const voc = formatVocativo(verif.pacienteNombre, verif.esAdultoMayor);
  return {
    replyText: promptMenuEspecialidad(voc, true),
    shouldHangup: false,
    engineUsed: "fast_confirmation",
    expectedInput: "menu",
    step: "ESPERANDO_ESPECIALIDAD",
  };
}

async function procesarConTecladoDtmf(
  callSid: string,
  digitsRaw: string
): Promise<VoiceAgentResult> {
  const session = getOrCreateIvrSession(callSid);
  const cleanDigits = digitsRaw.replace(/#/g, "").trim().toUpperCase();
  const step: IvrStep = session.step || "INICIO";

  updateIvrSession(callSid, { modoInteraccion: "TECLADO", modoTeclado: true });

  if (!cleanDigits) {
    const reply = session.ultimoMensajeBot || BIENVENIDA_IVR;
    return {
      replyText: reply,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: stepToExpectedInput(step),
      step,
    };
  }

  // Tecla 9 universal (o * fuera de RUT): repetir el último mensaje del asistente sin sumar error
  if (cleanDigits === "9" || (cleanDigits === "*" && step !== "ESPERANDO_RUT")) {
    return {
      replyText: session.ultimoMensajeBot || BIENVENIDA_IVR,
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: stepToExpectedInput(step),
      step,
    };
  }

  // Tecla 0 universal: retroceder un nivel o volver al menú principal
  if (cleanDigits === "0") {
    resetErroresIvr(callSid);
    if (step === "ELIGIENDO_HORA_REAGENDAMIENTO") {
      updateIvrSession(callSid, { step: "CONFIRMANDO_REAGENDAMIENTO" });
      const voc = formatVocativo(session.pacienteNombre, session.esAdultoMayor);
      const espNombre = nombreEspecialidadLegible(
        session.especialidad || Especialidad.MEDICINA_GENERAL
      );
      return {
        replyText: `Hola ${voc}, sobre su cita de las ${session.horaExistente} en ${espNombre}: presione 1 para reagendar en otro horario, presione 2 para cancelar su hora actual, o presione 3 para mantenerla.`,
        shouldHangup: false,
        engineUsed: "fast_confirmation",
        expectedInput: "confirmation",
        step: "CONFIRMANDO_REAGENDAMIENTO",
      };
    }

    if (step === "ELIGIENDO_HORA_FRANJA") {
      updateIvrSession(callSid, { step: "ESPERANDO_FRANJA", opcionesFranja: undefined });
      return {
        replyText: promptMenuFranjas(
          nombreEspecialidadLegible(session.especialidad || Especialidad.MEDICINA_GENERAL),
          true
        ),
        shouldHangup: false,
        engineUsed: "fast_confirmation",
        expectedInput: "menu",
        step: "ESPERANDO_FRANJA",
      };
    }

    if (step === "ESPERANDO_FRANJA" && session.rut) {
      updateIvrSession(callSid, {
        step: "ESPERANDO_ESPECIALIDAD",
        especialidadConfirmada: false,
        franjaSeleccionada: undefined,
      });
      return {
        replyText: promptMenuEspecialidad("", true),
        shouldHangup: false,
        engineUsed: "fast_confirmation",
        expectedInput: "menu",
        step: "ESPERANDO_ESPECIALIDAD",
      };
    }

    updateIvrSession(callSid, {
      step: "INICIO",
      status: "in-progress",
      intentCancelacion: false,
      rut: undefined,
      rutParcial: undefined,
      horaSolicitada: undefined,
      especialidadConfirmada: false,
      especialidad: undefined,
      franjaSeleccionada: undefined,
      opcionesFranja: undefined,
      citaExistenteId: undefined,
      horaExistente: undefined,
      citaExistenteCodigo: undefined,
      bloqueReagendarId: undefined,
      horaReagendar: undefined,
      opcionesReagendar: undefined,
      bloqueSugeridoId: undefined,
      horaSugerida: undefined,
      bloqueSugeridoAntesId: undefined,
      horaSugeridaAntes: undefined,
      bloqueSugeridoDespuesId: undefined,
      horaSugeridaDespues: undefined,
      estadoCita: undefined,
      erroresConsecutivos: 0,
    });
    return {
      replyText:
        "Volvemos al menú principal. Presione 1 para pedir una hora médica o 2 para anular una cita.",
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "open",
      step: "INICIO",
    };
  }

  // Si digitó un RUT completo (7 a 9 dígitos) en INICIO o ESPERANDO_RUT
  if (cleanDigits.length >= 7 && (step === "INICIO" || step === "ESPERANDO_RUT")) {
    const rutValidado = convertirDigitosDtmfARut(cleanDigits);
    if (!rutValidado) {
      return registrarErrorIvrYResponder(
        callSid,
        "No logré validar ese RUT chileno. Por favor marque todos los dígitos incluyendo el dígito verificador y luego numeral, usando asterisco si termina en ka.",
        "ESPERANDO_RUT",
        "rut"
      );
    }
    return procesarRutValidoDtmf(callSid, rutValidado);
  }

  if (step === "INICIO") {
    if (cleanDigits === "1") {
      resetErroresIvr(callSid);
      updateIvrSession(callSid, { step: "ESPERANDO_RUT", intentCancelacion: false });
      return {
        replyText:
          "Para pedir su hora médica, marque los números de su RUT seguidos de numeral, usando asterisco o cero si termina en ka.",
        shouldHangup: false,
        engineUsed: "fast_confirmation",
        expectedInput: "rut",
        step: "ESPERANDO_RUT",
      };
    }
    if (cleanDigits === "2") {
      resetErroresIvr(callSid);
      updateIvrSession(callSid, { step: "ESPERANDO_RUT", intentCancelacion: true });
      return {
        replyText:
          "Para anular su hora médica, marque su RUT seguido de numeral, usando asterisco o cero si termina en ka.",
        shouldHangup: false,
        engineUsed: "fast_confirmation",
        expectedInput: "rut",
        step: "ESPERANDO_RUT",
      };
    }
    return registrarErrorIvrYResponder(
      callSid,
      "Opción no válida. Presione 1 para pedir una hora, 2 para anular una cita, o 9 para repetir.",
      "INICIO",
      "open"
    );
  }

  if (step === "ESPERANDO_RUT") {
    return registrarErrorIvrYResponder(
      callSid,
      "Faltaron dígitos para completar su RUT. Por favor marque su RUT completo con dígito verificador y luego numeral.",
      "ESPERANDO_RUT",
      "rut"
    );
  }

  if (step === "ESPERANDO_ESPECIALIDAD") {
    const mapEsp: Record<string, Especialidad> = {
      "1": Especialidad.MEDICINA_GENERAL,
      "2": Especialidad.DENTAL,
      "3": Especialidad.MATRONERIA,
    };
    const esp = mapEsp[cleanDigits];
    if (!esp) {
      return registrarErrorIvrYResponder(
        callSid,
        `Opción no válida. ${promptMenuEspecialidad("", true)}`,
        "ESPERANDO_ESPECIALIDAD",
        "menu"
      );
    }

    resetErroresIvr(callSid);
    updateIvrSession(callSid, { especialidad: esp, especialidadConfirmada: true });
    const rut = session.rut || "21758467-1";

    if (session.horaSolicitada) {
      return resolverHoraDirectaPorVoz(
        callSid,
        rut,
        session.horaSolicitada,
        esp,
        "fast_confirmation"
      );
    }

    const dupCheck = await verificarOAgendarPorVoz(rut, undefined, esp, getSmsContext(session));
    if (dupCheck.status === "CITA_DUPLICADA") {
      guardarPendienteReagendamientoSession(callSid, dupCheck);
      return {
        replyText: construirMensajeCitaDuplicada(dupCheck, true),
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "confirmation",
        step: "CONFIRMANDO_REAGENDAMIENTO",
        reservaData: dupCheck,
      };
    }

    if (session.franjaSeleccionada) {
      return resolverOpcionesFranja(callSid, rut, esp, session.franjaSeleccionada, "fast_confirmation");
    }

    updateIvrSession(callSid, { step: "ESPERANDO_FRANJA" });
    return {
      replyText: promptMenuFranjas(nombreEspecialidadLegible(esp), true),
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "menu",
      step: "ESPERANDO_FRANJA",
    };
  }

  if (step === "ESPERANDO_FRANJA") {
    const mapFranja: Record<string, IvrFranja> = {
      "1": "MANANA",
      "2": "MEDIA_MANANA",
      "3": "TARDE",
      "4": "PRIMERA_DISPONIBLE",
    };
    const franja = mapFranja[cleanDigits];
    if (!franja) {
      return registrarErrorIvrYResponder(
        callSid,
        "Opción no válida. Presione 1 para mañana temprano, 2 para media mañana, 3 para la tarde, o 4 para la primera hora disponible.",
        "ESPERANDO_FRANJA",
        "menu"
      );
    }
    resetErroresIvr(callSid);
    return resolverOpcionesFranja(
      callSid,
      session.rut || "21758467-1",
      session.especialidad,
      franja,
      "fast_confirmation"
    );
  }

  if (step === "ELIGIENDO_HORA_FRANJA") {
    const idx = parseInt(cleanDigits, 10) - 1;
    const opciones = session.opcionesFranja || [];
    const opcion = !isNaN(idx) && idx >= 0 && idx < opciones.length ? opciones[idx] : undefined;

    if (!opcion) {
      const lista = opciones.map((o, i) => `presione ${i + 1} para las ${o.hora}`).join(", ");
      return registrarErrorIvrYResponder(
        callSid,
        `Opción no válida. ${lista}, o presione 0 para elegir otra franja.`,
        "ELIGIENDO_HORA_FRANJA",
        "menu"
      );
    }

    try {
      resetErroresIvr(callSid);
      return await confirmarBloqueYResponder(
        callSid,
        opcion.bloqueId,
        session.rut || "21758467-1",
        "fast_confirmation"
      );
    } catch {
      updateIvrSession(callSid, { step: "ESPERANDO_FRANJA", opcionesFranja: undefined });
      return {
        replyText:
          "Ese bloque acaba de ser reservado. Presione 1 para mañana temprano, 2 para media mañana, 3 para la tarde o 4 para primera disponible.",
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "menu",
        step: "ESPERANDO_FRANJA",
      };
    }
  }

  if (step === "CONFIRMANDO_SUGERENCIA") {
    const rut = session.rut || "21758467-1";
    let bloqueId: string | undefined;

    if (cleanDigits === "1") {
      bloqueId = session.bloqueSugeridoAntesId || session.bloqueSugeridoId;
    } else if (cleanDigits === "2") {
      if (session.bloqueSugeridoDespuesId) {
        bloqueId = session.bloqueSugeridoDespuesId;
      } else {
        resetErroresIvr(callSid);
        updateIvrSession(callSid, { step: "ESPERANDO_FRANJA", horaSolicitada: undefined });
        return {
          replyText: promptMenuFranjas(
            nombreEspecialidadLegible(session.especialidad || Especialidad.MEDICINA_GENERAL),
            true
          ),
          shouldHangup: false,
          engineUsed: "fast_confirmation",
          expectedInput: "menu",
          step: "ESPERANDO_FRANJA",
        };
      }
    }

    if (bloqueId) {
      try {
        resetErroresIvr(callSid);
        return await confirmarBloqueYResponder(callSid, bloqueId, rut, "fast_confirmation");
      } catch {
        updateIvrSession(callSid, { step: "ESPERANDO_FRANJA", horaSolicitada: undefined });
        return {
          replyText:
            "El horario sugerido acaba de ocuparse. Presione 1 para mañana temprano, 2 para media mañana, 3 para la tarde o 4 para primera disponible.",
          shouldHangup: false,
          engineUsed: "local_fallback",
          expectedInput: "menu",
          step: "ESPERANDO_FRANJA",
        };
      }
    }

    return registrarErrorIvrYResponder(
      callSid,
      `Opción no válida. ${session.ultimoMensajeBot || "Por favor presione 1 o 2 para continuar."}`,
      "CONFIRMANDO_SUGERENCIA",
      "confirmation"
    );
  }

  if (step === "CONFIRMANDO_REAGENDAMIENTO") {
    if (cleanDigits === "1") {
      resetErroresIvr(callSid);
      const opciones = session.opcionesReagendar || [];
      if (!session.horaSolicitada && opciones.length > 0) {
        updateIvrSession(callSid, { step: "ELIGIENDO_HORA_REAGENDAMIENTO" });
        return {
          replyText: construirMenuOpcionesReagendamiento(opciones, true),
          shouldHangup: false,
          engineUsed: "fast_confirmation",
          expectedInput: "menu",
          step: "ELIGIENDO_HORA_REAGENDAMIENTO",
        };
      }
      const res = await resolverPendienteReagendamiento(callSid, session, "sí");
      if (res) return res;
    }
    if (cleanDigits === "2") {
      resetErroresIvr(callSid);
      return manejarSolicitudCancelacionVoz(
        callSid,
        session.rut || "21758467-1",
        session.especialidad
      );
    }
    if (cleanDigits === "3") {
      resetErroresIvr(callSid);
      const res = await resolverPendienteReagendamiento(callSid, session, "mantener");
      if (res) return res;
    }
    return registrarErrorIvrYResponder(
      callSid,
      "Opción no válida. Presione 1 para reagendar en otro horario, presione 2 para cancelar su hora actual, o presione 3 para mantenerla.",
      "CONFIRMANDO_REAGENDAMIENTO",
      "confirmation"
    );
  }

  if (step === "ELIGIENDO_HORA_REAGENDAMIENTO") {
    const opciones = session.opcionesReagendar || [];
    const idx = parseInt(cleanDigits, 10) - 1;
    const opcion = !isNaN(idx) && idx >= 0 && idx < opciones.length ? opciones[idx] : undefined;
    if (!opcion) {
      return registrarErrorIvrYResponder(
        callSid,
        `Opción no válida. ${construirMenuOpcionesReagendamiento(opciones, true)}`,
        "ELIGIENDO_HORA_REAGENDAMIENTO",
        "menu"
      );
    }

    try {
      resetErroresIvr(callSid);
      return await ejecutarReagendamientoYResponder(callSid, session, opcion.bloqueId);
    } catch {
      return {
        replyText:
          "Ese horario acaba de ser tomado. Por favor elija otra de las opciones disponibles o presione 0 para volver.",
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "menu",
        step: "ELIGIENDO_HORA_REAGENDAMIENTO",
      };
    }
  }

  // COMPLETADO con cualquier tecla distinta de 9/0 -> despedida amable
  return {
    replyText: "Gracias por comunicarse con CESFAM MallaSalud. ¡Que tenga un excelente día!",
    shouldHangup: true,
    engineUsed: "fast_confirmation",
    step: "COMPLETADO",
  };
}

// ====================================================================
// CONFIGURACIÓN DE GEMINI Y NLU HÍBRIDO PARA VOZ EN ESPAÑOL CHILENO
// ====================================================================

const SYSTEM_PROMPT = `Eres la recepcionista telefónica virtual de CESFAM MallaSalud en Chile.
Tu misión es atender a pacientes, en especial adultos mayores o personas con dificultades de habla/rotacismo o acentos variados, con un tono respetuoso, claro, pausado y en español chileno natural.
Tus respuestas serán leídas por Text-to-Speech en una llamada telefónica real: sé breve (máximo 2 oraciones), sin asteriscos ni markdown.

REGLAS INSTITUCIONALES OBLIGATORIAS:
1. Tolerancia fonética y memoria de sesión: si Twilio transcribió "router", "root" o "lut" se refiere a RUT; "taide" o "talde" es tarde; "matlona" o "matloneria" es Matronería. NUNCA reinicies la conversación ni olvides la hora o especialidad ya pedida en turnos anteriores.
2. EXTRACCIÓN DE RUT CHILENO: Extrae el RUT chileno limpio (ej: 21758467-1 o 5842319-K). NUNCA mezcles los números de la hora ("a las 10") con el RUT.
3. Si el paciente NO está inscrito en el padrón, derívalo amablemente a ventanilla SOME del CESFAM con su cédula.
4. Si ya tiene una cita médica agendada hoy, explícale que solo se permite una por día y ofrece anular la anterior para reagendar en el nuevo horario disponible.
5. Si no especificó especialidad, pregunta entre Medicina General, Urgencia Dental o Matronería.
6. Si la hora pedida está ocupada, informa las dos alternativas disponibles (antes y después) y pregunta cuál prefiere.
7. Esta llamada es 100% por voz: NUNCA menciones botones, teclas, presionar números, teclado, numeral ni asterisco.`;

function getGeminiApiKeys(): string[] {
  const raw = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || "";
  return raw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

const AGENT_TOOLS: any = [
  {
    functionDeclarations: [
      {
        name: "intentarAgendarHora",
        description:
          "Verifica el RUT, especialidad y hora médica del paciente en el sistema del CESFAM.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            rut: {
              type: Type.STRING,
              description: "RUT chileno del paciente, ej: 21758467-1 o 5842319-K",
            },
            hora: {
              type: Type.STRING,
              description: "Hora deseada en formato 24h HH:mm, ej: 10:00 o 11:30",
            },
            especialidad: {
              type: Type.STRING,
              description: "MEDICINA_GENERAL, DENTAL o MATRONERIA",
            },
          },
          required: ["rut"],
        },
      },
      {
        name: "confirmarHoraSugerida",
        description:
          "Confirma la reserva de la hora alternativa propuesta cuando el paciente la acepta.",
        parameters: {
          type: Type.OBJECT,
          properties: {
            rut: {
              type: Type.STRING,
              description: "RUT chileno del paciente",
            },
          },
          required: ["rut"],
        },
      },
    ],
  },
];

function withTimeout<T>(promise: Promise<T>, ms: number, errorMsg: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(errorMsg)), ms);
    promise
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function intentarConGemini(
  callSid: string,
  userSpeech: string
): Promise<VoiceAgentResult | null> {
  const session = getOrCreateIvrSession(callSid);
  const apiKeys = getGeminiApiKeys();
  if (apiKeys.length === 0) return null;

  for (const apiKey of apiKeys) {
    try {
      const ai = new GoogleGenAI({ apiKey });

      const historyText = session.transcript
        .slice(-4)
        .map((m) => `${m.speaker === "user" ? "Paciente" : "Recepcionista"}: ${m.text}`)
        .join("\n");

      const prompt = `Contexto de la llamada telefónica en CESFAM MallaSalud:
${historyText}

Paciente acaba de decir: "${userSpeech}"
${session.step ? `(Paso actual: ${session.step})` : ""}
${session.rut ? `(RUT identificado: ${session.rut})` : ""}
${session.rutParcial ? `(Dígitos parciales acumulados de RUT: ${session.rutParcial})` : ""}
${session.pacienteNombre ? `(Nombre paciente: ${session.pacienteNombre})` : ""}
${session.esAdultoMayor ? `(Es adulto mayor: Sí)` : ""}
${session.horaSolicitada ? `(Hora ya solicitada en turno previo: ${session.horaSolicitada})` : ""}
${session.franjaSeleccionada ? `(Franja solicitada: ${session.franjaSeleccionada})` : ""}
${session.horaSugerida ? `(Hora sugerida pendiente: ${session.horaSugerida}, bloqueId: ${session.bloqueSugeridoId})` : ""}
${session.citaExistenteId ? `(Tiene cita previa a las ${session.horaExistente} y reagendamiento pendiente a las ${session.horaReagendar})` : ""}
${session.especialidad ? `(Especialidad actual: ${session.especialidad})` : ""}
`;

      const resp = await ai.models.generateContent({
        model: "gemini-2.5-flash-lite",
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: {
          systemInstruction: SYSTEM_PROMPT,
          tools: AGENT_TOOLS,
        },
      });

      const fnCall = resp.functionCalls?.[0];

      if (fnCall) {
        const fnName = fnCall.name;
        const args = (fnCall.args || {}) as Record<string, string>;

        if (fnName === "intentarAgendarHora") {
          const rawRut = args.rut || session.rut || "";
          const rut = normalizarRut(rawRut) || rawRut;
          const rawHora = args.hora || session.horaSolicitada || "";
          const hora = normalizarHora(rawHora, rut) || rawHora;
          const esp =
            detectarEspecialidad(args.especialidad || userSpeech) ||
            session.especialidad ||
            Especialidad.MEDICINA_GENERAL;

          if (rut) updateIvrSession(callSid, { rut });

          if (rut && hora) {
            return resolverHoraDirectaPorVoz(callSid, rut, hora, esp, "gemini");
          }

          if (rut && !hora) {
            const verif = await verificarOAgendarPorVoz(rut, undefined, esp, getSmsContext(session));
            if (verif.status === "NO_INSCRITO") {
              updateIvrSession(callSid, { step: "COMPLETADO", estadoCita: "NO_INSCRITO" });
              return {
                replyText: `El RUT ${rut} no se encuentra inscrito en el CESFAM. Debe acercarse presencialmente a la ventanilla SOME con su cédula de identidad para realizar su inscripción.`,
                shouldHangup: true,
                engineUsed: "gemini",
                step: "COMPLETADO",
                reservaData: verif,
              };
            }
            if (verif.status === "CITA_DUPLICADA") {
              guardarPendienteReagendamientoSession(callSid, verif);
              return {
                replyText: construirMensajeCitaDuplicada(verif, false),
                shouldHangup: false,
                engineUsed: "gemini",
                expectedInput: "confirmation",
                step: "CONFIRMANDO_REAGENDAMIENTO",
                reservaData: verif,
              };
            }
            updateIvrSession(callSid, {
              step: "ESPERANDO_FRANJA",
              pacienteNombre: verif.pacienteNombre,
              esAdultoMayor: verif.esAdultoMayor,
              especialidad: esp,
            });
            return {
              replyText: `Gracias ${formatVocativo(verif.pacienteNombre, verif.esAdultoMayor)}. ${promptMenuFranjas(nombreEspecialidadLegible(esp), false)}`,
              shouldHangup: false,
              engineUsed: "gemini",
              expectedInput: "menu",
              step: "ESPERANDO_FRANJA",
            };
          }
        }

        if (fnName === "confirmarHoraSugerida") {
          const rut = args.rut || session.rut || "21758467-1";
          const bloqueId =
            seleccionarBloqueAlternativo(session, userSpeech) || session.bloqueSugeridoId;

          if (bloqueId) {
            return confirmarBloqueYResponder(callSid, bloqueId, rut, "gemini");
          }
        }
      }

      const replyText = resp.text ? resp.text.replace(/[*#_~`]/g, "").trim() : "";
      if (replyText) {
        return {
          replyText,
          shouldHangup: false,
          engineUsed: "gemini",
          expectedInput: stepToExpectedInput(session.step),
          step: session.step,
        };
      }
    } catch {
      continue;
    }
  }

  return null;
}

// ====================================================================
// MOTOR NLU LOCAL HÍBRIDO (< 10ms) CON MEMORIA DE SESIÓN COMPLETA
// ====================================================================

async function procesarConNluHibridoLocal(
  callSid: string,
  userSpeech: string
): Promise<VoiceAgentResult | null> {
  const session = getOrCreateIvrSession(callSid);
  const raw = normalizarPlano(userSpeech);

  // 1. Extracción de RUT completo o acumulación de dígitos parciales
  let rutDetectado = normalizarRut(userSpeech);
  let soloFragmentoParcial = "";

  if (!rutDetectado && !session.rut) {
    const frag = extraerFragmentoNumericoRut(userSpeech, session.rutParcial ? 1 : 2);
    if (frag) {
      const combinado = `${session.rutParcial || ""}${frag}`;
      if (combinado.length >= 7 && combinado.length <= 9) {
        const candidato = `${combinado.slice(0, -1)}-${combinado.slice(-1)}`;
        if (validarRut(candidato)) {
          rutDetectado = formatearRut(candidato).replace(/\./g, "");
          updateIvrSession(callSid, { rutParcial: undefined });
        } else if (combinado.length < 9) {
          soloFragmentoParcial = combinado;
        } else {
          updateIvrSession(callSid, { rutParcial: undefined });
        }
      } else if (combinado.length < 7) {
        soloFragmentoParcial = combinado;
      } else {
        updateIvrSession(callSid, { rutParcial: undefined });
      }
    }
  }

  // 2. Especialidad y Franja por voz (incluyendo opciones numeradas dictadas en voz alta)
  let espDetectada = detectarEspecialidad(userSpeech);
  if (!espDetectada && session.step === "ESPERANDO_ESPECIALIDAD") {
    if (/\b(uno|1|primera|medicina|general)\b/i.test(raw)) espDetectada = Especialidad.MEDICINA_GENERAL;
    else if (/\b(dos|2|segunda|dental|dentista)\b/i.test(raw)) espDetectada = Especialidad.DENTAL;
    else if (/\b(tres|3|tercera|matrona|matroneria)\b/i.test(raw)) espDetectada = Especialidad.MATRONERIA;
  }

  const contieneMarcadorHora = /:|(?:a|para)\s+las?|(?:a|para)\s+la\s+(?:una|suna)|mañana|manana|tarde|media|cuarto|hora|\bam\b|\bpm\b/i.test(
    userSpeech
  );
  const horaDetectada =
    session.step === "ESPERANDO_RUT" && !contieneMarcadorHora
      ? ""
      : normalizarHora(userSpeech, rutDetectado || session.rut);
  let franjaDetectada = !horaDetectada ? detectarFranja(userSpeech) : null;
  if (!franjaDetectada && session.step === "ESPERANDO_FRANJA") {
    if (/\b(uno|1)\b/i.test(raw)) franjaDetectada = "MANANA";
    else if (/\b(dos|2)\b/i.test(raw)) franjaDetectada = "MEDIA_MANANA";
    else if (/\b(tres|3)\b/i.test(raw)) franjaDetectada = "TARDE";
    else if (/\b(cuatro|4)\b/i.test(raw)) franjaDetectada = "PRIMERA_DISPONIBLE";
  }

  if (rutDetectado) updateIvrSession(callSid, { rut: rutDetectado, rutParcial: undefined });
  if (espDetectada) updateIvrSession(callSid, { especialidad: espDetectada, especialidadConfirmada: true });
  if (horaDetectada) updateIvrSession(callSid, { horaSolicitada: horaDetectada });
  if (franjaDetectada) updateIvrSession(callSid, { franjaSeleccionada: franjaDetectada });

  const rutFinal = rutDetectado || session.rut;
  const horaFinal = horaDetectada || session.horaSolicitada;
  const espFinal = espDetectada || session.especialidad;
  const franjaFinal = franjaDetectada || session.franjaSeleccionada;

  // Caso especial: cortó a mitad del dictado del RUT (ej. "21.758")
  if (soloFragmentoParcial && !rutFinal) {
    updateIvrSession(callSid, { step: "ESPERANDO_RUT", rutParcial: soloFragmentoParcial });
    return {
      replyText: `Escuché los dígitos ${soloFragmentoParcial}. Por favor dígame con calma los dígitos que faltan de su RUT.`,
      shouldHangup: false,
      engineUsed: "local_fallback",
      expectedInput: "rut",
      step: "ESPERANDO_RUT",
    };
  }

  // A) Si tenemos RUT y hora exacta (ej: "11:00" acumulada de turno previo) -> resolver directo
  if (rutFinal && horaFinal) {
    return resolverHoraDirectaPorVoz(
      callSid,
      rutFinal,
      horaFinal,
      espFinal,
      "local_fallback"
    );
  }

  // B) Si tenemos RUT y franja horaria (ej: "en la tarde", "media mañana") -> listar opciones
  if (rutFinal && franjaFinal) {
    return resolverOpcionesFranja(
      callSid,
      rutFinal,
      espFinal,
      franjaFinal,
      "local_fallback"
    );
  }

  // C) Si tenemos RUT (y quizá especialidad) pero sin hora ni franja
  if (rutDetectado || (rutFinal && (espDetectada || session.step === "ESPERANDO_ESPECIALIDAD"))) {
    const resVerif = await verificarOAgendarPorVoz(
      rutFinal!,
      undefined,
      espFinal,
      getSmsContext(session)
    );
    if (resVerif.status === "NO_INSCRITO") {
      return responderNoInscritoRescatable(callSid, resVerif, false, "local_fallback");
    }

    resetErroresIvr(callSid);

    if (resVerif.status === "CITA_DUPLICADA" && (espDetectada || session.especialidadConfirmada)) {
      guardarPendienteReagendamientoSession(callSid, resVerif);
      return {
        replyText: construirMensajeCitaDuplicada(resVerif, false),
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "confirmation",
        step: "CONFIRMANDO_REAGENDAMIENTO",
        reservaData: resVerif,
      };
    }

    updateIvrSession(callSid, {
      pacienteNombre: resVerif.pacienteNombre,
      esAdultoMayor: resVerif.esAdultoMayor,
    });

    const vocativo = formatVocativo(resVerif.pacienteNombre, resVerif.esAdultoMayor);

    if (espDetectada || session.especialidadConfirmada) {
      updateIvrSession(callSid, { step: "ESPERANDO_FRANJA" });
      const nombreEsp = nombreEspecialidadLegible(espFinal || Especialidad.MEDICINA_GENERAL);
      return {
        replyText: `Muchas gracias ${vocativo}. ${promptMenuFranjas(nombreEsp, false)}`,
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "menu",
        step: "ESPERANDO_FRANJA",
      };
    }

    updateIvrSession(callSid, { step: "ESPERANDO_ESPECIALIDAD" });
    return {
      replyText: promptMenuEspecialidad(vocativo, false),
      shouldHangup: false,
      engineUsed: "local_fallback",
      expectedInput: "menu",
      step: "ESPERANDO_ESPECIALIDAD",
    };
  }

  // D) Si indicó hora, franja o especialidad pero todavía falta su RUT
  if ((horaFinal || franjaFinal || espDetectada) && !rutFinal) {
    updateIvrSession(callSid, { step: "ESPERANDO_RUT" });
    const prefijo = horaFinal
      ? `Perfecto, para las ${horaFinal}. `
      : franjaFinal
      ? `Entendido, para ${nombreFranjaLegible(franjaFinal)}. `
      : espDetectada
      ? `Perfecto, para ${nombreEspecialidadLegible(espDetectada)}. `
      : "";
    return {
      replyText: `${prefijo}Por favor dígame su RUT completo con su dígito verificador.`,
      shouldHangup: false,
      engineUsed: "local_fallback",
      expectedInput: "rut",
      step: "ESPERANDO_RUT",
    };
  }

  return null;
}

// ====================================================================
// ORQUESTADOR HÍBRIDO PRINCIPAL (VOZ + TECLADO DTMF)
// ====================================================================

export async function procesarTurnoIvr(
  callSid: string,
  input: { speech?: string; digits?: string }
): Promise<VoiceAgentResult> {
  const session = getOrCreateIvrSession(callSid);

  const finalizar = (res: VoiceAgentResult): VoiceAgentResult => {
    const nextStep = res.step || session.step || "INICIO";
    updateIvrSession(callSid, {
      step: nextStep,
      ultimoMensajeBot: res.replyText,
    });
    addIvrTranscriptEntry(callSid, "bot", res.replyText);
    return {
      ...res,
      step: nextStep,
      expectedInput: res.expectedInput || stepToExpectedInput(nextStep),
    };
  };

  // 1. Entrada por teclado telefónico DTMF
  const digits = (input.digits || "").trim();
  if (digits) {
    addIvrTranscriptEntry(callSid, "user", `[Teclado] ${digits}`);
    const dtmfRes = await procesarConTecladoDtmf(callSid, digits);
    return finalizar(dtmfRes);
  }

  // 2. Entrada por voz
  updateIvrSession(callSid, { modoInteraccion: "VOZ", modoTeclado: false });
  const userSpeech = (input.speech || "").trim();
  addIvrTranscriptEntry(callSid, "user", userSpeech);

  // 2.1 Repetición solicitada explícitamente por el paciente ("puede repetir?")
  if (esSolicitudRepeticion(userSpeech) && session.ultimoMensajeBot) {
    const rutCompleto = normalizarRut(userSpeech);
    if (!rutCompleto) {
      const replyRep =
        session.step === "INICIO"
          ? "Con gusto le repito: por favor dígame su RUT y la hora o especialidad médica que necesita."
          : session.ultimoMensajeBot;
      return finalizar({
        replyText: replyRep,
        shouldHangup: false,
        engineUsed: "fast_confirmation",
        expectedInput: stepToExpectedInput(session.step),
        step: session.step,
      });
    }
  }

  // 2.1b Rescate universal por voz: volver al menú principal o empezar de nuevo
  if (
    /\b(volver al menu|menu principal|empezar de nuevo|reiniciar)\b/i.test(
      normalizarPlano(userSpeech)
    )
  ) {
    updateIvrSession(callSid, {
      step: "INICIO",
      status: "in-progress",
      intentCancelacion: false,
      rut: undefined,
      rutParcial: undefined,
      horaSolicitada: undefined,
      especialidadConfirmada: false,
      especialidad: undefined,
      franjaSeleccionada: undefined,
      opcionesFranja: undefined,
      citaExistenteId: undefined,
      horaExistente: undefined,
      citaExistenteCodigo: undefined,
      bloqueReagendarId: undefined,
      horaReagendar: undefined,
      opcionesReagendar: undefined,
      bloqueSugeridoId: undefined,
      horaSugerida: undefined,
      bloqueSugeridoAntesId: undefined,
      horaSugeridaAntes: undefined,
      bloqueSugeridoDespuesId: undefined,
      horaSugeridaDespues: undefined,
      estadoCita: undefined,
      erroresConsecutivos: 0,
    });
    return finalizar({
      replyText:
        "Volvemos al menú principal. Puede decirme su RUT y la hora o especialidad médica que necesita.",
      shouldHangup: false,
      engineUsed: "fast_confirmation",
      expectedInput: "open",
      step: "INICIO",
    });
  }

  // 2.1c Consulta interactiva de disponibilidad ("¿Qué horas tiene disponible?" -> franja -> horas reales)
  if (
    esConsultaDisponibilidad(userSpeech) ||
    (session.step === "ESPERANDO_FRANJA" &&
      (!session.rut || Boolean(session.citaExistenteId)) &&
      Boolean(detectarFranja(userSpeech)))
  ) {
    const dispRes = await responderDisponibilidadFranjaPorVoz(callSid, session, userSpeech);
    resetErroresIvr(callSid);
    return finalizar(dispRes);
  }

  // 2.2 Elección por voz dentro del menú de horas de una franja
  const franjaElegida = await resolverEleccionFranjaPorVoz(callSid, session, userSpeech);
  if (franjaElegida) {
    resetErroresIvr(callSid);
    return finalizar(franjaElegida);
  }

  // 2.2b Elección por voz dentro del menú de 4 opciones de reagendamiento
  const reagendamientoElegido = await resolverEleccionReagendamientoPorVoz(
    callSid,
    session,
    userSpeech
  );
  if (reagendamientoElegido) {
    resetErroresIvr(callSid);
    return finalizar(reagendamientoElegido);
  }

  // 2.3 Resolución inmediata de reagendamiento tras cita duplicada (< 10ms)
  try {
    const reagendado = await resolverPendienteReagendamiento(callSid, session, userSpeech);
    if (reagendado) {
      resetErroresIvr(callSid);
      return finalizar(reagendado);
    }
  } catch {
    // Continuar a otros flujos
  }

  // 2.4 Confirmación afirmativa o elección de hora sugerida (< 10ms)
  const bloqueElegido = seleccionarBloqueAlternativo(session, userSpeech);
  if (bloqueElegido) {
    const rut = session.rut || "21758467-1";
    try {
      resetErroresIvr(callSid);
      const conf = await confirmarBloqueYResponder(callSid, bloqueElegido, rut, "fast_confirmation");
      return finalizar(conf);
    } catch {
      // Continuar a fallback
    }
  }

  // 2.5 Cancelación oportuna directa por voz (< 10ms)
  if (
    !session.citaExistenteId &&
    !session.horaSugerida &&
    (esIntencionCancelacion(userSpeech) || session.intentCancelacion)
  ) {
    let rutDetectado = normalizarRut(userSpeech);
    if (!rutDetectado && !session.rut) {
      const frag = extraerFragmentoNumericoRut(userSpeech);
      if (frag) {
        const combinado = `${session.rutParcial || ""}${frag}`;
        if (combinado.length >= 7 && combinado.length <= 9) {
          const cand = `${combinado.slice(0, -1)}-${combinado.slice(-1)}`;
          if (validarRut(cand)) {
            rutDetectado = formatearRut(cand).replace(/\./g, "");
            updateIvrSession(callSid, { rutParcial: undefined });
          } else {
            updateIvrSession(callSid, { rutParcial: combinado, step: "ESPERANDO_RUT", intentCancelacion: true });
            return finalizar({
              replyText: `Escuché los dígitos ${combinado}. Por favor dígame con calma los dígitos que faltan de su RUT.`,
              shouldHangup: false,
              engineUsed: "local_fallback",
              expectedInput: "rut",
              step: "ESPERANDO_RUT",
            });
          }
        } else {
          updateIvrSession(callSid, { rutParcial: combinado, step: "ESPERANDO_RUT", intentCancelacion: true });
          return finalizar({
            replyText: `Escuché los dígitos ${combinado}. Por favor dígame con calma los dígitos que faltan de su RUT.`,
            shouldHangup: false,
            engineUsed: "local_fallback",
            expectedInput: "rut",
            step: "ESPERANDO_RUT",
          });
        }
      }
    }

    const rutCancel = rutDetectado || session.rut;
    const espDetectada = detectarEspecialidad(userSpeech) || session.especialidad;
    if (!rutCancel) {
      updateIvrSession(callSid, { intentCancelacion: true, step: "ESPERANDO_RUT" });
      return finalizar({
        replyText:
          "Con mucho gusto le ayudo a anular su cita. Por favor dígame su RUT completo.",
        shouldHangup: false,
        engineUsed: "local_fallback",
        expectedInput: "rut",
        step: "ESPERANDO_RUT",
      });
    }
    const cancelRes = await manejarSolicitudCancelacionVoz(callSid, rutCancel, espDetectada);
    return finalizar(cancelRes);
  }

  // 3. Motor NLU local rápido con memoria y acumulación de RUT parcial
  const nluResult = await procesarConNluHibridoLocal(callSid, userSpeech);
  if (nluResult) {
    return finalizar(nluResult);
  }

  // 4. Si el habla libre no coincidió con reglas locales, usar Gemini 2.5 con contexto de sesión
  try {
    const geminiResult = await withTimeout(
      intentarConGemini(callSid, userSpeech),
      2800,
      "Timeout telefónico de Gemini"
    );
    if (geminiResult) {
      return finalizar(geminiResult);
    }
  } catch {
    // Continuar a guía contextual sin perder el estado previo
  }

  // 5. Guía contextual sin reiniciar la sesión ni olvidar datos previos (tolera hasta 3 errores seguidos)
  if (session.step === "ESPERANDO_RUT" || session.horaSolicitada || session.franjaSeleccionada) {
    return finalizar(
      registrarErrorIvrYResponder(
        callSid,
        "No logré captar bien su RUT. Por favor dígamelo pausadamente, dígito a dígito, incluyendo el dígito verificador.",
        "ESPERANDO_RUT",
        "rut"
      )
    );
  }

  if (session.step === "ESPERANDO_ESPECIALIDAD" && session.rut) {
    return finalizar(
      registrarErrorIvrYResponder(
        callSid,
        promptMenuEspecialidad("", false),
        "ESPERANDO_ESPECIALIDAD",
        "menu"
      )
    );
  }

  if (session.step === "ESPERANDO_FRANJA" && session.rut) {
    return finalizar(
      registrarErrorIvrYResponder(
        callSid,
        promptMenuFranjas(
          nombreEspecialidadLegible(session.especialidad || Especialidad.MEDICINA_GENERAL),
          false
        ),
        "ESPERANDO_FRANJA",
        "menu"
      )
    );
  }

  return finalizar(
    registrarErrorIvrYResponder(
      callSid,
      "Disculpe, no logré entenderle bien. Por favor dígame su RUT y la hora o especialidad médica que necesita.",
      "INICIO",
      "open"
    )
  );
}

export async function procesarTurnoVoz(
  callSid: string,
  userSpeech: string
): Promise<VoiceAgentResult> {
  return procesarTurnoIvr(callSid, { speech: userSpeech });
}
