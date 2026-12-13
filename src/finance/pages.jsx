import React from "react";
import "./finance.css";
import { lazy, Suspense } from "react";

// Cada tela da central financeira é carregada só quando aberta (mantém o carregamento inicial do app leve).
const Contas = lazy(() => import("./Contas"));
const Investimentos = lazy(() => import("./Investimentos"));
const Patrimonio = lazy(() => import("./Patrimonio"));
const Planejamento = lazy(() => import("./Planejamento"));
const FluxoCaixa = lazy(() => import("./FluxoCaixa"));
const Analises = lazy(() => import("./Analises"));

export default function FinPages({ page, session, tx, fin }) {
  const props = { session, tx, fin };
  return (
    <Suspense fallback={null}>
      {page === "Contas" && <Contas {...props} />}
      {page === "Investimentos" && <Investimentos {...props} />}
      {page === "Patrimônio" && <Patrimonio {...props} />}
      {page === "Planejamento" && <Planejamento {...props} />}
      {page === "Fluxo de Caixa" && <FluxoCaixa {...props} />}
      {page === "Análises" && <Analises {...props} />}
    </Suspense>
  );
}
