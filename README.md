# Invio WhatsApp

Webapp per mandare un messaggio personale ("Ciao {nome}, …") a tante persone, una alla volta.

- Per ogni persona l'app apre WhatsApp con il messaggio già scritto: **l'invio lo fai tu**, toccando *Invia*.
- **Tutti insieme**: un elenco con tutti i messaggi già personalizzati, ognuno con il suo «Invia». Tornando da
  WhatsApp la riga diventa ✓ e l'elenco scorre in modo che il prossimo «Invia» sia nello stesso punto dello schermo.
  La riga diventa ✓ solo se WhatsApp si è aperto davvero (la pagina è andata via); all'ultimo invio l'elenco torna su
  e mostra «Finito!».
  Oppure **Una alla volta**: una persona per volta con il pulsante grande in basso. L'app ricorda la scelta.
- **Un solo Invia per tutti (lista broadcast)**: l'app prepara il messaggio senza il nome, lo copia e spiega come
  usare una lista broadcast di WhatsApp (un tocco su Invia per tutti). Arriva solo a chi ha salvato il tuo numero,
  massimo 256 persone per lista; in alcuni paesi WhatsApp limita i broadcast al mese.
- Quando torni nell'app, la persona viene segnata come "inviata" e il pulsante passa alla successiva,
  sempre nello stesso punto in basso. Se ti sei sbagliato, "Annulla" nella barretta in basso.
- La pausa anti-spam conta da quando apri WhatsApp: al ritorno il pulsante è già pronto.
- Su iPhone, con l'app sulla schermata Home, WhatsApp si apre diretto (senza passare da una pagina web).
- Due schede in basso: **Messaggi** (quelli da inviare, con i progressi) e **Gruppi** (elenchi di persone da
  riusare, es. «Direttivo», «Soci»). In un messaggio «Da un gruppo» aggiunge le persone di uno o più gruppi,
  senza doppioni; il messaggio poi tiene le sue persone anche se il gruppo cambia.
- Importazione da CSV/TXT/VCF.
- Contatti dalla rubrica: su Android con Chrome, e su iPhone con «Contact Picker API» attiva in Safari
  (Impostazioni → App → Safari → Avanzate → Feature Flags), si scelgono direttamente; altrove si importa una volta il file .vcf
  della rubrica (su iPhone: Contatti → Liste → tieni premuto → Esporta) e per ogni messaggio o gruppo si spuntano le persone,
  come in una lista broadcast. La rubrica resta salvata solo sul dispositivo e non va nel file "Esporta".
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
