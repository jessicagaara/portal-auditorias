# -*- coding: utf-8 -*-
"""
AutomacaoWMS - exporta Produtividade, WS e CPT do WMS e grava no Google Sheets.

Como funciona
-------------
* Roda em qualquer notebook do time. Vários notebooks podem estar com o app aberto
  ao mesmo tempo: só UM atualiza (quem estiver com o "cadeado" da aba _Bot da
  planilha Controle Esteiras). Os outros ficam em espera e assumem sozinhos se o
  dono parar de dar sinal de vida.
* Login do WMS fica salvo num perfil de navegador próprio do app
  (%LOCALAPPDATA%\\AutomacaoWMS\\perfil_navegador). Ao abrir:
    - sem login  -> abre a página do WMS para logar e segue sozinho ao detectar o login;
    - com login  -> avisa que já está logado e pede ENTER.
  Se o login cair durante o uso, aparece um pop-up e a janela de login abre de novo.
* Os exports não dependem de endpoint "chutado": na 1ª vez o app GRAVA o export
  feito por você na tela do WMS (clicar Exportar e baixar) e depois repete a mesma
  chamada, trocando a data para o dia de hoje. A gravação fica salva na aba _Bot,
  então serve para todos os notebooks.
"""

# ----------------------------------------------------------------------
# BIBLIOTECAS PADRÃO DO PYTHON
# csv/zipfile/io = ler os arquivos exportados | datetime/time = datas e esperas
# json = ler/escrever dados no formato JSON | re = procurar padrões em textos
# os/sys/pathlib = pastas e arquivos | socket = nome do computador
# traceback = detalhes de erro para o arquivo erros.txt
# ----------------------------------------------------------------------
import csv
import datetime as dt
import io
import json
import os
import re
import socket
import sys
import time
import traceback
import zipfile
from pathlib import Path
from urllib.parse import urlparse

# ----------------------------------------------------------------------
# Versão do robô e nome do app (o nome vira a pasta de dados no notebook).
# ----------------------------------------------------------------------
VERSAO = "2.9-J7"   # J7: rodada vazia não conta mais como "ok" e é tentada de novo
APP_NOME = "AutomacaoWMS"

# ----------------------------------------------------------------------------
# Caminhos
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# Descobre em qual pasta o programa está rodando.
# Funciona tanto rodando o .py quanto o .exe (gerado pelo PyInstaller, que marca sys.frozen).
# ----------------------------------------------------------------------
def pasta_app() -> Path:
    """Pasta onde está o .exe (ou o .py)."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


# ----------------------------------------------------------------------
# Acha arquivos que foram embutidos DENTRO do .exe (ex.: token_google.json).
# ----------------------------------------------------------------------
def recurso(nome: str) -> Path:
    """Arquivo embutido no .exe pelo PyInstaller (--add-data)."""
    base = Path(getattr(sys, "_MEIPASS", pasta_app()))
    return base / nome


# ----------------------------------------------------------------------
# Pasta de dados do robô em cada notebook: C:\Users\<você>\AppData\Local\AutomacaoWMS
#   PERFIL  = perfil do navegador do robô (é aqui que o login do WMS fica salvo)
#   ARQ_LOG = histórico de tudo que o robô fez (log.txt)
# ----------------------------------------------------------------------
DADOS = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / APP_NOME
PERFIL = DADOS / "perfil_navegador"
ARQ_LOG = DADOS / "log.txt"

# ----------------------------------------------------------------------------
# Configuração
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# IDs das planilhas Google (é o pedaço do link entre /d/ e /edit).
# ----------------------------------------------------------------------
PLANILHA_ESTEIRAS = "ID_DA_PLANILHA_DE_CONTROLE"   # Controle das esteiras
PLANILHA_CPT = "ID_DA_PLANILHA_DE_CPT"        # PAINEL CPT E LEFTOVER

# ----------------------------------------------------------------------
# CONFIGURAÇÕES PADRÃO. Se existir um config.json ao lado do .exe, ele substitui estes valores.
#   wms_url             = endereço do WMS
#   palavras_tela_login = se a URL tiver uma destas palavras, o robô entende que está na tela de login
#   intervalo_min       = de quantos em quantos minutos atualiza (12)
#   cadeado_expira_min  = se o notebook "dono" ficar 5 min sem sinal, outro notebook assume
#   espera_arquivo_max_s= tempo máximo esperando o WMS gerar o arquivo (5 min)
#   navegador_oculto    = navegador invisível durante as atualizações
# ----------------------------------------------------------------------
CONFIG_PADRAO = {
    "wms_url": "https://wms.exemplo.com/",
    # pedaços de URL que indicam que o navegador está na tela de login
    "palavras_tela_login": ["login", "signin", "sign-in", "accounts.google", "sso"],
    "intervalo_min": 12,
    # se o dono do cadeado ficar este tempo sem dar sinal, outro notebook assume
    "cadeado_expira_min": 5,
    # tempo máximo esperando o WMS gerar cada arquivo
    "espera_arquivo_max_s": 300,
    # true = navegador escondido durante as atualizações. Se o WMS recusar, mude para false.
    "navegador_oculto": True,
    "planilha_controle": PLANILHA_ESTEIRAS,
    "aba_controle": "_Bot",
    # ----------------------------------------------------------------------
    # Os 3 relatórios que o robô baixa. Para cada um:
    #   id = apelido interno | nome = nome no log | planilha/aba = para onde vão os dados
    #   onde = texto mostrado para você na hora de "ensinar" (gravar) o export
    # ----------------------------------------------------------------------
    "exports": [
        {
            "id": "prod",
            "nome": "Produtividade (Outbound)",
            "planilha": PLANILHA_ESTEIRAS,
            "aba": "Export_Prod",
            "onde": "a tela de PRODUTIVIDADE (Outbound)",
        },
        {
            "id": "ws",
            "nome": "Histórico de Atribuição (WS)",
            "planilha": PLANILHA_ESTEIRAS,
            "aba": "Expor_WS",
            "onde": "o HISTÓRICO DE ATRIBUIÇÃO de estação de trabalho, período de HOJE 00:00 até 23:59",
        },
        {
            "id": "cpt",
            "nome": "CPT (Viagens Linehaul Outbound)",
            "planilha": PLANILHA_CPT,
            "aba": "Export_CPT",
            "onde": "a tela de VIAGENS LINEHAUL OUTBOUND (CPT)",
        },
    ],
}


# ----------------------------------------------------------------------
# Lê o config.json. Se não existir, cria um com os valores padrão.
# Se estiver com erro de digitação, ignora e usa o padrão.
# ----------------------------------------------------------------------
def carregar_config() -> dict:
    arq = pasta_app() / "config.json"
    cfg = json.loads(json.dumps(CONFIG_PADRAO))
    if arq.exists():
        try:
            cfg.update(json.loads(arq.read_text(encoding="utf-8")))
        except Exception as e:
            log(f"config.json inválido ({e}); usando o padrão.")
    else:
        try:
            arq.write_text(json.dumps(CONFIG_PADRAO, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass
    return cfg


# ----------------------------------------------------------------------------
# Log / avisos
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# Data e hora atuais no formato 16/11 18:52:00 (usado no log).
# ----------------------------------------------------------------------
def agora_txt() -> str:
    return dt.datetime.now().strftime("%d/%m %H:%M:%S")


# ----------------------------------------------------------------------
# Escreve a mensagem na tela preta E no arquivo log.txt.
# Se o log passar de 3 MB, renomeia para log_antigo.txt e começa outro.
# ----------------------------------------------------------------------
def log(msg: str):
    linha = f"[{agora_txt()}] {msg}"
    print(linha, flush=True)
    try:
        DADOS.mkdir(parents=True, exist_ok=True)
        if ARQ_LOG.exists() and ARQ_LOG.stat().st_size > 3_000_000:
            ARQ_LOG.replace(DADOS / "log_antigo.txt")
        with open(ARQ_LOG, "a", encoding="utf-8") as f:
            f.write(linha + "\n")
    except Exception:
        pass


# ----------------------------------------------------------------------
# Mostra uma janelinha de aviso do Windows por cima de tudo (ex.: "login caiu").
# O robô fica parado até alguém clicar OK. Se não conseguir abrir a janela, só escreve no log.
# ----------------------------------------------------------------------
def popup(titulo: str, msg: str, aviso: bool = True):
    """Pop-up por cima de todas as janelas. Bloqueia até clicar OK."""
    try:
        import tkinter as tk
        from tkinter import messagebox
        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        (messagebox.showwarning if aviso else messagebox.showinfo)(titulo, msg, parent=raiz)
        raiz.destroy()
    except Exception:
        log(f"*** {titulo}: {msg}")


# ----------------------------------------------------------------------
# Verifica se alguém apertou ENTER na tela preta, SEM travar o programa esperando.
# (msvcrt só existe no Windows; em outro sistema sempre responde "não").
# ----------------------------------------------------------------------
def tecla_enter_apertada() -> bool:
    """Checa ENTER sem travar (Windows). Em outros sistemas sempre False."""
    try:
        import msvcrt
        while msvcrt.kbhit():
            if msvcrt.getwch() in ("\r", "\n"):
                return True
    except Exception:
        pass
    return False


# ----------------------------------------------------------------------
# ERROS PERSONALIZADOS usados para o robô saber o que aconteceu:
#   SessaoExpirada = o login do WMS caiu
#   PerdeuCadeado  = outro notebook assumiu as atualizações
# ----------------------------------------------------------------------
class SessaoExpirada(Exception):
    pass


class PerdeuCadeado(Exception):
    pass


# ----------------------------------------------------------------------------
# Utilidades de JSON
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# O WMS responde em JSON com um código (retcode). 0 = deu certo. Qualquer outro = erro.
# ----------------------------------------------------------------------
def resposta_ok(j) -> bool:
    if not isinstance(j, dict):
        return False
    for k in ("retcode", "ret_code", "code", "errcode", "error"):
        if k in j:
            return j[k] in (0, "0", None, "")
    return True


# ----------------------------------------------------------------------
# Percorre um JSON inteiro e lista cada valor junto com o "caminho" até ele.
# Ex.: ("data", "task_id") -> 123456. Serve para achar o id da tarefa e o link do arquivo.
# ----------------------------------------------------------------------
def folhas(obj, caminho=()):
    """Todos os valores simples de um JSON, com o caminho até eles."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield from folhas(v, caminho + (k,))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from folhas(v, caminho + (i,))
    elif isinstance(obj, (str, int)) and not isinstance(obj, bool):
        yield caminho, obj


# ----------------------------------------------------------------------
# Pega um valor do JSON seguindo um caminho (o inverso da função acima).
# ----------------------------------------------------------------------
def pegar(obj, caminho):
    for k in caminho:
        if isinstance(obj, dict):
            obj = obj.get(k)
        elif isinstance(obj, list) and isinstance(k, int) and k < len(obj):
            obj = obj[k]
        else:
            return None
    return obj


# ----------------------------------------------------------------------
# Procura no JSON o primeiro texto que começa com "http" (o link para baixar o arquivo).
# ----------------------------------------------------------------------
def achar_url(obj):
    # NOVO (J2): prefere campos com nome de link (file_url, download_link...) antes de qualquer http
    links = [(c, v) for c, v in folhas(obj) if isinstance(v, str) and v.startswith("http")]
    for c, v in links:
        if re.search(r"(url|link|download|file)", str(c[-1]).lower()):
            return list(c)
    return list(links[0][0]) if links else None


