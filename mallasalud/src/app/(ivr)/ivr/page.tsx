// src/app/(ivr)/ivr/page.tsx
"use client";

import React, { useState, useEffect, useRef } from "react";
import "./ivr.css";
import { PhoneCall, RefreshCw } from "lucide-react";
import { IvrTimeSlot, IvrCallSession } from "@/shared/types/ivr";
import PhoneSimulator from "@/frontend/components/ivr/PhoneSimulator";
import { emitDemoEvent, useDemoMode } from "@/frontend/components/demo/DemoModeProvider";

interface RecentSmsItem {
  id: string;
  telefono_destino: string;
  cuerpo_mensaje: string;
  longitud_caracteres: number;
  estado_envio: string;
  timestamp: string;
  codigo_reserva: string | null;
  especialidad: string | null;
  canal_origen: string | null;
}

export default function IvrPage() {
  const { isDemoActive, currentStep: currentDemoStep } = useDemoMode();
  const [vistaIvr, setVistaIvr] = useState<"telefono" | "consola">("telefono");
  const [webhookUrl, setWebhookUrl] = useState<string>("");
  const [phoneNumber, setPhoneNumber] = useState<string>("");
  const [isCalling, setIsCalling] = useState<boolean>(false);
  const [callStatusMessage, setCallStatusMessage] = useState<string | null>(null);
  const [callSidActive, setCallSidActive] = useState<string | null>(null);

  const [slots, setSlots] = useState<IvrTimeSlot[]>([]);
  const [sessions, setSessions] = useState<IvrCallSession[]>([]);
  const [recentSms, setRecentSms] = useState<RecentSmsItem[]>([]);
  const [twilioFromNumber, setTwilioFromNumber] = useState<string>("");
  const [configuringInbound, setConfiguringInbound] = useState<boolean>(false);
  const [dtmfBuffer, setDtmfBuffer] = useState<string>("");
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [liveCallDetected, setLiveCallDetected] = useState<boolean>(false);

  const liveCompletedEmittedRef = useRef<boolean>(false);

  // Autodetección cuando la llamada real (Twilio) termina el flujo en el Acto 3 libre
  useEffect(() => {
    if (!isDemoActive || currentDemoStep.id !== "act3-ivr-libre") {
      liveCompletedEmittedRef.current = false;
      setLiveCallDetected(false);
      return;
    }
    if (liveCompletedEmittedRef.current) return;

    const hasLiveIvrBooking = slots.some(
      (s) =>
        s.estado === "RESERVADO" &&
        s.rut?.replace(/\./g, "").toUpperCase() === "5842319-K" &&
        s.canalOrigen === "VOZ_IVR"
    );

    const hasLiveCompletedSession = sessions.some(
      (s) =>
        !s.callSid.startsWith("sim-browser") &&
        s.step === "COMPLETADO" &&
        (s.estadoCita === "AGENDADO" || s.estadoCita === "CANCELADO")
    );

    if (hasLiveIvrBooking || hasLiveCompletedSession) {
      liveCompletedEmittedRef.current = true;
      setLiveCallDetected(true);
      emitDemoEvent("ivr-act3-completed");
    }
  }, [slots, sessions, isDemoActive, currentDemoStep.id]);

  const emitStepDemoEvent = (step?: string, data?: any) => {
    if (!step) return;
    if (step === "ESPERANDO_RUT") emitDemoEvent("ivr-step-rut");
    else if (step === "ESPERANDO_ESPECIALIDAD") emitDemoEvent("ivr-step-esp");
    else if (step === "CONFIRMANDO_REAGENDAMIENTO") emitDemoEvent("ivr-step-reagendar");
    else if (step === "ELIGIENDO_HORA_REAGENDAMIENTO") emitDemoEvent("ivr-step-elegir-reagendar");
    else if (step === "COMPLETADO") {
      emitDemoEvent("ivr-completed");
      const estado = data?.reservaData?.status || data?.activeSessions?.[0]?.estadoCita;
      if (
        (estado === "AGENDADO" || estado === "CANCELADO") &&
        !liveCompletedEmittedRef.current
      ) {
        liveCompletedEmittedRef.current = true;
        setLiveCallDetected(true);
        emitDemoEvent("ivr-act3-completed");
      }
    }
  };

  // Autodetectar el host si está corriendo a través de túnel público
  useEffect(() => {
    if (typeof window !== "undefined") {
      const origin = window.location.origin;
      if (origin && !origin.includes("localhost") && !origin.includes("127.0.0.1")) {
        setWebhookUrl(origin);
      }
    }
  }, []);

  // Polling a /api/ivr/status cada 1.5 segundos
  useEffect(() => {
    let isMounted = true;

    const fetchStatus = async () => {
      try {
        const res = await fetch("/api/ivr/status");
        if (!res.ok) return;
        const data = await res.json();
        if (isMounted) {
          if (data.slots) setSlots(data.slots);
          if (data.activeSessions) setSessions(data.activeSessions);
          if (data.recentSms) setRecentSms(data.recentSms);
          if (data.twilioFromNumber) setTwilioFromNumber(data.twilioFromNumber);
          if (data.defaultToNumber) {
            setPhoneNumber((prev) => prev || data.defaultToNumber);
          }
          if (
            data.publicWebhookBaseUrl &&
            typeof window !== "undefined" &&
            (window.location.origin.includes("localhost") ||
              window.location.origin.includes("127.0.0.1"))
          ) {
            setWebhookUrl((prev) => {
              if (!prev) return data.publicWebhookBaseUrl;
              if (
                prev.includes(".trycloudflare.com") &&
                prev !== data.publicWebhookBaseUrl
              ) {
                return data.publicWebhookBaseUrl;
              }
              return prev;
            });
          }
        }
      } catch (err) {
        console.error("Error al obtener estado IVR desde PostgreSQL:", err);
      }
    };

    fetchStatus();
    const interval = setInterval(fetchStatus, 1500);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  // Iniciar llamada telefónica real vía Twilio
  const handleStartCall = async () => {
    liveCompletedEmittedRef.current = false;
    setLiveCallDetected(false);
    setIsCalling(true);
    setCallStatusMessage("Marcando a tu celular vía Twilio Voice...");
    try {
      const res = await fetch("/api/call/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toNumber: phoneNumber,
          webhookBaseUrl: webhookUrl,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "No se pudo iniciar la llamada telefónica");
      }

      setCallSidActive(data.callSid);
      setCallStatusMessage(
        `¡Llamada en curso! SID: ${data.callSid.slice(0, 10)}... Contesta en tu celular y pulsa '1'.`
      );
    } catch (err: any) {
      setCallStatusMessage(`Error: ${err.message}`);
    } finally {
      setIsCalling(false);
    }
  };

  // Configurar número Twilio para recibir llamadas entrantes en este webhook
  const handleConfigureInbound = async () => {
    setConfiguringInbound(true);
    setCallStatusMessage("Configurando webhook de llamadas entrantes en Twilio...");
    try {
      const res = await fetch("/api/ivr/configure-inbound", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookBaseUrl: webhookUrl }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "No se pudo configurar el número entrante.");
      }
      setCallStatusMessage(
        `✓ Llamadas entrantes activas: llama al ${data.phoneNumber} para probar el flujo directo.`
      );
    } catch (err: any) {
      setCallStatusMessage(`Error al activar entrantes: ${err.message}`);
    } finally {
      setConfiguringInbound(false);
    }
  };

  // Reiniciar agenda y liberar horas en PostgreSQL
  const handleResetSchedule = async () => {
    try {
      const res = await fetch("/api/ivr/reset", {
        method: "POST",
      });
      const data = await res.json();
      if (data.slots) setSlots(data.slots);
      if (data.activeSessions) setSessions(data.activeSessions);
      setCallStatusMessage("Horarios de prueba y citas telefónicas liberadas en PostgreSQL.");
    } catch (err) {
      console.error(err);
    }
  };

  // Limpiar historial visual para probar otra llamada sin reiniciar la BD
  const handleClearFlow = async () => {
    liveCompletedEmittedRef.current = false;
    setLiveCallDetected(false);
    setSessions([]);
    setDtmfBuffer("");
    setCallSidActive(`sim-browser-${Date.now()}`);
    try {
      const res = await fetch("/api/ivr/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear_chat" }),
      });
      const data = await res.json();
      if (data.slots) setSlots(data.slots);
      if (data.activeSessions) setSessions(data.activeSessions);
      if (data.recentSms) setRecentSms(data.recentSms);
    } catch (err) {
      console.error(err);
    }
  };

  // Mostrar mensaje inicial de bienvenida IVR sin depender de llamada entrante
  const handleStartWelcome = async () => {
    const targetSid = callSidActive || `sim-browser-${Date.now()}`;
    setCallSidActive(targetSid);
    setDtmfBuffer("");
    setIsSimulating(true);
    try {
      const res = await fetch("/api/ivr/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "welcome", callSid: targetSid }),
      });
      const data = await res.json();
      if (data.slots) setSlots(data.slots);
      if (data.activeSessions) setSessions(data.activeSessions);
      if (data.recentSms) setRecentSms(data.recentSms);
      if (res.ok) emitDemoEvent("ivr-welcome");
    } catch (err) {
      console.error(err);
    } finally {
      setIsSimulating(false);
    }
  };

  // Enviar secuencia DTMF (solo teclado) al motor híbrido IVR
  const handleSendDtmf = async (digitsToSend?: string) => {
    const payload = (digitsToSend ?? dtmfBuffer).trim();
    if (!payload) return;

    const targetSid = callSidActive || "sim-browser-session";
    if (!callSidActive) setCallSidActive(targetSid);

    setIsSimulating(true);
    try {
      const res = await fetch("/api/ivr/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "dtmf",
          digits: payload,
          callSid: targetSid,
        }),
      });
      const data = await res.json();
      if (data.slots) setSlots(data.slots);
      if (data.activeSessions) setSessions(data.activeSessions);
      if (data.recentSms) setRecentSms(data.recentSms);
      setDtmfBuffer("");
      if (res.ok) emitStepDemoEvent(data.step, data);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className="ivr-page">
      {/* CABECERA INSTITUCIONAL */}
      <div className="ivr-header-section">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-teal-primary text-white flex items-center justify-center shadow-xs shrink-0">
              <PhoneCall className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-teal-primary dark:text-mint-medium block">
                Canal Telefónico Automatizado • VOZ_IVR
              </span>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-text-main dark:text-text-dark-main">
                  Central Telefónica CESFAM
                </h1>
                <span className="px-2.5 py-0.5 text-[11px] font-semibold bg-mint-pale dark:bg-surface-dark-accent text-teal-primary dark:text-mint-pale rounded-full border border-border-subtle dark:border-border-dark-accent">
                  PostgreSQL + Twilio
                </span>
              </div>
              <p className="text-xs text-text-muted dark:text-text-dark-muted mt-0.5">
                Validación en Padrón CESFAM, Cita Única Diaria y Cuota Protegida Adulto Mayor 60+
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Modo de vista telefónica"
              className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-surface-dark-bg border border-border-subtle dark:border-border-dark-subtle p-0.5 text-xs"
            >
              <button
                type="button"
                onClick={() => setVistaIvr("telefono")}
                aria-pressed={vistaIvr === "telefono"}
                className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                  vistaIvr === "telefono"
                    ? "bg-teal-primary text-white shadow-2xs"
                    : "text-text-muted dark:text-text-dark-muted hover:text-text-main"
                }`}
              >
                Panel Numérico
              </button>
              <button
                type="button"
                onClick={() => setVistaIvr("consola")}
                aria-pressed={vistaIvr === "consola"}
                className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                  vistaIvr === "consola"
                    ? "bg-teal-primary text-white shadow-2xs"
                    : "text-text-muted dark:text-text-dark-muted hover:text-text-main"
                }`}
              >
                Llamada por Voz
              </button>
            </div>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-bg dark:bg-surface-dark-bg border border-border-subtle dark:border-border-dark-subtle text-xs">
              <span className="w-2.5 h-2.5 rounded-full bg-teal-primary dark:bg-teal-accent ivr-badge-pulse"></span>
              <span className="text-text-main dark:text-text-dark-main font-medium">
                BD en vivo (1.5s)
              </span>
            </div>
            {vistaIvr === "consola" && !isDemoActive && (
              <button
                onClick={handleResetSchedule}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-surface-dark-bg hover:bg-mint-lightest dark:hover:bg-surface-dark-muted text-text-main dark:text-mint-pale border border-border-subtle dark:border-border-dark-subtle transition cursor-pointer"
                title="Liberar citas y restaurar bloques de prueba en la base de datos"
              >
                <RefreshCw className="w-3.5 h-3.5 text-teal-primary dark:text-teal-accent" />
                Reiniciar Horas en BD
              </button>
            )}
          </div>
        </div>
      </div>

      {/* CONTENEDOR PRINCIPAL */}
      <div
        data-demo-target="ivr-dual-stage"
        className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 space-y-5 flex-1"
      >
        {isDemoActive && (
          <div className="rounded-xl bg-white dark:bg-surface-dark-bg border border-border-subtle dark:border-border-dark-subtle px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-text-muted dark:text-text-dark-muted">
                Prueba Telefónica Libre:
              </span>
              <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-surface-dark-card p-0.5 text-xs border border-border-subtle dark:border-border-dark-subtle">
                <button
                  type="button"
                  onClick={() => setVistaIvr("telefono")}
                  className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                    vistaIvr === "telefono"
                      ? "bg-teal-primary text-white shadow-2xs"
                      : "text-text-muted hover:text-text-main"
                  }`}
                >
                  Panel Numérico
                </button>
                <button
                  type="button"
                  onClick={() => setVistaIvr("consola")}
                  className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                    vistaIvr === "consola"
                      ? "bg-teal-primary text-white shadow-2xs"
                      : "text-text-muted hover:text-text-main"
                  }`}
                >
                  Llamada por Voz
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-md bg-mint-lightest dark:bg-surface-dark-card border border-border-subtle font-mono text-[11px] font-semibold text-teal-primary dark:text-mint-pale">
                Elena · 5.842.319-K · DTMF 5842319*#
              </span>
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                  liveCallDetected
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-50 text-text-muted border-border-subtle"
                }`}
              >
                {liveCallDetected ? "Gestión IVR completada" : "Esperando gestión IVR..."}
              </span>
            </div>
          </div>
        )}

        <div data-demo-target={isDemoActive && vistaIvr === "consola" ? "ivr-live-panel" : undefined}>
          <PhoneSimulator
            mode={vistaIvr === "consola" ? "twilio" : "simulado"}
            slots={slots}
            sessions={sessions}
            recentSms={recentSms}
            dtmfBuffer={dtmfBuffer}
            setDtmfBuffer={setDtmfBuffer}
            isSimulating={isSimulating}
            onStartWelcome={handleStartWelcome}
            onSendDtmf={handleSendDtmf}
            onClearFlow={handleClearFlow}
            phoneNumber={phoneNumber}
            setPhoneNumber={setPhoneNumber}
            webhookUrl={webhookUrl}
            setWebhookUrl={setWebhookUrl}
            twilioFromNumber={twilioFromNumber}
            isCalling={isCalling}
            configuringInbound={configuringInbound}
            callStatusMessage={callStatusMessage}
            onStartRealCall={handleStartCall}
            onConfigureInbound={handleConfigureInbound}
          />
        </div>
      </div>
    </div>
  );
}
