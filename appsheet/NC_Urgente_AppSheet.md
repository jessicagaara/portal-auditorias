# NC urgente no app Auditoria · passo a passo detalhado

Tempo estimado: 40 a 60 minutos. Faça na ordem. Vá clicando em **Save** (canto superior direito do editor) ao fim de cada parte.

---

## Parte 1 · Criar a aba na planilha do app

1. Abra a planilha **Base_App_Auditoria** no Google Sheets.
2. Embaixo, ao lado das abas, clique no **+** (Adicionar página).
3. Clique duas vezes na aba nova e renomeie para **NC_Urgente** (exatamente assim, com o sublinhado).
4. Clique na célula **A1** e cole a linha abaixo inteira. Ela se espalha sozinha da coluna A até a P:

```
ID_NC	Data_Hora	ID_Auditor	ID_Area	ID_Setor	ID_Turno	Local	Descricao	Foto_Antes	Email_Lider	Prazo	Status	Data_Conferencia	Conferido_Por	Foto_Depois	Obs_Conferencia
```

5. Confira: **A1 = ID_NC** e **P1 = Obs_Conferencia**. Não deixe linha em branco nem dado embaixo.
6. Feche a planilha.

---

## Parte 2 · Colocar a aba dentro do app

1. Abra **appsheet.com**, entre com a mesma conta e abra o app **Auditoria** no editor (ícone de lápis / "Edit").
2. Na barra da esquerda, clique no ícone **Data** (o de tabela).
3. Ao lado do título **Data**, clique no **+** → **Add Table**.
4. Escolha a planilha **Base_App_Auditoria** → aba **NC_Urgente**.
5. Em "Are updates allowed?", marque **Updates**, **Adds** e **Deletes** → **Add to app** (ou "Add This Table").
6. A tabela **NC_Urgente** aparece na lista. Clique nela para ver as colunas.

> Antes de continuar, confira na lista da esquerda se já existem as tabelas **Auditores**, **Areas**, **Setores** e **Colaboradores**.
> Se **Colaboradores** não estiver lá, adicione do mesmo jeito (passos 3 a 5), marcando só **Read-Only**.

---

## Parte 3 · Configurar cada coluna

Na tabela NC_Urgente, cada coluna aparece em uma linha. Para mudar o tipo, use a lista **Type**.
Para o resto, clique no **lápis** (ou no nome da coluna) para abrir os detalhes. Os campos citados ficam nas seções:
**Data Validity** (Valid if, Show?, Required?), **Auto Compute** (Initial value, App formula) e **Update Behavior** (Key, Editable?, Reset on edit?).

| # | Coluna | Type | O que preencher |
|---|---|---|---|
| 1 | **ID_NC** | Text | Marque **Key**. Initial value: `UNIQUEID()`. Desmarque **Show?**. Desmarque **Editable?** |
| 2 | **Data_Hora** | DateTime | Initial value: `NOW()`. Desmarque **Editable?** |
| 3 | **ID_Auditor** | Ref · Source table: **Auditores** | Initial value: copie o mesmo valor inicial da coluna ID_Auditor da tabela **Auditorias** (abra lá, copie, cole aqui). Marque **Require?** |
| 4 | **ID_Area** | Ref · Source table: **Areas** | Marque **Require?** |
| 5 | **ID_Setor** | Ref · Source table: **Setores** | Marque **Require?**. Em **Valid if**, copie a mesma fórmula da coluna ID_Setor da tabela **Auditorias** (é ela que mostra só os setores da área escolhida) |
| 6 | **ID_Turno** | Ref · **Turnos** (se a tabela existir) ou Enum com T1, T2, T3, T4 | Marque **Require?**. Se na tabela Auditorias o turno já vem preenchido, copie o Initial value de lá |
| 7 | **Local** | Text | Description: "Ex.: Doca 12, Esteira C" |
| 8 | **Descricao** | LongText | Marque **Require?** |
| 9 | **Foto_Antes** | **Image** | Marque **Require?** |
| 10 | **Email_Lider** | **Enum** · Base type: **Email** | Valid if: `SORT(UNIQUE(Colaboradores[lider]))` · marque **Require?** · Display name: "Liderança responsável" |
| 11 | **Prazo** | DateTime | Initial value (prazo = fim do turno, pela aba Turnos): `IF(ISBLANK([ID_Turno]), NOW() + "012:00:00", DATETIME(TODAY()) + ([ID_Turno].[Fim_mais_comum] - TIME("00:00:00")) + IF(AND([ID_Turno].[Vira_dia] = "Sim", TIMENOW() > [ID_Turno].[Fim_mais_comum]), "024:00:00", "000:00:00"))` |
| 12 | **Status** | **Enum** | Values: `Aberta`, `Corrigida`, `Não corrigida` (uma por linha, exatamente assim). Initial value: `"Aberta"` |
| 13 | **Data_Conferencia** | DateTime | Initial value: `NOW()`. Reset on edit?: `[_THISROW_BEFORE].[Status] <> [_THISROW_AFTER].[Status]` |
| 14 | **Conferido_Por** | Ref · Source table: **Auditores** | Initial value: o mesmo do ID_Auditor (item 3). Reset on edit?: a mesma fórmula do item 13 |
| 15 | **Foto_Depois** | **Image** | Required if: `[Status] = "Corrigida"` |
| 16 | **Obs_Conferencia** | LongText | Required if: `[Status] = "Não corrigida"` |

