/**
 * Portal da Qualidade - servidor (Apps Script ligado à planilha
 * "Portal de Treinamentos – Base"). Lê as abas, grava agendamentos e envia
 * o convite da turma no Google Agenda.
 *
 * Abas usadas:
 *  Catalogo_Treinamentos · Agenda · Presencas · Import_Teorico · Avaliacao_Pratica
 *  Colaboradores · Metas · Config · Medidas_Disciplinares · Export_Aud
 */

const TZ = Session.getScriptTimeZone();

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Portal da Qualidade')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* Lê uma aba como lista de objetos, usando a linha 1 como cabeçalho. */
function linhas_(nome) {
  const sh = SpreadsheetApp.getActive().getSheetByName(nome);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getValues();
  const cab = v.shift().map(h => String(h).trim());
  return v
    .filter(r => r.some(c => c !== '' && c !== null))
    .map(r => {
      const o = {};
      cab.forEach((h, i) => { if (h) o[h] = r[i]; });
      return o;
    });
}

const txt_ = v => (v === null || v === undefined) ? '' : String(v).trim();
const num_ = v => (v === '' || v === null || isNaN(Number(v))) ? null : Number(v);
const data_ = v => {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  const s = txt_(v), m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : s.slice(0, 10);
};
const hora_ = v => v instanceof Date ? Utilities.formatDate(v, TZ, 'HH:mm') : txt_(v).slice(0, 5);
/* duração em minutos entre "14:00" e "14:30" (vira a meia-noite se o fim for menor) */
const minutos_ = (ini, fim) => {
  const p = s => { const m = String(s || '').match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };
  const a = p(ini), b = p(fim);
  if (a === null || b === null) return null;
  return b >= a ? b - a : b + 1440 - a;
};
/* e-mail do líder -> chave curta e minúscula ("Ana.Souza@x.com" -> "ana.modelo") */
const liderChave_ = v => String(v || '').split('@')[0].trim().toLowerCase();

/* Lista de uma coluna da aba Config, pelo nome do cabeçalho. */
function config_(cab) {
  const sh = SpreadsheetApp.getActive().getSheetByName('Config');
  const v = sh.getDataRange().getValues();
  const i = v[0].map(h => String(h).trim()).indexOf(cab);
  if (i < 0) return [];
  return v.slice(1).map(r => txt_(r[i])).filter(Boolean);
}

/* =====================================================================
 * VELOCIDADE DO PORTAL
 * O gatilho aquecerPortal (a cada 10 min) lê as planilhas e deixa tudo
 * guardado. Quem abre o portal recebe o que está guardado, sem esperar
 * a leitura. "Atualizar dados" no portal lê de novo na hora.
 * Instalar uma vez: rode portalInstalarAquecimento no editor.
 * ===================================================================== */
var PORTAL_CACHE = { seg: 900, minutos: 10 };

/* Tudo que o portal precisa, em uma chamada. */
function dados(forcar) {
  if (!forcar) { try { const c = cacheLeZip_('dad_'); if (c) return c; } catch (e) { } }
  const j = dadosLer_();
  try { cacheGravaZip_('dad_', j, PORTAL_CACHE.seg); } catch (e) { }
  return j;
}
/* Depois de gravar na planilha do portal: a próxima abertura lê de novo. */
function dadosLimpa_() { try { CacheService.getScriptCache().remove('dad_n'); } catch (e) { } }

function aquecerPortal() {
  [['dados', dados], ['Mis-scan', qlOficial], ['auditorias', audDados], ['Whole TO', wtMisscan], ['Mis-route', mrAquece_]].forEach(function (f) {
    try { f[1](true); } catch (e) { console.warn('aquecer ' + f[0] + ': ' + e.message); }
  });
}
function portalInstalarAquecimento() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'aquecerPortal') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('aquecerPortal').timeBased().everyMinutes(PORTAL_CACHE.minutos).create();
  aquecerPortal();
  return 'Aquecimento do portal ligado: a cada ' + PORTAL_CACHE.minutos + ' minutos.';
}

function dadosLer_() {
  const catalogo = linhas_('Catalogo_Treinamentos').map(c => ({
    id: txt_(c.ID_Treino), tema: txt_(c.Tema), tipo: txt_(c.Tipo), modalidade: txt_(c.Modalidade) || 'Teórico',
    processo: txt_(c.Processo), indicador: txt_(c.Indicador_Vinculado), origem: txt_(c.Origem),
    link: txt_(c.Link_Material), avaliacao: txt_(c.Tipo_Avaliacao), carga: num_(c.Carga_Min),
    /* sem Validade_Dias na planilha: reciclagem vale 180 dias; os demais não vencem */
    validade: num_(c.Validade_Dias) !== null ? num_(c.Validade_Dias) : (/recicl/i.test(txt_(c.Tipo)) ? 180 : null),
    validacao: txt_(c.Validacao)
  })).filter(c => c.id);

  /* Lista de presença (teórico), agrupada por turma */
  const pres = {};
  linhas_('Presencas').forEach(p => {
    const id = txt_(p.ID_Sessao); if (!id) return;
    const g = pres[id] = pres[id] || { presentes: 0, codigos: [] };
    if (txt_(p.Presente).toLowerCase() !== 'sim') return;
    g.presentes++;
    const c = (txt_(p.ID_Colab) || txt_(p.Ops_Encontrado)).toUpperCase(); if (c && g.codigos.indexOf(c) < 0) g.codigos.push(c);
  });

  const sessoes = linhas_('Agenda').map(a => {
    const id = txt_(a.ID_Sessao), g = pres[id] || { presentes: 0, codigos: [] };
    const hora = hora_(a.Hora_Inicio), fim = hora_(a.Hora_Fim);
    return {
      id, tr: txt_(a.ID_Treino), data: data_(a.Data), hora, fim, min: minutos_(hora, fim),
      local: txt_(a.Local), instrutor: txt_(a.Instrutor), setor: txt_(a.Setor_Alvo), turno: txt_(a.Turno),
      vagas: num_(a.Vagas), status: txt_(a.Status) || 'Agendado', prazo: data_(a.Prazo_Demanda), por: txt_(a.Criado_Por), motCanc: txt_(a.Motivo_Cancel),
      exemplo: txt_(a.Criado_Por) === 'EXEMPLO', presentes: g.presentes, codigos: g.codigos,
      convite: !!txt_(a.ID_Evento_Google)
    };
  }).filter(s => s.id && s.data);

  const importados = linhas_('Import_Teorico').map(r => ({
    cod: (txt_(r.ID_Colab) || txt_(r.Ops_Encontrado) || (txt_(r.Nome) ? 'SEM OPS: ' + txt_(r.Nome) : '')).toUpperCase(), data: data_(r.Data), tr: txt_(r.ID_Treino), tema: txt_(r.Treinamento),
    instrutor: txt_(r.Instrutor), turno: txt_(r.Turno)
  })).filter(r => r.cod && r.data);

  const pratica = linhas_('Avaliacao_Pratica').map(r => ({
    cod: (txt_(r.ID_Colab) || txt_(r.Ops_Encontrado) || (txt_(r.Nome) ? 'SEM OPS: ' + txt_(r.Nome) : '')).toUpperCase(), sessao: txt_(r.ID_Sessao), funcao: txt_(r.Funcao_Avaliada),
    atividade: txt_(r.Atividade_Avaliada), data: data_(r.Data_Avaliacao), nota: num_(r.Nota_Final),
    classe: txt_(r.Classificacao)
  })).filter(r => r.cod && r.nota !== null);

  const colaboradores = linhas_('Colaboradores').filter(c => !/deslig/i.test(txt_(c.Status))).map(c => ({
    cod: txt_(c.ID_Colab).toUpperCase(), nome: txt_(c.Nome), setor: txt_(c.Setor), turno: txt_(c.Turno),
    lider: liderChave_(c.Lider), adm: data_(c.Data_Admissao), proc: txt_(c.Setor_Processo)
  })).filter(c => c.cod);

  const hoje = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const metas = linhas_('Metas').map(m => ({
    indicador: txt_(m.Indicador), setor: txt_(m.Setor), meta: num_(m.Meta),
    menor: txt_(m.Sentido) !== 'Maior é melhor', unidade: txt_(m.Unidade),
    ini: data_(m.Vigencia_Inicio), fim: data_(m.Vigencia_Fim)
  })).filter(m => m.indicador && (!m.ini || m.ini <= hoje) && (!m.fim || m.fim >= hoje));

  return JSON.stringify({
    catalogo, sessoes, importados, pratica, colaboradores, metas, hoje,
    lidoEm: Utilities.formatDate(new Date(), TZ, 'HH:mm'),
    config: {
      setores: config_('Setores'), turnos: config_('Turnos'), locais: config_('Locais'),
      instrutores: config_('Instrutores'), tipos: config_('Tipos_Treinamento'), funcoes: config_('Funcoes_Avaliadas')
    }
  });
}

/* Cria um treinamento novo no Catálogo (opção "Outro treinamento"). */
function novoTreino_(t) {
  const tema = txt_(t && t.tema);
  if (!tema) throw new Error('Informe o nome do novo treinamento.');
  const sh = SpreadsheetApp.getActive().getSheetByName('Catalogo_Treinamentos');
  const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const iId = cab.indexOf('ID_Treino'), iTema = cab.indexOf('Tema');
  const v = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, cab.length).getValues() : [];
  const igual = v.find(r => txt_(r[iTema]).toLowerCase() === tema.toLowerCase());
  if (igual) return { id: txt_(igual[iId]), existente: true };
  const max = v.reduce((m, r) => Math.max(m, Number(String(r[iId]).replace(/\D/g, '')) || 0), 0);
  const id = 'TR' + String(max + 1).padStart(3, '0');
  const valores = {
    ID_Treino: id, Tema: tema, Tipo: txt_(t.tipo), Modalidade: txt_(t.modalidade) || 'Teórico',
    Processo: txt_(t.processo), Tipo_Avaliacao: 'Sem nota', Origem: 'Aplicado sem material', Validacao: 'Validar',
    Observacao: 'Criado pelo portal em ' + Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy') + ' por ' + (Session.getActiveUser().getEmail() || 'usuário')
  };
  sh.appendRow(cab.map(h => h in valores ? valores[h] : ''));
  return { id, existente: false };
}

/* =====================================================================
 * CONVITE NO GOOGLE AGENDA
 * ---------------------------------------------------------------------
 * Ao agendar uma turma, o portal cria o evento na agenda de quem está
 * usando o portal e convida os líderes do setor e turno da turma.
 * Os líderes vêm da coluna Lider (e-mail) da aba Colaboradores.
 * Na primeira vez, o Google pede permissão para usar a Agenda.
 * ===================================================================== */
const CONVITE = {
  ativo: true,                 // false = não cria evento nem envia convite
  sempre: [],                  // e-mails convidados em toda turma (ex.: ['coordenacao@empresa.com'])
  duracaoPadraoMin: 30,        // usado quando a turma não tem horário de fim
  /* Setor da turma (aba Config) -> setores da aba Colaboradores cujos líderes são convidados */
  setorQuadro: {
    'Recebimento': ['Inbound', 'Recebimento'],
    'Processamento': ['Esteiras', 'Esteira', 'Termoplástica', 'Processamento'],
    'Expedição': ['Outbound', 'Expedição'],
    'Tratativas': ['Tratativas', 'Tratativa', 'Returns'],
    'Pátio': ['Pátio']
  },
  /* Setor da aba Chat_Supervisores (app de auditoria) -> setor da turma. Sem setor = todos. */
  setorSupervisor: { 'PRO': 'Processamento', 'INB': 'Recebimento', 'OUT': 'Expedição', 'TRA': 'Tratativas' }
};

/* E-mails dos líderes do setor e turno da turma ("Geral" = todos). */
function lideresDaTurma_(setor, turno) {
  const geralS = !setor || /^geral$/i.test(setor), geralT = !turno || /^geral$/i.test(turno);
  const aceitos = (CONVITE.setorQuadro[setor] || [setor]).map(s => String(s).toLowerCase());
  const out = {};
  linhas_('Colaboradores').forEach(c => {
    if (/deslig/i.test(txt_(c.Status))) return;
    const e = txt_(c.Lider).toLowerCase();
    if (e.indexOf('@') < 0) return;
    if (!geralS && aceitos.indexOf(txt_(c.Setor).toLowerCase()) < 0) return;
    if (!geralT && txt_(c.Turno) !== turno) return;
    out[e] = 1;
  });
  CONVITE.sempre.forEach(e => { if (e) out[String(e).toLowerCase()] = 1; });
  return Object.keys(out);
}

/* Lista para o formulário: todos os líderes (com tamanho da equipe) e quem é sugerido
 * para o setor/turno da turma. O portal mostra a lista para a instrutora escolher. */
function convidadosTurma(setor, turno) {
  const sug = {};
  lideresDaTurma_(setor, turno).forEach(e => { sug[e] = 1; });
  const lid = {};
  linhas_('Colaboradores').forEach(c => {
    if (/deslig/i.test(txt_(c.Status))) return;
    const e = txt_(c.Lider).toLowerCase();
    if (e.indexOf('@') < 0) return;
    const l = lid[e] || (lid[e] = { email: e, equipe: 0, setores: {}, turnos: {} });
    l.equipe++;
    if (txt_(c.Setor)) l.setores[txt_(c.Setor)] = 1;
    if (txt_(c.Turno)) l.turnos[txt_(c.Turno)] = 1;
  });
  CONVITE.sempre.forEach(e => { e = String(e || '').toLowerCase(); if (e && !lid[e]) lid[e] = { email: e, equipe: 0, setores: {}, turnos: {}, sempre: true }; });
  /* Líderes e supervisores cadastrados no app de auditoria (abas Lideres e Chat_Supervisores):
   * entram na lista mesmo sem equipe na aba Colaboradores. Supervisor do turno da turma já vem marcado. */
  try {
    const base = SpreadsheetApp.openById(AUD_CFG.baseId);
    const tab = nome => { const sh = base.getSheetByName(nome); return sh ? audObjs(sh.getDataRange().getValues()) : []; };
    const novo = e => lid[e] || (lid[e] = { email: e, equipe: 0, setores: {}, turnos: {} });
    const geralT = !turno || /^geral$/i.test(turno), geralS = !setor || /^geral$/i.test(setor);
    tab('Lideres').forEach(r => {
      const e = audTxt(r.Email_Lider).toLowerCase();
      if (e.indexOf('@') < 0 || /^n/i.test(audTxt(r.Ativo))) return;
      const l = novo(e); l.nome = l.nome || audTxt(r.Nome_Lider);
      if (!l.equipe && audTxt(r.ID_Turno)) l.turnos[audTxt(r.ID_Turno)] = 1;
    });
    tab('Chat_Supervisores').forEach(r => {
      const e = audTxt(r.Email_Supervisor).toLowerCase();
      if (e.indexOf('@') < 0) return;
      const l = novo(e), st = CONVITE.setorSupervisor[audTxt(r.Setor).toUpperCase()] || '';
      l.supervisor = true;
      if (audTxt(r.Turno)) l.turnos[audTxt(r.Turno)] = 1;
      if ((geralT || audTxt(r.Turno) === turno) && (geralS || !st || st === setor)) sug[e] = 1;
    });
  } catch (e) { /* sem acesso ao app de auditoria: fica só a aba Colaboradores */ }
  return Object.keys(lid).map(e => {
    const l = lid[e];
    return { email: e, nome: l.nome || '', equipe: l.equipe, setor: l.supervisor ? 'Supervisor' : Object.keys(l.setores).join(', '), turno: Object.keys(l.turnos).sort().join(', '), sugerido: !!sug[e], sempre: !!l.sempre, supervisor: !!l.supervisor };
  }).sort((a, b) => (b.sugerido - a.sugerido) || a.email.localeCompare(b.email));
}

function criaConvite_(id, n, tema) {
  if (!CONVITE.ativo) return { ok: false, erro: 'convite desligado no Código.gs', convidados: [] };
  try {
    /* n.convidados vem do formulário (a instrutora escolhe); sem ele, usa os líderes do setor/turno */
    const convidados = Array.isArray(n.convidados)
      ? n.convidados.map(e => String(e || '').trim().toLowerCase()).filter((e, i, a) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e) && a.indexOf(e) === i)
      : lideresDaTurma_(n.setor, n.turno);
    if (n.semConvite) return { ok: false, erro: 'sem convite (escolhido no agendamento)', convidados: [], pulado: true };
    const ini = Utilities.parseDate(n.data + ' ' + n.hora, TZ, 'yyyy-MM-dd HH:mm');
    let fim = n.fim ? Utilities.parseDate(n.data + ' ' + n.fim, TZ, 'yyyy-MM-dd HH:mm') : new Date(ini.getTime() + CONVITE.duracaoPadraoMin * 6e4);
    if (fim <= ini) fim = new Date(fim.getTime() + 864e5);
    const publico = [(!n.setor || /^geral$/i.test(n.setor)) ? 'Todos os setores' : n.setor, (!n.turno || /^geral$/i.test(n.turno)) ? 'todos os turnos' : n.turno].join(' · ');
    const desc = [
      'Treinamento: ' + tema,
      'Público: ' + publico,
      n.vagas ? 'Vagas: ' + n.vagas : '',
      n.instrutor ? 'Instrutor(a): ' + n.instrutor : '',
      n.motivo ? '\nMotivo: ' + n.motivo : '',
      '\nPor favor, libere a equipe com 10 minutos de antecedência. Se alguém não puder participar, avise a instrutora para remanejar.',
      '\nTurma ' + id + ' · Portal da Qualidade'
    ].filter(Boolean).join('\n');
    const ev = CalendarApp.getDefaultCalendar().createEvent('Treinamento: ' + tema + ' · ' + publico, ini, fim,
      { description: desc, location: n.local || '', guests: convidados.join(','), sendInvites: true });
    return { ok: true, id: ev.getId(), convidados: convidados };
  } catch (e) {
    return { ok: false, erro: e.message, convidados: [] };
  }
}

/* Grava uma nova turma na aba Agenda, envia o convite e devolve a turma criada. */
/* =====================================================================
 * APROVAÇÃO DE TURMAS
 * Quem não é da gestão (dona da planilha + e-mails em NC_GESTORES) pode agendar,
 * mas a turma fica "Aguardando aprovação" e o convite NÃO é enviado.
 * Os dados do convite ficam na aba Agenda_Pedidos (criada sozinha), que também
 * guarda quem pediu, quem decidiu e quando. A gestão aprova (o convite sai na hora)
 * ou recusa (com motivo) pelo Calendário do portal.
 * ===================================================================== */
var AGP = { status: 'Aguardando aprovação', aba: 'Agenda_Pedidos',
  cab: ['ID_Sessao', 'Pedido_Por', 'Pedido_Em', 'Tema', 'Dados', 'Situacao', 'Decidido_Por', 'Decidido_Em', 'Motivo'] };

/* A pessoa que está usando o portal é da gestão? */
function agpGestor_() { var e = ncjEmail_(); return !!e && ncjGestores_().indexOf(e) >= 0; }

/* Aba dos pedidos (cria com o cabeçalho na primeira vez) */
function agpAba_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(AGP.aba);
  if (!sh) { sh = ss.insertSheet(AGP.aba); sh.appendRow(AGP.cab); }
  return sh;
}

/* Guarda o pedido com tudo que o convite precisa (formulário em JSON) */
function agpGuarda_(id, n, tema) {
  agpAba_().appendRow([id, ncjEmail_() || 'não identificado', new Date(), tema, JSON.stringify(n), 'Pendente', '', '', '']);
}

/* Último pedido da turma na aba Agenda_Pedidos */
function agpPedido_(id) {
  var sh = agpAba_(), v = sh.getDataRange().getValues();
  for (var i = v.length - 1; i >= 1; i--) if (String(v[i][0]) === String(id)) return { sh: sh, linha: i + 1, r: v[i] };
  return null;
}

/* Linha da turma na aba Agenda, com as colunas usadas aqui */
function agpTurma_(id) {
  var sh = SpreadsheetApp.getActive().getSheetByName('Agenda'), v = sh.getDataRange().getValues();
  var cab = v[0].map(function (h) { return String(h).trim(); });
  var c = { id: cab.indexOf('ID_Sessao'), st: cab.indexOf('Status'), mo: cab.indexOf('Motivo_Cancel'), ev: cab.indexOf('ID_Evento_Google') };
  for (var i = 1; i < v.length; i++) if (String(v[i][c.id]) === String(id)) return { sh: sh, linha: i + 1, status: String(v[i][c.st]).trim(), c: c };
  throw new Error('Turma ' + id + ' não encontrada na Agenda.');
}

