# bestskills

[Read in English](README.en.md)

Prepara o Claude Code, o Codex e o Antigravity para engenharia de software. Você escolhe skills, plugins e um framework de trabalho em uma lista explicada, e a ferramenta chama os instaladores oficiais de cada um.

A interface é em inglês.

## Uso

Requer Node.js 22.20 ou mais novo. O comando `update` também precisa do Git, e o Spec Kit precisa do [uv](https://docs.astral.sh/uv/).

```bash
# Quando o pacote estiver publicado no npm
npx bestskills

# A partir do código
npm install
node bin/bestskills.js
```

| Comando | O que faz |
|---|---|
| `bestskills` | Assistente: agentes, escopo, método de trabalho e recursos. Mostra cada comando antes de executar |
| `bestskills list` | Lista tudo, com explicação, custo em contexto, licença e link |
| `bestskills update` | Revisita os repositórios de origem e atualiza o que está neste projeto e no escopo global |
| `bestskills update --check` | Só mostra o que mudou |

| Opção | Efeito |
|---|---|
| `--dry-run` | Mostra os comandos sem executar |
| `--yes` | Não faz perguntas. Na instalação, usa os itens padrão neste projeto (plugins do Codex e do Antigravity são sempre globais); no `update`, aplica só o que não tem alerta |

## O que dá para instalar

**Método de trabalho** (um ou nenhum; nada vem marcado)

| Opção | Indicado para |
|---|---|
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | Features grandes, 3 ou mais arquivos, requisitos vagos |
| [Spec Kit](https://github.com/github/spec-kit) | Times que querem fases e modelos explícitos |
| [BMAD](https://github.com/bmad-code-org/BMAD-METHOD) | Produtos planejados do zero, com vários papéis |
| [cc-sdd](https://github.com/gotalab/cc-sdd) | Quem já conhece o fluxo do Kiro |
| [Superpowers](https://github.com/obra/superpowers) | Sessões longas e autônomas, com testes primeiro |
| [Matt Pocock](https://github.com/mattpocock/skills) | Controle passo a passo |
| Nenhum | Correções, refatorações e tarefas pequenas |

Frameworks de especificação custam tokens e rendem mais em trabalho grande ou ambíguo. Em um [teste com 50 tickets](https://uvik.net/blog/spec-driven-development-benchmark/), eles ajudaram em features e em mudanças de 6 ou mais arquivos, mas não em correções de bug nem refatorações.

**Recursos** (✓ vem marcado)

| Grupo | Itens |
|---|---|
| Qualidade de código | [Ponytail](https://github.com/DietrichGebert/ponytail) ✓, [source-driven-development](https://github.com/addyosmani/agent-skills) ✓, [Karpathy](https://github.com/multica-ai/andrej-karpathy-skills) (plugin ou regras no `CLAUDE.md`), [find-bugs](https://github.com/getsentry/skills) |
| Segurança | [security-and-hardening](https://github.com/addyosmani/agent-skills) ✓ |
| Testes | [property-based-testing](https://github.com/trailofbits/skills), [playwright-cli](https://github.com/microsoft/playwright-cli) |
| PRs e contexto | [iterate-pr](https://github.com/getsentry/skills), [context-engineering](https://github.com/addyosmani/agent-skills) |
| Ferramentas extras | [Context7](https://github.com/upstash/context7), [ccusage](https://github.com/ccusage/ccusage), [RTK](https://github.com/rtk-ai/rtk), [context-mode](https://github.com/mksglu/context-mode) |

Nem todo item existe para todo agente. Quando não há caminho oficial, a ferramenta mostra "not available" ou o passo manual, em vez de improvisar.

## Segurança

- **Skills** são instaladas em um commit fixo, indicado no [catálogo](src/catalog.json). **Plugins** vêm na versão atual, porque os instaladores não permitem fixá-la.
- **O `update` compara os arquivos com o Git de origem** e alerta sobre scripts ou hooks novos ou alterados, mudança de licença e repositório arquivado. Se uma verificação não puder ser feita, isso também vira alerta.
- **Skills que você editou** não são atualizadas, a menos que você as marque.
- **Seu `CLAUDE.md` e seu `AGENTS.md`** nunca são substituídos. O instalador do cc-sdd faria isso, então, se um deles já existir, a ferramenta só mostra o comando.
- **Uma falha não interrompe o resto.** No fim aparecem os itens que falharam e o comando para repetir.
- A telemetria dos instaladores é desligada durante a execução, nos que aceitam `DO_NOT_TRACK`, `DISABLE_TELEMETRY` ou opção própria.

Skills e plugins rodam com as permissões do seu agente. Leia o que instalar.

## Limites

- Desenvolvida e testada no Linux. No macOS ainda não foi testada; no Windows, use o WSL.
- Plugins do Claude Code só mudam quando os autores lançam uma versão nova; se só houver commits novos, o `update` avisa que nada mudou.
- Codex e Antigravity não registram o commit dos plugins, então o `update` só sabe dizer se eles são iguais à versão mais nova.
- O `update` não acompanha Context7, ccusage e RTK, nem o texto do Karpathy acrescentado ao `CLAUDE.md`.
- Para remover algo, use a ferramenta oficial: `npx skills remove`, `claude plugin uninstall`, `codex plugin remove` ou `agy plugin uninstall`.

## Desenvolvimento

```bash
npm test                          # testes sem rede
npm run refresh-catalog           # mostra o que mudou nas fontes desde a última revisão
npm run refresh-catalog -- --write  # atualiza os commits e versões do catálogo
```

Revise as mudanças listadas antes de publicar um catálogo novo.

## Licença

[MIT](LICENSE). Cada item do catálogo tem a própria licença, mostrada em `bestskills list`.
