"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  PhoneIcon,
  ClockIcon,
  MapPinIcon,
  CalendarDaysIcon,
  BuildingOffice2Icon,
  InformationCircleIcon,
} from "@heroicons/react/24/outline";
import { useDemoMode } from "@/frontend/components/demo/DemoModeProvider";
import "./Footer.css";

export default function Footer() {
  const { status, isPreparingDb, startDemo, resumeDemo, prepareDbOnly } = useDemoMode();
  const [preparandoSola, setPreparandoSola] = useState(false);
  const [bdEstado, setBdEstado] = useState<"idle" | "ok" | "error">("idle");
  const bdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (bdTimerRef.current) clearTimeout(bdTimerRef.current);
    };
  }, []);

  const handlePrepararBdSola = async () => {
    if (bdTimerRef.current) clearTimeout(bdTimerRef.current);
    setPreparandoSola(true);
    setBdEstado("idle");
    const ok = await prepareDbOnly();
    setPreparandoSola(false);
    setBdEstado(ok ? "ok" : "error");
    bdTimerRef.current = setTimeout(() => setBdEstado("idle"), 4000);
  };

  return (
    <footer className="site-footer">
      {/* 1. Cuerpo Principal del Footer (4 Columnas) */}
      <div className="site-footer-container">
        <div className="site-footer-grid">
          {/* Columna 1: Identidad y Misión */}
          <div className="site-footer-brand-col">
            <div className="site-footer-brand-header">
              <div className="site-footer-logo-box">
                <Image
                  src="/logo-mallasalud.png"
                  alt="MallaSalud Logo"
                  width={40}
                  height={40}
                  style={{ width: "auto", height: "auto" }}
                  className="site-footer-logo-img"
                />
              </div>
              <div>
                <span className="site-footer-brand-title">
                  MALLA<span className="site-footer-brand-accent">SALUD</span>
                </span>
                <p className="site-footer-brand-subtitle">Red CESFAM Pública</p>
              </div>
            </div>

            <p className="site-footer-description">
              Plataforma omnicanal diseñada para erradicar las filas de madrugada y asegurar el acceso equitativo y oportuno a la atención médica en la salud pública primaria.
            </p>
          </div>

          {/* Columna 2: Especialidades Clínicas */}
          <div>
            <h5 className="site-footer-heading">
              <span className="site-footer-heading-bar" />
              Especialidades
            </h5>
            <ul className="site-footer-list">
              <li>
                <Link href="/#especialidades" className="site-footer-link-bullet">
                  <span className="site-footer-bullet">•</span> Medicina General
                </Link>
              </li>
              <li>
                <Link href="/#especialidades" className="site-footer-link-bullet">
                  <span className="site-footer-bullet">•</span> Odontología
                </Link>
              </li>
              <li>
                <Link href="/#especialidades" className="site-footer-link-bullet">
                  <span className="site-footer-bullet">•</span> Matronería
                </Link>
              </li>
            </ul>
          </div>

          {/* Columna 3: Canales y Enlaces Rápidos */}
          <div>
            <h5 className="site-footer-heading">
              <span className="site-footer-heading-bar" />
              Canales de Acceso
            </h5>
            <ul className="site-footer-list">
              <li>
                <Link href="/" className="site-footer-link-icon">
                  <CalendarDaysIcon className="site-footer-icon" />
                  <span>Portal Paciente: Reservar Cita Web</span>
                </Link>
              </li>
              <li>
                <Link href="/ivr" className="site-footer-link-icon">
                  <PhoneIcon className="site-footer-icon" />
                  <span>
                    {process.env.NEXT_PUBLIC_TWILIO_PHONE
                      ? `Central Telefónica IA: ${process.env.NEXT_PUBLIC_TWILIO_PHONE}`
                      : "Central Telefónica IA 24/7 (Voz y Teclado)"}
                  </span>
                </Link>
              </li>
              <li>
                <Link href="/#faq" className="site-footer-link-icon">
                  <InformationCircleIcon className="site-footer-icon" />
                  <span>Preguntas Frecuentes y Anulación</span>
                </Link>
              </li>
              <li className="pt-2 border-t border-white/10">
                <Link href="/login" className="site-footer-link-icon opacity-85 hover:opacity-100">
                  <BuildingOffice2Icon className="site-footer-icon" />
                  <span>Acceso Funcionarios (SOME / Box)</span>
                </Link>
              </li>
            </ul>
          </div>

          {/* Columna 4: Horarios y Ubicación */}
          <div className="site-footer-info-col">
            <h5 className="site-footer-heading">
              <span className="site-footer-heading-bar" />
              Atención y Ubicación
            </h5>

            <div className="site-footer-info-item">
              <ClockIcon className="site-footer-info-icon" />
              <div>
                <p className="site-footer-info-title">Horario de Consultas CESFAM:</p>
                <p>Lunes a Viernes: 08:00 a 17:00 hrs</p>
                <p className="site-footer-info-subtext">Sábados: 09:00 a 13:00 hrs</p>
              </div>
            </div>

            <div className="site-footer-info-item">
              <ClockIcon className="site-footer-info-icon-sapu" />
              <div>
                <p className="site-footer-info-title">Servicio de Urgencia SAPU:</p>
                <p>Lunes a Domingo: 17:00 a 08:00 hrs (24 hrs fines de semana)</p>
              </div>
            </div>

            <div className="site-footer-info-item-spaced">
              <MapPinIcon className="site-footer-info-icon" />
              <div>
                <p className="site-footer-info-title">Red de Atención Primaria:</p>
                <p>Centro de Salud Familiar (CESFAM) Comunal</p>
                <p className="site-footer-info-subtext">Región Metropolitana, Chile</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Subfooter Limpio con Acceso Discreto a Modo Demo */}
      <div className="site-footer-subfooter">
        <div className="site-footer-subfooter-inner">
          <span className="site-footer-subfooter-brand">MALLASALUD</span>
          <span className="site-footer-subfooter-dot">•</span>
          <span>2026</span>
          <span className="site-footer-subfooter-dot">•</span>
          <span className="site-footer-subfooter-authors">
            Pablo Carrasco &amp; Benjamín Ascencio
          </span>
          <span className="site-footer-subfooter-dot">•</span>
          <button
            type="button"
            id="btn-footer-modo-demo"
            disabled={isPreparingDb}
            onClick={() => (status === "paused" ? resumeDemo() : startDemo())}
            className="site-footer-demo-trigger"
          >
            {isPreparingDb && !preparandoSola
              ? "Preparando demo..."
              : status === "paused"
              ? "Reanudar Demo Guiada"
              : status === "active"
              ? "Demo Guiada Activa"
              : "Modo Demo"}
          </button>
          <span className="site-footer-subfooter-dot">•</span>
          <button
            type="button"
            id="btn-footer-preparar-bd"
            disabled={isPreparingDb}
            onClick={handlePrepararBdSola}
            className="site-footer-demo-trigger"
            title="Reinicia la BD con los datos limpios de la defensa sin activar la guía"
          >
            {preparandoSola
              ? "Preparando BD..."
              : bdEstado === "ok"
              ? "✓ BD lista"
              : bdEstado === "error"
              ? "Error BD"
              : "Preparar BD"}
          </button>
        </div>
      </div>
    </footer>
  );
}
