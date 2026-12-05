"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DemoIvrMode, DemoStep, getDemoSteps } from "@/frontend/demo/demoSteps";
import DemoTopBar from "./DemoTopBar";
import DemoSpotlight from "./DemoSpotlight";

export type DemoStatus = "off" | "active" | "paused" | "completed";

interface DemoStorageState {
  status: DemoStatus;
  stepIndex: number;
  savedRoute: string;
  ivrMode: DemoIvrMode;
}

const STORAGE_KEY = "mallasalud_guided_demo_v1";
const DEMO_EVENT_NAME = "mallasalud:demo-event";

export function emitDemoEvent(type: string, payload?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DEMO_EVENT_NAME, { detail: { type, ...payload } }));
}

interface DemoContextValue {
  status: DemoStatus;
  isDemoActive: boolean;
  isDemoPaused: boolean;
  isDemoCompleted: boolean;
  ivrMode: DemoIvrMode;
  setIvrMode: (mode: DemoIvrMode) => void;
  stepIndex: number;
  totalSteps: number;
  currentStep: DemoStep;
  savedRoute: string;
  isPreparingDb: boolean;
  startDemo: (options?: { resetDb?: boolean; fromStep?: number }) => Promise<void>;
  prepareDbOnly: () => Promise<boolean>;
  pauseDemo: () => void;
  resumeDemo: () => void;
  stopDemo: () => void;
  nextStep: () => void;
  prevStep: () => void;
  resetDemoDbAndRestart: () => Promise<void>;
}

const DemoModeContext = createContext<DemoContextValue | null>(null);

const DEFAULT_STATE: DemoStorageState = {
  status: "off",
  stepIndex: 0,
  savedRoute: "/login",
  ivrMode: "simulado",
};

function readStoredState(): DemoStorageState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<DemoStorageState>;
    const ivrMode: DemoIvrMode = parsed.ivrMode === "vivo" ? "vivo" : "simulado";
    const steps = getDemoSteps(ivrMode);
    const status: DemoStatus =
      parsed.status === "active" ||
      parsed.status === "paused" ||
      parsed.status === "completed"
        ? parsed.status
        : "off";
    const stepIndex =
      typeof parsed.stepIndex === "number" &&
      parsed.stepIndex >= 0 &&
      parsed.stepIndex < steps.length
        ? parsed.stepIndex
        : 0;
    const savedRoute =
      typeof parsed.savedRoute === "string" && parsed.savedRoute.startsWith("/")
        ? parsed.savedRoute
        : steps[stepIndex].route;
    return { status, stepIndex, savedRoute, ivrMode };
  } catch {
    return DEFAULT_STATE;
  }
}

