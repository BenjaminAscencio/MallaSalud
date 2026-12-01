"use client";

import React from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Pause,
  Play,
  RotateCcw,
  X,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";
import { useDemoMode } from "./DemoModeProvider";
import "./demo.css";

export default function DemoTopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const {
    status,
    stepIndex,
    totalSteps,
    currentStep,
    isPreparingDb,
    pauseDemo,
    resumeDemo,
    stopDemo,
    nextStep,
    prevStep,
    resetDemoDbAndRestart,
  } = useDemoMode();

  if (status === "off") return null;

  if (status === "paused") {
    return (
      <div className="demo-paused-pill" data-demo-chrome="true">
        <span className="demo-topbar-dot" />
        <span>
          Demo en pausa · Paso {stepIndex + 1}/{totalSteps}
        </span>
        <button
          type="button"
          onClick={resumeDemo}
          className="demo-paused-resume-btn inline-flex items-center gap-1"
        >
          <Play className="w-3 h-3" />
          <span>Reanudar</span>
        </button>
        <button
          type="button"
          onClick={stopDemo}
          title="Salir del Modo Demo"
          aria-label="Salir del Modo Demo"
          className="text-slate-300 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (status === "completed") {
    return (
      <div className="demo-topbar" data-demo-chrome="true" role="region" aria-label="Demo Guiada">
        <div className="demo-topbar-inner">
          <div className="demo-topbar-left">
            <span className="demo-topbar-badge">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
              Demo Completada
            </span>
            <span className="demo-topbar-instruction">
              Ciclo integral verificado: SOME → Portal Web → Teléfono IVR → Box Clínico.
            </span>
          </div>
          <div className="demo-topbar-actions">
            <button
              type="button"
              onClick={resetDemoDbAndRestart}
              disabled={isPreparingDb}
              className="demo-topbar-cta"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isPreparingDb ? "Reiniciando..." : "Reiniciar Demo"}</span>
            </button>
            <button type="button" onClick={stopDemo} className="demo-topbar-btn-exit">
              <X className="w-3.5 h-3.5" />
              <span>Salir</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const wrongRoute = pathname !== currentStep.route;
  const isTransitionToIvr = currentStep.id === "act2-to-ivr";
  const showElenaRutChip = currentStep.acto === 2 || currentStep.acto === 3;

  return (
    <div className="demo-topbar" data-demo-chrome="true" role="region" aria-label="Demo Guiada">
      <div className="demo-topbar-inner">
        <div className="demo-topbar-left">
          <span className="demo-topbar-badge">
            <span className="demo-topbar-dot" />
            Demo
          </span>
          <span className="demo-topbar-speaker">{currentStep.expositor}</span>
          <span className="demo-topbar-progress">
            {currentStep.acto}/4 · {stepIndex + 1}/{totalSteps}
          </span>
          {showElenaRutChip && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/10 border border-white/15 text-amber-200 font-mono text-[10px] font-semibold shrink-0"
              title="RUT de Doña Elena para dictar o marcar"
            >
              <span>5.842.319-K</span>
              {currentStep.acto === 3 && (
                <span className="text-slate-300 font-normal">· 5842319*#</span>
              )}
            </span>
          )}
          <span className="demo-topbar-instruction">{currentStep.instruccion}</span>
        </div>

        <div className="demo-topbar-actions">
          {wrongRoute && (
            <button
              type="button"
              onClick={() => router.push(currentStep.route)}
              className="demo-topbar-cta"
            >
              <span>Ir a {currentStep.route}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}

          {isTransitionToIvr && !wrongRoute && (
            <button
              type="button"
              data-demo-target="demo-go-act3-ivr"
              onClick={() => router.push("/ivr")}
              className="demo-topbar-cta"
            >
              <span>Continuar a Teléfono (/ivr)</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            onClick={prevStep}
            disabled={stepIndex === 0}
            title="Paso anterior"
            aria-label="Paso anterior"
            className="demo-topbar-icon-btn disabled:opacity-40"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={nextStep}
            title="Siguiente paso"
            aria-label="Siguiente paso"
            className="demo-topbar-icon-btn"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={pauseDemo}
            className="demo-topbar-btn"
            title="Pausar guía para usar el sistema libremente"
          >
            <Pause className="w-3 h-3" />
            <span className="hidden md:inline">Pausar</span>
          </button>

          <button
            type="button"
            onClick={resetDemoDbAndRestart}
            disabled={isPreparingDb}
            className="demo-topbar-btn"
            title="Reiniciar base de datos y volver al Paso 1"
          >
            <RotateCcw className={`w-3 h-3 ${isPreparingDb ? "animate-spin" : ""}`} />
            <span className="hidden md:inline">{isPreparingDb ? "..." : "Reiniciar BD"}</span>
          </button>

          <button
            type="button"
            onClick={stopDemo}
            className="demo-topbar-btn-exit"
            title="Cerrar Modo Demo"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