/* Marca o pedido como decidido (Aprovado ou Recusado) */
function agpDecide_(p, situacao, motivo) {
  if (!p) return;
  p.sh.getRange(p.linha, 6).setValue(situacao);
  p.sh.getRange(p.linha, 7).setValue(ncjEmail_());
  p.sh.getRange(p.linha, 8).setValue(new Date());
  if (motivo) p.sh.getRange(p.linha, 9).setValue(motivo);
}

/* O portal pergunta se quem está usando pode aprovar turmas */
function agQuemSou() { return JSON.stringify({ gestor: agpGestor_() }); }

/* Gestão aprova: a turma vira Agendado e o convite é enviado com os dados do pedido */
function agAprovarTurma(id) {
  if (!agpGestor_()) throw new Error('só a gestão pode aprovar turmas.');
  const lock = LockService.getDocumentLock();
  lock.waitLock(15000);
  try {
    const t = agpTurma_(id);
    if (t.status !== AGP.status) throw new Error('esta turma não está aguardando aprovação. Atualize a página.');
    const p = agpPedido_(id);
    if (!p) throw new Error('o pedido da turma ' + id + ' não está na aba ' + AGP.aba + '.');
    const n = JSON.parse(String(p.r[4] || '{}')), tema = String(p.r[3] || n.tr || '');
    const conv = criaConvite_(id, n, tema);
    t.sh.getRange(t.linha, t.c.st + 1).setValue('Agendado');
    if (conv.id && t.c.ev >= 0) t.sh.getRange(t.linha, t.c.ev + 1).setValue(conv.id);
    agpDecide_(p, 'Aprovado', '');
    dadosLimpa_();
    return { ok: true, status: 'Agendado', convite: !!conv.id,
      envio: { ok: conv.ok, n: conv.convidados.length, convidados: conv.convidados, erro: conv.erro || '', pulado: !!conv.pulado } };
  } finally { lock.releaseLock(); }
}

/* Gestão recusa: a turma vira Recusado, com o motivo; nenhum convite é enviado */
function agRecusarTurma(id, motivo) {
  if (!agpGestor_()) throw new Error('só a gestão pode recusar turmas.');
  motivo = String(motivo || '').trim().replace(/^[=+\-@]+/, '').slice(0, 300);
  if (motivo.length < 5) throw new Error('escreva o motivo da recusa.');
  const lock = LockService.getDocumentLock();
  lock.waitLock(15000);
  try {
    const t = agpTurma_(id);
    if (t.status !== AGP.status) throw new Error('esta turma não está aguardando aprovação. Atualize a página.');
    t.sh.getRange(t.linha, t.c.st + 1).setValue('Recusado');
    if (t.c.mo >= 0) t.sh.getRange(t.linha, t.c.mo + 1).setValue(motivo);
    agpDecide_(agpPedido_(id), 'Recusado', motivo);
    dadosLimpa_();
    return { ok: true, status: 'Recusado' };
  } finally { lock.releaseLock(); }
}

function agendar(n) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(15000);
  try {
    let novo = null;
    if (n.novo) { novo = novoTreino_(n.novo); n.tr = novo.id; }
    if (!n.tr) throw new Error('Escolha o treinamento.');
    if (!n.data || !n.hora) throw new Error('Informe a data e o horário de início.');
    const aprova = agpGestor_();   /* gestão agenda direto; os outros ficam aguardando aprovação */
    const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('Agenda');
    const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
    const ids = sh.getLastRow() > 1 ? sh.getRange(2, cab.indexOf('ID_Sessao') + 1, sh.getLastRow() - 1, 1).getValues().flat() : [];
    const max = ids.reduce((m, v) => Math.max(m, Number(String(v).replace(/\D/g, '')) || 0), 0);
    const id = 'S' + String(max + 1).padStart(4, '0');
    const d = s => s ? new Date(s + 'T12:00:00') : '';
    const valores = {
      ID_Sessao: id, ID_Treino: n.tr, Data: d(n.data), Hora_Inicio: n.hora, Hora_Fim: n.fim || '',
      Local: n.local, Instrutor: n.instrutor, Setor_Alvo: n.setor, Turno: n.turno, Vagas: n.vagas || '',
      Status: aprova ? 'Agendado' : AGP.status, Motivo_Cancel: '', ID_Evento_Google: '',
      Criado_Por: Session.getActiveUser().getEmail(), Criado_Em: new Date(), Prazo_Demanda: d(n.prazo)
    };
    sh.appendRow(cab.map(h => h in valores ? valores[h] : ''));
    dadosLimpa_();
    const linha = sh.getLastRow();

    /* tema para o convite */
    let tema = n.novo ? txt_(n.novo.tema) : '';
    if (!tema) { const c = linhas_('Catalogo_Treinamentos').find(x => txt_(x.ID_Treino) === n.tr); tema = c ? txt_(c.Tema) : n.tr; }
    /* pedido sem aprovação: guarda os dados do convite e NÃO envia agora */
    if (!aprova) agpGuarda_(id, n, tema);
    const conv = aprova ? criaConvite_(id, n, tema) : { ok: false, convidados: [], pendente: true };
    const cEv = cab.indexOf('ID_Evento_Google');
    if (conv.id && cEv >= 0) sh.getRange(linha, cEv + 1).setValue(conv.id);

    const s = {
      id, tr: n.tr, data: n.data, hora: n.hora, fim: n.fim || '', local: n.local, instrutor: n.instrutor,
      setor: n.setor, turno: n.turno, vagas: n.vagas || null, prazo: n.prazo || '', status: aprova ? 'Agendado' : AGP.status, por: ncjEmail_(),
      presentes: 0, codigos: [], min: minutos_(n.hora, n.fim), convite: !!conv.id,
      envio: { ok: conv.ok, n: conv.convidados.length, convidados: conv.convidados, erro: conv.erro || '', pulado: !!conv.pulado, pendente: !!conv.pendente }
    };
    if (novo && !novo.existente) s.novoTreino = { id: novo.id, tema: txt_(n.novo.tema), tipo: txt_(n.novo.tipo), modalidade: txt_(n.novo.modalidade) || 'Teórico',
      processo: txt_(n.novo.processo), origem: 'Aplicado sem material', validacao: 'Validar', indicador: '', link: '', avaliacao: 'Sem nota', carga: null, validade: null };
    return s;
  } finally {
    lock.releaseLock();
  }
}

/* Gatilho simples: turma digitada direto na aba Agenda ganha ID, Status, Criado_Por e Criado_Em. */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    dadosLimpa_();   /* edição na planilha: o portal lê de novo na próxima abertura */
    const sh = e.range.getSheet();
    if (sh.getName() !== 'Agenda') return;
    const ini = Math.max(2, e.range.getRow()), fim = e.range.getRow() + e.range.getNumRows() - 1;
    if (fim < 2) return;
    const lock = LockService.getDocumentLock(); lock.waitLock(5000);
    try {
      const nCol = sh.getLastColumn(), cab = sh.getRange(1, 1, 1, nCol).getValues()[0].map(h => String(h).trim());
      const cId = cab.indexOf('ID_Sessao'), cSt = cab.indexOf('Status'), cPor = cab.indexOf('Criado_Por'), cEm = cab.indexOf('Criado_Em');
      if (cId < 0) return;
      const ult = sh.getLastRow();
      const ids = ult > 1 ? sh.getRange(2, cId + 1, ult - 1, 1).getValues().flat() : [];
      let max = ids.reduce((m, v) => Math.max(m, Number(String(v).replace(/\D/g, '')) || 0), 0);
      const linhas = sh.getRange(ini, 1, fim - ini + 1, nCol).getValues();
      const quem = Session.getActiveUser().getEmail() || '';
      linhas.forEach((r, i) => {
        const temDado = r.some((c, j) => j !== cId && j !== cSt && j !== cPor && j !== cEm && c !== '' && c !== null);
        if (!temDado || String(r[cId]).trim()) return;
        const lin = ini + i;
        max++;
        sh.getRange(lin, cId + 1).setValue('S' + String(max).padStart(4, '0'));
        if (cSt >= 0 && !String(r[cSt]).trim()) sh.getRange(lin, cSt + 1).setValue('Agendado');
        if (cPor >= 0 && !String(r[cPor]).trim()) sh.getRange(lin, cPor + 1).setValue(quem || 'planilha');
        if (cEm >= 0 && !String(r[cEm]).trim()) sh.getRange(lin, cEm + 1).setValue(new Date());
      });
    } finally { lock.releaseLock(); }
  } catch (err) { /* gatilho silencioso */ }
}

/* Atualiza o status de uma turma. Cancelada: o evento é removido da agenda (os convidados recebem o cancelamento). */
function definirStatus(id, status, motivo) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(10000);
  try {
    const sh = SpreadsheetApp.getActive().getSheetByName('Agenda');
    const v = sh.getDataRange().getValues();
    const cab = v[0].map(h => String(h).trim());
    const cId = cab.indexOf('ID_Sessao'), cSt = cab.indexOf('Status'), cMo = cab.indexOf('Motivo_Cancel'), cEv = cab.indexOf('ID_Evento_Google');
    for (let i = 1; i < v.length; i++) {
      if (String(v[i][cId]) !== id) continue;
      sh.getRange(i + 1, cSt + 1).setValue(status);
      if (motivo && cMo >= 0) sh.getRange(i + 1, cMo + 1).setValue(motivo);
      dadosLimpa_();
      let agenda = '';
      if (status === 'Cancelado' && cEv >= 0 && v[i][cEv]) {
        try { const ev = CalendarApp.getEventById(String(v[i][cEv])); if (ev) { ev.deleteEvent(); agenda = 'cancelado'; } }
        catch (e) { agenda = 'erro: ' + e.message; }
      }
      return { ok: true, agenda: agenda };
    }
    throw new Error('Turma ' + id + ' não encontrada na Agenda.');
  } finally { lock.releaseLock(); }
}

/* ===================================================================
 * MIS-SCAN (bd_miscan) — usado na ficha do colaborador
 * =================================================================== */
var MS_CFG = { janelaTreinoDias: 28 };
var MS_I = { linha: 0, ref: 1, refTipo: 2, hub: 3, op: 4, opOrig: 5, turno: 6, cod: 7, tipo: 8, n: 9,
  ped: 10, br: 11, to: 12, trip: 13, dest: 14, status: 15, source: 16, opf: 17, turnoRev: 18, chave: 19, contas: 20 };

function msTrim_(s) { return String(s === null || s === undefined ? '' : s).trim(); }
function msClassifica(v) {
  var s = msTrim_(v).toLowerCase().replace(/\s+/g, ' ');
  return s === 'extra parcel' ? 'EP' : s === 'whole to' ? 'WT' : 'NC';
}
function msCodigo(v) {
  var m = String(v || '').match(/ops\s*(\d+)/i);
  return m ? 'Ops' + m[1] : '';
}
function msParticipantes(v) {
  var s = msTrim_(v);
  if (!s || /^(na|n\/a|not identified|n[aã]o identificado)$/i.test(s)) return { tipo: 'S', codigos: [], contas: [], n: 0 };
  var partes = s.split(',').map(msTrim_).filter(function (x) { return x; });
  var cod = [], contas = [];
  partes.forEach(function (p) {
    var m = p.match(/\[(ops\d+)\]/i);
    if (m && !/DIARISTA/i.test(p)) cod.push(msCodigo(m[1]));
    else if (m) contas.push('Diarista ' + msCodigo(m[1]));
    else contas.push(p.indexOf('@') >= 0 ? 'Conta de e-mail' : 'Outro');
  });
  var u = [];
  cod.forEach(function (c) { if (u.indexOf(c) < 0) u.push(c); });
  return { tipo: u.length ? 'I' : (contas.length ? 'C' : 'S'), codigos: u, contas: contas, n: partes.length };
}
function msDataTO(to, hub) {
  var m = String(to || '').match(/^TO(\d{4})(\d{2})(\d{2})/);
  if (!m) return '';
  var mo = +m[2], da = +m[3];
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return '';
  var d = m[1] + '-' + m[2] + '-' + m[3];
  if (hub) {
    var dif = (Date.parse(hub + 'T12:00:00Z') - Date.parse(d + 'T12:00:00Z')) / 864e5;
    if (isNaN(dif) || dif < -1 || dif > 15) return '';
  }
  return d;
}
function msLinha(r, linha, hash) {
  var hub = msTrim_(r[0]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hub)) return null;
  var to = msTrim_(r[10]), dTO = msDataTO(to, hub), p = msParticipantes(r[6]), opOrig = msTrim_(r[2]);
  return [linha, dTO || hub, dTO ? 'T' : 'H', hub, msClassifica(opOrig), opOrig, msTrim_(r[5]),
    p.codigos.join('|'), p.tipo, p.n, Number(r[8]) || 0, msTrim_(r[11]), to, msTrim_(r[9]),
    msTrim_(r[1]), msTrim_(r[3]), msTrim_(r[4]), msTrim_(r[6]), msTrim_(r[16]),
    hash([msTrim_(r[11]), hub, opOrig, msTrim_(r[6])].join('|')), p.contas.join('|')];
}
function msTemCodigo(r, c) { return ('|' + r[MS_I.cod] + '|').indexOf('|' + c + '|') >= 0; }

const MS_FONTES = {
  miscan: 'ID_DA_PLANILHA_DE_MIS_SCAN',   // Misscan
  abaMiscan: 'bd_miscan'
};
const MS_CACHE_SEG = 1800;

function msHash_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8)
    .map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('').slice(0, 12);
}
function msTexto_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : String(v);
}
/* "19/10/2026 16:29:30", Date ou "2026-10-19" -> "2026-10-19" */
function msDataAud_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  const s = String(v || '').trim(), m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : s.slice(0, 10);
}
function msLiderCurto_(v) { return liderChave_(v); }
/* 0,0051 (célula de %) ou "0,51%" -> 0.51 */
function msPct_(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return v * 100;
  const n = Number(String(v).replace('%', '').replace(/\./g, '').replace(',', '.').trim());
  return isNaN(n) ? null : n;
}
function msArred_(x) { return x === null ? null : Math.round(x * 100) / 100; }

function msLerMiscan_() {
  const sh = SpreadsheetApp.openById(MS_FONTES.miscan).getSheetByName(MS_FONTES.abaMiscan);
  if (!sh) throw new Error('Aba ' + MS_FONTES.abaMiscan + ' não encontrada na base de miscan.');
  const colA = sh.getRange(1, 1, sh.getMaxRows(), 1).getValues();
  let ultima = 1;
  for (let i = colA.length - 1; i > 0; i--) { if (colA[i][0] !== '' && colA[i][0] !== null) { ultima = i + 1; break; } }
  if (ultima < 2) return [];
  const v = sh.getRange(2, 1, ultima - 1, 17).getValues();
  const rows = [];
  v.forEach((r, i) => { const x = msLinha(r.map(msTexto_), i + 2, msHash_); if (x) rows.push(x); });
  return rows;
}

/* Cache em pedaços (o CacheService aceita ~100 KB por chave) */
function cacheGravaZip_(pre, obj, seg) {
  const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(obj))).getBytes());
  const tam = 90000, n = Math.ceil(b64.length / tam), c = CacheService.getScriptCache(), m = {};
  for (let i = 0; i < n; i++) m[pre + i] = b64.slice(i * tam, (i + 1) * tam);
  m[pre + 'n'] = String(n);
  c.putAll(m, seg);
}
function cacheLeZip_(pre) {
  const c = CacheService.getScriptCache(), n = Number(c.get(pre + 'n') || 0);
  if (!n) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push(pre + i);
  const got = c.getAll(keys);
  if (keys.some(k => !got[k])) return null;
  const bytes = Utilities.base64Decode(keys.map(k => got[k]).join(''));
  return JSON.parse(Utilities.ungzip(Utilities.newBlob(bytes, 'application/x-gzip')).getDataAsString());
}
function msBase_() {
  let b = cacheLeZip_('ms_');
  if (b) return b;
  const rows = msLerMiscan_(), ds = rows.map(r => r[MS_I.hub]).sort();
  b = { rows, base: { min: ds[0] || '', max: ds[ds.length - 1] || '' } };
  try { cacheGravaZip_('ms_', b, MS_CACHE_SEG); } catch (e) { }
  return b;
}

/* ===================================================================
 * MIS-ROUTE (db_raw) — usado na ficha do colaborador
 * =================================================================== */
var MR_I = { data: 0, tipo: 1, turno: 2, cod: 3, nome: 4, to: 5, dest: 6, pack: 7, quem: 8 };
function mrLinha(o) {
  var d = String(o.processing_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  var t = String(o.misroute_type || '').trim(), tipo = /esteira/i.test(t) ? 'E' : /expedi/i.test(t) ? 'X' : 'S';
  var sh = String(o.shift || '').trim(); if (!/^T\d$/.test(sh)) sh = '';
  var op = String(o.packed_operator || '').trim(), m = op.match(/\[ops\s*(\d+)\]\s*(.*)/i), cod = '', nome = '', quem = 'S';
  if (m) { cod = 'Ops' + m[1]; nome = m[2].trim(); quem = 'I'; } else if (op) quem = 'C';
  var pt = String(o.packed_operator_type || '').toLowerCase(), pack = pt === 'normal' ? 'N' : pt.indexOf('auto') >= 0 ? 'A' : pt ? 'P' : '';
  return [d, tipo, sh, cod, nome, String(o.outbound_to || o.inbound_to || '').trim(), String(o.actual_station_name || '').trim(), pack, quem];
}
function mrDatasPessoa(rows, cod) { var o = []; rows.forEach(function (r) { if (r[3] === cod) o.push(r[0] + '|' + r[5] + '|' + r[1]); }); return o; }
function msDatasPessoa(rows, cod) { var o = []; rows.forEach(function (r) { if (msTemCodigo(r, cod)) o.push(r[MS_I.ref] + '|' + (r[MS_I.op] === 'WT' ? (r[MS_I.to] || r[MS_I.br]) : r[MS_I.br]) + '|' + r[MS_I.op]); }); return o; }

const MR_FONTE = { id: 'ID_DA_PLANILHA_DE_MIS_ROUTE', aba: 'db_raw' }; // MIS-ROUTE
const MS_GERAL = { id: 'ID_DA_PLANILHA_DE_MIS_SCAN', geral: 'bd_geral', ofen: 'MissScan_INV' };

/* Dias do bd_geral: [data, site %, T1 %, T2 %, T3 %, pacotes com Misscan, pacotes de Whole TO, pacotes recebidos].
 * Os três últimos servem para dividir o indicador: Whole TO = whole ÷ recebido; Extra Parcel = (pacotes − whole) ÷ recebido.
 * Pula dia sem volume e datas futuras. */
function msGeralRows_() {
  const v = SpreadsheetApp.openById(MS_GERAL.id).getSheetByName(MS_GERAL.geral);
  if (!v) throw new Error('Aba ' + MS_GERAL.geral + ' não encontrada na base de Misscan.');
  const rows = v.getDataRange().getValues(), hoje = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], d = msDataAud_(r[1]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > hoje) continue;
    if (!(Number(r[5]) > 0)) continue;
    const site = msPct_(r[2]);
    if (site === null) continue;
    out.push([d, Math.round(site * 100) / 100, msArred_(msPct_(r[13])), msArred_(msPct_(r[14])), msArred_(msPct_(r[15])),
      Number(r[5]) || 0, Number(r[7]) || 0, Number(r[8]) || 0]);
  }
  return out;
}

/* Ofensores do Mis-scan: [data, colaborador, casos, share %, turno, líder, operação, CD]. */
function msOfensores_() {
  const v = SpreadsheetApp.openById(MS_GERAL.id).getSheetByName(MS_GERAL.ofen);
  if (!v) throw new Error('Aba ' + MS_GERAL.ofen + ' não encontrada na base de Misscan.');
  const rows = v.getDataRange().getValues(), out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], d = msDataAud_(r[0]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const casos = Number(r[7]);
    if (!(casos >= 0)) continue;
    out.push([d, String(r[5] || '').trim(), casos, msArred_(msPct_(r[8])), String(r[10] || '').trim(),
      msLiderCurto_(r[11]), String(r[9] || '').trim(), String(r[3] || '').trim()]);
  }
  return out;
}

function mrLer_() {
  const sh = SpreadsheetApp.openById(MR_FONTE.id).getSheetByName(MR_FONTE.aba);
  if (!sh) throw new Error('Aba ' + MR_FONTE.aba + ' não encontrada na base de Mis-route.');
  const n = sh.getLastRow(); if (n < 2) return [];
  const v = sh.getRange(1, 1, n, sh.getLastColumn()).getValues();
  const cab = v.shift().map(h => String(h).trim()), rows = [];
  const pega = ['processing_date', 'misroute_type', 'shift', 'packed_operator', 'packed_operator_type', 'outbound_to', 'inbound_to', 'actual_station_name', 'shipment_id'];
  const idx = {}; pega.forEach(k => { idx[k] = cab.indexOf(k); });
  if (idx.processing_date < 0) throw new Error('A coluna processing_date não foi encontrada na db_raw.');
  v.forEach(r => {
    if (idx.shipment_id >= 0 && !r[idx.shipment_id]) return;
    const o = {}; pega.forEach(k => { o[k] = idx[k] >= 0 ? msTexto_(r[idx[k]]) : ''; });
    const x = mrLinha(o); if (x) rows.push(x);
  });
  return rows;
}
function mrBase_() {
  let b = cacheLeZip_('mr_'); if (b) return b;
  b = { rows: mrLer_() };
  try { cacheGravaZip_('mr_', b, MS_CACHE_SEG); } catch (e) { }
  return b;
}