# ----------------------------------------------------------------------------
# Ajuste de datas da gravação para "hoje"
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# AJUSTE DE DATAS
# O robô repete uma chamada que foi gravada num dia passado. Antes de repetir, precisa
# trocar as datas da gravação pelas de HOJE. Estes padrões acham datas dentro do texto:
#   RE_NUM   = números de 10 dígitos (segundos) ou 13 (milissegundos) = "timestamps"
#   RE_DATAS = datas escritas como 2026-11-16, 2026/11/16 ou 16/11/2026
# ----------------------------------------------------------------------
RE_NUM = re.compile(r"(?<!\d)(\d{13}|\d{10})(?!\d)")
RE_DATAS = [
    (re.compile(r"(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)"), "%Y-%m-%d"),
    (re.compile(r"(?<!\d)(\d{4})/(\d{2})/(\d{2})(?!\d)"), "%Y/%m/%d"),
    (re.compile(r"(?<!\d)(\d{2})/(\d{2})/(\d{4})(?!\d)"), "%d/%m/%Y"),
]


# ----------------------------------------------------------------------
# Move UM timestamp para hoje:
#   - se for 00:00 ou 23:59 (início/fim do dia de um filtro) -> anda dias inteiros
#   - qualquer outro horário (ex.: CPT "agora ± 24h") -> anda exatamente o tempo que passou
# Números muito longe da data da gravação (> 400 dias) não são datas (ex.: IDs) e ficam como estão.
# ----------------------------------------------------------------------
def _desloca_numero(n: int, grav_epoch: float, delta_dias: int, delta_agora: float):
    """
    Timestamps "de calendário" (00:00, 23:59, 23:59:59) andam em dias -> período do dia de hoje.
    Os demais (ex.: CPT = agora ± 24h) andam pelo tempo que passou desde a gravação.
    """
    eh_ms = n > 10**12
    seg = n / 1000 if eh_ms else n
    # só mexe em números que parecem datas próximas da data da gravação
    if abs(seg - grav_epoch) > 400 * 86400:
        return n
    hora = dt.datetime.fromtimestamp(seg)
    calendario = (hora.hour, hora.minute) in ((0, 0), (23, 59))
    novo = seg + (delta_dias * 86400 if calendario else delta_agora)
    return int(novo * 1000) if eh_ms else int(novo)


# ----------------------------------------------------------------------
# Aplica o ajuste de datas em um texto (URL ou corpo da requisição).
# ----------------------------------------------------------------------
def _desloca_texto(txt: str, grav_epoch: float, delta_dias: int, delta_agora: float = None) -> str:
    if delta_agora is None:
        delta_agora = delta_dias * 86400
    txt = RE_NUM.sub(lambda m: str(_desloca_numero(int(m.group(1)), grav_epoch, delta_dias, delta_agora)), txt)
    if delta_dias == 0:
        return txt
    for rx, fmt in RE_DATAS:
        def troca(m, fmt=fmt):
            try:
                d = dt.datetime.strptime(m.group(0), fmt).date()
            except ValueError:
                return m.group(0)
            return (d + dt.timedelta(days=delta_dias)).strftime(fmt)
        txt = rx.sub(troca, txt)
    return txt


# ----------------------------------------------------------------------
# Função principal do ajuste: calcula quantos dias/segundos passaram desde a
# gravação e percorre todos os valores (JSON ou texto) trocando as datas.
# ----------------------------------------------------------------------
def ajustar_datas(valor, grav_epoch: float, agora: float = None):
    """Leva datas/timestamps do momento da gravação para agora."""
    agora = agora or time.time()
    delta_dias = (dt.date.fromtimestamp(agora) - dt.date.fromtimestamp(grav_epoch)).days
    delta_agora = agora - grav_epoch
    if valor is None:
        return valor

    def anda(o):
        if isinstance(o, dict):
            return {k: anda(v) for k, v in o.items()}
        if isinstance(o, list):
            return [anda(v) for v in o]
        if isinstance(o, bool):
            return o
        if isinstance(o, int) and len(str(abs(o))) in (10, 13):
            return _desloca_numero(o, grav_epoch, delta_dias, delta_agora)
        if isinstance(o, str):
            return _desloca_texto(o, grav_epoch, delta_dias, delta_agora)
        return o

    if isinstance(valor, str):
        try:
            return json.dumps(anda(json.loads(valor)), ensure_ascii=False, separators=(",", ":"))
        except Exception:
            return _desloca_texto(valor, grav_epoch, delta_dias, delta_agora)
    return anda(valor)


# ----------------------------------------------------------------------------
# Leitura do arquivo exportado (xlsx / csv / zip)
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# LEITURA DO ARQUIVO EXPORTADO
# Converte cada célula para um formato bom para o Google Sheets:
# datas viram dd/mm/aaaa, números viram números. IDs longos (12+ dígitos) ou com zero
# à esquerda ganham um apóstrofo (') para o Sheets não estragar (ex.: virar 1,23E+15).
# ----------------------------------------------------------------------
def _celula(v):
    if v is None:
        return ""
    if isinstance(v, dt.datetime):
        return v.strftime("%d/%m/%Y %H:%M:%S")
    if isinstance(v, dt.date):
        return v.strftime("%d/%m/%Y")
    if isinstance(v, dt.time):
        return v.strftime("%H:%M:%S")
    if isinstance(v, float) and v.is_integer() and abs(v) < 1e15:
        return int(v)
    if isinstance(v, (int, float)):
        return v
    s = str(v).strip()
    if re.fullmatch(r"-?\d+", s):
        # IDs longos / com zero à esquerda continuam texto
        if len(s.lstrip("-")) >= 12 or (len(s) > 1 and s.startswith("0")):
            return "'" + s
        return int(s)
    if re.fullmatch(r"-?\d+\.\d+", s) and len(s) < 16:
        return float(s)
    return s


# ----------------------------------------------------------------------
# Descobre o tipo do arquivo baixado e lê as linhas:
#   começa com "PK" = é zip. Se tiver [Content_Types].xml é um Excel (.xlsx).
#   Se for um zip com várias planilhas dentro, junta todas (tirando o cabeçalho repetido).
#   Senão, trata como CSV.
# ----------------------------------------------------------------------
def eh_pagina_web(conteudo: bytes) -> bool:
    """NOVO (K1): True se o 'arquivo' baixado é uma página HTML (ex.: tela do site) e não uma planilha."""
    ini = (conteudo or b"")[:600].lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    return ini.startswith(b"<") and (b"<html" in ini or b"<!doctype" in ini or b"<head" in ini or b"<script" in ini)


def ler_tabela(conteudo: bytes) -> list:
    if eh_pagina_web(conteudo):    # NOVO (K1): nunca grava uma página da web como se fosse a planilha
        raise ValueError("o arquivo baixado é uma página da web, não a planilha - regrave este export")
    if conteudo[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(conteudo)) as z:
            nomes = z.namelist()
            if "[Content_Types].xml" in nomes:
                return _ler_xlsx(conteudo)
            arquivos = [n for n in nomes if n.lower().endswith((".xlsx", ".csv", ".xls"))]
            if not arquivos:
                raise ValueError(f"zip sem planilha dentro: {nomes[:5]}")
            linhas = []
            for i, n in enumerate(sorted(arquivos)):
                parte = ler_tabela(z.read(n))
                linhas.extend(parte if i == 0 else parte[1:])  # junta e tira cabeçalho repetido
            return linhas
    return _ler_csv(conteudo)


# ----------------------------------------------------------------------
# Lê a 1ª aba de um Excel e remove linhas vazias do final.
# ----------------------------------------------------------------------
def _ler_xlsx(conteudo: bytes) -> list:
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(conteudo), read_only=True, data_only=True)
    ws = wb.worksheets[0]
    linhas = [[_celula(v) for v in linha] for linha in ws.iter_rows(values_only=True)]
    wb.close()
    while linhas and all(c == "" for c in linhas[-1]):
        linhas.pop()
    return linhas


# ----------------------------------------------------------------------
# Lê um CSV: testa 3 codificações de acento e descobre sozinho o separador (, ; ou TAB).
# ----------------------------------------------------------------------
def _ler_csv(conteudo: bytes) -> list:
    for cod in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            texto = conteudo.decode(cod)
            break
        except UnicodeDecodeError:
            continue
    try:
        dialeto = csv.Sniffer().sniff(texto[:5000], delimiters=",;\t")
    except csv.Error:
        dialeto = csv.excel
    return [[_celula(c) for c in linha] for linha in csv.reader(io.StringIO(texto), dialeto) if linha]


# ----------------------------------------------------------------------------
# Google Sheets
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# GOOGLE SHEETS - permissões que o robô usa na conta Google (planilhas e Drive).
# ----------------------------------------------------------------------
SCOPES = ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/drive"]


# ----------------------------------------------------------------------
# Deixa a conexão com o Google mais resistente:
#   - limite de 240s por chamada (senão uma internet que caiu travaria o robô para sempre)
#   - até 6 tentativas, esperando 10s, 20s, 30s... quando a internet oscila
# ----------------------------------------------------------------------
def _blindar_google(gc):
    """
    Tempo limite em toda chamada ao Google (sem isso, uma conexão que caiu trava o robô para sempre)
    e novas tentativas quando a internet oscila.
    """
    import requests
    alvo = getattr(gc, "http_client", gc)
    for obj in (alvo, gc):
        try:
            obj.set_timeout(240)
            break
        except Exception:
            continue
    original = alvo.request

    def com_retentativa(*a, **k):
        for t in range(6):
            try:
                return original(*a, **k)
            except (requests.exceptions.ConnectionError, requests.exceptions.Timeout) as e:
                if t == 5:
                    raise
                espera = min(10 * (t + 1), 60)
                log(f"   Google sem resposta ({type(e).__name__}). Tento de novo em {espera}s...")
                try:
                    alvo.session.close()   # descarta conexões mortas
                except Exception:
                    pass
                time.sleep(espera)
    alvo.request = com_retentativa


# ----------------------------------------------------------------------
# Conecta no Google usando o token_google.json (a "chave" da conta Google),
# que pode estar ao lado do .exe ou embutido nele. BackOffHTTPClient repete sozinho
# quando o Google responde "muitas requisições" (429) ou erro do servidor (5xx).
# ----------------------------------------------------------------------
def conectar_google():
    import gspread
    from google.oauth2.credentials import Credentials

    for arq in (pasta_app() / "token_google.json", recurso("token_google.json")):
        if arq.exists():
            info = json.loads(arq.read_text(encoding="utf-8"))
            creds = Credentials.from_authorized_user_info(info, SCOPES)
            try:
                from gspread.http_client import BackOffHTTPClient   # tenta de novo em erro 429/5xx
                gc = gspread.authorize(creds, http_client=BackOffHTTPClient)
            except Exception:
                gc = gspread.authorize(creds)
            _blindar_google(gc)
            return gc
    raise FileNotFoundError(
        "token_google.json não encontrado (nem ao lado do .exe nem embutido). "
        "Gere com gerar_token_google.py e recompile.")


# ----------------------------------------------------------------------
# Converte número de coluna em letra: 1 -> A, 26 -> Z, 27 -> AA.
# ----------------------------------------------------------------------
def _col_letra(n: int) -> str:
    s = ""
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


