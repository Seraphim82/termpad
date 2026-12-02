# Protótipo: notificações no iPad sem o app ntfy (Web Push)

Teste separado do termpad. Ele **não mexe** na pasta do termpad, no serviço que já está rodando, nem na porta 443 do HTTPS do termpad.

**Objetivo:** provar que o Mac manda notificação **direto para o serviço de push da Apple**, sem baixar app nenhum e sem conta paga, com o termpad adicionado à **Tela de Início** do iPad (PWA) e o iPad bloqueado.

- A mensagem vai **cifrada de ponta a ponta** (padrões RFC 8291 e RFC 8292): nem a Apple consegue ler.
- O código cifra exatamente como o exemplo oficial do RFC 8291, e uma biblioteca independente (`http_ece`) decifra o resultado sem erro.
- Não usa nenhuma dependência: só o Node do Mac.

## Passo a passo

### 1. Baixar o protótipo numa pasta separada (no Mac)

```bash
mkdir -p ~/termpad-prototipo && cd ~/termpad-prototipo
```

```bash
curl -fsSLO https://raw.githubusercontent.com/Seraphim82/termpad/prototipo-web-push/prototipos/web-push/webpush.ts
```

### 2. Ligar o protótipo

```bash
node webpush.ts serve
```

Deixe essa janela aberta. Ela mostra os próximos passos e um **código de 6 dígitos**.

### 3. Publicar na sua tailnet com HTTPS (em outra janela do Terminal)

Copie o comando que o protótipo mostrou. Ele é parecido com este:

```bash
tailscale serve --bg --https=8443 http://127.0.0.1:7700
```

A porta é **8443**. O termpad continua na 443, sem mudança.

### 4. No iPad

1. Abra no **Safari** o endereço que o protótipo mostrou: `https://<seu-mac>.<tailnet>.ts.net:8443/`.
2. Toque em **Compartilhar** (quadrado com seta) e depois em **Adicionar à Tela de Início**.
3. Abra pelo ícone novo **push teste** na Tela de Início.
4. Digite o código de 6 dígitos, toque em **Ativar notificações** e em **Permitir**.
5. Deve aparecer "✅ Inscrito!".

### 5. Disparar (no Mac, na pasta `~/termpad-prototipo`)

Com o app aberto:

```bash
node webpush.ts send
```

Agora **bloqueie o iPad** e dispare cada tipo:

```bash
node webpush.ts send permission
```

```bash
node webpush.ts send stop
```

## O que anotar

- [ ] A notificação chegou com o **app aberto**?
- [ ] Chegou com o **iPad bloqueado**?
- [ ] Chegou com o **app fechado** (arrastado para cima no seletor de apps)?
- [ ] Quanto tempo levou, mais ou menos?
- [ ] Tocar na notificação abriu o "push teste"?
- [ ] Se algo falhou: o que o `node webpush.ts send` mostrou no Terminal (HTTP 201 = a Apple aceitou).

## Desligar e limpar tudo depois

```bash
tailscale serve --https=8443 off
```

```bash
node webpush.ts reset
```

O `reset` apaga as chaves, o código e as inscrições em `~/.termpad-webpush-prototipo`. Depois apague o ícone "push teste" do iPad e a pasta `~/termpad-prototipo`.

## Testes

```bash
node --test webpush.test.ts
```
