// =====================================================================
//  Consultas com nutricionista.
//    #/consultas        → resumo do período + tabela das consultas
//    #/consultas/nova   → formulário para uma consulta nova
//    #/consultas/<id>   → editar uma consulta
// =====================================================================
import { estado, recarregarBase, ir } from '../app.js';
import * as db from '../data.js';
import * as st from '../stats.js';
import { $, $$, esc, hoje, nomeMes, dataCurta, diasEntre, duracao, num, lerNumero, janela, aviso, mostrarErro } from '../util.js';

// Colunas da tabela: campo, título, unidade, e se descer é "bom".
const MEDIDAS = [
  { campo: 'peso', titulo: 'Peso', un: 'kg', baixarEBom: true },
  { campo: 'imc', titulo: 'IMC', un: '', baixarEBom: true },
  { campo: 'massa_gorda_pct', titulo: 'M. gorda', un: '%', baixarEBom: true },
  { campo: 'massa_muscular_kg', titulo: 'M. muscular', un: 'kg', baixarEBom: false },
  { campo: 'gordura_visceral', titulo: 'G. visceral', un: '', baixarEBom: true },
  { campo: 'cintura_cm', titulo: 'Cintura', un: 'cm', baixarEBom: true },
  { campo: 'anca_cm', titulo: 'Anca', un: 'cm', baixarEBom: true },
];

function celulaDif(atual, anterior, baixarEBom, un) {
  if (atual == null) return '<td>—</td>';
  let dif = '';
  if (anterior != null) {
    const d = Number(atual) - Number(anterior);
    if (Math.abs(d) >= 0.05) {
      const bom = baixarEBom ? d < 0 : d > 0;
      dif = `<span class="dif ${bom ? 'variacao-baixa' : 'variacao-sobe'}">${d > 0 ? '+' : ''}${num(d)}${un ? ' ' + un : ''}</span>`;
    }
  }
  return `<td>${num(atual)}${dif}</td>`;
}

