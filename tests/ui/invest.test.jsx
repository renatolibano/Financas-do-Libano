import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: Investimentos } = await load("src/finance/Investimentos.jsx");
const calc = await load("src/finance/calc.js");
const T = calc.todayISO();
const mk = (inv = [], moves = [], bank = {}) => ({
  accounts: makeEntity([{ id: "A", name: "Conta A", kind: "bank", archived: false }]), investments: makeEntity(inv), moves: makeEntity(moves),
  bank: { accounts: [], details: [], ...bank }, hideValues: false,
});
const submit = async () => { await act(async () => { fireEvent.submit(document.body.querySelector("form")); await tick(20); }); };
const rowOf = (c, name) => Array.from(c.querySelectorAll(".finList > div")).find((x) => x.textContent.includes(name));

await test("cadastrar investimento: grava ativo e o primeiro aporte com valor depois", async () => {
  const fin = mk(); const { container } = render(<Investimentos tx={makeEntity([])} fin={fin} />);
  fireEvent.click(btn(container, "Novo"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Nome"), { target: { value: "CDB Banco X" } });
  fireEvent.change(field(m, "Valor investido"), { target: { value: "1000" } });
  fireEvent.change(field(m, "Valor atual"), { target: { value: "1040" } });
  fireEvent.change(field(m, "Rentabilidade contratada"), { target: { value: "110% CDI" } });
  await submit();
  const a = fin.investments.calls.add[0];
  assert.equal(a.name, "CDB Banco X"); assert.equal(a.asset_class, "cdb"); assert.equal(a.invested, 1000); assert.equal(a.current_value, 1040); assert.equal(a.data_source, "manual"); assert.equal(a.rate_label, "110% CDI");
  const mv = fin.moves.calls.add[0];
  assert.equal(mv.investment_id, a.id); assert.equal(mv.kind, "aporte"); assert.equal(mv.amount, 1000); assert.equal(mv.value_after, 1040);
  cleanup();
});

await test("totais e resultado: valor atual, investido e resultado vêm dos registros", async () => {
  const inv = [{ id: "i1", name: "CDB", asset_class: "cdb", invested: 1000, current_value: 1100, active: true, data_source: "manual" }];
  const moves = [{ id: "m1", investment_id: "i1", kind: "aporte", amount: 1000, date: T, value_after: 1000 }, { id: "m2", investment_id: "i1", kind: "rendimento", amount: 20, date: T }];
  const { container } = render(<Investimentos tx={makeEntity([])} fin={mk(inv, moves)} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /1\.100,00/); assert.match(t, /\+R\$\s*120,00|120,00/, "resultado = 1100 + 20 - 1000");
  assert.match(t, /12,0%/);
  cleanup();
});

await test("aporte lançando na conta: transferência para fora (não é despesa), move e ativo atualizados", async () => {
  const inv = [{ id: "i1", name: "Tesouro", asset_class: "tesouro", invested: 500, current_value: 520, active: true }];
  const fin = mk(inv, []); const tx = makeEntity([]);
  const { container } = render(<Investimentos tx={tx} fin={fin} />);
  fireEvent.click(rowOf(container, "Tesouro").querySelector('button[title^="Registrar"]'));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Valor"), { target: { value: "200" } });
  fireEvent.change(field(m, "Sai de qual conta"), { target: { value: "A" } });
  await submit();
  const t = tx.calls.add[0];
  assert.equal(t.kind, "transfer"); assert.equal(t.type, "out"); assert.equal(t.account_to_id, null); assert.equal(t.invest_id, "i1"); assert.equal(t.cat, null); assert.equal(t.value, 200);
  const mv = fin.moves.calls.add[0]; assert.equal(mv.kind, "aporte"); assert.equal(mv.value_after, 720);
  const [, patch] = fin.investments.calls.update[0]; assert.equal(patch.current_value, 720); assert.equal(patch.invested, 700);
  cleanup();
});

await test("rendimento na conta entra como receita; retirada maior que o valor é recusada", async () => {
  const inv = [{ id: "i1", name: "FII X", asset_class: "fii", invested: 1000, current_value: 1000, active: true }];
  const fin = mk(inv, []); const tx = makeEntity([]);
  const { container } = render(<Investimentos tx={tx} fin={fin} />);
  fireEvent.click(rowOf(container, "FII X").querySelector('button[title^="Registrar"]'));
  let m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "O que aconteceu"), { target: { value: "rendimento" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "8.5" } });
  fireEvent.change(field(m, "Caiu em qual conta"), { target: { value: "A" } });
  await submit();
  const t = tx.calls.add[0]; assert.equal(t.kind, "normal"); assert.equal(t.type, "in"); assert.equal(t.cat, "Rendimentos"); assert.equal(t.value, 8.5);
  assert.equal(fin.investments.calls.update[0][1].current_value, 1000, "rendimento recebido em caixa não muda o valor do ativo");
  fireEvent.click(rowOf(container, "FII X").querySelector('button[title^="Registrar"]'));
  m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "O que aconteceu"), { target: { value: "retirada" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "5000" } });
  await submit();
  assert.match(document.body.querySelector(".finAlert").textContent, /passa do valor atual/);
  cleanup();
});

await test("atualizar valor atual grava registro 'valor' e rótulos de origem; importados do banco ficam só leitura", async () => {
  const inv = [{ id: "i1", name: "Ação Y", asset_class: "acoes", invested: 100, current_value: 100, active: true, data_source: "estimated", quantity: 10 }];
  const bank = { accounts: [{ type: "INVESTMENT", pluggy_account_id: "p1", name: "LCI Banco", balance: 2100, institution_name: "Banco" }], details: [{ pluggy_account_id: "p1", kind: "LCI", invested_amount: 2000, profit: 100 }] };
  const fin = mk(inv, [], bank); const { container } = render(<Investimentos tx={makeEntity([])} fin={fin} />);
  assert.match(container.textContent, /Estimado por você/); assert.match(container.textContent, /Importado do banco/);
  assert.match(container.textContent, /4\.\d00,00|2\.200,00/, "carteira = 100 + 2100");
  const imp = rowOf(container, "LCI Banco"); assert.ok(!imp.querySelector('button[title="Editar"]'), "importado não edita");
  fireEvent.click(rowOf(container, "Ação Y").querySelector('button[title="Atualizar valor atual"]'));
  const m = document.body.querySelector(".modal");
  assert.equal(field(m, "O que aconteceu").value, "valor");
  fireEvent.change(field(m, "Novo valor atual"), { target: { value: "135.5" } });
  await submit();
  assert.equal(fin.moves.calls.add[0].kind, "valor"); assert.equal(fin.moves.calls.add[0].value_after, 135.5);
  assert.equal(fin.investments.calls.update[0][1].current_value, 135.5);
  cleanup();
});
done();