export function DemoModeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = useState<DemoStorageState>(DEFAULT_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [isPreparingDb, setIsPreparingDb] = useState(false);

  useEffect(() => {
    const loaded = readStoredState();
    setState(loaded);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignorar si storage falla
    }
  }, [state, hydrated]);

  const steps = useMemo(() => getDemoSteps(state.ivrMode), [state.ivrMode]);
  const currentStep = steps[state.stepIndex] || steps[0];

  // Avanzar al detectar cambio de ruta cuando el paso actual espera una ruta
  useEffect(() => {
    if (!hydrated || state.status !== "active") return;
    const step = steps[state.stepIndex];
    if (!step) return;

    if (step.advanceOn.type === "route" && pathname === step.advanceOn.route) {
      if (state.stepIndex >= steps.length - 1) {
        setState((prev) => ({
          ...prev,
          status: "completed",
          savedRoute: pathname,
        }));
      } else {
        const nextIdx = state.stepIndex + 1;
        setState((prev) => ({
          ...prev,
          stepIndex: nextIdx,
          savedRoute: steps[nextIdx].route,
        }));
      }
    }
  }, [pathname, hydrated, state.status, state.stepIndex, steps]);

  // Avanzar al recibir evento de negocio de algún módulo
  useEffect(() => {
    if (!hydrated || state.status !== "active") return;

    const handleDemoEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string }>).detail;
      const eventType = detail?.type;
      if (!eventType) return;

      setState((prev) => {
        if (prev.status !== "active") return prev;
        const currentSteps = getDemoSteps(prev.ivrMode);
        const step = currentSteps[prev.stepIndex];
        if (!step) return prev;
        if (step.advanceOn.type === "event" && step.advanceOn.event === eventType) {
          if (prev.stepIndex >= currentSteps.length - 1) {
            return {
              ...prev,
              status: "completed",
              savedRoute: step.route,
            };
          }
          const nextIdx = prev.stepIndex + 1;
          return {
            ...prev,
            stepIndex: nextIdx,
            savedRoute: currentSteps[nextIdx].route,
          };
        }
        return prev;
      });
    };

    window.addEventListener(DEMO_EVENT_NAME, handleDemoEvent);
    return () => window.removeEventListener(DEMO_EVENT_NAME, handleDemoEvent);
  }, [hydrated, state.status]);

  const setIvrMode = useCallback((mode: DemoIvrMode) => {
    setState((prev) => {
      if (prev.ivrMode === mode) return prev;
      const oldSteps = getDemoSteps(prev.ivrMode);
      const newSteps = getDemoSteps(mode);
      const curr = oldSteps[prev.stepIndex];
      let nextIdx = prev.stepIndex;

      if (curr) {
        if (curr.acto === 3) {
          // Si estamos en el cierre de Acto 3, alinear con act3-logout; si no, al inicio de Acto 3
          if (curr.id === "act3-logout") {
            const foundLogout = newSteps.findIndex((s) => s.id === "act3-logout");
            nextIdx = foundLogout >= 0 ? foundLogout : 0;
          } else {
            const firstAct3 = newSteps.findIndex((s) => s.acto === 3);
            nextIdx = firstAct3 >= 0 ? firstAct3 : 0;
          }
        } else if (curr.acto === 4) {
          const foundSame = newSteps.findIndex((s) => s.id === curr.id);
          nextIdx = foundSame >= 0 ? foundSame : Math.min(prev.stepIndex, newSteps.length - 1);
        }
      }

      return {
        ...prev,
        ivrMode: mode,
        stepIndex: Math.max(0, Math.min(nextIdx, newSteps.length - 1)),
        savedRoute: newSteps[Math.max(0, Math.min(nextIdx, newSteps.length - 1))].route,
      };
    });
  }, []);

  const prepararBdDemo = useCallback(async () => {
    setIsPreparingDb(true);
    try {
      await fetch("/api/demo/preparar", { method: "POST" });
      await fetch("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
    } catch (err) {
      console.error("Error preparando BD demo:", err);
    } finally {
      setIsPreparingDb(false);
    }
  }, []);

  const prepareDbOnly = useCallback(async () => {
    setIsPreparingDb(true);
    try {
      const res = await fetch("/api/demo/preparar", { method: "POST" });
      if (res.ok) {
        router.refresh();
      }
      return res.ok;
    } catch (err) {
      console.error("Error preparando BD demo:", err);
      return false;
    } finally {
      setIsPreparingDb(false);
    }
  }, [router]);

  const startDemo = useCallback(
    async (options?: { resetDb?: boolean; fromStep?: number }) => {
      const shouldReset = options?.resetDb ?? true;
      const targetIdx = options?.fromStep ?? 0;
      const currentSteps = getDemoSteps(state.ivrMode);
      const safeIdx = Math.max(0, Math.min(targetIdx, currentSteps.length - 1));
      const targetRoute = currentSteps[safeIdx].route;

      if (shouldReset) {
        await prepararBdDemo();
      }

      setState((prev) => ({
        ...prev,
        status: "active",
        stepIndex: safeIdx,
        savedRoute: targetRoute,
      }));

      if (pathname !== targetRoute) {
        router.push(targetRoute);
      } else {
        router.refresh();
      }
    },
    [pathname, prepararBdDemo, router, state.ivrMode]
  );

  const resetDemoDbAndRestart = useCallback(async () => {
    await startDemo({ resetDb: true, fromStep: 0 });
  }, [startDemo]);

  const pauseDemo = useCallback(() => {
    setState((prev) => {
      const currentSteps = getDemoSteps(prev.ivrMode);
      return {
        ...prev,
        status: "paused",
        savedRoute: pathname || currentSteps[prev.stepIndex]?.route || "/",
      };
    });
  }, [pathname]);

  const resumeDemo = useCallback(() => {
    setState((prev) => {
      const currentSteps = getDemoSteps(prev.ivrMode);
      const step = currentSteps[prev.stepIndex] || currentSteps[0];
      const dest = step.route;
      if (pathname !== dest) {
        router.push(dest);
      }
      return {
        ...prev,
        status: "active",
      };
    });
  }, [pathname, router]);

  const stopDemo = useCallback(() => {
    setState((prev) => ({
      ...DEFAULT_STATE,
      ivrMode: prev.ivrMode,
    }));
  }, []);

  const nextStep = useCallback(() => {
    setState((prev) => {
      const currentSteps = getDemoSteps(prev.ivrMode);
      if (prev.stepIndex >= currentSteps.length - 1) {
        return { ...prev, status: "completed" };
      }
      const nextIdx = prev.stepIndex + 1;
      const dest = currentSteps[nextIdx].route;
      if (pathname !== dest) {
        router.push(dest);
      }
      return {
        ...prev,
        status: "active",
        stepIndex: nextIdx,
        savedRoute: dest,
      };
    });
  }, [pathname, router]);

  const prevStep = useCallback(() => {
    setState((prev) => {
      const currentSteps = getDemoSteps(prev.ivrMode);
      const prevIdx = Math.max(0, prev.stepIndex - 1);
      const dest = currentSteps[prevIdx].route;
      if (pathname !== dest) {
        router.push(dest);
      }
      return {
        ...prev,
        status: "active",
        stepIndex: prevIdx,
        savedRoute: dest,
      };
    });
  }, [pathname, router]);

  const value = useMemo<DemoContextValue>(
    () => ({
      status: state.status,
      isDemoActive: state.status === "active",
      isDemoPaused: state.status === "paused",
      isDemoCompleted: state.status === "completed",
      ivrMode: state.ivrMode,
      setIvrMode,
      stepIndex: state.stepIndex,
      totalSteps: steps.length,
      currentStep,
      savedRoute: state.savedRoute,
      isPreparingDb,
      startDemo,
      prepareDbOnly,
      pauseDemo,
      resumeDemo,
      stopDemo,
      nextStep,
      prevStep,
      resetDemoDbAndRestart,
    }),
    [
      state.status,
      state.ivrMode,
      state.stepIndex,
      state.savedRoute,
      steps.length,
      currentStep,
      isPreparingDb,
      setIvrMode,
      startDemo,
      prepareDbOnly,
      pauseDemo,
      resumeDemo,
      stopDemo,
      nextStep,
      prevStep,
      resetDemoDbAndRestart,
    ]
  );

  return (
    <DemoModeContext.Provider value={value}>
      <DemoTopBar />
      {children}
      <DemoSpotlight />
    </DemoModeContext.Provider>
  );
}

export function useDemoMode(): DemoContextValue {
  const ctx = useContext(DemoModeContext);
  if (!ctx) {
    throw new Error("useDemoMode debe usarse dentro de DemoModeProvider");
  }
  return ctx;
}