# ----------------------------------------------------------------------
# Grava os dados baixados na aba da planilha:
#   1. abre a planilha (guarda em cache para não abrir de novo no mesmo ciclo)
#   2. se a aba não existir, cria
#   3. completa as linhas para todas terem o mesmo nº de colunas
#   4. aumenta a aba se faltar espaço
#   5. ESCREVE em blocos de 2000 linhas (USER_ENTERED = o Sheets interpreta números e datas)
#   6. SÓ DEPOIS apaga o que sobrou da versão anterior
# Assim as fórmulas que leem essa aba nunca a veem vazia.
# ----------------------------------------------------------------------
def gravar_na_aba(gc, planilha_id: str, aba: str, linhas: list, cache: dict):
    if planilha_id not in cache:
        cache[planilha_id] = gc.open_by_key(planilha_id)
    sh = cache[planilha_id]
    try:
        ws = sh.worksheet(aba)
    except Exception:
        ws = sh.add_worksheet(title=aba, rows=max(len(linhas) + 10, 100), cols=30)

    n_lin = len(linhas)
    n_col = max((len(l) for l in linhas), default=1)
    linhas = [l + [""] * (n_col - len(l)) for l in linhas]

    if ws.row_count < n_lin or ws.col_count < n_col:
        ws.resize(rows=max(ws.row_count, n_lin), cols=max(ws.col_count, n_col))

    # escreve primeiro e só depois limpa a sobra -> fórmulas nunca veem a aba vazia
    bloco = 2000
    for i in range(0, n_lin, bloco):
        ws.update(values=linhas[i:i + bloco], range_name=f"A{i + 1}",
                  value_input_option="USER_ENTERED")
    sobras = []
    if ws.row_count > n_lin:
        sobras.append(f"A{n_lin + 1}:{_col_letra(ws.col_count)}{ws.row_count}")
    if ws.col_count > n_col:
        sobras.append(f"{_col_letra(n_col + 1)}1:{_col_letra(ws.col_count)}{max(n_lin, 1)}")
    if sobras:
        ws.batch_clear(sobras)


# ----------------------------------------------------------------------
# MODO "ACUMULAR" (banco de dados) - NOVO
# Em vez de apagar a aba e colar tudo de novo, guarda o histórico:
#   - linha que ainda não existe na aba  -> é ADICIONADA no final
#   - linha que já existe (mesma chave)  -> é ATUALIZADA no mesmo lugar (se mudou algo)
#   - nada é apagado
# A "chave" são as colunas que identificam uma linha (ex.: ID da Tarefa + Número da TO).
# Se o arquivo não tiver essas colunas, a linha inteira vira a chave (só evita duplicata).
# No fim de cada linha vai a coluna "Atualizado em" com a data/hora da gravação.
# As colunas são casadas pelo NOME do cabeçalho, então se o WMS mudar a ordem não bagunça.
# ----------------------------------------------------------------------
COL_CARIMBO = "Atualizado em"


def _norm(v) -> str:
    """Texto comparável: tira apóstrofo de ID, espaços e o '.0' de número."""
    t = str(v).strip().lstrip("'")
    if re.fullmatch(r"-?\d+\.0+", t):
        t = t.split(".")[0]
    return t


def acumular_na_aba(gc, planilha_id: str, aba: str, linhas: list, cache: dict, chave) -> tuple:
    """Devolve (novas, atualizadas)."""
    if not linhas:
        return 0, 0
    if planilha_id not in cache:
        cache[planilha_id] = gc.open_by_key(planilha_id)
    sh = cache[planilha_id]
    cab_arq = [str(c).strip() for c in linhas[0]]
    dados = [l + [""] * (len(cab_arq) - len(l)) for l in linhas[1:] if any(str(c).strip() for c in l)]
    carimbo = dt.datetime.now().strftime("%d/%m/%Y %H:%M:%S")

    try:
        ws = sh.worksheet(aba)
    except Exception:
        ws = sh.add_worksheet(title=aba, rows=max(len(dados) + 100, 1000), cols=len(cab_arq) + 5)
    existentes = ws.get_all_values()

    # aba vazia: escreve cabeçalho + tudo
    if not existentes or not any(existentes[0]):
        cab = cab_arq + [COL_CARIMBO]
        tudo = [cab] + [d + [carimbo] for d in dados]
        if ws.row_count < len(tudo) or ws.col_count < len(cab):
            ws.resize(rows=max(ws.row_count, len(tudo) + 100), cols=max(ws.col_count, len(cab)))
        for i in range(0, len(tudo), 2000):
            ws.update(values=tudo[i:i + 2000], range_name=f"A{i + 1}", value_input_option="USER_ENTERED")
        return len(dados), 0

    # cabeçalho da aba (coluna nova no WMS -> entra no fim do cabeçalho)
    cab = [c.strip() for c in existentes[0]]
    while cab and cab[-1] == "":
        cab.pop()
    mudou_cab = False
    for c in cab_arq + [COL_CARIMBO]:
        if c not in cab:
            cab.append(c)
            mudou_cab = True
    pos = {nome: i for i, nome in enumerate(cab)}
    i_carimbo = pos[COL_CARIMBO]

    def alinhar(linha_arq):
        nova = [""] * len(cab)
        for nome, v in zip(cab_arq, linha_arq):
            nova[pos[nome]] = v
        nova[i_carimbo] = carimbo
        return nova

    chave = [chave] if isinstance(chave, str) else list(chave or [])
    cols_chave = [pos[c] for c in chave if c in pos and c in cab_arq]
    if len(cols_chave) != len(chave) or not cols_chave:
        if chave:
            log(f"   Aviso: coluna(s) {chave} não encontradas no export; uso a linha inteira como chave.")
        cols_chave = None

    def fazer_chave(linha):
        if cols_chave:
            return tuple(_norm(linha[i]) if i < len(linha) else "" for i in cols_chave)
        return tuple(_norm(linha[i]) if i < len(linha) else "" for i in range(len(cab)) if i != i_carimbo)

    # índice do que já está na aba: chave -> (nº da linha, conteúdo)
    indice = {}
    for n, linha in enumerate(existentes[1:], start=2):
        if any(c.strip() for c in linha):
            indice[fazer_chave(linha)] = (n, linha)

    novas, atualizar = [], {}
    for d in dados:
        linha = alinhar(d)
        k = fazer_chave(linha)
        if k in indice:
            n, antiga = indice[k]
            antiga = antiga + [""] * (len(cab) - len(antiga))
            igual = all(_norm(linha[i]) == _norm(antiga[i]) for i in range(len(cab)) if i != i_carimbo)
            if not igual:
                atualizar[n] = linha
        else:
            novas.append(linha)
            indice[k] = (-1, linha)   # evita duplicar se vier 2x no mesmo arquivo

    if ws.col_count < len(cab):
        ws.resize(cols=len(cab))
    if mudou_cab:
        ws.update(values=[cab], range_name="A1", value_input_option="RAW")
    ultima_col = _col_letra(len(cab))
    lista = [{"range": f"A{n}:{ultima_col}{n}", "values": [l]} for n, l in sorted(atualizar.items())]
    for i in range(0, len(lista), 500):
        ws.batch_update(lista[i:i + 500], value_input_option="USER_ENTERED")
    if novas:
        prox = len(existentes) + 1
        if ws.row_count < prox + len(novas):
            ws.resize(rows=prox + len(novas) + 500)
        for i in range(0, len(novas), 2000):
            ws.update(values=novas[i:i + 2000], range_name=f"A{prox + i}", value_input_option="USER_ENTERED")
    return len(novas), len(atualizar)


# ----------------------------------------------------------------------
# HORÁRIOS FIXOS - NOVO
# Se o config.json tiver "horarios" (ex.: ["06:00", "14:00", "22:00"]), o robô roda só
# nesses horários. Se o notebook estava desligado na hora, roda assim que voltar.
# Sem "horarios", volta ao jeito antigo (a cada intervalo_min minutos).
# ----------------------------------------------------------------------
def todos_horarios(cfg) -> list:
    """NOVO (J4): horários do config + os horários próprios de cada export (ex.: RH 01:00).
    NOVO (J6): "de_hora_em_hora": true no config = uma rodada em toda hora cheia (00:00, 01:00...).
    Nas rodadas de hora em hora o robô confere o login e roda só os exports SEM "horarios" próprios;
    exports com "horarios" (WMS Auditoria, RH) continuam só nos horários deles."""
    hs = set(cfg.get("horarios") or [])
    if cfg.get("de_hora_em_hora"):
        hs.update(f"{h:02d}:00" for h in range(24))
    for e in cfg.get("exports", []):
        hs.update(e.get("horarios") or [])
    return sorted(hs)


def _horarios_epoch(cfg, agora, lista=None):
    hoje = dt.date.fromtimestamp(agora)
    saida = []
    for dia in (hoje - dt.timedelta(days=1), hoje, hoje + dt.timedelta(days=1)):
        for h in (lista if lista is not None else todos_horarios(cfg)):
            hh, mm = (int(x) for x in str(h).split(":"))
            saida.append(dt.datetime(dia.year, dia.month, dia.day, hh, mm).timestamp())
    return sorted(saida)


def segundos_ate_rodar(cfg, ultimo_ciclo: float) -> float:
    agora = time.time()
    if not todos_horarios(cfg):
        return ultimo_ciclo + cfg["intervalo_min"] * 60 - agora
    marcas = _horarios_epoch(cfg, agora)
    ultimo_horario = max(m for m in marcas if m <= agora)
    if ultimo_ciclo < ultimo_horario:
        return 0          # o horário já passou e ainda não rodou -> roda agora
    return min(m for m in marcas if m > agora) - agora


def export_na_vez(cfg, exp, desde: float) -> bool:
    """NOVO (J4): o export roda nesta rodada se um horário DELE passou desde a última rodada.
    Export sem "horarios" próprios roda em todas as rodadas."""
    if not exp.get("horarios"):
        return True
    agora = time.time()
    return any(desde < m <= agora for m in _horarios_epoch(cfg, agora, exp["horarios"]))


