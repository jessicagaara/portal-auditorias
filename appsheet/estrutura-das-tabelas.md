# Estrutura das tabelas do aplicativo (AppSheet)

Cada tabela é uma aba da planilha "Base_App_Auditoria". A primeira linha de cada aba tem exatamente estes cabeçalhos.

**[Ver a prévia do app](https://jessicagaara.github.io/portal-auditorias/appsheet/previa/)**: simulação das telas do coletor com dados fictícios (auditoria de processo, Whole TO, check de destinos e NC urgente).

## Telas do app

| Tela | O que faz | Tabelas |
|---|---|---|
| **Início** | um cartão por área (Inbound, Esteira, Outbound, Tratativas) + Check de destinos + Whole TO | |
| **Nova auditoria** | cabeçalho: data e hora automáticas, auditor, turno (pela hora), área, setor e líder; ao salvar, o app gera o checklist do setor | Auditorias |
| **Checklist** | um item por linha com **C / NC / NA**; a NC abre observação, colaborador, local, destino, quantidade de casos, TOs e até **10 fotos** (cada foto aparece depois que a anterior é preenchida) | Respostas, Ocorrencias_NC |
| **Whole TO** | auditoria de um carregamento inteiro: colaborador, destino, erros, observação e até **3 fotos** opcionais | Auditoria_WholeTO |
| **Check de destinos** | escolhe a esteira, o app gera uma linha por posição com o destino esperado; o auditor marca Certo/Errado e o destino encontrado | Check_Destinos, Check_Destinos_Itens |
| **NC urgentes** | lista por situação; registro com foto e prazo até o fim do turno; conferência no local com foto depois | NC_Urgente |

## Cadastros

| Aba | Colunas | Para que serve |
|---|---|---|
| **Areas** | ID_Area, Area | Inbound, Processamento, Outbound, Tratativas |
| **Setores** | ID_Setor, ID_Area, Setor, Tipo_Lider, Como_escolhe_local, Setor_ABS | setores de cada área (botões no app) |
| **Turnos** | ID_Turno, Turno, Inicio_mais_comum, Fim_mais_comum, Vira_dia | horários usados no prazo da NC e no fechamento do turno |
| **Auditores** | ID_Auditor, Nome, ID_Turno, ID_Area_padrao, Ativo | quem audita |
| **Lideres** | ID_Lider, Email_Lider, Nome_Lider, ID_Turno, Ativo | cadastro de líderes |
| **Lider_Setor** | ID_LS, ID_Setor, ID_Turno, Email_Lider, Status | líder responsável por setor e turno |
| **Locais** | ID_Local, ID_Setor, Zona, Local, Ativo, Equip_ABS | locais escolhidos na auditoria (zona > rua, mesa, doca) |
| **Colaboradores** | Ops ID, Colaborador, Turno Detalhado, Setor, Equipamento, lider | quadro de pessoas e o líder de cada uma |
| **chat_Supervisores** | Setor, Turno, Email_Supervisor | supervisores marcados no chat (setor ou área vazio = todos) |

## Checklist de auditoria

| Aba | Colunas |
|---|---|
| **Checklist** | ID_Item, ID_Setor, Etapa, Item_Padrao, Indicador_Principal, Indicadores_Afetados, Fonte, Ativo, Status_Revisao, Pergunta_Curta, Pede_Destino, Pede_Foto, Pede_Local, Pede_TO, Gravidade |
| **Auditorias** | ID_Auditoria, Data_Hora, ID_Auditor, ID_Turno, ID_Area, ID_Setor, Zona, ID_Local, Num_Doca, Email_Lider, Tipo_Auditoria, Observacao_Geral, Gerando |
| **Respostas** | ID_Resposta, ID_Auditoria, ID_Item, Resultado, Observacao, Foto_Evidencia, Foto_Evidencia_2, Colaborador, ID_Local, Num_Doca, Qtd_Casos, ID_Destino, Foto_Evidencia_3, Foto_Evidencia_4 … Foto_Evidencia_10 |
| **Ocorrencias_NC** | ID_Ocorrencia, ID_Resposta, TO, Data_Hora |

- `Resultado`: Pendente, Conforme, Não conforme, Não auditado. No app os botões aparecem como **C / NC / NA**; o portal deixa "Não auditado" fora da nota.
- `Gravidade`: Crítico (peso 3), Maior (2), Menor (1). Entra na nota ponderada do portal.
- Fotos 4 a 10 (todas opcionais): tipo **Image**, Show_If `AND([Resultado] = "Não conforme", [ID_Item].[Pede_Foto] = "Sim", ISNOTBLANK([Foto_Evidencia_3]))` (cada uma olha a anterior), nome na tela "Foto N (opcional)".

## Whole TO e check de destinos

| Aba | Colunas |
|---|---|
| **Auditoria_WholeTO** | ID_WTO, Data_Hora, ID_Auditor, ID_Turno, Colaborador, Destino, Destino_Outro, Qtd_Erros, Observacao, Foto, Foto_2, Foto_3 |
| **Esteiras_Check** | ID_Esteira, Tipo, Letra, Nome, Ordem |
| **Layout_Esteira** | ID_Pos, Tipo, Mesa, Tipo_Mesa, Lado, Posicao, Destino, Ordem |
| **Check_Destinos** | ID_Check, Data_Hora, ID_Auditor, ID_Turno, ID_Esteira, Observacao, Gerando, Finalizado |
| **Check_Destinos_Itens** | ID_Item_Check, ID_Check, ID_Pos, Resultado, Destino_Encontrado, Foto, Observacao |

- Whole TO: `Foto` sempre aparece; `Foto_2` só com `ISNOTBLANK([Foto])` e `Foto_3` só com `ISNOTBLANK([Foto_2])`. As três são opcionais.
- O portal conta a primeira auditoria de cada TO e segue o turno: auditoria de madrugada conta no dia em que o turno começou.

## NC urgente

| Aba | Colunas |
|---|---|
| **NC_Urgente** | ID_NC, Data_Hora, ID_Auditor, ID_Area, ID_Setor, ID_Turno, Local, Descricao, Foto_Antes, Email_Lider, Prazo, Status, Data_Conferencia, Conferido_Por, Foto_Depois, Obs_Conferencia, Tipo_Urgencia, Triagem, Motivo_Recusa |

- `Tipo_Urgencia`: Segurança de pessoas, Risco de perda ou extravio, Irregularidade operacional, Avaria com vazamento, Risco imediato de Mis-scan.
- `Status`: Aberta, Corrigida, Não corrigida. `Triagem`: Aguardando, Aceita, Recusada (a NC já nasce Aceita).
- Configuração completa das colunas em `NC_Urgente_AppSheet.md`.
