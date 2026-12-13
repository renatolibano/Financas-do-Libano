import React from "react";
import { render, act, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: FinPages } = await load("src/finance/pages.jsx");
const fin = {
  accounts: makeEntity([]), investments: makeEntity([]), moves: makeEntity([]), debts: makeEntity([]), debtPayments: makeEntity([]), assets: makeEntity([]), liabilities: makeEntity([]),
  snapshots: Object.assign(makeEntity([]), { loading: false, cloud: false, refresh: async () => {} }), scenarios: makeEntity([]), fixed: Object.assign(makeEntity([]), { loading: false }), recurring: Object.assign(makeEntity([]), { loading: false }), budgets: makeEntity([]),
  bal: { ok: true, byAccount: {}, unassigned: 0, cardTotals: {}, total: 0 }, bank: { accounts: [], bills: [], details: [], loans: [] }, month: "2026-12", setMonth() {}, setPage() {}, hideValues: false, aiAvailable: false, effectiveBalance: 0, cashTotal: 0, goals: makeEntity([]),
};
const tx = Object.assign(makeEntity([]), { loadMonth() {} });
for (const page of ["Contas", "Investimentos", "Patrimônio", "Planejamento", "Fluxo de Caixa", "Análises"]) {
  await test(`página "${page}" abre vazia sem erro (dados novos do zero)`, async () => {
    const { container } = render(<FinPages page={page} session={null} tx={tx} fin={fin} />);
    await act(async () => { await tick(60); });
    assert.ok(container.querySelector(".content"), "renderizou o conteúdo");
    assert.ok(!/undefined|NaN|Infinity/.test(container.textContent), "sem undefined/NaN: " + container.textContent.slice(0, 200));
    cleanup();
  });
}
done();
