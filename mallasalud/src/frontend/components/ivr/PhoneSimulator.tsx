"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Phone,
  PhoneOff,
  Volume2,
  VolumeX,
  MessageSquare,
  Clock,
  CheckCircle2,
  User,
  Calendar,
  Delete,
  Wifi,
  BatteryCharging,
} from "lucide-react";
import { IvrCallSession, IvrTimeSlot, IvrTranscriptEntry } from "@/shared/types/ivr";
import "./PhoneSimulator.css";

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

interface PhoneSimulatorProps {
  mode?: "simulado" | "twilio";
  slots: IvrTimeSlot[];
  sessions: IvrCallSession[];
  recentSms: RecentSmsItem[];
  dtmfBuffer: string;
  setDtmfBuffer: React.Dispatch<React.SetStateAction<string>>;
  isSimulating: boolean;
  onStartWelcome: () => Promise<void>;
  onSendDtmf: (digits?: string) => Promise<void>;
  onClearFlow: () => Promise<void>;
  // Props para modo Llamada Real (Twilio)
  phoneNumber?: string;
  setPhoneNumber?: React.Dispatch<React.SetStateAction<string>>;
  webhookUrl?: string;
  setWebhookUrl?: React.Dispatch<React.SetStateAction<string>>;
  twilioFromNumber?: string;
  isCalling?: boolean;
  configuringInbound?: boolean;
  callStatusMessage?: string | null;
  onStartRealCall?: () => Promise<void>;
  onConfigureInbound?: () => Promise<void>;
}

const DTMF_FREQS: Record<string, [number, number]> = {
  "1": [697, 1209],
  "2": [697, 1336],
  "3": [697, 1477],
  "4": [770, 1209],
  "5": [770, 1336],
  "6": [770, 1477],
  "7": [852, 1209],
  "8": [852, 1336],
  "9": [852, 1477],
  "*": [941, 1209],
  "0": [941, 1336],
  "#": [941, 1477],
};

const KEYPAD_KEYS: Array<{ key: string; sub?: string }> = [
  { key: "1", sub: "PEDIR / SÍ" },
  { key: "2", sub: "ANULAR / NO" },
  { key: "3", sub: "DEF" },
  { key: "4", sub: "GHI" },
  { key: "5", sub: "JKL" },
  { key: "6", sub: "MNO" },
  { key: "7", sub: "PQRS" },
  { key: "8", sub: "TUV" },
  { key: "9", sub: "REPETIR" },
  { key: "*", sub: "LETRA K" },
  { key: "0", sub: "+" },
  { key: "#", sub: "ENVIAR" },
];

function formatTextForSpeech(text: string): string {
  return (text || "")
    .replace(/\bMS-([A-Z0-9]+)\b/gi, "MS guion $1")
    .replace(/Dr\(a\)\./gi, "Doctor");
}

function scoreSpanishVoice(v: SpeechSynthesisVoice): number {
  const lang = v.lang.toLowerCase();
  if (!lang.startsWith("es")) return -1;
  const name = v.name.toLowerCase();
  let score = 0;
  if (lang === "es-cl") score += 45;
  else if (lang.startsWith("es-419") || lang === "es-mx" || lang === "es-ar" || lang === "es-co") score += 28;
  else if (lang === "es-es") score += 16;

  if (/(natural|neural|online)/i.test(name)) score += 60;
  if (/google/i.test(name)) score += 42;
  if (/(catalina|lorenzo|dalia|paloma|salome|camila|elvira|sofia|elena|valeria|isabela)/i.test(name)) {
    score += 22;
  }
  if (!v.localService) score += 12;
  if (/(helena|sabina|pablo|raul|laura|david|mark)/i.test(name) && !/(natural|neural|online)/i.test(name)) {
    score -= 15;
  }
  return score;
}