export async function mostrar(ecra, params, aindaAtual) {
  const perfil = estado.perfil;

  if (!perfil.tem_nutricionista) {
    ecra.innerHTML = `
      <div class="cartao">
        <h1>Consultas</h1>
        <p class="suave">Se tens acompanhamento com nutricionista, regista aqui os resultados de cada consulta.
          A app mostra a evolução e um resumo dos teus hábitos entre consultas, para levares à próxima.</p>
        <button class="botao" id="ativar">Registar consulta com nutricionista</button>
      </div>`;
    $('#ativar', ecra).addEventListener('click', async () => {
      try {
        await db.guardarPerfil(estado.user.id, { tem_nutricionista: true });
        await recarregarBase();
        ir('#/consultas/nova');
      } catch (erro) { mostrarErro(erro); }
    });
    return;
  }

  const consultas = await db.listarConsultas(); // mais recente primeiro
  if (!aindaAtual()) return;

  if (params[0]) return mostrarFormulario(ecra, consultas, params[0]);

  // ---------- Períodos entre consultas ----------
  // Atual: desde a última consulta até à próxima marcada (ou hoje).
  const hj = hoje();
  const periodos = consultas.map((c, i) => {
    const seguinte = consultas[i - 1]; // a consulta que veio depois desta
    return {
      de: c.data,
      ate: seguinte ? seguinte.data : hj,
      atual: i === 0,
      proxima: i === 0 ? c.proxima_data : null,
    };
  }).filter((p) => p.de <= hj);

  let escolhido = 0;

  async function desenharResumo() {
    const caixa = $('#resumo', ecra);
    const p = periodos[escolhido];
    if (!p) { caixa.innerHTML = '<p class="suave pequeno">Regista a primeira consulta para veres aqui o resumo do período.</p>'; return; }
    caixa.innerHTML = '<p class="suave pequeno">A calcular…</p>';
    const dias = await db.carregarPeriodo(p.de, p.ate);
    // O período atual inclui o dia de hoje
    const n = Math.max(diasEntre(p.de, p.ate) + (p.atual ? 1 : 0), 1);
    const r = st.resumo(dias, perfil, n);
    // Em quantos dias do período aconteceu uma coisa
    const diasCom = (teste) => dias.filter(teste).length;
    const plural = (k) => `${k} ${k === 1 ? 'dia' : 'dias'}`;

    // Meses que o período abrange, cada um com o total de dias do mês
    const meses = [];
    for (let a = Number(p.de.slice(0, 4)), m = Number(p.de.slice(5, 7)); ;) {
      const chave = `${a}-${String(m).padStart(2, '0')}`;
      meses.push({ chave, nome: nomeMes(m - 1), total: new Date(a, m, 0).getDate() });
      if (chave >= p.ate.slice(0, 7)) break;
      if (++m > 12) { m = 1; a++; }
    }
    // Uma linha por mês: "· dezembro   5 de 31 dias"
    const porMes = (teste) => meses.map((m) => {
      const k = dias.filter((d) => d.data.startsWith(m.chave) && teste(d)).length;
      return `<div class="contagem suave"><span>· ${m.nome}</span><span>${k} de ${m.total} dias</span></div>`;
    }).join('');
    const realizadas = consultas.filter((c) => c.data <= hj).length;
    const ref = r.refeicoes;
    const pct = (x) => (ref.total ? Math.round((x / ref.total) * 100) : 0);
    const atividades = Object.entries(r.porAtividade)
      .map(([id, v]) => ({ id, nome: estado.categorias.find((c) => c.id === id)?.nome || 'Atividade', ...v }))
      .sort((a, b) => b.vezes - a.vezes);
    const varPeso = r.pesoInicio && r.pesoFim && r.pesoInicio.data !== r.pesoFim.data
      ? r.pesoFim.peso - r.pesoInicio.peso : null;
    const faltam = p.proxima ? diasEntre(hj, p.proxima) : null;

    const habitos = estado.categorias.filter((c) => c.tipo === 'habito' && !c.arquivada);
    const temTreino = (d) => (d.atividades_dia || []).length > 0;
    const fezAtividade = (id) => (d) => (d.atividades_dia || []).some((x) => x.categoria_id === id);
    const fezHabito = (id) => (d) => (d.habitos_dia || []).some((x) => x.categoria_id === id);

    // Barras por mês: "novembro ▓▓▓░░ 9 de 30". Tocar abre o calendário desse mês.
    const barrasMes = (teste, cor) => meses.map((m) => {
      const k = dias.filter((d) => d.data.startsWith(m.chave) && teste(d)).length;
      return `<button type="button" class="res-mes" data-mes="${m.chave}" aria-label="${m.nome}: ${k} de ${m.total} dias, abrir calendário">
        <span class="res-mes-nome">${m.nome}</span>
        <span class="res-barra"><span style="width:${(k / m.total) * 100}%;background:${cor}"></span></span>
        <span class="res-mes-num"><strong>${k}</strong> de ${m.total}</span>
      </button>`;
    }).join('');

    let ativSel = null; // atividade escolhida nas fichas (null = todas)

    caixa.innerHTML = `
      <p class="suave pequeno">${dataCurta(p.de)} → ${p.atual ? 'hoje' : dataCurta(p.ate)} · ${r.diasRegistados} de ${n} dias registados</p>
      ${faltam != null && faltam >= 0 ? `<div class="res-aviso">Próxima consulta <strong>${faltam === 0 ? 'hoje' : faltam === 1 ? 'amanhã' : `daqui a ${faltam} dias`}</strong> · ${dataCurta(p.proxima)}</div>` : ''}

      <div class="res-tiles">
        <div class="res-tile"><span class="rotulo">Consultas</span><span class="res-valor">${realizadas}</span><span class="suave pequeno">${realizadas === 1 ? 'realizada' : 'realizadas'}</span></div>
        <div class="res-tile"><span class="rotulo">Peso em casa</span>
          <span class="res-valor ${varPeso == null ? '' : varPeso <= 0 ? 'variacao-baixa' : 'variacao-sobe'}">${varPeso != null ? `${varPeso > 0 ? '+' : ''}${num(varPeso)}` : '—'}</span>
          <span class="suave pequeno">kg no período</span></div>
        <div class="res-tile"><span class="rotulo">Sono</span><span class="res-valor">${duracao(r.sonoMedio)}</span><span class="suave pequeno">por noite</span></div>
        <div class="res-tile"><span class="rotulo">Líquidos</span><span class="res-valor">${r.liquidosMedio != null ? num(r.liquidosMedio / 1000, 2) : '—'}</span><span class="suave pequeno">litros por dia</span></div>
      </div>

      ${ref.total ? `
      <div class="res-bloco">
        <div class="res-bloco-cabeca"><h3>Refeições</h3><strong class="variacao-baixa">${pct(ref.plano)}% no plano</strong></div>
        <div class="barra-multi" aria-hidden="true">
          <span style="width:${pct(ref.plano)}%;background:var(--plano)"></span>
          <span style="width:${pct(ref.parcial)}%;background:var(--parcial)"></span>
          <span style="width:${pct(ref.livre)}%;background:var(--livre)"></span>
        </div>
        <div class="legenda">
          <span><i style="background:var(--plano)"></i>Dentro do plano ${pct(ref.plano)}%</span>
          <span><i style="background:var(--parcial)"></i>Parcialmente ${pct(ref.parcial)}%</span>
          <span><i style="background:var(--livre)"></i>Livres ${pct(ref.livre)}%</span>
        </div>
      </div>` : ''}

      <div class="res-bloco" id="res-treinos"></div>

      ${habitos.map((h) => `
      <div class="res-bloco">
        <div class="res-bloco-cabeca"><h3><span class="ponto-cor" style="background:${esc(h.cor)}"></span>${esc(h.nome)}</h3>
          <strong>${plural(diasCom(fezHabito(h.id)))}</strong></div>
        ${barrasMes(fezHabito(h.id), esc(h.cor))}
      </div>`).join('')}`;

    // Treinos: as fichas das atividades filtram as barras por mês
    function desenharTreinos() {
      const caixaT = $('#res-treinos', caixa);
      const sel = atividades.find((a) => a.id === ativSel);
      const teste = sel ? fezAtividade(sel.id) : temTreino;
      const cor = sel ? esc(estado.categorias.find((c) => c.id === sel.id)?.cor || 'var(--destaque)') : 'var(--destaque)';
      caixaT.innerHTML = `
        <div class="res-bloco-cabeca"><h3>${sel ? esc(sel.nome) : 'Dias com treino'}</h3><strong>${plural(diasCom(teste))}</strong></div>
        ${atividades.length ? `<div class="fichas" role="group" aria-label="Filtrar por atividade">
          <button type="button" class="ficha" data-ativ="" aria-pressed="${!sel}">Todos</button>
          ${atividades.map((a) => {
            const c = estado.categorias.find((x) => x.id === a.id);
            return `<button type="button" class="ficha" data-ativ="${a.id}" aria-pressed="${a.id === ativSel}">
              <span class="ponto" style="background:${esc(c?.cor || '#999')}"></span>${esc(a.nome)} <strong>${diasCom(fezAtividade(a.id))}</strong></button>`;
          }).join('')}
        </div>` : '<p class="suave pequeno">Sem treinos neste período.</p>'}
        ${barrasMes(teste, cor)}`;
      $$('[data-ativ]', caixaT).forEach((b) => b.addEventListener('click', () => {
        ativSel = b.dataset.ativ || null;
        desenharTreinos();
        ligarMeses();
      }));
    }
    function ligarMeses() {
      $$('[data-mes]', caixa).forEach((b) => { b.onclick = () => ir(`#/calendario/${b.dataset.mes}`); });
    }
    desenharTreinos();
    ligarMeses();
  }

  // Medidas extra: uma coluna por cada nome usado
  const extras = [...new Set(consultas.flatMap((c) => (c.medidas_extra || []).map((m) => m.nome)))];
  const valorExtra = (c, nome) => (c?.medidas_extra || []).find((m) => m.nome === nome)?.valor ?? null;

  ecra.innerHTML = `
    <div class="cartao-cabeca"><h1>Consultas</h1>
      <a class="botao" href="#/consultas/nova">+ Nova consulta</a></div>

    <section class="cartao">
      <div class="cartao-cabeca"><h2>Resumo do período</h2>
        ${periodos.length > 1 ? `<select id="periodo" style="width:auto" aria-label="Período" data-nao-suja>
          ${periodos.map((p, i) => `<option value="${i}">${p.atual ? 'Atual' : `${dataCurta(p.de).slice(0, 5)} → ${dataCurta(p.ate).slice(0, 5)}`}</option>`).join('')}
        </select>` : ''}</div>
      <div id="resumo"></div>
    </section>

    <section class="cartao">
      <h2>Resultados</h2>
      ${consultas.length ? `
      <div class="tabela-rolar">
        <table>
          <thead><tr><th>Data</th>${MEDIDAS.map((m) => `<th>${m.titulo}${m.un ? ` (${m.un})` : ''}</th>`).join('')}
            ${extras.map((e) => `<th>${esc(e)}</th>`).join('')}</tr></thead>
          <tbody>
            ${consultas.map((c, i) => {
              const ant = consultas[i + 1];
              return `<tr class="clicavel" data-id="${c.id}" tabindex="0">
                <td>${dataCurta(c.data)}</td>
                ${MEDIDAS.map((m) => celulaDif(c[m.campo], ant?.[m.campo], m.baixarEBom, m.un)).join('')}
                ${extras.map((e) => celulaDif(valorExtra(c, e), valorExtra(ant, e), true, '')).join('')}
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      <p class="suave pequeno">Toca numa linha para a editar. A verde, as variações no bom sentido.</p>`
      : '<p class="suave">Ainda não há consultas registadas.</p>'}
    </section>`;

  $('#periodo', ecra)?.addEventListener('change', (e) => { escolhido = Number(e.target.value); desenharResumo(); });
  $$('tr[data-id]', ecra).forEach((tr) => {
    const abrir = () => ir(`#/consultas/${tr.dataset.id}`);
    tr.addEventListener('click', abrir);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') abrir(); });
  });
  await desenharResumo();
}

