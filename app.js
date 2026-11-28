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
    return { liste: [], impostazioni: { modo: 'auto', pausa: 3, prefisso: '39' }, aperto: null };
  }
  function carica() {
    try {
      var s = localStorage.getItem(CHIAVE);
      if (s) {
        var d = JSON.parse(s);
        var base = vuoto();
        d.impostazioni = Object.assign(base.impostazioni, d.impostazioni || {});
        d.liste = d.liste || [];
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

  function daVcard(testo) {
    var righe = [], nome = '', tel = [];
    String(testo).replace(/\r?\n[ \t]/g, '').split(/\r?\n/).forEach(function (r) {
      if (/^BEGIN:VCARD/i.test(r)) { nome = ''; tel = []; }
      else if (/^FN[;:]/i.test(r)) nome = r.slice(r.indexOf(':') + 1).trim();
      else if (/^TEL[;:]/i.test(r)) tel.push(r.slice(r.indexOf(':') + 1).trim());
      else if (/^END:VCARD/i.test(r)) tel.forEach(function (t) { righe.push((nome ? nome + ';' : '') + t); });
    });
    return righe.join('\n');
  }

  function contattiInTesto(lista) {
    return lista.contatti.map(function (c) { return (c.nome ? c.nome + ';' : '') + '+' + c.numero; }).join('\n');
  }

  // ---------- messaggio e link ----------
  function primoNome(nome) { return String(nome || '').split(/\s+/)[0] || ''; }

  function componi(messaggio, c) {
    var t = String(messaggio || '');
    if (c.nome) {
      return t.replace(/\{nomecompleto\}/gi, c.nome).replace(/\{nome\}/gi, primoNome(c.nome));
    }
    return t.replace(/ ?\{nome(completo)?\}/gi, '').replace(/^\s+/, '');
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
    if (eTelefono()) return { href: 'https://wa.me/' + numero + '?text=' + enc, target: '' };
    return { href: 'whatsapp://send?phone=' + numero + '&text=' + enc, target: '' };
  }

  // ---------- interfaccia ----------
  function avviso(testo) {
    var t = document.getElementById('toast');
    t.textContent = testo;
    t.classList.add('visibile');
    clearTimeout(avviso._t);
    avviso._t = setTimeout(function () { t.classList.remove('visibile'); }, 2600);
  }
  function clona(id) { return document.getElementById(id).content.cloneNode(true); }
  function $(sel, radice) { return (radice || document).querySelector(sel); }
  function intestazione(titolo, conIndietro) {
    document.getElementById('titolo').textContent = titolo;
    document.getElementById('indietro').hidden = !conIndietro;
    document.title = titolo === 'Invio WhatsApp' ? titolo : titolo + ' · Invio WhatsApp';
  }
  function vai(hash) { if (location.hash === hash) mostra(); else location.hash = hash; }

  function scegli(titolo, opzioni) {
    var d = document.createElement('dialog');
    var h = document.createElement('h3'); h.textContent = titolo; d.appendChild(h);
    opzioni.concat([{ testo: 'Chiudi', classe: '' }]).forEach(function (o) {
      var b = document.createElement('button');
      b.className = 'grande ' + (o.classe || '');
      b.textContent = o.testo;
      b.onclick = function () { d.close(); d.remove(); if (o.azione) o.azione(); };
      d.appendChild(b);
    });
    document.body.appendChild(d);
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  }

  // ---------- schermate ----------
  function mostra() {
    clearInterval(timerAttesa);
    var h = location.hash || '#/';
    var m;
    if ((m = h.match(/^#\/lista\/([^/]+)\/modifica$/))) return schermoModifica(trovaLista(m[1]));
    if ((m = h.match(/^#\/lista\/([^/]+)$/))) return schermoInvio(trovaLista(m[1]));
    if (h === '#/nuova') return schermoModifica(null);
    if (h === '#/impostazioni') return schermoImpostazioni();
    return schermoHome();
  }

  function schermoHome() {
    intestazione('Invio WhatsApp', false);
    app.innerHTML = '';
    app.appendChild(clona('t-home'));
    var box = $('#liste');
    if (!dati.liste.length) {
      var p = document.createElement('p'); p.className = 'aiuto';
      p.textContent = 'Non hai ancora nessuna lista. Creane una per iniziare.';
      box.appendChild(p);
    }
    dati.liste.slice().sort(function (a, b) { return (b.aggiornata || 0) - (a.aggiornata || 0); }).forEach(function (l) {
      var tot = l.contatti.length, fatti = l.contatti.filter(function (c) { return c.stato === 'inviato'; }).length;
      var card = document.createElement('div'); card.className = 'card';
      var t = document.createElement('h3'); t.textContent = l.nome || 'Lista senza nome';
      var s = document.createElement('p'); s.className = 'aiuto';
      s.textContent = fatti + ' su ' + tot + ' inviati' + (fatti === tot && tot ? ' ✓' : '');
      var bar = document.createElement('div'); bar.className = 'progresso';
      var dentro = document.createElement('div'); dentro.style.width = (tot ? fatti / tot * 100 : 0) + '%';
      bar.appendChild(dentro);
      card.appendChild(t); card.appendChild(s); card.appendChild(bar);
      card.onclick = function () { vai('#/lista/' + l.id); };
      box.appendChild(card);
    });
    $('#nuova').onclick = function () { vai('#/nuova'); };
  }

  function schermoModifica(lista) {
    var nuova = !lista;
    intestazione(nuova ? 'Nuova lista' : 'Modifica lista', true);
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
    }

    function aggiorna() {
      var r = leggiContatti(eCon.value);
      var primo = r.contatti[0] || { nome: 'Mario', numero: '' };
      eAnt.textContent = eMsg.value.trim() ? componi(eMsg.value, primo.nome ? primo : { nome: 'Mario' }) : '';
      var senzaNome = r.contatti.filter(function (c) { return !c.nome; }).length;
      eCont.textContent = r.contatti.length + ' contatti validi' +
        (senzaNome ? ' · ' + senzaNome + ' senza nome (riceveranno il messaggio senza nome)' : '') +
        (r.scartate ? ' · ' + r.scartate + ' righe senza un numero valido (ignorate)' : '');
    }
    eMsg.oninput = aggiorna; eCon.oninput = aggiorna; aggiorna();

    $('#m-inserisci').onclick = function () {
      var a = eMsg.selectionStart || eMsg.value.length, b = eMsg.selectionEnd || a;
      eMsg.value = eMsg.value.slice(0, a) + '{nome}' + eMsg.value.slice(b);
      eMsg.focus(); eMsg.selectionStart = eMsg.selectionEnd = a + 6; aggiorna();
    };

    $('#m-file').onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        var testo = String(r.result);
        if (/BEGIN:VCARD/i.test(testo)) testo = daVcard(testo);
        eCon.value = (eCon.value.trim() ? eCon.value.trim() + '\n' : '') + testo.trim();
        aggiorna(); avviso('File importato');
      };
      r.readAsText(f);
      e.target.value = '';
    };

    if ('contacts' in navigator && navigator.contacts && navigator.contacts.select) {
      var bR = $('#m-rubrica'); bR.hidden = false;
      bR.onclick = function () {
        navigator.contacts.select(['name', 'tel'], { multiple: true }).then(function (scelti) {
          var righe = [];
          scelti.forEach(function (c) {
            var nome = (c.name && c.name[0]) || '';
            (c.tel || []).slice(0, 1).forEach(function (t) { righe.push((nome ? nome + ';' : '') + t); });
          });
          if (righe.length) {
            eCon.value = (eCon.value.trim() ? eCon.value.trim() + '\n' : '') + righe.join('\n');
            aggiorna();
          }
        }).catch(function () {});
      };
    }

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
      lista.nome = eNome.value.trim() || 'Lista del ' + new Date().toLocaleDateString('it-IT');
      lista.messaggio = msg;
      lista.contatti = contatti;
      lista.aggiornata = Date.now();
      salva();
      if (nuova) history.replaceState(null, '', '#/');
      vai('#/lista/' + lista.id);
    };

    $('#m-elimina').onclick = function () {
      scegli('Eliminare "' + (lista.nome || 'questa lista') + '"?', [{
        testo: 'Sì, elimina', classe: 'rosso-testo', azione: function () {
          dati.liste = dati.liste.filter(function (l) { return l !== lista; });
          salva(); vai('#/');
        }
      }]);
    };
  }

  function schermoInvio(lista) {
    if (!lista) return vai('#/');
    intestazione(lista.nome || 'Lista', true);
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

    function etichettaStato(c) {
      return c.stato === 'inviato' ? '✓ inviato' : c.stato === 'saltato' ? 'saltato' : '';
    }

    function disegna() {
      var tot = lista.contatti.length;
      var inv = lista.contatti.filter(function (c) { return c.stato === 'inviato'; }).length;
      var sal = lista.contatti.filter(function (c) { return c.stato === 'saltato'; }).length;
      $('#i-barra').style.width = (tot ? inv / tot * 100 : 0) + '%';
      $('#i-stato').textContent = 'Inviati ' + inv + ' su ' + tot + (sal ? ' · saltati ' + sal : '');

      var c = corrente();
      $('#i-scheda').hidden = !c;
      $('#i-fine').hidden = !!c;
      if (c) {
        $('#i-chi').textContent = c.nome || 'Senza nome';
        $('#i-numero').textContent = '+' + c.numero;
        var testo = componi(lista.messaggio, c);
        $('#i-testo').textContent = testo;
        var l = linkWhatsApp(c.numero, testo);
        bApri.href = l.href;
        if (l.target) bApri.target = l.target; else bApri.removeAttribute('target');
        aggiornaPulsante(c);
      }

      var box = $('#i-annulla-box');
      if (ultimoInviato) {
        box.hidden = false;
        $('#i-annulla-testo').textContent = '✓ Inviato a ' + (ultimoInviato.nome || '+' + ultimoInviato.numero) + '.';
      } else box.hidden = true;

      var ul = $('#i-elenco'); ul.innerHTML = '';
      var vis = lista.contatti.filter(function (x) {
        return filtro === 'tutti' || (filtro === 'dafare' && x.stato === 'dafare') ||
          (filtro === 'inviati' && x.stato === 'inviato') || (filtro === 'saltati' && x.stato === 'saltato');
      });
      if (!vis.length) {
        var v = document.createElement('li'); v.className = 'vuoto'; v.textContent = 'Nessuno qui'; ul.appendChild(v);
      }
      vis.forEach(function (x) {
        var li = document.createElement('li');
        if (c && x.numero === c.numero) li.className = 'corrente';
        var sx = document.createElement('div');
        var nn = document.createElement('div'); nn.textContent = x.nome || 'Senza nome';
        var num = document.createElement('div'); num.className = 'n'; num.textContent = '+' + x.numero;
        sx.appendChild(nn); sx.appendChild(num);
        var st = document.createElement('div'); st.className = 's'; st.textContent = etichettaStato(x);
        li.appendChild(sx); li.appendChild(st);
        li.onclick = function () { menuContatto(x); };
        ul.appendChild(li);
      });
      document.querySelectorAll('.filtri button').forEach(function (b) {
        b.classList.toggle('attivo', b.getAttribute('data-f') === filtro);
      });
    }

    function aggiornaPulsante(c) {
      clearInterval(timerAttesa);
      function tick() {
        var resto = Math.ceil((fineAttesa - Date.now()) / 1000);
        if (resto > 0) {
          bApri.classList.add('attesa');
          bApri.textContent = 'Pausa… ' + resto + ' s';
        } else {
          clearInterval(timerAttesa);
          bApri.classList.remove('attesa');
          bApri.textContent = 'Apri WhatsApp per ' + (c.nome ? primoNome(c.nome) : '+' + c.numero);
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
      if (x.stato !== 'inviato') op.push({ testo: 'Invia ora a ' + (x.nome ? primoNome(x.nome) : 'questo numero'), classe: 'verde', azione: function () {
        if (x.stato === 'saltato') segna(x, 'dafare');
        scelto = x.numero; disegna(); window.scrollTo({ top: 0, behavior: 'smooth' });
      } });
      if (x.stato !== 'inviato') op.push({ testo: 'Segna come inviato', azione: function () { segna(x, 'inviato'); disegna(); } });
      if (x.stato !== 'dafare') op.push({ testo: 'Rimetti da fare', azione: function () { segna(x, 'dafare'); disegna(); } });
      if (x.stato === 'dafare') op.push({ testo: 'Salta', azione: function () { segna(x, 'saltato'); disegna(); } });
      scegli((x.nome || 'Senza nome') + ' · +' + x.numero, op);
    }

    // Quando si tocca "Apri WhatsApp" ricordiamo chi stiamo contattando.
    bApri.onclick = function (e) {
      if (fineAttesa > Date.now()) { e.preventDefault(); return; }
      var c = corrente(); if (!c) { e.preventDefault(); return; }
      dati.aperto = { lista: lista.id, numero: c.numero, t: Date.now() };
      salva();
      if (bApri.getAttribute('href').indexOf('whatsapp://') === 0) {
        // su computer la pagina resta aperta: evitiamo che il browser la lasci
        e.preventDefault();
        window.location.href = bApri.getAttribute('href');
      }
    };

    $('#i-salta').onclick = function () { var c = corrente(); if (c) { segna(c, 'saltato'); scelto = null; ultimoInviato = null; disegna(); } };
    $('#i-segna').onclick = function () { var c = corrente(); if (c) { confermaInvio(c); } };
    $('#i-annulla').onclick = function () {
      if (!ultimoInviato) return;
      var u = lista.contatti.filter(function (x) { return x.numero === ultimoInviato.numero; })[0];
      if (u) { segna(u, 'dafare'); scelto = u.numero; }
      ultimoInviato = null; fineAttesa = 0; disegna();
    };
    $('#i-modifica').onclick = function () { vai('#/lista/' + lista.id + '/modifica'); };
    document.querySelectorAll('.filtri button').forEach(function (b) {
      b.onclick = function () { filtro = b.getAttribute('data-f'); disegna(); };
    });

    function confermaInvio(c) {
      segna(c, 'inviato');
      dati.aperto = null; salva();
      ultimoInviato = c; scelto = null;
      fineAttesa = Date.now() + (Number(dati.impostazioni.pausa) || 0) * 1000;
      disegna();
      if (!corrente()) avviso('Finito! 🎉'); else avviso('✓ Inviato a ' + (c.nome ? primoNome(c.nome) : '+' + c.numero));
    }

    schermoInvio.alRitorno = function () {
      var a = dati.aperto;
      if (!a || a.lista !== lista.id || Date.now() - a.t < 1200) return;
      var c = lista.contatti.filter(function (x) { return x.numero === a.numero; })[0];
      if (c && c.stato !== 'inviato') confermaInvio(c);
      else { dati.aperto = null; salva(); }
    };

    disegna();
  }

  function schermoImpostazioni() {
    intestazione('Impostazioni', true);
    app.innerHTML = '';
    app.appendChild(clona('t-impostazioni'));
    var s = dati.impostazioni;
    $('#s-modo').value = s.modo;
    $('#s-pausa').value = String(s.pausa);
    $('#s-prefisso').value = s.prefisso;
    $('#s-modo').onchange = function () { s.modo = this.value; salva(); avviso('Salvato'); };
    $('#s-pausa').onchange = function () { s.pausa = Number(this.value); salva(); avviso('Salvato'); };
    $('#s-prefisso').onchange = function () { s.prefisso = this.value.replace(/\D/g, ''); salva(); avviso('Salvato'); };

    $('#s-esporta').onclick = function () {
      var blob = new Blob([JSON.stringify(dati, null, 2)], { type: 'application/json' });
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
          salva(); avviso('Importate ' + d.liste.length + ' liste');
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
  document.addEventListener('visibilitychange', alRitorno);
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
    vai(m ? '#/lista/' + m[1] : '#/');
  };
  document.getElementById('impostazioni').onclick = function () { vai('#/impostazioni'); };
  window.addEventListener('hashchange', function () { scelto = null; ultimoInviato = null; mostra(); window.scrollTo(0, 0); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  // esposto solo per i test
  window.__invioWA = { leggiContatti: leggiContatti, componi: componi, linkWhatsApp: linkWhatsApp, daVcard: daVcard, normalizzaNumero: normalizzaNumero };

  mostra();
})();
