# qa-sweep — guia rápido (pt-BR)

Guia curto para quem vai usar o qa-sweep no dia a dia. A referência completa, em inglês, é o
[README](../README.md); as regras estão em [rules.md](rules.md).

## O que é

O qa-sweep abre o seu app em navegadores reais (Chromium e WebKit, o motor do Safari), em
perfis de celular, tablet e desktop, e **mede** o que está errado: conteúdo que vaza da
tela, botão escondido atrás de barra fixa, diálogo que não rola, campo que faz o iOS dar
zoom, barreiras de acessibilidade, páginas lentas, metadados e cabeçalhos de segurança
faltando, links quebrados e regressões visuais.

Cada achado (finding) tem um id de regra, uma severidade (`error`, `warning`, `info`) e uma
evidência (número, seletor, screenshot). Não é opinião: é medição, e dá para repetir com um
comando.

## Instalação

Precisa de **Node.js 22.12 ou mais novo**.

```bash
npx qa-sweep --help        # roda sem instalar
npx qa-sweep browsers      # uma vez por máquina: baixa o Chromium e o WebKit certos
```

Num projeto, para fixar a versão (recomendado no CI):

```bash
npm install --save-dev qa-sweep
```

## Rodando contra um build local

Teste o **build de produção**, não o servidor de desenvolvimento: o modo dev esconde bugs
de build, CSP e cache, e os números de performance não valem nada (o qa-sweep avisa com
`run/dev-build`). Use uma porta livre que não seja a de outra pessoa.

```bash
npm run build && npm run start -- --port 4173      # o comando depende do framework
npx qa-sweep doctor http://127.0.0.1:4173          # confere Node, navegadores e servidor
npx qa-sweep init                                  # cria qa-sweep.config.json (opcional)
npx qa-sweep discover --write routes.json          # lista rotas pelo sitemap + crawl
npx qa-sweep all http://127.0.0.1:4173 --engine both
```

Para uma verificação rápida, sem arquivo de configuração:

```bash
npx qa-sweep layout http://127.0.0.1:4173 --routes /,/precos,/login --engine both
```

Telas com login: `npx qa-sweep login <url> --route /login` abre o navegador, você entra com
uma **conta de teste** e a sessão vai para `.auth/qa-sweep.json` (coloque `.auth/` no
`.gitignore`). Depois: `npx qa-sweep all --storage-state .auth/qa-sweep.json`. Nunca use
conta ou dados reais de cliente.

## Lendo o relatório

Abra `qa-results/index.html` (funciona direto do disco). Ele traz:

- os totais por severidade e a linha de **cobertura** (o que foi auditado do que estava
  configurado, e se a rodada foi **parcial**);
- filtros por severidade, check, texto e "novo";
- cada achado com a rota, o perfil, o navegador, a regra, a explicação da regra e o
  screenshot.

`qa-results/results.json` tem tudo em formato de máquina (`coverage`, `provenance`, linhas e
achados).

Códigos de saída: `0` nada no nível de `failOn` (padrão `warning`) · `1` há achados nesse
nível · `2` problema de uso, config ou ambiente (servidor fora do ar, sessão expirada,
maioria das telas **não auditada**) · `3` bug do qa-sweep · `130`/`143` interrompido.

## Triagem: o que é ruído e o que é defeito

1. **Primeiro as linhas NÃO auditadas.** `run/not-audited` quer dizer que a tela no
   navegador não era a pedida (redirecionou para o login, respondeu 404/500, página vazia,
   app shell não apareceu). `run/failed`, `states/not-triggered` e `a11y/probe-failed`
   também significam "isso não foi verificado". Nada disso conta como aprovado: corrija a
   sessão, o seletor ou o ambiente e rode de novo. Configure `screen.ready` com um seletor
   do app shell para o qa-sweep saber o que é uma tela de verdade.
2. **Agrupe por componente.** O mesmo botão pequeno aparece em todas as rotas, perfis e nos
   dois navegadores: é **um** defeito, corrigido uma vez no componente.
3. **Alvos de toque**: `layout/tap-target` (menor que 24 px sem espaço em volta, WCAG 2.5.8)
   é defeito; `layout/tap-target-advisory` (menor que 44 px) é `info`, uma recomendação.
   Priorize ações principais (enviar, fechar, menu, carrinho), não listas de links de rodapé.
4. **Achados de ambiente**: cabeçalhos de segurança num servidor local saem como `info`
   (`security/local-headers`), porque a hospedagem costuma adicioná-los em produção;
   confirme no deploy. Erros de console de scripts de terceiros são `info`; ruídos
   conhecidos vão em `console.ignore`.
5. **`info` é nota**, não falha a rodada.
6. **Aceitar um achado**: use `waivers` com `reason` e `until` (data de validade), em vez de
   desligar a regra inteira. O achado continua no relatório e volta quando vencer.

Antes de corrigir, rode o recorte e veja o achado aparecer; depois da correção, rode o mesmo
recorte nos dois navegadores e anote os números de antes e depois. Guia detalhado (em
inglês): [triage.md](../skills/qa-sweep/references/triage.md).

## No CI

GitHub Actions, com o servidor de produção já no ar:

```yaml
- uses: matheusbgodoi/qa-sweep@v1
  with:
    url: http://127.0.0.1:4173
    command: all
    fail-on: error
```

A action instala o qa-sweep e os navegadores, publica anotações e um resumo no job e sobe o
relatório como artefato. Em outro CI:

```bash
npx qa-sweep browsers --with-deps
npx qa-sweep all http://127.0.0.1:4173 --reporter html,junit,sarif --fail-on error
```

Num app que já tem muitos achados, grave uma linha de base e falhe só com achados novos:

```bash
npx qa-sweep all --out qa-baseline                                 # uma vez, na main
npx qa-sweep all --baseline qa-baseline/results.json --only-new    # nos PRs
```

## Pelo agente (a skill)

O qa-sweep vem com uma skill que ensina o agente (Claude Code, Codex, Gemini, Cursor e
outros) o procedimento inteiro: isolar o código, servir como produção, entrar, varrer,
triar, corrigir, medir de novo, relatar e limpar.

```bash
npx qa-sweep install          # instala a skill nos agentes detectados
```

Ou como plugin, pelo marketplace de cada agente:

```text
Claude Code   /plugin marketplace add matheusbgodoi/qa-sweep
              /plugin install qa-sweep@qa-sweep
Codex         codex plugin marketplace add matheusbgodoi/qa-sweep
              codex plugin add qa-sweep@qa-sweep
Gemini CLI    gemini extensions install https://github.com/matheusbgodoi/qa-sweep
Outros        npx skills add matheusbgodoi/qa-sweep
```

Depois é só pedir: *"faça um QA completo deste projeto"*, *"confira este PR no celular e no
Safari"*, *"audite a acessibilidade do cadastro"*. O relatório do agente segue o modelo da
skill: cada achado com onde, o que foi medido, impacto e correção, a lista do que **não**
foi auditado e um veredito (PASS, PARTIAL PASS com a lacuna, FAIL ou NOT COVERED).

## Segurança

O qa-sweep é caixa-preta e não destrutivo: só faz GET e HEAD na origem do próprio app, sem
payloads e sem fuzzing. As sondas `exposedFiles` e `cors` vêm desligadas; antes de ligá-las
em produção, avise quem cuida do WAF. Se aparecer uma credencial (`security/secret-in-bundle`),
ela é mostrada mascarada: não cole o valor em lugar nenhum e peça para **revogar e trocar
primeiro**.
