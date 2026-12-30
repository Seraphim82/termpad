# Ficha de operação: sistema da clínica veterinária

## Em uma frase
O Claude Code audita o código inteiro com o método público da Cloudflare, cada problema passa por uma segunda conferência, e os graves são corrigidos antes de abrir o sistema na internet.

## Ferramentas
**security-audit, da Cloudflare** (única a instalar)
- **Para que serve:** divide o código em partes, revisa cada uma, confere cada achado com outro agente que não participou da revisão e gera um relatório para ler e um arquivo para comparar com a auditoria seguinte.
- **De onde vem:** github.com/cloudflare/security-audit-skill, o original (criado em 18/06/2026, não é cópia, última mudança em 17/12/2026).
- **Versão (commit):** `ff8913ca900023b4b50b7d0db54fb9c321d7d29f`. **Licença:** MIT, permite o uso.
- **Conferência:** as instruções e os programas foram lidos por agentes de leitura, que me relataram o conteúdo; não achei envio escondido nem pedido de senha. Os arquivos de teste (`*.test.cjs`) não foram lidos e **não serão instalados**.
- **Onde fica:** só em `.claude/skills/` deste projeto. Usa Node.js e git, que já estão na máquina.

## Serviços
Nenhum serviço novo. A hospedagem do sistema não faz parte deste pedido.

## Quem faz o quê
- **Claude Code:** audita, corrige e explica. Quem confere cada achado é um agente separado de quem o encontrou.
- **Codex, Antigravity e OpenCode:** não entram, para o código não passar por mais empresas.

## Tarefas
1. **Receber o código** em `sistema/`, sem senhas reais nem cópia do banco de clientes. *Pronto quando* eu mostrar o tamanho do código, as partes que ele tem e a confirmação de que não há dados reais ali.
2. **Teste pequeno:** auditar só login e pagamentos. *Pronto quando* você abrir o relatório, entender cada problema e vermos quanto do limite da assinatura foi gasto.
3. **Auditoria completa, em duas passadas**, porque os autores avisam que uma só encontra cerca de metade do que várias encontram. *Pronto quando* `auditorias/<data>/FINAL-REPORT.md` listar os problemas por gravidade e disser o que não foi coberto.
4. **Provar os graves:** repetir cada um numa cópia local com dados inventados. *Pronto quando* cada grave estiver marcado "comprovado", "descartado" ou "não deu para testar", com o motivo.
5. **Corrigir os graves**, um por vez. *Pronto quando* a tentativa que antes dava certo for bloqueada, e o sistema continuar funcionando na sua frente.
6. **Auditar de novo** o que mudou. *Pronto quando* não restar grave aberto, ou você tiver aceitado por escrito os que restarem.
7. **Deixar o roteiro** em `AUDITORIA.md`: versão, modelo de IA, passos e comparação. *Pronto quando* uma conversa nova conseguir seguir o roteiro sem perguntar nada.

**A cada seis meses:** repetir o roteiro usando o arquivo da auditoria anterior. O resultado separa novos, ainda abertos e não encontrados de novo. "Não encontrado" só vira "corrigido" depois de conferido.

## O que depende de você
- **Trazer o código** e dizer onde ficam hoje o banco e as senhas do sistema.
- **Aceitar que a Anthropic, dona do Claude, recebe o código:** a IA não funciona sem isso. Antes da tarefa 1, veja na sua conta se o uso das conversas para treinamento está desligado.
- **Limite da assinatura:** não há cobrança nova prevista, mas a auditoria consome muito. Os autores mediram de US$ 17 a 51 em uso e de 1 a 2,5 horas por passada em projetos médios. Pode ser preciso pausar e continuar depois. Não ligue a compra de uso extra.
- **Decidir sobre as bibliotecas:** verificar falhas conhecidas nelas envia nomes e versões de pacotes públicos (não o código) ao osv.dev e ao registro do npm. Fica **desligado** até você autorizar; recomendo autorizar, senão essa parte fica sem auditoria.
- **Decidir a abertura na internet**, depois da tarefa 6.

## Limites
- Nenhum método garante zero alarme falso nem encontra tudo. Por isso há a segunda conferência e a tarefa 4.
- Como há dados pessoais e pagamentos, considere um teste por profissional humano antes de abrir. Ele teria custo e não está nesta ficha.

## Ficou de fora
- **Trail of Bits skills:** original e respeitado, mas são peças soltas, sem uma auditoria completa pronta para Node.js.
- **Cópias do método da Cloudflare** (ex.: Stratington): não são o original.
- **netresearch, OWASP playbook e outras:** apareceram na busca, mas não foram conferidas a fundo; seriam uma segunda ferramenta para a mesma função.
- **Revisão de segurança já instalada no Claude Code:** olha só mudanças pendentes, não o código inteiro.
- **Worktree:** as correções serão feitas uma por vez.