# ----------------------------------------------------------------------
# O "CADEADO": garante que só UM notebook atualize por vez.
# Usa a aba oculta _Bot como um quadro de avisos que todos os notebooks leem.
# ----------------------------------------------------------------------
class Cadeado:
    """
    Aba _Bot da planilha de controle:
      B1 dono | B2 batimento (epoch) | B3 batimento legível
      B4 último ciclo (epoch) | B5 último ciclo legível | B6 status
      A10.. gravações dos exports (uma por linha: gravacao_<id> | JSON)
    """
    LINHA_GRAV = 10

    # ----------------------------------------------------------------------
    # self.eu = "NOME-DO-COMPUTADOR | usuário" (identifica este notebook).
    # Abre a aba _Bot; se não existir, cria com os títulos e a esconde.
    # ----------------------------------------------------------------------
    def __init__(self, gc, cfg):
        self.cfg = cfg
        self.eu = f"{socket.gethostname()} | {os.environ.get('USERNAME') or os.environ.get('USER') or '?'}"
        sh = gc.open_by_key(cfg["planilha_controle"])
        try:
            self.ws = sh.worksheet(cfg["aba_controle"])
        except Exception:
            self.ws = sh.add_worksheet(title=cfg["aba_controle"], rows=40, cols=3)
            self.ws.update(values=[["Dono"], ["Batimento (epoch)"], ["Batimento"], ["Último ciclo (epoch)"],
                                   ["Último ciclo"], ["Status"]], range_name="A1")
            try:
                self.ws.hide()
            except Exception:
                pass
        self.expira = cfg["cadeado_expira_min"] * 60

    # ----------------------------------------------------------------------
    # Lê A1:B30 da _Bot e devolve: dono atual, último batimento, último ciclo, status
    # e as gravações dos exports (linhas que começam com "gravacao_").
    # ----------------------------------------------------------------------
    def ler(self) -> dict:
        v = self.ws.get("A1:B30")
        col_b = {i + 1: (linha[1] if len(linha) > 1 else "") for i, linha in enumerate(v)}
        col_a = {i + 1: (linha[0] if linha else "") for i, linha in enumerate(v)}

        def num(x):
            try:
                return float(str(x).replace(",", "."))
            except ValueError:
                return 0.0
        grav = {}
        for i, a in col_a.items():
            if str(a).startswith("gravacao_") and col_b.get(i):
                grav[a[len("gravacao_"):]] = (i, col_b[i])
        return {
            "dono": col_b.get(1, ""), "batimento": num(col_b.get(2, 0)),
            "ultimo_ciclo": num(col_b.get(4, 0)), "status": col_b.get(6, ""), "gravacoes": grav,
        }

    # ----------------------------------------------------------------------
    # True se OUTRO notebook é o dono e deu sinal de vida há menos de 5 minutos.
    # ----------------------------------------------------------------------
    def dono_vivo(self, est) -> bool:
        return bool(est["dono"]) and est["dono"] != self.eu and time.time() - est["batimento"] < self.expira

    # ----------------------------------------------------------------------
    # Tenta virar o dono: escreve o próprio nome, espera 4s e confere.
    # Se dois notebooks tentarem juntos, fica quem escreveu por último (desempate).
    # ----------------------------------------------------------------------
    def tentar_pegar(self) -> bool:
        est = self.ler()
        if self.dono_vivo(est):
            return False
        self._escreve_batimento(dono=self.eu)
        time.sleep(4)  # se dois pegarem juntos, o último a escrever fica
        return self.ler()["dono"] == self.eu

    # ----------------------------------------------------------------------
    # "Batimento cardíaco": grava dono + hora atual em B1:B3 (e status em B6).
    # ----------------------------------------------------------------------
    def _escreve_batimento(self, dono=None, status=None):
        t = time.time()
        valores = [[dono if dono is not None else self.eu], [f"{t:.0f}"], [dt.datetime.now().strftime("%d/%m/%Y %H:%M:%S")]]
        self.ws.update(values=valores, range_name="B1:B3", value_input_option="RAW")
        if status is not None:
            self.ws.update(values=[[status]], range_name="B6", value_input_option="RAW")

    # ----------------------------------------------------------------------
    # Dá o batimento, mas antes confere se ainda é o dono. Se não for, avisa (PerdeuCadeado).
    # ----------------------------------------------------------------------
    def bater(self, status=None, conferir=True):
        if conferir:
            est = self.ler()
            if est["dono"] != self.eu:
                raise PerdeuCadeado(est["dono"])
        self._escreve_batimento(status=status)

    # ----------------------------------------------------------------------
    # Registra em B4:B5 a hora da última atualização. Como fica na planilha,
    # o intervalo de 12 min vale para todos os notebooks, mesmo se o dono mudar.
    # ----------------------------------------------------------------------
    def marcar_ciclo(self):
        t = time.time()
        self.ws.update(values=[[f"{t:.0f}"], [dt.datetime.now().strftime("%d/%m/%Y %H:%M:%S")]],
                       range_name="B4:B5", value_input_option="RAW")

    # ----------------------------------------------------------------------
    # Libera o cadeado (apaga o dono) ao fechar o app ou quando o login cai.
    # ----------------------------------------------------------------------
    def soltar(self, status="parado"):
        try:
            if self.ler()["dono"] == self.eu:
                self.ws.update(values=[[""]], range_name="B1", value_input_option="RAW")
                self.ws.update(values=[[f"{status} ({self.eu}, {agora_txt()})"]], range_name="B6",
                               value_input_option="RAW")
        except Exception:
            pass

    # --- gravações dos exports, compartilhadas entre notebooks ---
    # ----------------------------------------------------------------------
    # GRAVAÇÕES: o "passo a passo" de cada export fica salvo na _Bot (linha 10 em diante),
    # assim basta gravar uma vez e TODOS os notebooks usam.
    # ----------------------------------------------------------------------
    def ler_gravacao(self, exp_id):
        g = self.ler()["gravacoes"].get(exp_id)
        if not g:
            return None
        try:
            return json.loads(g[1])
        except Exception:
            return None

    def salvar_gravacao(self, exp_id, grav: dict):
        est = self.ler()
        if exp_id in est["gravacoes"]:
            linha = est["gravacoes"][exp_id][0]
        else:
            usadas = [i for i, _ in est["gravacoes"].values()]
            linha = max(usadas + [self.LINHA_GRAV - 1]) + 1
        self.ws.update(values=[[f"gravacao_{exp_id}", json.dumps(grav, ensure_ascii=False)]],
                       range_name=f"A{linha}:B{linha}", value_input_option="RAW")


# ----------------------------------------------------------------------------
# Navegador (Chrome/Edge do próprio notebook, perfil salvo do app)
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# NAVEGADOR: controla o Chrome (ou Edge) do notebook pelo Playwright.
# ----------------------------------------------------------------------
class Navegador:
    def __init__(self, pw, cfg):
        self.pw, self.cfg = pw, cfg
        self.ctx = None
        self.page = None
        self.oculto = None

    # ----------------------------------------------------------------------
    # Abre o navegador com o perfil próprio do robô (onde o login fica salvo).
    # Tenta o Chrome; se não der, o Edge. oculto=True = navegador invisível.
    # ----------------------------------------------------------------------
    def abrir(self, oculto: bool):
        if self.ctx is not None and self.oculto == oculto:
            return
        self.fechar()
        PERFIL.mkdir(parents=True, exist_ok=True)
        ultimo_erro = None
        for canal in ("chrome", "msedge"):
            try:
                self.ctx = self.pw.chromium.launch_persistent_context(
                    str(PERFIL), channel=canal, headless=oculto, accept_downloads=True,
                    no_viewport=not oculto, args=[] if oculto else ["--start-maximized"])
                break
            except Exception as e:
                ultimo_erro = e
        if self.ctx is None:
            raise RuntimeError(
                "Não consegui abrir o Chrome nem o Edge. Se o app já estiver aberto neste "
                f"notebook, feche a outra janela.\nDetalhe: {ultimo_erro}")
        self.oculto = oculto
        self.page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()

    # ----------------------------------------------------------------------
    # Fecha o navegador.
    # ----------------------------------------------------------------------
    def fechar(self):
        if self.ctx is not None:
            try:
                self.ctx.close()
            except Exception:
                pass
        self.ctx, self.page, self.oculto = None, None, None

    # ----------------------------------------------------------------------
    # Garante que existe uma aba aberta (se alguém fechou a aba ou a janela, reabre).
    # ----------------------------------------------------------------------
    def pagina_viva(self):
        """Devolve uma aba aberta (o usuário pode ter fechado a original)."""
        try:
            abertas = [p for p in self.ctx.pages if not p.is_closed()]
        except Exception:
            abertas = []
        if not abertas:
            try:
                self.page = self.ctx.new_page()
                self.page.goto(self.cfg["wms_url"], wait_until="domcontentloaded", timeout=60000)
            except Exception:
                # janela inteira foi fechada: reabre
                oculto = self.oculto
                self.fechar()
                self.abrir(oculto)
                self.page.goto(self.cfg["wms_url"], wait_until="domcontentloaded", timeout=60000)
        elif self.page is None or self.page.is_closed():
            self.page = abertas[-1]
        return self.page

    # ----------------------------------------------------------------------
    # Espera alguns milissegundos.
    # ----------------------------------------------------------------------
    def esperar(self, ms):
        try:
            self.pagina_viva().wait_for_timeout(ms)
        except Exception:
            time.sleep(ms / 1000)

    # --- requisições HTTP usando os cookies do navegador ---
    # ----------------------------------------------------------------------
    # Alguns "headers" (informações extras da requisição) eram cópias de cookies
    # (ex.: token de segurança). Aqui troca pelos valores ATUAIS dos cookies.
    # ----------------------------------------------------------------------
    def _headers_atuais(self, req: dict) -> dict:
        headers = dict(req.get("headers") or {})
        mapa = {h: c for h, c in (req.get("headers_de_cookie") or {}).items()
                if h.lower() not in HEADERS_NAO_COOKIE}
        if mapa:
            cookies = {c["name"]: c["value"] for c in self.ctx.cookies()}
            for h, nome_cookie in mapa.items():
                if nome_cookie in cookies:
                    headers[h] = cookies[nome_cookie]
        return headers

    # ----------------------------------------------------------------------
    # Faz uma chamada direta ao WMS usando os cookies (login) do navegador.
    # ----------------------------------------------------------------------
    def requisitar(self, req: dict, timeout_ms=120000):
        """Requisição 'por fora' da página, com os headers exatamente como foram gravados."""
        r = self.ctx.request.fetch(req["url"], method=req.get("metodo", "GET"),
                                   headers=self._headers_atuais(req), data=req.get("corpo"),
                                   timeout=timeout_ms, fail_on_status_code=False)
        return r.status, r.headers, r.body()

    # ----------------------------------------------------------------------
    # Deixa uma aba do WMS carregada antes de começar o ciclo.
    # ----------------------------------------------------------------------
    def preparar_wms(self):
        """Deixa uma aba do WMS carregada (o próprio site assina as chamadas feitas de dentro dela)."""
        p = self.pagina_viva()
        host = urlparse(self.cfg["wms_url"]).hostname or ""
        try:
            if host in (urlparse(p.url).hostname or ""):
                p.reload(wait_until="domcontentloaded", timeout=60000)
            else:
                p.goto(self.cfg["wms_url"], wait_until="domcontentloaded", timeout=60000)
        except Exception:
            pass
        self.esperar(4000)

    # ----------------------------------------------------------------------
    # Faz a chamada DE DENTRO da página do WMS, como se fosse o próprio site.
    # Tira os headers x-sap-* (assinaturas de segurança antigas) para o site gerar assinaturas novas.
    # ----------------------------------------------------------------------
    def requisitar_na_pagina(self, req: dict, timeout_ms=180000):
        """
        Faz a chamada de dentro da aba do WMS, como se fosse o próprio site.
        As assinaturas de segurança gravadas (x-sap-*) ficam de fora: o site gera novas.
        """
        headers = {k: v for k, v in self._headers_atuais(req).items()
                   if not k.lower().startswith("x-sap-") and k.lower() not in HEADERS_PROIBIDOS_XHR
                   and not k.lower().startswith("sec-")}
        r = self.pagina_viva().evaluate(JS_XHR, {
            "metodo": req.get("metodo", "GET"), "url": req["url"], "headers": headers,
            "corpo": req.get("corpo"), "timeout": timeout_ms})
        return r["status"], r["texto"].encode("utf-8")


# ----------------------------------------------------------------------
# Listas de headers que não devem ser copiados, e JS_XHR = pequeno código JavaScript
# executado dentro da página que faz a requisição e devolve status + resposta.
# ----------------------------------------------------------------------
HEADERS_NAO_COOKIE = {"referer", "origin", "user-agent", "accept", "accept-language"}
HEADERS_PROIBIDOS_XHR = {"referer", "origin", "user-agent", "priority", "accept-encoding",
                         "connection", "host", "cookie", "content-length"}
JS_XHR = """async (r) => await new Promise((ok) => {
  const x = new XMLHttpRequest();
  x.open(r.metodo, r.url, true);
  x.withCredentials = true;
  for (const [k, v] of Object.entries(r.headers)) { try { x.setRequestHeader(k, v); } catch (e) {} }
  x.timeout = r.timeout;
  x.onload = () => ok({status: x.status, texto: x.responseText || ''});
  x.onerror = () => ok({status: 0, texto: 'erro de rede'});
  x.ontimeout = () => ok({status: 0, texto: 'tempo esgotado'});
  x.send(r.corpo || null);
})"""


# ----------------------------------------------------------------------
# True se a URL atual parece ser a tela de login.
# ----------------------------------------------------------------------
def na_tela_login(url: str, cfg) -> bool:
    u = (url or "").lower()
    return any(p in u for p in cfg["palavras_tela_login"])


# ----------------------------------------------------------------------
# True se o navegador está numa página de erro (sem internet etc.).
# ----------------------------------------------------------------------
def pagina_de_erro(url: str) -> bool:
    u = (url or "").lower()
    return not u or u.startswith("about:") or u.startswith("chrome-error") or u.startswith("chrome:")