// ---------- Formulário de uma consulta ----------
function mostrarFormulario(ecra, consultas, id) {
  const nova = id === 'nova';
  const c = nova ? { data: hoje(), medidas_extra: [] } : consultas.find((x) => x.id === id);
  if (!c) { ir('#/consultas'); return; }
  let medidas = (c.medidas_extra || []).map((m) => ({ ...m }));
  const v = (x) => (x == null ? '' : String(x).replace('.', ','));

  function desenhar() {
    ecra.innerHTML = `
      <form class="cartao" id="form-consulta">
        <h1>${nova ? 'Nova consulta' : `Consulta de ${dataCurta(c.data)}`}</h1>
        <div class="linha-campos">
          <label class="campo"><span>Data da consulta</span><input type="date" name="data" value="${esc(c.data)}" required></label>
          <label class="campo"><span>Próxima consulta</span><input type="date" name="proxima_data" value="${esc(c.proxima_data || '')}"></label>
        </div>
        <p class="suave pequeno">Preenche só o que te mediram. Tudo é opcional.</p>
        <div class="linha-campos">
          ${MEDIDAS.map((m) => `<label class="campo"><span>${m.titulo}${m.un ? ` (${m.un})` : ''}</span>
            <input name="${m.campo}" inputmode="decimal" value="${esc(v(c[m.campo]))}"></label>`).join('')}
        </div>

        <h3>Outras medidas</h3>
        <div class="lista-edit" id="medidas">
          ${medidas.map((m, i) => `
            <div class="medida-linha" data-m="${i}">
              <input class="m-nome" placeholder="Nome (ex.: braço)" value="${esc(m.nome || '')}" aria-label="Nome da medida">
              <input class="m-valor" inputmode="decimal" placeholder="Valor" value="${esc(v(m.valor))}" aria-label="Valor">
              <input class="m-un" placeholder="cm" value="${esc(m.unidade || '')}" aria-label="Unidade">
              <button type="button" class="botao-icone" data-remover-medida="${i}" aria-label="Remover medida">✕</button>
            </div>`).join('')}
        </div>
        <button type="button" class="botao botao-sec" id="mais-medida">+ Acrescentar medida</button>

        <label class="campo"><span>Notas da consulta</span><textarea name="notas" rows="3">${esc(c.notas || '')}</textarea></label>

        <div class="botoes" style="justify-content:space-between">
          ${nova ? '<span></span>' : '<button type="button" class="botao botao-texto" id="apagar" style="color:var(--perigo)">Apagar consulta</button>'}
          <div class="botoes">
            <a class="botao botao-sec" href="#/consultas">Cancelar</a>
            <button class="botao" type="submit">Guardar</button>
          </div>
        </div>
      </form>`;

    const form = $('#form-consulta', ecra);
    const lerMedidas = () => $$('.medida-linha', ecra).map((l) => ({
      nome: $('.m-nome', l).value.trim(),
      valor: lerNumero($('.m-valor', l).value),
      unidade: $('.m-un', l).value.trim(),
    }));
    const lerCampos = () => {
      const f = new FormData(form);
      Object.assign(c, {
        data: f.get('data'),
        proxima_data: f.get('proxima_data') || null,
        notas: f.get('notas').trim() || null,
      });
      for (const m of MEDIDAS) c[m.campo] = lerNumero(f.get(m.campo));
    };

    $('#mais-medida', ecra).addEventListener('click', () => {
      lerCampos(); medidas = lerMedidas(); medidas.push({}); desenhar();
    });
    $$('[data-remover-medida]', ecra).forEach((b) => b.addEventListener('click', () => {
      lerCampos(); medidas = lerMedidas(); medidas.splice(Number(b.dataset.removerMedida), 1); desenhar();
    }));

    $('#apagar', ecra)?.addEventListener('click', async () => {
      const sim = await janela({ titulo: 'Apagar esta consulta?', texto: 'Os resultados desta consulta são apagados de vez.', botaoOk: 'Apagar', perigo: true });
      if (!sim) return;
      try { await db.apagarConsulta(c.id); aviso('Consulta apagada'); ir('#/consultas'); } catch (erro) { mostrarErro(erro, 'Não foi possível apagar'); }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      lerCampos();
      if (c.gordura_visceral != null) c.gordura_visceral = Math.round(c.gordura_visceral);
      const botao = e.submitter;
      botao.disabled = true;
      try {
        await db.guardarConsulta(estado.user.id, c, lerMedidas());
        aviso('Consulta guardada');
        ir('#/consultas');
      } catch (erro) {
        botao.disabled = false;
        mostrarErro(erro, erro.code === '23505' ? 'Já existe uma consulta nessa data' : 'Não foi possível guardar');
      }
    });
  }

  desenhar();
}
