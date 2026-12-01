export type DemoIvrMode = "simulado" | "vivo";

export interface DemoStep {
  id: string;
  acto: 1 | 2 | 3 | 4;
  actoNombre: string;
  expositor: string;
  route: string;
  targetSelector: string;
  titulo: string;
  instruccion: string;
  freeInteraction?: boolean;
  advanceOn:
    | { type: "route"; route: string }
    | { type: "event"; event: string };
}

const STEPS_ACTO_1_Y_2: DemoStep[] = [
  // ACTO 1: PERSONAL SOME (INTEGRANTE 1)
  {
    id: "act1-login-some",
    acto: 1,
    actoNombre: "Agendas SOME",
    expositor: "Integrante 1 · SOME",
    route: "/login",
    targetSelector: "[data-demo-target='login-some-form']",
    titulo: "Iniciar sesión como SOME",
    instruccion: "Selecciona la credencial SOME Admin e ingresa a la intranet.",
    advanceOn: { type: "route", route: "/some/agendas" },
  },
  {
    id: "act1-open-modal",
    acto: 1,
    actoNombre: "Agendas SOME",
    expositor: "Integrante 1 · SOME",
    route: "/some/agendas",
    targetSelector: "[data-demo-target='some-open-create-agenda']",
    titulo: "Abrir apertura de agenda",
    instruccion: "Pulsa '+ Publicar Nueva Agenda' para habilitar las horas médicas de hoy.",
    advanceOn: { type: "event", event: "some-modal-opened" },
  },
  {
    id: "act1-create-agenda",
    acto: 1,
    actoNombre: "Agendas SOME",
    expositor: "Integrante 1 · SOME",
    route: "/some/agendas",
    targetSelector: "[data-demo-target='some-agenda-modal-form']",
    titulo: "Personalizar bloques y publicar",
    instruccion:
      "Elige un perfil (Mañana, Tarde o Completa), apaga o enciende bloques y publica la agenda.",
    advanceOn: { type: "event", event: "agenda-created" },
  },
  {
    id: "act1-go-portal",
    acto: 1,
    actoNombre: "Agendas SOME",
    expositor: "Integrante 1 · SOME",
    route: "/some/agendas",
    targetSelector: "[data-demo-target='intranet-go-portal']",
    titulo: "Ir al Portal Paciente",
    instruccion: "Con los cupos publicados, abre 'Portal Paciente ↗' para simular al cuidador.",
    advanceOn: { type: "route", route: "/" },
  },

  // ACTO 2: PORTAL WEB — CUIDADOR DE DOÑA ELENA (INTEGRANTE 1)
  {
    id: "act2-rut-elena",
    acto: 2,
    actoNombre: "Portal Paciente",
    expositor: "Integrante 1 · Portal Web",
    route: "/",
    targetSelector: "[data-demo-target='portal-step1-identificacion']",
    titulo: "Ingresar RUT de Doña Elena",
    instruccion:
      "Elige 'Familiar / Adulto Mayor', ingresa 5.842.319-K y continúa al agendamiento.",
    advanceOn: { type: "event", event: "portal-step-2" },
  },
  {
    id: "act2-select-medicina",
    acto: 2,
    actoNombre: "Portal Paciente",
    expositor: "Integrante 1 · Portal Web",
    route: "/",
    targetSelector: "[data-demo-target='portal-esp-medicina']",
    titulo: "Elegir Medicina General",
    instruccion: "Observa la prioridad ★ Cuota 60+ Protegida y entra a Medicina General.",
    advanceOn: { type: "event", event: "portal-step-3" },
  },
  {
    id: "act2-select-bloque",
    acto: 2,
    actoNombre: "Portal Paciente",
    expositor: "Integrante 1 · Portal Web",
    route: "/",
    targetSelector: "[data-demo-target='portal-bloques-grid']",
    titulo: "Retener bloque (2 minutos)",
    instruccion: "Selecciona un horario disponible para activar el bloqueo temporal de 2 minutos.",
    advanceOn: { type: "event", event: "portal-bloque-retenido" },
  },
  {
    id: "act2-confirmar",
    acto: 2,
    actoNombre: "Portal Paciente",
    expositor: "Integrante 1 · Portal Web",
    route: "/",
    targetSelector: "[data-demo-target='portal-btn-confirmar']",
    titulo: "Confirmar reserva web",
    instruccion: "Pulsa 'Confirmar y Reservar Hora' para registrar la cita y emitir el comprobante.",
    advanceOn: { type: "event", event: "portal-step-4" },
  },
  {
    id: "act2-to-ivr",
    acto: 2,
    actoNombre: "Portal Paciente",
    expositor: "Cambio a Integrante 2",
    route: "/",
    targetSelector: "[data-demo-target='demo-go-act3-ivr']",
    titulo: "Pasar al Teléfono de Doña Elena",
    instruccion: "Pulsa 'Continuar a Teléfono (/ivr)' en la barra superior para iniciar el Acto 3.",
    advanceOn: { type: "route", route: "/ivr" },
  },
];