# ----------------------------------------------------------------------
# Abre o WMS e observa por ~12s se ele redireciona para o login.
# ----------------------------------------------------------------------
def esta_logado(nav: Navegador, cfg):
    """
    True  = logado
    False = está na tela de login (login caiu de verdade)
    None  = sem internet / WMS fora do ar (NÃO é problema de login)
    """
    p = nav.pagina_viva()
    try:
        p.goto(cfg["wms_url"], wait_until="domcontentloaded", timeout=60000)
    except Exception as e:
        txt = str(e)
        if "net::ERR" in txt or "Timeout" in txt or "timeout" in txt:
            return None
    # o WMS pode carregar e só depois redirecionar para o login
    for _ in range(8):
        nav.esperar(1500)
        url = nav.pagina_viva().url
        if na_tela_login(url, cfg):
            return False
        if pagina_de_erro(url):
            return None
    return True


# ----------------------------------------------------------------------
# Erro: sem internet / WMS fora do ar.
# ----------------------------------------------------------------------
class SemConexao(Exception):
    pass


# ----------------------------------------------------------------------
# NOVO (J4): EXPORT POR CLIQUE (sites fora do WMS, ex.: RH)
# O robô abre a página do config ("url"), espera o botão ("botao", ex.: "Exportar CSV")
# aparecer, clica e pega o arquivo que o site baixar. Não precisa gravar nada.
# ----------------------------------------------------------------------
class LoginSite(Exception):
    """O login de um site (que não é o WMS) caiu."""
    pass


def _botao(p, texto):
    return p.locator(f"button:has-text('{texto}'), a:has-text('{texto}'), [role=button]:has-text('{texto}')").first


def _site_logado(p, exp, cfg) -> bool:
    host = urlparse(exp["url"]).hostname or ""
    return host in (urlparse(p.url).hostname or "") and not na_tela_login(p.url, cfg)


def preparar_site(nav, exp, cfg, motivo=""):
    """Abre o site visível até o botão de exportar aparecer (ou seja, até estar logado)."""
    nav.abrir(oculto=False)
    p = nav.pagina_viva()
    try:
        p.bring_to_front()
        p.goto(exp["url"], wait_until="domcontentloaded", timeout=90000)
    except Exception:
        pass
    log(f"{motivo}=== {exp['nome']} ===")
    log(f"   Se pedir login, faça o login na janela que abriu. Eu sigo sozinho quando aparecer")
    log(f"   o botão \"{exp['botao']}\". (ENTER aqui = pular)")
    fim = time.time() + 15 * 60
    while time.time() < fim:
        nav.esperar(1500)
        if tecla_enter_apertada():
            return False
        try:
            p = nav.pagina_viva()
            if _site_logado(p, exp, cfg) and _botao(p, exp["botao"]).is_visible():
                log(f"✔ {exp['nome']}: página OK.")
                return True
        except Exception:
            pass
    log(f"✖ {exp['nome']}: não achei o botão \"{exp['botao']}\" em 15 min.")
    return False


def executar_clique(nav, exp, cfg) -> bytes:
    p = nav.pagina_viva()
    p.goto(exp["url"], wait_until="domcontentloaded", timeout=90000)
    botao = _botao(p, exp["botao"])
    try:
        botao.wait_for(state="visible", timeout=60000)
    except Exception:
        if not _site_logado(nav.pagina_viva(), exp, cfg):
            raise LoginSite(exp["nome"])
        raise RuntimeError(f"botão \"{exp['botao']}\" não apareceu na página")
    try:
        p.wait_for_load_state("networkidle", timeout=30000)   # espera a tabela carregar
    except Exception:
        pass
    nav.esperar(3000)
    with p.expect_download(timeout=cfg["espera_arquivo_max_s"] * 1000) as baixado:
        botao.click()
    return Path(baixado.value.path()).read_bytes()


# ----------------------------------------------------------------------
# Abre o navegador VISÍVEL no WMS para a pessoa logar.
# Segue sozinho quando ficar 5 checagens seguidas (~7,5s) dentro do WMS fora da tela de login,
# ou quando apertarem ENTER.
# ----------------------------------------------------------------------
def fazer_login(nav: Navegador, cfg, motivo: str = ""):
    nav.abrir(oculto=False)
    p = nav.pagina_viva()
    try:
        p.bring_to_front()
        p.goto(cfg["wms_url"], wait_until="domcontentloaded", timeout=60000)
    except Exception:
        pass
    host_wms = urlparse(cfg["wms_url"]).hostname or ""
    log(f"{motivo}Faça o login do WMS na janela que abriu.")
    log("   Assim que o login for detectado eu sigo sozinho (ou aperte ENTER aqui quando terminar).")
    seguidos = 0
    while True:
        nav.esperar(1500)
        url = nav.pagina_viva().url
        ok = not na_tela_login(url, cfg) and host_wms in (urlparse(url).hostname or "")
        seguidos = seguidos + 1 if ok else 0
        if seguidos >= 5 or tecla_enter_apertada():
            break
    log("✔ Login do WMS OK.")


# ----------------------------------------------------------------------------
# Gravação de um export (feito uma vez, na mão, pelo usuário)
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# MODO GRAVAÇÃO - headers que não são guardados (o navegador gera sozinho).
# ----------------------------------------------------------------------
HEADERS_FORA = {"cookie", "content-length", "host", "connection", "accept-encoding"}


# ----------------------------------------------------------------------
# Extrai de cada chamada capturada: URL, método, headers, corpo, status e resposta JSON.
# ----------------------------------------------------------------------
def _info_resposta(resp):
    req = resp.request
    try:
        headers = req.all_headers()
    except Exception:
        headers = dict(req.headers)
    try:
        ct = (resp.headers.get("content-type") or "").lower()
    except Exception:
        ct = ""
    corpo_resp, js = None, None
    try:
        corpo_resp = resp.body()
        if "json" in ct or corpo_resp[:1] in (b"{", b"["):
            js = json.loads(corpo_resp.decode("utf-8", "replace"))
    except Exception:
        pass
    return {
        "url": req.url, "metodo": req.method, "headers": headers, "corpo": req.post_data,
        "status": resp.status, "ct": ct, "json": js, "tamanho": len(corpo_resp or b""),
    }


# ----------------------------------------------------------------------
# Monta a "receita" de uma chamada para repetir depois, anotando quais headers
# eram iguais a cookies (para atualizá-los na hora de repetir).
# ----------------------------------------------------------------------
def _montar_req(info, cookies) -> dict:
    headers = {k: v for k, v in info["headers"].items()
               if k.lower() not in HEADERS_FORA and not k.startswith(":")}
    mapa = {}
    for h, v in headers.items():
        for c in cookies:
            if len(str(v)) >= 8 and c["value"] == v:
                mapa[h] = c["name"]
    return {"metodo": info["metodo"], "url": info["url"], "headers": headers,
            "corpo": info["corpo"], "headers_de_cookie": mapa}


# ----------------------------------------------------------------------
# GRAVA UM EXPORT: o robô "assiste" você exportar na mão e aprende a chamada.
# Escuta todas as chamadas que o site faz (até 20 min) e reconhece 2 tipos:
#   "direto" = a chamada de export já devolve o arquivo
#   "tarefa" = o export devolve um ID de tarefa; depois outra chamada com esse ID
#              devolve o link do arquivo (Central de tarefas)
# Se não reconhecer, salva a lista do que viu em gravacao_debug_<id>.json para análise.
# ----------------------------------------------------------------------
# ----------------------------------------------------------------------
# NOVO (J3): alguns painéis (ex.: Auditoria) só devolvem o CAMINHO do arquivo
# ("downloads/export/.../123456/arquivo.xlsx"); quem monta o link é o site ao clicar
# em Baixar. Na gravação o robô vê o link que o site abriu e guarda um "modelo"
# (link com {arquivo} no lugar do caminho). Na hora de rodar, pega o caminho novo
# na consulta da tarefa e encaixa no modelo.
# ----------------------------------------------------------------------
def achar_arquivo(js, task_id: str):
    """Procura no JSON um texto que é o caminho do arquivo da tarefa (contém o id e uma '/')."""
    if js is None:
        return None
    for c, v in folhas(js):
        if isinstance(v, str) and "/" in v and task_id in v and not v.startswith("http"):
            return str(c[-1]), v
    return None


def _modelo_link(url: str, arquivo: str):
    """Troca o caminho do arquivo dentro do link por {arquivo}. Devolve (modelo, corte, codificação)."""
    from urllib.parse import quote
    partes = arquivo.split("/")
    for corte in range(len(partes) - 1):           # do caminho mais completo para o menor
        pedaco = "/".join(partes[corte:])
        for cod, txt in (("puro", pedaco), ("url", quote(pedaco, safe="/")), ("url_total", quote(pedaco, safe=""))):
            if txt and txt in url:
                return url.replace(txt, "{arquivo}"), corte, cod
    return None


def _link_do_modelo(grav: dict, js):
    from urllib.parse import quote
    for c, v in folhas(js):
        if str(c[-1]) == grav["arquivo_chave"] and isinstance(v, str) and "/" in v:
            pedaco = "/".join(v.split("/")[grav.get("arquivo_corte", 0):])
            cod = grav.get("arquivo_cod", "puro")
            if cod == "url":
                pedaco = quote(pedaco, safe="/")
            elif cod == "url_total":
                pedaco = quote(pedaco, safe="")
            return grav["link_modelo"].replace("{arquivo}", pedaco)
    return None


