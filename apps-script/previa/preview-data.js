/* DADOS INVENTADOS da prévia do portal.
 * Nada aqui veio de uma operação real: pessoas, códigos, destinos, volumes e percentuais são sorteados.
 * O sorteio usa sempre a mesma semente e as datas são contadas a partir de hoje, então a prévia nunca fica velha. */
(function () {
  /* ---------- utilidades ---------- */
  var dd = function (d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  var hoje = dd(new Date());
  var add = function (s, n) { return new Date(Date.parse(s + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10); };
  var ontem = add(hoje, -1), inicio = add(hoje, -45);
  var domingo = function (s) { return new Date(s + "T12:00:00Z").getUTCDay() === 0; };
  var semente = 20;
  var rnd = function () { semente = (semente * 16807) % 2147483647; return semente / 2147483647; };
  var int = function (a, b) { return a + Math.floor(rnd() * (b - a + 1)); };
  var um = function (L) { return L[Math.floor(rnd() * L.length)]; };
  var hora = function (turno) { var h = { T1: int(6, 13), T2: int(14, 21), T3: um([22, 23, 0, 1, 2, 3, 4]) }[turno]; return String(h).padStart(2, "0") + ":" + String(int(0, 59)).padStart(2, "0"); };
  var r2 = function (v) { return Math.round(v * 100) / 100; };

  /* ---------- pessoas inventadas ---------- */
  var P1 = ["Alba", "Benício", "Cora", "Dário", "Elza", "Fausto", "Gilda", "Heitor", "Iara", "Jonas", "Kaique", "Lívia", "Moacir", "Nádia", "Otávio", "Pilar", "Quirino", "Rosana", "Sílvio", "Tainá", "Ulisses", "Valéria", "Wilson", "Yasmin", "Zeca"];
  var P2 = ["Figueira", "Jatobá", "Ipê", "Cerejeira", "Peroba", "Aroeira", "Imbuia", "Cedro"];
  var LIDER = { "Esteiras": { T1: "ana.modelo", T2: "bruno.modelo", T3: "carla.modelo" }, "Termoplástica": { T1: "ana.modelo", T2: "diego.modelo", T3: "carla.modelo" },
    "Inbound": { T1: "elisa.modelo", T2: "fabio.modelo", T3: "gina.modelo" }, "Outbound": { T1: "hugo.modelo", T2: "ivone.modelo", T3: "joel.modelo" } };
  var PROC = { "Esteiras": "Processamento", "Termoplástica": "Processamento", "Inbound": "Recebimento", "Outbound": "Expedição" };
  var colab = [];
  for (var i = 0; i < 160; i++) {
    var st0 = ["Esteiras", "Esteiras", "Termoplástica", "Inbound", "Outbound"][i % 5], tu0 = "T" + (1 + Math.floor(i / 5) % 3);
    colab.push({ cod: "OPS" + (100001 + i), nome: P1[i % 25] + " " + P2[Math.floor(i / 25) + (i % 2)], setor: st0, turno: tu0, lider: LIDER[st0][tu0], adm: add(hoje, -int(20, 400)), proc: PROC[st0] });
  }

  /* ---------- catálogo de treinamentos e turmas ---------- */
  var tr = function (id, tema, tipo, processo, indicador, validade) { return { id: id, tema: tema, tipo: tipo, modalidade: "Teórico", processo: processo, indicador: indicador, origem: "Material existente", link: "", avaliacao: "Sem nota", carga: null, validade: validade || null, validacao: "Aprovado" }; };
  var cat = [tr("TR001", "Integração operacional", "Integração", "Geral", "Mis-scanning"), tr("TR003", "Misscan", "Reação a desvio", "Geral", "Mis-scanning"),
    tr("TR004", "5S na operação", "Reação a desvio", "Geral", "Losses"), tr("TR006", "Recebimento: descarga e buffer", "Reciclagem", "Recebimento", "Mis-scanning", 180),
    tr("TR013", "Processamento: indução e separação", "Reciclagem", "Processamento", "Produtividade", 180), tr("TR014", "Produção de unitizadores", "Reciclagem", "Processamento", "Mis-scanning", 180),
    tr("TR015", "Organização da esteira", "Reciclagem", "Processamento", "OPR", 180), tr("TR017", "Operação da termoplástica", "Reciclagem", "Processamento", "", 180),
    tr("TR018", "Expedição: conferência e carregamento", "Reciclagem", "Expedição", "Mis-scanning", 180), tr("TR019", "FIFO na expedição", "Reciclagem", "Expedição", "FIFO Broken", 180),
    tr("TR020", "Direcionamento de carga", "Reciclagem", "Expedição", "Mis-routing", 180), tr("TR031", "Tratativa de avarias", "Reciclagem", "Tratativas", "Losses", 180)];
  var ses = [], nS = 1;
  var turma = function (id, data, h, tu, setor, status, n, extra) {
    var grupo = n ? colab.filter(function (c) { return (tu === "Geral" || c.turno === tu) && (setor === "Geral" || c.proc === setor); }).slice(int(0, 3)).slice(0, n) : [];
    ses.push(Object.assign({ id: "S" + String(nS++).padStart(4, "0"), tr: id, data: data, hora: h, fim: h.slice(0, 3) + "40", min: 40, local: um(["Sala de treinamentos", "Arquibancada", "Operação"]), instrutor: um(["Instrutora A", "Instrutor B"]),
      setor: setor, turno: tu, vagas: 20, status: status, prazo: add(data, int(-1, 4)), exemplo: false, presentes: grupo.length, codigos: grupo.map(function (c) { return c.cod; }), convite: true }, extra || {}));
  };
  var HT = { T1: "09:00", T2: "15:00", T3: "23:00" }, passo = 0;
  for (var d0 = add(hoje, -120); d0 < hoje; d0 = add(d0, 3)) {
    if (domingo(d0)) continue; passo++;
    var c0 = cat[passo % cat.length], tuA = "T" + (1 + passo % 3), setA = c0.processo === "Geral" ? um(["Recebimento", "Processamento", "Expedição"]) : c0.processo === "Tratativas" ? "Geral" : c0.processo;
    turma(passo % 4 === 0 ? "TR003" : c0.id, d0, HT[tuA], tuA, setA, passo % 17 === 0 ? "Cancelado" : "Realizado", passo % 17 === 0 ? 0 : int(7, 16));
  }
  turma("TR003", add(hoje, 1), "15:00", "T2", "Expedição", "Agendado", 0); turma("TR015", add(hoje, 2), "09:00", "T1", "Processamento", "Agendado", 0);
  turma("TR006", add(hoje, 5), "23:00", "T3", "Recebimento", "Agendado", 0);
  turma("TR018", add(hoje, 3), "09:00", "T1", "Expedição", "Aguardando aprovação", 0, { por: "hugo.modelo", convite: false });
  var importados = colab.filter(function (c, k) { return k % 3; }).map(function (c, k) { return { cod: c.cod, data: add(hoje, -int(20, 200)), tr: k % 4 ? "TR001" : "TR003", tema: "", instrutor: um(["Instrutora A", "Instrutor B"]), turno: c.turno }; });
  var dados = { catalogo: cat, sessoes: ses, importados: importados, pratica: [], colaboradores: colab,
    metas: [["Turmas no prazo", 1, false], ["Cancelamento de turmas", .1, true], ["Cobertura do onboarding", 1, false]].map(function (m) { return { indicador: m[0], setor: "Geral", meta: m[1], menor: m[2], unidade: "%", ini: "", fim: "" }; }),
    hoje: hoje, lidoEm: "14:20", config: { setores: ["Recebimento", "Processamento", "Expedição", "Tratativas", "Pátio", "Geral"], turnos: ["T1", "T2", "T3", "Geral"],
      locais: ["Sala de treinamentos", "Arquibancada", "Operação"], instrutores: ["Instrutora A", "Instrutor B"], tipos: ["Integração", "Reciclagem", "Reação a desvio", "LUP", "Nova Implementação"], funcoes: ["Recebimento", "Esteira/Termoplástica", "Expedição", "Tratativa"] } };

  /* ---------- Mis-scan: taxa por dia e turno, com queda ao longo do tempo ---------- */
  var ms = [], of = [], dir = colab.filter(function (c) { return c.setor !== "Inbound"; });
  for (var k1 = 90; k1 >= 1; k1--) {
    var d1 = add(hoje, -k1), alvo = .55 + k1 * .006 + (rnd() - .5) * .3, a1 = r2(alvo * (.24 + rnd() * .1)), a2 = r2(alvo * (.32 + rnd() * .12)), a3 = r2(alvo * (.26 + rnd() * .12));
    var site = r2(a1 + a2 + a3), rec = domingo(d1) ? int(14000, 18000) : int(36000, 48000), pac = Math.round(rec * site / 100);
    ms.push([d1, site, a1, a2, a3, pac, Math.round(pac * (.25 + rnd() * .2)), rec]);
    for (var k2 = 0; k2 < 6; k2++) { var o1 = rnd() < .45 ? dir[int(0, 9)] : um(dir), cs = int(2, 24); of.push([d1, o1.nome, cs, r2(cs / pac * 100), o1.turno, o1.lider, o1.setor === "Outbound" ? "Expedição" : "Esteira", "CD Exemplo"]); }
  }

  /* ---------- auditorias de processo (aplicativo) ---------- */
  var auditores = [{ id: "", nome: "Sem auditor", turno: "", ativo: true, teste: false }].concat([["Auditora Lua", "T1"], ["Auditor Sol", "T1"], ["Auditora Mar", "T2"], ["Auditor Rio", "T2"], ["Auditora Flor", "T3"], ["Auditor Céu", "T3"]].map(function (a, k) { return { id: "AUX-0" + (k + 1), nome: a[0], turno: a[1], ativo: true, teste: false }; }));
  var NI = { MIS: "Misscan", "5S": "Organização / Layout", FIF: "FIFO / Left Over", MSR: "Missorting", SEG: "Segurança", LOS: "Loss", ADP: "Aderência ao padrão" };
  var item = function (id, ind, etapa, peso, erro) { return { id: id, ind: ind, indNome: NI[ind], etapa: etapa, peso: peso, pergunta: erro, erro: erro, extra: false }; };
  var itens = [
    item("INB-01", "SEG", "Descarga", 3, "Veículo sem calço na doca"), item("INB-02", "FIF", "Buffer", 2, "Buffer do recebimento fora da ordem de chegada"), item("INB-03", "5S", "Buffer", 1, "Pallet fora da área demarcada"), item("INB-04", "MIS", "Bipagem", 3, "Volume descarregado sem leitura"),
    item("EST-01", "MIS", "Bipagem", 3, "Pacote lido fora do unitizador"), item("EST-14", "5S", "Organização", 1, "Pallet montado sem encaixe"), item("EST-22", "MIS", "Fechamento", 3, "Unitizador fechado ainda recebendo pacote"), item("EST-23", "MIS", "Fechamento", 3, "Unitizador seguiu sem fechar no sistema"), item("EST-30", "MIS", "Bipagem", 3, "Vários pacotes lidos em sequência antes de guardar"), item("EST-31", "LOS", "Organização", 2, "Pacote caído embaixo da esteira"),
    item("TER-06", "5S", "Organização", 1, "Pallet montado sem encaixe"), item("TER-15", "MIS", "Fechamento", 3, "Unitizador fechado ainda recebendo pacote"), item("TER-16", "MIS", "Fechamento", 3, "Unitizador seguiu sem fechar no sistema"), item("TER-20", "ADP", "Layout", 1, "Posto sem instrução de trabalho visível"),
    item("OUT-01", "MSR", "Carregamento", 3, "Carga na posição de outro destino"), item("OUT-02", "FIF", "FIFO", 2, "Carga antiga atrás da carga nova"), item("OUT-03", "MIS", "Carregamento", 3, "Carga embarcada sem leitura"), item("OUT-04", "5S", "Organização", 1, "Corredor obstruído"), item("OUT-05", "SEG", "Carregamento", 3, "Carregamento sem trava de segurança")];
  var AR = [["Processamento", "Esteira", "EST", "Esteiras"], ["Processamento", "Termoplástica", "TER", "Termoplástica"], ["Inbound", "Inbound", "INB", "Inbound"], ["Outbound", "Outbound", "OUT", "Outbound"]];
  var lideres = [""]; Object.keys(LIDER).forEach(function (s) { Object.keys(LIDER[s]).forEach(function (t) { if (lideres.indexOf(LIDER[s][t]) < 0) lideres.push(LIDER[s][t]); }); });
  var OBS = ["Orientado na hora, correção acompanhada.", "Material retirado durante a auditoria.", "Repetiu em relação à semana anterior.", "Líder avisado no local."];
  var aud = [], resp = [], bipe = [], CH = { "EST-01": .24, "EST-30": .3, "OUT-01": .2, "OUT-04": .28, "INB-02": .22, "TER-15": .16, "EST-22": .14 };
  for (var d2 = inicio; d2 <= hoje; d2 = add(d2, 1)) for (var k3 = 0; k3 < (domingo(d2) ? 3 : 9); k3++) {
    var ai = 1 + k3 % 6, tuB = auditores[ai].turno, ar = AR[int(0, 9) < 4 ? 0 : int(1, 3)], ix = aud.length, bp = rnd() < .12 && ar[2] === "EST", f1 = add(hoje, -14) <= d2 ? .75 : 1;
    aud.push(["AU" + (1000 + ix), d2, hora(tuB), ai, tuB, ar[0], ar[1], bp ? 1 : 0, lideres.indexOf(LIDER[ar[3]][tuB])]);
    if (bp) { if (rnd() < .5) bipe.push([ix, "Leitura em lote (mais de um pacote antes de guardar)", int(15, 40), int(4, 14)]); continue; }
    itens.forEach(function (it, j) {
      if (it.id.slice(0, 3) !== ar[2]) return;
      if (rnd() < (CH[it.id] || .08) * f1 * (tuB === "T2" ? 1.3 : 1)) resp.push([ix, j, 2, int(1, 4), rnd() < .7 ? 1 : 0, um(OBS), um(["Posição 12", "Rua B", "Doca 07", "Esteira C"]), rnd() < .7 ? ["Respostas_Images/foto" + ix + "_" + j + ".jpg"] : [], rnd() < .3 ? ["TOEX" + (700000 + ix)] : [], "", "R" + ix + "_" + j]);
      else resp.push([ix, j, rnd() < .96 ? 1 : 3]);
    });
  }

  /* ---------- auditorias de carga (TO) no sistema do armazém ---------- */
  var DEST = []; ["Norte", "Sul", "Leste", "Oeste", "Centro", "Serra", "Litoral", "Vale"].forEach(function (n, k) { DEST.push("CD " + n); DEST.push("Base " + n + " 1"); if (k % 2) DEST.push("Base " + n + " 2"); });
  var pk = {}; colab.forEach(function (c, k) { pk[c.cod] = { nome: c.nome, setor: c.setor, turno: c.turno, lider: c.lider, teo: k % 3 ? add(hoje, -int(10, 160)) : "", cad: true }; });
  var LOC = ["Esteira A", "Esteira B", "Esteira C", "Esteira D", "Termo A", "FM / Outbound"], linhas = [];
  for (var d3 = inicio; d3 <= hoje; d3 = add(d3, 1)) for (var k4 = 0; k4 < (domingo(d3) ? 10 : 34); k4++) {
    var au = int(0, 5), tuC = auditores[au + 1].turno, dt = dir.filter(function (c) { return c.turno === tuC; }), pe = rnd() < .3 ? dt[int(0, 4)] : um(dt), q = int(18, 60), ruim = dt.indexOf(pe) < 5 ? .3 : .13;
    var mi = rnd() < ruim ? int(1, 3) : 0, so = rnd() < .035 ? int(1, 2) : 0, fa = rnd() < .04 ? 1 : 0, du = rnd() < .015 ? 1 : 0, lc = pe.setor === "Outbound" ? "FM / Outbound" : um(LOC.slice(0, 5));
    linhas.push([d3, hora(tuC), "TOEX" + d3.slice(2).replace(/-/g, "") + String(k4).padStart(3, "0"), q, q - mi - so - fa - du, fa, mi, so, du, 0, um(DEST), pe.cod, pe.nome, au, 0, "EX-" + String(int(1, 24)).padStart(2, "0"), lc]);
  }
  linhas.sort(function (x, y) { return (y[0] + y[1]).localeCompare(x[0] + x[1]); });

  /* ---------- Whole TO: carga inteira lida sem conferência ---------- */
  var wl = [], out = colab.filter(function (c) { return c.setor === "Outbound"; });
  for (var d4 = add(hoje, -28); d4 <= hoje; d4 = add(d4, 1)) for (var k5 = 0; k5 < 5; k5++) {
    var ax = int(1, 6), tuD = auditores[ax].turno, p5 = um(out.filter(function (c) { return c.turno === tuD; })), er = rnd() < .2 ? 1 : 0, w0 = wl.length;
    wl.push([d4, hora(tuD), ax, tuD, p5.nome, p5.cod, um(DEST), er, er ? "Carga lida pelo código do unitizador, sem abrir." : "Conferida um a um.", er || rnd() < .3 ? ["Auditoria_WholeTO_Images/w" + w0 + ".jpg"] : [], "W" + w0, er ? int(12, 48) : 0, er ? "TOEX" + (800000 + w0) : "", er ? "Com erro" : "Sem erro"]);
  }
  wl.sort(function (x, y) { return (y[0] + y[1]).localeCompare(x[0] + x[1]); });
  var wt = [];
  for (var d5 = add(hoje, -40); d5 < hoje; d5 = add(d5, 1)) for (var k6 = 0; k6 < 7; k6++) { var tE = "T" + int(1, 3), pw = um(out.filter(function (c) { return c.turno === tE; })), nt = int(1, 3); wt.push([d5, rnd() < .5 ? DEST[int(0, 4)] : um(DEST), tE, rnd() < .75 ? pw.cod + "~" + pw.nome : "", nt * int(8, 40), nt]); }

  /* ---------- Mis-route: pacote que chegou no destino errado ---------- */
  var mr = [], vol = {};
  for (var d6 = add(hoje, -60); d6 < hoje; d6 = add(d6, 1)) {
    vol[d6] = domingo(d6) ? [0, 0, 0] : [int(9000, 14000), int(12000, 17000), int(11000, 16000)];
    for (var k7 = 0; k7 < 14; k7++) mr.push([d6, "T" + int(1, 3), um(["Expedição", "Expedição", "Recebimento", "Esteira"]), rnd() < .4 ? int(0, 3) : int(0, DEST.length - 1), int(1, 5)]);
  }
  var audD = { v: 3, hoje: hoje, inicio: inicio, appName: "SEU_APP_NAME", appId: "", foraTeste: 0, testes: [], auditores: auditores, itens: itens, aud: aud, resp: resp, rl: [], bipe: bipe, lideres: lideres, lidoEm: "14:21",
    wms: { linhas: linhas, packers: pk, atualizadoEm: hoje.split("-").reverse().join("/") + " 14:00", erro: "", auditores: auditores.slice(1).map(function (a, k) { return { ops: "OPS20000" + (k + 1), nome: a.nome, turno: a.turno, idApp: a.id }; }) }, wto: { linhas: wl, erro: "" } };

  /* ---------- NC urgentes: uma de cada situação (corrigida, vencida, justificada, com TO…) ---------- */
  var FIM = { T1: "14:00", T2: "22:00", T3: "06:00" }, CASOS = [
    ["Pallet obstruindo a saída de emergência", "Segurança de pessoas", "Outbound", "Outbound", "Outbound"], ["TO aparece como transportada no sistema, mas está parada na rua", "Risco de perda ou extravio", "Outbound", "Outbound", "Outbound", 1],
    ["TO zerada: o unitizador está cheio e o sistema mostra vazio", "Risco imediato de Mis-scan", "Processamento", "Esteira", "Esteiras", 1], ["Unitizador na rua de outro destino", "Risco imediato de Mis-scan", "Outbound", "Outbound", "Outbound", 1],
    ["Líquido vazando próximo aos pacotes", "Risco de perda ou extravio", "Processamento", "Termoplástica", "Termoplástica"], ["Pacotes no chão, fora da área demarcada", "Risco de perda ou extravio", "Inbound", "Inbound", "Inbound"]];
  var ncs = [];
  for (var n1 = 0; n1 < 22; n1++) {
    var cz = CASOS[n1 % 6], tF = "T" + (1 + (n1 * 2) % 3), dn = add(hoje, -Math.floor(n1 * .8)), hn = { T1: "09:", T2: "16:", T3: "23:" }[tF] + String(10 + n1).padStart(2, "0"), pz = (tF === "T3" ? add(dn, 1) : dn) + " " + FIM[tF];
    if (n1 === 0) { tF = "T2"; hn = "14:05"; pz = dn + " 22:00"; } if (n1 === 1) { tF = "T2"; hn = "14:12"; pz = dn + " 22:00"; }
    var sn = n1 < 2 ? "Aberta" : n1 % 7 === 3 ? "Não corrigida" : n1 % 7 === 5 || n1 % 7 === 2 ? "Aberta" : "Corrigida", ld = LIDER[cz[4]][tF], cf = sn === "Aberta" ? "" : (tF === "T3" ? add(dn, 1) + " 04:30" : dn + (tF === "T1" ? " 12:20" : " 20:40"));
    ncs.push({ id: "NC" + (100 + n1), dia: dn, hora: hn, area: cz[2], setor: cz[3], turno: tF, local: um(["Rua B, posição 12", "Doca 07", "Esteira C", "Rua F"]), desc: cz[0], fotoA: "a" + n1 + ".jpg", lider: ld, auditor: um(auditores.slice(1)).nome, prazo: pz, status: sn,
      conf: cf, confPor: cf ? um(auditores.slice(1)).nome : "", fotoD: sn === "Corrigida" ? "d" + n1 + ".jpg" : "", obs: sn === "Não corrigida" ? "O material continua no mesmo lugar." : "", tipo: cz[1], triagem: "Aceita", motivoRecusa: "", to: cz[5] ? "TOEX2026" + (4100 + n1) : "", destino: cz[5] ? um(DEST) : "", fotoAId: "a" + (n1 % 6), fotoDId: sn === "Corrigida" ? "d" + (n1 % 6) : "",
      just: n1 === 5 ? { acao: "Aprovada", nome: "", email: ld + "@x.com", papel: "Liderança", motivo: "Correção feita, auditor não conferiu", texto: "Material retirado às 11h, antes do fim do turno.", em: dn + " 13:10" } : n1 === 1 ? { acao: "Justificada", nome: "", email: ld + "@x.com", papel: "Liderança", motivo: "Depende de outra área", texto: "Aguardando a manutenção liberar a rua.", em: dn + " 14:18" } : null });
  }
  /* fotos desenhadas na hora: nenhuma imagem real */
  var CENA = [["#8a5a2b", "Pallet no corredor"], ["#4c5876", "TO parada na rua"], ["#6a4cc2", "Unitizador zerado"], ["#1f6fb2", "Rua errada"], ["#0f8b8d", "Líquido no piso"], ["#b07400", "Pacotes no chão"]];
  var desenho = function (id) {
    var dep = id.charAt(0) === "d", c = CENA[+id.slice(1) % 6], cx = "";
    for (var b = 0; b < (dep ? 6 : 5); b++) cx += dep ? "<rect x='" + (250 + b % 3 * 100) + "' y='" + (330 - Math.floor(b / 3) * 90) + "' width='92' height='82' rx='5' fill='" + c[0] + "' opacity='.75'/>" : "<rect x='" + (110 + b * 118) + "' y='" + (330 + b % 2 * 45) + "' width='95' height='80' rx='5' transform='rotate(" + (b * 23 - 40) + " " + (157 + b * 118) + " 380)' fill='" + c[0] + "' opacity='.8'/>";
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='800' height='600'><rect width='800' height='600' fill='#e8edf7'/><rect y='410' width='800' height='190' fill='#c8d0de'/><rect y='520' width='800' height='10' fill='#ffc84a'/>" + cx + "<rect x='24' y='24' width='" + (dep ? 300 : 282) + "' height='52' rx='26' fill='" + (dep ? "#1f8a4c" : "#d1342b") + "'/><text x='48' y='59' font-family='sans-serif' font-size='26' font-weight='700' fill='#fff'>" + (dep ? "Depois · ilustração" : "Antes · ilustração") + "</text><text x='400' y='575' font-family='sans-serif' font-size='26' text-anchor='middle' fill='#1c2233'>" + c[1] + "</text></svg>");
  };

  /* ---------- respostas que o portal espera do servidor ---------- */
  var J = JSON.stringify, demo = function () { throw new Error("esta é uma demonstração: a ação não é gravada."); };
  window.PREVIEW = {
    dados: function () { return J(dados); }, qlOficial: function () { return J({ ms: ms, of: of, msErro: "", lidoEm: "14:20" }); }, audDados: function () { return J(audD); },
    wtMisscan: function () { return J({ linhas: wt, ate: ontem, erro: "", lidoEm: "14:20" }); }, mrOficial: function () { return J({ linhas: mr, dest: DEST, vol: vol, ate: ontem, volErro: "", lidoEm: "14:20" }); },
    audLinksFotos: function () { return "{}"; }, ncDados: function () { return J({ linhas: ncs, erro: "", appName: "SEU_APP_NAME", url: "", lidoEm: "14:22", agora: hoje + " 14:22" }); }, ncFoto: desenho,
    ncQuemSou: function () { return J({ email: "visitante@x.com", papel: "", gestor: false, pode: false, motivos: [] }); }, ncJustificar: demo,
    agQuemSou: function () { return J({ gestor: true }); }, agAprovarTurma: function () { return { ok: true, status: "Agendado", convite: true, envio: { ok: true, n: 2, convidados: ["hugo.modelo@x.com", "ivone.modelo@x.com"], erro: "" } }; }, agRecusarTurma: function () { return { ok: true, status: "Recusado" }; },
    stPainel: function () { return J({ configurado: true, automatico: false, texto: "NC urgentes · resumo da semana (exemplo)\n\nPendentes de tratativa:\n• Ivone Modelo (Outbound T2): 2 com prazo vencido\n• Fabio Modelo (Inbound T2): 1 não corrigida na conferência\n\nTratadas na semana:\n• Ana Modelo: 3 de 3 corrigidas, todas no prazo" }); },
    stEnviarResumo: demo, definirStatus: function () { return { ok: true }; }, convidadosTurma: function (setor, turno) { return lideres.slice(1).map(function (l) { var st = "", tu = ""; Object.keys(LIDER).forEach(function (s) { Object.keys(LIDER[s]).forEach(function (t) { if (LIDER[s][t] === l) { st = PROC[s]; tu = t; } }); }); return { email: l + "@x.com", nome: "", equipe: colab.filter(function (c) { return c.lider === l; }).length, setor: st, turno: tu, sugerido: st === setor && tu === turno }; }); },
    agendar: function (n) { var s = Object.assign({ id: "S9999", status: "Agendado", presentes: 0, codigos: [], convite: true, envio: { ok: true, n: 2, convidados: ["hugo.modelo@x.com", "ivone.modelo@x.com"] } }, n); if (n.novo) { s.tr = "TR099"; s.novoTreino = { id: "TR099", tema: n.novo.tema }; } return s; },
    colabOcorrencias: function (cod, nome) { return J({ ms: [], mr: [], msMax: ontem, msMin: add(hoje, -90), mrMax: ontem, mrMin: add(hoje, -60), inv: of.filter(function (r) { return r[1] === nome; }).map(function (r) { return [r[0], r[2], r[3], r[4], r[5], r[6]]; }), invMax: ontem, invMin: add(hoje, -90), med: [], medOk: true, erro: "" }); }
  };
})();
