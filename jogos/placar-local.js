/* Ranking dos jogos guardado no próprio navegador (localStorage).
 * Os jogos foram feitos para conversar com um banco de dados. Este arquivo imita esse banco,
 * assim a demonstração funciona sem servidor e nada sai do computador de quem joga. */
(function () {
  /* cada jogo tem o seu ranking: a chave usa o nome da página */
  var jogo = /scuttle/.test(location.pathname) ? "scuttle" : "saca";
  var chave = function (col) { return "placar-" + jogo + "-" + col; };
  var ouvintes = {};

  /* jogadores inventados, para o ranking não começar vazio */
  var DIA = 864e5, agora = Date.now();
  var dia = function (t) { var d = new Date(t); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  var NOMES = ["Robô Caixote", "Dona Etiqueta", "Capitão Pallet", "Lacre Veloz", "Super Strech", "Fita Adesiva"];
  function exemplos(col) {
    if (col !== "partidas") return [];
    return NOMES.map(function (n, i) {
      var t = agora - (i + 1) * 0.7 * DIA, base = { mat: "ex" + i, nome: n, ts: t, dia: dia(t) };
      return jogo === "saca"
        ? Object.assign(base, { modo: i % 3 === 2 ? "treino" : "desafio", pts: 3650 - i * 420, acertos: 19 - i, total: 20, pct: 95 - i * 5, maiorSeq: 14 - i * 2, sacas: 3 })
        : Object.assign(base, { pts: 5200 - i * 760, scuttles: Math.max(0, 4 - i), pacotes: 80 - i * 9, camadas: 9 - i, certos: 70 - i * 8, erros: i });
    });
  }
  function ler(col) { try { return JSON.parse(localStorage.getItem(chave(col)) || "[]"); } catch (e) { return []; } }
  /* resposta no mesmo formato que o banco usaria */
  function foto(col, max) {
    var L = ler(col).concat(exemplos(col)).sort(function (a, b) { return b.ts - a.ts; }).slice(0, max);
    return { docs: L.map(function (x) { return { data: function () { return x; } }; }), metadata: { fromCache: false } };
  }
  var banco = {
    collection: function (col) {
      var max = 1000;
      var consulta = {
        doc: function () {
          return { set: async function (dado) {
            var L = ler(col); L.unshift(dado); localStorage.setItem(chave(col), JSON.stringify(L.slice(0, 300)));
            (ouvintes[col] || []).forEach(function (f) { f(); });
          } };
        },
        orderBy: function () { return consulta; },
        limit: function (n) { max = n; return consulta; },
        onSnapshot: function (fn) { var f = function () { fn(foto(col, max)); }; (ouvintes[col] = ouvintes[col] || []).push(f); f(); }
      };
      return consulta;
    }
  };
  window.claude = { use: async function (oque) { return oque === "db" ? banco : null; } };
})();