def gravar_export(nav: Navegador, exp: dict, cfg) -> dict:
    nav.abrir(oculto=False)
    capturadas = []
    pedidos = []    # NOVO (J3): TODOS os endereços que o navegador abriu (inclusive o download)

    def ao_pedir(req):
        try:
            pedidos.append(req.url)
        except Exception:
            pass

    def ao_baixar(d):
        try:
            pedidos.append(d.url)
        except Exception:
            pass

    def nova_aba(pg):
        try:
            pg.on("download", ao_baixar)
        except Exception:
            pass

    nav.ctx.on("request", ao_pedir)
    nav.ctx.on("page", nova_aba)
    for pg in nav.ctx.pages:
        nova_aba(pg)

    def ao_responder(resp):
        try:
            if resp.request.resource_type in ("xhr", "fetch"):
                capturadas.append(resp)
        except Exception:
            pass

    nav.ctx.on("response", ao_responder)
    p = nav.pagina_viva()
    try:
        p.bring_to_front()
        p.goto(cfg["wms_url"], wait_until="domcontentloaded", timeout=60000)
    except Exception:
        pass

    print()
    log(f"=== GRAVAR EXPORT: {exp['nome']} ===")
    log(f"   1) Na janela do WMS, abra {exp['onde']}.")
    log("   2) Ajuste os filtros do jeito que o robô deve exportar.")
    log("   3) Clique em EXPORTAR e depois BAIXE o arquivo (Central de tarefas / Task center).")
    log("   Eu reconheço sozinho quando terminar. (ENTER aqui = desistir desta gravação)")

    candidatos = []    # exports que devolveram um id de tarefa
    debug = []
    vistas = 0
    pendente = None    # NOVO (J3): consulta da tarefa achada, esperando o clique em Baixar
    vistos_ped = 0
    fim = time.time() + 20 * 60
    try:
        while time.time() < fim:
            nav.esperar(500)
            if tecla_enter_apertada():
                break
            while vistas < len(capturadas):
                info = _info_resposta(capturadas[vistas])
                vistas += 1
                item = {k: info[k] for k in ("metodo", "url", "status", "ct", "tamanho")}
                url_l = info["url"].lower()
                if ("export" in url_l or "task" in url_l) and info["json"] is not None:
                    item["resposta"] = str(info["json"])[:2000]   # NOVO (J2): ajuda a diagnosticar
                debug.append(item)
                texto_req = info["url"] + " " + (info["corpo"] or "")

                # (a) esta chamada usa o id de algum export anterior e devolve um link -> é o "baixar"
                #     (o pedido de export mais antigo tem prioridade: listas de tarefas vêm depois)
                for cand_info, ids in candidatos:
                    achou = next(((c, v) for c, v in ids if re.search(rf"(?<![\w]){re.escape(str(v))}(?![\w])", texto_req)), None)
                    url_cam = achar_url(info["json"]) if info["json"] is not None else None
                    # NOVO (J2): no Painel de Auditoria o "Baixar" abre o link direto (sem chamada).
                    # Então também vale a CONSULTA da tarefa pelo ID (ex.: list_for_portal?task_ids=...),
                    # mesmo que o link ainda não esteja pronto: na hora de rodar, o robô repete essa
                    # consulta até o link aparecer.
                    outra_chamada = urlparse(info["url"]).path != urlparse(cand_info["url"]).path
                    if achou and outra_chamada and info["json"] is not None and resposta_ok(info["json"]) \
                            and not url_cam and pendente is None:
                        # NOVO (J3): sem link na resposta -> espera o clique em Baixar para aprender o link
                        pendente = {"export": cand_info, "achou": achou, "baixar": info,
                                    "task_id": str(achou[1]), "arquivo": achar_arquivo(info["json"], str(achou[1]))}
                        log("   ...vi a consulta da tarefa. Agora abra a pranchetinha (tarefas), espere ficar")
                        log("      PRONTO e clique em BAIXAR na tarefa que acabou de criar.")
                        break
                    if achou and outra_chamada and url_cam and resposta_ok(info["json"]):
                        cookies = nav.ctx.cookies()
                        log("✔ Export gravado.")
                        return {
                            "tipo": "tarefa", "gravado_em": time.time(),
                            "export": _montar_req(cand_info, cookies),
                            "id_caminho": list(achou[0]), "id_gravado": str(achou[1]),
                            "baixar": _montar_req(info, cookies), "url_caminho": url_cam,
                        }

                # (b) chamada de export
                caminho_l = urlparse(url_l).path
                eh_consulta = re.search(r"(list|query|search|status|progress|count|record)", caminho_l.rsplit("/", 1)[-1])
                if "export" in caminho_l and info["status"] == 200 and not eh_consulta:
                    if info["json"] is None and info["tamanho"] > 500:
                        log("✔ Export gravado (arquivo vem direto).")
                        return {"tipo": "direto", "gravado_em": time.time(),
                                "export": _montar_req(info, nav.ctx.cookies())}
                    if info["json"] is not None and resposta_ok(info["json"]):
                        ids = [(c, v) for c, v in folhas(info["json"])
                               if len(str(v)) >= 5 and re.search(r"\d", str(v))
                               and not str(v).lower().startswith("http")]
                        if ids:
                            candidatos.append((info, ids))
                            log(f"   ...vi o pedido de export ({urlparse(info['url']).path}). Agora baixe o arquivo.")

                # NOVO (J3): guarda o caminho do arquivo quando aparecer em qualquer resposta
                if pendente and not pendente["arquivo"]:
                    pendente["arquivo"] = achar_arquivo(info["json"], pendente["task_id"])

            # NOVO (J3): procura o link que o site abriu ao clicar em Baixar
            while pendente and vistos_ped < len(pedidos):
                url_ped = pedidos[vistos_ped]
                vistos_ped += 1
                if pendente["task_id"] not in url_ped:
                    continue
                debug.append({"pedido_com_id": url_ped[:500]})
                if not pendente["arquivo"]:
                    continue
                mod = _modelo_link(url_ped, pendente["arquivo"][1])
                if mod:
                    cookies = nav.ctx.cookies()
                    log("✔ Export gravado (link do arquivo aprendido).")
                    return {
                        "tipo": "tarefa", "gravado_em": time.time(),
                        "export": _montar_req(pendente["export"], cookies),
                        "id_caminho": list(pendente["achou"][0]), "id_gravado": pendente["task_id"],
                        "baixar": _montar_req(pendente["baixar"], cookies), "url_caminho": None,
                        "link_modelo": mod[0], "arquivo_corte": mod[1], "arquivo_cod": mod[2],
                        "arquivo_chave": pendente["arquivo"][0],
                    }
    finally:
        for evento, f in (("response", ao_responder), ("request", ao_pedir), ("page", nova_aba)):
            try:
                nav.ctx.remove_listener(evento, f)
            except Exception:
                pass
    if pendente:
        debug.append({"pendente_arquivo": pendente["arquivo"], "task_id": pendente["task_id"]})

    arq = DADOS / f"gravacao_debug_{exp['id']}.json"
    try:
        arq.write_text(json.dumps(debug, ensure_ascii=False, indent=1), encoding="utf-8")
    except Exception:
        pass
    log(f"✖ Não consegui reconhecer o export de {exp['nome']}. Lista do que vi salva em {arq}")
    return None


# ----------------------------------------------------------------------------
# Repetir um export gravado
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# REPETIR UM EXPORT GRAVADO
# Copia a receita gravada trocando as datas pelas de hoje e (se pedido) o ID antigo pelo novo.
# ----------------------------------------------------------------------
# NOVO: "agora" permite montar a chamada para outro dia (ex.: ontem = agora - 24h).
def _preparar(req: dict, grav_em: float, troca=None, agora=None) -> dict:
    novo = dict(req)
    novo["url"] = ajustar_datas(req["url"], grav_em, agora)
    novo["corpo"] = ajustar_datas(req.get("corpo"), grav_em, agora)
    if troca:
        antigo, atual = troca
        padrao = re.compile(rf"(?<![\w]){re.escape(antigo)}(?![\w])")
        novo["url"] = padrao.sub(atual, novo["url"])
        if novo["corpo"]:
            novo["corpo"] = padrao.sub(atual, novo["corpo"])
    return novo


# ----------------------------------------------------------------------
# Tenta transformar a resposta em JSON; se não for JSON, devolve None.
# ----------------------------------------------------------------------
def _json(corpo: bytes):
    try:
        return json.loads(corpo.decode("utf-8", "replace"))
    except Exception:
        return None


# ----------------------------------------------------------------------
# Detecta gravações erradas da versão 2.0 (que pegaram a "lista de tarefas" no lugar do export).
# ----------------------------------------------------------------------
def gravacao_suspeita(grav: dict) -> bool:
    """Gravações da v2.0 que pegaram a 'lista de tarefas' no lugar do export."""
    ultimo = urlparse(grav.get("export", {}).get("url", "")).path.rsplit("/", 1)[-1].lower()
    return bool(re.search(r"(list|query|search|status|progress|count|record)", ultimo))


# ----------------------------------------------------------------------
# Faz a chamada: primeiro de dentro da página; se falhar, direto com os headers gravados.
# Só diz que o login caiu se os DOIS jeitos forem barrados (401/403).
# ----------------------------------------------------------------------
def _chamar(nav: Navegador, req: dict):
    """
    Tenta de dentro da página do WMS; se não der, repete com os headers gravados.
    Só acusa problema de login se os DOIS jeitos forem barrados (401/403).
    """
    caminho = urlparse(req["url"]).path
    st1, corpo1 = 0, b""
    try:
        st1, corpo1 = nav.requisitar_na_pagina(req)
        j = _json(corpo1)
        if st1 == 200 and (j is None or resposta_ok(j)):
            return st1, corpo1
    except Exception as e:
        corpo1 = str(e).encode()
    st2, _, corpo2 = nav.requisitar(req)
    j2 = _json(corpo2)
    if st2 == 200 and (j2 is None or resposta_ok(j2)):
        return st2, corpo2
    if st1 in (401, 403) and st2 in (401, 403):
        raise SessaoExpirada(f"HTTP {st1}/{st2} em {caminho}: {corpo2[:150]!r}")
    if st1 != 200 or st2 != 200:
        log(f"   WMS respondeu {st1} (pela página) / {st2} (direto) em {caminho}")
    return st2, corpo2


# ----------------------------------------------------------------------
# EXECUTA UM EXPORT e devolve o arquivo:
#   tipo "direto": uma chamada e pronto
#   tipo "tarefa": 1) pede o export (até 3 tentativas, 20s entre elas)
#                  2) pega o ID da nova tarefa
#                  3) consulta a cada 5s até aparecer o link (máx. 5 min)
#                  4) baixa o arquivo pelo link
# ----------------------------------------------------------------------
def executar_export(nav: Navegador, grav: dict, cfg, bater=lambda: None, agora=None) -> bytes:
    if gravacao_suspeita(grav):
        raise RuntimeError("gravação antiga apontando para a lista de tarefas - regrave este export")
    req = _preparar(grav["export"], grav["gravado_em"], agora=agora)

    if grav["tipo"] == "direto":
        status, _, corpo = nav.requisitar(req)
        if status in (401, 403):
            raise SessaoExpirada(f"HTTP {status}")
        j = _json(corpo)
        if j is not None:
            raise RuntimeError(f"WMS respondeu: {str(j)[:300]}")
        return corpo

    j = None
    for tentativa in range(3):
        status, corpo = _chamar(nav, req)
        j = _json(corpo)
        if resposta_ok(j):
            break
        if "invalid current station" in str(j):     # NOVO (J6)
            cs = pegar(j, ["data", "current_station"]) or {}
            raise EstacaoErrada(f"{cs.get('station_name')} (id {cs.get('station_id')})")
        log(f"   WMS recusou o export (tentativa {tentativa + 1}/3): {str(j)[:120]}")
        bater()
        nav.esperar(20000)
    if not resposta_ok(j):
        raise RuntimeError(f"export recusado: {str(j)[:300]}")
    task_id = pegar(j, grav["id_caminho"])
    if task_id in (None, "", 0):
        cam = next((list(c) for c, v in folhas(j) if str(c[-1]).lower() in ("task_id", "taskid", "fms_task_id") and v), None)
        task_id = pegar(j, cam) if cam else None
    if task_id in (None, "", 0):
        raise RuntimeError(f"resposta sem id de tarefa: {str(j)[:300]}")
    if str(task_id) == str(grav["id_gravado"]):
        raise RuntimeError("o WMS devolveu a tarefa antiga da gravação - regrave este export")

    req_baixar = _preparar(grav["baixar"], grav["gravado_em"], troca=(grav["id_gravado"], str(task_id)), agora=agora)
    fim = time.time() + cfg["espera_arquivo_max_s"]
    ultimo = None
    veio_pagina = False
    while time.time() < fim:
        nav.esperar(5000)
        bater()
        status, corpo = _chamar(nav, req_baixar)
        j2 = _json(corpo)
        ultimo = j2
        # NOVO (K1): junta TODOS os links possíveis (gravado, modelo e qualquer http da resposta)
        links = []
        if j2 is not None:
            link = pegar(j2, grav["url_caminho"]) if grav.get("url_caminho") else None
            if isinstance(link, str) and link.startswith("http"):
                links.append(link)
            if grav.get("link_modelo"):
                links.append(_link_do_modelo(grav, j2))   # NOVO (J3)
            cam = achar_url(j2)
            links.append(pegar(j2, cam) if cam else None)
        links = [l for i, l in enumerate(links) if l and l not in links[:i]]
        for link in links:
            st, _, arquivo = nav.requisitar({"url": link, "metodo": "GET"}, timeout_ms=300000)
            if st != 200 or not arquivo:
                continue
            if eh_pagina_web(arquivo):
                veio_pagina = True        # NOVO (K1): página do site no lugar da planilha
                continue
            if arquivo[:1] == b"{" and len(arquivo) < 5000:
                continue
            return arquivo
        if links:
            log("   arquivo ainda não disponível; tento de novo...")
    if veio_pagina:
        raise RuntimeError("o link do arquivo devolveu uma PÁGINA do WMS, não a planilha - "
                           "regrave este export (ENTER na tela do robô: R + ENTER e escolha este export)")
    raise RuntimeError(f"arquivo não ficou pronto em {cfg['espera_arquivo_max_s']}s: {str(ultimo)[:300]}")