export default function PhoneSimulator({
  mode = "simulado",
  slots,
  sessions,
  recentSms,
  dtmfBuffer,
  setDtmfBuffer,
  isSimulating,
  onStartWelcome,
  onSendDtmf,
  onClearFlow,
  phoneNumber = "",
  setPhoneNumber,
  webhookUrl = "",
  setWebhookUrl,
  twilioFromNumber = "",
  isCalling = false,
  configuringInbound = false,
  callStatusMessage = null,
  onStartRealCall,
  onConfigureInbound,
}: PhoneSimulatorProps) {
  const isTwilioMode = mode === "twilio";
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [smsSeenBeforeCall, setSmsSeenBeforeCall] = useState<string | null>(null);
  const [spanishVoices, setSpanishVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>("");

  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  const activeSession = sessions[0];
  const transcripts: IvrTranscriptEntry[] = activeSession?.transcript || [];
  const callActive = transcripts.length > 0;
  const currentStep = activeSession?.step || "INICIO";

  const singleDigitSteps = useMemo(
    () =>
      new Set([
        "INICIO",
        "ESPERANDO_ESPECIALIDAD",
        "ESPERANDO_FRANJA",
        "ELIGIENDO_HORA_FRANJA",
        "CONFIRMANDO_SUGERENCIA",
        "CONFIRMANDO_REAGENDAMIENTO",
        "ELIGIENDO_HORA_REAGENDAMIENTO",
        "COMPLETADO",
      ]),
    []
  );

  // Cargar voces naturales en español de forma reactiva (voiceschanged)
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const refreshVoices = () => {
      const list = window.speechSynthesis
        .getVoices()
        .filter((v) => v.lang.toLowerCase().startsWith("es"))
        .sort((a, b) => scoreSpanishVoice(b) - scoreSpanishVoice(a));
      setSpanishVoices(list);
      setSelectedVoiceUri((prev) => {
        if (prev && list.some((v) => v.voiceURI === prev)) return prev;
        return list[0]?.voiceURI || "";
      });
    };

    refreshVoices();
    window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", refreshVoices);
    };
  }, []);

  // Cronómetro de llamada
  useEffect(() => {
    if (!callActive) {
      setCallSeconds(0);
      return;
    }
    const timer = setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [callActive]);

  // Scroll automático de subtítulos
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [transcripts.length]);

  // Síntesis de voz en español al recibir respuesta nueva de la central
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const botEntries = transcripts.filter((t) => t.speaker === "bot");
    const latest = botEntries[botEntries.length - 1];
    if (!latest || latest.id === lastSpokenIdRef.current) return;

    lastSpokenIdRef.current = latest.id;
    if (!audioEnabled || isTwilioMode) return;

    try {
      window.speechSynthesis.cancel();
      const spokenText = formatTextForSpeech(latest.text);
      const utterance = new SpeechSynthesisUtterance(spokenText);
      const voices = spanishVoices.length > 0 ? spanishVoices : window.speechSynthesis.getVoices();
      const chosen =
        voices.find((v) => v.voiceURI === selectedVoiceUri) ||
        voices
          .filter((v) => v.lang.toLowerCase().startsWith("es"))
          .sort((a, b) => scoreSpanishVoice(b) - scoreSpanishVoice(a))[0];
      if (chosen) utterance.voice = chosen;
      utterance.lang = chosen?.lang || "es-CL";
      utterance.rate = 1.08;
      utterance.pitch = 1.03;
      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  }, [transcripts, audioEnabled, isTwilioMode, spanishVoices, selectedVoiceUri]);

  // Limpiar voz al desmontar
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const playDtmfTone = (key: string) => {
    if (!audioEnabled || typeof window === "undefined") return;
    const freqs = DTMF_FREQS[key];
    if (!freqs) return;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = "sine";
      osc2.type = "sine";
      osc1.frequency.setValueAtTime(freqs[0], now);
      osc2.frequency.setValueAtTime(freqs[1], now);

      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.13);
      osc2.stop(now + 0.13);
    } catch {
      // Ignorar si AudioContext no está disponible
    }
  };

  const handleStartCall = async () => {
    setSmsSeenBeforeCall(recentSms[0]?.id || null);
    lastSpokenIdRef.current = null;
    await onStartWelcome();
  };

  const handleHangup = async () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    lastSpokenIdRef.current = null;
    await onClearFlow();
  };

  const handleKeyPress = async (key: string) => {
    if (isSimulating || !callActive) return;
    playDtmfTone(key);

    if (key === "#") {
      const payload = dtmfBuffer ? `${dtmfBuffer}#` : "#";
      await onSendDtmf(payload);
      return;
    }

    if (singleDigitSteps.has(currentStep) && dtmfBuffer === "") {
      await onSendDtmf(key);
      return;
    }

    setDtmfBuffer((prev) => (prev.length < 12 ? `${prev}${key}` : prev));
  };

  const toggleAudio = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    if (!next && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  };

  const formatTimer = (sec: number) => {
    const m = String(Math.floor(sec / 60)).padStart(2, "0");
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  };

  // Mostrar notificación SMS emergente si llegó un SMS nuevo durante esta llamada
  const latestSms = recentSms[0] || null;
  const showSmsPush =
    callActive &&
    latestSms &&
    latestSms.id !== smsSeenBeforeCall &&
    (currentStep === "COMPLETADO" || latestSms.canal_origen === "VOZ_IVR");

  // Filtrar bloques de Medicina General de hoy (excluyendo el bloque 07:20 de control NSP si existe)
  const slotsMedicina = useMemo(() => {
    const med = slots.filter(
      (s) => s.especialidad === "MEDICINA_GENERAL" && s.hora !== "07:20"
    );
    return med.length > 0 ? med : slots;
  }, [slots]);

  return (
    <div className="phone-sim-layout">
      {/* COLUMNA IZQUIERDA: SMARTPHONE REALISTA */}
      <div className="phone-sim-col-left">
        <div className="phone-device-frame">
          <div className="phone-device-screen">
            {/* Barra superior de estado del celular */}
            <div className="phone-status-bar">
              <span className="font-mono">CESFAM</span>
              <div className="phone-notch" />
              <div className="flex items-center gap-1.5">
                <Wifi className="w-3 h-3" />
                <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
              </div>
            </div>

            {/* Notificación push tipo SMS real */}
            {showSmsPush && latestSms && (
              <div className="phone-sms-toast" role="status">
                <div className="phone-sms-toast-header">
                  <span className="flex items-center gap-1">
                    <MessageSquare className="w-3 h-3" />
                    SMS MallaSalud · Ahora
                  </span>
                  <span className="font-mono text-[9px] text-emerald-300">
                    {latestSms.longitud_caracteres}/160
                  </span>
                </div>
                <p className="phone-sms-toast-body">{latestSms.cuerpo_mensaje}</p>
              </div>
            )}

            {/* Cabecera de llamada */}
            <div className="phone-call-header">
              <div className="phone-call-avatar">
                <Phone className={`w-5 h-5 ${isSpeaking ? "animate-pulse" : ""}`} />
              </div>
              <h2 className="phone-call-title">Central CESFAM MallaSalud</h2>
              <div className="phone-call-subtitle">
                <span className="font-mono">
                  {callActive
                    ? `En llamada · ${formatTimer(callSeconds)}`
                    : isTwilioMode
                    ? "Twilio Voice API · Llamada Real"
                    : "Línea Gratuita 800 500 123"}
                </span>
                {!isTwilioMode && (
                  <button
                    type="button"
                    onClick={toggleAudio}
                    className="phone-audio-toggle"
                    title={audioEnabled ? "Silenciar audio" : "Activar voz y tonos"}
                  >
                    {audioEnabled ? (
                      <>
                        <Volume2 className="w-3 h-3 text-teal-accent" />
                        <span>Voz ON</span>
                      </>
                    ) : (
                      <>
                        <VolumeX className="w-3 h-3 text-slate-400" />
                        <span>Mute</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              {!isTwilioMode && spanishVoices.length > 1 && audioEnabled && (
                <div className="pt-1 flex justify-center">
                  <select
                    aria-label="Seleccionar voz del asistente"
                    value={selectedVoiceUri}
                    onChange={(e) => setSelectedVoiceUri(e.target.value)}
                    className="max-w-[240px] bg-slate-800 border border-slate-700 text-[10px] text-slate-200 rounded-md px-2 py-0.5 truncate"
                  >
                    {spanishVoices.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name.replace(/Microsoft |Google /g, "")} ({v.lang})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Cuerpo de pantalla + Teclado */}
            <div className="phone-screen-body">
              {!callActive ? (
                isTwilioMode ? (
                  <div className="flex-1 flex flex-col justify-between py-2 px-1 gap-3">
                    <div className="space-y-2.5">
                      <p className="text-[11px] text-slate-300 text-center leading-relaxed">
                        Llama a tu celular real vía <strong className="text-teal-accent">Twilio Voice</strong> o activa llamadas entrantes.
                      </p>

                      <div className="space-y-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                            Tu Teléfono (+569...)
                          </label>
                          <input
                            type="text"
                            value={phoneNumber}
                            onChange={(e) => setPhoneNumber?.(e.target.value)}
                            placeholder="+569XXXXXXXX"
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-teal-accent"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-semibold text-slate-400 mb-1">
                            Webhook Público (Cloudflare / Ngrok)
                          </label>
                          <input
                            type="text"
                            value={webhookUrl}
                            onChange={(e) => setWebhookUrl?.(e.target.value)}
                            placeholder="https://...trycloudflare.com"
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-[11px] font-mono text-white focus:outline-none focus:border-teal-accent"
                          />
                        </div>
                      </div>

                      {callStatusMessage && (
                        <div className="rounded-lg bg-slate-900/90 border border-teal-accent/40 px-2.5 py-1.5 text-[10px] font-mono text-teal-200 leading-snug">
                          {callStatusMessage}
                        </div>
                      )}

                      <div className="rounded-lg bg-amber-950/35 border border-amber-700/40 px-2.5 py-1.5 text-[10px] text-amber-200 leading-snug">
                        <strong>Cuenta Trial:</strong> Al contestar presiona <kbd className="px-1 rounded bg-amber-900/60 font-mono">1</kbd> para iniciar el IVR.
                      </div>
                    </div>

                    <div className="space-y-2">
                      <button
                        type="button"
                        id="btn-phone-llamar"
                        data-demo-target="phone-btn-call"
                        onClick={() => onStartRealCall?.()}
                        disabled={isCalling || !phoneNumber || !webhookUrl}
                        className="phone-call-btn-green w-full justify-center disabled:opacity-50"
                      >
                        <Phone className="w-4 h-4" />
                        <span>{isCalling ? "Marcando..." : "Llamar a mi Celular"}</span>
                      </button>

                      {onConfigureInbound && (
                        <button
                          type="button"
                          id="btn-activar-entrantes-twilio"
                          onClick={() => onConfigureInbound()}
                          disabled={configuringInbound || !webhookUrl}
                          className="w-full py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-semibold text-slate-200 transition cursor-pointer disabled:opacity-50"
                        >
                          {configuringInbound
                            ? "Vinculando..."
                            : twilioFromNumber
                            ? `Activar Entrantes (${twilioFromNumber})`
                            : "Activar Entrantes en Webhook"}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="phone-standby-box">
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Simulador telefónico conectado en tiempo real a <strong>PostgreSQL</strong> y motor <strong>DTMF</strong>.
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Escucharás las respuestas por voz del navegador y tonos DTMF reales al presionar cada tecla.
                    </p>
                    <button
                      type="button"
                      id="btn-phone-llamar"
                      data-demo-target="phone-btn-call"
                      onClick={handleStartCall}
                      disabled={isSimulating}
                      className="phone-call-btn-green"
                    >
                      <Phone className="w-4 h-4" />
                      <span>Llamar al CESFAM</span>
                    </button>
                  </div>
                )
              ) : (
                <>
                  {/* Subtítulos en vivo */}
                  <div className="phone-transcript-box">
                    {transcripts
                      .filter((t) => t.speaker !== "system")
                      .slice(-4)
                      .map((entry) => (
                        <div
                          key={entry.id}
                          className={
                            entry.speaker === "user" ? "phone-bubble-user" : "phone-bubble-bot"
                          }
                        >
                          {entry.text}
                        </div>
                      ))}
                    <div ref={transcriptEndRef} />
                  </div>

                  {/* Visor de dígitos marcados */}
                  {currentStep === "ESPERANDO_RUT" && (
                    <div className="space-y-1.5">
                      <div className="phone-dtmf-display">
                        <span className="text-[10px] text-slate-400 uppercase font-semibold">
                          RUT:
                        </span>
                        <span className="phone-dtmf-digits">
                          {dtmfBuffer || "Marque dígitos + #"}
                        </span>
                        {dtmfBuffer && (
                          <button
                            type="button"
                            onClick={() => setDtmfBuffer((p) => p.slice(0, -1))}
                            className="text-slate-400 hover:text-white cursor-pointer"
                            aria-label="Borrar último dígito"
                          >
                            <Delete className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Teclado DTMF realista */}
                  <div
                    className="phone-keypad-zone"
                    data-demo-target={
                      currentStep === "ELIGIENDO_HORA_REAGENDAMIENTO"
                        ? "phone-reagendar-keys"
                        : "phone-rut-zone"
                    }
                  >
                    {currentStep === "ESPERANDO_RUT" && (
                      <button
                        type="button"
                        disabled={isSimulating}
                        onClick={() => {
                          playDtmfTone("#");
                          onSendDtmf("5842319*#");
                        }}
                        className="phone-quick-rut-chip"
                      >
                        Marcar RUT Doña Elena: 5842319*#
                      </button>
                    )}

                    {currentStep === "ELIGIENDO_HORA_REAGENDAMIENTO" &&
                      activeSession?.opcionesReagendar &&
                      activeSession.opcionesReagendar.length > 0 && (
                        <div className="grid grid-cols-2 gap-1.5">
                          {activeSession.opcionesReagendar.map((opt, idx) => (
                            <button
                              key={opt.bloqueId}
                              type="button"
                              disabled={isSimulating}
                              onClick={() => handleKeyPress(String(idx + 1))}
                              className="px-2 py-1 rounded-lg bg-teal-primary/20 hover:bg-teal-primary/35 border border-teal-accent/50 text-teal-100 text-[11px] font-mono font-semibold cursor-pointer transition"
                            >
                              {idx + 1} · {opt.hora} hrs
                            </button>
                          ))}
                        </div>
                      )}

                    <div className="phone-keypad-grid">
                      {KEYPAD_KEYS.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          disabled={isSimulating}
                          data-demo-target={item.key === "1" ? "phone-key-1" : undefined}
                          onClick={() => handleKeyPress(item.key)}
                          className={item.key === "#" ? "phone-key-btn-send" : "phone-key-btn"}
                        >
                          <span>{item.key === "*" ? "* (K)" : item.key}</span>
                          {item.sub && <span className="phone-key-sub">{item.sub}</span>}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={handleHangup}
                      className="phone-call-btn-red"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                      <span>Colgar / Nueva Llamada</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* COLUMNA DERECHA: MONITOR COMPACTO DE AGENDA Y SMS EN TIEMPO REAL */}
      <div className="phone-sim-col-right">
        <div className="ivr-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-teal-primary dark:text-teal-accent" />
              <h3 className="text-sm font-bold text-text-main dark:text-white">
                Agenda en Vivo (Medicina General)
              </h3>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-mint-pale/60 dark:bg-surface-dark-bg text-teal-primary dark:text-teal-accent">
              Estado: {currentStep}
            </span>
          </div>

          {slotsMedicina.length === 0 ? (
            <p className="text-xs text-text-muted dark:text-text-dark-muted py-4 text-center">
              No hay bloques de Medicina General publicados hoy todavía.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
              {slotsMedicina.slice(0, 16).map((slot) => {
                const ocupado =
                  slot.estado === "RESERVADO" || slot.estado === "BLOQUEO_TEMPORAL";
                const esVoz = slot.canalOrigen === "VOZ_IVR";

                return (
                  <div
                    key={slot.id || slot.hora}
                    className={`p-2.5 rounded-xl border text-xs transition-all ${
                      esVoz
                        ? "bg-teal-primary/10 dark:bg-teal-950/35 border-teal-primary dark:border-teal-accent"
                        : ocupado
                        ? "bg-rose-50/70 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/50"
                        : "bg-slate-50/80 dark:bg-surface-dark-bg border-border-subtle dark:border-border-dark"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="font-mono font-bold text-sm text-text-main dark:text-white flex items-center gap-1">
                        <Clock className="w-3 h-3 text-teal-primary dark:text-teal-accent" />
                        {slot.hora}
                      </span>
                      {slot.esCuotaMayor && !ocupado && (
                        <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                          60+
                        </span>
                      )}
                    </div>

                    {ocupado ? (
                      <div className="space-y-0.5 text-[10px]">
                        <div className="flex items-center gap-1 font-semibold text-text-main dark:text-slate-200 truncate">
                          <User className="w-3 h-3 shrink-0" />
                          <span className="truncate">{slot.pacienteNombre || "Reservado"}</span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-text-muted dark:text-slate-400">
                            {slot.codigoReserva || "OCUPADO"}
                          </span>
                          <span
                            className={`px-1 py-0.2 rounded font-bold text-[9px] ${
                              esVoz
                                ? "bg-teal-primary text-white"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200"
                            }`}
                          >
                            {slot.canalOrigen || "WEB"}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[10px] text-teal-primary dark:text-teal-accent font-medium flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>DISPONIBLE</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Últimos tickets SMS */}
        <div className="ivr-card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-teal-primary dark:text-teal-accent" />
              <h3 className="text-sm font-bold text-text-main dark:text-white">
                Respaldo SMS Transaccional (GSM-7 ≤ 160)
              </h3>
            </div>
            <span className="text-[11px] font-mono text-text-muted dark:text-text-dark-muted">
              {recentSms.length} registro(s)
            </span>
          </div>

          {recentSms.length === 0 ? (
            <p className="text-xs text-text-muted dark:text-text-dark-muted">
              Aún no se registran respaldos SMS en esta jornada.
            </p>
          ) : (
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {recentSms.slice(0, 4).map((sms) => (
                <div
                  key={sms.id}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-surface-dark-bg border border-border-subtle dark:border-border-dark text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-text-main dark:text-white">
                        {sms.telefono_destino}
                      </span>
                      {sms.codigo_reserva && (
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-surface-dark border border-border-subtle dark:border-border-dark">
                          {sms.codigo_reserva}
                        </span>
                      )}
                      {sms.canal_origen && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-mint-pale dark:bg-teal-primary/20 text-teal-primary dark:text-teal-accent">
                          {sms.canal_origen}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-bold">
                      {sms.longitud_caracteres}/160 chars
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-text-muted dark:text-slate-300 leading-snug">
                    {sms.cuerpo_mensaje}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