Clique em **Save**.

> Se o editor mostrar um aviso amarelo sobre "Reset on edit", pode ignorar: ele só avisa que o valor será recalculado quando o status mudar.

---

## Parte 4 · Recortes (Slices)

Slices são "pedaços" da tabela que cada tela mostra. Você vai criar três.

1. Em **Data**, clique na tabela **NC_Urgente**.
2. No topo da tabela, abra a aba **Slices** (no editor antigo: menu **Data → Slices**) e clique em **+ New Slice / Add slice**.

**Slice 1 · NC_Registro** (o formulário de registro)
- Slice name: `NC_Registro` · Source table: NC_Urgente
- Row filter condition: deixe em branco (ou `TRUE`)
- Slice columns: clique em **Edit** e deixe só: ID_Area, ID_Setor, ID_Turno, Local, Descricao, Foto_Antes, Email_Lider, Prazo
- Update mode: **Adds**

**Slice 2 · NC_Abertas** (lista do que falta conferir)
- Slice name: `NC_Abertas` · Source table: NC_Urgente
- Row filter condition: `[Status] <> "Corrigida"`
- Slice columns: todas
- Update mode: **Updates**

**Slice 3 · NC_Conferencia** (formulário de conferência)
- Slice name: `NC_Conferencia` · Source table: NC_Urgente
- Row filter condition: em branco
- Slice columns: só Status, Foto_Depois, Obs_Conferencia, Data_Conferencia, Conferido_Por
- Update mode: **Updates**

Clique em **Save**.

---

## Parte 5 · Telas (Views)

1. Na barra da esquerda, clique no ícone **Views** (o de celular).
2. Clique no **+** ao lado de **Primary navigation** (ou **New view**) para cada tela abaixo.

**Tela 1 · NCs abertas** (aparece na barra de baixo do celular)
- View name: `NCs abertas`
- For this data: **NC_Abertas (slice)**
- View type: **Deck**
- Position: **Primary** (ou **Menu**, se a barra já estiver cheia)
- Sort by: **Prazo** · Ascending
- Main image: **Foto_Antes** · Primary header: **Descricao** · Secondary header: **Local** · Summary column: **Status**
- Icon: escolha um de alerta (triângulo)

**Tela 2 · NC urgente** (formulário de registro)
- View name: `NC urgente`
- For this data: **NC_Registro (slice)**
- View type: **Form**
- Position: **Menu**
- Column order: ID_Area, ID_Setor, ID_Turno, Local, Descricao, Foto_Antes, Email_Lider, Prazo
- Em **Form Saved** (ou "Finish view"): escolha **NCs abertas**

**Tela 3 · Conferir NC** (formulário de conferência; não aparece no menu)
- View name: `Conferir NC`
- For this data: **NC_Conferencia (slice)**
- View type: **Form**
- Position: **Ref**
- Column order: Status, Foto_Depois, Obs_Conferencia
- Form Saved: **NCs abertas**

Clique em **Save**.

---

## Parte 6 · Botão "Conferir"

1. Na barra da esquerda, clique no ícone **Actions** (o raio).
2. Clique em **+** → **Create a new action** → escolha a tabela **NC_Urgente**.
3. Preencha:
   - Action name: `Conferir`
   - For a record of this table: **NC_Urgente**
   - Do this: **App: go to another view within this app**
   - Target: `LINKTOROW([ID_NC], "Conferir NC")`
   - Position / Appearance: **Prominent** (botão grande no detalhe da NC)
   - Icon: um de "check"
   - Only if this condition is true: `[Status] <> "Corrigida"`
4. Clique em **Save**.

---

## Parte 7 · Testar antes de liberar

O editor mostra o app funcionando à direita (o "emulador").