/* ---------- Ficha do colaborador ---------- */
function colabOcorrencias(cod, nome) {
  const c = msCodigo(cod), out = { ms: [], mr: [], msMax: '', mrMax: '', msMin: '', mrMin: '', inv: [], invMax: '', invMin: '', med: [], medOk: true, erro: '' };
  if (c) {
    try { const b = msBase_(); out.ms = msDatasPessoa(b.rows, c); out.msMax = b.base.max; out.msMin = b.base.min; } catch (e) { out.erro += 'Mis-scan: ' + e.message + ' '; }
    try { const m = mrBase_(); out.mr = mrDatasPessoa(m.rows, c); out.mrMax = m.rows.reduce((x, r) => r[0] > x ? r[0] : x, ''); out.mrMin = m.rows.reduce((x, r) => !x || r[0] < x ? r[0] : x, ''); } catch (e) { out.erro += 'Mis-route: ' + e.message + ' '; }
  }
  try {
    const n = nomeNorm_(nome), todas = msOfensores_();
    todas.forEach(r => { if (!out.invMax || r[0] > out.invMax) out.invMax = r[0]; if (!out.invMin || r[0] < out.invMin) out.invMin = r[0]; });
    if (n) out.inv = todas.filter(r => nomeNorm_(r[1]) === n).map(r => [r[0], r[2], r[3], r[4], r[5], r[6]]);
  } catch (e) { out.erro += 'MissScan_INV: ' + e.message + ' '; }
  try { out.med = medidasPessoa_(c, nome); } catch (e) { out.medOk = false; out.erro += 'Medidas disciplinares: ' + e.message; }
  return JSON.stringify(out);
}

/* Nome comparável: sem acento, maiúsculo, espaços simples */
/* acentos combinantes (U+0300 a U+036F), montados por código para não depender de caracteres invisíveis */
var ACENTOS_ = new RegExp('[' + String.fromCharCode(768) + '-' + String.fromCharCode(879) + ']', 'g');
function nomeNorm_(v) { return String(v || '').normalize('NFD').replace(ACENTOS_, '').toUpperCase().replace(/\s+/g, ' ').trim(); }