# ----------------------------------------------------------------------------
# Ciclo
# ----------------------------------------------------------------------------

# ----------------------------------------------------------------------
# CICLO
# Para cada export: usa a gravação salva na _Bot; se não existir (ou pediram regravar),
# pede para você gravar fazendo o export na mão.
# ----------------------------------------------------------------------
def garantir_gravacoes(nav, cfg, cadeado, regravar=False):
    gravacoes = {}
    for exp in cfg["exports"]:
        if exp.get("tipo") == "clique":            # NOVO (J4)
            if preparar_site(nav, exp, cfg):
                gravacoes[exp["id"]] = {"tipo": "clique"}
            continue
        refazer = regravar is True or (isinstance(regravar, set) and exp["id"] in regravar)
        grav = None if refazer else cadeado.ler_gravacao(exp["id"])
        if grav and grav.get("tipo") == "tarefa" and not grav.get("url_caminho") and not grav.get("link_modelo"):
            log(f"A gravação de {exp['nome']} não tem o link do arquivo (versão J2). Vamos regravar.")
            grav = None
        if grav and gravacao_suspeita(grav):
            log(f"A gravação de {exp['nome']} é da versão antiga (pegou a lista de tarefas). Vamos regravar.")
            grav = None
        while grav is None:
            grav = gravar_export(nav, exp, cfg)
            if grav is None:
                r = input(f"Tentar gravar {exp['nome']} de novo? (S/n) ").strip().lower()
                if r == "n":
                    break
        if grav:
            cadeado.salvar_gravacao(exp["id"], grav)
            gravacoes[exp["id"]] = grav
    return gravacoes


# ----------------------------------------------------------------------
# UMA RODADA DE ATUALIZAÇÃO:
# Ordem: Produtividade -> CPT -> WS (o WS é o mais pesado, vai por último).
# Para cada um: baixa o arquivo -> lê as linhas -> grava na aba -> registra no log.
# Se um der erro, os outros continuam (erro vai para erros.txt).
# Se TODOS falharem, verifica se foi o login ou a internet.
# ----------------------------------------------------------------------
# ----------------------------------------------------------------------
# NOVO (J6): CONFERÊNCIA DA ESTAÇÃO
# O export do WMS não manda a estação: o WMS usa a "estação atual" da sessão de login.
# Se a sessão estiver em outra estação (ex.: "admin" depois de logar de novo), o export
# vem VAZIO ou é recusado ("invalid current station"). Antes de exportar o robô confere.
# ----------------------------------------------------------------------
class EstacaoErrada(Exception):
    pass


URL_ESTACAO = "/api/estacao_atual"


def estacao_atual(nav, cfg, gravacoes):
    """Devolve (station_id, station_name) da sessão, ou (None, None) se não deu para ler."""
    base = next((g["export"] for g in gravacoes.values() if isinstance(g, dict) and g.get("export")), None)
    headers = {k: v for k, v in (base or {}).get("headers", {}).items() if k.lower() != "content-type"}
    req = {"metodo": "GET", "url": cfg["wms_url"].rstrip("/") + URL_ESTACAO, "headers": headers,
           "headers_de_cookie": (base or {}).get("headers_de_cookie") or {}, "corpo": None}
    j = None
    try:
        st, corpo = nav.requisitar_na_pagina(req, timeout_ms=30000)
        j = _json(corpo) if st == 200 else None
    except Exception:
        pass
    if j is None or not resposta_ok(j):
        try:
            st, _, corpo = nav.requisitar(req, timeout_ms=30000)
            j = _json(corpo) if st == 200 else None
        except Exception:
            j = None
    if j is None or not resposta_ok(j):
        return None, None
    sid = next((v for c, v in folhas(j) if str(c[-1]).lower() == "station_id"), None)
    nome = next((v for c, v in folhas(j) if str(c[-1]).lower() == "station_name"), None)
    return sid, nome


def conferir_estacao(nav, cfg, gravacoes):
    """Levanta EstacaoErrada se a sessão do WMS estiver em outra estação."""
    esperado = cfg.get("estacao_id")
    if not esperado:
        return
    sid, nome = estacao_atual(nav, cfg, gravacoes)
    if sid is None:
        log("   Aviso: não consegui ler a estação atual do WMS; sigo mesmo assim.")
        return
    if str(sid) != str(esperado):
        raise EstacaoErrada(f"{nome} (id {sid})")


def esperar_estacao_certa(nav, cfg, gravacoes, atual: str):
    """Abre o WMS visível e espera a pessoa trocar para a estação certa (máx. 15 min)."""
    certa = cfg.get("estacao_nome") or f"id {cfg.get('estacao_id')}"
    nav.abrir(oculto=False)
    p = nav.pagina_viva()
    try:
        p.bring_to_front()
        p.goto(cfg["wms_url"], wait_until="domcontentloaded", timeout=60000)
    except Exception:
        pass
    log(f"✖ O WMS está na estação {atual}. Troque para {certa} na janela que abriu.")
    log("   Eu sigo sozinho quando a estação estiver certa. (ENTER aqui = pular)")
    fim = time.time() + 15 * 60
    while time.time() < fim:
        nav.esperar(5000)
        if tecla_enter_apertada():
            return False
        sid, nome = estacao_atual(nav, cfg, gravacoes)
        if sid is not None and str(sid) == str(cfg.get("estacao_id")):
            log(f"✔ Estação OK: {nome}.")
            return True
    log("✖ A estação não foi trocada em 15 min.")
    return False


def ids_na_vez(cfg, gravacoes, desde: float, pendentes=()) -> set:
    """NOVO (J6): exports que rodam agora = horário deles passou OU falharam e estão em nova tentativa."""
    return {e["id"] for e in cfg["exports"]
            if e["id"] in gravacoes and (e["id"] in pendentes or export_na_vez(cfg, e, desde))}


def rodar_ciclo(nav, gc, cfg, cadeado, gravacoes, ids: set) -> set:
    """Roda os exports de `ids`. Devolve o conjunto dos que falharam."""
    cadeado.marcar_ciclo()
    nav.preparar_wms()
    cache = {}
    resumo, falhas = [], set()
    vazios = []                # NOVO (J7): exports que vieram sem nenhuma linha em todos os dias
    na_vez = [e for e in cfg["exports"] if e["id"] in ids]
    login_site = None
    # NOVO (J6): antes de qualquer export do WMS (e na verificação de hora em hora), confere a estação
    if not na_vez or any(e.get("tipo") != "clique" for e in na_vez):
        conferir_estacao(nav, cfg, gravacoes)
    if not na_vez:
        # NOVO (J6): rodada de hora em hora sem export agendado -> só confere se o login segue ativo
        estado = esta_logado(nav, cfg)
        if estado is False:
            raise SessaoExpirada("login caiu (verificação de hora em hora)")
        if estado is None:
            raise SemConexao("sem conexão com o WMS")
        log("✔ Verificação de hora em hora: login do WMS ativo, nenhum export agendado agora.")
        cadeado.bater(status=f"ok {agora_txt()} - verificação (nenhum export agendado)")
        return falhas
    # o WS é o mais pesado (planilha lenta): vai por último para não segurar os outros
    ordem = sorted(cfg["exports"], key=lambda e: {"prod": 0, "cpt": 1, "ws": 2}.get(e["id"], 1))
    for exp in ordem:
        grav = gravacoes.get(exp["id"])
        if not grav or exp not in na_vez:
            continue
        cadeado.bater(status=f"atualizando {exp['nome']}...")
        t0 = time.time()
        try:
            if exp.get("tipo") == "clique":            # NOVO (J4): outro site, clica e baixa
                arquivo = executar_clique(nav, exp, cfg)
                linhas = ler_tabela(arquivo)
                gravar_na_aba(gc, exp["planilha"], exp["aba"], linhas, cache)
                msg = f"{exp['nome']}: {max(len(linhas) - 1, 0)} linhas ({time.time() - t0:.0f}s)"
            elif exp.get("modo") == "acumular":
                # NOVO: exporta cada dia pedido em "dias" (0 = hoje, 1 = ontem) e ACUMULA na aba
                partes, total_linhas = [], 0
                for d in sorted(exp.get("dias", [0]), reverse=True):
                    rotulo = {0: "hoje", 1: "ontem"}.get(d, f"{d} dias atrás")
                    cadeado.bater(status=f"atualizando {exp['nome']} ({rotulo})...")
                    arquivo = executar_export(nav, grav, cfg, bater=lambda: cadeado.bater(conferir=False),
                                              agora=time.time() - d * 86400)
                    linhas = ler_tabela(arquivo)
                    novas, atual = acumular_na_aba(gc, exp["planilha"], exp["aba"], linhas, cache,
                                                   exp.get("chave"))
                    partes.append(f"{rotulo}: {max(len(linhas) - 1, 0)} no arquivo, {novas} novas, {atual} atualizadas")
                    total_linhas += max(len(linhas) - 1, 0)
                msg = f"{exp['nome']}: " + " | ".join(partes) + f" ({time.time() - t0:.0f}s)"
                if total_linhas == 0:
                    # NOVO (J7): zero em todos os dias quase sempre é o WMS na estação errada, e não falta de
                    # auditoria. Não marca "ok": entra nas falhas para o loop tentar de novo em 4 min.
                    # Nada é apagado na planilha (o modo "acumular" só acrescenta).
                    falhas.add(exp["id"])
                    vazios.append(exp["nome"])
                    log(f"⚠ {msg}")
                    log(f"   {exp['nome']} veio VAZIO em todos os dias. Confira se a estação do WMS é "
                        f"{cfg.get('estacao_nome') or cfg.get('estacao_id')}.")
                    continue
            else:
                arquivo = executar_export(nav, grav, cfg, bater=lambda: cadeado.bater(conferir=False))
                linhas = ler_tabela(arquivo)
                gravar_na_aba(gc, exp["planilha"], exp["aba"], linhas, cache)
                msg = f"{exp['nome']}: {max(len(linhas) - 1, 0)} linhas ({time.time() - t0:.0f}s)"
            log("✔ " + msg)
            resumo.append(msg)
        except (PerdeuCadeado, EstacaoErrada):
            raise
        except LoginSite as e:
            falhas.add(exp["id"])
            login_site = (exp, e)
            log(f"✖ {exp['nome']}: o login deste site caiu.")
        except Exception as e:
            # um export com problema não derruba os outros; login só é checado no fim
            falhas.add(exp["id"])
            log(f"✖ {exp['nome']}: {e}")
            with open(DADOS / "erros.txt", "a", encoding="utf-8") as f:
                f.write(f"\n[{agora_txt()}] {exp['nome']}\n{traceback.format_exc()}\n")
    if login_site:
        cadeado.bater(status=f"login de {login_site[0]['nome']} caiu {agora_txt()}")
        raise login_site[1]
    if na_vez and len(falhas) == len(na_vez):
        # tudo falhou: descobre se foi o login ou a internet
        estado = esta_logado(nav, cfg)
        if estado is False:
            raise SessaoExpirada("login caiu")
        if estado is None:
            raise SemConexao("sem conexão com o WMS")
    if vazios:
        # NOVO (J7): o portal só considera a rodada pronta quando o status começa com "ok"
        cadeado.bater(status=f"vazio {agora_txt()} - confira a estação do WMS: " + "; ".join(vazios + resumo))
        return falhas
    cadeado.bater(status=f"ok {agora_txt()} - " + "; ".join(resumo) if resumo else f"erro {agora_txt()}")
    return falhas