1. No menu do app, abra **NC urgente**. Preencha tudo, tire/anexe uma foto e salve.
2. Ela deve aparecer em **NCs abertas**, com o prazo no fim do turno.
3. Abra essa NC → toque em **Conferir** → escolha **Não corrigida**, escreva uma observação → salve.
   Na planilha, a linha deve mostrar Status "Não corrigida", Data_Conferencia e Conferido_Por preenchidos.
4. Abra de novo → **Conferir** → escolha **Corrigida**, anexe a foto do depois → salve.
   A NC sai de **NCs abertas**.
5. Abra o portal com **?p=nc** no fim do endereço: a NC de teste aparece como Corrigida, com as duas fotos.
6. Apague a NC de teste (na planilha ou no app).

Se tudo deu certo, peça para a equipe **sincronizar** o app no celular (puxar a tela para baixo ou tocar no ícone de setas).

---

## Parte 8 · Triagem (a NC já nasce aceita; você só recusa o que não for urgente)

1. Na aba **NC_Urgente** da planilha, acrescente 3 cabeçalhos depois de Obs_Conferencia (Q1, R1, S1):
   ```
   Tipo_Urgencia	Triagem	Motivo_Recusa
   ```
2. No AppSheet: Data → NC_Urgente → **Regenerate structure**.
3. Configure as colunas:

| Coluna | Type | Ajustes |
|---|---|---|
| **Tipo_Urgencia** | Enum | Values: `Segurança de pessoas`, `Risco de perda ou extravio`, `Irregularidade operacional`, `Avaria com vazamento`, `Risco imediato de Mis-scan`. Required: sim. Allow other values: **não** |
| **Triagem** | Enum | Values: `Aguardando`, `Aceita`, `Recusada`. Initial value: `"Aceita"` (a NC já nasce aceita e vai direto para o grupo). Editable if: `USEREMAIL() = "SEU-EMAIL"` |
| **Motivo_Recusa** | LongText | Show if: `[Triagem] = "Recusada"`. Required if: `[Triagem] = "Recusada"` |

4. Para recusar uma NC exagerada: abra a NC → lápis → Triagem **Recusada** → escreva o motivo → Salvar. Ela sai do portal e dos números dos líderes.

Troque `SEU-EMAIL` pelo seu e-mail do app. O portal e o resumo do Chat só contam NCs com Triagem **Aceita**. Enquanto a coluna Triagem estiver vazia em todas as linhas, tudo continua contando como hoje.

---

## Parte 9 · Mensagem automática no grupo do Chat

**A. Pegar o endereço do grupo (webhook)**
1. Crie o grupo no Chat.
2. No grupo: Configurações do grupo → **Bots / Group Bot** → adicionar → **System Account / Webhook**. Copie o endereço que aparece (começa com `https://chat.exemplo.com/webhook/`).
   Se essa opção não aparecer, a criação de bots está bloqueada para o seu perfil: peça ao TI/administrador do Chat da empresa.

**B. Guardar o endereço no Apps Script** (não fica no código, para ninguém copiar junto)
1. Editor do Apps Script → ⚙ **Configurações do projeto** → **Propriedades do script** → Adicionar.
2. Propriedade: `CHAT_WEBHOOK` · Valor: o endereço copiado → Salvar.

**C. Cadastrar os supervisores**
1. Na planilha do app, crie uma aba chamada **Chat_Supervisores** com estes cabeçalhos em A1:C1:
   ```
   Setor	Turno	Email_Supervisor
   ```
2. Uma linha por supervisor e setor. Setor com o código ou nome da aba Setores (ex.: CAR) ou a área inteira (INB, PRO, OUT, EHA). Setor vazio = todos os setores do turno. Turno vazio = todos os turnos. Pode repetir o setor se tiver mais de um supervisor.
   Essa aba não precisa entrar no AppSheet.

**D. Testar (nesta ordem)**
1. **stTeste**: Executar. Autorize "serviço externo" e "Drive" na primeira vez. Chega no grupo uma mensagem de teste marcando **você**. Confira se o @ apareceu de verdade (nome clicável/notificação).
2. **stTesteNC**: manda a NC mais recente da aba, com @líder, @supervisor e a foto. Confira texto, marcação e foto. Ela **não** fica marcada como enviada.

**E. Ligar o envio automático**
1. Execute **stInstalarGatilho** uma vez. As NCs que já existem ficam de fora (o grupo não recebe o histórico).
2. A partir daí, a cada 5 minutos:
   - NC **registrada** (já nasce Aceita) → mensagem com descrição, prazo, @líder, @supervisor + foto do antes;
   - A conferência **não** gera mensagem: o resultado (corrigida ou não) aparece no fechamento do turno (item F).