const MED_ABA = 'Medidas_Disciplinares';
const MED_CAB = ['Cod_Ops', 'Nome', 'Data', 'Tipo_Medida', 'Motivo', 'Lideranca_Aplicou', 'Observacao'];
function medidasAba_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(MED_ABA);
  if (!sh) {
    sh = ss.insertSheet(MED_ABA);
    sh.getRange(1, 1, 1, MED_CAB.length).setValues([MED_CAB]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function medidasPessoa_(cod, nome) {
  const sh = medidasAba_(), v = sh.getDataRange().getValues();
  if (v.length < 2) return [];
  const cab = v[0].map(h => String(h).trim()), I = {};
  MED_CAB.forEach(k => { I[k] = cab.indexOf(k); });
  const n = nomeNorm_(nome), out = [];
  for (let i = 1; i < v.length; i++) {
    const r = v[i], rc = I.Cod_Ops >= 0 ? msCodigo(r[I.Cod_Ops]) : '', rn = I.Nome >= 0 ? nomeNorm_(r[I.Nome]) : '';
    if (!((cod && rc && rc === cod) || (n && rn && rn === n))) continue;
    const pega = k => I[k] >= 0 ? msTexto_(r[I[k]]) : '';
    out.push([I.Data >= 0 ? msDataAud_(r[I.Data]) : '', pega('Tipo_Medida'), pega('Motivo'), pega('Lideranca_Aplicou'), pega('Observacao')]);
  }
  return out.sort((a, b) => b[0].localeCompare(a[0]));
}

/* =====================================================================
 * MIS-SCAN OFICIAL (página Mis-scan, Visão geral e Lideranças)
 * Devolve { ms: [[data, site, T1, T2, T3, pacotes, whole TO, recebido]], of: [[data, nome, casos, share, turno, líder, op, unidade]], msErro, lidoEm }
 * Fica guardado 15 minutos (o gatilho aquecerPortal renova a cada 10). "Atualizar dados" lê de novo na hora.
 * ===================================================================== */
const QL_CACHE_SEG = 900;
function qlOficial(forcar) {
  const cache = CacheService.getScriptCache();
  if (!forcar) { const c = audCacheLe_(cache, 'ql4_'); if (c) return c; }
  let ms = [], msErro = '', of = [];
  try { ms = msGeralRows_(); } catch (e) { msErro = e.message; }
  try { of = msOfensores_(); } catch (e) { msErro = msErro || e.message; }
  const j = JSON.stringify({ ms: ms, of: of, msErro: msErro, lidoEm: Utilities.formatDate(new Date(), TZ, 'HH:mm') });
  if (!msErro) audCacheGrava_(cache, j, 'ql4_', QL_CACHE_SEG);   /* com erro de leitura não guarda: tenta de novo na próxima */
  return j;
}

/* =====================================================================
 * MIS-ROUTE OFICIAL (página Impacto no Mis-route)
 * Lê a planilha MIS-ROUTE e devolve os números já somados (sem código de pacote e sem nome de pessoa).
 *   db_raw         → 1 linha por pacote com Mis-route: dia, turno, tipo e destino aonde ele chegou errado
 *   bd_exped_turno → volume expedido por dia e turno, que é o divisor do indicador oficial
 * Conferido em 14/12/2026 com a aba "Linha do Tempo": Mis-route % = pacotes com Mis-route ÷ volume expedido.
 * Devolve { linhas: [[dia, turno, tipo, índice do destino, pacotes]], dest: [destinos],
 *           vol: { dia: [expedido T1, T2, T3] }, ate: último dia da db_raw, volErro, lidoEm }
 * ===================================================================== */
var MR_VOL_ABA = 'bd_exped_turno', MR_OFICIAL_SEG = 3600;
function mrOficial(forcar) {
  var cache = CacheService.getScriptCache();
  if (!forcar) { var c = audCacheLe_(cache, 'mro1_'); if (c) return c; }
  var ss = SpreadsheetApp.openById(MR_FONTE.id), sh = ss.getSheetByName(MR_FONTE.aba);
  if (!sh) throw new Error('Aba ' + MR_FONTE.aba + ' não encontrada na base de Mis-route.');
  var n = sh.getLastRow() - 1, cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  /* lê só as colunas usadas: a base tem mais de 40 mil linhas */
  var col = function (nome) {
    var i = cab.indexOf(nome);
    if (i < 0) throw new Error('A coluna ' + nome + ' não foi encontrada na ' + MR_FONTE.aba + '.');
    return n > 0 ? sh.getRange(2, i + 1, n, 1).getValues() : [];
  };
  var br = col('shipment_id'), dia = col('processing_date'), tur = col('shift'), tipo = col('misroute_type'), des = col('actual_station_name');
  var g = {}, dest = [], ixDest = {}, ate = '';
  for (var i = 0; i < br.length; i++) {
    var d = msDataAud_(dia[i][0]);
    if (!br[i][0] || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (d > ate) ate = d;
    var t = String(tur[i][0] || '').trim(), nome = String(des[i][0] || '').trim() || 'Sem destino';
    if (!/^T\d$/.test(t)) t = '';                       /* "Undefined" na base vira sem turno */
    if (ixDest[nome] == null) { ixDest[nome] = dest.length; dest.push(nome); }
    var k = d + '|' + t + '|' + String(tipo[i][0] || '').trim() + '|' + ixDest[nome];
    g[k] = (g[k] || 0) + 1;
  }
  var linhas = Object.keys(g).map(function (k) { var p = k.split('|'); return [p[0], p[1], p[2], Number(p[3]), g[k]]; });
  /* volume expedido: sem ele a página ainda mostra os pacotes, só não calcula o percentual */
  var vol = {}, volErro = '';
  try {
    var v = ss.getSheetByName(MR_VOL_ABA);
    if (!v) throw new Error('Aba ' + MR_VOL_ABA + ' não encontrada na base de Mis-route.');
    v.getDataRange().getValues().slice(1).forEach(function (r) {
      var d = msDataAud_(r[0]), t = ['T1', 'T2', 'T3'].indexOf(String(r[1]).trim());
      if (t < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      var q = typeof r[2] === 'number' ? r[2] : Number(String(r[2]).replace(/[^\d]/g, '')) || 0;   /* aceita número ou texto "25,536" */
      (vol[d] = vol[d] || [0, 0, 0])[t] += q;
    });
  } catch (e) { volErro = e.message; }
  var j = JSON.stringify({ linhas: linhas, dest: dest, vol: vol, ate: ate, volErro: volErro, lidoEm: Utilities.formatDate(new Date(), TZ, 'HH:mm') });
  if (!volErro) audCacheGrava_(cache, j, 'mro1_', MR_OFICIAL_SEG);   /* com erro de leitura não guarda: tenta de novo na próxima */
  return j;
}
/* Aquecimento: a base de Mis-route é grande, então é relida uma vez a cada meia hora, e não a cada 10 minutos */
function mrAquece_() { if (new Date().getMinutes() % 30 < PORTAL_CACHE.minutos || !audCacheLe_(null, 'mro1_')) mrOficial(true); }

/* =====================================================================
 * AUDITORIAS DE PROCESSO (app Auditoria) E DE TO (WMS → Export_Aud)
 * Somente leitura. Toda a conta é feita no navegador.
 *   audDados(forcar)       → dados das duas auditorias, em texto JSON
 *   audLinksFotos(forcar)  → { nome do arquivo da foto: id no Drive }
 * ===================================================================== */
var AUD_CFG = {
  baseId: 'ID_DA_PLANILHA_BASE_DO_APP', // Base_App_Auditoria
  appName: 'SEU_APP_NAME',
  appId: 'SEU_APP_ID',
  pastasFotos: ['Respostas_Images', 'NC_Urgente_Images', 'Auditoria_WholeTO_Images'],
  inicio: '2026-11-09',     // primeiro dia que entra nos números
  auditoresTeste: [],       // códigos de auditor fora dos números (ex.: ['ANL-01'])
  cacheSeg: 900
};

function audDados(forcar) {
  var cache = CacheService.getScriptCache();
  if (!forcar) { var c = audCacheLe_(cache); if (c) return c; }
  var ss;
  try { ss = SpreadsheetApp.openById(AUD_CFG.baseId); }
  catch (e) { throw new Error('sem acesso à base de auditorias (' + e.message + ')'); }
  var tz = ss.getSpreadsheetTimeZone();
  var le = function (nome) {
    var sh = ss.getSheetByName(nome);
    if (!sh) return [[]];
    return sh.getDataRange().getValues().map(function (l) {
      return l.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm') : v; });
    });
  };
  var T = {
    auditorias: le('Auditorias'), respostas: le('Respostas'), ocorrencias: le('Ocorrencias_NC'),
    bipe: le('Base_Bipe'), auditores: le('Auditores'), areas: le('Areas'), setores: le('Setores'),
    indicadores: le('Indicadores'), checklist: le('Checklist'), colaboradores: le('Colaboradores'),
    liderSetor: le('Lider_Setor'), wto: le('Auditoria_WholeTO')
  };
  var agora = new Date();
  var o = audCompacta(T, Utilities.formatDate(agora, tz, 'yyyy-MM-dd'));
  o.lidoEm = Utilities.formatDate(agora, tz, 'HH:mm');
  try { o.wms = wmsDados_(o.auditores, audRoster_(T.colaboradores).porOps); } catch (e) { o.wms = { erro: e.message, linhas: [], auditores: [], packers: {} }; }
  try { locAplica_(o.wms); } catch (e) { o.wms.locErro = e.message; o.wms.linhas.forEach(function (r) { r.length = 17; }); }   /* sem a localização o resto continua */
  try { o.wto = wtoDados_(T.wto, o.auditores, audRoster_(T.colaboradores)); } catch (e) { o.wto = { erro: e.message, linhas: [] }; }
  var j = JSON.stringify(o);
  audCacheGrava_(cache, j);
  return j;
}

/* Cadastro de colaboradores do app: por nome e por código Ops, com o líder. */
function audRoster_(tab) {
  var porNome = {}, porOps = {};
  audObjs(tab).forEach(function (c) {
    var nome = audTxt(c.Colaborador), m = String(c['Ops ID'] || '').match(/ops\s*(\d+)/i), lid = liderChave_(c.lider || c.Lider);
    var o = { nome: nome, lider: lid, setor: audTxt(c.Setor), turno: audTxt(c['Turno Detalhado'] || c.Turno) };
    if (nome) porNome[audNorm(nome)] = o;
    if (m) porOps['OPS' + m[1]] = o;
  });
  return { porNome: porNome, porOps: porOps };
}

/* Auditorias de Whole TO feitas no Outbound pelo app (cartão Whole TO, aba Auditoria_WholeTO da base do app).
 * Funciona offline no app: a linha chega quando o celular sincroniza.
 * Linha: [dia, hora, índice do auditor (o.auditores), turno, colaborador, Ops do colaborador, destino, erros, observação, [fotos], ID_WTO,
 *         pacotes da TO com erro, número da TO com erro, resultado informado]
 * O dia segue o turno (madrugada do T3/T4 conta no dia em que o turno começou). */
function wtoDados_(tab, auditores, roster) {
  var out = { linhas: [], erro: '' };
  if (!tab || !tab.length || !tab[0].length) { out.erro = 'aba Auditoria_WholeTO ausente na base do app'; return out; }
  var idx = {}; (auditores || []).forEach(function (a, i) { idx[a.id] = i; });
  roster = roster || { porNome: {}, porOps: {} };
  audObjs(tab).forEach(function (r) {
    if (!audTxt(r.ID_WTO) && !audTxt(r.Data_Hora)) return;
    var dh = audTxt(r.Data_Hora), dia = dh.slice(0, 10), hora = audHora(dh);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia < AUD_CFG.inicio) return;
    var id = audTxt(r.ID_Auditor), iA = idx[id] != null ? idx[id] : 0, a = (auditores || [])[iA] || {};
    if (a.teste) return;
    var turno = audTxt(r.ID_Turno) || a.turno || '';
    var col = audTxt(r.Colaborador), m = col.match(/ops\s*(\d+)/i), ops = m ? 'OPS' + m[1] : '';
    var nome = ops ? ((roster.porOps[ops] || {}).nome || col) : col;
    if (!ops) { var c = roster.porNome[audNorm(col)]; if (c) nome = c.nome || col; }
    var dest = audTxt(r.Destino);
    if (!dest || /^outro$/i.test(dest)) dest = audTxt(r.Destino_Outro) || dest;
    out.linhas.push([diaTurno_(dia, hora, turno), hora, iA, turno, nome, ops, dest, Math.max(0, audNum(r.Qtd_Erros) || 0), audTxt(r.Observacao),
      [audTxt(r.Foto), audTxt(r.Foto_2), audTxt(r.Foto_3)].filter(Boolean), audTxt(r.ID_WTO),
      Math.max(0, audNum(r.Pacotes_TO_Erro) || 0), audTxt(r.TO_Com_Erro), audTxt(r.Resultado)]);
  });
  out.linhas.sort(function (x, y) { return (y[0] + y[1]).localeCompare(x[0] + x[1]); });
  return out;
}

/* Auditorias de TO do painel do WMS (aba Export_Aud desta planilha).
 * Linha: [dia, hora, TO, qtd, normal, missing, misscan, missort, duplicate, exception, destino, packerOps, packerNome, índice do auditor,
 *         missing que voltou como mis-scan na 2ª auditoria, estação (workstation), local (Esteira A, FM...)]
 *         A posição 17 (fim da auditoria) só existe até locAplica_ achar a estação.
 * packers: { OPS: { nome, setor, turno, lider, teo, cad } } — cadastro do portal; sem ele, cadastro do app. */
function wmsDados_(auditoresApp, rosterApp) {
  var out = { linhas: [], auditores: [], packers: {}, atualizadoEm: '', erro: '' };
  var sh = SpreadsheetApp.getActive().getSheetByName('Export_Aud');
  if (!sh || sh.getLastRow() < 2) { out.erro = 'aba Export_Aud vazia ou ausente'; return out; }
  var v = sh.getDataRange().getValues(), cab = v.shift().map(function (h) { return String(h).trim(); });
  var I = {}; cab.forEach(function (h, i) { if (I[h] == null) I[h] = i; });
  var need = ['Task ID', 'TO Number', 'TO Final Quantity', 'Normal', 'Missing', 'Mis-scan', 'Mis-sort', 'Duplicate', 'Exception', 'TO Destination', 'TO Packer', 'Auditor', 'End Time'];
  for (var i = 0; i < need.length; i++) if (I[need[i]] == null) { out.erro = 'coluna "' + need[i] + '" não encontrada na Export_Aud'; return out; }
  var ops = function (s) {
    var m = String(s || '').match(/\[\s*ops\s*(\d+)\s*\]\s*(.*)/i);
    return m ? ['OPS' + m[1], m[2].trim()] : ['', String(s || '').trim()];
  };
  var porTask = {};
  v.forEach(function (r) { var id = String(r[I['Task ID']] || '').trim(); if (id) porTask[id] = r; });
  /* A mesma TO pode ser auditada de novo (auditoria de correção). Conta só a PRIMEIRA auditoria de cada TO:
   * a segunda reconta os mesmos pacotes (ex.: 28 "missing" na 1ª viram 28 "mis-scan" na 2ª). */
  var quando = function (r) { var x = r[I['End Time']]; return x instanceof Date ? Utilities.formatDate(x, TZ, 'yyyy-MM-dd HH:mm:ss') : String(x || ''); };
  var primeira = {};
  Object.keys(porTask).forEach(function (id) {
    var r = porTask[id], to = String(r[I['TO Number']] || '').trim() || id;
    if (!primeira[to] || quando(r) < quando(primeira[to])) primeira[to] = r;
  });
  /* Mis-scan achado nas auditorias seguintes da mesma TO: é o "missing" da 1ª que apareceu. Serve para não contar duas vezes. */
  var voltou = {};
  Object.keys(porTask).forEach(function (id) {
    var r = porTask[id], to = String(r[I['TO Number']] || '').trim() || id;
    if (primeira[to] !== r) voltou[to] = (voltou[to] || 0) + (Number(r[I['Mis-scan']]) || 0);
  });
  /* Se um dia a Export_Aud trouxer a estação da própria TO, ela vale mais que a estação da pessoa */
  var colWs = ['Workstation', 'Packing Workstation', 'TO Workstation', 'WS'].filter(function (c) { return I[c] != null; })[0];
  porTask = {};
  Object.keys(primeira).forEach(function (to) { porTask[String(primeira[to][I['Task ID']] || to).trim()] = primeira[to]; });

  var cad = {};
  linhas_('Colaboradores').forEach(function (c) {
    if (/deslig/i.test(txt_(c.Status))) return;
    var k = txt_(c.ID_Colab).toUpperCase();
    if (k) cad[k] = { nome: txt_(c.Nome), setor: txt_(c.Setor), turno: txt_(c.Turno), lider: liderChave_(c.Lider) };
  });
  var teoDe = {}, sessao = {};
  linhas_('Agenda').forEach(function (a) { if (txt_(a.Status) === 'Realizado') sessao[txt_(a.ID_Sessao)] = data_(a.Data); });
  linhas_('Presencas').forEach(function (p) {
    if (txt_(p.Presente).toLowerCase() !== 'sim') return;
    var d = sessao[txt_(p.ID_Sessao)]; if (!d) return;
    var k = (txt_(p.ID_Colab) || txt_(p.Ops_Encontrado)).toUpperCase();
    if (k && (!teoDe[k] || d > teoDe[k])) teoDe[k] = d;
  });
  linhas_('Import_Teorico').forEach(function (r) {
    var k = (txt_(r.ID_Colab) || txt_(r.Ops_Encontrado)).toUpperCase(), d = data_(r.Data);
    if (k && d && (!teoDe[k] || d > teoDe[k])) teoDe[k] = d;
  });

  var app = (auditoresApp || []).filter(function (a) { return a.id; })
    .map(function (a) { return { id: a.id, nome: a.nome, turno: a.turno, n: audNorm(a.nome) }; });
  var audIdx = {}, auditores = [];
  var audDe = function (bruto) {
    var p = ops(bruto), cod = p[0], nome = p[1] || cod || 'Sem auditor', chave = cod || audNorm(nome);
    if (audIdx[chave] != null) return audIdx[chave];
    var n = audNorm(nome), liga = null;
    for (var k = 0; k < app.length; k++) if (n && app[k].n && (n.indexOf(app[k].n) === 0 || app[k].n.indexOf(n) === 0)) { liga = app[k]; break; }
    var turno = (liga && liga.turno) || (cad[cod] || {}).turno || '';
    audIdx[chave] = auditores.length;
    auditores.push({ ops: cod, nome: nome, turno: turno, idApp: liga ? liga.id : '' });
    return audIdx[chave];
  };

  var pk = {};
  Object.keys(porTask).forEach(function (id) {
    var r = porTask[id];
    var fim = r[I['End Time']] instanceof Date ? Utilities.formatDate(r[I['End Time']], TZ, 'yyyy-MM-dd HH:mm') : String(r[I['End Time']] || '');
    var dia = fim.slice(0, 10), hora = fim.slice(11, 16);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
    var pp = ops(r[I['TO Packer']]), pOps = pp[0], pNome = pp[1];
    /* TO de madrugada do T3/T4 conta no dia em que o turno começou (turno do auditor; sem ele, o do packer) */
    var iAud = audDe(r[I['Auditor']]), tAud = auditores[iAud].turno || (cad[pOps] || (rosterApp || {})[pOps] || {}).turno;
    dia = diaTurno_(dia, hora, tAud);
    var n = function (c) { return Number(r[I[c]]) || 0; };
    var dest = String(r[I['TO Destination']] || '').replace(/^Base_/i, '').replace(/^CD_/i, 'CD ');
    /* pacotes conferidos = normais + com erro (a quantidade final não serve: quando falta pacote ela diminui
     * e a taxa passava de 100%). Sem a coluna Normal preenchida, usa a maior entre quantidade inicial e final. */
    var errosTO = n('Missing') + n('Mis-scan') + n('Mis-sort') + n('Duplicate') + n('Exception');
    var conferidos = n('Normal') + errosTO || Math.max(n('TO Final Quantity'), I['TO Initial Quantity'] != null ? n('TO Initial Quantity') : 0);
    out.linhas.push([dia, hora, String(r[I['TO Number']] || ''), conferidos, n('Normal'),
      n('Missing'), n('Mis-scan'), n('Mis-sort'), n('Duplicate'), n('Exception'),
      dest, pOps, pNome, iAud, voltou[String(r[I['TO Number']] || '').trim()] || 0, colWs ? String(r[I[colWs]] || '').trim() : '', '', fim]);
    if (pOps && !pk[pOps]) {
      var c = cad[pOps], a = (rosterApp || {})[pOps] || {};
      pk[pOps] = c ? { nome: c.nome || pNome, setor: c.setor, turno: c.turno, lider: c.lider || a.lider || '', teo: teoDe[pOps] || '', cad: true }
        : { nome: a.nome || pNome, setor: a.setor || '', turno: a.turno || '', lider: a.lider || '', teo: teoDe[pOps] || '', cad: false };
    }
  });
  out.linhas.sort(function (a, b) { return (b[0] + b[1]).localeCompare(a[0] + a[1]); });
  out.auditores = auditores;
  out.packers = pk;
  if (I['Atualizado em'] != null && v.length) {
    var at = v[v.length - 1][I['Atualizado em']];
    out.atualizadoEm = at instanceof Date ? Utilities.formatDate(at, TZ, 'dd/MM/yyyy HH:mm') : String(at || '');
  }
  /* A data da última linha só muda quando chega TO nova. A última baixa do robô fica na aba _Bot (B6: "ok dd/MM HH:mm:ss - ..."). */
  try {
    var bot = SpreadsheetApp.getActive().getSheetByName('_Bot');
    var b6 = bot ? String(bot.getRange('B6').getDisplayValue()) : '', mb = b6.match(/^ok\s+(\d{2}\/\d{2})\s+(\d{2}:\d{2})/i);
    if (mb) out.roboEm = mb[1] + ' às ' + mb[2];
  } catch (e) { }
  return out;
}

/* =====================================================================
 * LOCALIZAÇÃO DA TO — em qual estação e setor ela foi feita
 * A Export_Aud não traz a estação. Usamos a estação em que o packer estava na última hora trabalhada
 * antes da auditoria (até 24 h), pela base hora a hora da planilha Controle Esteiras,
 * e traduzimos o código da estação (P5_AU14) para o setor (Esteira E) pela aba "WS por nome".
 * O que já foi achado fica guardado 6 horas: cada leitura só procura as TOs novas.
 * ===================================================================== */
var LOC_CFG = {
  histId: 'ID_DA_PLANILHA_DE_CONTROLE', histAba: 'Hist_Produtividade',   /* Controle das esteiras */
  wsId: 'ID_DA_PLANILHA_DE_ESTACOES', wsAba: 'WS por nome',                           /* tradução das workstations */
  janelaMin: 24 * 60, firmeMin: 180, cacheSeg: 21600
};
/* { código da estação: setor } */
function locTraducao_() {
  var v = SpreadsheetApp.openById(LOC_CFG.wsId).getSheetByName(LOC_CFG.wsAba).getDataRange().getDisplayValues();
  var cab = v.shift().map(function (h) { return String(h).trim(); }), iN = cab.indexOf('Workstation Name'), iS = cab.indexOf('SETOR'), m = {};
  if (iN < 0 || iS < 0) throw new Error('colunas Workstation Name e SETOR não encontradas na aba ' + LOC_CFG.wsAba);
  v.forEach(function (r) { var k = String(r[iN]).trim(); if (k && !m[k]) m[k] = String(r[iS]).trim(); });
  return m;
}
/* Preenche estação [15] e local [16] de cada TO e descarta o horário auxiliar [17] */
function locAplica_(wms) {
  var L = wms.linhas || [], mapa = cacheLeZip_('loc1_') || {}, trad = null, mudou = false;
  /* A pessoa lançada em "FM" na base hora a hora monta TO no Outbound (E-LH): por isso o nome junto */
  var tr = function (ws, reserva) { trad = trad || locTraducao_(); var l = trad[ws] || reserva || ''; return /^fm$/i.test(l) ? 'FM / Outbound' : l; };
  var falta = L.filter(function (r) { return !r[15] && r[11] && !mapa[r[2]]; });
  if (falta.length) {
    var ini = falta.reduce(function (m, r) { return !m || r[17] < m ? r[17] : m; }, '');
    ini = fcTxt_(fcMin_(ini) - LOC_CFG.janelaMin);
    var sh = SpreadsheetApp.openById(LOC_CFG.histId).getSheetByName(LOC_CFG.histAba);
    if (!sh) throw new Error('aba ' + LOC_CFG.histAba + ' não encontrada');
    /* a base tem mais de 55 mil linhas em ordem de data: lê a coluna A e depois só o trecho necessário */
    var n = sh.getLastRow() - 1, datas = n > 0 ? sh.getRange(2, 1, n, 1).getDisplayValues() : [], p = 0;
    while (p < datas.length && datas[p][0] < ini) p++;
    var H = p < datas.length ? sh.getRange(2 + p, 1, datas.length - p, 7).getDisplayValues() : [], por = {};
    H.forEach(function (h) { var k = String(h[3]).trim().toUpperCase(); if (k && h[5]) (por[k] = por[k] || []).push([h[0], String(h[5]).trim(), String(h[6]).trim()]); });
    var agora = fcMin_(Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'));
    falta.forEach(function (r) {
      var lim = fcTxt_(fcMin_(r[17]) - LOC_CFG.janelaMin), u = null;
      (por[r[11]] || []).forEach(function (h) { if (h[0] >= lim && h[0] <= r[17] && (!u || h[0] >= u[0])) u = h; });
      var achado = u ? [u[1], tr(u[1], u[2])] : ['', ''];
      /* auditoria recente ainda pode ganhar a hora atual na base: só guarda depois de 3 horas */
      if (agora - fcMin_(r[17]) > LOC_CFG.firmeMin) { mapa[r[2]] = achado; mudou = true; }
      r[15] = achado[0]; r[16] = achado[1];
    });
  }
  L.forEach(function (r) {
    if (!r[15] && mapa[r[2]]) { r[15] = mapa[r[2]][0]; r[16] = mapa[r[2]][1]; }
    else if (r[15] && !r[16]) r[16] = tr(r[15], '');
    r.length = 17;
  });
  if (mudou) { try { cacheGravaZip_('loc1_', mapa, LOC_CFG.cacheSeg); } catch (e) { } }
}

/* =====================================================================
 * WHOLE TO NA BASE DO MISSCAN (bd_miscan) — destinos e pessoas
 * Devolve { linhas: [[dia, destino, turno, pessoas, pacotes, TOs]], ate, erro, lidoEm }
 * pessoas = "Ops123~Nome|Ops456~Nome" ou '' quando a base não identifica ninguém (NA).
 * ===================================================================== */
function wtMisscan(forcar) {
  var cache = CacheService.getScriptCache();
  if (!forcar) { var c = audCacheLe_(cache, 'wt1_'); if (c) return c; }
  var out = { linhas: [], ate: '', erro: '', lidoEm: Utilities.formatDate(new Date(), TZ, 'HH:mm') };
  var sh = SpreadsheetApp.openById(MS_FONTES.miscan).getSheetByName(MS_FONTES.abaMiscan);
  if (!sh) throw new Error('Aba ' + MS_FONTES.abaMiscan + ' não encontrada na base de Misscan.');
  sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 9).getValues().forEach(function (r) {
    var dia = msDataAud_(r[0]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
    if (dia > out.ate) out.ate = dia;
    if (msClassifica(r[2]) !== 'WT') return;
    var gente = [];
    String(r[6] || '').split(',').forEach(function (p) {
      var m = p.match(/\[\s*ops\s*(\d+)\s*\]\s*(.*)/i);
      if (m) gente.push('OPS' + m[1] + '~' + m[2].trim());
    });
    out.linhas.push([dia, String(r[1] || '').trim(), msTrim_(r[5]), gente.join('|'), Number(r[8]) || 0, Number(r[7]) || 0]);
  });
  var j = JSON.stringify(out);
  audCacheGrava_(cache, j, 'wt1_', MS_CACHE_SEG);
  return j;
}

/* =====================================================================
 * NC URGENTES (função "NC urgente" do app Auditoria)
 * ---------------------------------------------------------------------
 * O auditor registra a NC no app (com foto do antes) e, depois, faz a
 * conferência no local (Corrigida ou Não corrigida, com foto do depois).
 * Aqui só lemos a aba NC_Urgente da base do app. A única gravação é a justificativa,
 * em outra planilha (veja JUSTIFICATIVA DE NC NÃO TRATADA).
 * Colunas: ID_NC, Data_Hora, ID_Auditor, ID_Area, ID_Setor, ID_Turno, Local,
 *          Descricao, Foto_Antes, Email_Lider, Prazo, Status,
 *          Data_Conferencia, Conferido_Por, Foto_Depois, Obs_Conferencia,
 *          Codigo_TO, ID_Destino (opcionais: sem essas colunas, tudo funciona como antes)
 * ===================================================================== */
/* cacheSeg: a triagem feita no app aparece no portal em até 1 minuto (antes eram 15) */
var NC_CFG = { aba: 'NC_Urgente', cacheSeg: 60 };

/* Destinos do app: código → "Nome (fanout)". Ex.: "Base_Exemplo (BASE-64)" */
function ncDestinos_(tab) {
  var m = {};
  audObjs(tab || [[]]).forEach(function (d) {
    var id = audTxt(d.ID_Destino), nome = audTxt(d.Destino), cod = audTxt(d.Cod_Fanout);
    if (id) m[id] = (nome || id) + (cod && cod !== nome ? ' (' + cod + ')' : '');
  });
  return m;
}
/* Código da TO sem espaços e em maiúsculas */
function ncTO_(v) { return audTxt(v).replace(/\s+/g, '').toUpperCase(); }

function ncDados(forcar) {
  var cache = CacheService.getScriptCache();
  if (!forcar) { var c = audCacheLe_(cache, 'nc_'); if (c) return c; }
  var ss;
  try { ss = SpreadsheetApp.openById(AUD_CFG.baseId); }
  catch (e) { throw new Error('sem acesso à base do app (' + e.message + ')'); }
  var tz = ss.getSpreadsheetTimeZone();
  var le = function (nome) {
    var sh = ss.getSheetByName(nome);
    if (!sh) return null;
    return sh.getDataRange().getValues().map(function (l) {
      return l.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm') : v; });
    });
  };
  var out = { linhas: [], erro: '', appName: AUD_CFG.appName, lidoEm: Utilities.formatDate(new Date(), tz, 'HH:mm'),
    agora: Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm') };
  var tab = le(NC_CFG.aba);
  if (!tab) { out.erro = 'a aba ' + NC_CFG.aba + ' ainda não existe na base do app'; return JSON.stringify(out); }
  try { out.url = ScriptApp.getService().getUrl() || ''; } catch (e) { out.url = ''; }
  var just = {};
  try { just = ncjMapa_(); } catch (e) { console.warn('justificativas: ' + e.message); }
  var area = {}, setor = {}, aud = {}, dest = ncDestinos_(le('Destinos')), fotos = ncMapaFotos_();
  var idFoto = function (c) { return c ? fotos[String(c).split('/').pop()] || '' : ''; };
  audObjs(le('Areas') || [[]]).forEach(function (a) { area[audTxt(a.ID_Area)] = audTxt(a.Area); });
  audObjs(le('Setores') || [[]]).forEach(function (s) { setor[audTxt(s.ID_Setor)] = audTxt(s.Setor); });
  audObjs(le('Auditores') || [[]]).forEach(function (a) { aud[audTxt(a.ID_Auditor)] = audTxt(a.Nome); });
  audObjs(tab).forEach(function (r) {
    var id = audTxt(r.ID_NC), dh = audTxt(r.Data_Hora), dia = diaTurno_(audDia(dh), audHora(dh), r.ID_Turno);
    if (!id || !dia) return;
    var prazo = audTxt(r.Prazo), conf = audTxt(r.Data_Conferencia);
    out.linhas.push({
      id: id, dia: dia, hora: audHora(dh),
      area: area[audTxt(r.ID_Area)] || audTxt(r.ID_Area), setor: setor[audTxt(r.ID_Setor)] || audTxt(r.ID_Setor), turno: audTxt(r.ID_Turno),
      local: audTxt(r.Local), desc: audTxt(r.Descricao).slice(0, 400), fotoA: audTxt(r.Foto_Antes),
      lider: liderChave_(r.Email_Lider), auditor: aud[audTxt(r.ID_Auditor)] || audTxt(r.ID_Auditor),
      prazo: ncPrazo_(prazo, dh, r.ID_Turno),
      status: audTxt(r.Status), conf: audDia(conf) ? audDia(conf) + ' ' + audHora(conf) : '',
      confPor: aud[audTxt(r.Conferido_Por)] || audTxt(r.Conferido_Por), fotoD: audTxt(r.Foto_Depois), obs: audTxt(r.Obs_Conferencia).slice(0, 300),
      tipo: audTxt(r.Tipo_Urgencia), triagem: audTxt(r.Triagem), motivoRecusa: audTxt(r.Motivo_Recusa),
      to: ncTO_(r.Codigo_TO), destino: dest[audTxt(r.ID_Destino)] || audTxt(r.ID_Destino),
      fotoAId: idFoto(r.Foto_Antes), fotoDId: idFoto(r.Foto_Depois), just: just[id] || null
    });
  });
  var j = JSON.stringify(out);
  audCacheGrava_(cache, j, 'nc_', NC_CFG.cacheSeg);
  return j;
}

/* Fotos das NC urgentes: nome do arquivo → ID no Drive (pastas NC_Urgente_Images) */
function ncMapaFotos_() {
  var m = {};
  var ps = DriveApp.getFoldersByName('NC_Urgente_Images');
  while (ps.hasNext()) { var fs = ps.next().getFiles(); while (fs.hasNext()) { var f = fs.next(); m[f.getName()] = f.getId(); } }
  return m;
}
/* Devolve a foto como imagem embutida (data URL), para aparecer para qualquer pessoa do portal,
 * mesmo sem acesso à pasta no Drive. Só entrega arquivos da pasta NC_Urgente_Images. */
function ncFoto(id, grande) {
  var f = DriveApp.getFileById(id), ok = false, ps = f.getParents();
  while (ps.hasNext()) if (ps.next().getName() === 'NC_Urgente_Images') ok = true;
  if (!ok) throw new Error('foto fora da pasta das NC urgentes');
  var b = f.getBlob();
  if (!grande && f.getSize() > 1500000) { try { b = f.getThumbnail() || b; } catch (e) { } }
  if (b.getBytes().length > 8000000) throw new Error('foto grande demais para mostrar');
  return 'data:' + (b.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(b.getBytes());
}

/* Prazo usado no portal e no Chat: o do app, limitado ao horário do reporte do turno (ENVIO_TURNO).
 * O app grava 15:13 para o T1; aqui vale 15:00, para a NC não conferida já sair como não tratada no reporte do T1.
 * NC registrada depois do horário do reporte fica com o prazo do app. */
function ncPrazo_(prazo, registro, turno) {
  var dia = audDia(prazo); if (!dia) return '';
  var p = dia + ' ' + (audHora(prazo) || '23:59'), envio = ENVIO_TURNO[audTxt(turno)], limite = dia + ' ' + envio;
  return envio && p > limite && audDia(registro) + ' ' + audHora(registro) < limite ? limite : p;
}

/* Situação da NC: ok (corrigida), nao (não corrigida na conferência), vencida (não tratada: prazo passou sem conferência),
 * just (não conferida, mas justificada), aberta.
 * Quando a coluna Triagem existe, só entram as NCs com Triagem "Aceita". */
function ncSituacao_(r, agora) {
  var s = String(r.status || '').toLowerCase();
  if (/n[aã]o/.test(s)) return 'nao';
  if (/corrig/.test(s)) return 'ok';
  if (ncjVale_(r.just)) return 'just';   /* vale antes e depois do prazo */
  return r.prazo && r.prazo < agora ? 'vencida' : 'aberta';
}
function ncAceitas_(linhas) {
  var temTriagem = linhas.some(function (r) { return r.triagem; });
  return temTriagem ? linhas.filter(function (r) { return /aceit/i.test(r.triagem); }) : linhas;
}

/* =====================================================================
 * JUSTIFICATIVA DE NC NÃO CONFERIDA
 * ---------------------------------------------------------------------
 * NC aceita e sem conferência pode ser justificada a qualquer momento, antes ou depois do prazo.
 * Sem justificativa, passou do prazo vira "Não tratada".
 * A justificativa da liderança ou da supervisão fica "em análise" e continua sendo cobrada
 * até a gestão APROVAR. A justificativa feita pela própria gestão já vale aprovada.
 * Quem pode justificar, pelo portal:
 *   - a liderança da NC (Email_Lider) · a supervisão do setor e turno (aba Chat_Supervisores)
 *   - a gestão: dona da planilha do portal + e-mails da propriedade do script NC_GESTORES (separados por vírgula)
 * A gestão aprova ou devolve. Devolvida, a NC volta a ficar pendente (no prazo ou "Não tratada").
 * Tudo fica na aba NC_Justificativas DESTA planilha, uma linha por ação (nada é apagado; vale a última).
 * O app e a aba NC_Urgente não são alterados. Se o auditor conferir depois, a conferência vale mais.
 * ===================================================================== */
var NCJ = { aba: 'NC_Justificativas', propriedade: 'NC_GESTORES',
  cab: ['ID_NC', 'Data_Hora', 'Acao', 'Quem', 'Papel', 'Motivo', 'Justificativa'],
  motivos: ['Corrigida, mas o auditor não conferiu', 'Prazo curto para corrigir', 'Depende de outro setor ou manutenção', 'Outro motivo'] };

/* Última ação de cada NC: { ID_NC: { acao, quem, papel, motivo, texto, em, aprovPor, aprovEm } }
 * acao: Justificada (em análise) · Aprovada (vale) · Devolvida (não vale) */
function ncjMapa_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(NCJ.aba), m = {};
  if (!sh || sh.getLastRow() < 2) return m;
  var tz = ss.getSpreadsheetTimeZone(), v = sh.getDataRange().getValues().map(function (l) {
    return l.map(function (x) { return x instanceof Date ? Utilities.formatDate(x, tz, 'yyyy-MM-dd HH:mm') : x; });
  });
  audObjs(v).forEach(function (r) {
    var id = audTxt(r.ID_NC); if (!id) return;
    var a = { acao: audTxt(r.Acao), quem: audTxt(r.Quem), papel: audTxt(r.Papel), motivo: audTxt(r.Motivo), texto: audTxt(r.Justificativa), em: audTxt(r.Data_Hora).slice(0, 16) };
    /* aprovação da gestão: mantém o motivo e o texto de quem justificou e guarda quem aprovou */
    if (a.acao === 'Aprovada' && !a.motivo && m[id] && m[id].acao === 'Justificada') a = Object.assign({}, m[id], { acao: 'Aprovada', aprovPor: a.quem, aprovEm: a.em });
    else if (a.acao === 'Aprovada') { a.aprovPor = a.quem; a.aprovEm = a.em; }   /* a própria gestão justificou */
    m[id] = a;
  });
  return m;
}
function ncjVale_(j) { return !!j && j.acao === 'Aprovada'; }       /* só a justificativa aprovada tira a NC da cobrança */
function ncjAnalise_(j) { return !!j && j.acao === 'Justificada'; }  /* esperando a gestão aprovar */

/* E-mails da gestão */
function ncjGestores_() {
  var l = String(PropertiesService.getScriptProperties().getProperty(NCJ.propriedade) || '').split(',');
  try { l.push(SpreadsheetApp.getActive().getOwner().getEmail()); } catch (e) { }
  return l.map(function (e) { return e.trim().toLowerCase(); }).filter(String);
}
/* Papel da pessoa nesta NC: Gestão, Liderança, Supervisão ou '' (não pode justificar) */
function ncjPapel_(email, r) {
  if (!email) return '';
  if (ncjGestores_().indexOf(email) >= 0) return 'Gestão';
  if (r && r.lider && liderChave_(r.lider) === liderChave_(email)) return 'Liderança';
  if (r && (r.sups || []).indexOf(email) >= 0) return 'Supervisão';
  return '';
}
function ncjEmail_() { try { return String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (e) { return ''; } }
function ncjAcha_(id) {
  var D = stLeNCs_(), r = D.linhas.filter(function (x) { return x.id === String(id); })[0];
  if (!r || !stLiberada_(r, D.temTriagem)) throw new Error('esta NC não está mais entre as aceitas. Atualize a página.');
  return r;
}
/* O portal pergunta quem está usando, para mostrar o formulário certo.
 * E-mail vazio = conta de fora da empresa: a pessoa escreve o nome e a justificativa fica marcada como não identificada. */
function ncQuemSou(id) {
  var e = ncjEmail_(), papel = ncjPapel_(e, ncjAcha_(id));
  return JSON.stringify({ email: e, papel: papel, gestor: papel === 'Gestão', pode: !!papel || !e, motivos: NCJ.motivos });
}
/* Texto que começa com = + - @ não pode virar fórmula na planilha */
function ncjTxt_(v, n) { var s = String(v || '').trim().slice(0, n); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function ncjGrava_(linha) {
  var trava = LockService.getScriptLock(); trava.waitLock(15000);
  try {
    var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(NCJ.aba);
    if (!sh) {   /* primeira justificativa: cria a aba */
      sh = ss.insertSheet(NCJ.aba);
      sh.getRange(1, 1, 1, NCJ.cab.length).setValues([NCJ.cab]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    sh.appendRow(linha); SpreadsheetApp.flush();
  } finally { trava.releaseLock(); }
}
function ncjAgora_(ss) { return Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm'); }

/* Justificar: só NC aceita e sem conferência, dentro ou fora do prazo. Devolve os dados novos da página. */
function ncJustificar(id, motivo, texto, nome) {
  var e = ncjEmail_(), r = ncjAcha_(id), papel = ncjPapel_(e, r), quem = e;
  if (e && !papel) throw new Error('só a liderança da NC, a supervisão ou a gestão pode justificar.');
  if (!e) {
    if (String(nome || '').trim().length < 3) throw new Error('escreva o seu nome.');
    quem = String(nome).trim().slice(0, 60); papel = 'Não identificado';
  }
  if (NCJ.motivos.indexOf(motivo) < 0) throw new Error('escolha o motivo.');
  if (String(texto || '').trim().length < 10) throw new Error('explique o que aconteceu, com pelo menos 10 letras.');
  var agora = ncjAgora_(SpreadsheetApp.openById(AUD_CFG.baseId));
  var sit = ncSituacao_({ status: r.status, prazo: String(r.prazo).slice(0, 16) }, agora);
  if (sit !== 'vencida' && sit !== 'aberta') throw new Error('esta NC já foi conferida.');
  if (ncjAnalise_(ncjMapa_()[String(id)])) throw new Error('esta NC já tem uma justificativa esperando a aprovação da gestão.');
  /* justificativa da gestão já vale; a das outras pessoas vai para análise */
  ncjGrava_([String(id), ncjAgora_(SpreadsheetApp.getActive()), papel === 'Gestão' ? 'Aprovada' : 'Justificada', ncjTxt_(quem, 80), papel, motivo, ncjTxt_(texto, 500)]);
  return ncDados(true);
}
/* Aprovar: só a gestão, e só justificativa em análise. A partir daí a NC deixa de ser cobrada. */
function ncAprovar(id) {
  var e = ncjEmail_();
  if (ncjPapel_(e, null) !== 'Gestão') throw new Error('só a gestão pode aprovar uma justificativa.');
  if (!ncjAnalise_(ncjMapa_()[String(id)])) throw new Error('esta NC não tem justificativa em análise. Atualize a página.');
  var r = ncjAcha_(id), sit = ncSituacao_({ status: r.status, prazo: String(r.prazo).slice(0, 16) }, ncjAgora_(SpreadsheetApp.openById(AUD_CFG.baseId)));
  if (sit !== 'vencida' && sit !== 'aberta') throw new Error('esta NC já foi conferida pelo auditor: vale a conferência.');
  ncjGrava_([String(id), ncjAgora_(SpreadsheetApp.getActive()), 'Aprovada', e, 'Gestão', '', '']);
  return ncDados(true);
}
/* Devolver: só a gestão, com a justificativa em análise ou já aprovada. A NC volta a ficar pendente. */
function ncDevolver(id, texto) {
  var e = ncjEmail_();
  if (ncjPapel_(e, null) !== 'Gestão') throw new Error('só a gestão pode devolver uma justificativa.');
  var j = ncjMapa_()[String(id)];
  if (!ncjVale_(j) && !ncjAnalise_(j)) throw new Error('esta NC não tem justificativa para devolver. Atualize a página.');
  ncjGrava_([String(id), ncjAgora_(SpreadsheetApp.getActive()), 'Devolvida', e, 'Gestão', '', ncjTxt_(texto, 300)]);
  return ncDados(true);
}

/* =====================================================================
 * NC URGENTE NO CHAT (uma mensagem por NC)
 * ---------------------------------------------------------------------
 * A cada 5 minutos o script olha a aba NC_Urgente e manda para o grupo:
 *   1. NC aceita na triagem → texto com @líder e @supervisor + foto do antes
 *   2. fim de cada turno     → fechamento (texto + imagem) com o que foi corrigido ou não
 * Cada envio fica registrado nas Propriedades do script (chave st_<ID_NC>),
 * então a mesma NC nunca é mandada duas vezes. Nada é gravado na planilha.
 * Supervisores: aba Chat_Supervisores na base do app, colunas
 *   Setor | Turno | Email_Supervisor   (Setor vazio = todos os setores; Turno vazio = todos os turnos)
 * O endereço do grupo (webhook) fica nas Propriedades do script, com o nome
 * CHAT_WEBHOOK (Configurações do projeto → Propriedades do script).
 * Funções para rodar no editor:
 *   stTeste()            → mensagem de teste com @ para você mesma
 *   stTesteNC()          → manda a NC mais recente (sem marcar como enviada)
 *   stInstalarGatilho()  → liga o envio automático (NCs que já existem não são mandadas)
 *   stDesligarGatilho()  → desliga o envio automático
 * ===================================================================== */
var ST_CFG = { propriedade: 'CHAT_WEBHOOK', minutos: 5, abaSup: 'Chat_Supervisores', pastaFotos: 'NC_Urgente_Images', fotoMaxBytes: 5 * 1024 * 1024 };

function stWebhook_() {
  var u = PropertiesService.getScriptProperties().getProperty(ST_CFG.propriedade);
  if (!u) throw new Error('cadastre o webhook do grupo do Chat em Propriedades do script, com o nome ' + ST_CFG.propriedade);
  return u.trim();
}
function stNomeLider_(k) {
  if (!k) return 'Sem liderança identificada';
  return String(k).split(/[._\-]+/).filter(String).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
}
function stDm_(s) { return s ? s.slice(8, 10) + '/' + s.slice(5, 7) : ''; }

/* Monta o texto do resumo (o mesmo que aparece na página NC urgentes do portal) */
function stResumoTexto() {
  var d = JSON.parse(ncDados(true)), agora = d.agora;
  if (d.erro) return 'NC urgentes: ' + d.erro + '.';
  var hoje = agora.slice(0, 10), ini = Utilities.formatDate(new Date(Date.parse(hoje + 'T12:00:00Z') - 6 * 864e5), 'UTC', 'yyyy-MM-dd');
  var L = ncAceitas_(d.linhas), pend = {}, trat = {};
  L.forEach(function (r) {
    var s = ncSituacao_(r, agora), k = r.lider || '';
    if (s === 'vencida' || s === 'nao') {
      var o = pend[k] || (pend[k] = { venc: 0, nao: 0, onde: {} });
      if (s === 'vencida') o.venc++; else o.nao++;
      o.onde[[r.setor, r.turno].filter(String).join(' ')] = 1;
    }
    if (r.conf && r.conf.slice(0, 10) >= ini && r.conf.slice(0, 10) <= hoje && (s === 'ok' || s === 'nao')) {
      var t = trat[k] || (trat[k] = { ok: 0, tot: 0, noPrazo: 0 });
      t.tot++; if (s === 'ok') { t.ok++; if (!r.prazo || r.conf <= r.prazo) t.noPrazo++; }
    }
  });
  var url = '';
  try { url = ScriptApp.getService().getUrl(); } catch (e) { }
  var linhas = ['NC urgentes · resumo de ' + stDm_(ini) + ' a ' + stDm_(hoje), ''];
  var kp = Object.keys(pend).sort(function (a, b) { return (pend[b].venc + pend[b].nao) - (pend[a].venc + pend[a].nao); });
  if (kp.length) {
    linhas.push('Sem tratativa (ninguém conferiu no prazo ou não corrigida na conferência):');
    kp.forEach(function (k) {
      var o = pend[k], partes = [];
      if (o.venc) partes.push(fcPl_(o.venc, 'não tratada', 'não tratadas'));
      if (o.nao) partes.push(o.nao + (o.nao === 1 ? ' não corrigida na conferência' : ' não corrigidas na conferência'));
      linhas.push('• ' + stNomeLider_(k) + ' (' + Object.keys(o.onde).join(', ') + '): ' + partes.join(' e '));
    });
  } else linhas.push('Nenhuma NC urgente pendente de tratativa.');
  var kt = Object.keys(trat).filter(function (k) { return trat[k].ok; }).sort(function (a, b) { return trat[b].ok - trat[a].ok; });
  if (kt.length) {
    linhas.push('', 'Tratadas na semana:');
    kt.forEach(function (k) { var t = trat[k]; linhas.push('• ' + stNomeLider_(k) + ': ' + t.ok + ' de ' + t.tot + (t.tot === 1 ? ' corrigida' : ' corrigidas') + (t.noPrazo === t.ok ? (t.ok === 1 ? ', no prazo' : ', todas no prazo') : ', ' + t.noPrazo + ' no prazo')); });
  }
  if (url) linhas.push('', 'Detalhes e fotos: ' + url + '?p=nc');
  return linhas.join('\n');
}

/* Envio cru para o webhook. corpo = objeto da mensagem do Chat */
function stPost_(corpo, url) {
  var resp = UrlFetchApp.fetch(url || stWebhook_(), {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify(corpo)
  });
  var codigo = resp.getResponseCode(), txt = resp.getContentText().slice(0, 300), r = {};
  try { r = JSON.parse(txt); } catch (e) { }
  if (codigo >= 300 || (r.code != null && r.code !== 0)) throw new Error('o Chat respondeu ' + codigo + ': ' + txt);
  return { ok: true, codigo: codigo, resposta: txt };
}
function stEnviar_(texto, emails) {
  var t = { content: texto };
  if (!(emails && emails.length)) return stPost_({ tag: 'text', text: t });
  t.mentioned_email_list = emails;
  try { return stPost_({ tag: 'text', text: t }); }
  catch (e) {   /* se o Chat recusar a marcação, manda sem @ (os nomes já estão no texto) */
    console.warn('marcação recusada: ' + e.message);
    var r = stPost_({ tag: 'text', text: { content: texto } }); r.semMarcacao = e.message; return r;
  }
}
/* Foto: procura o arquivo na pasta NC_Urgente_Images e manda como imagem.
 * Se não achar ou passar de 5 MB, devolve false (a mensagem segue sem foto). */
function stEnviarFoto_(caminho) {
  if (!caminho) return false;
  var nome = String(caminho).split('/').pop(), ps = DriveApp.getFoldersByName(ST_CFG.pastaFotos);
  while (ps.hasNext()) {
    var fs = ps.next().getFilesByName(nome);
    if (fs.hasNext()) {
      var f = fs.next();
      if (f.getSize() > ST_CFG.fotoMaxBytes) return false;
      stPost_({ tag: 'image', image_base64: { content: Utilities.base64Encode(f.getBlob().getBytes()) } });
      return true;
    }
  }
  return false;
}

/* Lê a aba NC_Urgente com os e-mails crus (o ncDados guarda só a chave do líder) */
function stLeNCs_() {
  var ss = SpreadsheetApp.openById(AUD_CFG.baseId), tz = ss.getSpreadsheetTimeZone();
  var le = function (nome) {
    var sh = ss.getSheetByName(nome);
    if (!sh) return null;
    return sh.getDataRange().getValues().map(function (l) {
      return l.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm') : v; });
    });
  };
  var tab = le(NC_CFG.aba);
  if (!tab) throw new Error('a aba ' + NC_CFG.aba + ' ainda não existe na base do app');
  var setor = {}, aud = {}, area = {}, areaDoSetor = {}, dest = ncDestinos_(le('Destinos'));
  audObjs(le('Setores') || [[]]).forEach(function (s) { setor[audTxt(s.ID_Setor)] = audTxt(s.Setor); areaDoSetor[audTxt(s.ID_Setor)] = audTxt(s.ID_Area); });
  audObjs(le('Areas') || [[]]).forEach(function (a) { area[audTxt(a.ID_Area)] = audTxt(a.Area); });
  audObjs(le('Auditores') || [[]]).forEach(function (a) { aud[audTxt(a.ID_Auditor)] = audTxt(a.Nome); });
  var sup = audObjs(le(ST_CFG.abaSup) || [[]]).map(function (s) {
    return { setor: audNorm(s.Setor), turno: audNorm(s.Turno), email: audTxt(s.Email_Supervisor).toLowerCase() };
  }).filter(function (s) { return s.email; });
  var just = {};
  try { just = ncjMapa_(); } catch (e) { console.warn('justificativas: ' + e.message); }
  var linhas = audObjs(tab).map(function (r) {
    var idSet = audTxt(r.ID_Setor), nomeSet = setor[idSet] || idSet, turno = audTxt(r.ID_Turno);
    var idArea = audTxt(r.ID_Area) || areaDoSetor[idSet] || '';
    /* a coluna Setor da aba de supervisores aceita setor (código ou nome) ou área (INB, OUT, Inbound…) */
    var chaves = [idSet, nomeSet, idArea, area[idArea] || ''].filter(String).map(audNorm);
    return {
      id: audTxt(r.ID_NC), dh: audTxt(r.Data_Hora), setor: nomeSet, turno: turno, local: audTxt(r.Local),
      to: ncTO_(r.Codigo_TO), destino: dest[audTxt(r.ID_Destino)] || audTxt(r.ID_Destino),
      desc: audTxt(r.Descricao), tipo: audTxt(r.Tipo_Urgencia), fotoA: audTxt(r.Foto_Antes), fotoD: audTxt(r.Foto_Depois),
      lider: audTxt(r.Email_Lider).toLowerCase(), auditor: aud[audTxt(r.ID_Auditor)] || audTxt(r.ID_Auditor),
      prazo: ncPrazo_(audTxt(r.Prazo), audTxt(r.Data_Hora), turno), status: audTxt(r.Status), obs: audTxt(r.Obs_Conferencia), triagem: audTxt(r.Triagem),
      confPor: aud[audTxt(r.Conferido_Por)] || audTxt(r.Conferido_Por), just: ncjVale_(just[audTxt(r.ID_NC)]), analise: ncjAnalise_(just[audTxt(r.ID_NC)]),
      sups: sup.filter(function (s) {
        return (!s.setor || chaves.indexOf(s.setor) >= 0) && (!s.turno || s.turno === audNorm(turno));
      }).map(function (s) { return s.email; })
    };
  }).filter(function (r) { return r.id; });
  return { linhas: linhas, temTriagem: linhas.some(function (r) { return r.triagem; }) };
}

function stQuando_(s) { return s ? s.slice(8, 10) + '/' + s.slice(5, 7) + (s.length > 10 ? ' às ' + s.slice(11, 16) : '') : '–'; }
function stMarcas_(r) {
  var emails = [], nomes = [];
  [r.lider].concat(r.sups).forEach(function (e) { if (e && emails.indexOf(e) < 0) { emails.push(e); nomes.push(stNomeLider_(e.split('@')[0])); } });
  return { emails: emails, nomes: nomes };
}
/* Linha "TO: ... · Destino: ..." do aviso (vazia quando a NC não tem esses dados) */
function stTO_(r) { return [r.to ? 'TO: ' + r.to : '', r.destino ? 'Destino: ' + r.destino : ''].filter(String).join(' · '); }
function stTextoNova_(r) {
  var m = stMarcas_(r);
  return ['🔴 NC urgente · ' + [r.setor, r.turno, r.local].filter(String).join(' · '),
    r.desc || 'Sem descrição',
    stTO_(r),
    (r.tipo ? 'Tipo: ' + r.tipo + ' · ' : '') + 'Prazo: ' + stQuando_(r.prazo) + ' · registrada por ' + (r.auditor || '–'),
    m.nomes.length ? 'Responsáveis: ' + m.nomes.join(', ') : 'Responsável: liderança não informada na NC'].filter(String).join('\n');
}
function stTextoConf_(r) {
  var ok = /corrig/i.test(r.status) && !/n[aã]o/i.test(r.status), m = stMarcas_(r);
  return [(ok ? '✅ Corrigida · ' : '❌ Não corrigida na conferência · ') + [r.setor, r.turno, r.local].filter(String).join(' · '),
    r.desc || 'Sem descrição',
    stTO_(r),
    'Conferida por ' + (r.confPor || '–') + (r.obs ? ' · ' + r.obs : ''),
    !ok && m.nomes.length ? 'Responsáveis: ' + m.nomes.join(', ') : ''].filter(String).join('\n');
}

/* Envia uma NC nova (texto com @ + foto do antes) */
function stEnviaNova_(r) {
  stEnviar_(stTextoNova_(r), stMarcas_(r).emails);
  try { stEnviarFoto_(r.fotoA); } catch (e) { console.warn('foto da NC ' + r.id + ': ' + e.message); }
}
function stEnviaConf_(r) {
  var ok = /corrig/i.test(r.status) && !/n[aã]o/i.test(r.status);
  stEnviar_(stTextoConf_(r), ok ? [] : stMarcas_(r).emails);
  if (ok) try { stEnviarFoto_(r.fotoD); } catch (e) { console.warn('foto da NC ' + r.id + ': ' + e.message); }
}
function stConferida_(r) { return /corrig/i.test(r.status); }
function stLiberada_(r, temTriagem) { return !temTriagem || /aceit/i.test(r.triagem); }

/* Gatilho a cada 5 min: manda o que ainda não foi mandado */
function stVerificarNCs() {
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(1000)) return;
  try {
    var props = PropertiesService.getScriptProperties(), D = stLeNCs_(), enviados = 0;
    D.linhas.forEach(function (r) {
      if (enviados >= 10) return;   /* no máximo 10 mensagens por rodada */
      var k = 'st_' + r.id, est = props.getProperty(k) || '';
      if (est.indexOf('a') < 0 && stLiberada_(r, D.temTriagem)) {
        stEnviaNova_(r); est += 'a'; props.setProperty(k, est); enviados++;
      }
      /* a conferência não gera mensagem: o resultado aparece no fechamento do turno */
    });
    try { fcVerificar_(D); } catch (e) { console.warn('fechamento: ' + e.message); }
    try { prVerificar_(); } catch (e) { console.warn('produção: ' + e.message); }
  } finally { trava.releaseLock(); }
}

/* Chamadas pelo portal (resumo manual, para copiar ou mandar na hora) */
function stPainel() {
  var p = PropertiesService.getScriptProperties().getProperty(ST_CFG.propriedade);
  var gat = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'stVerificarNCs'; });
  return JSON.stringify({ texto: stResumoTexto(), configurado: !!p, automatico: gat });
}
function stEnviarResumo() { return JSON.stringify(stEnviar_(stResumoTexto())); }

/* Rodar no editor */
function stTeste() {
  var eu = Session.getActiveUser().getEmail();
  return stEnviar_('Teste do Portal da Qualidade: o envio para este grupo está funcionando.' + (eu ? '\nMarcação de teste: ' + stNomeLider_(eu.split('@')[0]) : ''), eu ? [eu] : []);
}
function stTesteNC() {
  var D = stLeNCs_();
  if (!D.linhas.length) return 'Nenhuma NC na aba para testar.';
  var r = D.linhas[D.linhas.length - 1];
  stEnviaNova_(r);
  return 'Enviada a NC ' + r.id + ' (não foi marcada como enviada).';
}
function stInstalarGatilho() {
  stDesligarGatilho();
  /* As NCs que já existem são marcadas como enviadas, para o grupo não receber o histórico todo */
  var props = PropertiesService.getScriptProperties(), D = stLeNCs_(), m = {};
  D.linhas.forEach(function (r) {
    if (props.getProperty('st_' + r.id)) return;
    m['st_' + r.id] = stLiberada_(r, D.temTriagem) ? (stConferida_(r) ? 'ac' : 'a') : '';
    if (!m['st_' + r.id]) delete m['st_' + r.id];
  });
  if (Object.keys(m).length) props.setProperties(m);
  /* fechamentos de turnos que já acabaram também ficam de fora; o próximo turno a fechar é o primeiro enviado */
  try {
    var tz = SpreadsheetApp.openById(AUD_CFG.baseId).getSpreadsheetTimeZone();
    var agoraG = fcMin_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm'));
    fcEncerrados_(agoraG).concat(envioTurnos_(agoraG, 'pr_', PR_CFG.janelaHoras)).forEach(function (enc) { props.setProperty(enc.chave, '1'); });
  } catch (e) { }
  ScriptApp.newTrigger('stVerificarNCs').timeBased().everyMinutes(ST_CFG.minutos).create();
  return 'Envio automático ligado: a cada ' + ST_CFG.minutos + ' minutos. ' + Object.keys(m).length + ' NCs antigas ficaram de fora.';
}
function stDesligarGatilho() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var f = t.getHandlerFunction();
    if (f === 'stVerificarNCs' || f === 'stEnviarResumoSemanal') ScriptApp.deleteTrigger(t);
  });
  return 'Envio automático desligado.';
}

/* =====================================================================
 * FECHAMENTO DE NC URGENTES NO CHAT (imagem, robô das NCs)
 * ---------------------------------------------------------------------
 * Às 15:00 (T1), 23:00 (T2) e 06:00 (T3) — horários em ENVIO_TURNO — o mesmo
 * gatilho de 5 minutos manda para o grupo uma imagem com as NC urgentes
 * ACUMULADAS DO DIA até aquela hora, com a mesma régua da página NC urgentes
 * do portal: registradas, % sem tratativa (meta 0%: nenhuma pendência), não corrigidas, não tratadas (ninguém conferiu),
 * a faixa por turno, a lista de NCs e as LIDERANÇAS QUE NÃO TRATARAM.
 * Se alguma liderança não tratou, logo depois vai um aviso com @ dela e do supervisor.
 * O fechamento do T3 (madrugada) é o consolidado final do dia.
 * A produção dos auditores vai num envio separado (veja PRODUÇÃO DOS AUDITORES abaixo).
 * Rodar no editor:  fcPrevia() → gera a imagem e devolve o link (NÃO manda)
 *                   fcTeste()  → manda agora o fechamento do último turno
 * ===================================================================== */
var FC_CFG = { janelaHoras: 3, toSemDadosH: 24, propSlides: 'FECHAMENTO_SLIDES_ID', semFechamento: ['T4'], ocultar: ['T4'],   /* turnos que não aparecem nas imagens */   /* turnos sem fechamento no Chat */
  texto: false,    /* true = manda também o texto completo do fechamento */
  marcar: true };  /* true = depois da imagem, manda um aviso com @ das lideranças (e supervisores) que não trataram */

function fcMin_(s) { var m = String(s).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 6e4 : NaN; }
function fcTxt_(min) { return new Date(min * 6e4).toISOString().slice(0, 16).replace('T', ' '); }
function fcNome_(n) { var p = String(n || '').trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1] : p[0] || ''; }
function fcHm_(v) { var m = String(v).match(/(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : NaN; }

/* todos = true traz também os turnos sem fechamento próprio (T4), para os números do dia */
function fcTurnos_(todos) {
  var sh = SpreadsheetApp.openById(AUD_CFG.baseId).getSheetByName('Turnos');
  if (!sh) return [];
  var v = sh.getDataRange().getDisplayValues(), h = v.shift(), ix = function (n) { return h.indexOf(n); };
  return v.map(function (l) {
    return { id: audTxt(l[ix('ID_Turno')]), nome: audTxt(l[ix('Turno')]), ini: fcHm_(l[ix('Inicio_mais_comum')]), fim: fcHm_(l[ix('Fim_mais_comum')]) };
  }).filter(function (t) { return t.id && !isNaN(t.ini) && !isNaN(t.fim) && FC_CFG.ocultar.indexOf(t.id) < 0 && (todos || FC_CFG.semFechamento.indexOf(t.id) < 0); });
}

/* Fechamentos de NC cujo horário de envio (ENVIO_TURNO: 15:00, 23:00, 06:00) já passou, há no máximo janelaHoras */
function fcEncerrados_(agoraMin) { return envioTurnos_(agoraMin, 'fc_', FC_CFG.janelaHoras); }

/* ---------------------------------------------------------------------
 * O fechamento é ACUMULADO DO DIA: sai no fim de cada turno, mas traz tudo
 * o que aconteceu no dia até aquela hora, separado por turno.
 * Dia = dia em que o turno que fechou começou. O T3 (21:00 às 05:55) é do
 * dia em que começou, então o fechamento do T3 é o consolidado final do dia.
 * --------------------------------------------------------------------- */
function fcDiaOp_(enc) { return fcTxt_(enc.ini).slice(0, 10); }
/* registro (data-hora 'yyyy-MM-dd HH:mm' + turno) pertence ao dia diaOp e aconteceu até o fim do fechamento? */
function fcDoDia_(dh, turno, diaOp, ateMin) {
  var m = fcMin_(dh);
  return !isNaN(m) && m <= ateMin && diaTurno_(String(dh).slice(0, 10), String(dh).slice(11, 16), turno) === diaOp;
}
/* janela de cada turno no dia diaOp (em minutos) */
function fcJanela_(t, diaOp) {
  var base = fcMin_(diaOp + ' 00:00'), ini = base + t.ini;
  return { ini: ini, fim: base + t.fim + (t.fim <= t.ini ? 1440 : 0) };
}

function fcResumo_(D, enc) {
  /* produção do dia até a HORA DO ENVIO (não só até o fim do turno). O dia vai do início do T1 até o fim do T3;
   * depois do fim do T3 começa um dia novo (a madrugada do T3 conta no dia em que ele começou). */
  var ate = enc.ate || fcMin_(Utilities.formatDate(new Date(), SpreadsheetApp.openById(AUD_CFG.baseId).getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm'));
  if (isNaN(ate) || ate < enc.fim) ate = enc.fim;
  var ateTxt = fcTxt_(ate);
  var sit = function (r) { var s = String(r.status).toLowerCase(); return /n[aã]o/.test(s) ? 'nao' : /corrig/.test(s) ? 'ok' : r.just ? 'just' : r.prazo && String(r.prazo).slice(0, 16) > ateTxt ? 'aberta' : 'pend'; };   /* justificada não é cobrada */
  var diaOp = fcDiaOp_(enc), turnos = fcTurnos_(true);
  var res = { turno: enc.turno, data: diaOp, ini: fcTxt_(enc.ini).slice(11), fim: fcTxt_(enc.fim).slice(11), ate: fcTxt_(ate).slice(11),
    total: 0, antes: 0, ok: 0, nao: 0, pend: 0, aberta: 0, just: 0, itens: [], todas: [], porTurno: [] };

  /* linha da tabela por turno (na ordem da aba Turnos) */
  var pt = {}, ordem = [];
  var linhaT = function (id, nome) {
    id = id || '?';
    if (!pt[id]) { pt[id] = { id: id, nome: nome || (id === '?' ? 'Sem turno' : id), nc: 0, ok: 0, nao: 0, pend: 0, aberta: 0, just: 0, aud: 0, tos: 0 }; ordem.push(id); }
    return pt[id];
  };
  var fechados = [];
  turnos.forEach(function (t) {
    var j = fcJanela_(t, diaOp), l = linhaT(t.id, t.nome);
    l.estado = t.id === enc.turno.id ? 'agora' : j.fim <= ate ? 'fechou' : j.ini <= ate ? 'andamento' : 'depois';
    if (l.estado === 'agora' || l.estado === 'fechou') fechados.push(t.id);
  });

  /* NCs do dia (todos os turnos) + as que continuam em aberto de dias anteriores */
  D.linhas.forEach(function (r) {
    if (!stLiberada_(r, D.temTriagem)) return;
    var m = fcMin_(r.dh); if (isNaN(m) || m > ate) return;
    var s = sit(r);
    r.antes = !fcDoDia_(r.dh, r.turno, diaOp, ate);
    if (r.antes && s !== 'pend') return;
    res[s]++;
    if (r.antes) res.antes++;
    else { res.total++; var l = linhaT(r.turno); l.nc++; l[s]++; }
    res.todas.push({ r: r, s: s });
    if (s === 'nao' || s === 'pend') res.itens.push({ r: r, s: s });
  });
  var ord = { nao: 0, pend: 1, aberta: 2, just: 3, ok: 4 }, doTurno = function (x) { return x.r.turno === enc.turno.id ? 0 : 1; };
  var cmp = function (a, b) { return ord[a.s] - ord[b.s] || doTurno(a) - doTurno(b) || String(b.r.dh).localeCompare(String(a.r.dh)); };
  res.itens.sort(cmp);
  res.todas.sort(cmp);

  /* entram na tabela os turnos que já começaram e qualquer um que tenha registro */
  res.porTurno = ordem.map(function (k) { return pt[k]; }).filter(function (l) {
    if (FC_CFG.ocultar.indexOf(l.id) >= 0) return false;
    return (l.estado && l.estado !== 'depois') || l.nc || l.aud || l.tos;
  });
  return res;
}

var FC_ESTADO = { agora: 'fechou agora', fechou: 'fechado', andamento: 'em andamento' };
var FC_ESTADO_CURTO = { agora: 'fechou agora', fechou: 'fechado', andamento: 'em curso' };
function fcPl_(n, s, p) { return n + ' ' + (n === 1 ? s : (p || s + 's')); }
function fcPct_(x, d) { return x == null || isNaN(x) ? '–' : (x * 100).toFixed(d || 0).replace('.', ',') + '%'; }
function fcDmHm_(min) { var s = fcTxt_(min); return s.slice(8, 10) + '/' + s.slice(5, 7) + ' ' + s.slice(11); }

/* Horário de envio de cada turno (vale para o fechamento de NCs e para a produção dos auditores) */
var ENVIO_TURNO = { T1: '15:00', T2: '23:00', T3: '06:00' };

/* Envios que já passaram do horário (há no máximo janelaH horas). Cada um traz a janela do turno e a chave
 * que marca o envio como feito (prefixo + turno + data do envio). */
function envioTurnos_(agoraMin, prefixo, janelaH) {
  var out = [], hoje = Math.floor(agoraMin / 1440) * 1440;
  fcTurnos_(true).forEach(function (t) {
    var hm = ENVIO_TURNO[t.id]; if (!hm) return;
    var env = fcHm_(hm);
    [hoje, hoje - 1440].forEach(function (dia) {
      var fim = dia + env, dur = (env - t.ini + 1440) % 1440 || 1440, passou = agoraMin - fim;
      if (passou >= 0 && passou <= janelaH * 60) out.push({ turno: t, ini: fim - dur, fim: fim, chave: prefixo + t.id + '_' + fcTxt_(fim).slice(0, 10) });
    });
  });
  return out;
}
/* Último envio que já passou do horário (para os testes no editor) */
function ultimoEnvio_(prefixo) {
  var tz = SpreadsheetApp.openById(AUD_CFG.baseId).getSpreadsheetTimeZone(), agora = fcMin_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm')), ult = null;
  fcTurnos_(true).forEach(function (t) {
    var hm = ENVIO_TURNO[t.id]; if (!hm) return;
    var env = fcHm_(hm);
    [0, -1440].forEach(function (d) {
      var fim = Math.floor(agora / 1440) * 1440 + d + env;
      if (fim <= agora && (!ult || fim > ult.fim)) { var dur = (env - t.ini + 1440) % 1440 || 1440; ult = { turno: t, ini: fim - dur, fim: fim, chave: prefixo + t.id + '_' + fcTxt_(fim).slice(0, 10) }; }
    });
  });
  return ult;
}

/* Página de Slides usada para desenhar uma imagem (uma apresentação por tipo de envio, guardada nas Propriedades) */
function slPagina_(prop, titulo) {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty(prop), pres = null;
  if (id) { try { pres = SlidesApp.openById(id); } catch (e) { pres = null; } }
  if (!pres) { pres = SlidesApp.create(titulo); props.setProperty(prop, pres.getId()); }
  var sl = pres.getSlides();
  for (var i = 1; i < sl.length; i++) sl[i].remove();
  var s = sl[0];
  s.getPageElements().forEach(function (e) { e.remove(); });
  var P = { pres: pres, s: s, W: pres.getPageWidth(), H: pres.getPageHeight() };
  P.caixa = function (x, y, w, h, cor, borda) {
    var b = s.insertShape(SlidesApp.ShapeType.RECTANGLE, x, y, w, h);
    if (cor) b.getFill().setSolidFill(cor); else b.getFill().setTransparent();
    if (borda) b.getBorder().getLineFill().setSolidFill(borda); else b.getBorder().setTransparent();
    return b;
  };
  P.texto = function (x, y, w, h, txt, tam, cor, negrito, alinha, meio) {
    var t = s.insertTextBox(String(txt), x, y, w, h), st = t.getText().getTextStyle();
    st.setFontFamily('Arial').setFontSize(tam).setForegroundColor(cor || '#1c2233').setBold(!!negrito);
    t.getText().getParagraphStyle().setParagraphAlignment(alinha || SlidesApp.ParagraphAlignment.START);
    if (meio) t.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
    return t;
  };
  /* etiqueta colorida com o texto no centro (status, % da meta) */
  P.etiqueta = function (x, y, w, h, txt, tam, cor, fundo) {
    var b = P.caixa(x, y, w, h, fundo);
    b.getText().setText(String(txt));
    b.getText().getTextStyle().setFontFamily('Arial').setFontSize(tam).setForegroundColor(cor).setBold(true);
    b.getText().getParagraphStyle().setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);
    b.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
    return b;
  };
  P.png = function (nome) {
    pres.saveAndClose();
    var url = 'https:' + '/' + '/docs.google.com/presentation/d/' + pres.getId() + '/export/png';
    var resp = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (resp.getResponseCode() !== 200) throw new Error('não consegui gerar a imagem (' + resp.getResponseCode() + ')');
    return resp.getBlob().setName(nome || 'imagem.png');
  };
  P.link = 'https:' + '/' + '/docs.google.com/presentation/d/' + pres.getId();
  return P;
}

/* ---------------------------------------------------------------------
 * FECHAMENTO DE NC URGENTES: lideranças e tratativa (como na página NC urgentes do portal)
 * --------------------------------------------------------------------- */
/* NCs do fechamento agrupadas por liderança responsável: quem não tratou primeiro */
function fcLideres_(res) {
  var por = {}, ordem = [];
  res.todas.forEach(function (x) {
    var k = x.r.lider || '';
    if (!por[k]) { por[k] = { k: k, nome: k ? stNomeLider_(k.split('@')[0]) : 'Sem liderança na NC', tot: 0, ok: 0, nao: 0, pend: 0, aberta: 0, just: 0, emails: [] }; ordem.push(k); }
    var o = por[k]; o.tot++; o[x.s]++;
    if (x.s === 'pend' && x.r.analise) o.anal = (o.anal || 0) + 1;   /* justificativa esperando a gestão aprovar */
    if (x.s === 'nao' || x.s === 'pend') [x.r.lider].concat(x.r.sups || []).forEach(function (e) { if (e && o.emails.indexOf(e) < 0) o.emails.push(e); });
  });
  return ordem.map(function (k) { return por[k]; }).sort(function (a, b) { return (b.nao + b.pend) - (a.nao + a.pend) || b.aberta - a.aberta || b.tot - a.tot || a.nome.localeCompare(b.nome); });
}
function fcLiderTxt_(l) {
  var p = [];
  if (l.pend) p.push(fcPl_(l.pend, 'não tratada', 'não tratadas') + (l.anal ? ' · ' + l.anal + ' em análise' : ''));
  if (l.nao) p.push(fcPl_(l.nao, 'não corrigida', 'não corrigidas'));
  return p.join(' · ');
}
/* NCs tratadas, como no portal: corrigidas ÷ (conferidas + não tratadas). Justificadas ficam fora. */
function fcTratadas_(res) { var b = res.ok + res.nao + res.pend; return b ? res.ok / b : null; }
/* NCs sem tratativa: (não corrigidas + não tratadas) ÷ (conferidas + não tratadas). Meta 0%. Justificadas ficam fora. */
function fcNaoTratadas_(res) { var b = res.ok + res.nao + res.pend; return b ? (res.nao + res.pend) / b : null; }

function fcTexto_(res) {
  var dm = res.data.slice(8, 10) + '/' + res.data.slice(5, 7), nt = fcNaoTratadas_(res);
  var t = ['📋 NC urgentes · fechamento do ' + res.turno.nome + ' · dia ' + dm + ' até ' + res.ate];
  t.push('No dia: ' + fcPl_(res.total, 'NC registrada', 'NCs registradas') + (res.antes ? ' + ' + res.antes + ' em aberto de dias anteriores' : '') +
    ' · ⚠️ sem tratativa ' + fcPct_(nt) + ' (meta 0%) · ✅ ' + res.ok + ' corrigida' + (res.ok === 1 ? '' : 's') + ' · ❌ ' + res.nao + ' não corrigida' + (res.nao === 1 ? '' : 's') +
    ' · ⏰ ' + fcPl_(res.pend, 'não tratada', 'não tratadas') + (res.just ? ' · ' + fcPl_(res.just, 'justificada') : '') + (res.aberta ? ' · ' + res.aberta + ' ainda no prazo' : ''));
  (res.porTurno || []).forEach(function (l) {
    t.push((l.estado === 'agora' ? '▶ ' : '• ') + l.nome + (FC_ESTADO[l.estado] ? ' (' + FC_ESTADO[l.estado] + ')' : '') + ': ' + fcPl_(l.nc, 'NC', 'NCs') +
      (l.nao ? ' · ' + l.nao + ' não corrigida' + (l.nao === 1 ? '' : 's') : '') + (l.pend ? ' · ' + fcPl_(l.pend, 'não tratada', 'não tratadas') : ''));
  });
  var pend = fcLideres_(res).filter(function (l) { return l.nao + l.pend; });
  if (pend.length) t.push('⚠️ Lideranças que não trataram: ' + pend.map(function (l) { return l.nome + ' (' + fcLiderTxt_(l) + ')'; }).join('; '));
  else if (res.total || res.antes) t.push('✅ Nenhuma liderança com NC sem tratativa.');
  return t.join('\n');
}

/* Desenha o fechamento de NCs num slide e devolve o PNG */
function fcImagem_(res, P) {
  P = P || slPagina_(FC_CFG.propSlides, 'Fechamento NC urgentes (gerado pelo portal)');
  var W = P.W, H = P.H, caixa = P.caixa, texto = P.texto, C = SlidesApp.ParagraphAlignment.CENTER, E = SlidesApp.ParagraphAlignment.END;
  var dm = res.data.slice(8, 10) + '/' + res.data.slice(5, 7) + '/' + res.data.slice(0, 4);
  caixa(0, 0, W, H, '#f2f4f9');
  caixa(0, 0, W, 62, '#3457d5');
  texto(24, 10, W - 48, 26, 'NC urgentes · Fechamento do ' + res.turno.nome, 20, '#FFFFFF', true);
  texto(24, 36, W - 48, 20, 'Dia ' + dm + ' · acumulado do dia até ' + res.ate + ' · turno ' + res.ini + ' às ' + res.fim, 11, '#FFFFFF');

  /* números do dia (os mesmos da página NC urgentes) */
  var nt = fcNaoTratadas_(res), base = res.ok + res.nao + res.pend, semTrat = res.nao + res.pend;
  var corTr = nt == null ? ['#1c2233', '#FFFFFF'] : nt > 0 ? ['#B3352A', '#F8E0DB'] : ['#2E7D4F', '#E3F1E7'];
  var kpis = [
    ['Registradas no dia', String(res.total), res.antes ? '+ ' + res.antes + ' em aberto de dias anteriores' : 'NCs aceitas na triagem', '#1c2233', '#FFFFFF'],
    ['Sem tratativa · meta 0%', fcPct_(nt), base ? semTrat + ' sem tratativa de ' + base + ' · ' + res.ok + ' corrigida' + (res.ok === 1 ? '' : 's') : 'nenhuma para avaliar', corTr[0], corTr[1]],
    ['Não corrigidas', String(res.nao), 'na conferência no local', res.nao ? '#B3352A' : '#2E7D4F', res.nao ? '#F8E0DB' : '#FFFFFF'],
    ['Não tratadas', String(res.pend), 'ninguém conferiu' + (res.just ? ' · ' + fcPl_(res.just, 'justificada') : '') + (res.aberta ? ' · ' + res.aberta + ' no prazo' : ''), res.pend ? '#C2571A' : '#2E7D4F', res.pend ? '#FCE6D8' : '#FFFFFF']];
  var kw = (W - 48 - 3 * 12) / 4;
  kpis.forEach(function (k, j) {
    var x = 24 + j * (kw + 12);
    caixa(x, 72, kw, 66, k[4], '#e0e5ee');
    texto(x, 70, kw, 34, k[1], 24, k[3], true, C);
    texto(x, 100, kw, 16, k[0], 10, '#4A443D', true, C);
    texto(x, 116, kw, 14, k[2], 7, '#5c6577', false, C);
  });

  /* faixa por turno */
  var pt = (res.porTurno || []).slice(0, 4), tw = pt.length ? (W - 48 - (pt.length - 1) * 8) / pt.length : 0;
  pt.forEach(function (l, j) {
    var x = 24 + j * (tw + 8), atual = l.estado === 'agora';
    caixa(x, 146, tw, 40, atual ? '#FCE6D8' : '#FFFFFF', atual ? '#3457d5' : '#e0e5ee');
    texto(x + 8, 146, tw - 16, 18, l.nome + (FC_ESTADO_CURTO[l.estado] ? ' · ' + FC_ESTADO_CURTO[l.estado] : ''), 9, atual ? '#C2571A' : '#1c2233', true);
    texto(x + 8, 164, tw - 16, 18, fcPl_(l.nc, 'NC', 'NCs') + (l.nao ? ' · ' + l.nao + ' ❌' : '') + (l.pend ? ' · ' + l.pend + ' ⏰' : '') + (l.ok ? ' · ' + l.ok + ' ✅' : ''), 9, '#5c6577');
  });

  /* duas colunas: NCs do dia (esquerda) e lideranças (direita) */
  var top = pt.length ? 196 : 150, aw = 250, nw = W - 48 - 12 - aw, ax = 24 + nw + 12, passo = 21, max = Math.max(3, Math.floor((H - 44 - (top + 28)) / passo));
  caixa(24, top, nw, H - 30 - top, '#FFFFFF', '#e0e5ee');
  caixa(ax, top, aw, H - 30 - top, '#FFFFFF', '#e0e5ee');
  if (!res.todas.length) {
    texto(36, top + 50, nw - 24, 40, 'Nenhuma NC urgente registrada no dia.', 14, '#2E7D4F', true, C);
  } else {
    var ST = { ok: ['Corrigida', '#2E7D4F', '#E3F1E7'], nao: ['Não corrigida', '#B3352A', '#F8E0DB'], pend: ['Não tratada', '#C2571A', '#FCE6D8'], aberta: ['No prazo', '#5c6577', '#EFEBE4'], just: ['Justificada', '#2F6690', '#E7EFF6'] };
    texto(36, top + 4, nw - 24, 22, res.itens.length ? 'NCs do dia' : 'NCs do dia · nenhuma pendente', 12, res.itens.length ? '#1c2233' : '#2E7D4F', true);
    res.todas.slice(0, max).forEach(function (x, j) {
      var r = x.r, y = top + 28 + j * passo, st = ST[x.s];
      P.etiqueta(36, y + 2, 78, 17, st[0], 8, st[1], st[2]);
      texto(116, y, 28, 20, r.turno || '', 9, '#5c6577', true);
      texto(142, y, 96, 20, fcNome_(stNomeLider_((r.lider || '').split('@')[0])), 9, '#1c2233', true);
      var onde = (r.local || r.setor || '') + (r.local || r.setor ? ' — ' : '') + String(r.desc || ''), suf = r.antes ? ' (desde ' + stQuando_(r.dh).slice(0, 5) + ')' : '', lim = Math.floor((nw - 226) / 5.2) - suf.length;
      texto(238, y, nw - 226, 20, (onde.length > lim ? onde.slice(0, Math.max(0, lim - 1)) + '…' : onde) + suf, 8, '#5c6577');
    });
    if (res.todas.length > max) texto(36, top + 28 + max * passo, nw - 24, 18, '+ ' + (res.todas.length - max) + ' outras no portal', 8, '#5c6577');
  }
  var L = fcLideres_(res), pend = L.filter(function (l) { return l.nao + l.pend; }), lp = 30, lmax = Math.max(2, Math.floor((H - 44 - (top + 28)) / lp));
  texto(ax + 12, top + 4, aw - 24, 22, pend.length ? 'Lideranças que não trataram' : 'Lideranças · tratativa', 12, pend.length ? '#B3352A' : '#1c2233', true);
  if (!L.length) texto(ax + 12, top + 50, aw - 24, 40, 'Nenhuma NC no dia.', 11, '#5c6577', false, C);
  L.slice(0, lmax).forEach(function (l, j) {
    var y = top + 28 + j * lp, ruim = l.nao + l.pend;
    caixa(ax + 12, y + 3, 4, 22, ruim ? '#B3352A' : l.ok ? '#2E7D4F' : '#C9C1B5');
    texto(ax + 20, y - 2, aw - 32, 18, fcNome_(l.nome), 9, ruim ? '#B3352A' : '#1c2233', true);
    texto(ax + 20, y + 11, aw - 32, 16, ruim ? fcLiderTxt_(l) + (l.ok ? ' · tratou ' + l.ok : '') : l.ok ? '✓ tratou ' + l.ok + ' de ' + l.tot : l.just && !l.aberta ? fcPl_(l.just, 'justificada') : fcPl_(l.aberta, 'NC ainda no prazo', 'NCs ainda no prazo'), 8, ruim ? '#B3352A' : l.ok ? '#2E7D4F' : '#5c6577');
  });
  if (L.length > lmax) texto(ax + 12, top + 28 + lmax * lp, aw - 24, 18, '+ ' + (L.length - lmax) + ' no portal', 8, '#5c6577');
  texto(24, H - 18, W - 48, 16, 'Portal da Qualidade · página NC urgentes · gerado às ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'HH:mm'), 8, '#5c6577', false, E);
  return P.png('fechamento.png');
}

/* Manda a imagem do fechamento; se alguma liderança não tratou, manda também um aviso com @ dela e do supervisor */
function fcEnviar_(res) {
  var pend = fcLideres_(res).filter(function (l) { return l.nao + l.pend; }), emails = [];
  pend.forEach(function (l) { l.emails.forEach(function (e) { if (emails.indexOf(e) < 0) emails.push(e); }); });
  var png;
  try { png = fcImagem_(res); }
  catch (e) {   /* sem imagem, manda o texto para o fechamento não se perder */
    console.warn('imagem do fechamento falhou: ' + e.message);
    stEnviar_(fcTexto_(res), emails);
    return;
  }
  stPost_({ tag: 'image', image_base64: { content: Utilities.base64Encode(png.getBytes()) } });
  if (FC_CFG.texto) stEnviar_(fcTexto_(res), emails);
  else if (FC_CFG.marcar && pend.length)
    stEnviar_('⚠️ NC urgentes sem tratativa · ' + res.turno.nome + '\n' + pend.map(function (l) { return '• ' + l.nome + ': ' + fcLiderTxt_(l); }).join('\n') + '\nFotos, detalhes e justificativa no portal, página NC urgentes.', emails);
}

/* rodapé das TOs: horário da última TO que chegou do WMS (não o horário em que o robô rodou) */
function fcTosAte_(res) {
  if (!res.ultTO) return 'sem TOs do WMS';
  return 'última TO do WMS: ' + (res.ultTO.slice(0, 10) === res.data ? '' : res.ultTO.slice(8, 10) + '/' + res.ultTO.slice(5, 7) + ' ') + res.ultTO.slice(11);
}

/* Última baixa do robô, pela aba _Bot desta planilha (o robô grava B4 = início da rodada em epoch e
 * B6 = "ok dd/MM HH:mm:ss - ..." quando a rodada termina). Devolve { ini, fim } em minutos, ou null. */
function fcRobo_(tz, agora) {
  var sh = SpreadsheetApp.getActive().getSheetByName('_Bot');
  if (!sh) return null;
  var v = sh.getRange('B4:B6').getDisplayValues(), ep = parseFloat(String(v[0][0]).replace(',', '.'));
  var ini = ep ? fcMin_(Utilities.formatDate(new Date(ep * 1000), tz, 'yyyy-MM-dd HH:mm')) : NaN;
  /* rodada só de verificação do login (sem baixar o painel de TO) não conta */
  var m = /verifica/i.test(v[2][0]) ? null : String(v[2][0]).match(/^ok\s+(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})/i), ano = new Date(agora * 6e4).getUTCFullYear();
  var fim = m ? Date.UTC(ano, m[2] - 1, +m[1], +m[3], +m[4]) / 6e4 : NaN;
  return { ini: ini, fim: fim };
}
/* O robô já terminou uma baixa que começou depois do horário do envio? */
function fcRoboPronto_(robo, enc) { return !!robo && robo.ini >= enc.fim && robo.fim >= robo.ini; }

/* Chamado pelo gatilho de 5 min: manda o fechamento de NCs de cada turno que passou do horário e ainda não foi enviado */
function fcVerificar_(D) {
  var props = PropertiesService.getScriptProperties(), tz = SpreadsheetApp.openById(AUD_CFG.baseId).getSpreadsheetTimeZone();
  var agora = fcMin_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm'));
  fcEncerrados_(agora).forEach(function (enc) {
    if (props.getProperty(enc.chave)) return;
    props.setProperty(enc.chave, '1');
    fcEnviar_(fcResumo_(D, enc));
  });
}

/* Rodar no editor */
function fcPrevia() {   /* gera a imagem do último fechamento de NCs e devolve o link, SEM mandar no grupo */
  var enc = ultimoEnvio_('fc_');
  if (!enc) return 'Nenhum turno encontrado na aba Turnos.';
  var P = slPagina_(FC_CFG.propSlides, 'Fechamento NC urgentes (gerado pelo portal)');
  fcImagem_(fcResumo_(stLeNCs_(), enc), P);
  var msg = 'Prévia do fechamento de NCs do ' + enc.turno.nome + ' (não foi enviada): ' + P.link;
  console.log(msg);   /* aparece no Registro de execução */
  return msg;
}
function fcTeste() {    /* manda agora o fechamento de NCs do último turno (não marca como enviado) */
  var enc = ultimoEnvio_('fc_');
  if (!enc) return 'Nenhum turno encontrado na aba Turnos.';
  var res = fcResumo_(stLeNCs_(), enc);
  fcEnviar_(res);
  return 'Fechamento do ' + enc.turno.nome + ' enviado: ' + res.total + ' NCs.';
}

/* =====================================================================
 * PRODUÇÃO DOS AUDITORES NO CHAT (imagem no fim de cada turno)
 * ---------------------------------------------------------------------
 * Às 15:00 (T1), 23:00 (T2) e 06:00 (T3) manda para o grupo uma imagem com a
 * produção dos auditores ACUMULADA DO DIA, com as mesmas regras do quadro
 * "Produção dos auditores" da página Auditoria de TOs do portal:
 *   Processo (auditorias de processo no app) · TO WMS (painel do WMS, a 1ª auditoria de cada TO)
 *   Whole TO (Outbound, app) · Total de TOs · erros achados (sem meta).
 * Dia = dia em que o turno começou (a madrugada do T3 conta no dia anterior).
 * Entram os auditores ativos dos turnos que já fecharam (mesmo com zero) e quem auditou no dia.
 * Antes de mandar, espera o robô do WMS baixar o painel de TO depois do horário (até 30 min).
 * Robô do Chat: webhook nas Propriedades do script com o nome CHAT_WEBHOOK_PRODUCAO.
 * Sem ele (ou se for o mesmo endereço do grupo das NCs), a produção NÃO é enviada:
 *   ela tem grupo próprio e nunca vai para o grupo das NCs.
 * Rodar no editor:
 *   prPrevia() → gera a imagem do último fechamento e devolve o link (NÃO manda)
 *   prTeste()  → manda agora a produção do último fechamento (não marca como enviada)
 * ===================================================================== */
var PR_CFG = { propriedade: 'CHAT_WEBHOOK_PRODUCAO', propSlides: 'PRODUCAO_SLIDES_ID', esperaRoboMax: 30, janelaHoras: 3,
  soComProducao: ['ANL-01'] };   /* auditores que só aparecem quando auditaram (não ficam vermelhos com zero) */

/* Endereço do grupo da produção. Devolve '' quando não está cadastrado
 * ou quando é o mesmo do grupo das NCs (a produção não pode ir para lá). */
function prWebhook_() {
  var props = PropertiesService.getScriptProperties();
  var u = (props.getProperty(PR_CFG.propriedade) || '').trim();
  var nc = (props.getProperty(ST_CFG.propriedade) || '').trim();
  return u && u !== nc ? u : '';
}

/* Última TO que chegou do WMS (End Time mais recente da aba Export_Aud), em minutos */
function prUltimaTO_() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Export_Aud');
  if (!sh || sh.getLastRow() < 2) return null;
  var cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); }), c = cab.indexOf('End Time');
  if (c < 0) return null;
  var tzP = SpreadsheetApp.getActive().getSpreadsheetTimeZone(), max = null;
  sh.getRange(2, c + 1, sh.getLastRow() - 1, 1).getValues().forEach(function (l) {
    var v = l[0], m = fcMin_(v instanceof Date ? Utilities.formatDate(v, tzP, 'yyyy-MM-dd HH:mm') : String(v || ''));
    if (!isNaN(m) && (max == null || m > max)) max = m;
  });
  return max;
}

/* Produção do dia por auditor (mesmos dados do portal: audDados) */
function prResumo_(enc) {
  var tz = SpreadsheetApp.openById(AUD_CFG.baseId).getSpreadsheetTimeZone();
  var ate = enc.ate || fcMin_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm'));
  if (isNaN(ate) || ate < enc.fim) ate = enc.fim;
  var diaOp = fcDiaOp_(enc), A = JSON.parse(audDados(true)), APP = A.auditores || [], wms = A.wms || { linhas: [], auditores: [] };
  var AU = wms.auditores || [], WL = (A.wto || {}).linhas || [], appPorId = {};
  APP.forEach(function (a) { if (a.id) appPorId[a.id] = a; });
  /* situação de cada turno no dia */
  var est = {}, ordemT = [];
  fcTurnos_(true).forEach(function (t) {
    var j = fcJanela_(t, diaOp);
    est[t.id] = t.id === enc.turno.id ? 'agora' : j.fim <= ate ? 'fechou' : j.ini <= ate ? 'andamento' : 'depois';
    ordemT.push(t.id);
  });
  var por = {}, lista = [];
  var pega = function (k, nome, turno) {
    if (!por[k]) { por[k] = { k: k, nome: nome || 'Sem auditor', turno: turno || '', proc: 0, wms: 0, wmsErr: 0, pac: 0, err: 0, wto: 0, wErr: 0 }; lista.push(por[k]); }
    return por[k];
  };
  APP.forEach(function (a) {
    if (!a.id || a.teste || a.ativo === false || PR_CFG.soComProducao.indexOf(a.id) >= 0) return;
    if (est[a.turno] === 'agora' || est[a.turno] === 'fechou') pega('a:' + a.id, a.nome, a.turno);
  });
  (A.aud || []).forEach(function (r) {
    if (r[1] !== diaOp) return;
    var a = APP[r[3]] || {};
    if (!a.id || a.teste) return;
    pega('a:' + a.id, a.nome, a.turno || r[4]).proc++;
  });
  (wms.linhas || []).forEach(function (r) {
    if (r[0] !== diaOp) return;
    var a = AU[r[13]] || {}, ap = a.idApp ? appPorId[a.idApp] : null;
    var o = ap ? pega('a:' + ap.id, ap.nome, ap.turno || a.turno) : pega('s:' + (a.ops || audNorm(a.nome)), a.nome, a.turno);
    var e = (r[5] || 0) + (r[6] || 0) + (r[7] || 0) + (r[8] || 0);
    o.wms++; o.pac += r[3] || 0; o.err += e; if (e) o.wmsErr++;
  });
  WL.forEach(function (r) {
    if (r[0] !== diaOp) return;
    var a = APP[r[2]] || {}, o = a.id ? pega('a:' + a.id, a.nome, a.turno || r[3]) : pega('a:', 'Sem auditor', r[3]);
    o.wto++; if (r[7] > 0) o.wErr++;
  });
  var ix = function (o) { var i = ordemT.indexOf(o.turno); return i < 0 ? 99 : i; }, pri = function (o) { return o.turno === enc.turno.id ? 0 : 1; };
  lista = lista.filter(function (o) { return FC_CFG.ocultar.indexOf(o.turno) < 0; });   /* sem o Turno 4 */
  lista.forEach(function (o) { o.total = o.wms + o.wto; o.estado = est[o.turno] || ''; o.taxa = o.pac ? o.err / o.pac : null; });
  lista.sort(function (a, b) { return pri(a) - pri(b) || ix(a) - ix(b) || b.total - a.total || b.proc - a.proc || a.nome.localeCompare(b.nome); });
  var tot = { proc: 0, wms: 0, wmsErr: 0, pac: 0, err: 0, wto: 0, wErr: 0 };
  lista.forEach(function (o) { Object.keys(tot).forEach(function (c) { tot[c] += o[c]; }); });
  tot.total = tot.wms + tot.wto; tot.taxa = tot.pac ? tot.err / tot.pac : null;
  var ult = prUltimaTO_(), avisos = [];
  if (ult == null || ate - ult > FC_CFG.toSemDadosH * 60) avisos.push('Painel de TO sem dados' + (ult != null ? ' desde ' + fcDmHm_(ult) : '') + ': as TOs não estão chegando do WMS (confira o robô).');
  if (A.wto && A.wto.erro) avisos.push('Whole TO: ' + A.wto.erro + '.');
  return { turno: enc.turno, data: diaOp, ini: fcTxt_(enc.ini).slice(11), fim: fcTxt_(enc.fim).slice(11), ate: fcTxt_(ate).slice(11),
    lista: lista, tot: tot, ultTO: ult != null ? fcTxt_(ult) : '', avisos: avisos };
}

function prFechado_(o) { return o.estado === 'agora' || o.estado === 'fechou'; }

/* Texto (vai só se a imagem falhar) */
function prTexto_(res) {
  var dm = res.data.slice(8, 10) + '/' + res.data.slice(5, 7), T = res.tot;
  var t = ['👥 Produção dos auditores · fechamento do ' + res.turno.nome + ' · dia ' + dm + ' até ' + res.ate,
    'No dia: ' + T.total + ' TOs (' + T.wms + ' no WMS + ' + T.wto + ' Whole TO) · ' + T.proc + ' auditorias de processo'];
  res.lista.forEach(function (o) {
    t.push('• ' + fcNome_(o.nome) + (o.turno ? ' ' + o.turno : '') + ': ' + fcPl_(o.total, 'TO') + ' (WMS ' + o.wms + ' · Whole TO ' + o.wto + ') · ' + o.proc + ' de processo' +
      (o.wms ? ' · erro no WMS ' + fcPct_(o.taxa, 2) : '') + (o.wErr ? ' · ' + o.wErr + ' Whole TO com erro' : '') + (prFechado_(o) ? '' : ' · turno em curso'));
  });
  res.avisos.forEach(function (a) { t.push('⚠️ ' + a); });
  return t.join('\n');
}

/* Desenha a produção num slide e devolve o PNG */
function prImagem_(res, P) {
  P = P || slPagina_(PR_CFG.propSlides, 'Produção dos auditores (gerado pelo portal)');
  var W = P.W, H = P.H, caixa = P.caixa, texto = P.texto, C = SlidesApp.ParagraphAlignment.CENTER, E = SlidesApp.ParagraphAlignment.END;
  var dm = res.data.slice(8, 10) + '/' + res.data.slice(5, 7) + '/' + res.data.slice(0, 4), T = res.tot;
  caixa(0, 0, W, H, '#f2f4f9');
  caixa(0, 0, W, 62, '#3457d5');
  texto(24, 10, W - 48, 26, 'Produção dos auditores · Fechamento do ' + res.turno.nome, 20, '#FFFFFF', true);
  texto(24, 36, W - 48, 20, 'Dia ' + dm + ' · acumulado do dia até ' + res.ate + ' · ' + fcTosAte_(res), 11, '#FFFFFF');

  /* números do dia */
  var corTaxa = T.err ? '#B3352A' : '#5c6577';
  var kpis = [
    ['TOs auditadas no dia', T.total, 'WMS + Whole TO', '#5c6577'],
    ['TO no WMS', T.wms, T.pac ? fcPct_(T.taxa, 2) + ' de erro nos pacotes' : 'nenhuma TO no dia', corTaxa],
    ['Whole TO (Outbound)', T.wto, T.wto ? (T.wErr ? fcPl_(T.wErr, 'com erro', 'com erro') : 'nenhuma com erro') : 'nenhuma no dia', T.wErr ? '#B3352A' : '#5c6577'],
    ['Auditorias de processo', T.proc, 'checklists no app', '#5c6577']];
  var kw = (W - 48 - 3 * 12) / 4;
  kpis.forEach(function (k, j) {
    var x = 24 + j * (kw + 12);
    caixa(x, 72, kw, 62, '#FFFFFF', '#e0e5ee');
    texto(x, 68, kw, 34, String(k[1]), 24, '#1c2233', true, C);
    texto(x, 98, kw, 16, k[0], 10, '#4A443D', true, C);
    texto(x, 113, kw, 14, k[2], 7, k[3], false, C);
  });

  /* tabela por auditor */
  var top = 142, bot = H - 30, x0 = 36;
  caixa(24, top, W - 48, bot - top, '#FFFFFF', '#e0e5ee');
  var cols = [['Auditor', 150, 0], ['Turno', 46, 1], ['Processo', 66, 1], ['TO WMS', 66, 1], ['Whole TO', 66, 1], ['Total TO', 66, 1], ['Erro no WMS', 90, 1], ['Erro Whole TO', 98, 1]];
  var xs = [], acc = x0;
  cols.forEach(function (c) { xs.push(acc); acc += c[1]; });
  cols.forEach(function (c, i) { texto(xs[i], top + 6, c[1], 18, c[0], 8, '#5c6577', true, c[2] ? C : null); });
  caixa(30, top + 26, W - 60, 0.8, '#e0e5ee');
  var cab = top + 30, n = res.lista.length + 1, passo = Math.min(24, Math.max(16, Math.floor((bot - cab - 6) / n)));
  var cabe = Math.max(1, Math.floor((bot - cab - 6) / passo) - 1), lin = res.lista.slice(0, cabe), fs = passo >= 20 ? 10 : 8;
  var cel = function (i, y, txt, cor, negrito) { texto(xs[i], y, cols[i][1], passo, txt, fs, cor || '#1c2233', negrito, cols[i][2] ? C : null, true); };
  var chip = function (i, y, txt, bg, cor) { var w = Math.min(cols[i][1] - 16, 56); P.etiqueta(xs[i] + (cols[i][1] - w) / 2, y + 3, w, passo - 6, txt, fs - 1, cor, bg); };
  if (!lin.length) texto(36, cab + 30, W - 72, 30, 'Nenhum auditor com produção ou turno fechado no dia.', 12, '#5c6577', false, C);
  lin.forEach(function (o, j) {
    var y = cab + j * passo, fechado = prFechado_(o), zero = fechado && !o.total && !o.proc;
    if (o.estado === 'agora') caixa(30, y + 1, W - 60, passo - 2, '#FFF4EC');
    cel(0, y, fcNome_(o.nome), zero ? '#B3352A' : '#1c2233', true);
    cel(1, y, o.turno || '–', '#5c6577');
    cel(2, y, o.proc, o.proc ? '#1c2233' : '#9A9187');
    cel(3, y, o.wms, o.wms ? '#1c2233' : '#9A9187');
    cel(4, y, o.wto, o.wto ? '#1c2233' : '#9A9187');
    cel(5, y, o.total, zero ? '#B3352A' : '#1c2233', true);
    cel(6, y, o.wms ? fcPct_(o.taxa, 2) : '–', o.err ? '#B3352A' : o.wms ? '#1c2233' : '#9A9187', !!o.err);
    if (o.wErr) chip(7, y, o.wErr, '#F8E0DB', '#B3352A'); else cel(7, y, o.wto ? '0' : '–', '#9A9187');
  });
  var yt = cab + lin.length * passo;
  caixa(30, yt + 1, W - 60, 0.8, '#e0e5ee');
  cel(0, yt + 2, res.lista.length > lin.length ? 'Total (+ ' + (res.lista.length - lin.length) + ' no portal)' : 'Total', '#1c2233', true);
  [[2, T.proc], [3, T.wms], [4, T.wto], [5, T.total]].forEach(function (c) { cel(c[0], yt + 2, c[1], '#1c2233', true); });
  cel(6, yt + 2, T.wms ? fcPct_(T.taxa, 2) : '–', T.err ? '#B3352A' : '#1c2233', true);
  cel(7, yt + 2, T.wErr, T.wErr ? '#B3352A' : '#1c2233', true);
  if (res.avisos.length) texto(24, H - 30, W - 300, 14, '⚠ ' + res.avisos.join(' '), 7, '#B3352A', true);
  texto(24, H - 18, W - 48, 16, 'TO WMS: 1ª auditoria de cada TO no painel do WMS · Whole TO: app · Portal da Qualidade · gerado às ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'HH:mm'), 8, '#5c6577', false, E);
  return P.png('producao.png');
}

function prEnviar_(res) {
  var url = prWebhook_(), png;
  /* sem grupo próprio, não manda (para não cair no grupo das NCs) */
  if (!url) throw new Error('cadastre o webhook do grupo da produção em Propriedades do script, com o nome ' + PR_CFG.propriedade + ' (diferente do grupo das NCs)');
  try { png = prImagem_(res); }
  catch (e) {   /* sem imagem, manda o texto para a produção não se perder */
    console.warn('imagem da produção falhou: ' + e.message);
    stPost_({ tag: 'text', text: { content: prTexto_(res) } }, url);
    return;
  }
  stPost_({ tag: 'image', image_base64: { content: Utilities.base64Encode(png.getBytes()) } }, url);
}

/* Chamado pelo gatilho de 5 min (stVerificarNCs): manda a produção de cada turno que passou do horário */
function prVerificar_() {
  var props = PropertiesService.getScriptProperties(), tz = SpreadsheetApp.openById(AUD_CFG.baseId).getSpreadsheetTimeZone();
  var agora = fcMin_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm')), robo = null;
  try { robo = fcRobo_(tz, agora); } catch (e) { console.warn('aba _Bot: ' + e.message); }
  /* sem grupo próprio da produção: não manda e não marca como enviada (sai quando for cadastrado, dentro da janela) */
  if (!prWebhook_()) { console.warn('produção não enviada: falta ' + PR_CFG.propriedade + ' (grupo separado do das NCs)'); return; }
  envioTurnos_(agora, 'pr_', PR_CFG.janelaHoras).forEach(function (enc) {
    if (props.getProperty(enc.chave)) return;
    var pronto = fcRoboPronto_(robo, enc);
    if (!pronto && agora - enc.fim < PR_CFG.esperaRoboMax) return;
    props.setProperty(enc.chave, '1');
    var res = prResumo_(enc);
    if (!pronto && !res.avisos.length) res.avisos.push('O robô do WMS não baixou o painel de TO depois das ' + fcTxt_(enc.fim).slice(11) + ': as TOs podem estar incompletas.');
    prEnviar_(res);
  });
}

/* Rodar no editor */
function prPrevia() {   /* gera a imagem da produção do último fechamento e devolve o link, SEM mandar no grupo */
  var enc = ultimoEnvio_('pr_');
  if (!enc) return 'Nenhum turno encontrado na aba Turnos.';
  var P = slPagina_(PR_CFG.propSlides, 'Produção dos auditores (gerado pelo portal)');
  prImagem_(prResumo_(enc), P);
  var msg = 'Prévia da produção do ' + enc.turno.nome + ' (não foi enviada): ' + P.link;
  console.log(msg);   /* aparece no Registro de execução */
  return msg;
}
function prTeste() {    /* manda agora a produção do último fechamento (não marca como enviada) */
  var enc = ultimoEnvio_('pr_');
  if (!enc) return 'Nenhum turno encontrado na aba Turnos.';
  var res = prResumo_(enc);
  prEnviar_(res);
  return 'Produção do ' + enc.turno.nome + ' enviada: ' + res.tot.total + ' TOs de ' + res.lista.length + ' auditores.';
}

function audLinksFotos(forcar) {
  var cache = CacheService.getScriptCache();
  if (!forcar) { var c = audCacheLe_(cache, 'audl_'); if (c) return c; }
  var mapa = {};
  AUD_CFG.pastasFotos.forEach(function (nomePasta) {
    var ps = DriveApp.getFoldersByName(nomePasta);
    while (ps.hasNext()) {
      var fs = ps.next().getFiles();
      while (fs.hasNext()) { var f = fs.next(); mapa[f.getName()] = f.getId(); }
    }
  });
  var j = JSON.stringify(mapa);
  audCacheGrava_(cache, j, 'audl_', 1800);
  return j;
}

/* Guardado compactado (gzip): cabe bem mais que o texto puro e não estoura o limite de 100 KB por pedaço. */
function audCacheGrava_(cache, j, pre, seg) {
  try { cacheGravaZip_((pre || 'aud3_') + 'z', j, seg || AUD_CFG.cacheSeg); } catch (e) { console.warn('cache ' + pre + ': ' + e.message); }
}
function audCacheLe_(cache, pre) {
  try { return cacheLeZip_((pre || 'aud3_') + 'z'); } catch (e) { return null; }
}

/* ---------- Núcleo (não lê planilha; testável fora do Apps Script) ---------- */
function audTxt(v) { return v == null ? '' : String(v).trim(); }
function audNorm(s) { return String(s || '').normalize('NFD').replace(ACENTOS_, '').toUpperCase().replace(/\s+/g, ' ').trim(); }
function audNum(v) {
  if (v == null || v === '') return 0;
  var n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return isNaN(n) ? 0 : n;
}
function audPad(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
function audDia(v) {
  var s = audTxt(v), m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? m[3] + '-' + audPad(m[2]) + '-' + audPad(m[1]) : '';
}
function audHora(v) { var m = audTxt(v).match(/(\d{1,2}):(\d{2})/); return m ? audPad(m[1]) + ':' + m[2] : ''; }
/* Turnos que viram o dia (aba Turnos, Vira_dia = Sim): o que é feito de madrugada conta no dia em que o turno
 * começou. Ex.: T3 das 21:00 de 03/12 às 05:55 de 04/12 → tudo conta em 03/12. Antes desse horário = dia anterior. */
var VIRA_DIA = { T3: '12:00', T4: '12:00' };
function diaTurno_(dia, hora, turno) {
  var t = String(turno || '').toUpperCase().replace(/\s+/g, '').replace(/^TURNO/, 'T');
  if (!dia || !hora || !VIRA_DIA[t] || hora >= VIRA_DIA[t]) return dia;
  var d = new Date(dia + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
function audObjs(tab) {
  if (!tab || !tab.length || !tab[0].length) return [];
  var h = tab[0].map(audTxt);
  return tab.slice(1).map(function (l) { var o = {}; h.forEach(function (k, i) { if (k) o[k] = l[i]; }); return o; });
}

/* audCompacta — junta as abas e devolve listas compactas.
 *   aud:  [id, dia, hora, índiceAuditor, turno, área, setor, tipo(0 checklist, 1 bipe), índiceLíder]
 *   resp: [índiceAuditoria, índiceItem, resultado(0 pend, 1 conf, 2 NC, 3 N/A)] e, se NC:
 *         casos, temFoto, observação, local, [fotos], [TOs], destino, ID_Resposta
 *   bipe: [índiceAuditoria, desvio, pacotesObservados, pacotesCorretos]
 *   lideres: ['', 'ana.modelo', ...]  (índice 0 = sem líder identificado)
 * Líder da auditoria: Email_Lider da auditoria; sem ele, o líder do colaborador
 * auditado (pelo nome, no cadastro Colaboradores da mesma base). */
/* Líder por etapa: na auditoria do setor da chave, as perguntas da etapa que casa com o padrão
 * contam para o líder do setor indicado na aba Lider_Setor (mesmo turno), e não para o líder da auditoria.
 * Ex.: Inbound é auditado como um setor só, mas FM e Buffer tem líder próprio (a Ana; Line Haul é do Bruno). */
var LIDER_POR_ETAPA = { INB: [{ etapa: /FM|Buffer/i, setor: 'FM' }] };

function audCompacta(T, hoje) {
  var C = AUD_CFG, areaNome = {}, setorRow = {}, indNome = {}, teste = {};
  audObjs(T.areas).forEach(function (a) { if (audTxt(a.ID_Area)) areaNome[audTxt(a.ID_Area)] = audTxt(a.Area); });
  audObjs(T.setores).forEach(function (s) { if (audTxt(s.ID_Setor)) setorRow[audTxt(s.ID_Setor)] = s; });
  audObjs(T.indicadores).forEach(function (i) { if (audTxt(i.ID_Indicador)) indNome[audTxt(i.ID_Indicador)] = audTxt(i.Indicador); });
  C.auditoresTeste.forEach(function (t) { teste[t] = 1; });
  var roster = audRoster_(T.colaboradores).porNome;

  var setorCons = function (idSetor, idArea) {
    var s = setorRow[idSetor];
    if (s && audTxt(s.Turnos)) return audTxt(s.Setor);
    var sa = setorRow[s ? audTxt(s.ID_Area) : idArea];
    return sa ? audTxt(sa.Setor) : (areaNome[idArea] || '');
  };

  var lideres = [''], lidIdx = { '': 0 };
  var addLider = function (k) { k = liderChave_(k); if (lidIdx[k] == null) { lidIdx[k] = lideres.length; lideres.push(k); } return lidIdx[k]; };
  var liderDoNome = function (nome) { var r = roster[audNorm(nome)]; return r && r.lider ? r.lider : ''; };

  var auditores = [], audIdx = {};
  var addAuditor = function (id, nome, turno, ativo) {
    if (audIdx[id] != null) return audIdx[id];
    audIdx[id] = auditores.length;
    auditores.push({ id: id, nome: nome || id || 'Sem auditor', turno: turno || '', ativo: ativo !== false, teste: !!teste[id] });
    return audIdx[id];
  };
  addAuditor('', 'Sem auditor', '', true);
  audObjs(T.auditores).forEach(function (a) {
    var id = audTxt(a.ID_Auditor);
    if (id) addAuditor(id, audTxt(a.Nome), audTxt(a.ID_Turno), !/^n/i.test(audTxt(a.Ativo)));
  });

  var itens = [], itemIdx = {};
  audObjs(T.checklist).forEach(function (c) {
    var id = audTxt(c.ID_Item);
    if (!id || itemIdx[id] != null) return;
    itemIdx[id] = itens.length;
    var ind = audTxt(c.Indicador_Principal), extra = /-99$/.test(id);
    /* peso da pergunta na nota da área: coluna Gravidade do Checklist (Crítico 3, Maior 2, Menor ou vazio 1) */
    var gv = audTxt(c.Gravidade).toLowerCase(), peso = /cr[ií]t/.test(gv) ? 3 : /maior/.test(gv) ? 2 : 1;
    itens.push({ id: id, ind: ind, indNome: indNome[ind] || ind || 'Sem indicador', etapa: audTxt(c.Etapa), peso: peso,
      pergunta: audTxt(c.Pergunta_Curta) || audTxt(c.Item_Padrao) || id,
      erro: extra ? 'Desvio não listado' : (audTxt(c.Item_Padrao) || audTxt(c.Pergunta_Curta) || id), extra: extra });
  });
  var itemDe = function (id) {
    if (itemIdx[id] == null) { itemIdx[id] = itens.length; itens.push({ id: id, ind: '', indNome: 'Sem indicador', etapa: '', pergunta: id, erro: id, extra: /-99$/.test(id) }); }
    return itemIdx[id];
  };

  var lidSetor = {};
  audObjs(T.liderSetor || []).forEach(function (l) { var e = audTxt(l.Email_Lider); if (e.indexOf('@') > 0) lidSetor[audTxt(l.ID_Setor) + '|' + audTxt(l.ID_Turno)] = e; });

  var aud = [], aIdx = {}, foraTeste = 0, audSetorId = [];
  audObjs(T.auditorias).forEach(function (r) {
    var id = audTxt(r.ID_Auditoria), dia = diaTurno_(audDia(r.Data_Hora), audHora(r.Data_Hora), r.ID_Turno);
    if (!id || !dia || dia < C.inicio) return;
    var idAud = audTxt(r.ID_Auditor);
    if (teste[idAud]) { foraTeste++; return; }
    var idArea = audTxt(r.ID_Area);
    var lid = audTxt(r.Email_Lider) || liderDoNome(r.Colaborador);
    aIdx[id] = aud.length;
    audSetorId.push(audTxt(r.ID_Setor));
    aud.push([id, dia, audHora(r.Data_Hora), addAuditor(idAud, idAud, '', true), audTxt(r.ID_Turno),
      areaNome[idArea] || idArea || 'Sem área', setorCons(audTxt(r.ID_Setor), idArea) || 'Sem setor',
      /bipe/i.test(audTxt(r.Tipo_Auditoria)) ? 1 : 0, lid ? addLider(lid) : 0]);
  });

  var tos = {};
  audObjs(T.ocorrencias).forEach(function (o) { var k = audTxt(o.ID_Resposta); if (k && audTxt(o.TO)) (tos[k] = tos[k] || []).push(audTxt(o.TO)); });

  var resp = [], rl = [];
  audObjs(T.respostas).forEach(function (r) {
    var a = aIdx[audTxt(r.ID_Auditoria)];
    if (a == null) return;
    /* resposta com colaborador auditado e auditoria ainda sem líder: usa o líder dele */
    if (!aud[a][8] && r.Colaborador) { var l = liderDoNome(r.Colaborador); if (l) aud[a][8] = addLider(l); }
    var res = audTxt(r.Resultado), code = /^n[aã]o\s*conforme/i.test(res) ? 2 : /^conforme/i.test(res) ? 1 : /n[aã]o se aplica|n[aã]o auditad/i.test(res) ? 3 : 0;   /* "Não auditado" fica fora da nota, como o antigo "Não se aplica" */
    var fotos = [audTxt(r.Foto_Evidencia)];   /* até 10 fotos por não conformidade */
    for (var nf = 2; nf <= 10; nf++) fotos.push(audTxt(r['Foto_Evidencia_' + nf]));
    fotos = fotos.filter(Boolean);
    var lt = tos[audTxt(r.ID_Resposta)] || [];
    var casos = Math.max(audNum(r.Qtd_Casos), lt.length);
    resp.push(code === 2
      ? [a, itemDe(audTxt(r.ID_Item)), 2, casos, fotos.length ? 1 : 0, audTxt(r.Observacao).slice(0, 300),
         audTxt(r.ID_Local) || (audTxt(r.Num_Doca) ? 'Doca ' + audTxt(r.Num_Doca) : ''), fotos, lt.slice(0, 20), audTxt(r.ID_Destino), audTxt(r.ID_Resposta)]
      : [a, itemDe(audTxt(r.ID_Item)), code]);
    /* líder da etapa (ver LIDER_POR_ETAPA): guarda [índice da resposta, índice do líder] */
    var regras = LIDER_POR_ETAPA[audSetorId[a]];
    if (regras) {
      var it = itens[resp[resp.length - 1][1]];
      regras.some(function (g) {
        if (!g.etapa.test(it.etapa || '')) return false;
        var e = lidSetor[g.setor + '|' + aud[a][4]];
        if (e) { var li = addLider(e); if (li !== aud[a][8]) rl.push([resp.length - 1, li]); }
        return true;
      });
    }
  });

  var bipe = [];
  audObjs(T.bipe).forEach(function (b) {
    var a = aIdx[audTxt(b.ID_Auditoria)];
    if (a == null) return;
    if (!aud[a][8] && b.Colaborador) { var l = liderDoNome(b.Colaborador); if (l) aud[a][8] = addLider(l); }
    bipe.push([a, audTxt(b.Desvio) || audTxt(b.ID_Desvio) || 'Sem desvio', audNum(b.Pacotes_Observados), audNum(b.Pacotes_Corretos)]);
  });

  return { v: 3, hoje: hoje, inicio: C.inicio, appName: C.appName, appId: C.appId, foraTeste: foraTeste, testes: C.auditoresTeste,
    auditores: auditores, itens: itens, aud: aud, resp: resp, rl: rl, bipe: bipe, lideres: lideres };
}
