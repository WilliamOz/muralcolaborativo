# Mural colaborativo

## Problema

Em eventos, aulas e hackathons, as pessoas precisam registrar ideias rapidamente em um quadro comum sem criar conta, instalar app ou passar por cadastro.

## Solucao

Um mural web onde qualquer pessoa que acessa a mesma URL pode criar post-its coloridos, assinar com nome opcional, escolher fonte, reagir com emojis, apagar notas e arrastar os cards pelo quadro. As mudancas aparecem em tempo real para todas as pessoas conectadas e ficam salvas em arquivo JSON.

## Stack usada

- Node.js
- WebSocket com `ws`
- HTML, CSS e JavaScript puro no cliente
- Persistencia em `data/notes.json`

## Como rodar

Instale as dependencias:

```bash
npm install
```

Inicie o servidor:

```bash
npm start
```

Acesse:

```text
http://localhost:3000
```

Para testar o tempo real, abra a URL em duas abas do navegador.

## Deploy online

Este projeto precisa rodar como um servico Node.js, porque usa WebSocket no servidor. Para manter as notas apos redeploy/restart, use um disco/volume persistente e configure a variavel `DATA_DIR` apontando para esse volume.

## Requisitos atendidos

- Qualquer pessoa pode adicionar post-it com texto e cor.
- Post-its aparecem em tempo real via WebSocket.
- Dados persistem em JSON e continuam apos recarregar.
- Interface web utilizavel em desktop.
- Bonus: arrastar e reposicionar post-its.
- Bonus: reacoes com emojis.
- Bonus: nome opcional.

## Filosofia de codigo

- Separacao de responsabilidades: WebSocket, validacao e persistencia ficam em `server.js`; UI e interacoes ficam em `public/client.js`.
- Inputs validados no cliente e no servidor.
- Codigo explicavel: fluxo pequeno, nomes diretos e sem framework pesado para o MVP.
