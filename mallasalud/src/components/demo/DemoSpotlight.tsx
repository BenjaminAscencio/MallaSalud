"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useDemoMode } from "./DemoModeProvider";
import "./demo.css";

export default function DemoSpotlight() {
  const pathname = usePathname();
  const { status, currentStep, stepIndex } = useDemoMode();
  const [nudge, setNudge] = useState(false);

  const highlightedElRef = useRef<HTMLElement | null>(null);
  const lastScrolledStepRef = useRef<number | null>(null);
  const nudgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isActiveOnRoute =
    status === "active" &&
    pathname === currentStep.route &&
    !currentStep.freeInteraction;

  // Aplicar el borde directamente sobre el elemento objetivo (siempre fijo al elemento al hacer scroll)
  useEffect(() => {
    const clearHighlight = () => {
      if (highlightedElRef.current) {
        highlightedElRef.current.classList.remove("demo-target-highlight", "demo-target-nudge");
        highlightedElRef.current = null;
      }
    };

    if (!isActiveOnRoute) {
      clearHighlight();
      return;
    }

    const syncHighlight = () => {
      const target = document.querySelector(currentStep.targetSelector) as HTMLElement | null;
      if (highlightedElRef.current && highlightedElRef.current !== target) {
        highlightedElRef.current.classList.remove("demo-target-highlight", "demo-target-nudge");
        highlightedElRef.current = null;
      }
      if (!target) return;

      highlightedElRef.current = target;
      if (!target.classList.contains("demo-target-highlight")) {
        target.classList.add("demo-target-highlight");
      }

      if (lastScrolledStepRef.current !== stepIndex) {
        lastScrolledStepRef.current = stepIndex;
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };

    syncHighlight();

    const observer = new MutationObserver(() => syncHighlight());
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    const interval = setInterval(syncHighlight, 350);

    return () => {
      observer.disconnect();
      clearInterval(interval);
      clearHighlight();
    };
  }, [isActiveOnRoute, currentStep.targetSelector, stepIndex]);

  // Reflejar estado amarillo al intentar hacer clic fuera (sin brillo ni fondos oscuros)
  useEffect(() => {
    const el = highlightedElRef.current;
    if (!el) return;
    if (isActiveOnRoute && nudge) {
      el.classList.add("demo-target-nudge");
    } else {
      el.classList.remove("demo-target-nudge");
    }
  }, [isActiveOnRoute, nudge]);

  // Candado estricto: solo permite interacción dentro de la barra demo o del objetivo del paso actual
  useEffect(() => {
    if (!isActiveOnRoute) {
      setNudge(false);
      return;
    }

    const triggerNudge = () => {
      setNudge(true);
      if (nudgeTimerRef.current) clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = setTimeout(() => setNudge(false), 650);
    };

    const isAllowedNode = (node: EventTarget | null): boolean => {
      if (!(node instanceof Element)) return false;
      if (node.closest("[data-demo-chrome='true']")) return true;
      const target = document.querySelector(currentStep.targetSelector);
      if (!target) return false;
      return target === node || target.contains(node);
    };

    const blockIfOutside = (e: Event) => {
      if (isAllowedNode(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      if ("stopImmediatePropagation" in e && typeof e.stopImmediatePropagation === "function") {
        e.stopImmediatePropagation();
      }
      triggerNudge();
    };

    const handleKeydown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (isAllowedNode(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      triggerNudge();
    };

    document.addEventListener("pointerdown", blockIfOutside, true);
    document.addEventListener("click", blockIfOutside, true);
    document.addEventListener("submit", blockIfOutside, true);
    document.addEventListener("keydown", handleKeydown, true);

    return () => {
      document.removeEventListener("pointerdown", blockIfOutside, true);
      document.removeEventListener("click", blockIfOutside, true);
      document.removeEventListener("submit", blockIfOutside, true);
      document.removeEventListener("keydown", handleKeydown, true);
      if (nudgeTimerRef.current) clearTimeout(nudgeTimerRef.current);
    };
  }, [isActiveOnRoute, currentStep.targetSelector]);

  return null;
}
