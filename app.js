/* Invio WhatsApp — webapp per mandare un messaggio personale a tante persone.
   L'invio lo fa sempre la persona, toccando "Invia" in WhatsApp.
   Tutti i dati restano nel browser (localStorage) di questo dispositivo. */
(function () {
  'use strict';

  var CHIAVE = 'invio-wa-v1';
  var app = document.getElementById('app');
  var dati = carica();
  var filtro = 'dafare';
  var scelto = null;          // numero scelto a mano dall'elenco
  var ultimoInviato = null;   // per "Annulla"
  var fineAttesa = 0;         // timestamp fino a cui il pulsante resta in pausa
  var timerAttesa = null;

  // ---------- dati ----------
  function vuoto() {
    // rubrica: i contatti importati dal telefono, salvati solo qui per sceglierli lista per lista
    // gruppi: le liste di persone da riusare (Direttivo, Soci…); un messaggio copia le persone quando lo crei
    return { liste: [], gruppi: [], impostazioni: { modo: 'auto', pausa: 3, prefisso: '39', vista: 'tutti' }, aperto: null, rubrica: null };
  }
  function carica() {
    try {
      var s = localStorage.getItem(CHIAVE);
      if (s) {
        var d = JSON.parse(s);
        var base = vuoto();
        d.impostazioni = Object.assign(base.impostazioni, d.impostazioni || {});
        d.liste = d.liste || [];
        d.gruppi = d.gruppi || [];
        return d;
      }
    } catch (e) { /* memoria non disponibile */ }
    return vuoto();
  }
  function salva() {
    try { localStorage.setItem(CHIAVE, JSON.stringify(dati)); }
    catch (e) { avviso('Attenzione: non riesco a salvare i dati su questo dispositivo.'); }
  }
  function trovaLista(id) { return dati.liste.filter(function (l) { return l.id === id; })[0]; }
  function trovaGruppo(id) { return dati.gruppi.filter(function (g) { return g.id === id; })[0]; }
  var personePerNuovo = null;   // «Scrivi un messaggio a questo gruppo»: le persone da mettere nel nuovo messaggio
  function nuovoId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  // ---------- contatti ----------
  function normalizzaNumero(grezzo) {
    var s = String(grezzo || '').trim();
    var internazionale = /^\+/.test(s) || /^00/.test(s.replace(/[^\d+]/g, ''));
    var n = s.replace(/[^\d]/g, '');
    if (/^00/.test(n)) n = n.slice(2);
    var pref = String(dati.impostazioni.prefisso || '').replace(/\D/g, '');
    if (!internazionale && pref) {
      var giaConPrefisso = n.indexOf(pref) === 0 && n.length >= pref.length + 9;
      if (!giaConPrefisso) n = pref + n;
    }
    return n;
  }

  var RE_NUMERO = /(\+|00)?\d[\d\s.\-\/()]{6,}\d/;

  function leggiRiga(riga) {
    riga = riga.replace(/^﻿/, '').trim();
    if (!riga) return null;
    if (/^(nome|name)\s*[;,\t]/i.test(riga)) return null;
    var m = riga.match(RE_NUMERO);
    if (!m) return null;
    var numero = normalizzaNumero(m[0]);
    if (numero.length < 8 || numero.length > 15) return null;
    var nome = (riga.slice(0, m.index) + ' ' + riga.slice(m.index + m[0].length))
      .replace(/[;,\t|:]+/g, ' ').replace(/^[\s~\-–]+|[\s\-–]+$/g, '').replace(/\s+/g, ' ').trim();
    return { nome: nome, numero: numero };
  }

  function leggiContatti(testo) {
    var visti = {}, out = [], scartate = 0;
    String(testo || '').split(/\r?\n/).forEach(function (r) {
      if (!r.trim()) return;
      var c = leggiRiga(r);
      if (!c) { scartate++; return; }
      if (visti[c.numero]) return;
      visti[c.numero] = true;
      out.push(c);
    });
    return { contatti: out, scartate: scartate };
  }

  // ---------- rubrica (file .vcf e contatti del telefono) ----------

  // Un solo numero per persona: meglio il cellulare che il fisso.
  function puntiNumero(t) {
    var n = normalizzaNumero(t.numero), p = 0;
    if (t.cellulare) p += 2;
    if (/^393/.test(n)) p += 3;        // cellulare italiano
    else if (/^390/.test(n)) p -= 3;   // fisso italiano
    return p;
  }
  function numeroMigliore(tel) {
    var meglio = null, punti = -Infinity;
    (tel || []).forEach(function (t) {
      if (!String(t.numero || '').replace(/\D/g, '')) return;
      var p = puntiNumero(t);
      if (p > punti) { punti = p; meglio = t.numero; }
    });
    return meglio;
  }

  // Android scrive i nomi con gli accenti così: "Nicol=C3=B2" (quoted-printable).
  function decodificaQP(s, charset) {
    var byte = [];
    for (var i = 0; i < s.length; i++) {
      var esa = s.substr(i + 1, 2);
      if (s[i] === '=' && /^[0-9A-F]{2}$/i.test(esa)) { byte.push(parseInt(esa, 16)); i += 2; }
      else Array.prototype.push.apply(byte, new TextEncoder().encode(s[i]));
    }
    try { return new TextDecoder(charset || 'utf-8').decode(new Uint8Array(byte)); }
    catch (e) { return new TextDecoder('utf-8').decode(new Uint8Array(byte)); }
  }
  // "D\'Amico" → "D'Amico", "Bar\, Sport" → "Bar, Sport"
  function togliEscape(s) { return String(s).replace(/\\[nN]/g, ' ').replace(/\\(.)/g, '$1'); }
  function dividiCampi(s) {
    return String(s).replace(/\\;/g, '\u0000').split(';').map(function (x) { return togliEscape(x.replace(/\u0000/g, ';')).trim(); });
  }

  function righeVcard(testo) {
    var out = [];
    String(testo).replace(/\r\n?/g, '\n').split('\n').forEach(function (r) {
      var prima = out[out.length - 1];
      if (prima !== undefined && /=$/.test(prima) && /QUOTED-PRINTABLE/i.test(prima.split(':')[0])) {
        out[out.length - 1] = prima.slice(0, -1) + r.replace(/^[ \t]/, '');   // riga spezzata (quoted-printable)
      } else if (prima !== undefined && /^[ \t]/.test(r)) {
        out[out.length - 1] = prima + r.slice(1);                              // riga piegata
      } else out.push(r);
    });
    return out;
  }

  function campoVcard(riga) {
    var i = riga.indexOf(':');
    if (i < 0) return null;
    var testa = riga.slice(0, i).split(';'), valore = riga.slice(i + 1);
    var param = testa.slice(1).join(';');
    if (/QUOTED-PRINTABLE/i.test(param)) valore = decodificaQP(valore, (param.match(/CHARSET=([^;]+)/i) || [])[1]);
    return { nome: testa[0].replace(/^.*\./, '').toUpperCase(), param: param, valore: valore };   // "item1.TEL" → "TEL"
  }

  function daVcard(testo) {
    var righe = [], scheda = null;
    righeVcard(testo).forEach(function (r) {
      var c = campoVcard(r);
      if (!c) return;
      if (c.nome === 'BEGIN' && /VCARD/i.test(c.valore)) scheda = { fn: '', n: '', tel: [] };
      else if (!scheda) return;
      else if (c.nome === 'FN') scheda.fn = togliEscape(c.valore).trim();
      else if (c.nome === 'N') { var p = dividiCampi(c.valore); scheda.n = [p[1], p[2], p[0]].filter(Boolean).join(' '); }
      else if (c.nome === 'TEL') scheda.tel.push({ numero: togliEscape(c.valore).replace(/^tel:/i, '').trim(), cellulare: /CELL|MOBILE|IPHONE/i.test(c.param) });
      else if (c.nome === 'END' && /VCARD/i.test(c.valore)) {
        var num = numeroMigliore(scheda.tel);
        var nome = (scheda.fn || scheda.n).replace(/[;\s]+/g, ' ').trim();
        if (num) righe.push((nome ? nome + ';' : '') + num);
        scheda = null;
      }
    });
    return righe.join('\n');
  }

  function contattiInTesto(lista) { return testoContatti(lista.contatti); }
  function testoContatti(contatti) {
    return contatti.map(function (c) { return (c.nome ? c.nome + ';' : '') + '+' + c.numero; }).join('\n');
  }

  // ---------- messaggio e link ----------
  function primoNome(nome) { return String(nome || '').split(/\s+/)[0] || ''; }

  function componi(messaggio, c) {
    var t = String(messaggio || '');
    if (c.nome) {
      return t.replace(/\{nomecompleto\}/gi, c.nome).replace(/\{nome\}/gi, primoNome(c.nome));
    }
    // senza nome: "Ciao {nome}, {nome}!" non deve diventare "Ciao,, !"
    return t.replace(/ ?\{nome(completo)?\}/gi, '').replace(/([,;:])(\s*[,;:])+/g, '$1').replace(/[,;:]\s*([.!?])/g, '$1').replace(/^\s+/, '');
  }

  function eIphone() {
    return /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function eTelefono() {
    return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function linkWhatsApp(numero, testo) {
    var enc = encodeURIComponent(testo);
    var modo = dati.impostazioni.modo;
    if (modo === 'web') return { href: 'https://web.whatsapp.com/send?phone=' + numero + '&text=' + enc, target: 'whatsapp_web' };
    if (modo === 'app') return { href: 'whatsapp://send?phone=' + numero + '&text=' + enc, target: '' };
    // iPhone con l'app sulla schermata Home: wa.me passerebbe da una pagina web dentro l'app
    // (un tocco in più all'andata e una finestra da chiudere al ritorno): meglio aprire WhatsApp diretto.
    if (eIphone() && navigator.standalone === true) return { href: 'whatsapp://send?phone=' + numero + '&text=' + enc, target: '' };
    if (eTelefono()) return { href: 'https://wa.me/' + numero + '?text=' + enc, target: '' };
    return { href: 'whatsapp://send?phone=' + numero + '&text=' + enc, target: '' };
  }

  // ---------- interfaccia ----------
  // Avviso in basso; con "azione" diventa una barretta con un pulsante (es. Annulla).
  function avviso(testo, azione) {
    var t = document.getElementById('toast');
    t.textContent = '';
    var s = document.createElement('span'); s.textContent = testo; t.appendChild(s);
    if (azione) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = azione.testo;
      b.onclick = function () { nascondiAvviso(); azione.fai(); };
      t.appendChild(b);
    }
    t.classList.add('visibile');
    clearTimeout(avviso._t);
    avviso._t = setTimeout(nascondiAvviso, azione ? 8000 : 2600);   // con "Annulla" resta di più: si torna da WhatsApp
  }
  function nascondiAvviso() { clearTimeout(avviso._t); document.getElementById('toast').classList.remove('visibile'); }
  function clona(id) { return document.getElementById(id).content.cloneNode(true); }
  function $(sel, radice) { return (radice || document).querySelector(sel); }

  // opz: { indietro: true, destra: 'impostazioni' | 'modifica', casa: true }
  function intestazione(titolo, opz) {
    opz = opz || {};
    document.getElementById('titolo').textContent = titolo;
    document.getElementById('indietro').hidden = !opz.indietro;
    document.getElementById('impostazioni').hidden = opz.destra !== 'impostazioni';
    document.getElementById('testa-modifica').hidden = opz.destra !== 'modifica';
    document.body.classList.toggle('casa', !!opz.casa);
    var schede = document.getElementById('schede');
    schede.hidden = !opz.schede;
    document.body.classList.toggle('con-schede', !!opz.schede);
    schede.querySelectorAll('a').forEach(function (a) {
      var attiva = a.getAttribute('data-s') === opz.schede;
      a.classList.toggle('attiva', attiva);
      if (attiva) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    document.title = opz.casa ? 'Invio WhatsApp' : titolo + ' – Invio WhatsApp';
  }
  function vai(hash) { if (location.hash === hash) mostra(); else location.hash = hash; }

  function copiaTesto(testo, dentro) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(testo);
    return new Promise(function (ok, ko) {
      var t = document.createElement('textarea');
      t.value = testo; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      (dentro || document.body).appendChild(t); t.select(); t.setSelectionRange(0, testo.length);
      var fatto = false;
      try { fatto = document.execCommand('copy'); } catch (e) { /* niente */ }
      t.remove();
      if (fatto) ok(); else ko();
    });
  }

  function quanti(n, uno, tanti) { return n + ' ' + (n === 1 ? uno : tanti); }
  // "a Mario", ma "ad Anna"
  function aChi(nome) { return (/^[aA]/.test(nome) ? 'ad ' : 'a ') + nome; }

  // +39 3331234567 → "+39 333 123 4567", per leggerlo a colpo d'occhio
  function numeroBello(numero) {
    var n = String(numero || '');
    var m = n.match(/^39(3\d{2})(\d{3})(\d{3,5})$/);
    if (m) return '+39 ' + m[1] + ' ' + m[2] + ' ' + m[3];
    m = n.match(/^39(0\d{1,3})(\d{3,8})$/);
    if (m) return '+39 ' + m[1] + ' ' + m[2];
    return '+' + n;
  }

  function scegli(titolo, opzioni, passi, sotto) {
    var d = document.createElement('dialog');
    var h = document.createElement('h3'); h.textContent = titolo; d.appendChild(h);
    if (sotto && sotto.nodeType) d.appendChild(sotto);
    else if (sotto) { var ps = document.createElement('p'); ps.className = 'sotto'; ps.textContent = sotto; d.appendChild(ps); }
    if (passi && passi.length) {
      var ol = document.createElement('ol');
      passi.forEach(function (t) { var li = document.createElement('li'); li.textContent = t; ol.appendChild(li); });
      d.appendChild(ol);
    }
    opzioni.concat([{ testo: 'Chiudi', classe: '' }]).forEach(function (o) {
      var b = document.createElement('button');
      b.className = 'grande ' + (o.classe || '');
      b.textContent = o.testo;
      b.onclick = function () { d.close(); d.remove(); if (o.azione) o.azione(); };
      d.appendChild(b);
    });
    d.addEventListener('cancel', function () { setTimeout(function () { d.remove(); }, 0); });
    d.addEventListener('click', function (e) {   // tocco fuori dalla finestra = chiudi
      var r = d.getBoundingClientRect();
      if (e.target === d && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right)) { d.close(); d.remove(); }
    });
    document.body.appendChild(d);
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  }

  // ---------- schermate ----------
  // profondità delle schermate, per farle scorrere avanti o indietro come in un'app
  var profonditaPrima = null;
  function profondita(h) {
    if (/^#\/lista\/[^/]+\/modifica$/.test(h)) return 2;
    if (/^#\/(lista\/[^/]+|nuova|impostazioni|gruppo\/[^/]+)$/.test(h)) return 1;
    return 0;
  }

  function mostra() {
    clearInterval(timerAttesa);
    document.body.classList.remove('vista-tutti');
    var h = location.hash || '#/';
    var m;
    if ((m = h.match(/^#\/lista\/([^/]+)\/modifica$/))) schermoModifica(trovaLista(m[1]));
    else if ((m = h.match(/^#\/lista\/([^/]+)$/))) schermoInvio(trovaLista(m[1]));
    else if (h === '#/nuova') schermoModifica(null);
    else if (h === '#/impostazioni') schermoImpostazioni();
    else if (h === '#/gruppi') schermoGruppi();
    else if (h === '#/gruppo/nuovo') schermoGruppo(null);
    else if ((m = h.match(/^#\/gruppo\/([^/]+)$/))) { if (trovaGruppo(m[1])) schermoGruppo(trovaGruppo(m[1])); else return vai('#/gruppi'); }
    else schermoHome();
    var p = profondita(location.hash || '#/'), s = app.querySelector('.schermata');
    if (s && profonditaPrima !== null && p !== profonditaPrima) s.classList.add(p > profonditaPrima ? 'va-avanti' : 'va-indietro');
    profonditaPrima = p;
  }

  function el(tag, classe, testo) {
    var x = document.createElement(tag);
    if (classe) x.className = classe;
    if (testo != null) x.textContent = testo;
    return x;
  }
  function icona(nome) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg'); svg.setAttribute('class', 'ico'); svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS(ns, 'use'); use.setAttribute('href', '#ic-' + nome);
    svg.appendChild(use);
    return svg;
  }

  function schermoHome() {
    intestazione('Messaggi', { destra: 'impostazioni', casa: true, schede: 'messaggi' });
    app.innerHTML = '';
    app.appendChild(clona('t-home'));
    var box = $('#liste');
    if (!dati.liste.length) {
      var v = el('div', 'vuoto-casa');
      var img = el('img'); img.src = 'icon-192.png'; img.alt = '';
      v.appendChild(img);
      v.appendChild(el('h2', '', 'Prepara il primo messaggio'));
      v.appendChild(el('p', '', 'Scrivi il messaggio una volta e scegli le persone, dalla rubrica o da un gruppo. L\'app apre ogni chat con il nome giusto già scritto: tu tocchi Invia in WhatsApp.'));
      box.parentNode.insertBefore(v, box);
    }
    dati.liste.slice().sort(function (a, b) { return (b.aggiornata || 0) - (a.aggiornata || 0); }).forEach(function (l) {
      var tot = l.contatti.length;
      var fatti = l.contatti.filter(function (c) { return c.stato === 'inviato'; }).length;
      var restano = l.contatti.filter(function (c) { return c.stato === 'dafare'; }).length;
      var li = el('li'), b = el('button', 'riga-lista'); b.type = 'button';
      var t = el('span', 'testo');
      t.appendChild(el('span', 'titolo', l.nome || 'Messaggio senza titolo'));
      var saltati = tot - fatti - restano;
      t.appendChild(el('span', 'sotto', !restano && tot
        ? (saltati ? 'Fatto: ' + quanti(fatti, 'inviato', 'inviati') + ', ' + quanti(saltati, 'saltato', 'saltati') : 'Fatto: ' + quanti(tot, 'persona', 'persone'))
        : quanti(fatti, 'inviato', 'inviati') + ' su ' + tot + (saltati ? ', ' + quanti(saltati, 'saltato', 'saltati') : '')));
      var a = el('span', 'anello' + (!restano && tot ? ' fatto' : ''));
      a.style.setProperty('--p', tot ? Math.round(fatti / tot * 100) : 0);
      a.setAttribute('aria-hidden', 'true');
      if (!restano && tot) a.appendChild(icona('spunta'));
      b.appendChild(t); b.appendChild(a);
      b.onclick = function () { vai('#/lista/' + l.id); };
      li.appendChild(b); box.appendChild(li);
    });
    $('#nuova').onclick = function () { vai('#/nuova'); };
  }

  // Strumenti per scegliere le persone, uguali per i messaggi e per i gruppi:
  // rubrica del telefono, file, elenco da spuntare e (nei messaggi) i gruppi.
  // eCon è la casella con le persone (una per riga), aggiorna() ridisegna i conteggi.
  function strumentiPersone(eCon, aggiorna, opz) {
    function aggiungiRighe(testo) {
      var prima = leggiContatti(eCon.value).contatti.length;
      eCon.value = (eCon.value.trim() ? eCon.value.trim() + '\n' : '') + String(testo).trim();
      aggiorna();
      var nuovi = leggiContatti(eCon.value).contatti.length - prima;
      avviso(nuovi > 0 ? (nuovi === 1 ? 'Aggiunto 1 contatto' : 'Aggiunti ' + nuovi + ' contatti') : 'Nessun contatto nuovo con un numero valido');
    }

    $('#m-file').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        var testo = String(r.result);
        if (!/BEGIN:VCARD/i.test(testo)) return aggiungiRighe(testo);
        // file della rubrica: lo teniamo su questo dispositivo e si scelgono i contatti
        var letti = leggiContatti(daVcard(testo)).contatti;
        if (!letti.length) return avviso('Nel file non ho trovato contatti con un numero');
        dati.rubrica = { contatti: letti, il: Date.now() };
        salva();
        sceltaContatti();
      };
      r.readAsText(f);
      e.target.value = '';
    };

    // Elenco della rubrica con le caselle da spuntare: chi è spuntato sta nella lista.
    function sceltaContatti() {
      var rub = dati.rubrica.contatti.slice().sort(function (a, b) {
        if (!a.nome !== !b.nome) return a.nome ? -1 : 1;
        return a.nome.localeCompare(b.nome, 'it', { sensitivity: 'base' });
      });
      var presenti = {};
      leggiContatti(eCon.value).contatti.forEach(function (c) { presenti[c.numero] = true; });
      var scelti = {};
      rub.forEach(function (c) { if (presenti[c.numero]) scelti[c.numero] = true; });

      function el(tag, classe, testo) {
        var x = document.createElement(tag);
        if (classe) x.className = classe;
        if (testo != null) x.textContent = testo;
        return x;
      }
      function semplice(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

      var d = el('dialog', 'scelta');
      var testa = el('div', 'scelta-testa');
      testa.appendChild(el('h3', '', opz.titoloScelta || 'A chi mandi il messaggio?'));
      var cerca = el('input'); cerca.type = 'search'; cerca.placeholder = 'Cerca nome o numero';
      testa.appendChild(cerca);
      var riga = el('div', 'riga');
      var bTutti = el('button', 'piccolo', 'Tutti'), bNessuno = el('button', 'piccolo', 'Nessuno');
      var conta = el('span', 'aiuto scelta-conta');
      riga.appendChild(bTutti); riga.appendChild(bNessuno); riga.appendChild(conta);
      testa.appendChild(riga);
      d.appendChild(testa);

      var ul = el('ul', 'scelta-lista');
      var voci = rub.map(function (c) {
        var li = el('li'), lab = el('label'), cb = el('input');
        cb.type = 'checkbox'; cb.checked = !!scelti[c.numero];
        cb.onchange = function () { if (cb.checked) scelti[c.numero] = true; else delete scelti[c.numero]; contaScelti(); };
        var testo = el('div');
        testo.appendChild(el('div', '', c.nome || 'Senza nome'));
        testo.appendChild(el('div', 'n', '+' + c.numero));
        lab.appendChild(cb); lab.appendChild(testo); li.appendChild(lab); ul.appendChild(li);
        return { li: li, cb: cb, c: c, chiave: semplice(c.nome) + ' ' + c.numero };
      });
      d.appendChild(ul);
      var vuoto = el('p', 'aiuto centro', 'Nessun contatto trovato'); vuoto.hidden = true;
      d.appendChild(vuoto);

      var piede = el('div', 'scelta-piede');
      var bFatto = el('button', 'grande verde');
      var bAnnulla = el('button', 'grande', 'Annulla');
      var quando = new Date(dati.rubrica.il).toLocaleDateString('it-IT');
      var nota = el('p', 'aiuto centro', 'Rubrica importata il ' + quando + ' · ');
      var bDiNuovo = el('button', 'link', 'Importa di nuovo');
      nota.appendChild(bDiNuovo);
      piede.appendChild(bFatto); piede.appendChild(bAnnulla); piede.appendChild(nota);
      d.appendChild(piede);

      function contaScelti() {
        var n = Object.keys(scelti).length;
        conta.textContent = n === 1 ? '1 scelto' : n + ' scelti';
        bFatto.textContent = 'Fatto (' + n + ')';
      }
      function visibili() { return voci.filter(function (v) { return !v.li.hidden; }); }
      cerca.oninput = function () {
        var q = semplice(cerca.value.trim()), cifre = cerca.value.replace(/\D/g, '');
        voci.forEach(function (v) {
          v.li.hidden = !!q && v.chiave.indexOf(q) < 0 && !(cifre && v.c.numero.indexOf(cifre) >= 0);
        });
        vuoto.hidden = visibili().length > 0;
      };
      bTutti.onclick = function () { visibili().forEach(function (v) { v.cb.checked = true; scelti[v.c.numero] = true; }); contaScelti(); };
      bNessuno.onclick = function () { visibili().forEach(function (v) { v.cb.checked = false; delete scelti[v.c.numero]; }); contaScelti(); };
      function chiudi() { d.close(); d.remove(); }
      bAnnulla.onclick = chiudi;
      d.addEventListener('cancel', function () { d.remove(); });
      bDiNuovo.onclick = function () { chiudi(); guidaRubrica(); };
      bFatto.onclick = function () {
        // tolgo chi era della rubrica ed è stato tolto, aggiungo i nuovi spuntati
        var inRubrica = {}, gia = {};
        rub.forEach(function (c) { inRubrica[c.numero] = true; });
        var righe = eCon.value.split(/\r?\n/).filter(function (r) {
          var c = r.trim() ? leggiRiga(r) : null;
          if (c && inRubrica[c.numero] && !scelti[c.numero]) return false;
          if (c) gia[c.numero] = true;
          return r.trim() !== '';
        });
        rub.forEach(function (c) {
          if (scelti[c.numero] && !gia[c.numero]) righe.push((c.nome ? c.nome + ';' : '') + '+' + c.numero);
        });
        eCon.value = righe.join('\n');
        chiudi();
        aggiorna();
        var n = leggiContatti(eCon.value).contatti.length;
        avviso(n === 1 ? 'Ora c\'è 1 persona' : 'Ora ci sono ' + n + ' persone');
      };

      contaScelti();
      d.setAttribute('autofocus', '');   // niente tastiera all'apertura
      document.body.appendChild(d);
      if (d.showModal) d.showModal(); else d.setAttribute('open', '');
      if (document.activeElement === cerca) cerca.blur();
    }

    function guidaRubrica() {
      var iphone = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      var android = /Android/i.test(navigator.userAgent);
      // iPhone: il modo più comodo è accendere in Safari la scelta diretta dalla rubrica
      var consiglio = null;
      if (iphone) {
        consiglio = document.createDocumentFragment();
        var box = el('div', 'consiglio');
        box.appendChild(el('p', 'consiglio-titolo', 'Il modo più comodo: scegli i contatti direttamente dalla rubrica'));
        box.appendChild(el('p', '', 'Apri Impostazioni → App → Safari → Avanzate → Feature Flags e attiva «Contact Picker API». ' +
          'Su iOS 17 o prima: Impostazioni → Safari → Avanzate → Feature Flags.'));
        box.appendChild(el('p', '', 'Poi chiudi e riapri questa app: il pulsante «Dalla rubrica del telefono» aprirà la rubrica dell\'iPhone.'));
        consiglio.appendChild(box);
        consiglio.appendChild(el('p', 'consiglio-oppure', 'Oppure, senza cambiare impostazioni, esporta i contatti:'));
      }
      var passi = iphone ? [
        'Apri l\'app Contatti e tocca «Liste» in alto a sinistra.',
        'Tieni il dito su una lista (per esempio «Tutti i contatti», o una lista che hai creato) e scegli «Esporta».',
        'Salva il file in «File».',
        'Torna qui, tocca «Scegli il file» e prendi il file appena salvato.'
      ] : android ? [
        'Il modo più comodo: apri questa pagina con Chrome, lì scegli i contatti direttamente dalla rubrica.',
        'Oppure apri l\'app Contatti, cerca «Esporta» (di solito in «Correggi e gestisci» o «Gestisci contatti») e salva il file .vcf.',
        'Torna qui, tocca «Scegli il file» e prendi il file .vcf.'
      ] : [
        'Esporta i contatti in un file .vcf: da Google Contatti con «Esporta» → vCard, da iCloud selezionando i contatti → «Esporta vCard».',
        'Poi tocca «Scegli il file» e prendi il file.'
      ];
      scegli('Contatti dalla rubrica', [{ testo: 'Scegli il file', classe: 'verde', azione: function () { $('#m-file').click(); } }], passi, consiglio);
    }

    $('#m-rubrica').onclick = function () {
      if (!('contacts' in navigator && navigator.contacts && navigator.contacts.select)) {
        return dati.rubrica && dati.rubrica.contatti.length ? sceltaContatti() : guidaRubrica();
      }
      // Android con Chrome: la scelta la fa direttamente la rubrica del telefono
      navigator.contacts.select(['name', 'tel'], { multiple: true }).then(function (scelti) {
        var righe = [];
        scelti.forEach(function (c) {
          var nome = String((c.name && c.name[0]) || '').replace(/[;\s]+/g, ' ').trim();
          var num = numeroMigliore((c.tel || []).map(function (t) { return { numero: t, cellulare: false }; }));
          if (num) righe.push((nome ? nome + ';' : '') + num);
        });
        if (righe.length) aggiungiRighe(righe.join('\n'));
      }).catch(function () {});
    };

    // «Da un gruppo»: si spuntano uno o più gruppi e le loro persone entrano qui (senza doppioni)
    var bGruppo = $('#m-gruppo');
    if (bGruppo) bGruppo.onclick = function () {
      var gruppi = dati.gruppi.filter(function (g) { return g.id !== opz.escludiGruppo && g.contatti.length; })
        .sort(function (a, b) { return a.nome.localeCompare(b.nome, 'it', { sensitivity: 'base' }); });
      if (!gruppi.length) {
        return scegli('Non hai ancora gruppi', [], null, 'Creali nella scheda «Gruppi» in basso, per esempio «Direttivo» o «Soci». Poi qui li scegli con un tocco.');
      }
      var presenti = {}, scelti = {};
      leggiContatti(eCon.value).contatti.forEach(function (c) { presenti[c.numero] = true; });
      var d = el('dialog', 'scelta-gruppi');
      d.appendChild(el('h3', '', 'Da quali gruppi?'));
      d.appendChild(el('p', 'sotto', 'Le persone che ci sono già non vengono ripetute.'));
      var ul = el('ul', 'scelta-lista');
      gruppi.forEach(function (g) {
        var li = el('li'), lab = el('label'), cb = el('input'); cb.type = 'checkbox';
        cb.onchange = function () { if (cb.checked) scelti[g.id] = true; else delete scelti[g.id]; conta(); };
        var t = el('div');
        t.appendChild(el('div', '', g.nome));
        t.appendChild(el('div', 'n', quanti(g.contatti.length, 'persona', 'persone')));
        lab.appendChild(cb); lab.appendChild(t); li.appendChild(lab); ul.appendChild(li);
      });
      d.appendChild(ul);
      var bAgg = el('button', 'grande verde'), bNo = el('button', 'grande', 'Chiudi');
      function nuovi() {
        var visti = {}, righe = [];
        gruppi.forEach(function (g) {
          if (!scelti[g.id]) return;
          g.contatti.forEach(function (c) {
            if (presenti[c.numero] || visti[c.numero]) return;
            visti[c.numero] = true; righe.push((c.nome ? c.nome + ';' : '') + '+' + c.numero);
          });
        });
        return righe;
      }
      function conta() {
        var n = nuovi().length, qualcuno = Object.keys(scelti).length > 0;
        bAgg.textContent = !qualcuno ? 'Scegli un gruppo' : n ? 'Aggiungi ' + quanti(n, 'persona', 'persone') : 'Ci sono già tutti';
        bAgg.disabled = !n;
      }
      function chiudi() { d.close(); d.remove(); }
      bAgg.onclick = function () { var r = nuovi(); chiudi(); if (r.length) aggiungiRighe(r.join('\n')); };
      bNo.onclick = chiudi;
      d.addEventListener('cancel', function () { setTimeout(function () { d.remove(); }, 0); });
      d.appendChild(bAgg); d.appendChild(bNo);
      conta();
      document.body.appendChild(d);
      if (d.showModal) d.showModal(); else d.setAttribute('open', '');
    };

    return { aggiungiRighe: aggiungiRighe };
  }

  function schermoModifica(lista) {
    var nuova = !lista;
    intestazione(nuova ? 'Nuovo messaggio' : 'Modifica messaggio', { indietro: true });
    app.innerHTML = '';
    app.appendChild(clona('t-modifica'));
    var eNome = $('#m-nome'), eMsg = $('#m-messaggio'), eCon = $('#m-contatti');
    var eAnt = $('#m-anteprima'), eCont = $('#m-conteggio');

    if (lista) {
      eNome.value = lista.nome || '';
      eMsg.value = lista.messaggio || '';
      eCon.value = contattiInTesto(lista);
      $('#m-elimina').hidden = false;
    } else {
      eMsg.value = 'Ciao {nome}, ';
      if (personePerNuovo) { eCon.value = personePerNuovo; personePerNuovo = null; }
    }

    function aggiorna() {
      var r = leggiContatti(eCon.value);
      var esempio = r.contatti.filter(function (c) { return c.nome; })[0] || { nome: 'Mario Rossi' };
      var vuoto = !eMsg.value.trim();
      $('#m-anteprima-box').hidden = vuoto;
      eAnt.textContent = vuoto ? '' : componi(eMsg.value, esempio);
      $('#m-anteprima-chi').textContent = 'Così lo legge ' + primoNome(esempio.nome) + ':';
      var n = r.contatti.length, senzaNome = r.contatti.filter(function (c) { return !c.nome; }).length;
      var frasi = [n === 1 ? '1 persona riceverà il messaggio.' : n + ' persone riceveranno il messaggio.'];
      $('#m-salva-gruppo').hidden = !n;
      if (senzaNome) frasi.push(senzaNome === 1 ? '1 senza nome: riceverà il messaggio senza nome.' : senzaNome + ' senza nome: riceveranno il messaggio senza nome.');
      if (r.scartate) frasi.push(r.scartate === 1 ? '1 riga senza un numero valido verrà ignorata.' : r.scartate + ' righe senza un numero valido verranno ignorate.');
      eCont.textContent = frasi.join(' ');
    }
    eMsg.oninput = aggiorna; eCon.oninput = aggiorna; aggiorna();

    function inserisci(segnaposto) {
      var a = eMsg.selectionStart != null ? eMsg.selectionStart : eMsg.value.length, b = eMsg.selectionEnd != null ? eMsg.selectionEnd : a;
      if (document.activeElement !== eMsg && a === 0 && b === 0) a = b = eMsg.value.length;
      eMsg.value = eMsg.value.slice(0, a) + segnaposto + eMsg.value.slice(b);
      eMsg.focus(); eMsg.selectionStart = eMsg.selectionEnd = a + segnaposto.length; aggiorna();
    }
    $('#m-inserisci').onclick = function () { inserisci('{nome}'); };
    $('#m-inserisci-tutto').onclick = function () { inserisci('{nomecompleto}'); };
    // toccando i gettoni la tastiera resta aperta
    ['#m-inserisci', '#m-inserisci-tutto'].forEach(function (s) { $(s).onmousedown = function (e) { e.preventDefault(); }; });

    strumentiPersone(eCon, aggiorna, {});
    $('#m-salva-gruppo').onclick = function () { salvaComeGruppo(leggiContatti(eCon.value).contatti, eNome.value.trim()); };

    $('#m-salva').onclick = function () {
      var msg = eMsg.value.trim();
      var r = leggiContatti(eCon.value);
      if (!msg) { avviso('Scrivi il messaggio'); eMsg.focus(); return; }
      if (!r.contatti.length) { avviso('Aggiungi almeno un contatto con il numero'); eCon.focus(); return; }
      var vecchi = {};
      if (lista) lista.contatti.forEach(function (c) { vecchi[c.numero] = c; });
      var contatti = r.contatti.map(function (c) {
        var v = vecchi[c.numero];
        return { nome: c.nome, numero: c.numero, stato: v ? v.stato : 'dafare', quando: v ? v.quando : null };
      });
      if (!lista) { lista = { id: nuovoId(), creata: Date.now() }; dati.liste.push(lista); }
      lista.nome = eNome.value.trim() || 'Messaggio del ' + new Date().toLocaleDateString('it-IT');
      lista.messaggio = msg;
      lista.contatti = contatti;
      lista.aggiornata = Date.now();
      salva();
      if (nuova) history.replaceState(null, '', '#/');
      vai('#/lista/' + lista.id);
    };

    $('#m-elimina').onclick = function () {
      scegli('Eliminare «' + (lista.nome || 'questo messaggio') + '»?', [{
        testo: 'Sì, elimina', classe: 'rosso-testo', azione: function () {
          dati.liste = dati.liste.filter(function (l) { return l !== lista; });
          salva(); vai('#/');
        }
      }]);
    };
  }

  function schermoInvio(lista) {
    if (!lista) return vai('#/');
    intestazione(lista.nome || 'Messaggio', { indietro: true, destra: 'modifica' });
    var mostrato = null;   // chi c'è ora nella scheda grande, per farlo scorrere quando cambia
    app.innerHTML = '';
    app.appendChild(clona('t-invio'));

    var bApri = $('#i-apri');

    function corrente() {
      if (scelto) {
        var s = lista.contatti.filter(function (c) { return c.numero === scelto; })[0];
        if (s && s.stato !== 'inviato') return s;
        scelto = null;
      }
      return lista.contatti.filter(function (c) { return c.stato === 'dafare'; })[0] || null;
    }

    function disegna() {
      var tot = lista.contatti.length;
      var conta = { dafare: 0, inviato: 0, saltato: 0 };
      lista.contatti.forEach(function (x) { conta[x.stato] = (conta[x.stato] || 0) + 1; });
      var inv = conta.inviato, sal = conta.saltato;
      $('#i-barra').style.width = (tot ? inv / tot * 100 : 0) + '%';
      $('#i-stato').textContent = quanti(inv, 'inviato', 'inviati') + ' su ' + tot + (sal ? ', ' + quanti(sal, 'saltato', 'saltati') : '');

      var c = corrente();
      $('#i-fine').hidden = !!c;
      if (!c) {
        $('#i-fine-testo').textContent = (inv === 1 ? 'Hai scritto a 1 persona' : 'Hai scritto a ' + inv + ' persone') +
          (sal ? (sal === 1 ? '. 1 l\'hai saltata: la trovi in «Saltati».' : '. ' + sal + ' le hai saltate: le trovi in «Saltati».') : '.');
      }

      $('#i-broadcast').hidden = inv === tot;

      // «Tutti insieme» o «Una alla volta»
      var vistaTutti = dati.impostazioni.vista === 'tutti';
      $('#i-uno').hidden = vistaTutti;
      $('#i-tutti-box').hidden = !vistaTutti;
      app.querySelector('.schermata').classList.toggle('vista-tutti', vistaTutti);
      document.body.classList.toggle('vista-tutti', vistaTutti);
      document.querySelectorAll('.vista button').forEach(function (b) {
        var si = (b.getAttribute('data-v') === 'tutti') === vistaTutti;
        b.classList.toggle('attivo', si); b.setAttribute('aria-pressed', si ? 'true' : 'false');
      });
      if (vistaTutti) {
        if (!c) $('#i-fine-testo').textContent = $('#i-fine-testo').textContent.replace(/: la trovi in «Saltati»\.|: le trovi in «Saltati»\./, ': le trovi nell\'elenco qui sotto.');
        disegnaTutti(); aggiornaPulsante(null); return;
      }

      $('#i-scheda').hidden = !c;
      if (c) {
        var chi = $('#i-chi'), num = $('#i-numero');
        num.textContent = '';
        if (c.nome) {
          chi.textContent = primoNome(c.nome);
          var resto = c.nome.slice(primoNome(c.nome).length).trim();
          if (resto) { num.appendChild(el('b', '', resto)); num.appendChild(document.createTextNode('  ')); }
          num.appendChild(document.createTextNode(numeroBello(c.numero)));
        } else {
          chi.textContent = numeroBello(c.numero);
          num.textContent = 'Senza nome';
        }
        chi.classList.toggle('lungo', !c.nome || primoNome(c.nome).length > 9);
        var testo = componi(lista.messaggio, c);
        $('#i-testo').textContent = testo;
        var l = linkWhatsApp(c.numero, testo);
        bApri.href = l.href;
        if (l.target) bApri.target = l.target; else bApri.removeAttribute('target');
        aggiornaPulsante(c);
        if (mostrato !== null && mostrato !== c.numero) {
          var p = $('#i-persona'); p.classList.remove('entra'); void p.offsetWidth; p.classList.add('entra');
        }
        mostrato = c.numero;
      } else mostrato = null;

      var ul = $('#i-elenco'); ul.innerHTML = '';
      var vis = lista.contatti.filter(function (x) {
        return filtro === 'tutti' || (filtro === 'dafare' && x.stato === 'dafare') ||
          (filtro === 'inviati' && x.stato === 'inviato') || (filtro === 'saltati' && x.stato === 'saltato');
      });
      if (!vis.length) {
        ul.appendChild(el('li', 'vuoto', filtro === 'dafare' ? 'Non resta nessuno da fare' : filtro === 'inviati' ? 'Non hai ancora inviato a nessuno' : filtro === 'saltati' ? 'Non hai saltato nessuno' : 'Nessuno nella lista'));
      }
      vis.forEach(function (x) {
        var li = el('li');
        var sx = el('div');
        sx.appendChild(el('div', 'nome', x.nome || 'Senza nome'));
        sx.appendChild(el('div', 'n', numeroBello(x.numero)));
        li.appendChild(sx);
        var adesso = c && x.numero === c.numero;
        if (adesso) li.appendChild(el('span', 's adesso', 'adesso'));
        else if (x.stato === 'inviato') li.appendChild(el('span', 's inviato', 'inviato'));
        else if (x.stato === 'saltato') li.appendChild(el('span', 's saltato', 'saltato'));
        li.onclick = function () { menuContatto(x); };
        ul.appendChild(li);
      });
      var nomi = { dafare: ['Da fare', conta.dafare], inviati: ['Inviati', inv], saltati: ['Saltati', sal], tutti: ['Tutti', tot] };
      document.querySelectorAll('.filtri button').forEach(function (b) {
        var f = b.getAttribute('data-f');
        b.textContent = nomi[f][0];
        b.appendChild(el('span', 'num', String(nomi[f][1])));
        b.classList.toggle('attivo', f === filtro);
        b.setAttribute('aria-pressed', f === filtro ? 'true' : 'false');
      });
    }

    // Tutti i messaggi già pronti, uno per riga, ognuno con il suo «Invia».
    // Le righe sono tutte alte uguali: quando una diventa «Inviato» le altre non si spostano.
    function disegnaTutti() {
      var ul = $('#i-tutti'); ul.innerHTML = '';
      lista.contatti.forEach(function (x) {
        var li = el('li', x.stato === 'inviato' ? 'inviato' : x.stato === 'saltato' ? 'saltato' : '');
        li.setAttribute('data-numero', x.numero);
        var t = el('div', 'rt-testo');
        var nome = el('div', 'rt-nome');
        nome.appendChild(el('span', '', x.nome || numeroBello(x.numero)));
        if (x.stato === 'saltato') nome.appendChild(el('span', 's saltato', 'saltato'));
        t.appendChild(nome);
        t.appendChild(el('div', 'rt-msg', componi(lista.messaggio, x)));
        t.onclick = function () { menuContatto(x); };
        li.appendChild(t);
        if (x.stato === 'inviato') {
          var fatto = el('span', 'rt-fatto'); fatto.appendChild(icona('spunta')); fatto.appendChild(el('span', '', 'Inviato'));
          fatto.onclick = function () { menuContatto(x); };
          li.appendChild(fatto);
        } else {
          var a = el('a', 'rt-invia');
          var l = linkWhatsApp(x.numero, componi(lista.messaggio, x));
          a.href = l.href; if (l.target) a.target = l.target; a.rel = 'noopener';
          a.setAttribute('aria-label', 'Invia ' + aChi(x.nome ? primoNome(x.nome) : numeroBello(x.numero)));
          a.appendChild(icona('invia')); a.appendChild(el('span', 'rt-scritta', 'Invia'));
          a.onclick = function (e) { apri(x, e, a); };
          li.appendChild(a);
        }
        ul.appendChild(li);
      });
    }

    function aggiornaPulsante(c) {
      clearInterval(timerAttesa);
      var scritta = $('#i-apri-testo'), box = $('#i-tutti');
      function tick() {
        var resto = Math.ceil((fineAttesa - Date.now()) / 1000);
        var inPausa = resto > 0;
        box.classList.toggle('attesa', inPausa);
        box.querySelectorAll('.rt-scritta').forEach(function (s) { s.textContent = inPausa ? resto + ' s' : 'Invia'; });
        if (inPausa) {
          bApri.classList.add('attesa');
          scritta.textContent = 'Pausa… ' + resto + ' s';
        } else {
          clearInterval(timerAttesa);
          bApri.classList.remove('attesa');
          if (c) scritta.textContent = 'Apri WhatsApp per ' + (c.nome ? primoNome(c.nome) : numeroBello(c.numero));
        }
      }
      tick();
      if (fineAttesa > Date.now()) timerAttesa = setInterval(tick, 250);
    }

    function segna(c, stato) {
      c.stato = stato;
      c.quando = stato === 'dafare' ? null : Date.now();
      lista.aggiornata = Date.now();
      salva();
    }

    function menuContatto(x) {
      var op = [];
      if (x.stato !== 'inviato' && dati.impostazioni.vista !== 'tutti') op.push({ testo: 'Invia ora ' + aChi(x.nome ? primoNome(x.nome) : 'questo numero'), classe: 'verde', azione: function () {
        if (x.stato === 'saltato') segna(x, 'dafare');
        scelto = x.numero; disegna(); window.scrollTo({ top: 0, behavior: 'smooth' });
      } });
      if (x.stato !== 'inviato') op.push({ testo: 'Segna come inviato', azione: function () { segna(x, 'inviato'); disegna(); } });
      if (x.stato !== 'dafare') op.push({ testo: 'Rimetti da fare', azione: function () { segna(x, 'dafare'); disegna(); } });
      if (x.stato === 'dafare') op.push({ testo: 'Salta', azione: function () { segna(x, 'saltato'); disegna(); } });
      scegli(x.nome || 'Senza nome', op, null, numeroBello(x.numero));
    }

    // Quando si apre WhatsApp ricordiamo chi stiamo contattando (e dov'era il pulsante sullo schermo).
    function apri(c, e, a) {
      if (fineAttesa > Date.now()) { e.preventDefault(); return; }
      if (!c || c.stato === 'inviato') { e.preventDefault(); return; }
      // doppio tocco per sbaglio: non apriamo la stessa chat due volte
      if (dati.aperto && dati.aperto.numero === c.numero && Date.now() - dati.aperto.t < 2000) { e.preventDefault(); return; }
      dati.aperto = { lista: lista.id, numero: c.numero, t: Date.now(), y: Math.round(a.getBoundingClientRect().top) };
      salva();
      if (a.getAttribute('href').indexOf('whatsapp://') === 0) {
        // su computer la pagina resta aperta: evitiamo che il browser la lasci
        e.preventDefault();
        window.location.href = a.getAttribute('href');
      }
    }
    bApri.onclick = function (e) { apri(corrente(), e, bApri); };

    // «Un solo Invia per tutti»: la lista broadcast di WhatsApp.
    // L'app prepara il testo senza il nome e aiuta a farlo in WhatsApp; l'invio resta in WhatsApp.
    $('#i-broadcast').onclick = function () {
      var conNome = /\{nome(completo)?\}/i.test(lista.messaggio);
      var testo = componi(lista.messaggio, { nome: '' }).replace(/^[\s,;:.!?-]+/, '');
      testo = testo.charAt(0).toUpperCase() + testo.slice(1);
      var persone = lista.contatti.filter(function (x) { return x.stato !== 'inviato'; });
      if (!persone.length) persone = lista.contatti;

      var d = el('dialog', 'broadcast');
      d.appendChild(el('h3', '', 'Un solo Invia per tutti'));
      d.appendChild(el('p', 'sotto', 'Con una lista broadcast di WhatsApp il messaggio arriva a tutti con un tocco, a ognuno in privato.'));
      d.appendChild(el('p', 'etichetta-dialogo', 'Il messaggio, uguale per tutti'));
      var area = el('textarea', 'campo campo-testo'); area.value = testo; area.rows = 4;
      d.appendChild(area);
      if (conNome) d.appendChild(el('p', 'nota-dialogo', 'Ho tolto il nome: con la lista broadcast il messaggio è uguale per tutti. Puoi correggerlo qui sopra.'));
      var bCopia = el('button', 'grande verde');
      function scrittaCopia(t) { bCopia.textContent = ''; bCopia.appendChild(icona('copia')); bCopia.appendChild(el('span', '', t)); }
      scrittaCopia('Copia il messaggio');
      bCopia.onclick = function () {
        copiaTesto(area.value.trim(), d).then(function () { scrittaCopia('Copiato ✓'); avviso('Messaggio copiato: in WhatsApp tieni il dito nel campo e scegli «Incolla»'); },
          function () { area.focus(); area.select(); avviso('Non riesco a copiare: tieni il dito sul testo e scegli «Copia»'); });
      };
      d.appendChild(bCopia);

      d.appendChild(el('p', 'etichetta-dialogo', 'Poi in WhatsApp'));
      var ol = el('ol');
      ['Cerca «Liste broadcast» (o «Broadcast»): di solito è in Chat, nel menu ⋯ in alto, oppure in Impostazioni.',
       'La prima volta tocca «Nuova lista» e scegli le persone (le trovi qui sotto). Dalle un nome, per esempio come il gruppo: la lista resta salvata e la prossima volta basta aprirla.',
       'Apri la lista, tieni il dito nel campo del messaggio, scegli «Incolla» e tocca Invia.'
      ].forEach(function (t) { ol.appendChild(el('li', '', t)); });
      d.appendChild(ol);

      var det = el('details', 'persone-broadcast');
      det.appendChild(el('summary', '', quanti(persone.length, 'persona', 'persone') + ' da mettere nella lista'));
      var ul = el('ul');
      persone.slice().sort(function (a, b) {   // in ordine alfabetico, chi è senza nome in fondo
        if (!a.nome !== !b.nome) return a.nome ? -1 : 1;
        return (a.nome || '').localeCompare(b.nome || '', 'it', { sensitivity: 'base' });
      })
        .forEach(function (x) { var li = el('li'); li.appendChild(el('span', '', x.nome || 'Senza nome')); li.appendChild(el('span', 'n', numeroBello(x.numero))); ul.appendChild(li); });
      det.appendChild(ul);
      d.appendChild(det);

      var avvisi = ['Arriva solo a chi ha salvato il tuo numero in rubrica: chi non l\'ha salvato non riceve niente.',
        'Una lista tiene al massimo 256 persone.',
        'In alcuni paesi WhatsApp permette solo un certo numero di broadcast al mese: il conto lo vedi in WhatsApp, nelle Impostazioni.'];
      if (persone.length > 256) avvisi.unshift('Qui ci sono ' + persone.length + ' persone: servono ' + Math.ceil(persone.length / 256) + ' liste broadcast.');
      var nota = el('ul', 'limiti-broadcast');
      avvisi.forEach(function (t) { nota.appendChild(el('li', '', t)); });
      d.appendChild(nota);

      if (eTelefono()) {
        var aWa = el('a', 'grande bottone-link'); aWa.href = 'whatsapp://'; aWa.textContent = 'Apri WhatsApp';
        d.appendChild(aWa);
      }
      var bFatto = el('button', 'grande', 'Fatto: segna tutti come inviati');
      bFatto.onclick = function () {
        var prima = lista.contatti.map(function (x) { return { c: x, stato: x.stato, quando: x.quando }; });
        lista.contatti.forEach(function (x) { if (x.stato !== 'inviato') { x.stato = 'inviato'; x.quando = Date.now(); } });
        lista.aggiornata = Date.now(); salva();
        chiudi(); disegna();
        avviso('Tutti segnati come inviati', { testo: 'Annulla', fai: function () {
          prima.forEach(function (p) { p.c.stato = p.stato; p.c.quando = p.quando; });
          lista.aggiornata = Date.now(); salva(); disegna();
        } });
      };
      d.appendChild(bFatto);
      var bChiudi = el('button', 'grande', 'Chiudi');
      function chiudi() { d.close(); d.remove(); }
      bChiudi.onclick = chiudi;
      d.appendChild(bChiudi);
      d.addEventListener('cancel', function () { setTimeout(function () { d.remove(); }, 0); });
      d.setAttribute('autofocus', '');
      document.body.appendChild(d);
      if (d.showModal) d.showModal(); else d.setAttribute('open', '');
      if (document.activeElement === area) area.blur();
    };
    document.querySelectorAll('.vista button').forEach(function (b) {
      b.onclick = function () { dati.impostazioni.vista = b.getAttribute('data-v'); salva(); disegna(); };
    });

    // "Annulla" nella barretta in basso: riporta la persona tra quelle da fare
    function annulla(c, eraInviato) {
      segna(c, 'dafare'); scelto = c.numero; ultimoInviato = null;
      if (eraInviato) fineAttesa = 0;
      disegna();
    }
    $('#i-salta').onclick = function () {
      var c = corrente(); if (!c) return;
      segna(c, 'saltato'); scelto = null; ultimoInviato = null; disegna();
      avviso('Saltato ' + (c.nome ? primoNome(c.nome) : numeroBello(c.numero)), { testo: 'Annulla', fai: function () { annulla(c, false); } });
    };
    $('#i-segna').onclick = function () { var c = corrente(); if (c) { confermaInvio(c); } };
    document.getElementById('testa-modifica').onclick = function () { vai('#/lista/' + lista.id + '/modifica'); };
    document.querySelectorAll('.filtri button').forEach(function (b) {
      b.onclick = function () { filtro = b.getAttribute('data-f'); disegna(); };
    });

    // apertoIl: quando era stato aperto WhatsApp. La pausa conta da lì,
    // così il tempo passato in WhatsApp vale già come pausa e al ritorno il pulsante è subito pronto.
    function confermaInvio(c, apertoIl, yPrima) {
      segna(c, 'inviato');
      dati.aperto = null; salva();
      ultimoInviato = c; scelto = null;
      fineAttesa = (apertoIl || Date.now()) + (Number(dati.impostazioni.pausa) || 0) * 1000;
      disegna();
      if (dati.impostazioni.vista === 'tutti' && yPrima != null) {
        // la prossima persona da fare dopo quella appena inviata (o la prima rimasta)
        var i = lista.contatti.indexOf(c);
        var dopo = lista.contatti.slice(i + 1).concat(lista.contatti.slice(0, i)).filter(function (x) { return x.stato === 'dafare'; })[0];
        var bott = dopo && app.querySelector('#i-tutti li[data-numero="' + dopo.numero + '"] .rt-invia');
        if (bott) window.scrollBy(0, bott.getBoundingClientRect().top - yPrima);
        // finito: «Finito!» compare in cima all'elenco, lo facciamo vedere
        else if (!corrente()) window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      var chi = c.nome ? primoNome(c.nome) : numeroBello(c.numero);
      avviso('Inviato ' + aChi(chi) + (corrente() ? '' : '. Finito!'), { testo: 'Annulla', fai: function () { annulla(c, true); } });
    }

    schermoInvio.alRitorno = function () {
      var a = dati.aperto;
      if (!a || a.lista !== lista.id || Date.now() - a.t < 1200) return;
      // WhatsApp non si è mai aperto (link bloccato, «Annulla» sulla richiesta di aprire l'app):
      // la pagina non è mai andata via, quindi non segniamo nessuno come inviato
      if (!a.uscito) { dati.aperto = null; salva(); return; }
      var c = lista.contatti.filter(function (x) { return x.numero === a.numero; })[0];
      if (c && c.stato !== 'inviato') confermaInvio(c, a.t, a.y);
      else { dati.aperto = null; salva(); }
    };

    disegna();
  }

  // ---------- gruppi ----------
  function anteprimaNomi(contatti) {
    var nomi = contatti.filter(function (c) { return c.nome; }).map(function (c) { return primoNome(c.nome); });
    return nomi.length ? ': ' + nomi.slice(0, 3).join(', ') + (contatti.length > 3 ? '…' : '') : '';
  }

  function schermoGruppi() {
    intestazione('Gruppi', { destra: 'impostazioni', casa: true, schede: 'gruppi' });
    app.innerHTML = '';
    app.appendChild(clona('t-gruppi'));
    var box = $('#gruppi');
    if (!dati.gruppi.length) {
      var v = el('div', 'vuoto-casa');
      var ic = el('div', 'vuoto-icona'); ic.appendChild(icona('gruppo')); v.appendChild(ic);
      v.appendChild(el('h2', '', 'Crea il tuo primo gruppo'));
      v.appendChild(el('p', '', 'Un gruppo è un elenco di persone da riusare, per esempio «Direttivo» o «Soci». Quando scrivi un messaggio lo scegli con un tocco.'));
      box.parentNode.insertBefore(v, box);
    }
    dati.gruppi.slice().sort(function (a, b) { return a.nome.localeCompare(b.nome, 'it', { sensitivity: 'base' }); }).forEach(function (g) {
      var li = el('li'), b = el('button', 'riga-lista'); b.type = 'button';
      var av = el('span', 'avatar', (g.nome.trim()[0] || '?').toUpperCase()); av.setAttribute('aria-hidden', 'true');
      var t = el('span', 'testo');
      t.appendChild(el('span', 'titolo', g.nome));
      t.appendChild(el('span', 'sotto', quanti(g.contatti.length, 'persona', 'persone') + anteprimaNomi(g.contatti)));
      b.appendChild(av); b.appendChild(t);
      b.onclick = function () { vai('#/gruppo/' + g.id); };
      li.appendChild(b); box.appendChild(li);
    });
    $('#nuovo-gruppo').onclick = function () { vai('#/gruppo/nuovo'); };
  }

  function schermoGruppo(g) {
    intestazione(g ? g.nome : 'Nuovo gruppo', { indietro: true });
    app.innerHTML = '';
    app.appendChild(clona('t-gruppo'));
    var eNome = $('#g-nome'), eCon = $('#m-contatti'), eCont = $('#m-conteggio');
    if (g) {
      eNome.value = g.nome;
      eCon.value = testoContatti(g.contatti);
      $('#g-elimina').hidden = false;
      $('#g-scrivi').hidden = false;
    }
    function aggiorna() {
      var r = leggiContatti(eCon.value), n = r.contatti.length;
      var frasi = [n === 1 ? '1 persona nel gruppo.' : n + ' persone nel gruppo.'];
      if (r.scartate) frasi.push(r.scartate === 1 ? '1 riga senza un numero valido verrà ignorata.' : r.scartate + ' righe senza un numero valido verranno ignorate.');
      eCont.textContent = frasi.join(' ');
    }
    eCon.oninput = aggiorna; aggiorna();
    strumentiPersone(eCon, aggiorna, { escludiGruppo: g && g.id, titoloScelta: 'Chi c\'è nel gruppo?' });

    $('#g-salva').onclick = function () {
      var nome = eNome.value.trim(), r = leggiContatti(eCon.value);
      if (!nome) { avviso('Dai un nome al gruppo'); eNome.focus(); return; }
      if (!r.contatti.length) { avviso('Aggiungi almeno una persona con il numero'); return; }
      if (!g) { g = { id: nuovoId(), creato: Date.now() }; dati.gruppi.push(g); }
      g.nome = nome;
      g.contatti = r.contatti.map(function (c) { return { nome: c.nome, numero: c.numero }; });
      g.aggiornato = Date.now();
      salva();
      vai('#/gruppi');
      avviso('Gruppo «' + nome + '» salvato');
    };
    $('#g-scrivi').onclick = function () {
      personePerNuovo = eCon.value;   // quello che si vede ora, anche se non ancora salvato
      vai('#/nuova');
    };
    $('#g-elimina').onclick = function () {
      scegli('Eliminare il gruppo «' + g.nome + '»?', [{
        testo: 'Sì, elimina', classe: 'rosso-testo', azione: function () {
          dati.gruppi = dati.gruppi.filter(function (x) { return x !== g; });
          salva(); vai('#/gruppi');
          avviso('Gruppo eliminato. I messaggi restano come sono.');
        }
      }], null, 'Le persone restano nella rubrica e nei messaggi che hai già preparato.');
    };
  }

  // «Salva queste persone come gruppo» dalla modifica di un messaggio
  function salvaComeGruppo(contatti, proposta) {
    if (!contatti.length) return avviso('Prima aggiungi qualche persona');
    var d = el('dialog');
    d.appendChild(el('h3', '', 'Salva come gruppo'));
    d.appendChild(el('p', 'sotto', quanti(contatti.length, 'persona', 'persone') + '. Dai un nome al gruppo: lo ritrovi nella scheda «Gruppi».'));
    var inp = el('input', 'campo'); inp.placeholder = 'Es. Direttivo, Soci, Amici'; inp.value = proposta || ''; inp.autocomplete = 'off';
    d.appendChild(inp);
    var ok = el('button', 'grande verde', 'Salva il gruppo'), no = el('button', 'grande', 'Annulla');
    function chiudi() { d.close(); d.remove(); }
    ok.onclick = function () {
      var nome = inp.value.trim();
      if (!nome) { inp.focus(); return; }
      dati.gruppi.push({ id: nuovoId(), creato: Date.now(), aggiornato: Date.now(), nome: nome,
        contatti: contatti.map(function (c) { return { nome: c.nome, numero: c.numero }; }) });
      salva(); chiudi();
      avviso('Gruppo «' + nome + '» salvato: ' + quanti(contatti.length, 'persona', 'persone'));
    };
    no.onclick = chiudi;
    d.addEventListener('cancel', function () { setTimeout(function () { d.remove(); }, 0); });
    d.appendChild(ok); d.appendChild(no);
    document.body.appendChild(d);
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  }

  function schermoImpostazioni() {
    intestazione('Impostazioni', { indietro: true });
    app.innerHTML = '';
    app.appendChild(clona('t-impostazioni'));
    var s = dati.impostazioni;
    $('#s-modo').value = s.modo;
    $('#s-pausa').value = String(s.pausa);
    $('#s-prefisso').value = s.prefisso;
    $('#s-modo').onchange = function () { s.modo = this.value; salva(); avviso('Salvato'); };
    $('#s-pausa').onchange = function () { s.pausa = Number(this.value); salva(); avviso('Salvato'); };
    $('#s-prefisso').onchange = function () { s.prefisso = this.value.replace(/\D/g, ''); salva(); avviso('Salvato'); };

    function mostraRubrica() {
      var n = dati.rubrica ? dati.rubrica.contatti.length : 0;
      $('#s-rubrica').hidden = !n;
      if (n) $('#s-rubrica-testo').textContent = 'Su questo dispositivo è salvata la rubrica importata il ' +
        new Date(dati.rubrica.il).toLocaleDateString('it-IT') + ' (' + n + ' contatti). Serve a scegliere le persone per i messaggi e i gruppi.';
    }
    mostraRubrica();
    $('#s-rubrica-cancella').onclick = function () {
      scegli('Cancellare la rubrica salvata?', [{
        testo: 'Sì, cancella', classe: 'rosso-testo', azione: function () {
          dati.rubrica = null; salva(); mostraRubrica(); avviso('Rubrica cancellata. Messaggi e gruppi restano come sono.');
        }
      }]);
    };

    $('#s-esporta').onclick = function () {
      // la rubrica resta sul dispositivo: nel file vanno solo liste e impostazioni
      var copia = { liste: dati.liste, gruppi: dati.gruppi, impostazioni: dati.impostazioni };
      var blob = new Blob([JSON.stringify(copia, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'invio-whatsapp-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
    };
    $('#s-importa').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        try {
          var d = JSON.parse(r.result);
          if (!d || !Array.isArray(d.liste)) throw new Error();
          var ids = {}; dati.liste.forEach(function (l) { ids[l.id] = true; });
          d.liste.forEach(function (l) { if (!ids[l.id]) dati.liste.push(l); });
          var idg = {}; dati.gruppi.forEach(function (g) { idg[g.id] = true; });
          (d.gruppi || []).forEach(function (g) { if (g && g.id && !idg[g.id] && Array.isArray(g.contatti)) dati.gruppi.push(g); });
          salva(); avviso('Importati ' + quanti(d.liste.length, 'messaggio', 'messaggi') + ' e ' + quanti((d.gruppi || []).length, 'gruppo', 'gruppi'));
        } catch (err) { avviso('File non valido'); }
      };
      r.readAsText(f);
      e.target.value = '';
    };
  }

  // ---------- eventi globali ----------
  function alRitorno() {
    if (document.visibilityState === 'visible' && typeof schermoInvio.alRitorno === 'function' && /^#\/lista\/[^/]+$/.test(location.hash)) {
      schermoInvio.alRitorno();
    }
  }
  // la pagina va via (si apre WhatsApp): lo ricordiamo, anche se il telefono chiude la pagina
  function uscita() {
    if (dati.aperto && !dati.aperto.uscito) { dati.aperto.uscito = true; salva(); }
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') uscita(); else alRitorno(); });
  window.addEventListener('blur', uscita);
  window.addEventListener('pagehide', uscita);
  window.addEventListener('focus', alRitorno);
  window.addEventListener('pageshow', alRitorno);

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    var t = document.activeElement && document.activeElement.tagName;
    if (t === 'TEXTAREA' || t === 'INPUT' || t === 'SELECT' || t === 'BUTTON' || t === 'A') return;
    if (document.querySelector('dialog[open]')) return;
    var b = document.getElementById('i-apri');
    if (b && !b.closest('[hidden]')) { e.preventDefault(); b.click(); }
  });

  document.getElementById('indietro').onclick = function () {
    var h = location.hash;
    var m = h.match(/^#\/lista\/([^/]+)\/modifica$/);
    if (/^#\/gruppo\//.test(h)) return vai('#/gruppi');
    vai(m ? '#/lista/' + m[1] : '#/');
  };
  document.getElementById('impostazioni').onclick = function () { vai('#/impostazioni'); };
  window.addEventListener('hashchange', function () {
    scelto = null; ultimoInviato = null; nascondiAvviso();
    document.querySelectorAll('dialog').forEach(function (d) { if (d.open) d.close(); d.remove(); });
    mostra(); window.scrollTo(0, 0);
  });
  // la barra in alto prende una riga sotto quando la pagina scorre
  var testa = document.getElementById('barra-alta');
  window.addEventListener('scroll', function () { testa.classList.toggle('staccato', window.scrollY > 4); }, { passive: true });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  // esposto solo per i test
  window.__invioWA = { leggiContatti: leggiContatti, componi: componi, linkWhatsApp: linkWhatsApp, daVcard: daVcard, normalizzaNumero: normalizzaNumero, numeroBello: numeroBello };

  mostra();
})();