3. Para parar: **stDesligarGatilho**.
4. O botão **Resumo no Chat** do portal continua como resumo do período, para mandar quando você quiser.

Toda NC registrada vai para o grupo. As que você recusar depois saem do portal, mas a mensagem já enviada continua no grupo.

**F. Fechamento de cada turno (imagem)**
- Uns 15 minutos depois do fim de cada turno (horário da aba Turnos), o mesmo gatilho manda para o grupo:
  1. um texto com o resumo do turno (registradas, corrigidas, não corrigidas, sem conferência) marcando os líderes e supervisores com pendência;
  2. uma **imagem** do fechamento, com os números e a lista de todas as NCs do turno, cada uma com a etiqueta Corrigida / Não corrigida / Sem conferência e o responsável.
  3. ao lado, na mesma imagem, a **produtividade dos auditores no turno**: auditorias de processo (app) e TOs auditadas (Export_Aud do WMS) de cada um. Os auditores ativos do turno aparecem mesmo com zero, em vermelho. As TOs dependem da última atualização do robô do WMS.
- A imagem é desenhada num Google Slides que o script cria sozinho no seu Drive, com o nome "Fechamento NC urgentes (gerado pelo portal)". Não apague esse arquivo; se apagar, ele é criado de novo.
- Para ver um exemplo na hora: rode **fcTeste** no editor. Ele manda o fechamento do último turno que terminou.
- Na primeira vez o Google pede autorização nova (Apresentações). É esperado.

---

## Problemas comuns

| O que aparece | O que fazer |
|---|---|
| "Column ID_NC not found" ou colunas faltando | Na tabela NC_Urgente, clique em **Regenerate structure** (Data → tabela → ⋮). Depois refaça os ajustes da Parte 3 |
| Lista de líderes vazia | A tabela **Colaboradores** não está no app ou a coluna se chama diferente de `lider`. Ajuste o Valid if com o nome certo |
| Setor mostra todos, não só os da área | Copie o **Valid if** exato da coluna ID_Setor da tabela Auditorias |
| Portal mostra "a aba NC_Urgente ainda não existe" | Confira o nome da aba (Parte 1) e republique o portal |
| stTeste: "cadastre o webhook…" | A propriedade não foi salva ou o nome não é exatamente `CHAT_WEBHOOK` |
| stTeste: "o Chat respondeu 4xx" | Endereço errado ou o bot foi removido do grupo. Gere o endereço de novo e atualize a propriedade |
| Fotos não abrem no portal | Confira se a pasta **NC_Urgente_Images** existe no Drive de quem publica o portal; se o AppSheet usar outro nome, me avise |

---

## Parte 10 · Código da TO e destino na NC urgente (23/12/2026)

> **Já configurado no app em 23/12/2026.** Os passos ficam aqui como registro. Falta só o teste no PDA (passo 6).

Serve para registrar no app a TO que o sistema diz que foi transportada, mas está parada na operação, a TO zerada e a gaylord na rua errada.
Faça os passos 1 e 2 em seguida, fora do pico: entre um e outro o app pode dar erro ao sincronizar.

1. Na planilha **Base_App_Auditoria**, aba **NC_Urgente**, preencha:
   - **T1**: `Codigo_TO`
   - **U1**: `ID_Destino`
2. No AppSheet: **Data** → **NC_Urgente** → **Regenerate structure** → confirme. As outras colunas mantêm as regras.
3. Configure as duas colunas novas:

| Coluna | Type | Ajustes |
|---|---|---|
| **Codigo_TO** | Text | Display name: `"Código da TO (se houver)"` · **Scannable?** ligado · Valid if: `AND(LEN([_THIS]) = 15, LEFT([_THIS], 2) = "TO")` · Invalid value error: `"O código da TO tem 15 caracteres e começa com TO."` · Require: desligado |
| **ID_Destino** | Ref · Source table: **Destinos** | Display name: `"Destino da TO (se houver)"` · Valid if: `SELECT(Destinos[ID_Destino], [Ativo] = "Sim")` · Require: desligado |

4. **Save**. Os campos aparecem no formulário logo depois do tipo de urgência.
5. Confira as regras de **Status**, **Triagem** e **Email_Lider**: devem continuar iguais.
6. Teste no PDA: leia uma etiqueta de TO, escolha o destino e salve. A NC de teste vai para o grupo de NCs em até 5 minutos, a não ser que você marque Triagem = Recusada antes.

| O que o auditor achou | Tipo de urgência |
|---|---|
| TO transportada no sistema, mas parada na operação | Risco de perda ou extravio |
| TO zerada | Risco imediato de Mis-scan |
| Gaylord na rua errada | Risco imediato de Mis-scan |
