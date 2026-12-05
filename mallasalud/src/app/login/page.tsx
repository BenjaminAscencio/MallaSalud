"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { LockClosedIcon, ArrowLeftIcon, PlayCircleIcon } from "@heroicons/react/24/outline";
import { FontScaleControl } from "@/frontend/components/common";
import { useDemoMode } from "@/frontend/components/demo/DemoModeProvider";
import "./login.css";

export default function LoginPage() {
  const { status, isDemoActive, currentStep, isPreparingDb, startDemo, resumeDemo } = useDemoMode();
  const [identificador, setIdentificador] = useState("");
  const [password, setPassword] = useState("");
  const [cargando, setCargando] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isSomeDemoStep = isDemoActive && currentStep.id === "act1-login-some";
  const isDoctorDemoStep = isDemoActive && currentStep.id === "act4-login-doc";

  useEffect(() => {
    const savedTheme = localStorage.getItem("mallasalud_theme");
    if (savedTheme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setCargando(true);

    try {
      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identificador, password }),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Credenciales incorrectas.");
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const nextParam = params.get("next");
      let destination = data.redirectTo || "/some/agendas";

      if (nextParam && nextParam.startsWith("/")) {
        if (
          data.user?.rol === "SOME" &&
          (nextParam.startsWith("/some") || nextParam.startsWith("/ivr"))
        ) {
          destination = nextParam;
        } else if (data.user?.rol === "PROFESIONAL" && nextParam.startsWith("/doctor")) {
          destination = nextParam;
        }
      }

      window.location.assign(destination);
    } catch {
      setErrorMsg("Error de conexión al intentar iniciar sesión.");
    } finally {
      setCargando(false);
    }
  };

  const rellenarDemo = (id: string, pass: string) => {
    setIdentificador(id);
    setPassword(pass);
    setErrorMsg(null);
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="login-brand">
            <div className="login-logo-box">
              <Image
                src="/logo-mallasalud.png"
                alt="MallaSalud Logo"
                width={36}
                height={36}
                style={{ width: "auto", height: "auto" }}
                className="object-contain max-w-full max-h-full"
              />
            </div>
            <div>
              <h1 className="login-title">
                MALLA<span className="text-teal-primary dark:text-teal-accent">SALUD</span>
              </h1>
              <p className="login-subtitle">Intranet Funcionarios CESFAM</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <FontScaleControl compact />
            <Link
              href="/"
              className="text-xs font-medium text-teal-primary dark:text-teal-accent hover:underline inline-flex items-center gap-1"
            >
              <ArrowLeftIcon className="w-3.5 h-3.5" />
              Portal
            </Link>
          </div>
        </div>

        <p className="login-intro">
          Acceso para personal administrativo <strong>SOME</strong> y <strong>Profesionales de Salud</strong> en Box Clínico.
        </p>

        <div
          data-demo-target={
            isSomeDemoStep
              ? "login-some-form"
              : isDoctorDemoStep
              ? "login-doctor-form"
              : undefined
          }
          className="space-y-4 rounded-xl"
        >
          <form onSubmit={handleSubmit} className="login-form">
            <div>
              <label htmlFor="login-identificador" className="login-label">
                Correo Institucional o RUT
              </label>
              <input
                id="login-identificador"
                type="text"
                value={identificador}
                onChange={(e) => setIdentificador(e.target.value)}
                placeholder="Ej: some@cesfam.cl o 14258369-0"
                className="login-input"
                required
                autoComplete="username"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="login-label">
                Contraseña
              </label>
              <input
                id="login-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Ingrese su contraseña"
                className="login-input"
                required
                autoComplete="current-password"
              />
            </div>

            {errorMsg && (
              <div id="login-error-box" className="login-error" role="alert">
                {errorMsg}
              </div>
            )}

            <button
              id="btn-login-submit"
              type="submit"
              disabled={cargando}
              className="login-submit"
            >
              <LockClosedIcon className="w-4 h-4" />
              <span>{cargando ? "Verificando acceso..." : "Ingresar a Intranet"}</span>
            </button>
          </form>

          <details className="login-details" open={isSomeDemoStep || isDoctorDemoStep || undefined}>
            <summary className="login-details-summary">
              Credenciales de evaluación rápida
            </summary>
            <div className="mt-2.5 space-y-1.5">
              <button
                type="button"
                disabled={isDoctorDemoStep}
                onClick={() => rellenarDemo("some@cesfam.cl", "Some2026!")}
                className={`login-demo-btn ${
                  isSomeDemoStep
                    ? "border-teal-primary ring-2 ring-teal-primary/30 bg-mint-pale/40 dark:bg-surface-dark-accent"
                    : isDoctorDemoStep
                    ? "opacity-40 cursor-not-allowed"
                    : ""
                }`}
              >
                <span>
                  <strong className="text-teal-primary dark:text-teal-accent">SOME Admin:</strong>{" "}
                  some@cesfam.cl
                </span>
                <span className="font-mono text-[10px] text-text-subtle">Some2026!</span>
              </button>
              <button
                type="button"
                disabled={isSomeDemoStep}
                onClick={() => rellenarDemo("carlos.munoz@cesfam.cl", "Doctor2026!")}
                className={`login-demo-btn ${
                  isDoctorDemoStep
                    ? "border-teal-primary ring-2 ring-teal-primary/30 bg-mint-pale/40 dark:bg-surface-dark-accent"
                    : isSomeDemoStep
                    ? "opacity-40 cursor-not-allowed"
                    : ""
                }`}
              >
                <span>
                  <strong className="text-teal-primary dark:text-teal-accent">Box 101 Médico:</strong>{" "}
                  carlos.munoz@cesfam.cl
                </span>
                <span className="font-mono text-[10px] text-text-subtle">Doctor2026!</span>
              </button>
              <button
                type="button"
                disabled={isSomeDemoStep || isDoctorDemoStep}
                onClick={() => rellenarDemo("valentina.silva@cesfam.cl", "Doctor2026!")}
                className={`login-demo-btn ${
                  isSomeDemoStep || isDoctorDemoStep ? "opacity-40 cursor-not-allowed" : ""
                }`}
              >
                <span>
                  <strong className="text-teal-primary dark:text-teal-accent">Box 102 Médico:</strong>{" "}
                  valentina.silva@cesfam.cl
                </span>
                <span className="font-mono text-[10px] text-text-subtle">Doctor2026!</span>
              </button>
            </div>
          </details>
        </div>

        {status !== "active" && (
          <div className="pt-2 border-t border-border-subtle dark:border-border-dark flex items-center justify-between text-xs text-text-muted dark:text-text-dark-muted">
            <span>Presentación de Defensa</span>
            <button
              type="button"
              onClick={() => (status === "paused" ? resumeDemo() : startDemo())}
              disabled={isPreparingDb}
              className="inline-flex items-center gap-1 font-semibold text-teal-primary dark:text-teal-accent hover:underline cursor-pointer disabled:opacity-50"
            >
              <PlayCircleIcon className="w-4 h-4" />
              <span>
                {isPreparingDb
                  ? "Preparando BD..."
                  : status === "paused"
                  ? "Reanudar Demo Guiada"
                  : "Iniciar Modo Demo"}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