# ----------------------------------------------------------------------
# NOVO (J6): novas tentativas só dos exports que falharam (antes a rodada inteira era refeita
# a cada 4 min, inclusive o que já tinha dado certo). Desiste após MAX_TENTATIVAS e espera
# o próximo horário normal.
# ----------------------------------------------------------------------
MAX_TENTATIVAS = 5


# ----------------------------------------------------------------------
# No Windows, clicar na tela preta "congela" o programa (modo de seleção).
# Isto desliga esse comportamento para o robô não parar sem querer.
# ----------------------------------------------------------------------
def desligar_pausa_do_console():
    """No console clássico do Windows, clicar na janela pausa o programa. Desliga isso."""
    try:
        import ctypes
        k = ctypes.windll.kernel32
        h = k.GetStdHandle(-10)
        modo = ctypes.c_uint32()
        if k.GetConsoleMode(h, ctypes.byref(modo)):
            k.SetConsoleMode(h, (modo.value & ~0x0040) | 0x0080)
    except Exception:
        pass


def manter_acordado():
    """Impede o Windows de suspender o notebook por inatividade enquanto o robô
    estiver aberto (a tela ainda pode apagar). Fechar a tampa ou suspender na mão
    continua suspendendo. Vale até o robô fechar."""
    try:
        import ctypes
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
        if ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED):
            log("Notebook não vai suspender por inatividade enquanto o robô estiver aberto.")
    except Exception:
        pass


# ----------------------------------------------------------------------
# LOOP INFINITO do robô:
#   1. Se outro notebook é o dono e está vivo -> espera 60s e verifica de novo
#   2. Tenta pegar o cadeado
#   3. Espera o próximo horário do config.json ("horarios") ou os 12 min (dando batimento a cada 30s)
#   4. Roda o ciclo
#   Tratamento de problemas:
#   - outro notebook assumiu -> volta a esperar
#   - sem internet -> tenta de novo em 1 min
#   - login caiu -> confirma, libera o cadeado, mostra pop-up e abre a tela de login
#   - erro inesperado -> registra em erros.txt e tenta em 1 min
# ----------------------------------------------------------------------
def loop_principal(nav, gc, cfg, cadeado, gravacoes):
    avisou_espera = ""
    pendentes = set()          # exports que falharam e aguardam nova tentativa
    tentativas = 0
    proxima_tentativa = 0.0

    def registrar_falhas(ids, espera_s):
        nonlocal pendentes, tentativas, proxima_tentativa
        if ids is None:        # o erro aconteceu fora de uma rodada: nada a refazer
            return
        if not ids:
            pendentes, tentativas = set(), 0
            return
        tentativas += 1
        nomes = ", ".join(e["nome"] for e in cfg["exports"] if e["id"] in ids)
        if tentativas > MAX_TENTATIVAS:
            log(f"✖ Desisti de {nomes} após {MAX_TENTATIVAS} tentativas. Volta no próximo horário.")
            pendentes, tentativas = set(), 0
            return
        pendentes = set(ids)
        proxima_tentativa = time.time() + espera_s
        log(f"   Nova tentativa de {nomes} em {espera_s / 60:.0f} min ({tentativas}/{MAX_TENTATIVAS}).")

    def segundos_ate_proxima():
        espera = segundos_ate_rodar(cfg, cadeado.ler()["ultimo_ciclo"])
        if pendentes:
            espera = min(espera, proxima_tentativa - time.time())
        return espera

    while True:
        ids = None             # exports da rodada atual (para saber o que refazer se der erro)
        try:
            est = cadeado.ler()
            if cadeado.dono_vivo(est):
                if avisou_espera != est["dono"]:
                    log(f"⏸ Já tem robô atualizando em: {est['dono']}. Este fica em espera e assume se ele parar.")
                    avisou_espera = est["dono"]
                time.sleep(60)
                continue
            if not cadeado.tentar_pegar():
                continue
            if avisou_espera or est["dono"] != cadeado.eu:
                log("▶ Este notebook assumiu as atualizações.")
            avisou_espera = ""

            espera = segundos_ate_proxima()
            if espera > 0:
                quando = dt.datetime.fromtimestamp(time.time() + espera).strftime("%d/%m %H:%M")
                log(f"   Próxima rodada às {quando} (daqui {espera / 60:.0f} min).")
            while espera > 0:
                time.sleep(min(30, espera))
                cadeado.bater()
                espera = segundos_ate_proxima()

            ids = ids_na_vez(cfg, gravacoes, cadeado.ler()["ultimo_ciclo"], pendentes)
            log("— Atualizando: " + (", ".join(e["nome"] for e in cfg["exports"] if e["id"] in ids)
                                    or "verificação de hora em hora") + " —")
            falhas = rodar_ciclo(nav, gc, cfg, cadeado, gravacoes, ids)
            registrar_falhas(falhas, 240)

        except PerdeuCadeado as e:
            log(f"⏸ Outro notebook ({e}) assumiu. Este volta para a espera.")
            pendentes, tentativas = set(), 0
        except LoginSite as e:
            # NOVO (J4): login de outro site (ex.: RH) caiu
            exp = next(x for x in cfg["exports"] if x["nome"] == str(e))
            cadeado.soltar(status=f"login de {exp['nome']} caiu")
            popup("Automação - login caiu",
                  f"O login de {exp['nome']} caiu.\n\nClique OK e faça o login na janela que vai abrir.")
            preparar_site(nav, exp, cfg, motivo="Login caiu. ")
            nav.abrir(oculto=cfg["navegador_oculto"])
            registrar_falhas(ids, 0)
        except EstacaoErrada as e:
            # NOVO (J6): sessão do WMS em outra estação -> export viria vazio
            cadeado.soltar(status=f"WMS na estação errada: {e}")
            popup("Automação WMS - estação errada",
                  f"O WMS está na estação {e}.\n\nClique OK e troque para "
                  f"{cfg.get('estacao_nome') or cfg.get('estacao_id')} na janela que vai abrir.")
            esperar_estacao_certa(nav, cfg, gravacoes, str(e))
            nav.abrir(oculto=cfg["navegador_oculto"])
            registrar_falhas(ids, 0)
        except SemConexao:
            log("✖ Sem conexão com o WMS (internet caiu?). Tento de novo em 1 min.")
            registrar_falhas(ids, 60)
            time.sleep(60)
        except SessaoExpirada as e:
            # confirma antes de incomodar: pode ter sido só a internet oscilando
            estado = esta_logado(nav, cfg)
            if estado is True:
                log(f"   Aviso do WMS ({e}), mas o login continua ativo. Sigo normal.")
                registrar_falhas(ids, 30)
                time.sleep(30)
                continue
            if estado is None:
                log("✖ Sem conexão com o WMS (internet caiu?). Tento de novo em 1 min.")
                registrar_falhas(ids, 60)
                time.sleep(60)
                continue
            cadeado.soltar(status="login do WMS caiu")
            log("✖ O login do WMS caiu. Liberei a vez para outro notebook enquanto você loga de novo.")
            popup("Automação WMS - login caiu",
                  "O login do WMS caiu.\n\nClique OK e faça o login de novo na janela que vai abrir.")
            fazer_login(nav, cfg, motivo="Login caiu. ")
            nav.abrir(oculto=cfg["navegador_oculto"])
            registrar_falhas(ids, 0)
        except KeyboardInterrupt:
            raise
        except Exception as e:
            log(f"✖ Erro inesperado: {e}. Tento de novo em 1 min.")
            with open(DADOS / "erros.txt", "a", encoding="utf-8") as f:
                f.write(f"\n[{agora_txt()}] loop\n{traceback.format_exc()}\n")
            registrar_falhas(ids, 60)
            time.sleep(60)


# ----------------------------------------------------------------------
# PONTO DE PARTIDA (o que acontece ao abrir o app):
#   1. Prepara a tela e lê as configurações
#   2. Conecta no Google Sheets (se o Google estiver fora, tenta a cada 1 min)
#   3. Abre o navegador escondido e verifica se já está logado no WMS
#      - logado: pede ENTER (ou R + ENTER para regravar exports)
#      - não logado: abre a janela para logar
#   4. Garante que os 3 exports estão gravados
#   5. Entra no loop principal
#   Ao fechar (Ctrl+C): libera o cadeado e fecha o navegador.
# ----------------------------------------------------------------------
def main():
    DADOS.mkdir(parents=True, exist_ok=True)
    os.system("")  # habilita acentos/cores no console do Windows
    desligar_pausa_do_console()
    print("=" * 64)
    print(f"  Automação WMS v{VERSAO} - exports do WMS -> Google Sheets")
    print("=" * 64)
    cfg = carregar_config()
    manter_acordado()

    log("Conectando no Google Sheets...")
    for tentativa in range(1, 1000):
        try:
            gc = conectar_google()
            cadeado = Cadeado(gc, cfg)
            break
        except FileNotFoundError:
            raise
        except Exception as e:
            # Google fora do ar (503 etc.) não fecha o app: espera e tenta de novo
            log(f"   Google indisponível ({str(e)[:80]}). Tento de novo em 1 min (tentativa {tentativa})...")
            time.sleep(60)
    log(f"Este notebook: {cadeado.eu}")

    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        nav = Navegador(pw, cfg)
        try:
            log("Verificando login do WMS...")
            nav.abrir(oculto=True)
            regravar = False
            estado = esta_logado(nav, cfg)
            while estado is None:
                log("Sem conexão com o WMS (internet?). Tento de novo em 30s...")
                time.sleep(30)
                estado = esta_logado(nav, cfg)
            if estado:
                log("✔ Você já está logado no WMS.")
                # NOVO (J5): com "iniciar_sozinho": true no config, não espera ENTER (abre com o Windows)
                if cfg.get("iniciar_sozinho"):
                    log("   Iniciando sozinho (iniciar_sozinho = true no config.json).")
                    r = ""
                else:
                    r = input("Pressione ENTER para continuar (ou R + ENTER para regravar os exports): ")
                if r.strip().lower().startswith("r"):   # aceita "r", "R" ou "rrrr" (tecla segurada)
                    for i, exp in enumerate(cfg["exports"], 1):
                        print(f"   {i} = {exp['nome']}")
                    esc = input("Quais regravar? (ex.: 3  ou  1,3  — ENTER = todos): ").strip()
                    nums = {int(x) for x in re.findall(r"\d+", esc)}
                    regravar = {e["id"] for i, e in enumerate(cfg["exports"], 1) if i in nums} if nums else True
            else:
                log("Nenhum login do WMS encontrado neste notebook.")
                fazer_login(nav, cfg)

            gravacoes = garantir_gravacoes(nav, cfg, cadeado, regravar=regravar)
            if not gravacoes:
                log("Nenhum export gravado. Encerrando.")
                return
            nav.abrir(oculto=cfg["navegador_oculto"])
            if cfg.get("de_hora_em_hora"):
                quando = "de hora em hora"
            elif todos_horarios(cfg):
                quando = "nos horários " + ", ".join(todos_horarios(cfg))
            else:
                quando = f"a cada {cfg['intervalo_min']} min"
            log(f"Rodando. Atualiza {quando}. Para parar: feche esta janela ou Ctrl+C.")
            for e in cfg["exports"]:
                if e["id"] in gravacoes:
                    h = e.get("horarios")
                    log(f"   • {e['nome']}: " + (", ".join(h) if h else "toda rodada"))
            loop_principal(nav, gc, cfg, cadeado, gravacoes)
        except KeyboardInterrupt:
            log("Parando...")
        finally:
            cadeado.soltar()
            nav.fechar()


# ----------------------------------------------------------------------
# Executa o main(). Se der um erro grave, mostra no log, num pop-up e espera ENTER para fechar.
# ----------------------------------------------------------------------
if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"ERRO: {e}")
        traceback.print_exc()
        popup("Automação WMS - erro", str(e))
        input("ENTER para fechar...")
