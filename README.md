# Invio WhatsApp

Webapp per mandare un messaggio personale ("Ciao {nome}, …") a tante persone, una alla volta.

- Per ogni persona l'app apre WhatsApp con il messaggio già scritto: **l'invio lo fai tu**, toccando *Invia*.
- Quando torni nell'app, la persona viene segnata come "inviata" e il pulsante passa alla successiva.
- Più liste, progressi salvati, importazione da CSV/TXT/VCF o dalla rubrica (Android).
- Funziona su telefono e computer; si può aggiungere alla schermata Home.
- I contatti restano solo nel browser del dispositivo: non vengono caricati da nessuna parte.

## Formato dei contatti

Una riga per persona:

```
Mario Rossi;333 1234567
Giulia;+39 347 7654321
338 0000000
```

Nel messaggio `{nome}` diventa il primo nome, `{nomecompleto}` il nome intero.
