# Qualidade e treinamento na logística

Ferramentas para um centro de distribuição auditar o processo, tratar o que saiu do padrão e treinar as pessoas. Desenvolvido por **Jessica Rodrigues**.

**[Abrir a demonstração](https://jessicagaara.github.io/portal-auditorias/)** · tudo funciona no navegador, sem instalar nada.

| Portal da Qualidade | Aplicativo de auditoria |
|---|---|
| [![Portal da Qualidade](imagens/portal-auditorias-de-to.jpg)](https://jessicagaara.github.io/portal-auditorias/apps-script/previa/index.html) | [![Aplicativo de auditoria](imagens/aplicativo.jpg)](https://jessicagaara.github.io/portal-auditorias/appsheet/previa/) |
| **Jogo: Monte a saca** | **Jogo: Arrume a scuttle** |
| [![Monte a saca](imagens/jogo-monte-a-saca.jpg)](https://jessicagaara.github.io/portal-auditorias/jogos/monte-a-saca.html) | [![Arrume a scuttle](imagens/jogo-arrume-a-scuttle.jpg)](https://jessicagaara.github.io/portal-auditorias/jogos/arrume-a-scuttle.html) |

> Versão de demonstração. Pessoas, códigos, destinos e números são inventados. IDs de planilhas e endereços foram trocados por exemplos (`ID_DA_PLANILHA_...`, `wms.exemplo.com`, `@x.com`).

## Como as peças conversam

```
 Aplicativo (AppSheet, no coletor) ──┐
                                     ├──> Google Planilhas ──> Portal (Apps Script) ──> grupo no chat
 Robô (Python, num notebook) ────────┘
```

| Peça | O que faz |
|---|---|
| **Aplicativo** | checklist por setor com fotos, conferência de carga e registro de não conformidade (NC) urgente |
| **Portal** | 13 páginas com auditorias, indicadores, NC urgentes, lideranças e treinamentos |
| **Robô** | baixa os relatórios do sistema do armazém (WMS) e grava nas planilhas |
| **Jogos** | treinam a decisão do dia a dia: o que vai na saca, o que vai na scuttle |

## Portal (`apps-script/`)

- `Codigo.gs`: servidor. Lê as planilhas, guarda em cache, agenda turmas no Google Agenda e avisa o grupo do chat.
- `Index.html`: a página, com gráficos em SVG e sem bibliotecas externas.
- `previa/`: o mesmo portal com dados inventados, sem precisar do Google.

**O que ele responde**
- **Quanto a auditoria evitou de erro?** Compara o Mis-scan e o Mis-route do período com o que teriam sido sem as auditorias.
- **A NC urgente foi mesmo tratada?** Só conta como corrigida depois da conferência no local, com foto. A liderança pode justificar, e a justificativa passa por aprovação.
- **A carga some no sistema?** A NC registra o código da TO (a carga unitizada) e o destino: carga parada que consta como transportada, carga zerada ou unitizador na rua errada.
- **Qual setor está acima da média de verdade?** A taxa de não conformidade usa intervalo de Wilson e peso por gravidade. Setor sem auditoria aparece "sem dado", não zero.
- **Quem precisa de treinamento?** Cruza o erro com o último treinamento da pessoa e sugere a turma. Turma pedida por outra área espera aprovação antes do convite.
- **O que vai para o grupo?** Cada NC nova, o fechamento do turno e a produção dos auditores, esta num grupo separado.

**Para usar com as suas planilhas**
1. Crie um projeto Apps Script ligado à planilha do portal e cole `Codigo.gs` e `Index.html`.
2. Troque os `ID_DA_PLANILHA_...` e `SEU_APP_...` pelos seus.
3. Em Propriedades do script, crie `CHAT_WEBHOOK` e `CHAT_WEBHOOK_PRODUCAO` com os webhooks dos grupos.
4. Implante como app da Web. Depois rode `stTeste` e `stInstalarGatilho`.

> O Google apaga o que vem depois de `//` numa linha de script. Por isso a página usa `/* */` nos comentários.

## Jogos (`jogos/`)

- `monte-a-saca.html`: 20 pacotes por rodada. Modo treino, com a explicação de cada resposta, e modo desafio, contra o relógio.
- `arrume-a-scuttle.html`: encaixe de frágeis, líquidos, volumosos e irregulares. Abaixo de 70% de ocupação a pilha tomba.
- `placar-local.js`: guarda o ranking só no navegador de quem joga. Nada é enviado.

As regras do "Monte a saca" (limite de peso, destinos, ordem de conferência) ficam no começo do código, no bloco `REGRAS DA OPERAÇÃO`.

## Aplicativo (`appsheet/`)

- `previa/index.html`: simulação das telas do coletor.
- `estrutura-das-tabelas.md`: telas, abas e colunas.
- `NC_Urgente_AppSheet.md`: passo a passo da função de NC urgente, com as fórmulas.

## Robô (`robo/`)

- `automacao_wms.py`: abre o WMS num navegador próprio, **grava** o export feito pela pessoa uma vez e depois repete a mesma chamada trocando a data. Vários notebooks podem rodar juntos: um atualiza, e os outros assumem se ele parar.
- `config.exemplo.json`: horários e destinos. Copie para `config.json` e preencha.
- `INSTALAR.bat`, `INICIAR.bat` e `gerar_token.py`: instalação e acesso ao Google.

Nunca publique `credentials.json`, `token_google.json` nem `config.json` (já estão no `.gitignore`).

## Rodar no seu computador

```bash
python -m http.server 8765
# abra http://localhost:8765
```