const STEPS_ACTO_3_LIBRE: DemoStep[] = [
  {
    id: "act3-ivr-libre",
    acto: 3,
    actoNombre: "Canal Telefónico IVR",
    expositor: "Integrante 2 · Prueba Telefónica Libre",
    route: "/ivr",
    freeInteraction: true,
    targetSelector: "[data-demo-target='ivr-dual-stage']",
    titulo: "Prueba telefónica libre",
    instruccion:
      "Usa Teléfono Simulado o Llamada Real Twilio (RUT 5.842.319-K). Avanza solo al completar la cita o anulación.",
    advanceOn: { type: "event", event: "ivr-act3-completed" },
  },
  {
    id: "act3-logout",
    acto: 3,
    actoNombre: "Canal Telefónico IVR",
    expositor: "Integrante 2 · Box Clínico",
    route: "/ivr",
    targetSelector: "[data-demo-target='intranet-logout']",
    titulo: "Cerrar sesión SOME",
    instruccion:
      "Muestra el SMS y el bloque actualizado; luego pulsa 'Cerrar Sesión' para entrar al Box.",
    advanceOn: { type: "route", route: "/login" },
  },
];

const STEPS_ACTO_4: DemoStep[] = [
  {
    id: "act4-login-doc",
    acto: 4,
    actoNombre: "Box Clínico",
    expositor: "Integrante 2 · Box Clínico",
    route: "/login",
    targetSelector: "[data-demo-target='login-doctor-form']",
    titulo: "Iniciar sesión como Dr. Carlos Muñoz",
    instruccion: "Selecciona Box 101 Médico (carlos.munoz@cesfam.cl) e ingresa.",
    advanceOn: { type: "route", route: "/doctor" },
  },
  {
    id: "act4-nsp",
    acto: 4,
    actoNombre: "Box Clínico",
    expositor: "Integrante 2 · Box Clínico",
    route: "/doctor",
    targetSelector: "[data-demo-target='box-btn-nsp-preloaded']",
    titulo: "Marcar No Asistió (NSP)",
    instruccion:
      "Marca al paciente precargado de primera hora (Matías Rojas) como 'No Asistió (NSP)'.",
    advanceOn: { type: "event", event: "box-nsp-marked" },
  },
  {
    id: "act4-atendida",
    acto: 4,
    actoNombre: "Box Clínico",
    expositor: "Integrante 2 · Box Clínico",
    route: "/doctor",
    targetSelector: "[data-demo-target='box-btn-atendida-elena']",
    titulo: "Marcar a Doña Elena como Atendida",
    instruccion:
      "Marca la cita reagendada de Doña Elena (VOZ_IVR) como 'Atendido' para completar el ciclo.",
    advanceOn: { type: "event", event: "box-atendida-marked" },
  },
];

export function getDemoSteps(_ivrMode: DemoIvrMode = "simulado"): DemoStep[] {
  return [...STEPS_ACTO_1_Y_2, ...STEPS_ACTO_3_LIBRE, ...STEPS_ACTO_4];
}

export const DEMO_STEPS: DemoStep[] = getDemoSteps("simulado");
