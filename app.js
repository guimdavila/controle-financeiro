/* ===== frontend/js/data/constantes ===== */

    const MES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    const AB = MES.map(m => m.slice(0, 3));

;
/* ===== frontend/js/core/utils ===== */

    const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    /* cor que vem da planilha ou de um backup: só hexadecimal; qualquer outra coisa vira a cor padrão */
    const corHex = (c, pad = '#7B8794') => /^#[0-9a-f]{3,8}$/i.test(String(c ?? '')) ? c : pad;
    const nf = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
    /* confirmação: no site (Pages) window.confirmarUI abre uma janela própria e devolve uma Promise; sem ela vale o confirm() do
       navegador, que responde na hora. confirmarSe roda fn se confirmar (e nao, se cancelar) sem exigir async nos chamadores */
    function confirmarSe(msg, fn, nao) {
      const r = window.confirmarUI ? window.confirmarUI(msg) : confirm(msg);
      if (r && typeof r.then === 'function') r.then(ok => { if (ok) fn(); else if (nao) nao() });
      else if (r) fn(); else if (nao) nao()
    }
    /* nome de categoria para mostrar (os dados guardam o nome original; só a tela troca) */
    const CAT_ROTULO = { Deliverys: 'Delivery', Ecommerce: 'Compras online' };
    const catLbl = c => CAT_ROTULO[c] || c;
    const confirmarAsync = msg => Promise.resolve(window.confirmarUI ? window.confirmarUI(msg) : confirm(msg));
    /* teto "redondo" para eixos de gráfico (1, 2, 3, 4, 5, 6, 8 × 10^k): metade e topo caem em números limpos */
    const niceMax = v => { const p = Math.pow(10, Math.floor(Math.log10(v))); return ([1, 2, 3, 4, 5, 6, 8, 10].find(k => k >= v / p - 1e-9)) * p };
    /* eixo que pode ter valores negativos: marcas em múltiplos de 1, 2 ou 5 × 10^k (o zero sempre cai numa marca); devolve { lo, hi, ticks } */
    const niceTicks = (mn, mx) => {
      const r = (mx - mn) || 1, p = Math.pow(10, Math.floor(Math.log10(r / 5))), e = r / 5 / p, step = ([1, 2, 5, 10].find(k => k >= e - 1e-9)) * p;
      const lo = Math.floor(mn / step + 1e-9), hi = Math.ceil(mx / step - 1e-9), ticks = [];
      for (let k = lo; k <= hi; k++) ticks.push(k * step);
      return { lo: ticks[0], hi: ticks[ticks.length - 1], ticks }
    };
    const fmtN = v => v == null ? '–' : nf.format(v), fmtR = v => v == null ? '–' : 'R$ ' + nf.format(v);
    const fmtP = v => v == null ? '–' : (v * 100).toFixed(1).replace('.', ',') + '%';
    const r2 = x => Math.round(x * 100) / 100;
    const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

    /* ---------- números e fórmulas ---------- */
    function parseBR(s) {
      s = String(s).replace(/R\$|\s/g, ''); if (!s || s === '-') return null;
      if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
      else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
      const v = parseFloat(s); return isNaN(v) ? null : v
    }
    /* key = "id|mês" da célula dona da fórmula (detecta referência circular); fórmulas em core/formulas.html */
    function ev(raw, key) {
      if (raw == null || raw === '') return null; if (typeof raw === 'number') return raw;
      const s = String(raw).trim();
      if (s[0] === '=') return fxAvaliar(s.slice(1), key);
      return parseBR(s)
    }
    function sumN(a) { a = a.filter(x => x != null); return a.length ? r2(a.reduce((x, y) => x + y, 0)) : null }
    function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1500) }

;
/* ===== frontend/js/core/cripto ===== */

    /* ---------- cifra de ponta a ponta: o servidor só guarda blocos que ele não consegue abrir ----------
       Tudo roda no navegador (Web Crypto). Nada aqui depende do resto do app nem toca na rede.

       Chaves
         chave de dados   aleatória (AES-GCM 256), uma por casa; cifra o conteúdo da casa. Nunca sai do navegador em claro.
         senha            PBKDF2-SHA256 (sal + iterações) -> segredo mestre -> HKDF separa duas coisas independentes:
                            "kek"  embrulha a chave de dados (fica no navegador)
                            "auth" é o que o servidor recebe para conferir o login (o servidor nunca vê a senha nem a kek)
         recuperação      20 bytes aleatórios, mostrados uma única vez como texto (XXXX-XXXX-...); embrulha uma 2ª cópia
                          da chave de dados. Sem senha e sem esta chave, os dados não voltam.
         convite          mesma ideia: o código do convite embrulha a chave de dados; o servidor só guarda o "id" (HKDF)
                          do código, que não permite chegar ao código nem à chave.

       Cofre (o que vai para o servidor, por usuário):
         { v, kdf: { alg, iter, sal }, senha: <chave de dados embrulhada pela kek>, recuperacao: <idem pela chave de recuperação> }

       Bloco de dados: 'cf2:' + base64url(iv 12 bytes + AES-GCM). O "contexto" (ex.: 'Valores|<id>') entra como dado
       autenticado: um bloco não decifra se for movido para outra linha/tabela. */
    const Cripto = (() => {
      /* acesso sob demanda: no carregamento da página nada disto é usado (e o jsdom dos testes não tem Web Crypto) */
      const C = { getRandomValues: (u) => globalThis.crypto.getRandomValues(u) };
      const S = new Proxy({}, { get: (_, k) => (...a) => globalThis.crypto.subtle[k](...a) });
      const TE = { encode: (t) => new TextEncoder().encode(t) }, TD = { decode: (b) => new TextDecoder().decode(b) };
      const ITER_PADRAO = 600000;
      const PREFIXO = 'cf2:';
      const ALFABETO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   /* Crockford: sem I, L, O, U */
      const SAL_HKDF = Uint8Array.from('cf-v1', (ch) => ch.charCodeAt(0));

      class ErroCripto extends Error {
        constructor(msg, codigo) { super(msg); this.name = 'ErroCripto'; this.codigo = codigo; }
      }

      /* ---------- bytes <-> texto ---------- */
      const b64 = (u8) => {
        let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
        return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      };
      const deB64 = (t) => {
        let s = String(t).replace(/-/g, '+').replace(/_/g, '/');
        while (s.length % 4) s += '=';
        const r = atob(s), u = new Uint8Array(r.length);
        for (let i = 0; i < r.length; i++) u[i] = r.charCodeAt(i);
        return u;
      };
      const junta = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; p.forEach((x) => { o.set(x, i); i += x.length; }); return o; };
      const aleatorios = (n) => C.getRandomValues(new Uint8Array(n));
      const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');

      /* 20 bytes <-> 32 caracteres base32, agrupados de 4 em 4 */
      function paraTextoChave(u8) {
        let bits = 0, acc = 0, out = '';
        for (let i = 0; i < u8.length; i++) {
          acc = (acc << 8) | u8[i]; bits += 8;
          while (bits >= 5) { out += ALFABETO[(acc >>> (bits - 5)) & 31]; bits -= 5; }
          acc &= (1 << bits) - 1;
        }
        return out.match(/.{1,4}/g).join('-');
      }
      function deTextoChave(t, codigo) {
        const s = String(t || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
        if (s.length !== 32 || /[^0-9A-HJKMNP-TV-Z]/.test(s)) throw new ErroCripto('Chave inválida. Confira os 32 caracteres.', codigo);
        const out = new Uint8Array(20); let bits = 0, acc = 0, j = 0;
        for (let i = 0; i < s.length; i++) {
          acc = (acc << 5) | ALFABETO.indexOf(s[i]); bits += 5;
          if (bits >= 8) { out[j++] = (acc >>> (bits - 8)) & 255; bits -= 8; acc &= (1 << bits) - 1; }
        }
        return out;
      }

      /* ---------- derivações ---------- */
      async function hkdfBits(bytes, info) {
        const k = await S.importKey('raw', bytes, 'HKDF', false, ['deriveBits']);
        return new Uint8Array(await S.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: SAL_HKDF, info: TE.encode(info) }, k, 256));
      }
      const chaveAes = (bytes, extraivel) => S.importKey('raw', bytes, 'AES-GCM', !!extraivel, ['encrypt', 'decrypt']);

      async function mestre(senha, kdf) {
        if (typeof senha !== 'string' || !senha) throw new ErroCripto('Informe a senha.', 'senha');
        const k = await S.importKey('raw', TE.encode(senha.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
        return new Uint8Array(await S.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: deB64(kdf.sal), iterations: kdf.iter }, k, 256));
      }
      async function doSegredo(bytes) {
        return { kek: await chaveAes(await hkdfBits(bytes, 'kek')), auth: hex(await hkdfBits(bytes, 'auth')) };
      }

      /* ---------- AES-GCM com dado autenticado ---------- */
      async function selar(chave, bytes, contexto) {
        const iv = aleatorios(12);
        const ct = new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv, additionalData: TE.encode(contexto) }, chave, bytes));
        return b64(junta(iv, ct));
      }
      async function abrir(chave, texto, contexto, codigo, msg) {
        let b;
        try { b = deB64(texto); } catch (e) { throw new ErroCripto(msg, codigo); }
        if (b.length < 12 + 16) throw new ErroCripto(msg, codigo);
        try {
          return new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: TE.encode(contexto) }, chave, b.slice(12)));
        } catch (e) { throw new ErroCripto(msg, codigo); }
      }

      /* ---------- chave de dados ---------- */
      const novaChaveDados = () => chaveAes(aleatorios(32), true);
      const bytesDaChave = async (chave) => new Uint8Array(await S.exportKey('raw', chave));
      const chaveDeBytes = (bytes) => chaveAes(bytes, true);

      /* ---------- cofre (senha + recuperação) ---------- */
      async function embrulhar(chaveDados, kek, ctx) { return selar(kek, await bytesDaChave(chaveDados), ctx); }
      async function desembrulhar(kek, texto, ctx, codigo, msg) { return chaveDeBytes(await abrir(kek, texto, ctx, codigo, msg)); }

      /* cria o cofre de um usuário novo (e a chave de dados, se for uma casa nova) */
      async function criarCofre(senha, opc = {}) {
        const chaveDados = opc.chaveDados || await novaChaveDados();
        const kdf = { alg: 'PBKDF2-SHA256', iter: opc.iter || ITER_PADRAO, sal: b64(aleatorios(16)) };
        const { kek, auth } = await doSegredo(await mestre(senha, kdf));
        const bytesRec = aleatorios(20), rec = await doSegredo(bytesRec);
        return {
          cofre: { v: 1, kdf, senha: await embrulhar(chaveDados, kek, 'cofre|senha'), recuperacao: await embrulhar(chaveDados, rec.kek, 'cofre|recuperacao') },
          chaveDados, autenticador: auth, chaveRecuperacao: paraTextoChave(bytesRec)
        };
      }
      /* só o autenticador (login): o servidor devolve o "kdf" do usuário e confere este valor */
      async function autenticador(senha, kdf) { return (await doSegredo(await mestre(senha, kdf))).auth; }

      async function abrirComSenha(cofre, senha) {
        const { kek, auth } = await doSegredo(await mestre(senha, cofre.kdf));
        const chaveDados = await desembrulhar(kek, cofre.senha, 'cofre|senha', 'senha', 'Senha incorreta.');
        return { chaveDados, autenticador: auth };
      }
      async function abrirComRecuperacao(cofre, texto) {
        const { kek } = await doSegredo(deTextoChave(texto, 'recuperacao'));
        return desembrulhar(kek, cofre.recuperacao, 'cofre|recuperacao', 'recuperacao', 'Chave de recuperação incorreta.');
      }
      /* nova senha (troca, ou "esqueci" depois de abrir pela recuperação): sal novo, recuperação intacta */
      async function trocarSenha(cofre, chaveDados, novaSenha, opc = {}) {
        const kdf = { alg: 'PBKDF2-SHA256', iter: opc.iter || cofre.kdf.iter, sal: b64(aleatorios(16)) };
        const { kek, auth } = await doSegredo(await mestre(novaSenha, kdf));
        return { cofre: { v: 1, kdf, senha: await embrulhar(chaveDados, kek, 'cofre|senha'), recuperacao: cofre.recuperacao }, autenticador: auth };
      }
      /* gera outra chave de recuperação (a anterior deixa de valer) */
      async function novaRecuperacao(cofre, chaveDados) {
        const bytesRec = aleatorios(20), rec = await doSegredo(bytesRec);
        return { cofre: { v: 1, kdf: cofre.kdf, senha: cofre.senha, recuperacao: await embrulhar(chaveDados, rec.kek, 'cofre|recuperacao') }, chaveRecuperacao: paraTextoChave(bytesRec) };
      }

      /* ---------- convite: o código abre a chave de dados da casa; o servidor só conhece o id ---------- */
      const novoCodigoConvite = () => paraTextoChave(aleatorios(20));
      async function idConvite(codigo) { return hex(await hkdfBits(deTextoChave(codigo, 'convite'), 'id')); }
      async function embrulharParaConvite(chaveDados, codigo) {
        const { kek } = await doSegredo(deTextoChave(codigo, 'convite'));
        return embrulhar(chaveDados, kek, 'convite');
      }
      async function abrirConvite(embrulhado, codigo) {
        const { kek } = await doSegredo(deTextoChave(codigo, 'convite'));
        return desembrulhar(kek, embrulhado, 'convite', 'convite', 'Código de convite incorreto.');
      }

      /* ---------- blocos de dados ---------- */
      async function cifrar(chaveDados, valor, contexto) {
        return PREFIXO + await selar(chaveDados, TE.encode(JSON.stringify(valor === undefined ? null : valor)), contexto);
      }
      async function decifrar(chaveDados, texto, contexto) {
        const s = String(texto);
        if (s.indexOf(PREFIXO) !== 0) throw new ErroCripto('Bloco sem cifra.', 'bloco');
        return JSON.parse(TD.decode(await abrir(chaveDados, s.slice(PREFIXO.length), contexto, 'bloco', 'Bloco cifrado inválido, adulterado ou de outro lugar.')));
      }
      const idAleatorio = () => b64(aleatorios(16));

      return {
        ErroCripto, ITER_PADRAO, PREFIXO,
        novaChaveDados, bytesDaChave, chaveDeBytes,
        criarCofre, autenticador, abrirComSenha, abrirComRecuperacao, trocarSenha, novaRecuperacao,
        novoCodigoConvite, idConvite, embrulharParaConvite, abrirConvite,
        cifrar, decifrar, idAleatorio
      };
    })();

;
/* ===== frontend/js/core/formulas ===== */

    /* ---------- fórmulas: =números, + − × ÷, %, parênteses, funções e referências a outras células ----------
       Guardado (S.vals e coluna "formula" da planilha): números com ponto, ";" entre argumentos e referências pelo id
       da linha e o mês (0–11), que não mudam ao renomear ou reordenar linhas:
         {luz|3}       uma célula        {luz|0:2}   Jan a Mar da mesma linha
       Na edição a mesma fórmula aparece com nomes: [Luz·Abr], [Luz·Jan:Mar] (fxParaTexto / fxDoTexto).
       Nada é executado como código: o texto passa por um tokenizador e um parser próprios. */
    const FX_REF = /\{([A-Za-z0-9_]+)\|(\d{1,2})(?::(\d{1,2}))?\}/;
    const FX_FN = {
      SOMA: a => r2(a.reduce((x, y) => x + y, 0)),
      MEDIA: a => { if (!a.length) throw 'DIV0'; return a.reduce((x, y) => x + y, 0) / a.length },
      MAX: a => a.length ? Math.max(...a) : 0,
      MIN: a => a.length ? Math.min(...a) : 0
    };
    const FX_NOMES = ['SOMA', 'MEDIA', 'MAX', 'MIN', 'ARRED'];
    const fxNomeFn = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    /* células em avaliação agora (detecta referência circular) e o motivo da última falha */
    const FX = { pilha: [], erro: '' };

    function fxTokens(s) {
      const out = []; let i = 0;
      while (i < s.length) {
        const c = s[i];
        if (/\s/.test(c)) { i++; continue }
        if (/[0-9.]/.test(c)) {
          const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if (!m) throw 'SINTAXE';
          out.push({ t: 'n', v: parseFloat(m[1]) }); i += m[1].length; continue
        }
        if (c === '{') {
          const m = FX_REF.exec(s.slice(i)); if (!m || m.index !== 0) throw 'SINTAXE';
          const a = +m[2], b = m[3] == null ? a : +m[3]; if (a > 11 || b > 11) throw 'REF';
          out.push({ t: 'ref', id: m[1], m0: Math.min(a, b), m1: Math.max(a, b) }); i += m[0].length; continue
        }
        if ('+-*/()%;'.includes(c)) { out.push({ t: c }); i++; continue }
        const w = /^[A-Za-zÀ-ÿ]+/.exec(s.slice(i));
        if (w) { const n = fxNomeFn(w[0]); if (!FX_NOMES.includes(n)) throw 'NOME'; out.push({ t: 'fn', v: n }); i += w[0].length; continue }
        throw 'SINTAXE'
      }
      return out
    }
    /* valor de uma célula citada; vazia = null (vira 0 numa conta, fica de fora em SOMA/MÉDIA) */
    function fxCel(id, m) { if (!DEF[id]) throw 'REF'; return val(id, m) }
    function fxCalc(src) {
      const tk = fxTokens(src); let p = 0;
      const ver = () => tk[p], tem = t => tk[p] && tk[p].t === t, pega = t => { if (!tem(t)) throw 'SINTAXE'; return tk[p++] };
      const num = v => { if (Array.isArray(v)) throw 'INTERVALO'; return v == null ? 0 : v };
      function expr() { let v = termo(); while (tem('+') || tem('-')) { const o = tk[p++].t, b = num(termo()); v = o === '+' ? num(v) + b : num(v) - b } return v }
      function termo() {
        let v = unario();
        while (tem('*') || tem('/')) { const o = tk[p++].t, b = num(unario()); if (o === '/' && b === 0) throw 'DIV0'; v = o === '*' ? num(v) * b : num(v) / b }
        return v
      }
      function unario() { if (tem('-')) { p++; return -num(unario()) } if (tem('+')) { p++; return num(unario()) } let v = prim(); while (tem('%')) { p++; v = num(v) / 100 } return v }
      function prim() {
        const t = ver(); if (!t) throw 'SINTAXE';
        if (t.t === 'n') { p++; return t.v }
        if (t.t === '(') { p++; const v = expr(); pega(')'); return v }
        if (t.t === 'ref') { p++; if (t.m0 === t.m1) return fxCel(t.id, t.m0); const a = []; for (let m = t.m0; m <= t.m1; m++)a.push(fxCel(t.id, m)); return a }
        if (t.t === 'fn') {
          p++; pega('('); const args = [];
          if (!tem(')')) { args.push(expr()); while (tem(';')) { p++; args.push(expr()) } }
          pega(')');
          if (t.v === 'ARRED') { if (!args.length || args.length > 2) throw 'SINTAXE'; const n = args.length > 1 ? num(args[1]) : 0, f = Math.pow(10, Math.round(n)); return Math.round(num(args[0]) * f) / f }
          if (!args.length) throw 'SINTAXE';
          return FX_FN[t.v]([].concat(...args.map(x => Array.isArray(x) ? x : [x])).filter(x => x != null))
        }
        throw 'SINTAXE'
      }
      const v = num(expr()); if (p !== tk.length) throw 'SINTAXE';
      if (!isFinite(v)) throw 'DIV0'; return v
    }
    /* avalia "=..." da célula key (id|m). Dentro de outra fórmula, erros sobem até a de fora (circular, #REF) */
    function fxAvaliar(src, key) {
      const topo = !FX.pilha.length;
      if (key && FX.pilha.includes(key)) { if (topo) { FX.erro = 'CIRC'; return null } throw 'CIRC' }
      FX.pilha.push(key || '?');
      try { const v = r2(fxCalc(src)); if (topo) FX.erro = ''; return v }
      catch (e) { if (topo) { FX.erro = typeof e === 'string' ? e : 'SINTAXE'; return null } throw e }
      finally { FX.pilha.pop() }
    }
    /* uma fórmula que cita células? (as de só números ficam iguais às de antes) */
    const fxTemRef = raw => typeof raw === 'string' && /\{[A-Za-z0-9_]+\|/.test(raw);

    /* ---------- nomes na edição ---------- */
    function fxTabelaDe(id) { for (const k of Object.keys(T)) if (T[k].rows.some(r => r.id === id)) return k; return null }
    /* nome da linha; se outro com o mesmo nome existe (Total em Entradas e Saídas), vai com a tabela: Saídas/Total */
    function fxNomeLinha(id) {
      const d = DEF[id]; if (!d) return id; const l = d.l;
      const iguais = Object.keys(DEF).filter(x => x !== id && DEF[x].l && norm(DEF[x].l) === norm(l) && !isDel(x));
      if (!iguais.length) return l; const k = fxTabelaDe(id); return k ? T[k].title + '/' + l : l
    }
    const fxRefTexto = (id, m0, m1) => '[' + fxNomeLinha(id) + '·' + AB[m0] + (m1 != null && m1 !== m0 ? ':' + AB[m1] : '') + ']';
    function fxParaTexto(raw) {
      if (typeof raw !== 'string') return raw == null ? '' : String(raw).replace('.', ',');
      return raw.replace(new RegExp(FX_REF.source + '|(\\d)\\.(?=\\d)', 'g'), (s, id, a, b, d) => d != null ? d + ',' : fxRefTexto(id, +a, b == null ? null : +b))
    }
    function fxMes(s) { const n = norm(s); const i = MES.findIndex((x, k) => norm(x) === n || norm(AB[k]) === n || (n.length >= 3 && norm(x).startsWith(n))); return i < 0 ? null : i }
    /* [Nome·Mês] -> id; prefere as tabelas da célula em edição (tabs: "ent-sai") */
    function fxAcharLinha(nome, pref) {
      const n = norm(nome), ids = Object.keys(DEF).filter(id => !isDel(id) && DEF[id].l && (norm(DEF[id].l) === n || (fxTabelaDe(id) && norm(T[fxTabelaDe(id)].title + '/' + DEF[id].l) === n)));
      if (ids.length <= 1) return ids[0] || null;
      const nas = ids.filter(id => (pref || []).includes(fxTabelaDe(id))); return nas.length === 1 ? nas[0] : null
    }
    /* texto digitado -> fórmula guardada. Lança 'REF' se um nome não existe */
    function fxDoTexto(txt, pref) {
      return String(txt).trim().replace(/\[([^\]]*)\]|,/g, (s, dentro) => {
        if (dentro == null) return '.';
        const k = Math.max(dentro.lastIndexOf('·'), dentro.lastIndexOf('|')); if (k < 0) throw 'REF';
        const id = fxAcharLinha(dentro.slice(0, k).trim(), pref), ms = dentro.slice(k + 1).split(':').map(x => fxMes(x.trim()));
        if (!id || ms.some(x => x == null) || ms.length > 2) throw 'REF';
        return '{' + id + '|' + ms[0] + (ms.length > 1 && ms[1] !== ms[0] ? ':' + ms[1] : '') + '}'
      })
    }
    /* referências da fórmula em edição (texto), na ordem, com a posição no texto, para as cores */
    function fxRefsNoTexto(txt, pref) {
      const out = [], re = /\[([^\]]*)\]/g; let m;
      while ((m = re.exec(txt))) { let raw = null; try { raw = fxDoTexto(m[0], pref) } catch (e) { } const r = raw && FX_REF.exec(raw); out.push({ i: m.index, f: m.index + m[0].length, id: r ? r[1] : null, m0: r ? +r[2] : null, m1: r ? +(r[3] == null ? r[2] : r[3]) : null }) }
      return out
    }
    /* copia uma fórmula d meses para o lado: as referências andam junto (relativas, como no Excel); null se sair do ano */
    function fxDeslocar(raw, d) {
      if (!fxTemRef(raw)) return raw; let fora = false;
      const s = raw.replace(new RegExp(FX_REF.source, 'g'), (x, id, a, b) => { const a2 = +a + d, b2 = b == null ? null : +b + d; if (a2 < 0 || a2 > 11 || (b2 != null && (b2 < 0 || b2 > 11))) fora = true; return '{' + id + '|' + a2 + (b2 == null ? '' : ':' + b2) + '}' });
      return fora ? null : s
    }
    const FX_MSG = {
      CIRC: 'Fórmula inválida – referência circular: ela depende da própria célula', REF: 'Fórmula inválida – referência desconhecida: confira o nome da linha e o mês',
      DIV0: 'Fórmula inválida – divisão por zero', INTERVALO: 'Fórmula inválida – use intervalo (Jan:Mar) só dentro de SOMA, MÉDIA, MÁX ou MÍN',
      NOME: 'Fórmula inválida – use números, + − × ÷, %, SOMA, MÉDIA, MÁX, MÍN, ARRED e células', SINTAXE: 'Fórmula inválida – confira parênteses e operadores'
    };

;
/* ===== frontend/js/core/estrutura ===== */

    /* ---------- estrutura ---------- */
    const IN = (id, l) => ({ id, k: 'in', l: l === undefined ? ROTULOS[id] : l }), SUM = (id, l, of, cls) => ({ id, k: 'sum', l, of, cls: cls || 'tot' }), CALC = (id, l, cls, x) => Object.assign({ id, k: 'calc', l, cls: cls || '' }, x || {});
    const ENT = ['sg', 'g13', 'sdg', 'sn', 'sdo', 'sdn', 'fn', 'pix', 'oute'];
    const SAI = ['itau', 'nub', 'fin', 'cond', 'luz', 'seg', 'fut', 'ing', 'das', 'dia', 'man', 'cdo', 'ipva', 'iptu', 'tlu', 'coren', 'outs', 'net', 'saude'];
    const RES = ['res', 'bb', 'sant', 'caixa', 'btc', 'viag', 'resf', 'gta'];
    const T = {
      ent: { title: 'Entradas', rows: [IN('sg'), IN('g13'), IN('sdg'), IN('sn'), IN('sdo'), IN('sdn'), IN('fn'), IN('pix'), IN('oute'), SUM('totE', 'Total', ENT), IN('vrg'), IN('vrn'), SUM('totEV', 'Total + vale', ['totE', 'vrg', 'vrn'])] },
      sai: { title: 'Saídas', rows: [IN('itau'), IN('nub'), IN('fin'), IN('cond'), IN('luz'), IN('seg'), IN('fut'), IN('ing'), IN('das'), IN('dia'), IN('man'), IN('cdo'), IN('ipva'), IN('iptu'), IN('tlu'), IN('coren'), IN('outs'), IN('net'), IN('saude'), SUM('totS', 'Total', SAI), CALC('saldo', 'Saldo do mês', 'sld big')] },
      res: { title: 'Reservas e investimentos', stock: 1, rows: [IN('res'), IN('bb'), IN('sant'), IN('caixa'), CALC('btc', 'Bitcoin (saldo atual)'), IN('viag'), IN('resf'), IN('gta'), SUM('totR', 'Total', RES)] },
      btc: { title: 'Bitcoin', stock: 1, rows: [IN('binv'), CALC('brend', 'Rendimento (%)', '', { pct: 1 }), IN('bsal')] },
      pes: { title: 'FGTS', stock: 1, rows: [IN('pg'), IN('pn'), SUM('spes', 'Saldo atual', ['pg', 'pn'])] }
    };
    const DEF = {}; Object.values(T).forEach(t => t.rows.forEach(r => DEF[r.id] = r));
    DEF.pago = CALC('pago', 'Já pago'); DEF.aberto = CALC('aberto', 'Em aberto');
    const BASE = { ent: T.ent.rows.slice(), sai: T.sai.rows.slice() }, BASE_IDS = { ent: ENT.slice(), sai: SAI.slice() };
    const ORIGL = {}; Object.keys(DEF).forEach(id => ORIGL[id] = DEF[id].l);
    const ORIGR = {}; Object.keys(T).forEach(k => ORIGR[k] = T[k].rows.slice()); const RES0 = RES.slice();
    const ORIGT = {}; Object.keys(T).forEach(k => ORIGT[k] = T[k].title); const MODK = ['res', 'btc', 'pes'];
    let customIds = [];
    const isDel = id => !!S.del && S.del.includes(id);
    const canDel = d => d.k === 'in' || d.id === 'btc' || d.id === 'brend';
    /* monta ENT/SAI e as tabelas com nomes, linhas adicionadas e linhas excluídas (S.lbl, S.custom, S.del) */
    function applyCustom() {
      customIds.forEach(id => delete DEF[id]); customIds = [];
      S.custom = Array.isArray(S.custom) ? S.custom : [];
      S.del = Array.isArray(S.del) ? S.del : [];
      S.lbl = S.lbl && typeof S.lbl === 'object' ? S.lbl : {};
      S.ord = S.ord && typeof S.ord === 'object' ? S.ord : {};
      Object.keys(ORIGL).forEach(id => { DEF[id].l = S.lbl[id] || ORIGL[id] });
      const mineOf = k => S.custom.filter(c => c.k === k).map(c => {
        const r = IN(c.id, c.l); r.custom = true; DEF[c.id] = r; customIds.push(c.id);
        if (!Array.isArray(S.vals[c.id])) S.vals[c.id] = Array(12).fill(null); return r
      });
      [['ent', ENT, 'totE'], ['sai', SAI, 'totS']].forEach(([k, arr, tot]) => {
        const mine = mineOf(k);
        const base = BASE[k], i = base.findIndex(r => r.id === tot);
        /* "Total + vale" só faz sentido com alguma linha de VR */
        const semVale = r => r.id === 'totEV' && isDel('vrg') && isDel('vrn');
        const rows = [...base.slice(0, i), ...mine, ...base.slice(i)].filter(r => !isDel(r.id) && !semVale(r)), ti = rows.findIndex(r => r.id === tot);
        const o = Array.isArray(S.ord[k]) ? S.ord[k] : [], pos = id => { const n = o.indexOf(id); return n < 0 ? 1e9 : n };
        T[k].rows = [...rows.slice(0, ti).sort((a, b) => pos(a.id) - pos(b.id)), ...rows.slice(ti)];
        arr.length = 0; arr.push(...[...BASE_IDS[k], ...mine.map(r => r.id)].filter(id => !isDel(id)))
      });
      const btcOff = id => id === 'btc' && BTC_SEGUE_MODULO && !!(S.mods && S.mods.btc && S.mods.btc.hidden);
      const mine = { res: mineOf('res'), btc: mineOf('btc'), pes: mineOf('pes') };
      RES.length = 0; RES.push(...RES0.filter(id => !isDel(id) && !btcOff(id)), ...mine.res.map(r => r.id));
      DEF.spes.of = ['pg', 'pn', ...mine.pes.map(r => r.id)];
      /* linhas novas entram acima do total; a ordem escolhida vale só para as linhas acima dele */
      ['res', 'btc', 'pes'].forEach(k => {
        const rows = ORIGR[k].filter(r => !isDel(r.id) && !btcOff(r.id)), s = rows.findIndex(r => r.k === 'sum'), n = s < 0 ? rows.length : s;
        const o = Array.isArray(S.ord[k]) ? S.ord[k] : [], pos = id => { const i = o.indexOf(id); return i < 0 ? 1e9 : i };
        T[k].rows = [...[...rows.slice(0, n), ...mine[k]].sort((a, b) => pos(a.id) - pos(b.id)), ...rows.slice(n)]
      });
      MODK.forEach(k => { T[k].title = (S.mods[k] && S.mods[k].name) || ORIGT[k] })
    }

;
/* ===== frontend/js/core/estado ===== */

    /* ---------- estado ---------- */
    const fresh = () => JSON.parse(JSON.stringify(SEED));
    /* data de hoje: atualizada por virarDia (rendimento.html) à meia-noite e ao voltar para a janela */
    let now = new Date(), curY = now.getFullYear();
    const freshDB = () => ({ v: 2, cur: ANO0, years: { [ANO0]: fresh() } });
    let DB = freshDB();
    let Y = +DB.cur; if (!DB.years[Y]) Y = +Object.keys(DB.years).map(Number).sort((a, b) => a - b)[0];
    let S = DB.years[Y];
    /* cartões de crédito: linhas de Saídas marcadas em S.cards; lançamento sem "card" é do cartão principal, id "itau" (legado) */
    const isCardRow = id => (S.cards || []).includes(id);
    const cardTx = (t, id) => (t.card || 'itau') === id;
    const hasTx = (m, id = 'itau') => S.tx.some(t => t.m === m && cardTx(t, id));
    const txOf = (m, id = 'itau') => S.tx.filter(t => t.m === m && cardTx(t, id));
    const cardVal = (id, m) => hasTx(m, id) ? r2(txOf(m, id).reduce((a, t) => a + t.v, 0)) : ev(S.vals[id][m], id + '|' + m);
    /* "Outros" detalhado: gastos esporádicos que compõem a linha Outros do mês */
    const outTx = m => (S.outx || []).filter(t => t.m === m);
    const hasOut = m => !isDel('outs') && outTx(m).length > 0;
    const outsVal = m => hasOut(m) ? r2(outTx(m).reduce((a, t) => a + t.v, 0)) : ev(S.vals.outs[m], 'outs|' + m);
    /* "Outros" das entradas detalhado: só Tipo e Valor (sem categoria) */
    const outeTx = m => (S.outex || []).filter(t => t.m === m);
    const hasOute = m => !isDel('oute') && outeTx(m).length > 0;
    const outeVal = m => hasOute(m) ? r2(outeTx(m).reduce((a, t) => a + t.v, 0)) : ev(S.vals.oute[m], 'oute|' + m);
    const refM = y => y < curY ? 12 : y > curY ? 0 : now.getMonth();
    const paidDef = m => m < refM(Y);
    const curMonth = () => Y < curY ? 11 : Y > curY ? 0 : now.getMonth();
    let curM = curMonth();
    const lastTx = () => S.tx.length ? Math.max(...S.tx.map(t => t.m)) : curM;
    function migrate() {
      S.mods = S.mods || {}; if (!Array.isArray(S.cards)) S.cards = ['itau', 'nub']; mergeCats(); applyCustom();
      S.outx = S.outx || []; S.outex = S.outex || []; S.pend = S.pend || []; S.rowcat = Object.assign({}, ROWCAT, S.rowcat || {}); S.paid = S.paid || {}; S.cm = S.cm || {}; S.unc = S.unc || {}; S.inv = S.inv || {}; S.invT = S.invT || {}; S.orc = S.orc || {}; S.emp = S.emp || {};
      Object.keys(DEF).forEach(id => { if (DEF[id].k === 'in' && !Array.isArray(S.vals[id])) S.vals[id] = Array(12).fill(null) });
      [...BASE_IDS.sai, ...S.custom.filter(c => c.k === 'sai').map(c => c.id)].forEach(id => { if (!Array.isArray(S.paid[id])) S.paid[id] = Array.from({ length: 12 }, (_, m) => paidDef(m)) })

    }
    let ui = { compFlip: false, evoDe: null, evoAte: null, evoSer: 'totR', aggX: false, stockX: {}, invId: null, catAll: false, resOff: new Set(), tab: 'resumo', focus: innerWidth < 760 ? curM : 'all', cardOpen: false, cardId: 'itau', cm: lastTx(), q: '', add: false, addln: null, open: {}, outsOpen: false, om: curM, outeOpen: false, oem: curM };
    let imp = { rows: [], bad: [] };

;
/* ===== pages/web/api ===== */

    /* ===== dados: API da edição Pages (Apps Script por fetch, com a sessão do login) =====
       Substitui frontend/js/services/api.html no build (pages/build-web.js). As outras constantes são
       iguais às do original (tests/pages/contrato-pages.test.js confere). CF vem de pages/web/telas.html:
       ele espera o login, manda o token e, se a sessão vencer, pede o login de novo e repete a chamada. */
    const CHAVE = '';
    const rpc = (fn, ...a) => CF.chamar(fn, ...a);
    const errTxt = e => (e && e.message) || String(e);
    const TAB = ['LinhasAno', 'Valores', 'LancamentosCartao', 'Pendencias'];
    const KEYS = { LinhasAno: ['ano', 'id_linha'], Valores: ['ano', 'id_linha', 'mes'], LancamentosCartao: ['ano', 'id_lancamento'], Pendencias: ['ano', 'id_pendencia'] };
    const paidDefY = (y, m) => m < refM(y);
    const rowType = (() => { const o = {}; Object.keys(ORIGR).forEach(k => ORIGR[k].forEach(r => o[r.id] = k)); return o })();

;
/* ===== frontend/js/services/snapshot ===== */

    /* fórmula com referência avaliada no próprio ano (as células citadas são as daquele ano) */
    function evAno(Sy, raw, key) { if (!fxTemRef(raw) || Sy === S) return ev(raw, key); const cur = S; try { S = Sy; return ev(raw, key) } finally { S = cur } }
    /* estado de um ano -> linhas das tabelas */
    function normYear(ano, Sy) {
      const o = { LinhasAno: {}, Valores: {}, LancamentosCartao: {}, Pendencias: {} };
      const vals = Sy.vals || {}, paid = Sy.paid || {}, cm = Sy.cm || {}, custom = Sy.custom || [], del = Sy.del || [], lbl = Sy.lbl || {}, rc = Sy.rowcat || {};
      const cmap = {}; custom.forEach(c => cmap[c.id] = c);
      new Set([...Object.keys(rc), ...Object.keys(lbl), ...del, ...custom.map(c => c.id)]).forEach(id => {
        const c = cmap[id];
        o.LinhasAno[id] = { ano, id_linha: id, tipo: c ? c.k : (rowType[id] || ''), nome: c ? c.l : (lbl[id] || ''), categoria: rc[id] || '', personalizada: !!c, excluida: del.includes(id) }
      });

      // >>> NOVO (6a): categorias criadas e configuração dos módulos <<<
      (Sy.catsX || []).forEach(c => { const id = 'cat_' + norm(c.n).replace(/[^a-z0-9]+/g, '_'); o.LinhasAno[id] = { ano, id_linha: id, tipo: 'categoria', nome: c.n, categoria: c.c, personalizada: false, excluida: false } });
      Object.entries(Sy.mods || {}).forEach(([k, m]) => { const id = 'mod_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'modulo', nome: m.name || '', categoria: m.color || '', personalizada: false, excluida: !!m.hidden } });
      if (Array.isArray(Sy.cards)) { o.LinhasAno.cartoes_init = { ano, id_linha: 'cartoes_init', tipo: 'cartao', nome: '', categoria: '', personalizada: false, excluida: false }; Sy.cards.forEach(id => { o.LinhasAno['cartao_' + id] = { ano, id_linha: 'cartao_' + id, tipo: 'cartao', nome: id, categoria: '', personalizada: false, excluida: false } }) }
      Object.entries(Sy.ord || {}).forEach(([k, ids]) => { if (Array.isArray(ids) && ids.length) { const id = 'ord_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'ordem', nome: ids.join(','), categoria: '', personalizada: false, excluida: false } } });
      Object.entries(Sy.fin || {}).forEach(([k, v]) => { if (v == null || v === '' || v === false) return; const id = 'fnc_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'financiamento', nome: k === 'd1' ? String(finMesIdx(v)) : String(v), categoria: '', personalizada: false, excluida: false } });
      Object.entries(Sy.catOv || {}).forEach(([k, v]) => { const id = 'catov_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'catov', nome: v.n || k, categoria: v.c || '', personalizada: false, excluida: !!v.del } });
      /* valores não confirmados: uma linha por id, com os meses (0–11) separados por ";" (vírgula viraria decimal na planilha) */
      const unc = {}; Object.keys(Sy.unc || {}).forEach(k => { const [id, m] = k.split('|'); (unc[id] = unc[id] || []).push(+m) });
      Object.entries(unc).forEach(([k, ms]) => { const id = 'unc_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'naoconf', nome: ms.sort((a, b) => a - b).join(';'), categoria: '', personalizada: false, excluida: false } });
      /* investimentos: campos separados por ";" (vírgula viraria decimal na planilha; categoria começa com # para nunca ser lida como número) */
      Object.entries(Sy.invT || {}).forEach(([k, v]) => { const id = 'invt_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'invtipo', nome: v.n || '', categoria: [v.c || '#7B8794', v.t == null ? '' : v.t, v.p || ''].join(';'), personalizada: false, excluida: !!v.del } });
      Object.entries(Sy.inv || {}).forEach(([k, v]) => { const id = 'invl_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'invlinha', nome: [v.tipo || '', v.t == null ? '' : v.t, v.p || '', v.aj ? v.aj.v : '', v.aj ? v.aj.d : ''].join(';'), categoria: '', personalizada: false, excluida: false } });
      /* orçamento: teto mensal por categoria; "categoria;valor" no nome (coluna de texto: um número na coluna
         categoria seria lido como id de categoria) */
      Object.entries(Sy.orc || {}).forEach(([k, v]) => { if (!(v > 0)) return; const id = 'orc_' + norm(k).replace(/[^a-z0-9]+/g, '_'); o.LinhasAno[id] = { ano, id_linha: id, tipo: 'orcamento', nome: k + ';' + v, categoria: '', personalizada: false, excluida: false } });

      /* empréstimos: "nome;linha fixa" (a linha é o último campo; o nome pode ter ";") */
      Object.entries(Sy.emp || {}).forEach(([k, v]) => { const id = 'emp_' + k; o.LinhasAno[id] = { ano, id_linha: id, tipo: 'emprestimo', nome: v.n + ';' + (v.row || ''), categoria: '', personalizada: false, excluida: false } });

      const ids = new Set([...Object.keys(vals), ...Object.keys(paid)]);
      Object.keys(cm).forEach(k => ids.add(k.split('|')[0]));
      /* mês com gasto vindo de lançamentos (cartão com fatura, Outros detalhado) também tem conta a pagar */
      const temTx = (id, m) => (Sy.tx || []).some(t => t.m === m && (t.card || 'itau') === id) || (id === 'outs' && (Sy.outx || []).some(t => t.m === m));
      ids.forEach(id => {
        for (let m = 0; m < 12; m++) {
          const raw = vals[id] ? vals[id][m] : null, c = cm[id + '|' + m], p = paid[id] ? paid[id][m] : undefined;
          /* a marca de pago é gravada sempre que há o que pagar: o padrão (mês passado = pago) muda com a data,
             então "em aberto" sem gravar viraria "pago" na virada do mês */
          const hasV = raw != null && raw !== '', pDiff = p !== undefined && (p !== paidDefY(ano, m) || hasV || temTx(id, m));
          if (!hasV && !c && !pDiff) continue;
          o.Valores[id + '|' + m] = { ano, id_linha: id, mes: m + 1, valor: hasV ? evAno(Sy, raw, id + '|' + m) : null, formula: typeof raw === 'string' ? raw : '', pago: p === undefined ? '' : !!p, comentario: c || '' }
        }

      });
      (Sy.tx || []).forEach(t => o.LancamentosCartao[t.id] = { ano, id_lancamento: t.id, mes: t.m + 1, descricao: t.n, data: t.d, categoria: t.c, valor: t.v, id_linha: t.card || 'itau' });
      /* no Outros, id_linha guarda o empréstimo do lançamento (nos cartões, guarda o cartão) */
      (Sy.outx || []).forEach(t => o.LancamentosCartao[t.id] = { ano, id_lancamento: t.id, mes: t.m + 1, descricao: t.n, data: 'Outros', categoria: t.c, valor: t.v, ...(t.f ? { formula: t.f } : {}), ...(t.emp ? { id_linha: t.emp } : {}) });
      (Sy.outex || []).forEach(t => o.LancamentosCartao[t.id] = { ano, id_lancamento: t.id, mes: t.m + 1, descricao: t.n, data: 'Entradas', categoria: '', valor: t.v, ...(t.f ? { formula: t.f } : {}), ...(t.emp ? { id_linha: t.emp } : {}) });
      (Sy.pend || []).forEach(p => o.Pendencias[p.id] = { ano, id_pendencia: p.id, descricao: p.n, valor: p.v == null ? '' : p.v, observacao: p.o || '', pago: !!p.ok });
      return o
    }
    const snapOf = () => { DB.years[Y] = S; const o = {}; Object.keys(DB.years).forEach(y => o[y] = normYear(+y, DB.years[y])); return o };

    /* o que vem da planilha ou de um arquivo de backup pode ter sido escrito por outra pessoa: cores só em hexadecimal,
       datas só AAAA-MM-DD, taxas só número, e item com id que o app nunca geraria fica de fora */
    const idOk = id => !/[<>"'`&]/.test(String(id));
    function sanearAnos(years) {
      Object.keys(years).forEach(y => { if (isNaN(+y)) delete years[y] });
      Object.values(years).forEach(s => {
        ['tx', 'outx', 'outex', 'pend', 'custom'].forEach(k => { if (Array.isArray(s[k])) s[k] = s[k].filter(x => x && idOk(x.id) && (x.card == null || idOk(x.card)) && (x.emp == null || idOk(x.emp))) });
        (s.catsX || []).forEach(c => { c.c = corHex(c.c) });
        Object.values(s.catOv || {}).forEach(o => { o.c = corHex(o.c, '') });
        Object.values(s.mods || {}).forEach(m => { if (m.color) m.color = corHex(m.color, '') });
        Object.values(s.invT || {}).forEach(t => { if (t.c != null) t.c = corHex(t.c) });
        Object.values(s.inv || {}).forEach(v => { if (v.aj && !/^\d{4}-\d{2}-\d{2}$/.test(v.aj.d)) v.aj.d = '' });
        Object.keys(s.emp || {}).forEach(k => { const e = s.emp[k]; if (!e || !idOk(k)) delete s.emp[k]; else s.emp[k] = { n: String(e.n || 'Empréstimo'), row: idOk(e.row || '') ? e.row || '' : '' } });
        if (s.fin) {
          FIN_NUM.forEach(k => { const v = s.fin[k]; if (v != null && v !== '' && typeof v !== 'number') s.fin[k] = isFinite(v) ? Number(v) : null });
          if (s.fin.d1 != null && !/^\d{4}-\d{2}$/.test(s.fin.d1)) delete s.fin.d1
        }
      });
      return years
    }

    /* linhas das tabelas (vindas da planilha) -> estado dos anos */
    function hydrate(d) {
      const years = {};
      const Yr = y => years[y] || (years[y] = { vals: {}, tx: [], outx: [], outex: [], pend: [], rowcat: {}, paid: {}, cm: {}, custom: [], del: [], lbl: {}, pg: {} });
      d.anos.forEach(y => Yr(y));
      d.linhasAno.forEach(r => {
        const s = Yr(r.ano), id = r.id_linha;
        if (r.tipo === 'categoria') { (s.catsX = s.catsX || []).push({ n: String(r.nome), c: r.categoria || '#7B8794' }); return }
        if (r.tipo === 'modulo') { (s.mods = s.mods || {})[String(id).slice(4)] = { name: String(r.nome || ''), color: r.categoria || '', hidden: r.excluida === true }; return }
        if (r.tipo === 'cartao') { s.cards = s.cards || []; if (id !== 'cartoes_init') s.cards.push(String(r.nome)); return }
        if (r.tipo === 'ordem') { (s.ord = s.ord || {})[String(id).slice(4)] = String(r.nome).split(',').filter(Boolean); return }
        if (r.tipo === 'financiamento') { const k = String(id).slice(4); (s.fin = s.fin || {})[k] = FIN_NUM.includes(k) ? Number(r.nome) : k === 'rel' ? String(r.nome) === 'true' : k === 'd1' ? finIdxMes(Number(r.nome)) : String(r.nome); return }
        if (r.tipo === 'catov') { (s.catOv = s.catOv || {})[String(id).slice(6)] = { n: String(r.nome || String(id).slice(6)), c: r.categoria || '', del: r.excluida === true }; return }
        if (r.tipo === 'naoconf') { const k = String(id).slice(4); s.unc = s.unc || {}; String(r.nome).split(';').filter(Boolean).forEach(m => s.unc[k + '|' + m] = true); return }
        if (r.tipo === 'invtipo') { const [c, t, p] = String(r.categoria).split(';'); (s.invT = s.invT || {})[String(id).slice(5)] = { n: String(r.nome || ''), c: c || '#7B8794', t: t ? Number(t) : null, p: p || '', ...(r.excluida === true ? { del: true } : {}) }; return }
        if (r.tipo === 'invlinha') { const [tp, t, p, av, ad] = String(r.nome).split(';'); (s.inv = s.inv || {})[String(id).slice(5)] = { tipo: tp || '', t: t ? Number(t) : null, p: p || '', ...(av ? { aj: { v: Number(av), d: ad } } : {}) }; return }
        if (r.tipo === 'orcamento') { const t = String(r.nome), i = t.lastIndexOf(';'), v = Number(t.slice(i + 1)); if (i > 0 && v > 0) (s.orc = s.orc || {})[t.slice(0, i)] = v; return }
        if (r.tipo === 'emprestimo') { const t = String(r.nome), i = t.lastIndexOf(';'); (s.emp = s.emp || {})[String(id).slice(4)] = { n: i < 0 ? t : t.slice(0, i), row: i < 0 ? '' : t.slice(i + 1) }; return }
        if (r.personalizada === true) s.custom.push({ id, k: r.tipo, l: String(r.nome) });
        else if (r.nome !== '') s.lbl[id] = String(r.nome);
        if (r.excluida === true) s.del.push(id);
        if (r.categoria !== '') s.rowcat[id] = r.categoria
      });
      d.valores.forEach(r => {
        const s = Yr(r.ano), id = r.id_linha, m = r.mes - 1;
        if (m < 0 || m > 11) return;
        /* só "=..." é fórmula; lixo da planilha (#ERROR!) não apaga o valor gravado */
        const raw = String(r.formula ?? '').trim()[0] === '=' ? String(r.formula) : (r.valor !== '' && r.valor != null ? Number(r.valor) : null);
        if (raw != null) { (s.vals[id] = s.vals[id] || Array(12).fill(null))[m] = raw }
        if (String(r.comentario ?? '').trim() !== '') s.cm[id + '|' + m] = String(r.comentario);
        if (r.pago !== '') { (s.pg[id] = s.pg[id] || {})[m] = r.pago === true }
      });
      d.lancamentos.forEach(r => {
        const s = Yr(r.ano), sid = String(r.id_lancamento), isE = sid.startsWith('oe'), isO = sid.startsWith('ox');
        (isE ? s.outex : isO ? s.outx : s.tx).push({ id: r.id_lancamento, m: r.mes - 1, n: r.descricao, d: (isO || isE) ? '' : r.data, c: isE ? '' : r.categoria, v: Number(r.valor), ...(!isE && !isO && r.id_linha && r.id_linha !== 'itau' ? { card: r.id_linha } : {}), ...((isE || isO) && r.id_linha ? { emp: String(r.id_linha) } : {}), ...((isE || isO) && String(r.formula ?? '')[0] === '=' ? { f: String(r.formula) } : {}) })
      });
      d.pendencias.forEach(r => Yr(r.ano).pend.push({ id: r.id_pendencia, n: r.descricao, v: r.valor === '' ? null : Number(r.valor), o: r.observacao, ok: r.pago === true }));
      Object.keys(years).forEach(y => {
        const s = years[y];
        Object.keys(s.pg).forEach(id => { const arr = Array.from({ length: 12 }, (_, m) => paidDefY(+y, m)); Object.entries(s.pg[id]).forEach(([m, v]) => arr[+m] = v); s.paid[id] = arr });
        delete s.pg
      });
      return sanearAnos(years)
    }

    /* diferença entre o último estado gravado e o atual */
    function diffSnap(a, b) {
      const chg = { add: [], delYears: [], up: {}, del: {} }; TAB.forEach(t => { chg.up[t] = []; chg.del[t] = [] });
      Object.keys(b).forEach(y => { if (!a[y]) chg.add.push(+y) });
      Object.keys(a).forEach(y => { if (!b[y]) chg.delYears.push(+y) });
      Object.keys(b).forEach(y => TAB.forEach(t => {
        const A = (a[y] || {})[t] || {}, B = b[y][t];
        for (const k in B) if (!A[k] || JSON.stringify(A[k]) !== JSON.stringify(B[k])) chg.up[t].push(B[k]);
        if (a[y]) for (const k in A) if (!(k in B)) { const r = A[k]; chg.del[t].push(Object.fromEntries(KEYS[t].map(c => [c, r[c]]))) }
      }));
      return chg
    }
    const noChange = c => !c.add.length && !c.delYears.length && TAB.every(t => !c.up[t].length && !c.del[t].length);

;
/* ===== frontend/js/services/sync ===== */

    let snap = {}, timer = null, retry = null, q = Promise.resolve(), ver = 0, dirty = false, lastLoad = 0;
    const setSt = t => { $('#saved').textContent = t };
    const stamp = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    function save() {
      DB.years[Y] = S; DB.cur = Y; ver++; dirty = true; setSt('Salvando…');
      clearTimeout(timer); clearTimeout(retry);
      timer = setTimeout(() => { q = q.then(doSync) }, 700)
    }
    async function doSync() {
      const v = ver, cur = snapOf(), chg = diffSnap(snap, cur);
      if (noChange(chg)) { if (v === ver) { dirty = false; setSt(TXT.salvo + stamp()) } return }
      try { await rpc('applyChanges', chg); snap = cur; if (v === ver) { dirty = false; setSt(TXT.salvo + stamp()) } }
      catch (e) {
        setSt('Erro ao salvar: ' + errTxt(e) + ' – tentando de novo…'); toast(TXT.erroSalvar);
        clearTimeout(retry); retry = setTimeout(() => { q = q.then(doSync) }, 15000)
      }
    }
    window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = '' } });

    async function loadServer(first) {
      const d = await rpc('getData');
      applyCats(d.categorias); NORM = d.normalizacoes || []; NORM_BASE = NORM.map(r => ({ ...r })); if (d.tourVisto) tourSrv = true;
      const years = hydrate(d), ys = Object.keys(years).map(Number).sort((a, b) => a - b);
      const keep = Y;
      if (!ys.length) {
        DB = freshDB(); Y = ANO0; S = DB.years[Y]; snap = {};
        if (TXT.vazio) toast(TXT.vazio)
      } else {
        DB = { v: 2, cur: 0, years };
        Y = !first && years[keep] ? keep : (years[curY] ? curY : ys[ys.length - 1]); DB.cur = Y; S = DB.years[Y];
        snap = snapOf();
        /* células com conta a pagar e sem a marca gravada na planilha (dados de antes da marca explícita):
           o snap fica sem a marca, então o próximo salvamento grava a que está na tela */
        const comPago = new Set(d.valores.filter(r => r.pago !== '').map(r => r.ano + '|' + r.id_linha + '|' + (r.mes - 1)));
        Object.entries(snap).forEach(([y, o]) => Object.entries(o.Valores).forEach(([k, r]) => { if (r.pago !== '' && !comPago.has(y + '|' + k)) o.Valores[k] = { ...r, pago: '' } }))
      }
      lastLoad = Date.now()
    }
    async function boot() {
      setSt(TXT.carregando);
      try { await loadServer(true) } catch (e) { setSt(TXT.erroLer + errTxt(e)); toast(TXT.naoLeu); return }
      migrate(); curM = curMonth(); ui.focus = innerWidth < 760 ? curM : 'all'; ui.cm = lastTx(); ui.cardOpen = false;
      render(); save(); rendAgendar();
      if (tourVisto()) tourMarcar(); else tourStart()
    }
    async function refresh(manual) {
      if (manual) toast('Atualizando…');
      clearTimeout(timer); await (q = q.then(doSync));
      if (dirty) { toast('Há alterações sem salvar. Tente de novo em instantes.'); return }
      try { await loadServer(false) } catch (e) { toast('Erro ao atualizar: ' + errTxt(e)); return }
      migrate(); curM = curMonth(); ui.cm = lastTx(); ui.cardOpen = false; ui.tc = null; render(); setSt('Atualizado às ' + stamp());
      if (manual) toast('Dados atualizados')
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !dirty && lastLoad && Date.now() - lastLoad > 120000) refresh(false) });

;
/* ===== frontend/js/features/categorias ===== */

    function applyCats(list) {
      if (!list || !list.length) return;
      const on = list.filter(c => c.ativo && !/^#[0-9a-f]{3,8}$/i.test(c.nome));
      CATS = on.filter(c => c.grupo === 'cartao').map(c => c.nome);
      const linha = on.filter(c => c.grupo === 'linha').map(c => c.nome);
      EXTRA = [...linha, ...on.filter(c => c.grupo === 'sistema').map(c => c.nome)];
      ALLCATS = [...CATS, ...linha];
      CCOL = {}; list.forEach(c => CCOL[c.nome] = corHex(c.cor)); if (!CCOL.Outros) CCOL.Outros = '#7B8794';
      /* cartão genérico sem detalhe: só aparece no Resumo, não precisa existir na aba Categorias */
      if (CAT_CARTAO_GEN && !CCOL[CAT_CARTAO_GEN]) CCOL[CAT_CARTAO_GEN] = '#6B7A99';
      buildCatn()
    }
    function mergeCats() {
      const seen = new Set(), ovs = {};
      const drop = (a, o) => { const i = a.indexOf(o); if (i >= 0) a.splice(i, 1) };
      const repl = (a, o, n) => { const i = a.indexOf(o); if (i >= 0) a[i] = n };
      Object.values(DB.years).forEach(y => {
        (y.catsX || []).forEach(c => {
          if (seen.has(c.n)) return; seen.add(c.n);
          if (!CATS.includes(c.n)) CATS.push(c.n); if (!ALLCATS.includes(c.n)) ALLCATS.push(c.n); CCOL[c.n] = c.c
        });
        Object.entries(y.catOv || {}).forEach(([k, o]) => { if (!ovs[k]) ovs[k] = o })
      });
      Object.entries(ovs).forEach(([k, o]) => {
        if (o.del) { [CATS, ALLCATS, EXTRA].forEach(a => drop(a, k)); return }
        const nn = o.n || k;
        if (nn !== k) [CATS, ALLCATS, EXTRA].forEach(a => repl(a, k, nn));
        CCOL[nn] = o.c || CCOL[k] || CCOL[nn] || CCOL.Outros
      });
      try { buildCatn() } catch (e) { }
    }
    function eachYear(f) { DB.years[Y] = S; Object.values(DB.years).forEach(y => { y.rowcat = Object.assign({}, ROWCAT, y.rowcat || {}); f(y) }) }
    function refreshCatModal() { $('#catBody').innerHTML = catModalHTML() }
    function addCat() {
      const n = ($('#catN').value || '').trim(), c = $('#catC').value;
      if (!n) { toast('Informe o nome da categoria'); return }
      if ([...ALLCATS, ...EXTRA].some(x => norm(x) === norm(n))) { toast('Essa categoria já existe'); return }
      eachYear(y => { if (y.catOv && y.catOv[n] && y.catOv[n].del) delete y.catOv[n] });
      (S.catsX = S.catsX || []).push({ n, c }); mergeCats(); save(); render(); refreshCatModal(); toast('Categoria “' + n + '” criada')
    }
    function setCat(o, n, c) {
      eachYear(y => {
        if (n !== o) {
          (y.tx || []).forEach(t => { if (t.c === o) t.c = n });
          (y.outx || []).forEach(t => { if (t.c === o) t.c = n });
          Object.keys(y.rowcat).forEach(k => { if (y.rowcat[k] === o) y.rowcat[k] = n });
          if (y.orc && o in y.orc) { y.orc[n] = y.orc[o]; delete y.orc[o] }   /* o teto acompanha o nome */
        }
        const x = (y.catsX || []).find(z => z.n === o);
        if (x) { x.n = n; x.c = c }
        else { y.catOv = y.catOv || {}; const k = Object.keys(y.catOv).find(k => y.catOv[k].n === o) || o; y.catOv[k] = { n, c, del: false } }
      });
      [CATS, ALLCATS, EXTRA].forEach(a => { const i = a.indexOf(o); if (i >= 0) a[i] = n });
      if (n !== o) delete CCOL[o]; CCOL[n] = c;
      buildCatn(); save(); render(); refreshCatModal()
    }
    function delCat(n) {
      if (n === 'Outros') return;
      confirmarSe('Excluir a categoria “' + n + '”? Os lançamentos dela passam para “Outros”.', () => {
        eachYear(y => {
          (y.tx || []).forEach(t => { if (t.c === n) t.c = 'Outros' });
          (y.outx || []).forEach(t => { if (t.c === n) t.c = 'Outros' });
          Object.keys(y.rowcat).forEach(k => { if (y.rowcat[k] === n) y.rowcat[k] = 'Outros' });
          if (y.orc) delete y.orc[n];
          const i = (y.catsX || []).findIndex(z => z.n === n);
          if (i >= 0) y.catsX.splice(i, 1);
          else { y.catOv = y.catOv || {}; const k = Object.keys(y.catOv).find(k => y.catOv[k].n === n) || n; y.catOv[k] = { n: k, c: '', del: true } }
        });
        [CATS, ALLCATS, EXTRA].forEach(a => { const i = a.indexOf(n); if (i >= 0) a.splice(i, 1) });
        delete CCOL[n]; buildCatn(); save(); render(); refreshCatModal(); toast('Categoria “' + n + '” excluída')
      })
    }
    function catModalHTML() {
      const p = ui.catPane || '1', rows = SAI.filter(i => i !== 'itau'), col = c => CCOL[c] || CCOL.Outros;
      const tabs = `<div class="tabs2" role="tablist"><button role="tab" data-act="catpane" data-p="1" aria-selected="${p === '1'}">Categorias</button><button role="tab" data-act="catpane" data-p="2" aria-selected="${p === '2'}">Gastos fixos</button></div>`;
      const teto = c => `<input type="text" class="orc-in" data-orc="${esc(c)}" value="${S.orc && S.orc[c] > 0 ? nf.format(S.orc[c]) : ''}" placeholder="Teto/mês" inputmode="decimal" autocomplete="off" aria-label="Teto por mês de ${esc(c)}" title="Orçamento: quanto pode gastar por mês nesta categoria (vazio = sem teto)">`;
      const cats = `<section class="pane" id="paneCats"><header><h4>Categorias <span>${ALLCATS.length}</span></h4><p>O teto por mês alimenta o painel Orçamento do Resumo.</p></header>
<div class="newcat"><input type="color" class="sw-in" id="catC" value="#4F8FD0" aria-label="Cor da nova categoria"><input type="text" id="catN" maxlength="40" placeholder="Nova categoria" autocomplete="off" aria-label="Nome da nova categoria"><button class="btn primary sm" data-act="catOk"><svg class="i" aria-hidden="true"><use href="#i-plus" /></svg>Criar</button></div>
<div class="plist">${ALLCATS.map(c => `<div class="item cat"><input type="color" class="sw-in" data-cc="${esc(c)}" value="${esc(col(c))}" aria-label="Cor de ${esc(c)}"><input type="text" data-cn="${esc(c)}" value="${esc(c)}" maxlength="40" aria-label="Nome da categoria"${c === 'Outros' ? ' readonly title="Categoria padrão: só a cor pode mudar"' : ''}>${teto(c)}${c === 'Outros' ? '<span></span>' : `<button class="x" data-act="catdel" data-c="${esc(c)}" aria-label="Excluir ${esc(c)}"><svg class="i" aria-hidden="true"><use href="#i-trash" /></svg></button>`}</div>`).join('')}</div></section>`;
      const fixos = `<section class="pane" id="paneRows"><header><h4>Gastos fixos <span>${rows.length + 1}</span></h4></header>
<div class="plist">${rows.map(i => `<div class="item"><span class="dotc" style="background:${esc(col(S.rowcat[i]))}"></span><span class="nm">${esc(DEF[i].l)}</span><label class="chk" title="Linha de cartão de crédito: expansível para anexar a fatura em PDF"><input type="checkbox" data-card="${esc(i)}"${isCardRow(i) ? " checked" : ""}> Cartão</label><select data-rc="${esc(i)}" aria-label="Categoria de ${esc(DEF[i].l)}">${[...ALLCATS, ...(CAT_CARTAO2 ? [CAT_CARTAO2] : [])].map(c => `<option${c === S.rowcat[i] ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>`).join('')}<div class="item"><span class="dotc" style="background:var(--line2)"></span><span class="nm">${esc(DEF.itau.l)}</span><label class="chk" title="${esc(TXT.cartaoFixo)}"><input type="checkbox" checked disabled> Cartão</label><span class="hint2">usa a categoria de cada lançamento</span></div></div></section>`;
      return tabs + `<div class="panes" data-pane="${p}">` + cats + fixos + '</div>'
    }
    document.addEventListener('change', e => {
      const i = e.target;
      if (i.dataset.cn !== undefined) {
        const o = i.dataset.cn, n = i.value.trim();
        if (n === o) return;
        if (!n) { i.value = o; toast('O nome não pode ficar vazio'); return }
        if ([...ALLCATS, ...EXTRA].some(x => x !== o && norm(x) === norm(n))) { i.value = o; toast('Essa categoria já existe'); return }
        setCat(o, n, CCOL[o] || '#7B8794')
      } else if (i.dataset.card !== undefined) {
        const id = i.dataset.card, nTx = S.tx.filter(t => cardTx(t, id)).length;
        if (i.checked) { if (!S.cards.includes(id)) S.cards.push(id) }
        else {
          const tirar = () => { S.cards = S.cards.filter(x => x !== id); if (ui.cardId === id) ui.cardOpen = false };
          if (nTx) { confirmarSe('Esta linha tem ' + nTx + ' lançamentos de fatura. Eles ficam guardados, mas deixam de compor o valor da linha. Continuar?', () => { tirar(); save(); render(); refreshCatModal() }, () => { i.checked = true }); return }
          tirar()
        }
        save(); render(); refreshCatModal()
      } else if (i.dataset.cc !== undefined) { setCat(i.dataset.cc, i.dataset.cc, i.value) }
      else if (i.dataset.orc !== undefined) {
        const c = i.dataset.orc, t = i.value.trim(), v = t === '' ? null : parseBR(t);
        if (t !== '' && !(v > 0)) { toast('Teto inválido: use um valor maior que zero'); i.value = S.orc[c] > 0 ? nf.format(S.orc[c]) : ''; return }
        orcSet(c, v); i.value = v ? nf.format(S.orc[c]) : ''; render()
      }
    });


;
/* ===== frontend/js/core/calculos ===== */

    function val(id, m) {
      const d = DEF[id]; if (isDel(id)) return null;
      if (d.k === 'in') return isCardRow(id) ? cardVal(id, m) : id === 'outs' ? outsVal(m) : id === 'oute' ? outeVal(m) : ev(S.vals[id][m], id + '|' + m);
      if (d.k === 'sum') return sumN(d.of.map(x => val(x, m)));
      switch (id) {
        case 'btc': return val('bsal', m);
        case 'brend': { const i = val('binv', m), s = val('bsal', m); return i && s != null ? s / i - 1 : null }
        case 'saldo': { const a = val('totE', m), b = val('totS', m); return a == null && b == null ? null : r2((a || 0) - (b || 0)) }
        case 'pago': { const v = SAI.filter(i => S.paid[i][m]).map(i => val(i, m)); return sumN(v) || (val('totS', m) != null ? 0 : null) }
        case 'aberto': { const a = val('totS', m); return a == null ? null : r2(a - (val('pago', m) || 0)) }
      }
      return null
    }
    function aggVal(id, mode) {
      const a = []; for (let m = 0; m < 12; m++) { const v = val(id, m); if (v != null) a.push(v) }
      if (!a.length) return null; const s = a.reduce((x, y) => x + y, 0);
      return mode === 'S' ? r2(s) : mode === 'A' ? r2(s / a.length) : mode === 'P' ? r2(s / a.length * 12) : a[a.length - 1]
    }
    /* Ano anterior no mesmo período: soma só os meses que já têm valor no ano atual */
    function prevVal(id) {
      const prev = DB.years[Y - 1]; if (!prev || isDel(id)) return null;
      const ms = []; for (let m = 0; m < 12; m++) if (val(id, m) != null) ms.push(m);
      if (!ms.length) return null;
      const cur = S; let t = 0, n = 0;
      try { S = prev; ms.forEach(m => { const v = val(id, m); if (v != null) { t += v; n++ } }) } catch (e) { n = 0 } finally { S = cur }
      return n ? r2(t) : null
    }
    /* Mesmo mês (o mês atual selecionado) no ano anterior */
    function prevMonthVal(id) {
      const prev = DB.years[Y - 1]; if (!prev || isDel(id)) return null;
      const cur = S; let v = null;
      try { S = prev; v = val(id, curM) } catch (e) { v = null } finally { S = cur }
      return v
    }
    /* variação no ano: último menos primeiro valor preenchido (precisa de dois) */
    function varAno(id) {
      const a = []; for (let m = 0; m < 12; m++) { const v = val(id, m); if (v != null) a.push(v) }
      if (a.length < 2) return null; const d = a[a.length - 1] - a[0];
      return DEF[id].pct ? d : r2(d)
    }
    const cellVal = (id, k) => /^\d+$/.test(k) ? val(id, +k) : RENDK[k] ? RENDK[k].f(id) : k === 'V' ? varAno(id) : k === 'PY' ? prevVal(id) : k === 'PM' ? prevMonthVal(id) : aggVal(id, k);
    const fmtK = (id, k, v) => (RENDK[k] ? RENDK[k].pct : DEF[id].pct) ? fmtP(v) : fmtN(v);
    const txt = (id, k) => fmtK(id, k, cellVal(id, k));
    function updateCalcs() {
      $$('td[data-cm]').forEach(td => {
        const k = td.dataset.cm + '|' + td.dataset.m;
        td.classList.toggle('hascm', temCm(k)); td.classList.toggle('unc', !!(S.unc || {})[k] && val(td.dataset.cm, +td.dataset.m) != null)
      });
      $$('td[data-pay]').forEach(td => {
        const id = td.dataset.pay, m = +td.dataset.m || +td.querySelector('.pay').dataset.m, v = val(id, m), pd = S.paid[id][m];
        td.classList.toggle('paid', v != null && !!pd); td.classList.toggle('unpaid', v != null && !pd); td.querySelector('.pay').setAttribute('aria-pressed', v != null && !!pd)
      });
      $$('[data-calc]').forEach(el => {
        const id = el.dataset.calc, v = cellVal(id, el.dataset.k);
        el.textContent = fmtK(id, el.dataset.k, v); el.classList.toggle('neg', v != null && v < 0)
      });
      /* fórmulas que citam outras células acompanham (cascata); a célula em edição fica como está */
      $$('table.grid input.cell').forEach(i => { const raw = (S.vals[i.dataset.id] || [])[+i.dataset.m]; if (i !== document.activeElement && fxTemRef(raw)) i.value = rawDisplay(raw, i.dataset.id + '|' + i.dataset.m) });
      invLegAtualizar(); if (typeof selRefresh === 'function') selRefresh()
    }


;
/* ===== frontend/js/core/rendimento ===== */

    /* ---------- rendimento das reservas: estimado na exibição, sem gatilho diário e sem gravar nada por dia ---------- */
    /* tipos de fábrica; S.invT guarda só o que foi criado ou alterado. Taxa em fração (0,5% = .005) */
    const INV_PRE = {
      poup: { n: 'Poupança', c: '#2FA98C', t: .005, p: 'm' },
      cdb: { n: 'CDB', c: '#E58A5A', t: null, p: 'a' },
      tes: { n: 'Tesouro Direto', c: '#5B8DEF', t: null, p: 'a' },
      bitcoin: { n: 'Bitcoin', c: '#E5A823', t: null, p: 'a' }
    };
    const INV_PER = { d: 'ao dia', m: 'ao mês', a: 'ao ano' }, INV_DIAS = { d: 1, m: 365 / 12, a: 365 };
    /* catálogo: fábrica, depois os outros anos, e o ano aberto por último (ele vence) */
    function invTipos() {
      const o = {}; Object.keys(INV_PRE).forEach(k => o[k] = { ...INV_PRE[k] });
      const anos = Object.keys(DB.years).map(Number).filter(y => y !== Y).sort((a, b) => a - b).map(y => DB.years[y]);
      [...anos, S].forEach(s => Object.entries((s && s.invT) || {}).forEach(([k, v]) => { o[k] = { ...(o[k] || {}), ...v } }));
      Object.keys(o).forEach(k => { if (o[k].del) delete o[k] });
      return o
    }
    /* a linha de Bitcoin já nasce com o tipo Bitcoin, sem gravar nada */
    const invCfg = id => (S.inv && S.inv[id]) || (id === 'btc' ? { tipo: 'bitcoin' } : {});
    const invTipo = id => { const k = invCfg(id).tipo; return k ? invTipos()[k] || null : null };
    const invCor = id => { const t = invTipo(id); return t ? t.c : null };
    /* cor da linha: um tipo sozinho fica com a cor dele; vários do mesmo tipo ganham tons (claro → escuro)
       na ordem da tabela, para a cor de cada reserva não mudar de um mês para o outro */
    function hex2hsl(h) {
      const n = parseInt(String(h).replace('#', '').replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3'), 16);
      const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
      if (!d) return [0, 0, l * 100];
      const s = d / (1 - Math.abs(2 * l - 1)), hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return [(hh * 60 + 360) % 360, s * 100, l * 100]
    }
    function hsl2hex(h, s, l) {
      s /= 100; l /= 100; const a = s * Math.min(l, 1 - l), f = k => { const t = (k + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(t - 3, 9 - t, 1)))) };
      return '#' + [f(0), f(8), f(4)].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase()
    }
    function tons(base, n) {
      if (n < 2 || !/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(base)) return Array(n).fill(base);
      const [h, s, l] = hex2hsl(base), p = Math.min(14, 44 / (n - 1)), meio = (n - 1) / 2;
      /* desloca o bloco inteiro se passar dos limites (legível no fundo escuro) */
      let ls = [...Array(n).keys()].map(i => l + (meio - i) * p);
      const lo = 28 - Math.min(...ls), hi = 82 - Math.max(...ls); if (lo > 0) ls = ls.map(x => x + lo); else if (hi < 0) ls = ls.map(x => x + hi);
      return ls.map(x => hsl2hex(h, x > l ? s * (1 - (x - l) / 200) : s, x))
    }
    function resCores() {
      const tps = invTipos(), g = {}, o = {};
      RES.forEach(id => { if (DEF[id] && DEF[id].k === 'sum') return; const k = invCfg(id).tipo; if (k && tps[k]) (g[k] = g[k] || []).push(id) });
      Object.entries(g).forEach(([k, ids]) => tons(tps[k].c, ids.length).forEach((c, i) => o[ids[i]] = c));
      return o
    }
    const resCor = id => resCores()[id] || null;
    /* a taxa própria da linha vale sobre a do tipo */
    function invTaxa(id) {
      const c = invCfg(id), t = invTipo(id);
      if (c.t != null) return { t: c.t, p: c.p || 'm' };
      return t && t.t != null ? { t: t.t, p: t.p || 'a' } : null
    }
    const taxaDia = x => Math.pow(1 + x.t, 1 / INV_DIAS[x.p]) - 1;
    const isoHoje = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    /* último saldo preenchido antes do mês m; em janeiro (ou sem saldo no ano) procura no ano anterior */
    function saldoAnt(id, m) {
      for (let k = m - 1; k >= 0; k--) { const v = val(id, k); if (v != null) return v }
      const prev = DB.years[Y - 1]; if (!prev) return null;
      const cur = S; let v = null;
      try { S = prev; for (let k = 11; k >= 0 && v == null; k--) v = val(id, k) } catch (e) { v = null } finally { S = cur }
      return v
    }
    /* dias do mês m que já renderam até "ate", sem contar os dias até "de" (data de um ajuste manual) */
    function diasRend(m, ate, de) {
      const tot = new Date(Y, m + 1, 0).getDate(), ay = ate.getFullYear(), am = ate.getMonth();
      const fim = Y < ay || (Y === ay && m < am) ? tot : Y === ay && m === am ? ate.getDate() : 0;
      if (!de) return fim;
      const [dy, dm, dd] = de.split('-').map(Number), ini = dy > Y || (dy === Y && dm - 1 > m) ? tot : dy === Y && dm - 1 === m ? dd : 0;
      return Math.max(0, fim - ini)
    }
    function rendTaxa(id, x, ate, de) {
      const td = taxaDia(x); let t = 0;
      for (let m = 0; m < 12; m++) { const b = saldoAnt(id, m), n = diasRend(m, ate, de); if (b > 0 && n > 0) t += b * (Math.pow(1 + td, n) - 1) }
      return t
    }
    /* Bitcoin tem o resultado real: saldo menos investido */
    function rendBtc() {
      const u = id => { let v = null; for (let m = 0; m < 12; m++) { const x = val(id, m); if (x != null) v = x } return v };
      if (isDel('binv') || isDel('bsal')) return null;
      const i = u('binv'), s = u('bsal'); return i == null || s == null ? null : r2(s - i)
    }
    /* rendimento da linha até a data: a taxa soma sobre o ajuste manual, se houver */
    function rendAte(id, ate) {
      const d = DEF[id], x = invTaxa(id), aj = invCfg(id).aj;
      if (d && d.k === 'sum') return sumN(RES.map(r => rendAte(r, ate)));
      if (aj) return r2(aj.v + (x ? rendTaxa(id, x, ate, aj.d) : 0));
      if (x) return aggVal(id, 'L') == null && saldoAnt(id, 0) == null ? null : r2(rendTaxa(id, x, ate));
      return id === 'btc' ? rendBtc() : null
    }
    const rendVal = id => rendAte(id, new Date());
    const rendPct = id => { const r = rendVal(id), a = aggVal(id, 'L'); return r == null || !a ? null : r / a };
    /* quanto a linha rende hoje: o saldo que está valendo × taxa do dia (só faz sentido no ano corrente) */
    function rendDia(id) {
      if (DEF[id] && DEF[id].k === 'sum') return sumN(RES.map(rendDia));
      const h = new Date(), x = invTaxa(id); if (!x || h.getFullYear() !== Y) return null;
      const b = saldoAnt(id, h.getMonth()); return b > 0 ? r2(b * taxaDia(x)) : null
    }
    const taxaAno = x => Math.pow(1 + taxaDia(x), 365) - 1;
    /* taxa ao ano; no Total, a média ponderada pelos saldos das linhas com taxa */
    function rendTaxaAno(id) {
      if (DEF[id] && DEF[id].k === 'sum') {
        let p = 0, s = 0; RES.forEach(r => { const x = invTaxa(r), a = aggVal(r, 'L'); if (x && a > 0) { p += taxaAno(x) * a; s += a } });
        return s ? p / s : null
      }
      const x = invTaxa(id); return x ? taxaAno(x) : null
    }
    const rendProj = id => rendAte(id, new Date(Y, 11, 31));
    /* colunas que abrem ao clicar em Rendimento; R é a coluna principal */
    const RENDX = [
      { k: 'RP', l: '% do guardado', t: 'Quanto o rendimento representa do valor guardado (Atual)', pct: 1, f: rendPct },
      { k: 'RD', l: 'Rende por dia', t: 'Quanto o saldo que está valendo rende por dia', f: rendDia },
      { k: 'RT', l: 'Taxa ao ano', t: 'Taxa equivalente ao ano', pct: 1, f: rendTaxaAno },
      { k: 'RF', l: 'Até dezembro', t: 'Rendimento projetado até 31/12, mantendo o saldo atual', f: rendProj }
    ];
    const RENDK = { R: { f: rendVal } }; RENDX.forEach(c => RENDK[c.k] = c);

    function invLegAtualizar() { const leg = $('#invLeg'); if (leg) leg.innerHTML = invLegenda() }
    /* legenda: quanto cada tipo em uso rendeu */
    function invLegenda() {
      const tps = invTipos(), soma = {};
      RES.forEach(id => { const k = invCfg(id).tipo; if (k && tps[k]) { const r = rendVal(id); soma[k] = r == null ? (soma[k] ?? null) : r2((soma[k] || 0) + r) } });
      return Object.keys(soma).map(k => `<span style="--c:${esc(tps[k].c)}"><i></i>${esc(tps[k].n)}<b>${soma[k] == null ? '–' : fmtR(soma[k])}</b></span>`).join('')
    }
    /* o dia pode virar com o app aberto: recalcula à meia-noite e ao voltar para a janela */
    let rendT;
    function rendAgendar() {
      clearTimeout(rendT); const h = new Date();
      rendT = setTimeout(() => { virarDia(); rendAgendar() }, new Date(h.getFullYear(), h.getMonth(), h.getDate() + 1, 0, 0, 5) - h)
    }
    /* o mês corrente, o padrão de pago e o mês em foco acompanham a data; no mesmo mês basta recalcular */
    function virarDia(h = new Date()) {
      const mudou = h.getFullYear() !== now.getFullYear() || h.getMonth() !== now.getMonth();
      now = h; curY = h.getFullYear();
      if (!mudou) { updateCalcs(); return }
      const ant = curM; curM = curMonth(); if (ui.focus === ant) ui.focus = curM; render()
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) virarDia() });

;
/* ===== frontend/js/features/tabelas ===== */

    /* ---------- tabelas ---------- */
    function rawDisplay(raw, key) { const v = ev(raw, key); return v == null ? '' : nf.format(v) }
    const AGGX = [
      { k: 'A', l: 'Média', t: 'Média dos meses preenchidos' },
      { k: 'PY', l: 'Total ano ant.', t: 'Total do ano anterior, somando só os mesmos meses já preenchidos neste ano' },
      { k: 'PM', l: () => `${AB[curM]} ano ant.`, t: 'Valor do mês atual no ano anterior, para comparar com o mês atual deste ano' },
      { k: 'P', l: 'Projeção', t: 'Projeção do ano: média × 12 meses' }
    ];
    /* tabelas de saldo: somar meses ou projetar × 12 não faz sentido, então as colunas extras são estas */
    const STOCKX = [AGGX[0], AGGX[2], { k: 'V', l: 'Var. no ano', t: 'Diferença entre o último e o primeiro valor preenchido no ano' }];
    const xHead = c => `<th class="agg x" title="${c.t}">${typeof c.l === 'function' ? c.l() : c.l}</th>`;
    /* largura da coluna Tipo por tabela, só neste aparelho (como o tema) */
    const LBLW_MIN = 110, LBLW_MAX = 480;
    function lblwLer() { try { const j = JSON.parse(localStorage.getItem('cf-lblw')); return j && typeof j === 'object' ? j : {} } catch (e) { return {} } }
    function lblwGravar(t, px) { const j = lblwLer(); if (px == null) delete j[t]; else j[t] = px; try { localStorage.setItem('cf-lblw', JSON.stringify(j)) } catch (e) { } }
    const lblwLimite = px => Math.round(Math.max(LBLW_MIN, Math.min(LBLW_MAX, px)));
    function lblwStyle(t) { const px = +lblwLer()[t]; return px > 0 ? ` style="--lblw:${lblwLimite(px)}px"` : '' }
    function tableHTML(keys) {
      keys = [].concat(keys); const multi = keys.length > 1, t0 = T[keys[0]], stock = !!t0.stock, isRes = keys[0] === 'res';
      let h = `<section class="blk ${multi ? 'mes' : keys[0]}${stock ? ' inv' : ''}"${stock && S.mods[keys[0]] && S.mods[keys[0]].color ? ` style="--inv:${esc(S.mods[keys[0]].color)}"` : ''}>${multi ? `<div class="pleg"><span><i class="a"></i>Em aberto</span><span><i class="b"></i>Pago</span><span title="Com a célula em edição: Ctrl+Espaço no teclado ou o botão ! no celular"><i class="c"></i>Não confirmado <span class="kb">(Ctrl+Espaço)</span><span class="kbt">(botão ! na célula)</span></span></div>` : `<h2>${esc(t0.title)}</h2>`}<div class="wrap${multi ? ' tall' + (ui.aggX ? ' xo' : '') : ui.stockX[keys[0]] ? ' xo' : ''}"><table class="grid" data-t="${keys.join('-')}"${lblwStyle(keys.join('-'))}><thead><tr><th class="lbl">Tipo<span class="lblrz" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Largura da coluna Tipo (setas ajustam)" title="Arraste para ajustar a largura · duplo clique restaura"></span></th>`;
      for (let m = 0; m < 12; m++)h += `<th data-m="${m}" title="${MES[m]}">${AB[m]}</th>`;
      const xoA = !!ui.stockX[keys[0]];
      h += stock ? `<th class="agg"><button type="button" class="rdh" aria-expanded="${xoA}" title="Último valor preenchido · clique para ver mais">Atual</button></th>` : `<th class="agg" title="Total do ano · clique para ver mais">Total</th>${AGGX.map(xHead).join('')}`;
      if (isRes) h += `<th class="agg rd"><button type="button" class="rdh" aria-expanded="${xoA}" title="Rendimento estimado no período · clique para ver mais">Rendimento</button></th>${RENDX.map(xHead).join('')}`;
      if (stock) h += STOCKX.map(xHead).join('');
      h += `</tr></thead><tbody>`;
      for (const key of keys) {
        const t = T[key]; let pastTot = false;
        if (multi) h += `<tr class="sec s-${key}"><th class="lbl">${esc(t.title)}</th><td colspan="17"></td></tr>`;
        for (const d of t.rows) {
          const isCard = key === 'sai' && isCardRow(d.id), isOut = d.id === 'outs', isOutE = d.id === 'oute', payable = key === 'sai' && SAI.includes(d.id);
          if ((multi && (d.id === 'totE' || d.id === 'totS')) || (stock && d.k === 'sum')) h += addLineRows(key);
          if (d.id === 'totE' || d.id === 'totS') pastTot = true;
          const mov = multi ? d.k === 'in' && !pastTot : d.k !== 'sum', invL = isRes && d.k !== 'sum', cor = invL ? resCor(d.id) : null;
          h += `<tr class="${d.cls || ''} s-${key}${cor ? ' invc' : ''}"${mov ? ` data-row="${esc(d.id)}" data-g="${key}"` : ''}${cor ? ` style="--c:${esc(cor)}"` : ''}><th scope="row" class="lbl">`;
          {
            const inp = `<textarea class="lblin" rows="1" data-ln="${esc(d.id)}" maxlength="60" aria-label="Nome da linha" title="${esc(d.l)} · clique para renomear">${esc(d.l)}</textarea>`,
              del = canDel(d) ? `<button class="x" data-act="${d.custom ? 'delln' : 'delrow'}" data-id="${esc(d.id)}" aria-label="Excluir linha ${esc(d.l)}" title="Excluir linha">×</button>` : '';
            const xp = isCard ? { a: 'togglecard', o: ui.cardOpen && ui.cardId === d.id, t: 'lançamentos', d: 'Ver tudo que foi gasto no cartão, por categoria' } : isOut ? { a: 'toggleouts', o: ui.outsOpen, t: 'detalhar', d: 'Detalhar os gastos que compõem Outros' } : isOutE ? { a: 'toggleoute', o: ui.outeOpen, t: 'detalhar', d: 'Detalhar as entradas que compõem Outros' } : null;
            const grip = mov ? `<span class="grip" tabindex="0" role="button" data-grip="${esc(d.id)}" aria-label="Mover linha ${esc(d.l)} (arraste, ou Alt + setas)" title="Arraste para mover · Alt+↑/↓"><svg width="10" height="14" viewBox="0 0 10 14" aria-hidden="true" fill="currentColor"><circle cx="2.5" cy="2.5" r="1.4"/><circle cx="7.5" cy="2.5" r="1.4"/><circle cx="2.5" cy="7" r="1.4"/><circle cx="7.5" cy="7" r="1.4"/><circle cx="2.5" cy="11.5" r="1.4"/><circle cx="7.5" cy="11.5" r="1.4"/></svg></span>` : '';
            h += xp ? `<div class="lblwrap">${grip}<button class="exp" data-act="${xp.a}" data-id="${esc(d.id)}" aria-expanded="${!!xp.o}" aria-label="${xp.d}" title="${xp.d}"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>${inp}<button class="exp tagb" data-act="${xp.a}" data-id="${esc(d.id)}" aria-expanded="${!!xp.o}" title="${xp.d}"><span class="tag">${xp.t}</span></button>${del}</div>` : `<div class="lblwrap">${grip}${inp}${invL ? invSelo(d) : ''}${del}</div>`
          }
          h += `</th>`;
          for (let m = 0; m < 12; m++) {
            const pb = payable ? `<button class="pay" data-act="pay" data-id="${esc(d.id)}" data-m="${m}" aria-pressed="false" aria-label="Pago: ${esc(d.l)} em ${MES[m]}" title="Marcar como pago / em aberto"></button>` : '';
            const tdA = payable ? ` class="pc" data-pay="${esc(d.id)}"` : '';
            const cmA = d.k === 'in' ? ` data-cm="${esc(d.id)}"` : '';
            const cb = d.k === 'in' ? `<button class="cmb" data-act="cmadd" data-id="${esc(d.id)}" data-m="${m}" aria-label="Adicionar comentário em ${esc(d.l)}, ${MES[m]}" title="Adicionar comentário"><svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><path d="M1.5 1.5h9v6h-5l-3 2.5v-2.5h-1z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg></button>` : '';
            if (d.k === 'in') {
              /* "Outros" nunca é digitado na célula: ela só abre e fecha o detalhamento do mês */
              if ((isCard && hasTx(m, d.id)) || isOut || isOutE) {
                const aberto = isOut ? ui.outsOpen && ui.om === m : isOutE ? ui.outeOpen && ui.oem === m : null;
                h += `<td data-m="${m}"${payable ? tdA.replace('class="pc"', 'class="pc num"') : ' class="num"'}${cmA}>${pb}${cb}<button type="button" class="amt" data-act="${isCard ? 'card' : isOut ? 'outs' : 'oute'}" data-m="${m}"${isCard ? ' data-id="' + esc(d.id) + '"' : ` aria-expanded="${!!aberto}"`} data-calc="${esc(d.id)}" data-k="${m}" title="${isCard ? 'Ver lançamentos de' : aberto ? 'Fechar o detalhamento de' : 'Abrir o detalhamento de'} ${MES[m]} · ${esc(d.l)}">${txt(d.id, String(m))}</button></td>`;
              } else {
                const raw = S.vals[d.id][m]; const ex = typeof raw === 'string';
                h += `<td data-m="${m}"${tdA}${cmA}>${pb}${cb}<button type="button" class="ucb" data-act="unc" aria-label="Não confirmado: ${esc(d.l)} em ${MES[m]}" title="Marcar ou desmarcar como não confirmado">!</button><input class="cell${ex ? ' expr' : ''}" data-id="${esc(d.id)}" data-m="${m}" value="${esc(rawDisplay(raw, d.id + '|' + m))}" placeholder="–" inputmode="decimal" autocomplete="off" aria-label="${esc(d.l)} em ${MES[m]}"></td>`
              }
            } else h += `<td data-m="${m}" class="num calc" data-calc="${esc(d.id)}" data-k="${m}">${txt(d.id, String(m))}</td>`;
          }
          if (d.noagg) h += `<td class="agg"></td>${stock ? '' : AGGX.map(() => `<td class="agg x"></td>`).join('')}`;
          else if (t.stock) h += `<td class="num calc agg" data-calc="${esc(d.id)}" data-k="L">${txt(d.id, 'L')}</td>`;
          else h += `<td class="num calc agg" data-calc="${esc(d.id)}" data-k="S">${txt(d.id, 'S')}</td>${AGGX.map(c => `<td class="num calc agg x" data-calc="${esc(d.id)}" data-k="${c.k}">${txt(d.id, c.k)}</td>`).join('')}`;
          if (isRes) h += rendCells(d);
          if (stock) h += STOCKX.map(c => `<td class="num calc agg x" data-calc="${esc(d.id)}" data-k="${c.k}">${txt(d.id, c.k)}</td>`).join('');
          h += `</tr>`;
          if (isCard && ui.cardOpen && ui.cardId === d.id) h += `<tr class="cardpanel"><td colspan="18">${panelHTML(d.id)}</td></tr>`;
          if (isOut && ui.outsOpen) h += `<tr class="outpanel"><td colspan="18">${outPanelHTML()}</td></tr>`;
          if (isOutE && ui.outeOpen) h += `<tr class="outpanel"><td colspan="18">${outePanelHTML()}</td></tr>`;
        }
        /* tabela sem total (Bitcoin): a nova linha fica no fim */
        if (stock && !t.rows.some(r => r.k === 'sum')) h += addLineRows(key);
      }
      return h + `</tbody></table></div>${isRes ? `<div class="invleg" id="invLeg">${invLegenda()}</div>` : ''}${delBar(keys)}</section>`
    }

    /* grava a ordem das linhas de um grupo (ent/sai); ids = ordem final das linhas movíveis */
    function setOrder(k, ids) { S.ord[k] = ids; applyCustom(); save(); render() }
    function moveRow(id, dir) {
      const k = Object.keys(T).find(x => T[x].rows.some(r => r.id === id)), t = T[k], s = t.rows.findIndex(r => r.k === 'sum');
      const ids = (s < 0 ? t.rows : t.rows.slice(0, s)).map(r => r.id), i = ids.indexOf(id), j = i + dir;
      if (i < 0 || j < 0 || j >= ids.length) return false;
      [ids[i], ids[j]] = [ids[j], ids[i]]; setOrder(k, ids); return true
    }

    function delBar(keys) {
      const r = []; keys.forEach(k => ORIGR[k].forEach(d => { if (canDel(d) && isDel(d.id) && !SEM_RESTAURAR.includes(d.id)) r.push(d) }));
      return r.length ? `<div class="delbar"><span>Linhas excluídas:</span>${r.map(d => `<button class="btn sm" data-act="restrow" data-id="${esc(d.id)}" title="Restaurar a linha com os valores que ela tinha">↺ ${esc(d.l)}</button>`).join('')}</div>` : ''
    }
    function delRow(id) {
      const d = DEF[id]; if (!d || !canDel(d) || isDel(id)) return;
      S.del.push(id); hideComment(); applyCustom(); save(); render(); toast('Linha “' + d.l + '” excluída · dá para restaurar abaixo da tabela')
    }
    function restRow(id) { S.del = S.del.filter(x => x !== id); applyCustom(); save(); render(); toast('Linha “' + DEF[id].l + '” restaurada') }
    function addLineRows(k) {
      const sai = k === 'sai', open = ui.addln === k;
      if (k === 'res') {
        const b = `<tr class="addln s-res"><th class="lbl"><button class="btn sm" data-act="addln" data-k="res" aria-expanded="${open}">+ Nova linha</button></th><td colspan="18"></td></tr>`;
        return b + (open ? `<tr class="lnpanel"><td colspan="19"><div class="panel"><div class="lnf inv"><input id="ln-n" placeholder="Nome da reserva ou investimento" maxlength="60" aria-label="Nome da nova linha" autocomplete="off"><select id="ln-t" aria-label="Tipo de investimento (opcional)">${invTipoOpts('')}</select><input id="ln-tx" placeholder="Taxa % (opcional)" inputmode="decimal" autocomplete="off" aria-label="Taxa em porcentagem (opcional)"><select id="ln-p" aria-label="Período da taxa">${invPerOpts('m')}</select><button class="btn primary" data-act="addlnok" data-k="res">Adicionar linha</button><button class="btn" data-act="addln" data-k="res">Cancelar</button></div><p class="lnp">Tipo e taxa são opcionais e dá para mudar depois no selo da linha. Sem taxa própria, vale a taxa do tipo.</p></div></td></tr>` : '')
      }
      if (T[k].stock) {
        const b = `<tr class="addln s-${k}"><th class="lbl"><button class="btn sm" data-act="addln" data-k="${k}" aria-expanded="${open}">+ Nova linha</button></th><td colspan="16"></td></tr>`;
        return b + (open ? `<tr class="lnpanel"><td colspan="17"><div class="panel"><div class="lnf ent"><input id="ln-n" placeholder="Nome da nova linha" maxlength="60" aria-label="Nome da nova linha" autocomplete="off"><button class="btn primary" data-act="addlnok" data-k="${k}">Adicionar linha</button><button class="btn" data-act="addln" data-k="${k}">Cancelar</button></div><p class="lnp">${T[k].rows.some(r => r.k === 'sum') ? 'A linha entra no total da tabela.' : 'A linha fica só nesta tabela: o Rendimento (%) e o saldo nas reservas continuam vindo de Investido e Saldo atual.'} Para renomear ou excluir, use o nome na própria linha.</p></div></td></tr>` : '')
      }
      let h = `<tr class="addln s-${k}"><th class="lbl"><button class="btn sm" data-act="addln" data-k="${k}" aria-expanded="${open}">+ Nova linha</button></th><td colspan="17"></td></tr>`;
      if (open) h += `<tr class="lnpanel"><td colspan="18"><div class="panel"><div class="lnf${sai ? '' : ' ent'}"><input id="ln-n" placeholder="${sai ? 'Nome do novo gasto' : 'Nome da nova entrada'}" maxlength="60" aria-label="Nome da nova linha" autocomplete="off">${sai ? `<select id="ln-c" aria-label="Categoria no Resumo" title="Linha de cartão de crédito: a categoria vem de cada lançamento da fatura">${ALLCATS.map(c => `<option value="${esc(c)}"${c === 'Outros' ? ' selected' : ''}>${esc(catLbl(c))}</option>`).join('')}</select>` : ''}${sai ? `<label class="chk" title="A linha fica expansível para anexar os lançamentos da fatura em PDF"><input type="checkbox" id="ln-card"> Cartão de crédito</label>` : ''}<button class="btn primary" data-act="addlnok" data-k="${k}">Adicionar linha</button><button class="btn" data-act="addln" data-k="${k}">Cancelar</button></div><p class="lnp">${sai ? 'A linha entra no total de saídas e na categoria escolhida do Resumo (dá para trocar depois em “Como cada gasto é classificado”).' : 'A linha entra no total de entradas.'} Para renomear ou excluir, use o nome na própria linha.</p></div></td></tr>`;
      return h
    }
    function addLine(k) {
      const n = ($('#ln-n')?.value || '').trim(); if (!n) { toast('Informe o nome da linha'); $('#ln-n')?.focus(); return }
      const id = 'c' + Date.now().toString(36);
      S.custom.push({ id, k, l: n }); S.vals[id] = Array(12).fill(null);
      if (k === 'sai') { S.paid[id] = Array.from({ length: 12 }, (_, m) => paidDef(m)); const card = !!$('#ln-card')?.checked; S.rowcat[id] = card ? 'Outros' : ($('#ln-c')?.value || 'Outros'); if (card) S.cards.push(id) }
      if (k === 'res') { const tipo = $('#ln-t')?.value || '', t = invPct($('#ln-tx')?.value); if (tipo || t != null) S.inv[id] = { tipo, t, p: t != null ? $('#ln-p')?.value || 'm' : '' } }
      applyCustom(); ui.addln = null; save(); render();
      const fm = ui.focus === 'all' ? curM : ui.focus; ($(`input.cell[data-id="${id}"][data-m="${fm}"]`) || $(`input.cell[data-id="${id}"]`))?.focus();
      toast('Linha “' + n + '” adicionada')
    }
    function delLine(id) {
      const c = S.custom.find(x => x.id === id); if (!c) return;
      const has = (S.vals[id] || []).some(v => v != null && v !== '');
      const ir = () => {
      S.custom = S.custom.filter(x => x.id !== id); S.cards = S.cards.filter(x => x !== id); S.tx = S.tx.filter(t => !cardTx(t, id));
      delete S.vals[id]; delete S.paid[id]; delete S.rowcat[id]; delete S.inv[id];
      Object.keys(S.cm).forEach(k => { if (k.startsWith(id + '|')) delete S.cm[k] });
      Object.keys(S.unc).forEach(k => { if (k.startsWith(id + '|')) delete S.unc[k] });
      hideComment(); applyCustom(); save(); render(); toast('Linha excluída')
      };
      if (has) confirmarSe('Excluir a linha “' + c.l + '” e todos os valores lançados nela?', ir); else ir()
    }


;
/* ===== frontend/js/features/selecao ===== */

    /* ---------- seleção de células: Ctrl+clique alterna, arrastar marca um bloco; barra com soma e média, Ctrl+C copia ---------- */
    const sel = new Set();
    let selDrag = null, selEngole = false;
    /* chave da célula de valor (tabela|linha|coluna) ou null para o que não é valor (rótulo, botões Tudo, painéis) */
    function selKey(td) {
      const tb = td && td.closest('table.grid'); if (!tb || td.tagName !== 'TD') return null;
      const i = td.querySelector('input.cell'), c = td.dataset.calc ? td : td.querySelector('[data-calc]');
      if (i) return tb.dataset.t + '|' + i.dataset.id + '|' + i.dataset.m;
      return c ? tb.dataset.t + '|' + c.dataset.calc + '|' + c.dataset.k : null
    }
    const selCell = el => { const td = el && el.closest && el.closest('table.grid td'); return td && selKey(td) ? td : null };
    function selItem(key) {
      const [, id, k] = key.split('|'); if (!DEF[id]) return null;
      return { v: cellVal(id, k), pct: !!(RENDK[k] ? RENDK[k].pct : DEF[id].pct) }
    }
    /* vazias contam como célula mas não entram na média; % não soma com reais */
    function selResumo(items) {
      const rs = items.filter(x => !x.pct && x.v != null).map(x => x.v), ps = items.filter(x => x.pct && x.v != null).map(x => x.v);
      const soma = rs.length ? r2(rs.reduce((a, b) => a + b, 0)) : null;
      return {
        n: items.length, cnt: rs.length + ps.length, soma, media: rs.length ? r2(soma / rs.length) : null,
        mediaP: !rs.length && ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null, pctIgn: !!(rs.length && ps.length)
      }
    }
    /* linhas por \n, colunas por \t: um bloco cola como bloco na planilha */
    const selTexto = linhas => linhas.map(l => l.map(x => x.v == null ? '' : x.pct ? fmtP(x.v) : nf.format(x.v)).join('\t')).join('\n');
    function selLinhas() {
      const m = new Map();
      $$('table.grid td.csel').forEach(td => { const tr = td.parentNode, it = selItem(selKey(td)); if (!it) return; if (!m.has(tr)) m.set(tr, []); m.get(tr).push(it) });
      return [...m.values()]
    }
    function selRefresh() {
      const bar = $('#selbar'); if (!bar) return;
      if (!sel.size) { $$('table.grid td.csel').forEach(td => td.classList.remove('csel')); bar.hidden = true; return }
      const vis = new Set();
      $$('table.grid td').forEach(td => { const k = selKey(td), on = !!k && sel.has(k); td.classList.toggle('csel', on); if (on) vis.add(k) });
      [...sel].forEach(k => { if (!vis.has(k)) sel.delete(k) });
      const r = selResumo([...sel].map(selItem).filter(Boolean));
      bar.hidden = r.n < 2; if (bar.hidden) return;
      bar.innerHTML = `<span>${r.n} células</span>` + (r.mediaP != null ? `<span>Média <b>${fmtP(r.mediaP)}</b></span>`
        : `<span>Soma <b>${fmtR(r.soma)}</b></span><span>Média <b>${fmtR(r.media)}</b></span>${r.pctIgn ? '<span class="s">% ignorados</span>' : ''}`)
        + `<span class="s">Ctrl+C copia · Esc limpa</span><button type="button" class="x" data-sel="limpar" aria-label="Limpar seleção" title="Limpar seleção (Esc)">×</button>`
    }
    function selLimpar() { if (!sel.size) return; sel.clear(); selRefresh() }
    /* retângulo entre duas células da mesma tabela, pela linha e pela coluna na grade */
    function selBloco(a, b) {
      const tb = a.closest('table.grid'), trs = [...tb.tBodies[0].rows], ra = trs.indexOf(a.parentNode), rb = trs.indexOf(b.parentNode);
      const c0 = Math.min(a.cellIndex, b.cellIndex), c1 = Math.max(a.cellIndex, b.cellIndex), out = [];
      trs.slice(Math.min(ra, rb), Math.max(ra, rb) + 1).forEach(tr => [...tr.cells].forEach(td => { if (td.cellIndex >= c0 && td.cellIndex <= c1) { const k = selKey(td); if (k) out.push(k) } }));
      return out
    }
    document.addEventListener('pointerdown', e => {
      if (e.button > 0 || (e.target.closest && e.target.closest('#selbar'))) return;
      selEngole = false;
      const td = selCell(e.target), ctrl = e.ctrlKey || e.metaKey;
      if (!td || e.target.closest('.grip,.pay,.cmb,.ucb')) { if (!ctrl) selLimpar(); return }
      if (ctrl) {
        e.preventDefault(); selEngole = true;
        /* a célula que estava em edição entra junto, como no Excel */
        const a = document.activeElement;
        if (!sel.size && a && a.matches('input.cell') && a.closest('table.grid') === td.closest('table.grid')) { sel.add(selKey(a.closest('td'))); a.blur() }
        const k = selKey(td); sel.has(k) ? sel.delete(k) : sel.add(k); selRefresh()
      } else selLimpar();
      selDrag = { a: td, base: new Set(sel), moveu: false }
    });
    document.addEventListener('pointermove', e => {
      if (!selDrag) return; const td = selCell(e.target);
      if (!td || td.closest('table.grid') !== selDrag.a.closest('table.grid') || (!selDrag.moveu && td === selDrag.a)) return;
      if (!selDrag.moveu) { selDrag.moveu = true; document.activeElement?.blur?.(); document.body.classList.add('selecting') }
      window.getSelection?.()?.removeAllRanges();
      sel.clear(); selDrag.base.forEach(k => sel.add(k)); selBloco(selDrag.a, td).forEach(k => sel.add(k)); selRefresh()
    });
    /* apertar sobre o texto já selecionado da célula e arrastar viraria "arrastar texto" do navegador e travaria a seleção */
    document.addEventListener('dragstart', e => { if (selDrag && e.target.closest && e.target.closest('table.grid')) e.preventDefault() }, true);
    const selFim = () => { if (!selDrag) return; if (selDrag.moveu) selEngole = true; selDrag = null; document.body.classList.remove('selecting') };
    document.addEventListener('pointerup', selFim);
    document.addEventListener('pointercancel', selFim);
    /* o clique que fechou um Ctrl+clique ou um arraste não abre lançamentos nem as colunas do Total */
    document.addEventListener('click', e => {
      if (e.target.closest && e.target.closest('[data-sel=limpar]')) { selLimpar(); return }
      if (selEngole) { selEngole = false; e.preventDefault(); e.stopPropagation() }
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && sel.size) selLimpar() });
    document.addEventListener('copy', e => {
      if (!sel.size) return;
      const a = document.activeElement;
      if (a && a.matches && a.matches('input,textarea') && !a.matches('input.cell') && a.selectionStart !== a.selectionEnd) return;
      const ls = selLinhas(); if (!ls.length) return;
      e.preventDefault(); e.clipboardData.setData('text/plain', selTexto(ls));
      toast(sel.size + ' valores copiados')
    });

;
/* ===== frontend/js/features/cartao ===== */

    /* ---------- painel do cartão ---------- */
    const dkey = t => { const m = String(t.d).match(/^(\d\d)\/(\d\d)$/); if (!m) return 0; let mo = +m[2]; if (mo > t.m + 2) mo -= 12; return mo * 100 + +m[1] };
    const catSel = (cur, attr) => `<select ${attr} aria-label="Categoria">${(cur && !CATS.includes(cur) ? [...CATS, cur] : CATS).map(c => `<option value="${esc(c)}"${c === cur ? ' selected' : ''}>${esc(catLbl(c))}</option>`).join('')}</select>`;
    function panelHTML(id = ui.cardId) {
      const m = ui.cm, list = txOf(m, id), total = r2(list.reduce((a, t) => a + t.v, 0));
      const cats = new Set(list.map(t => t.c));
      let h = `<div class="panel"><div class="ph"><div><h3>Fatura ${esc(DEF[id] ? DEF[id].l : 'do cartão')} · ${MES[m]}</h3><div class="sub">${list.length} lançamentos em ${cats.size} categorias</div></div>
  <div class="tot ${total < 0 ? 'neg' : ''}">${fmtR(total)}</div>
  <div class="acts"><button class="btn sm primary" data-act="import">Importar fatura</button><button class="btn sm" data-act="addtx">+ Lançamento</button><button class="btn sm" data-act="norm" data-ctx="card" title="Regras que trocam o nome da fatura pelo nome final">Normalizações</button></div></div>`;
      h += `<div class="pm" role="group" aria-label="Fatura do mês">`;
      for (let k = 0; k < 12; k++) {
        const v = hasTx(k, id) ? r2(txOf(k, id).reduce((a, t) => a + t.v, 0)) : null;
        h += `<button data-act="cm" data-m="${k}" aria-pressed="${k === m}"><b>${AB[k]}</b><i>${v == null ? 'sem lançamentos' : nf0.format(v)}</i></button>`
      }
      h += `</div>`;
      if (list.length) {
        const g = groupCats(list);
        h += `<div class="seg" aria-hidden="true">${g.map(([c, a]) => `<i style="flex:${Math.max(a.sum, 0)};background:${esc(CCOL[c] || CCOL.Outros)}" title="${esc(c)}: ${fmtR(a.sum)}"></i>`).join('')}</div>`
      }
      if (ui.add) h += `<div class="addrow"><input id="nd" placeholder="DD/MM" maxlength="5" aria-label="Data"><input id="nn" placeholder="Estabelecimento" aria-label="Estabelecimento"><input id="nv" placeholder="Valor" inputmode="decimal" aria-label="Valor">${catSel('Outros', 'id="nc"')}<button class="btn primary" data-act="addok">Adicionar</button></div>`;
      h += `<div class="tools"><input type="search" id="q" placeholder="Buscar estabelecimento…" value="${esc(ui.q)}" aria-label="Buscar nos lançamentos"><button class="btn sm" data-act="expand">Expandir tudo</button><button class="btn sm" data-act="collapse">Recolher tudo</button></div>`;
      h += `<div id="catlist">${catListHTML()}</div></div>`; return h
    }
    function groupCats(list) {
      const g = {}; list.forEach(t => { (g[t.c] = g[t.c] || { sum: 0, items: [] }); g[t.c].sum = r2(g[t.c].sum + t.v); g[t.c].items.push(t) });
      return Object.entries(g).sort((a, b) => b[1].sum - a[1].sum)
    }
    function catListHTML() {
      const m = ui.cm, q = norm(ui.q); let list = txOf(m, ui.cardId);
      if (!list.length) return `<div class="empty">Nenhum lançamento em ${MES[m]} ainda. Use <b>Importar fatura</b> para trazer o PDF da fatura ou <b>+ Lançamento</b> para incluir um a um.</div>`;
      if (q) list = list.filter(t => norm(t.n).includes(q));
      if (!list.length) return `<div class="empty">Nada encontrado para “${esc(ui.q)}”.</div>`;
      const g = groupCats(list), tot = g.reduce((a, [, x]) => a + Math.max(x.sum, 0), 0) || 1;
      return g.map(([c, x]) => {
        const k = ui.cardId + '|' + m + '|' + c, pct = Math.round(Math.max(x.sum, 0) / tot * 100), col = CCOL[c] || CCOL.Outros;
        const items = x.items.slice().sort((a, b) => dkey(a) - dkey(b));
        return `<details class="cat" data-k="${esc(k)}"${ui.open[k] || q ? ' open' : ''}><summary><span class="dot" style="background:${esc(col)}"></span><span class="cn">${esc(catLbl(c))}</span><span class="cc">${x.items.length} lanç.</span><span class="mini"><i style="width:${pct}%;background:${esc(col)}"></i></span><span class="cv">${fmtN(x.sum)}</span><span class="cp">${pct}%</span></summary>
    <div class="txs">${items.map(t => `<div class="tx"><span class="d">${esc(t.d) || '–'}</span><input class="n" data-tn="${esc(t.id)}" value="${esc(t.n)}" title="${esc(t.n)}" maxlength="80" aria-label="Nome do lançamento">${catSel(t.c, `data-tc="${esc(t.id)}"`)}<input class="v" data-tv="${esc(t.id)}" value="${nf.format(t.v)}" inputmode="decimal" aria-label="Valor de ${esc(t.n)}"><button class="x" data-act="deltx" data-id="${esc(t.id)}" aria-label="Excluir ${esc(t.n)}" title="Excluir">×</button></div>`).join('')}</div></details>`
      }).join('')
    }


;
/* ===== frontend/js/features/outros ===== */

    /* ---------- painel do "Outros" ---------- */
    /* campo Tipo com sugestões (ver "sugestões ao digitar" mais abaixo) */
    const SUG_ATTR = id => `autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-sug"`;
    const outCatSel = (cur, attr) => { const l = ALLCATS.includes(cur) ? ALLCATS : [...ALLCATS, cur]; return `<select ${attr} aria-label="Categoria">${l.map(c => `<option value="${esc(c)}"${c === cur ? ' selected' : ''}>${esc(catLbl(c))}</option>`).join('')}</select>` };
    /* mês do item: trocar move o gasto para outro mês sem apagar e criar de novo */
    const outMesSel = (t, attr) => `<select class="om" ${attr}="${esc(t.id)}" aria-label="Mês de ${esc(t.n)}" title="Mover para outro mês">${AB.map((a, k) => `<option value="${k}"${k === t.m ? ' selected' : ''}>${a}</option>`).join('')}</select>`;
    /* valor do item: mostra o resultado; com fórmula (t.f) ganha a marca "expr" e a fórmula aparece ao editar */
    const outValInput = (t, attr) => `<input class="v${t.f ? ' expr' : ''}" ${attr}="${esc(t.id)}" value="${nf.format(t.v)}"${t.f ? ` title="${esc(fxParaTexto(t.f))}"` : ''} inputmode="decimal" aria-label="Valor de ${esc(t.n)}">`;
    /* texto do campo Valor -> { v, f }: número (1.234,56) ou fórmula só com números (=30+20,5, =SOMA(10;20)).
       Referência a células fica de fora: o item não recalcularia quando a célula mudasse. null = inválido (já avisou) */
    function outValor(txt) {
      const s = String(txt ?? '').trim();
      if (s[0] !== '=') { const n = parseBR(s); if (n == null) { toast('Valor inválido'); return null } return { v: r2(n), f: null } }
      if (s.includes('[') || s.includes('{')) { toast('Em Outros a fórmula aceita só números: use + − × ÷, %, SOMA, MÉDIA, MÁX, MÍN e ARRED'); return null }
      let raw; try { raw = fxDoTexto(s) } catch (e) { toast(FX_MSG.SINTAXE); return null }
      const v = fxAvaliar(raw.slice(1)); if (v == null) { toast(FX_MSG[FX.erro] || FX_MSG.SINTAXE); return null }
      return { v, f: raw }
    }
    /* grava { v, f } no item (sem fórmula, apaga a anterior) */
    const outSetVal = (t, r) => { t.v = r.v; if (r.f) t.f = r.f; else delete t.f };
    /* clique na célula do mês na linha "Outros" (id = outs | oute): abre o detalhamento daquele mês; no mês já aberto, fecha */
    function outCelula(id, m) {
      const [aberto, mes] = id === 'outs' ? ['outsOpen', 'om'] : ['outeOpen', 'oem'], fechar = ui[aberto] && ui[mes] === m;
      ui[aberto] = !fechar; ui[mes] = m; render();
      if (!fechar && temCm(id + '|' + m)) showComment(id, m, false); else hideComment();
      $(`button.amt[data-act="${id}"][data-m="${m}"]`)?.focus({ preventScroll: true });
      if (!fechar) $(`tr[data-row="${id}"] + .outpanel`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
    function outPanelHTML() {
      const m = ui.om, list = outTx(m), total = r2(list.reduce((a, t) => a + t.v, 0)), manual = ev(S.vals.outs[m]);
      let h = `<div class="panel"><div class="ph"><div><h3>Outros de ${MES[m]}</h3><div class="sub">${list.length ? list.length + ' gastos em ' + new Set(list.map(t => t.c)).size + ' categorias' : 'nenhum gasto detalhado'}</div></div><div class="tot ${total < 0 ? 'neg' : ''}">${fmtR(list.length ? total : manual)}</div></div>`;
      h += `<div class="pm" role="group" aria-label="Mês do Outros">`;
      for (let k = 0; k < 12; k++) { const v = outsVal(k); h += `<button data-act="om" data-m="${k}" aria-pressed="${k === m}"><b>${AB[k]}</b><i>${v == null ? '–' : nf0.format(v)}</i></button>` }
      h += `</div>`;
      if (!list.length && manual != null) h += `<p class="outhint">O valor de ${MES[m]} (<b>${fmtR(manual)}</b>) foi lançado direto na célula. Ao adicionar o primeiro gasto, o total passa a ser a soma dos gastos (se apagar todos, volta ao valor digitado). <button class="btn sm" data-act="outconv">Transformar em 1º gasto</button></p>`;
      if (list.length) { const g = groupCats(list); h += `<div class="seg" aria-hidden="true">${g.map(([c, a]) => `<i style="flex:${Math.max(a.sum, 0)};background:${esc(CCOL[c] || CCOL.Outros)}" title="${esc(c)}: ${fmtR(a.sum)}"></i>`).join('')}</div>` }
      h += `<div class="addout"><span class="sugw"><input id="on" placeholder="Tipo (ex.: Presente, Conserto)" maxlength="80" aria-label="Tipo do gasto" ${SUG_ATTR('on')}></span><input id="ov" placeholder="Valor ou =conta" inputmode="decimal" aria-label="Valor" autocomplete="off">${outCatSel('Outros', 'id="oc"')}<button class="btn primary" data-act="addout">Adicionar</button></div>`;
      h += list.length ? `<div class="txs" style="background:var(--surface);border:1px solid var(--line);border-radius:8px">${list.map(t => `<div class="tx ox"><input class="n" data-on="${esc(t.id)}" value="${esc(t.n)}" title="${esc(t.n)}" maxlength="80" aria-label="Tipo do gasto">${outCatSel(t.c, `data-oc="${esc(t.id)}"`)}${outMesSel(t, 'data-omv')}${outValInput(t, 'data-ov')}<button class="x" data-act="delout" data-id="${esc(t.id)}" aria-label="Excluir ${esc(t.n)}" title="Excluir">×</button></div>`).join('')}</div>` : `<div class="empty">Nenhum gasto detalhado em ${MES[m]}.</div>`;
      return h + `</div>`
    }
    const newOutId = () => 'ox' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4);
    function addOut() {
      const n = ($('#on')?.value || '').trim(), tv = ($('#ov')?.value || '').trim();
      if (!n || !tv) { toast('Informe o tipo e o valor'); return }
      const r = outValor(tv); if (!r) return;
      const t = { id: newOutId(), m: ui.om, n, c: $('#oc').value }; outSetVal(t, r); S.outx.push(t);
      sugFechar(); save(); render(); $('#on')?.focus();
      toast('Gasto incluído em Outros', empParece(t) && t.v > 0 ? { rot: 'Acompanhar empréstimo', fn: () => empAcompanhar(norm(empPessoa(t.n))) } : undefined)
    }

    /* ---------- painel do "Outros" das entradas (só Tipo e Valor) ---------- */
    function outePanelHTML() {
      const m = ui.oem, list = outeTx(m), total = r2(list.reduce((a, t) => a + t.v, 0)), manual = ev(S.vals.oute[m]), ce = empTem();
      let h = `<div class="panel" style="border-left-color:var(--in)"><div class="ph"><div><h3>Outras entradas de ${MES[m]}</h3><div class="sub">${list.length ? list.length + ' entradas' : 'nenhuma entrada detalhada'}</div></div><div class="tot ${total < 0 ? 'neg' : ''}">${fmtR(list.length ? total : manual)}</div></div>`;
      h += `<div class="pm" role="group" aria-label="Mês do Outros (entradas)">`;
      for (let k = 0; k < 12; k++) { const v = outeVal(k); h += `<button data-act="oem" data-m="${k}" aria-pressed="${k === m}"><b>${AB[k]}</b><i>${v == null ? '–' : nf0.format(v)}</i></button>` }
      h += `</div>`;
      if (!list.length && manual != null) h += `<p class="outhint">O valor de ${MES[m]} (<b>${fmtR(manual)}</b>) foi lançado direto na célula. Ao adicionar a primeira entrada, o total passa a ser a soma das entradas (se apagar todas, volta ao valor digitado). <button class="btn sm" data-act="outeconv">Transformar em 1ª entrada</button></p>`;
      h += `<div class="addout e${ce ? ' ce' : ''}"><span class="sugw"><input id="en" placeholder="Tipo (ex.: Venda, Reembolso)" maxlength="80" aria-label="Tipo da entrada" ${SUG_ATTR('en')}></span><input id="ev" placeholder="Valor ou =conta" inputmode="decimal" aria-label="Valor" autocomplete="off">${ce ? empSel('', 'id="ee" aria-label="Empréstimo que este pagamento abate"') : ''}<button class="btn primary" data-act="addoute">Adicionar</button></div>`;
      h += list.length ? `<div class="txs" style="background:var(--surface);border:1px solid var(--line);border-radius:8px">${list.map(t => `<div class="tx oe${ce ? ' ce' : ''}"><input class="n" data-en="${esc(t.id)}" value="${esc(t.n)}" title="${esc(t.n)}" maxlength="80" aria-label="Tipo da entrada">${ce ? empSel(t.emp, `data-eemp="${esc(t.id)}" aria-label="Empréstimo que ${esc(t.n)} abate"`) : ''}${outMesSel(t, 'data-oemv')}${outValInput(t, 'data-ev')}<button class="x" data-act="deloute" data-id="${esc(t.id)}" aria-label="Excluir ${esc(t.n)}" title="Excluir">×</button></div>`).join('')}</div>` : `<div class="empty">Nenhuma entrada detalhada em ${MES[m]}.</div>`;
      return h + `</div>`
    }
    const newOuteId = () => 'oe' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4);
    function addOute() {
      const n = ($('#en')?.value || '').trim(), tv = ($('#ev')?.value || '').trim();
      if (!n || !tv) { toast('Informe o tipo e o valor'); return }
      const r = outValor(tv); if (!r) return;
      const t = { id: newOuteId(), m: ui.oem, n }, emp = $('#ee')?.value; outSetVal(t, r); if (emp) t.emp = emp; S.outex.push(t);
      sugFechar(); save(); render(); $('#en')?.focus(); toast('Entrada incluída em Outros')
    }

    /* ---------- sugestões ao digitar o Tipo (autocomplete) ----------
       Gasto (#on): nomes já usados no Outros e nos cartões, de todos os anos; escolher também traz a categoria mais usada.
       Entrada (#en): nomes já usados no Outros das entradas. */
    const SUG_MAX = 8;
    let sug = { id: null, el: null, base: [], list: [], k: -1 };
    /* agrupa por nome normalizado: conta usos, guarda o nome mais recente, a categoria mais usada e quando apareceu por último */
    function sugBase(id) {
      const ondes = id === 'en' ? ['oute'] : ['card', 'outs'], g = new Map();
      buscaItens().filter(x => ondes.includes(x.onde) && String(x.n || '').trim()).forEach(x => {
        const k = norm(x.n), q = x.y * 12 + x.m; let o = g.get(k);
        if (!o) g.set(k, o = { k, n: x.n, q, cnt: 0, cats: {} });
        o.cnt++; if (q >= o.q) { o.q = q; o.n = String(x.n).trim() }
        if (x.c) o.cats[x.c] = (o.cats[x.c] || 0) + 1
      });
      return [...g.values()].map(o => ({ k: o.k, n: o.n, q: o.q, cnt: o.cnt, c: Object.entries(o.cats).sort((a, b) => b[1] - a[1])[0]?.[0] || '' }))
    }
    /* contém o texto (sem acento/maiúsculas); quem começa pelo texto vem antes, depois os mais usados e os mais recentes */
    function sugFiltrar(base, q) {
      const t = norm(q).trim(); if (!t) return [];
      const r = base.filter(o => o.k.includes(t)).sort((a, b) => (b.k.startsWith(t) - a.k.startsWith(t)) || b.cnt - a.cnt || b.q - a.q).slice(0, SUG_MAX);
      return r.length === 1 && r[0].k === t ? [] : r
    }
    /* a lista fica no <body> com position:fixed: dentro da tabela ela seria cortada pela rolagem
       e coberta pelas colunas/linhas fixas (sticky) */
    const sugBox = () => sug.id && $('#' + sug.id + '-sug');
    function sugCaixa(id) {
      let b = $('#' + id + '-sug');
      if (!b) { b = document.createElement('div'); b.className = 'sugl'; b.id = id + '-sug'; b.setAttribute('role', 'listbox'); b.setAttribute('aria-label', 'Sugestões'); b.hidden = true; document.body.appendChild(b) }
      return b
    }
    /* encosta a lista no campo: abaixo, ou acima se não couber; acompanha rolagem e redimensionamento */
    function sugPosicionar() {
      const b = sugBox(), i = sug.el; if (!b || b.hidden) return;
      if (!i || !i.isConnected) { sugFechar(); return }
      const r = i.getBoundingClientRect(), vh = innerHeight, abaixo = vh - r.bottom - 8, acima = r.top - 8, emCima = abaixo < 160 && acima > abaixo;
      b.style.left = Math.max(8, r.left) + 'px'; b.style.width = Math.min(r.width, innerWidth - 16) + 'px';
      b.style.maxHeight = Math.max(120, Math.min(280, emCima ? acima : abaixo)) + 'px';
      if (emCima) { b.style.top = ''; b.style.bottom = (vh - r.top + 4) + 'px' } else { b.style.bottom = ''; b.style.top = (r.bottom + 4) + 'px' }
    }
    addEventListener('scroll', sugPosicionar, true); addEventListener('resize', sugPosicionar);
    function sugFechar() {
      const b = sugBox(), i = sug.id && $('#' + sug.id);
      if (b) { b.hidden = true; b.innerHTML = '' }
      if (i) { i.setAttribute('aria-expanded', 'false'); i.removeAttribute('aria-activedescendant') }
      sug.list = []; sug.k = -1
    }
    function sugAtualizar(i) {
      if (sug.el !== i) { sugFechar(); sug.id = i.id; sug.el = i; sug.base = sugBase(i.id) }
      sug.list = sugFiltrar(sug.base, i.value); sug.k = -1;
      if (!sug.list.length) { sugFechar(); return }
      const b = sugCaixa(i.id);
      const t = norm(i.value).trim(), marca = n => { const p = norm(n).indexOf(t); return p < 0 ? esc(n) : esc(n.slice(0, p)) + '<b>' + esc(n.slice(p, p + t.length)) + '</b>' + esc(n.slice(p + t.length)) };
      b.innerHTML = sug.list.map((o, k) => `<div class="sug-it" role="option" id="${sug.id}-sug-${k}" data-sug="${k}" aria-selected="false"><span>${marca(o.n)}</span>${o.c && sug.id === 'on' ? `<small>${esc(o.c)}</small>` : ''}</div>`).join('');
      b.hidden = false; sugPosicionar(); i.setAttribute('aria-expanded', 'true'); i.removeAttribute('aria-activedescendant')
    }
    function sugMover(d) {
      if (!sug.list.length) return false;
      /* -1 = nenhuma destacada (fica o texto digitado); passa do fim volta ao início */
      const n = sug.list.length; let k = sug.k + d; if (k < -1) k = n - 1; if (k >= n) k = -1; sug.k = k;
      const b = sugBox(), i = $('#' + sug.id);
      b.querySelectorAll('.sug-it').forEach((el, k) => { el.setAttribute('aria-selected', k === sug.k); if (k === sug.k) el.scrollIntoView({ block: 'nearest' }) });
      if (sug.k >= 0) i.setAttribute('aria-activedescendant', `${sug.id}-sug-${sug.k}`); else i.removeAttribute('aria-activedescendant');
      return true
    }
    function sugEscolher(k) {
      const o = sug.list[k], id = sug.id; if (!o) return false;
      const i = $('#' + id); i.value = o.n;
      if (id === 'on' && o.c) { const s = $('#oc'); if (s && [...s.options].some(op => op.value === o.c)) s.value = o.c }
      sugFechar(); $(id === 'on' ? '#ov' : '#ev')?.focus();
      return true
    }
    /* teclado no campo Tipo: true = a tecla foi usada pelas sugestões */
    function sugTecla(e) {
      const aberto = sug.id === e.target.id && sug.list.length > 0;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!aberto) { sugAtualizar(e.target); if (!sug.list.length) return false; if (e.key === 'ArrowDown') return sugMover(1) } return sugMover(e.key === 'ArrowDown' ? 1 : -1) }
      if (!aberto) return false;
      if (e.key === 'Escape') { sugFechar(); return true }
      if ((e.key === 'Enter' || e.key === 'Tab') && sug.k >= 0) return sugEscolher(sug.k);
      return false
    }


;
/* ===== frontend/js/features/financiamento ===== */

    /* ---------- financiamento habitacional (MCMV / Caixa): contrato, tabela SAC/PRICE e simulação de amortização ----------
       S.fin = { vi: valor do imóvel, pv: valor financiado, sis: 'SAC'|'PRICE', n: prazo (meses), d1: 1ª parcela 'AAAA-MM',
                 jn / je / jr: juros nominais, efetivos e efetivos com relacionamento (% a.a.), rel: usar relacionamento,
                 enc: taxa de adm. e encargos fixos por mês, tr: TR média (% a.m.), seg: seguros MIP+DFI da parcela atual,
                 sdx: saldo devedor do extrato, kx: parcelas pagas informadas, px: parcela atual do extrato (só conferência) } */
    const FIN_NUM = ['vi', 'pv', 'n', 'jn', 'je', 'jr', 'enc', 'tr', 'seg', 'sdx', 'kx', 'px'];
    /* contrato é um só: usa o do ano aberto ou, se não houver, o do ano mais recente que tenha */
    function finCfg() {
      if (S.fin && S.fin.pv) return S.fin;
      const y = Object.keys(DB.years).map(Number).sort((a, b) => b - a).find(y => DB.years[y].fin && DB.years[y].fin.pv);
      return y ? DB.years[y].fin : null
    }
    const finEfetiva = jn => Math.round(((1 + jn / 1200) ** 12 - 1) * 10000) / 100;
    const finTaxaM = c => c.rel && c.jr ? (1 + c.jr / 100) ** (1 / 12) - 1 : (c.jn || 0) / 1200;
    const finPMT = (s, n, i) => n <= 0 ? s : i ? s * i / (1 - (1 + i) ** -n) : s / n;

    /* tabela a partir de um saldo: extra(k) = aporte no mês k; modo 'prazo' mantém a parcela e encurta o prazo,
       'parcela' mantém o prazo e recalcula a parcela.
       Como na Caixa, o saldo é corrigido pela TR (tr, fração ao mês) antes dos juros; a amortização (SAC) e a
       prestação (PRICE) acompanham a correção. seg = seguros como fração do saldo corrigido; enc = encargo fixo */
    function finTabela({ saldo, n, i, sis, enc = 0, tr = 0, seg = 0, extra = () => 0, modo = 'prazo' }) {
      const rows = []; let s = saldo, A = s / n, P = finPMT(s, n, i);
      for (let k = 1; k <= n && s > 0.005; k++) {
        s *= 1 + tr; A *= 1 + tr; P *= 1 + tr;
        const juros = s * i, amort = Math.min(sis === 'PRICE' ? P - juros : A, s), sg = s * seg;
        s -= amort;
        const e = Math.min(Math.max(extra(k) || 0, 0), s); s -= e;
        if (e > 0 && modo === 'parcela' && n - k > 0) { A = s / (n - k); P = finPMT(s, n - k, i) }
        rows.push({ k, juros: r2(juros), amort: r2(amort), extra: r2(e), seg: r2(sg), enc: r2(enc + sg), parcela: r2(juros + amort + enc + sg), saldo: r2(Math.max(s, 0)) })
      }
      return rows
    }
    const finSoma = (rows, f) => r2(rows.reduce((a, r) => a + r[f], 0));
    /* 'AAAA-MM' + meses -> 'mmm/aaaa' */
    function finMes(d1, mais) {
      const [y, m] = String(d1).split('-').map(Number), t = y * 12 + (m - 1) + mais;
      return MES[t % 12].slice(0, 3).toLowerCase() + '/' + Math.floor(t / 12)
    }
    /* na planilha o mês da 1ª parcela vai como número (ano·12 + mês) para não virar data */
    const finMesIdx = d1 => { const [y, m] = String(d1).split('-').map(Number); return y * 12 + m - 1 };
    const finIdxMes = n => Math.floor(n / 12) + '-' + String(n % 12 + 1).padStart(2, '0');
    const finPrazo = m => { const a = Math.floor(m / 12), r = m % 12; return [a ? a + (a > 1 ? ' anos' : ' ano') : '', r ? r + (r > 1 ? ' meses' : ' mês') : ''].filter(Boolean).join(' e ') || '0 meses' };
    const finPct = v => v == null || !isFinite(v) ? '–' : (v * 100).toFixed(1).replace('.', ',') + '%';
    const finTx = v => v == null || v === '' ? '–' : esc(String(v).replace('.', ',')) + '% a.a.';

    /* situação hoje: parcelas pagas, total pago, saldo devedor, Raio-X e o que falta */
    function finEstado(c, hoje = new Date()) {
      const i = finTaxaM(c), tr = (c.tr || 0) / 100, base = { i, tr, sis: c.sis, enc: c.enc || 0 };
      const [y1, m1] = String(c.d1).split('-').map(Number);
      const kAuto = hoje.getFullYear() * 12 + hoje.getMonth() - (y1 * 12 + m1 - 1) + 1;
      const k = Math.max(0, Math.min(c.n, c.kx != null && c.kx !== '' ? +c.kx : kAuto)), rest = c.n - k;
      let tab = finTabela({ ...base, saldo: c.pv, n: c.n });
      /* com o saldo do extrato, a parcela atual sai dele: volta um mês (s0 = saldo antes da parcela k) para que,
         pagando a parcela k, o saldo fique igual ao do extrato */
      const s0 = c.sdx && k && rest > 0 ? c.sdx * 1e6 / finTabela({ ...base, saldo: 1e6, n: rest + 1 })[0].saldo : null;
      /* seguro informado em R$ vira fração do saldo corrigido da parcela atual e acompanha o saldo nas demais */
      const ref = s0 ? s0 * (1 + tr) : k ? tab[k - 1].saldo + tab[k - 1].amort : c.pv * (1 + tr);
      const seg = c.seg && ref > 0 ? c.seg / ref : 0;
      if (seg) tab = finTabela({ ...base, seg, saldo: c.pv, n: c.n });
      const pagas = tab.slice(0, k);
      const juros = finSoma(pagas, 'juros'), amort = finSoma(pagas, 'amort'), encs = finSoma(pagas, 'enc');
      const saldo = c.sdx ? +c.sdx : (k ? tab[k - 1].saldo : c.pv);
      const resto = rest > 0 && saldo > 0 ? finTabela({ ...base, seg, saldo, n: rest }) : [];
      const atual = s0 ? finTabela({ ...base, seg, saldo: s0, n: rest + 1 })[0] : k ? tab[k - 1] : null;
      const tot = juros + amort;
      return {
        i, tr, seg, k, rest, saldo, juros, amort, encs, pago: r2(juros + amort + encs),
        pJuros: tot ? juros / tot : null, pAmort: tot ? amort / tot : null, quitado: c.pv ? 1 - saldo / c.pv : 0,
        atual, prox: resto[0] || null, jurosRest: finSoma(resto, 'juros'), quita: finMes(c.d1, c.n - 1)
      }
    }

    /* simulação: aporte extra único ou mensal a partir do mês "ini" (1 = próxima parcela) */
    function finSimular(c, { valor, rec = 'unica', ini = 1, modo = 'prazo' }, hoje = new Date()) {
      const e = finEstado(c, hoje), p = { saldo: e.saldo, n: e.rest, i: e.i, tr: e.tr, seg: e.seg, sis: c.sis, enc: c.enc || 0 };
      const sem = finTabela(p), com = finTabela({ ...p, modo, extra: k => rec === 'mensal' ? (k >= ini ? valor : 0) : (k === ini ? valor : 0) });
      const ult = t => t.length ? t[t.length - 1] : null, dep = com[Math.min(ini, com.length - 1)] || ult(com);
      const resumo = (t, pc) => ({ meses: t.length, juros: finSoma(t, 'juros'), extra: finSoma(t, 'extra'), total: r2(finSoma(t, 'parcela') + finSoma(t, 'extra')), parcela: pc ? pc.parcela : null, quita: finMes(c.d1, e.k + t.length - 1) });
      const a = resumo(sem, sem[Math.min(ini, sem.length - 1)]), b = resumo(com, dep);
      return { sem: a, com: b, economia: r2(a.juros - b.juros), menos: a.meses - b.meses }
    }

    /* ---------- painel no Resumo ---------- */
    const finBtn = (act, ic, t) => `<button class="ib" data-act="${act}" title="${t}" aria-label="${t}"><svg class="i" aria-hidden="true"><use href="#i-${ic}"/></svg></button>`;
    function finHTML() {
      const c = finCfg(), acts = finBtn('finEdit', 'edit', 'Editar financiamento') + (c ? finBtn('finView', 'eye', 'Ver detalhes') + finBtn('finSim', 'calc', 'Simular amortização') : '');
      let h = `<article class="card fin"><header><h3>Financiamento</h3><div class="fin-acts">${acts}</div></header>`;
      if (!c) return h + `<div class="fin-empty"><p>Cadastre seu financiamento para acompanhar saldo e juros.</p><button class="btn primary sm" data-act="finEdit"><svg class="i" aria-hidden="true"><use href="#i-edit"/></svg>Cadastrar</button></div></article>`;
      const e = finEstado(c);
      return h + `<div class="fin-body">
  <div class="fin-k"><div class="l">Valor total pago</div><div class="v">${fmtR(e.pago)}</div><div class="n">${e.k} de ${c.n} parcelas</div></div>
  <div class="fin-k"><div class="l">Saldo devedor</div><div class="v">${fmtR(e.saldo)}</div><div class="n">${finPct(e.quitado)} quitado</div></div>
  <div class="rx"><div class="l">Quanto do pago foi juros</div>${e.pJuros == null ? '<div class="n">Nenhuma parcela paga ainda.</div>' : `<div class="rx-bar"><i class="j" style="flex:${e.juros}" data-tip="Juros|${fmtR(e.juros)}|${finPct(e.pJuros)}"></i><i class="a" style="flex:${e.amort}" data-tip="Amortizado|${fmtR(e.amort)}|${finPct(e.pAmort)}"></i></div>
  <div class="rx-leg"><span><i class="j"></i>Juros <b>${finPct(e.pJuros)}</b></span><span><i class="a"></i>Amortizado <b>${finPct(e.pAmort)}</b></span></div>`}</div>
</div></article>`
    }

    /* ---------- modal: editar contrato ---------- */
    const FIN_CAMPOS = { vi: 'fnVi', pv: 'fnPv', n: 'fnN', jn: 'fnJn', je: 'fnJe', jr: 'fnJr', enc: 'fnEnc', tr: 'fnTr', seg: 'fnSeg', sdx: 'fnSdx', kx: 'fnKx', px: 'fnPx' };
    const finFmt = v => v == null || v === '' ? '' : String(v).replace('.', ',');
    function openFinEdit() {
      const c = finCfg() || {};
      Object.entries(FIN_CAMPOS).forEach(([k, id]) => $('#' + id).value = finFmt(c[k]));
      $('#fnSis').value = c.sis || 'SAC'; $('#fnD1').value = c.d1 || ''; $('#fnRel').checked = !!c.rel;
      $('#fnJe').dataset.auto = c.je && c.jn && finEfetiva(c.jn) !== c.je ? '' : '1';
      $('#finErr').textContent = ''; $('#finDel').hidden = !c.pv; $('#finEdit').showModal()
    }
    function finLer() {
      const o = { sis: $('#fnSis').value, d1: $('#fnD1').value, rel: $('#fnRel').checked };
      Object.entries(FIN_CAMPOS).forEach(([k, id]) => { const v = parseBR($('#' + id).value); if (v != null) o[k] = v });
      return o
    }
    function finValida(o) {
      if (!(o.pv > 0)) return ['fnPv', 'Informe o valor financiado.'];
      if (!(o.n >= 1 && o.n <= 420 && Number.isInteger(o.n))) return ['fnN', 'O prazo deve ser um número inteiro de 1 a 420 meses.'];
      if (!/^\d{4}-\d{2}$/.test(o.d1)) return ['fnD1', 'Informe o mês da 1ª parcela.'];
      for (const k of ['jn', 'je', 'jr']) if (o[k] != null && !(o[k] >= 0 && o[k] <= 30)) return [FIN_CAMPOS[k], 'As taxas devem ficar entre 0% e 30% ao ano.'];
      if (o.jn == null) return ['fnJn', 'Informe os juros nominais.'];
      if (o.rel && o.jr == null) return ['fnJr', 'Para usar o relacionamento, informe a taxa com relacionamento.'];
      if (o.tr != null && !(o.tr >= 0 && o.tr <= 2)) return ['fnTr', 'A TR deve ficar entre 0% e 2% ao mês.'];
      for (const k of ['enc', 'seg', 'sdx', 'px']) if (o[k] != null && !(o[k] >= 0)) return [FIN_CAMPOS[k], 'Os valores não podem ser negativos.'];
      if (o.kx != null && !(o.kx >= 0 && o.kx <= o.n && Number.isInteger(o.kx))) return ['fnKx', 'As parcelas pagas devem ficar entre 0 e o prazo.'];
      return null
    }
    function saveFinEdit() {
      const o = finLer(), err = finValida(o);
      if (err) { $('#finErr').textContent = err[1]; $('#' + err[0]).focus(); return }
      if (o.je == null) o.je = finEfetiva(o.jn);
      S.fin = o; $('#finEdit').close(); save(); render(); toast('Financiamento salvo')
    }
    function delFin() {
      confirmarSe('Remover os dados do financiamento? O painel volta a ficar vazio.', () => {
        Object.values(DB.years).forEach(s => delete s.fin); delete S.fin;
        $('#finEdit').close(); save(); render()
      })
    }
    document.addEventListener('input', e => {
      if (e.target.id === 'fnJe') e.target.dataset.auto = '';
      if (e.target.id === 'fnJn' && $('#fnJe').dataset.auto) { const v = parseBR(e.target.value); $('#fnJe').value = v == null ? '' : finFmt(finEfetiva(v)) }
      if (e.target.id && e.target.id.startsWith('fn')) $('#finErr').textContent = '';
      if (e.target.closest && e.target.closest('#finSim')) runFinSim()
    });
    document.addEventListener('change', e => { if (e.target.closest && e.target.closest('#finSim')) runFinSim() });

    /* ---------- modal: detalhes (olho) ---------- */
    function openFinView() {
      const c = finCfg(); if (!c) return; const e = finEstado(c);
      const L = (l, v, n) => `<div class="fv"><span>${l}</span><b>${v}</b>${n ? `<small>${n}</small>` : ''}</div>`;
      const dif = c.px && e.atual ? r2(e.atual.parcela - c.px) : null;
      const nAtual = [c.px ? `extrato: ${fmtR(c.px)}` + (dif ? ` (${dif > 0 ? '+' : '−'}${fmtR(Math.abs(dif))} no cálculo)` : ' (bate)') : '', e.prox ? 'próxima: ' + fmtR(e.prox.parcela) : ''].filter(Boolean).join(' · ');
      $('#finViewBody').innerHTML = `<div class="fv-grid">
${L('Valor total pago', fmtR(e.pago), `${e.k} de ${c.n} parcelas`)}${L('Saldo devedor', fmtR(e.saldo), c.sdx ? 'informado pelo extrato' : 'calculado pelo contrato')}
${L('Juros pagos', fmtR(e.juros), finPct(e.pJuros) + ' do pago')}${L('Amortizado', fmtR(e.amort), finPct(e.pAmort) + ' do pago')}
${L('Seguros e taxas pagos', fmtR(e.encs))}${L('Juros que faltam', fmtR(e.jurosRest), 'sem aportes extras')}
${L('Prazo restante', finPrazo(e.rest), e.rest ? 'quitação em ' + finMes(c.d1, c.n - 1) : 'quitado')}${L('Prazo contratado', c.n + ' meses', finPrazo(c.n))}
${L('Valor financiado', fmtR(c.pv), c.vi ? finPct(c.pv / c.vi) + ' do imóvel (' + fmtR(c.vi) + ')' : '')}${L('Sistema', c.sis === 'PRICE' ? 'Tabela Price' : 'SAC', c.sis === 'PRICE' ? 'parcela fixa' : 'parcela decrescente')}
${L('Juros nominais vigentes', finTx(c.jn), (!c.rel || !c.jr) ? 'usados no cálculo' : '')}${L('Juros efetivos', finTx(c.je))}
${L('Juros efetivos com relacionamento', finTx(c.jr), c.rel && c.jr ? 'usados no cálculo' : '')}${L('Parcela atual', e.atual ? fmtR(e.atual.parcela) : '–', nAtual)}
${e.atual ? L('Composição da parcela atual', `${fmtR(e.atual.amort)} + ${fmtR(e.atual.juros)}`, `amortização + juros · seguros ${fmtR(e.atual.seg)} · taxas ${fmtR(r2(e.atual.enc - e.atual.seg))}`) : ''}${L('TR média', c.tr ? String(c.tr).replace('.', ',') + '% a.m.' : '–', c.tr ? 'corrige o saldo todo mês' : 'sem correção')}
</div><p class="fin-obs">Valores calculados pela tabela ${c.sis === 'PRICE' ? 'Price' : 'SAC'}${c.tr ? ' com a TR média informada' : ' sem correção pela TR'}. Para bater com o banco, informe no lápis o saldo do extrato, os seguros e a parcela atual.</p>`;
      $('#finView').showModal()
    }

    /* ---------- modal: simulação de amortização (calculadora) ---------- */
    function openFinSim() { if (!finCfg()) return; if (!$('#fsV').value) $('#fsV').value = '10.000'; runFinSim(); $('#finSim').showModal() }
    function runFinSim() {
      const c = finCfg(), out = $('#finSimOut'); if (!c || !out) return;
      const valor = parseBR($('#fsV').value), ini = parseInt($('#fsIni').value, 10);
      if (!(valor > 0)) { out.innerHTML = '<p class="fin-err">Informe o valor do aporte.</p>'; return }
      if (!(ini >= 1)) { out.innerHTML = '<p class="fin-err">O primeiro aporte deve ser em 1 mês ou mais.</p>'; return }
      if (finEstado(c).rest <= 0) { out.innerHTML = '<p class="fin-err">O financiamento já está quitado.</p>'; return }
      const r = finSimular(c, { valor, ini, rec: $('#fsRec').value, modo: $('#fsModo').value });
      const R = (l, a, b, bom) => `<tr><th>${l}</th><td>${a}</td><td class="${bom ? 'good' : ''}">${b}</td></tr>`;
      out.innerHTML = `<div class="fs-hl"><div><span>Juros economizados</span><b class="pos">${fmtR(r.economia)}</b></div><div><span>Prazo reduzido em</span><b>${r.menos > 0 ? finPrazo(r.menos) : '–'}</b></div></div>
<table class="fs-t"><thead><tr><th></th><th>Sem aporte</th><th>Com aporte</th></tr></thead><tbody>
${R('Prazo restante', finPrazo(r.sem.meses), finPrazo(r.com.meses), r.menos > 0)}${R('Quitação', r.sem.quita, r.com.quita, r.menos > 0)}
${R('Parcela após o aporte', fmtR(r.sem.parcela), fmtR(r.com.parcela), r.com.parcela < r.sem.parcela)}${R('Juros a pagar', fmtR(r.sem.juros), fmtR(r.com.juros), r.economia > 0)}
${R('Total aportado', '–', fmtR(r.com.extra))}${R('Total a desembolsar', fmtR(r.sem.total), fmtR(r.com.total), r.com.total < r.sem.total)}
</tbody></table>`
    }

;
/* ===== frontend/js/features/emprestimos ===== */

    /* ---------- dinheiro emprestado (painel do Resumo) ----------
       S.emp = { id: { n: pessoa ou motivo, row: linha fixa das Entradas que abate o empréstimo ('' = nenhuma) } }
       O cadastro é o mesmo em todos os anos (a dívida atravessa a virada do ano). Os valores não ficam nele:
         saída   = itens do "Outros" das Saídas  (S.outx)  com t.emp = id  -> aumentam o que a pessoa deve
         entrada = itens do "Outros" das Entradas (S.outex) com t.emp = id e os valores da linha fixa -> abatem
       Assim cada real aparece uma vez só, nos totais do mês e no saldo do empréstimo. */
    const empAnos = () => { DB.years[Y] = S; return Object.keys(DB.years).map(Number).sort((a, b) => a - b) };
    const empDefs = () => { const o = {}; empAnos().forEach(y => Object.assign(o, DB.years[y].emp || {})); return o };
    const empAgora = () => now.getFullYear() * 12 + now.getMonth();
    function empGravar(id, v) { empAnos().forEach(y => { const s = DB.years[y]; (s.emp = s.emp || {})[id] = { n: v.n, row: v.row || '' } }) }
    const empCustom = (s, row) => (s.custom || []).find(c => c.id === row && c.k === 'ent');

    /* lançamentos do empréstimo em todos os anos, do mais recente para o mais antigo */
    function empMovs(id, defs = empDefs()) {
      const row = (defs[id] || {}).row, out = [];
      empAnos().forEach(y => {
        const s = DB.years[y];
        (s.outx || []).forEach(t => { if (t.emp === id) out.push({ y, m: t.m, v: t.v, n: t.n, tipo: 'out', id: t.id }) });
        (s.outex || []).forEach(t => { if (t.emp === id) out.push({ y, m: t.m, v: t.v, n: t.n, tipo: 'in', id: t.id }) });
        const c = row && empCustom(s, row);
        if (c) ((s.vals || {})[row] || []).forEach((raw, m) => { const v = evAno(s, raw, row + '|' + m); if (v) out.push({ y, m, v, n: c.l, tipo: 'in', linha: true }) })
      });
      return out.sort((a, b) => b.y - a.y || b.m - a.m)
    }
    /* recebimento lançado em mês que ainda não chegou é previsão: só abate quando o mês chega */
    function empEstado(id, defs = empDefs()) {
      const at = empAgora(), som = a => r2(a.reduce((x, t) => x + t.v, 0)), movs = empMovs(id, defs), ent = movs.filter(t => t.tipo === 'in');
      const dado = som(movs.filter(t => t.tipo === 'out')), rec = som(ent.filter(t => t.y * 12 + t.m <= at)), prev = som(ent.filter(t => t.y * 12 + t.m > at)), falta = r2(dado - rec);
      return { id, n: defs[id].n, row: defs[id].row, movs, dado, rec, prev, falta, f: dado > 0 ? Math.max(0, Math.min(1, rec / dado)) : 0, quitado: dado > 0 && falta <= 0 }
    }
    /* em aberto primeiro (maior saldo no topo), quitados no fim */
    const empLista = () => { const d = empDefs(); return Object.keys(d).map(id => empEstado(id, d)).sort((a, b) => a.quitado - b.quitado || b.falta - a.falta || a.n.localeCompare(b.n)) };

    /* ---------- gastos de "Outros" que parecem empréstimo e ainda não têm cadastro ---------- */
    const empParece = t => /emprest/.test(norm(t.c || '')) || /emprest/.test(norm(t.n || ''));
    /* "Emprestado mãe", "Empréstimo para a mãe" -> "Mãe" */
    function empPessoa(n) {
      const t = String(n).replace(/^\s*(dinheiro\s+)?empr[eé]st(ado|ada|imo)s?\b\s*[-–—:]?\s*/i, '').replace(/^(para|pra|pro|ao|à|a|o|de|do|da)\s+((a|o)\s+)?/i, '').trim().slice(0, 50);
      return t ? t[0].toUpperCase() + t.slice(1) : 'Empréstimo'
    }
    function empSoltos() {
      const g = {}, defs = empDefs();
      empAnos().forEach(y => (DB.years[y].outx || []).forEach(t => {
        if ((t.emp && defs[t.emp]) || !(t.v > 0) || !empParece(t)) return;
        const n = empPessoa(t.n), k = norm(n), o = g[k] = g[k] || { k, n, v: 0, itens: [] }; o.v = r2(o.v + t.v); o.itens.push(t)
      }));
      return Object.values(g)
    }
    const empNovoId = () => 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    /* passa a acompanhar os gastos já lançados: entram no empréstimo de mesmo nome ou criam um */
    function empAcompanhar(k) {
      const g = empSoltos().find(x => x.k === k); if (!g) return;
      const d = empDefs(); let id = Object.keys(d).find(i => norm(d[i].n) === k);
      if (!id) { id = empNovoId(); empGravar(id, { n: g.n }) }
      g.itens.forEach(t => { t.emp = id }); save(); render(); toast('Empréstimo “' + empDefs()[id].n + '” no painel do Resumo')
    }

    /* ---------- gravação ---------- */
    /* categoria dos empréstimos: a que o usuário já tem ("Emprestado", "Empréstimos"…) ou uma nova */
    function empCat() {
      const c = ALLCATS.find(x => /^emprest/.test(norm(x))); if (c) return c;
      (S.catsX = S.catsX || []).push({ n: 'Emprestado', c: '#8E7CC3' }); mergeCats(); return 'Emprestado'
    }
    /* inclui o lançamento no "Outros" do mês (tipo out = Saídas, in = Entradas). A linha volta se estava excluída, e um
       valor digitado direto na célula vira o 1º item: sem isso ele deixaria de contar quando o mês ganha detalhe.
       Devolve true se a linha Outros precisou voltar */
    function empLancar(id, tipo, y, m, r) {
      const s = DB.years[y], sai = tipo === 'out', lin = sai ? 'outs' : 'oute', arr = sai ? 'outx' : 'outex', novo = sai ? newOutId : newOuteId;
      s[arr] = s[arr] || []; const voltou = (s.del || []).includes(lin);
      if (voltou) s.del = s.del.filter(x => x !== lin);
      const vs = (s.vals || {})[lin], ant = !vs || s[arr].some(t => t.m === m) ? null : evAno(s, vs[m], lin + '|' + m);
      if (ant != null) { s[arr].push({ id: novo(), m, n: 'Outros (valor anterior)', ...(sai ? { c: 'Outros' } : {}), v: ant }); vs[m] = null; if (s.unc) delete s.unc[lin + '|' + m] }
      const t = { id: novo(), m, n: (sai ? 'Emprestado ' : 'Pagamento ') + empDefs()[id].n, ...(sai ? { c: empCat() } : {}), emp: id };
      outSetVal(t, r); s[arr].push(t); if (voltou) applyCustom();
      return voltou
    }
    /* linha fixa nova nas Entradas do ano aberto e dos seguintes (um ano criado depois copia as linhas) */
    function empCriarLinha(id) {
      const row = 'c' + Date.now().toString(36), l = ('Empréstimo ' + empDefs()[id].n).slice(0, 60);
      empAnos().filter(y => y >= Y).forEach(y => { const s = DB.years[y]; (s.custom = s.custom || []).push({ id: row, k: 'ent', l }); (s.vals = s.vals || {})[row] = Array(12).fill(null) });
      applyCustom(); return row
    }
    function empVincularLinha(id, v) {
      const d = empDefs()[id]; if (!d) return;
      empGravar(id, { n: d.n, row: v === 'nova' ? empCriarLinha(id) : v }); save(); render(); empPintar();
      toast(v === 'nova' ? 'Linha criada nas Entradas: o que for lançado nela abate o empréstimo' : v ? 'Linha vinculada ao empréstimo' : 'Linha desvinculada')
    }

    /* ---------- painel do Resumo ---------- */
    function empHTML() {
      const L = empLista(), tot = r2(L.filter(e => !e.quitado).reduce((a, e) => a + e.falta, 0));
      const h = `<article class="card emp"><header><h3>Dinheiro emprestado</h3><div class="fin-acts"><button class="ib" data-act="empNovo" title="Novo empréstimo" aria-label="Novo empréstimo"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg></button></div></header>`;
      const av = empSoltos().map(g => `<div class="emp-av"><span><b>${esc(g.n)}</b> · ${fmtR(g.v)} em Outros, ainda sem acompanhamento</span><button type="button" class="btn sm" data-act="empTrack" data-k="${esc(g.k)}">Acompanhar</button></div>`).join('');
      if (!L.length) return h + `<div class="orc-list">${av}<div class="fin-empty"><p>Cadastre quem está devendo. Cada pagamento lançado nas Entradas abate o saldo.</p><button class="btn primary sm" data-act="empNovo">Novo empréstimo</button></div></div></article>`;
      return h + `<div class="orc-list"><div class="emp-tot"><span>A receber</span><b>${moneyH(tot)}</b></div>${av}${L.map(e => {
        const pct = Math.round(e.f * 100), sub = e.quitado ? `Quitado${e.falta < 0 ? ` · ${fmtR(-e.falta)} a mais` : ''}` : `${fmtR(e.rec)} recebidos de ${fmtR(e.dado)}${e.prev ? ` · ${fmtR(e.prev)} previstos` : ''}`;
        return `<button type="button" class="emp-row${e.quitado ? ' ok' : ''}" data-act="empVer" data-id="${esc(e.id)}"><span class="orc-top"><span class="nm">${esc(e.n)}</span><span class="v">${fmtN(e.quitado ? e.dado : e.falta)}</span></span>`
          + `<span class="orc-bar" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="orc-sub">${sub}</span></button>`
      }).join('')}</div></article>`
    }

    /* ---------- janela: cadastro (ui.empId = null) e acompanhamento ---------- */
    const empOps = (l, at) => l.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(at) ? ' selected' : ''}>${esc(t)}</option>`).join('');
    function empQuando(q) {
      const ys = empAnos(), y = q ? q.y : ys.includes(now.getFullYear()) ? now.getFullYear() : Y, m = q ? q.m : y === now.getFullYear() ? now.getMonth() : curM;
      return `<div class="ff"><label for="emM">Mês</label><div class="emp-q"><select id="emM">${empOps(MES.map((l, k) => [k, l]), m)}</select><select id="emY" aria-label="Ano">${empOps(ys.map(a => [a, a]), y)}</select></div></div>`
    }
    const empCab = (t, p) => `<header><div><h3 id="empT">${t}</h3><p>${p}</p></div><button class="btn sm" data-act="empClose" aria-label="Fechar"><svg class="i" aria-hidden="true"><use href="#i-x" /></svg></button></header>`;
    function empAbrir(id) { ui.empId = id || null; ui.empT = 'in'; empPintar(); const d = $('#emp'); if (!d.open) d.showModal(); $(id ? '#emV' : '#emN')?.focus() }
    /* q = { y, m }: mantém o mês escolhido ao redesenhar (lançar vários meses seguidos) */
    function empPintar(q) {
      const b = $('#empBody'), d = empDefs(), id = ui.empId;
      if (!id) {
        b.innerHTML = empCab('Novo empréstimo', 'A saída entra no “Outros” das Saídas do mês escolhido.') + `<div class="body"><div class="fin-form">
<div class="ff ck"><label for="emN">Para quem</label><input type="text" id="emN" maxlength="50" placeholder="Ex.: Mãe" autocomplete="off"></div>
<div class="ff"><label for="emV">Valor emprestado</label><input type="text" id="emV" inputmode="decimal" placeholder="500,00" autocomplete="off"></div>${empQuando()}
<div class="ff ck"><label for="emR">Como vai receber</label><select id="emR"><option value="">Lançar cada pagamento no “Outros” das Entradas</option><option value="nova">Criar uma linha fixa nas Entradas</option></select></div>
</div></div><footer><span class="s fin-err" id="empErr" aria-live="polite"></span><button class="btn" data-act="empClose">Cancelar</button><button class="btn primary" data-act="empOk">Salvar</button></footer>`;
        return
      }
      if (!d[id]) { $('#emp').close(); return }
      const e = empEstado(id, d), T = ui.empT, ag = empAgora(), L = (l, v) => `<div class="fv"><span>${l}</span><b>${v}</b></div>`;
      /* linhas criadas pelo usuário nas Entradas que não são de outro empréstimo */
      const usadas = new Set(Object.keys(d).filter(i => i !== id).map(i => d[i].row)), lin = new Map();
      empAnos().forEach(y => (DB.years[y].custom || []).forEach(c => { if (c.k === 'ent' && !usadas.has(c.id)) lin.set(c.id, c.l) }));
      const item = t => {
        const prev = t.tipo === 'in' && t.y * 12 + t.m > ag;
        return `<div class="emp-it"><span class="q">${AB[t.m]}/${t.y}</span><span class="d">${esc(t.n)}<small>${t.tipo === 'out' ? 'Saída' : t.linha ? 'Linha fixa' : 'Entrada'}${prev ? ' · previsto' : ''}</small></span><b class="${t.tipo}">${t.tipo === 'out' ? '+' : '−'} ${fmtN(t.v)}</b>`
          + (t.linha ? '<span></span>' : `<button class="x" data-act="empMovDel" data-y="${t.y}" data-k="${t.tipo}" data-id="${esc(t.id)}" aria-label="Excluir ${esc(t.n)} de ${MES[t.m]}" title="Excluir">×</button>`) + `</div>`
      };
      b.innerHTML = empCab(esc(e.n), e.quitado ? 'Empréstimo quitado.' : 'Cada pagamento abate o que falta receber.') + `<div class="body">
<div class="fv-grid emp-k">${L('Emprestado', fmtR(e.dado))}${L('Recebido', fmtR(e.rec))}${e.falta < 0 ? L('Recebido a mais', fmtR(-e.falta)) : L('Falta receber', fmtR(e.falta))}</div>
<div class="emp-add"><div class="emp-tp" role="group" aria-label="Tipo do lançamento"><button type="button" class="btn sm" data-act="empTipo" data-k="in" aria-pressed="${T === 'in'}">Recebi</button><button type="button" class="btn sm" data-act="empTipo" data-k="out" aria-pressed="${T === 'out'}">Emprestei mais</button></div>
<div class="fin-form"><div class="ff"><label for="emV">Valor</label><input type="text" id="emV" inputmode="decimal" placeholder="100,00" autocomplete="off"></div>${empQuando(q)}</div>
<div class="emp-go"><span class="s fin-err" id="empErr" aria-live="polite"></span><button class="btn primary" data-act="empLanc">${T === 'in' ? 'Registrar pagamento' : 'Registrar saída'}</button></div></div>
<div class="fin-form"><div class="ff"><label for="emN">Para quem</label><input type="text" id="emN" maxlength="50" value="${esc(e.n)}" autocomplete="off"></div>
<div class="ff"><label for="emR">Linha fixa nas Entradas</label><select id="emR">${empOps([['', 'Nenhuma'], ...lin, ['nova', '+ Criar linha para este empréstimo']], lin.has(e.row) ? e.row : '')}</select></div></div>
<h4 class="emp-h">Lançamentos</h4>${e.movs.length ? `<div class="emp-mv">${e.movs.map(item).join('')}</div>` : '<p class="fin-obs">Nenhum lançamento.</p>'}
</div><footer><button class="btn danger" data-act="empDel">Excluir empréstimo</button><button class="btn primary" data-act="empClose">Concluir</button></footer>`
    }
    const empErro = (t, sel) => { $('#empErr').textContent = t; $(sel)?.focus() };
    const empQ = () => ({ y: +$('#emY').value, m: +$('#emM').value });
    /* valor do campo (número ou =conta); precisa ser maior que zero */
    function empValor() {
      const t = $('#emV').value.trim(); if (!t) { empErro('Informe o valor.', '#emV'); return null }
      const r = outValor(t); if (!r || !(r.v > 0)) { empErro('Informe um valor maior que zero.', '#emV'); return null }
      return r
    }
    function empSalvarNovo() {
      const n = $('#emN').value.trim(); if (!n) { empErro('Informe para quem foi o empréstimo.', '#emN'); return }
      const d = empDefs(); if (Object.values(d).some(e => norm(e.n) === norm(n))) { empErro('Já existe um empréstimo com esse nome: abra-o e use “Emprestei mais”.', '#emN'); return }
      const r = empValor(); if (!r) return;
      const id = empNovoId(), nova = $('#emR').value === 'nova', q = empQ(); empGravar(id, { n });
      const voltou = empLancar(id, 'out', q.y, q.m, r);
      if (nova) empGravar(id, { n, row: empCriarLinha(id) });
      $('#emp').close(); save(); render(); toast('Empréstimo cadastrado' + (voltou ? ' · a linha Outros das Saídas voltou para a tabela' : ''))
    }
    function empLancarForm() {
      const r = empValor(); if (!r) return;
      const q = empQ(), sai = ui.empT === 'out', voltou = empLancar(ui.empId, ui.empT, q.y, q.m, r);
      save(); render(); empPintar(q); $('#emV').focus();
      toast((sai ? 'Saída registrada' : 'Pagamento registrado') + (voltou ? ` · a linha Outros das ${sai ? 'Saídas' : 'Entradas'} voltou para a tabela` : ''))
    }
    function empTipo(k) { const v = $('#emV').value, q = empQ(); ui.empT = k; empPintar(q); $('#emV').value = v; $('#emV').focus() }
    function empMovDel(y, tipo, id) {
      const k = tipo === 'out' ? 'outx' : 'outex';
      confirmarSe('Excluir este lançamento? Ele também sai do “Outros” do mês.', () => { const s = DB.years[y]; s[k] = s[k].filter(t => t.id !== id); save(); render(); empPintar() })
    }
    function empExcluir() {
      const id = ui.empId;
      confirmarSe('Excluir o empréstimo “' + empDefs()[id].n + '”? Os lançamentos e a linha fixa continuam no Mês a mês.', () => {
        empAnos().forEach(y => { const s = DB.years[y]; if (s.emp) delete s.emp[id]; [...(s.outx || []), ...(s.outex || [])].forEach(t => { if (t.emp === id) delete t.emp }) });
        $('#emp').close(); save(); render(); toast('Empréstimo excluído')
      })
    }

    /* ---------- no "Outros" das Entradas: de qual empréstimo é o pagamento ---------- */
    const empTem = () => Object.keys(empDefs()).length > 0;
    const empSel = (cur, attr) => `<select class="em" ${attr} title="Pagamento de empréstimo: abate o que a pessoa deve"><option value="">Não é empréstimo</option>${empOps(empLista().filter(e => !e.quitado || e.id === cur).map(e => [e.id, 'Abate: ' + e.n]), cur || '')}</select>`;

    document.addEventListener('change', e => {
      const i = e.target;
      if (i.dataset.eemp) {
        const t = S.outex.find(x => x.id === i.dataset.eemp); if (!t) return;
        if (i.value) t.emp = i.value; else delete t.emp; save(); render()
      } else if (ui.empId && i.id === 'emR') empVincularLinha(ui.empId, i.value);
      else if (ui.empId && i.id === 'emN') {
        const d = empDefs(), n = i.value.trim(), o = d[ui.empId]; if (!o || n === o.n) return;
        if (!n || Object.keys(d).some(k => k !== ui.empId && norm(d[k].n) === norm(n))) { i.value = o.n; toast(n ? 'Já existe um empréstimo com esse nome' : 'O nome não pode ficar vazio'); return }
        empGravar(ui.empId, { ...o, n }); save(); render(); $('#empT').textContent = n
      }
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !e.target.matches || !e.target.matches('#emp input')) return;
      e.preventDefault(); if (!ui.empId) empSalvarNovo(); else if (e.target.id === 'emV') empLancarForm(); else e.target.blur()
    });

;
/* ===== frontend/js/features/resumo ===== */

    /* ---------- resumo ---------- */
    /* valor em destaque: "R$" e centavos menores (.cur/.cts em base.html) */
    const moneyH = v => v == null ? '–' : fmtR(v).replace(/^R\$ /, '<span class="cur">R$</span>').replace(/,(\d{2})$/, '<span class="cts">,$1</span>');
    function barChart() {
      const W = 720, H = 240, pl = 48, pb = 24, pt = 12, gw = (W - pl) / 12;
      const d = [...Array(12)].map((_, m) => ({ e: val('totE', m) || 0, s: val('totS', m) || 0 }));
      let mx = Math.max(1000, ...d.flatMap(x => [x.e, x.s])); const step = Math.pow(10, Math.floor(Math.log10(mx))); mx = Math.ceil(mx / step) * step;
      const y = v => pt + (H - pt - pb) * (1 - v / mx); let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Entradas e saídas por mês">`;
      [0, .5, 1].forEach(f => { const v = mx * f; s += `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${nf0.format(v)}</text>` });
      d.forEach((x, m) => {
        const gx = pl + m * gw, bw = gw * .3, sel = ui.focus === m;
        if (sel) s += `<rect class="col-on" x="${gx + 2}" y="${pt}" width="${gw - 4}" height="${H - pt - pb}" rx="8"/>`;
        s += `<rect class="b-in" x="${gx + gw * .17}" y="${y(x.e)}" width="${bw}" height="${Math.max(0, y(0) - y(x.e))}" rx="3"></rect>`;
        s += `<rect class="b-out" x="${gx + gw * .53}" y="${y(x.s)}" width="${bw}" height="${Math.max(0, y(0) - y(x.s))}" rx="3"></rect>`;
        s += `<text x="${gx + gw / 2}" y="${H - 7}" text-anchor="middle"${sel ? ' class="on"' : ''}>${AB[m]}</text>`;
        s += `<rect x="${gx}" y="${pt}" width="${gw}" height="${H - pt - pb}" fill="#000" fill-opacity="0" class="mcol" data-act="focus" data-f="${m}" data-tip="${MES[m]}|Entradas: ${fmtR(x.e)}|Saídas: ${fmtR(x.s)}|Saldo: ${fmtR(r2(x.e - x.s))}"/>`
      });
      return s + `</svg>`
    }
    /* roda fn com S apontando para outro ano (DEF/RES refeitos com as linhas daquele ano) e volta ao ano aberto */
    function noAno(y, fn) {
      if (y === Y) return fn();
      const cur = S; try { S = DB.years[y]; migrate(); return fn() } catch (e) { return null } finally { S = cur; migrate() }
    }
    /* card "Evolução": a série escolhida (entradas, saídas ou investimentos) mês a mês, num ou em vários anos */
    const EVO = { totE: { l: 'Entradas', t: 'das entradas', cor: 'var(--in)' }, totS: { l: 'Saídas', t: 'das saídas', cor: 'var(--out)' }, totR: { l: 'Investimentos', t: 'dos investimentos', cor: 'var(--accent)' } };
    const resModOn = () => !(S.mods.res && S.mods.res.hidden);
    const evoSer = () => { const k = EVO[ui.evoSer] ? ui.evoSer : 'totR'; return k === 'totR' && !resModOn() ? 'totE' : k };
    /* valor da série em cada mês do ano y que tenha valor > 0 */
    const resAnoPts = (y, id = evoSer()) => noAno(y, () => { const a = []; for (let m = 0; m < 12; m++) { const v = val(id, m); if (v != null && v > 0) a.push({ y, m, v }) } return a }) || [];
    /* anos com algum valor da série: viram as opções de "De" e "Até" do card */
    const resAnosDisp = () => Object.keys(DB.years).map(Number).sort((a, b) => a - b).filter(y => y === Y || resAnoPts(y).length);
    /* período escolhido (ui.evoDe..ui.evoAte; sem escolha, só o ano aberto): anos disponíveis dentro dele */
    const resAnosSel = () => { const de = ui.evoDe ?? Y, ate = ui.evoAte ?? Y, s = resAnosDisp().filter(y => y >= Math.min(de, ate) && y <= Math.max(de, ate)); return s.length ? s : [Y] };
    /* muda uma ponta do período; a outra acompanha se ficar invertida */
    function evoPeriodo(ponta, y) {
      const s = resAnosSel(); let de = s[0], ate = s[s.length - 1];
      if (ponta === 'de') { de = y; if (ate < y) ate = y } else { ate = y; if (de > y) de = y }
      ui.evoDe = de; ui.evoAte = ate
    }
    /* redesenha só o card (mantém a alça da grade) */
    function evoRedesenhar(el) { const dp = el && el.closest('.dp'), c = dp && dp.querySelector('article.card'); if (c) c.outerHTML = resCardHTML(); else render() }
    function lineChart() {
      const sr = EVO[evoSer()], ys = resAnosSel(), y0 = ys[0], n = ys[ys.length - 1] - y0 + 1, multi = n > 1;
      const W = 720, H = multi ? 186 : 170, pl = 48, pb = 22, pt = multi ? 30 : 14, cols = 12 * n, gw = (W - pl) / cols;
      const pts = ys.flatMap(y => resAnoPts(y)).map(p => ({ ...p, i: (p.y - y0) * 12 + p.m }));
      if (pts.length < 2) return `<div class="empty">Preencha ${sr.t.slice(4)} em pelo menos dois meses para ver a evolução.</div>`;
      const mx = niceMax(Math.max(1, ...pts.map(p => p.v))), y = v => pt + (H - pt - pb) * (1 - v / mx), x = i => pl + i * gw + gw / 2;
      let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução ${sr.t}${multi ? ' de ' + y0 + ' a ' + ys[ys.length - 1] : ''}">`;
      [0, .5, 1].forEach(f => { const v = mx * f; s += `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${nf0.format(v)}</text>` });
      if (multi) for (let k = 0; k < n; k++) {
        const gx = pl + k * 12 * gw;
        if (k) s += `<line class="yr-sep" x1="${gx}" x2="${gx}" y1="${pt - 18}" y2="${H - pb}" stroke="var(--line2)" stroke-dasharray="3 4"/>`;
        s += `<text class="yr-lbl" x="${gx + 6 * gw}" y="${pt - 12}" text-anchor="middle">${y0 + k}</text>`
      }
      s += `<polyline fill="none" stroke="${sr.cor}" stroke-width="2.5" stroke-linejoin="round" points="${pts.map(p => x(p.i) + ',' + y(p.v)).join(' ')}"/>`;
      /* cada ponto tem uma coluna da altura do gráfico: basta passar o mouse na vertical do mês para ver o valor */
      pts.forEach((p, j) => {
        const nm = multi ? MES[p.m] + '/' + p.y : MES[p.m], ant = pts[j - 1], df = ant ? r2(p.v - ant.v) : null;
        const tip = `${nm}|${sr.l}: ${fmtR(p.v)}${df != null ? `|${df >= 0 ? '+' : '−'}${fmtR(Math.abs(df))} vs ${multi ? MES[ant.m].toLowerCase() + '/' + ant.y : MES[ant.m].toLowerCase()}` : ''}`;
        s += `<g class="evp"><rect x="${x(p.i) - gw / 2}" y="${pt}" width="${gw}" height="${H - pt - pb}" fill="#000" fill-opacity="0" data-tip="${tip}"/><circle cx="${x(p.i)}" cy="${y(p.v)}" r="${multi ? 4 : 5}" fill="${sr.cor}"/></g>`
      });
      const passo = n > 2 ? 3 : 1;
      for (let i = 0; i < cols; i++) { const m = i % 12; if (m % passo) continue; s += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${multi && passo === 1 ? AB[m][0] : AB[m]}</text>` }
      return s + `</svg>`
    }
    /* período no cabeçalho ("De 2025 até 2026"): só quando há mais de um ano com valores da série */
    function resAnosHTML() {
      const d = resAnosDisp(); if (d.length < 2) return '';
      const sel = resAnosSel(), op = v => d.map(y => `<option value="${y}"${y === v ? ' selected' : ''}>${y}</option>`).join('');
      return `<div class="rs-yrs"><label>De <select data-evo="de" aria-label="Ano inicial">${op(sel[0])}</select></label><label>até <select data-evo="ate" aria-label="Ano final">${op(sel[sel.length - 1])}</select></label></div>`
    }
    /* escolha da série: Investimentos some quando o módulo de reservas está oculto */
    function evoSerHTML() {
      const at = evoSer(), ks = Object.keys(EVO).filter(k => k !== 'totR' || resModOn());
      return `<div class="rs-ser" role="group" aria-label="O que mostrar">${ks.map(k => `<button type="button" class="rs-lg${k === at ? ' on' : ' off'}" data-act="evoSer" data-k="${k}" aria-pressed="${k === at}"><i style="background:${EVO[k].cor}"></i>${EVO[k].l}</button>`).join('')}</div>`
    }
    function resCardHTML() {
      const sel = resAnosSel(), per = sel.length > 1 || sel[0] !== Y ? ` <span class="sub">${sel[0]}${sel.length > 1 ? '–' + sel[sel.length - 1] : ''}</span>` : '';
      return `<article class="card evo"><header><h3>Evolução ${EVO[evoSer()].t}${per}</h3><div class="rs-ctl">${evoSerHTML()}${resAnosHTML()}</div></header><div class="chart">${lineChart()}</div></article>`
    }
    /* categoria de uma linha de Saídas no mês sem lançamentos: cartão sem categoria própria vai para o cartão genérico, não para Outros */
    const catLinha = i => { const r = S.rowcat[i] || 'Outros'; return isCardRow(i) && r === 'Outros' && CAT_CARTAO_GEN ? CAT_CARTAO_GEN : r };
    function catTotals(ms) {
      const g = {}; const add = (c, v, card) => { if (v == null || v === 0) return; const o = g[c] = g[c] || { sum: 0, card: 0 }; o.sum = r2(o.sum + v); if (card) o.card = r2(o.card + v) };
      ms.forEach(m => {
        SAI.forEach(i => {
          if (isCardRow(i) && hasTx(m, i)) txOf(m, i).forEach(x => add(x.c, x.v, true));
          else if (i === 'itau') add(CAT_CARTAO, val('itau', m), true);
          else if (i === 'outs' && hasOut(m)) outTx(m).forEach(x => add(x.c, x.v, false));
          else add(catLinha(i), val(i, m), isCardRow(i))
        })
      });
      return Object.entries(g).sort((a, b) => b[1].sum - a[1].sum)
    }
    const PARC = /\s*(?:[—–-]\s*)?\(?\bparc(?:ela)?\.?\s*\d+\s*(?:\/|de)\s*\d+\)?/gi;
    /* nome para agrupar: sem parcela ("— Parcela 2/5", "LOJA 02/05") e com a regra de normalização, se houver */
    function gname(n) {
      const base = splitParc(String(n).replace(PARC, '').replace(/\s{2,}/g, ' ').trim()).base || String(n), r = findRule(base);
      return r ? r.nome : base
    }
    const gkey = n => norm(gname(n)).replace(/\s+/g, ' ').trim();
    /* soma por nome: ex. todos os "Financiamento" do período viram uma linha só */
    function catItems(c, ms) {
      const G = new Map();
      const add = (key, n, v, src, sub, id) => { let o = G.get(key); if (!o) { o = { n, v: 0, k: 0, src, sub, id }; G.set(key, o) } o.v = r2(o.v + v); o.k++ };
      ms.forEach(m => {
        SAI.forEach(i => {
          if (isCardRow(i) && hasTx(m, i)) { txOf(m, i).forEach(x => { if (x.c === c) add('c|' + i + '|' + gkey(x.n), gname(x.n), x.v, 'card', x.d || AB[m], i) }); return }
          if (i === 'itau') { if (c === CAT_CARTAO) { const v = val('itau', m); if (v) add('f|itau', TXT.fatura, v, 'fat', MES[m]) } return }
          if (i === 'outs' && hasOut(m)) { outTx(m).forEach(x => { if (x.c === c) add('o|' + gkey(x.n), gname(x.n), x.v, 'out', MES[m]) }); return }
          if (catLinha(i) !== c) return; const v = val(i, m); if (v) add('r|' + i, DEF[i].l, v, 'row', MES[m])
        })
      });
      return [...G.values()].sort((a, b) => b.v - a.v).slice(0, 5)
    }
    function itemSub(x) {
      if (x.src === 'out') return x.k === 1 ? x.sub + ' · Outros' : x.k + ' lançamentos · Outros';
      if (x.src === 'card') return x.k === 1 ? x.sub + ' · ' + DEF[x.id].l : x.k + ' lançamentos · ' + DEF[x.id].l;
      if (x.src === 'fat') return x.k === 1 ? x.sub : x.k + ' faturas';
      return x.k === 1 ? x.sub : x.k + ' meses'
    }
    function top5HTML(c, ms) {
      const it = catItems(c, ms);
      return `<div class="top5">${it.map(x => `<div class="t"><span>${esc(x.n)}<small>${esc(itemSub(x))}</small></span><b>${fmtN(x.v)}</b></div>`).join('')}</div>`
    }
    function catEvo(c) {
      const W = 400, H = 170, pl = 44, pb = 22, pt = 12, gw = (W - pl) / 12, col = esc(CCOL[c] || CCOL.Outros);
      const k = []; for (let m = 0; m < 12; m++) { if (val('totS', m) == null) continue; const e = catTotals([m]).find(x => x[0] === c); k.push([m, e ? e[1].sum : 0]) }
      const nz = k.filter(p => p[1] !== 0).map(p => p[0]); if (!nz.length) return '';
      const lo = Math.min(...nz), hi = Math.max(...nz); for (let j = k.length - 1; j >= 0; j--)if (k[j][0] < lo || k[j][0] > hi) k.splice(j, 1);
      const avg = r2(k.reduce((a, p) => a + p[1], 0) / k.length);
      let mx = Math.max(100, ...k.map(p => p[1])); const step = Math.pow(10, Math.floor(Math.log10(mx))); mx = Math.ceil(mx / step) * step;
      const y = v => pt + (H - pt - pb) * (1 - Math.max(0, v) / mx), x = m => pl + m * gw + gw / 2;
      let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução de ${esc(c)} em ${Y}">`;
      [0, .5, 1].forEach(f => { const v = mx * f; s += `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${nf0.format(v)}</text>` });
      if (typeof ui.focus === 'number' && k.some(p => p[0] === ui.focus)) s += `<rect x="${pl + ui.focus * gw + 2}" y="${pt}" width="${gw - 4}" height="${H - pt - pb}" fill="var(--hl)" rx="4"/>`;
      if (k.length > 1) s += `<line x1="${pl}" x2="${W}" y1="${y(avg)}" y2="${y(avg)}" stroke="${col}" stroke-opacity=".55" stroke-dasharray="4 4"/>`;
      s += `<polyline fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${k.map(p => x(p[0]) + ',' + y(p[1])).join(' ')}"/>`;
      k.forEach(p => s += `<circle cx="${x(p[0])}" cy="${y(p[1])}" r="4.5" fill="${col}"/>`);
      for (let m = 0; m < 12; m++)s += `<text x="${x(m)}" y="${H - 6}" text-anchor="middle">${AB[m]}</text>`;
      k.forEach(p => s += `<rect x="${pl + p[0] * gw}" y="${pt}" width="${gw}" height="${H - pt - pb}" fill="#000" fill-opacity="0" data-tip="${esc(MES[p[0]])}|${esc(c)}: ${fmtR(p[1])}"/>`);
      return `<div class="catev"><h4>Evolução de ${esc(catLbl(c))} em ${Y}</h4><div class="st"><span>Média por mês <b>${fmtR(avg)}</b></span></div>${s}</svg></div>`
    }
    /* composição da reserva no mês m: só linhas com valor (>0), maior primeiro */
    const RESCOL = ['#74A7F5', '#E58A5A', '#4FC3A1', '#E5B94E', '#E287B0', '#9B8CF0', '#7BC96F', '#C7C2B8'];
    function resComp(m) {
      const rc = resCores(), it = RES.map((id, i) => ({ id, nome: DEF[id].l, v: val(id, m), cor: rc[id] || RESCOL[i % RESCOL.length] })).filter(x => typeof x.v === 'number' && x.v > 0);
      const total = r2(it.reduce((a, x) => a + x.v, 0));
      it.forEach(x => x.pct = total ? x.v / total * 100 : 0);
      return { total, itens: it.sort((a, b) => b.v - a.v) }
    }
    function compHTML(m) {
      const c = resComp(m);
      if (!c.itens.length) return `<div class="empty">Sem reservas em ${MES[m].toLowerCase()}.</div>`;
      return `<div class="comp"><div class="ct"><span>Total em ${MES[m].toLowerCase()}</span><b>${moneyH(c.total)}</b></div><div class="seg">${c.itens.map(x => `<i style="flex:${x.v};background:${esc(x.cor)}" data-tip="${esc(x.nome)}|${fmtR(x.v)}|${x.pct.toFixed(1).replace('.', ',')}%"></i>`).join('')}</div><div class="cl">${c.itens.map(x => `<div class="cw"><span class="dot" style="background:${esc(x.cor)}"></span><span class="nm">${esc(x.nome)}</span><span class="pc">${x.pct.toFixed(1).replace('.', ',')}%</span><span class="v">${fmtN(x.v)}</span></div>`).join('')}</div></div>`
    }
    /* evolução de cada reserva no ano (verso do card "Composição da reserva"); cores iguais às da frente */
    function resSeries() {
      const rc = resCores();
      return RES.map((id, i) => ({ id, nome: DEF[id].l, cor: rc[id] || RESCOL[i % RESCOL.length], pts: [...Array(12).keys()].map(m => [m, val(id, m)]).filter(p => typeof p[1] === 'number') }))
        .filter(s => s.pts.some(p => p[1] > 0))
    }
    function resEvoChart() {
      const all = resSeries(), vis = all.filter(s => !ui.resOff.has(s.id)), ms = [...new Set(all.flatMap(s => s.pts.map(p => p[0])))];
      if (ms.length < 2) return `<div class="empty">Preencha as reservas em pelo menos dois meses para ver a evolução.</div>`;
      const W = 720, H = 170, pl = 48, pb = 22, pt = 14, gw = (W - pl) / 12;
      const mx = niceMax(Math.max(100, ...vis.flatMap(s => s.pts.map(p => p[1])))), y = v => pt + (H - pt - pb) * (1 - Math.max(0, v) / mx), x = m => pl + m * gw + gw / 2;
      let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução de cada reserva">`;
      [0, .5, 1].forEach(f => { const v = mx * f; s += `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${nf0.format(v)}</text>` });
      vis.forEach(r => {
        s += `<polyline class="rl" fill="none" stroke="${esc(r.cor)}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${r.pts.map(p => x(p[0]) + ',' + y(p[1])).join(' ')}"/>`;
        r.pts.forEach(p => s += `<circle cx="${x(p[0])}" cy="${y(p[1])}" r="3.5" fill="${esc(r.cor)}"/>`)
      });
      for (let m = 0; m < 12; m++)s += `<text x="${x(m)}" y="${H - 6}" text-anchor="middle">${AB[m]}</text>`;
      ms.sort((a, b) => a - b).forEach(m => { const t = vis.map(r => { const p = r.pts.find(q => q[0] === m); return p ? esc(r.nome) + ': ' + fmtR(p[1]) : '' }).filter(Boolean); if (t.length) s += `<rect x="${pl + m * gw}" y="${pt}" width="${gw}" height="${H - pt - pb}" fill="#000" fill-opacity="0" data-tip="${MES[m]}|${t.join('|')}"/>` });
      const lg = all.map(r => `<button type="button" class="rs-lg${ui.resOff.has(r.id) ? ' off' : ''}" data-act="resTog" data-id="${esc(r.id)}" aria-pressed="${!ui.resOff.has(r.id)}"><i style="background:${esc(r.cor)}"></i>${esc(r.nome)}</button>`).join('');
      return `<div class="chart">${s}</svg></div><div class="rs-leg">${lg}</div>`
    }
    function compFlipHTML(pm) {
      return `<article class="card flip${ui.compFlip ? ' fl' : ''}" data-act="compFlip" role="button" tabindex="0" aria-pressed="${ui.compFlip}" aria-label="Composição da reserva: clique para alternar com a evolução de cada reserva"><div class="flip-in">
<div class="face front"><header><h3>Composição da reserva</h3></header>${compHTML(pm)}</div>
<div class="face back"><header><h3>Evolução de cada reserva</h3></header>${resEvoChart()}</div></div></article>`
    }
    /* vira sem re-renderizar, para a animação rodar */
    function flipComp(el) { ui.compFlip = !ui.compFlip; el.classList.toggle('fl', ui.compFlip); el.setAttribute('aria-pressed', ui.compFlip) }
    const RESPAN = [
      ['rs_kpi', 'grid', 'Indicadores', 'Saldo, entradas, saídas, a pagar e reservas'],
      ['rs_bar', 'chart', 'Entradas e saídas', 'Comparativo mês a mês'],
      ['rs_fin', 'home', 'Financiamento', 'Valor pago, saldo devedor e Raio-X do pago'],
      ['rs_comp', 'vault', 'Composição da reserva', 'Como o saldo do mês se divide entre as contas'],
      ['rs_res', 'chart', 'Evolução', 'Entradas, saídas ou investimentos mês a mês, em um ou mais anos'],
      ['rs_cat', 'tag', 'Gastos por categoria', 'Distribuição das saídas do período'],
      ['rs_orc', 'tag', 'Orçamento', 'Gasto de cada categoria contra o teto do mês'],
      ['rs_emp', 'vault', 'Dinheiro emprestado', 'Quem está devendo, quanto já pagou e quanto falta'],
      ['rs_saude', 'grid', 'Saúde financeira', 'Poupança, cobertura das reservas, custo de vida e financiamento'],
      ['rs_fluxo', 'chart', 'Para onde foi o saldo', 'Quanto sobrou, quanto foi guardado e quanto ficou sem destino'],
      ['rs_proj', 'chart', 'Saldo acumulado', 'Realizado e previsto até dezembro']
    ];
    /* Gastos por categoria: mostra quantas categorias cabem na altura do painel (a que o usuário escolheu na
       grade); as que não cabem ficam no "Ver mais". Sem grade (celular ou antes de medir), as CAT_MAX primeiras */
    const CAT_MAX = 7;
    function catFit() {
      const el = document.querySelector('#dash .dp[data-p="rs_cat"]'), more = el && el.querySelector('.catmore'); if (!more) return;
      const body = el.querySelector('.catbody'), rows = [...el.querySelectorAll('.catlist>.crw')], n = rows.length;
      /* style.display, não [hidden]: .btn e .crw têm display próprio no CSS */
      const vis = (e, on) => { e.style.display = on ? '' : 'none' };
      const show = k => { rows.forEach((r, i) => vis(r, i < k)); vis(more, k < n); more.textContent = ui.catAll ? 'Ver menos' : `Ver mais (${n - k})` };
      if (ui.catAll) { show(n); vis(more, true); return }
      const sized = !mq(MQ.phone) && el.style.height && body.clientHeight > 0;
      if (!sized) { show(Math.min(n, CAT_MAX)); return }
      const over = () => body.scrollHeight - body.clientHeight > 1;
      /* a categoria aberta (evolução e 5 maiores) continua à vista; se nem assim couber, o painel cresce */
      const open = rows.findIndex(r => r.querySelector('[aria-expanded="true"]')), min = Math.max(1, open + 1);
      let k = n; show(k); if (!over()) return;
      k = n - 1; show(k); while (k > min && over()) show(--k)
    }
    /* painel que ainda não foi mostrado nem ocultado pelo usuário segue o padrão da edição (PAN_OFF_PADRAO, se houver); a escolha salva vale sempre */
    const panHidden = k => { const m = S.mods[k]; if (m && m.hidden != null) return !!m.hidden; return !!(window.PAN_OFF_PADRAO && window.PAN_OFF_PADRAO.includes(k)) };
    /* "Painéis visíveis" serve às duas abas com grade: cada quadro tem a sua lista (RESPAN, PATPAN) */
    const panList = () => brd().pans();
    const panelsHTML = () => panList().map(([k, i, t, d]) => `<div class="prow${panHidden(k) ? ' off' : ''}"><span class="pic"><svg class="i" aria-hidden="true"><use href="#i-${i}"/></svg></span><div class="pt"><b>${esc(t)}</b><span>${d}</span></div><button type="button" class="tg" role="switch" aria-checked="${!panHidden(k)}" aria-label="${esc(t)}" data-pv="${k}"></button></div>`).join('');
    const panCount = () => { const L = panList(), n = L.filter(([k]) => !panHidden(k)).length; $('#pansSt').textContent = `${n} de ${L.length} painéis visíveis` };
    function openPans() { $('#pansSub').textContent = `Escolha o que aparece em ${TABTITLE[ui.tab]}. Ocultar não apaga nenhum dado.`; $('#pansList').innerHTML = panelsHTML(); panCount(); $('#pans').showModal() }
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-pv]'); if (!b) return;
      const k = b.dataset.pv, on = b.getAttribute('aria-checked') !== 'true';
      (S.mods[k] = S.mods[k] || {}).hidden = !on;
      b.setAttribute('aria-checked', on); b.closest('.prow').classList.toggle('off', !on);
      if (!on) gridForget(k); panCount(); if (brd().onPan) brd().onPan(); save(); brd().render()
    });
    /* Ano todo: os indicadores somam só o realizado (meses até o corrente; ano passado inteiro; ano futuro nada).
       Os meses seguintes não entram */
    const mesesReais = () => { const n = Y < curY ? 12 : Y > curY ? 0 : now.getMonth() + 1; return [...Array(12).keys()].filter(m => m < n) };
    const somaMeses = (id, ms) => sumN(ms.map(m => val(id, m)));
    function rResumo() {
      const all = ui.focus === 'all', m = all ? null : ui.focus, real = mesesReais();
      const ind = id => all ? somaMeses(id, real) : val(id, m);
      const E = ind('totE'), Sd = ind('totS'), Sl = ind('saldo'), Ab = ind('aberto');
      let lastR = 0; for (let k = 0; k < 12; k++)if (val('totR', k) != null) lastR = k; const pm = all ? lastR : m, P = val('totR', pm);
      let delta = ''; if (!all && m > 0 && val('saldo', m - 1) != null && Sl != null) { const df = r2(Sl - val('saldo', m - 1)); delta = `<b class="${df >= 0 ? 'up' : 'dn'}">${df >= 0 ? '+' : '−'}${fmtR(Math.abs(df))}</b> em relação a ${MES[m - 1].toLowerCase()}` }
      const ms = all ? [...Array(12).keys()] : [m], g = catTotals(ms), tot = g.reduce((a, [, x]) => a + Math.max(x.sum, 0), 0) || 1, CC = c => CCOL[c] || CCOL.Outros;
      const on = k => !panHidden(k), modOn = !(S.mods.res && S.mods.res.hidden), resOn = on('rs_res'), compOn = on('rs_comp') && modOn;
      const kp = {
        saldo: `<div class="kpi main"><div class="l">${all ? 'Saldo de ' + Y + (real.length && real.length < 12 ? ' até ' + MES[real.length - 1].toLowerCase() : '') : 'Saldo de ' + MES[m]}</div><div class="v big ${Sl != null && Sl < 0 ? 'neg' : 'pos'}">${moneyH(Sl)}</div>${delta ? `<div class="n">${delta}</div>` : ''}</div>`,
        ent: `<div class="kpi"><div class="l"><i style="background:var(--in)"></i>Entradas</div><div class="v">${moneyH(E)}</div></div>`,
        sai: `<div class="kpi"><div class="l"><i style="background:var(--out)"></i>Saídas</div><div class="v">${moneyH(Sd)}</div></div>`,
        pag: `<div class="kpi"><div class="l">${all ? 'Em aberto até hoje' : 'Ainda a pagar'}</div><div class="v">${moneyH(Ab)}</div></div>`,
        res: `<div class="kpi"><div class="l">Reservas em ${MES[pm].toLowerCase()}</div><div class="v">${moneyH(P)}</div></div>`
      };
      const kOn = on('rs_kpi'), vis = { rs_k_saldo: kOn, rs_k_ent: kOn, rs_k_sai: kOn, rs_k_pag: kOn, rs_k_res: kOn && modOn, rs_bar: on('rs_bar'), rs_fin: on('rs_fin'), rs_comp: compOn, rs_res: resOn, rs_cat: on('rs_cat'), rs_orc: on('rs_orc'), rs_saude: on('rs_saude'), rs_fluxo: on('rs_fluxo'), rs_proj: on('rs_proj'), rs_emp: on('rs_emp') };
      const panel = (k, inner) => vis[k] ? `<div class="dp" data-p="${k}">${inner}${panelGrip(k, BOARDS.resumo)}</div>` : '';
      const catHTML = () => `<article class="card catcard"><header><h3>Gastos por categoria${all ? '' : ' em ' + MES[m].toLowerCase()}</h3></header><div class="catbody">${g.length ? `<div class="catlist">${g.map(([c, x]) => `<div class="crw"><button class="cr" data-act="topcat" data-c="${esc(c)}" aria-expanded="${ui.tc === c}"><span class="dot" style="background:${esc(CC(c))}"></span><span>${esc(catLbl(c))}${orcSelo(c, all ? mesesReais() : ms)}</span><span class="v">${fmtN(x.sum)}</span><span class="mini"><i style="width:${Math.round(Math.max(x.sum, 0) / tot * 100)}%;background:${esc(CC(c))}"></i></span>${x.card > 0 && x.card < x.sum ? `<span class="sub">${fmtN(x.card)}${TXT.noCartao}</span>` : ''}</button>${ui.tc === c ? catEvo(c) + top5HTML(c, ms) : ''}</div>`).join('')}</div>${g.length > 1 ? `<button type="button" class="btn sm catmore" data-act="catMore" aria-expanded="${!!ui.catAll}">${ui.catAll ? 'Ver menos' : `Ver mais (${g.length - CAT_MAX})`}</button>` : ''}` : `<div class="empty">Sem gastos neste período.</div>`}
  </div></article>`;
      const h = !Object.values(vis).some(Boolean) ? '<div class="empty">Todos os painéis estão ocultos. Use Editar painéis para mostrar de novo.</div>'
        : dashNote() + `<div class="dash${ui.dashEdit ? ' edit' : ''}" id="dash">${panel('rs_k_saldo', kp.saldo)}${panel('rs_k_ent', kp.ent)}${panel('rs_k_sai', kp.sai)}${panel('rs_k_pag', kp.pag)}${panel('rs_k_res', kp.res)}${panel('rs_bar', `<article class="card"><header><h3>Entradas e saídas</h3><div class="legend"><span><i style="background:var(--in)"></i>Entradas</span><span><i style="background:var(--out)"></i>Saídas</span></div></header><div class="chart">${barChart()}</div></article>`)}${panel('rs_fin', finHTML())}${panel('rs_comp', compFlipHTML(pm))}${panel('rs_res', resCardHTML())}${panel('rs_cat', catHTML())}${panel('rs_orc', orcHTML())}${panel('rs_saude', saudeHTML())}${panel('rs_fluxo', fluxoHTML())}${panel('rs_proj', projHTML())}${panel('rs_emp', empHTML())}</div>`;
      $('#view-resumo').innerHTML = h; gridApply(Object.keys(vis).filter(k => vis[k]), BOARDS.resumo); countSaldo(Sl)
    }
    /* a única animação que não vem de um clique: o saldo conta até o valor na primeira abertura */
    let saldoContado = false;
    function countSaldo(to) {
      const el = $('#dash .kpi.main .v.big');
      if (saldoContado || !el || to == null || !window.matchMedia || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      saldoContado = true; const t0 = performance.now();
      const step = t => { const k = Math.min(1, (t - t0) / 900); if (!el.isConnected) return; el.innerHTML = moneyH(k < 1 ? r2(to * (1 - Math.pow(1 - k, 3))) : to); if (k < 1) requestAnimationFrame(step) };
      requestAnimationFrame(step)
    }

;
/* ===== frontend/js/features/orcamento ===== */

    /* ---------- orçamento por categoria: um teto por mês, o mesmo para o ano todo (S.orc = { categoria: teto }) ----------
       Mês em foco: gasto do mês × teto. Ano todo: gasto dos meses realizados × teto × meses realizados. */
    const ORC_ALERTA = .8;
    function orcSet(c, v) { if (v == null || !(v > 0)) delete S.orc[c]; else S.orc[c] = r2(v); save() }
    /* categorias com teto: gasto (o mesmo de Gastos por categoria), teto do período, fração e nível */
    function orcStatus(ms) {
      const g = Object.fromEntries(catTotals(ms)), n = ms.length;
      return Object.entries(S.orc || {}).filter(([, t]) => t > 0).map(([c, t]) => {
        const gasto = g[c] ? g[c].sum : 0, teto = r2(t * n), f = teto > 0 ? gasto / teto : 0;
        return { c, gasto, teto, f, nivel: f >= 1 ? 'over' : f >= ORC_ALERTA ? 'warn' : 'ok' }
      }).sort((a, b) => b.f - a.f || a.c.localeCompare(b.c))
    }
    const orcMs = () => ui.focus === 'all' ? mesesReais() : [ui.focus];
    /* selo de alerta ao lado da categoria em Gastos por categoria (só a partir de 80% do teto) */
    function orcSelo(c, ms) {
      const x = orcStatus(ms).find(o => o.c === c); if (!x || x.nivel === 'ok') return '';
      return ` <span class="orc-tag ${x.nivel}" title="${x.nivel === 'over' ? 'Acima do teto' : 'Perto do teto'}: ${fmtR(x.gasto)} de ${fmtR(x.teto)}">${Math.round(x.f * 100)}%</span>`
    }
    function orcHTML() {
      const ms = orcMs(), all = ui.focus === 'all', st = orcStatus(ms);
      const per = all ? (ms.length ? ` · teto × ${ms.length} ${ms.length > 1 ? 'meses' : 'mês'}` : '') : '';
      let h = `<article class="card orc"><header><h3>Orçamento${all ? '' : ' em ' + MES[ui.focus].toLowerCase()}</h3><span class="sub">${per ? per.slice(3) : ''}</span><div class="fin-acts"><button class="ib" data-act="orcEdit" title="Definir tetos por categoria" aria-label="Definir tetos por categoria"><svg class="i" aria-hidden="true"><use href="#i-edit"/></svg></button></div></header>`;
      if (!st.length) return h + `<div class="fin-empty"><p>Defina um teto por mês para as categorias e acompanhe aqui quanto já foi gasto.</p><button class="btn primary sm" data-act="orcEdit">Definir tetos</button></div></article>`;
      if (!ms.length) return h + `<div class="fin-empty"><p>Nenhum mês de ${Y} aconteceu ainda.</p></div></article>`;
      return h + `<div class="orc-list">${st.map(x => {
        const pct = Math.round(x.f * 100), rest = r2(x.teto - x.gasto);
        const sub = x.nivel === 'over' ? `<b>${fmtR(Math.abs(rest))} acima do teto</b>` : `${pct}% · resta ${fmtR(rest)}`;
        return `<div class="orc-row ${x.nivel}"><div class="orc-top"><span class="dot" style="background:${esc(CCOL[x.c] || CCOL.Outros)}"></span><span class="nm">${esc(catLbl(x.c))}</span><span class="v">${fmtN(x.gasto)}<small> de ${fmtN(x.teto)}</small></span></div>`
          + `<div class="orc-bar" role="meter" aria-label="${esc(x.c)}: ${pct}% do teto" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(pct, 100)}"><i style="width:${Math.min(100, x.f * 100)}%"></i></div><div class="orc-sub">${sub}</div></div>`
      }).join('')}</div></article>`
    }
    /* o lápis abre a Categorização na aba das categorias, onde fica o teto */
    function orcEditar() { ui.catPane = '1'; refreshCatModal(); $('#cat').showModal(); $('#catBody .orc-in')?.focus() }

;
/* ===== frontend/js/features/indicadores ===== */

    /* ---------- saúde financeira, para onde foi o saldo e saldo acumulado (realizado × previsto) ----------
       Período: o mês em foco ou, no Ano todo, os meses realizados (mesesReais em resumo.html).
       Despesas fixas = linhas de Saídas que não são cartão nem "Outros". */
    const fixasIds = () => SAI.filter(i => !isCardRow(i) && i !== 'outs');
    const indMs = () => ui.focus === 'all' ? mesesReais() : [ui.focus];
    const mediaDe = (f, ms) => { const a = ms.map(f).filter(v => v != null); return a.length ? r2(a.reduce((x, y) => x + y, 0) / a.length) : null };
    const fixasMes = m => sumN(fixasIds().map(i => val(i, m)));
    /* valor de uma linha num mês de outro ano (mesma troca de estado de saldoAnt/prevVal). Um ano que veio da
       planilha só tem as linhas com valor: as que faltam ganham meses vazios, senão os totais desse ano quebrariam */
    function valAno(y, id, m) {
      const s = DB.years[y]; if (!s) return null; if (s === S) return val(id, m);
      s.vals = s.vals || {}; ['tx', 'outx', 'outex'].forEach(k => { if (!Array.isArray(s[k])) s[k] = [] });
      Object.keys(DEF).forEach(k => { if (DEF[k].k === 'in' && !Array.isArray(s.vals[k])) s.vals[k] = Array(12).fill(null) });
      const cur = S; let v = null;
      try { S = s; v = val(id, m) } catch (e) { v = null } finally { S = cur }
      return v
    }

    /* ---------- saúde financeira ---------- */
    function indPoupanca(ms) { const e = somaMeses('totE', ms), s = somaMeses('saldo', ms); return e > 0 && s != null ? s / e : null }
    /* reservas no último mês preenchido até o fim do período ÷ média mensal das despesas fixas */
    function indCobertura(ms) {
      if (!ms.length) return null;
      let r = null; for (let k = Math.max(...ms); k >= 0 && r == null; k--) r = val('totR', k);
      const f = mediaDe(fixasMes, ms);
      return r != null && f > 0 ? r / f : null
    }
    const indCustoVida = ms => mediaDe(m => val('totS', m), ms);
    /* parcela do financiamento ÷ entradas; sem a linha Financiamento, a parcela atual do contrato cadastrado */
    function indFinanciamento(ms) {
      const e = somaMeses('totE', ms); if (!(e > 0)) return null;
      let f = isDel('fin') ? null : somaMeses('fin', ms);
      if (f == null && typeof finCfg === 'function') { const c = finCfg(); if (c) { const st = finEstado(c); if (st.atual) f = r2(st.atual.parcela * ms.length) } }
      return f == null ? null : f / e
    }
    const fmtMeses = v => { const r = Math.round(v * 10) / 10; return String(r).replace('.', ',') + (r >= 2 ? ' meses' : ' mês') };
    const periodoTxt = ms => !ms.length ? 'nenhum mês ainda' : ms.length === 1 ? MES[ms[0]].toLowerCase() : `${AB[ms[0]].toLowerCase()} a ${AB[ms[ms.length - 1]].toLowerCase()}`;
    function saudeHTML() {
      const ms = indMs(), p = indPoupanca(ms), cob = indCobertura(ms), cv = indCustoVida(ms), fi = indFinanciamento(ms);
      const it = (l, v, n, t, cls = '') => `<div class="sau-it" title="${t}"><span class="l">${l}</span><b class="${cls}">${v}</b><small>${n}</small></div>`;
      return `<article class="card sau"><header><h3>Saúde financeira</h3><span class="sub">${periodoTxt(ms)}</span></header><div class="sau-grid">`
        + it('Taxa de poupança', fmtP(p), 'da renda sobrou', 'Saldo ÷ entradas no período', p == null ? '' : p < 0 ? 'neg' : 'pos')
        + it('Cobertura das reservas', cob == null ? '–' : fmtMeses(cob), 'de despesas fixas', 'Total das reservas ÷ média mensal das despesas fixas (Saídas sem cartões e Outros)')
        + it('Custo de vida', fmtR(cv), 'média por mês', 'Média mensal das saídas no período')
        + it('Financiamento', fmtP(fi), 'da renda', 'Parcela do financiamento ÷ entradas no período')
        + `</div></article>`
    }

    /* ---------- para onde foi o saldo: sobrou, guardado (variação das reservas) e sem destino ---------- */
    /* total das reservas no mês anterior; em janeiro, dezembro do ano anterior */
    const totRAnterior = m => m > 0 ? val('totR', m - 1) : valAno(Y - 1, 'totR', 11);
    function guardado(m) { const a = val('totR', m), b = totRAnterior(m); return a == null || b == null ? null : r2(a - b) }
    function semDestino(m) { const s = val('saldo', m), g = guardado(m); return s == null || g == null ? null : r2(s - g) }
    /* saldo que vem do ano anterior: o acumulado de todos os anos anteriores cadastrados */
    function saldoInicial(y = Y) {
      if (!DB.years[y - 1]) return 0;
      let t = 0; for (let m = 0; m < 12; m++) t += valAno(y - 1, 'saldo', m) || 0;
      return r2(saldoInicial(y - 1) + t)
    }
    function acumulado(m, base = saldoInicial()) { let t = base; for (let k = 0; k <= m; k++) t += val('saldo', k) || 0; return r2(t) }
    function fluxoHTML() {
      const real = mesesReais(), all = ui.focus === 'all', fm = all ? (real.length ? real[real.length - 1] : null) : ui.focus;
      const base = saldoInicial(), temAnt = !!DB.years[Y - 1];
      const d = [...Array(12).keys()].map(m => ({ m, s: val('saldo', m), g: guardado(m), x: semDestino(m) }));
      let h = `<article class="card flx"><header><h3>Para onde foi o saldo</h3><div class="legend"><span><i style="background:var(--in)"></i>Sobrou</span><span><i style="background:var(--accent)"></i>Guardado</span><span><i style="background:var(--warn)"></i>Sem destino</span></div></header>`;
      h += `<div class="flx-top"><div><span>Acumulado${fm == null ? '' : ' até ' + MES[fm].toLowerCase()}</span><b class="${fm != null && acumulado(fm, base) < 0 ? 'neg' : ''}">${fm == null ? fmtR(base) : fmtR(acumulado(fm, base))}</b></div>${temAnt ? `<div><span>Veio de ${Y - 1}</span><b class="${base < 0 ? 'neg' : ''}">${fmtR(base)}</b></div>` : ''}`;
      if (!all) { const x = d[ui.focus]; h += `<div><span>Em ${MES[ui.focus].toLowerCase()}</span><b>${fmtR(x.s)} · ${fmtR(x.g)} · ${fmtR(x.x)}</b></div>` }
      h += `</div>`;
      if (!d.some(x => x.s != null || x.g != null)) return h + `<div class="empty">Preencha entradas, saídas e reservas para ver para onde foi o saldo.</div></article>`;
      /* barras agrupadas por mês, com eixo no zero (valores negativos descem) */
      const W = 720, H = 300, pl = 56, pb = 22, pt = 10, gw = (W - pl) / 12, vs = d.flatMap(x => [x.s, x.g, x.x]).filter(v => v != null);
      let mx = Math.max(100, ...vs), mn = Math.min(0, ...vs); const step = Math.pow(10, Math.floor(Math.log10(Math.max(mx, -mn)))); mx = Math.ceil(mx / step) * step; mn = Math.floor(mn / step) * step;
      const y = v => pt + (H - pt - pb) * (mx - v) / (mx - mn || 1);
      let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sobrou, guardado e sem destino por mês">`;
      [mx, 0, mn].filter((v, i, a) => a.indexOf(v) === i).forEach(v => { s += `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${nf0.format(v)}</text>` });
      d.forEach(x => {
        const gx = pl + x.m * gw, bw = gw * .22, sel = ui.focus === x.m;
        if (sel) s += `<rect class="col-on" x="${gx + 2}" y="${pt}" width="${gw - 4}" height="${H - pt - pb}" rx="6"/>`;
        [[x.s, 'var(--in)'], [x.g, 'var(--accent)'], [x.x, 'var(--warn)']].forEach(([v, c], i) => {
          if (v == null) return; const a = y(Math.max(v, 0)), b = y(Math.min(v, 0));
          s += `<rect x="${gx + gw * .14 + i * bw}" y="${a}" width="${bw - 1}" height="${Math.max(1, b - a)}" rx="2" fill="${c}"/>`
        });
        s += `<text x="${gx + gw / 2}" y="${H - 6}" text-anchor="middle"${sel ? ' class="on"' : ''}>${AB[x.m]}</text>`;
        s += `<rect x="${gx}" y="${pt}" width="${gw}" height="${H - pt - pb}" fill="#000" fill-opacity="0" class="mcol" data-act="focus" data-f="${x.m}" data-tip="${MES[x.m]}|Sobrou: ${fmtR(x.s)}|Guardado: ${fmtR(x.g)}|Sem destino: ${fmtR(x.x)}|Acumulado: ${fmtR(acumulado(x.m, base))}"/>`
      });
      return h + `<div class="chart">${s}</svg></div></article>`
    }

    /* ---------- saldo acumulado: realizado (linha cheia) e previsto até dezembro (tracejado) ---------- */
    /* mês tem célula de Entradas/Saídas com valor marcada como não confirmada? */
    const mesUnc = m => Object.keys(S.unc || {}).some(k => { const [id, mm] = k.split('|'); return +mm === m && (ENT.includes(id) || SAI.includes(id)) && val(id, m) != null });
    function projSerie() {
      const n = mesesReais().length, base = saldoInicial(), media = mediaDe(m => val('saldo', m), mesesReais());
      let acc = base; const pts = [];
      for (let m = 0; m < 12; m++) {
        let s = val('saldo', m), est = false;
        if (m >= n && s == null && media != null) { s = media; est = true }
        acc = r2(acc + (s || 0));
        pts.push({ m, v: acc, prev: m >= n, est, unc: mesUnc(m) })
      }
      return { pts, n, base, vazio: base === 0 && media == null && !pts.some(p => !p.est && val('saldo', p.m) != null) }
    }
    function projHTML() {
      const { pts, n, base, vazio } = projSerie(), fim = pts[11].v;
      let h = `<article class="card prj"><header><h3>Saldo acumulado: realizado e previsto</h3><div class="legend"><span><i class="prj-l"></i>Realizado</span><span><i class="prj-l tr"></i>Previsto</span></div></header>`;
      if (vazio) return h + `<div class="empty">Preencha entradas e saídas para ver o saldo acumulado do ano.</div></article>`;
      const W = 720, H = 300, pl = 56, pb = 22, pt = 12, gw = (W - pl) / 12, vs = [base, ...pts.map(p => p.v)];
      const ax = niceTicks(Math.min(0, ...vs), Math.max(0, ...vs) || 100), mx = ax.hi, mn = ax.lo;
      const y = v => pt + (H - pt - pb) * (mx - v) / (mx - mn || 1), x = m => pl + m * gw + gw / 2;
      let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Saldo acumulado do ano, realizado e previsto">`;
      ax.ticks.forEach(v => { s += `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end">${nf0.format(v)}</text>` });
      if (mn < 0) s += `<line x1="${pl}" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line2)"/>`;
      if (typeof ui.focus === 'number') s += `<rect class="col-on" x="${pl + ui.focus * gw + 2}" y="${pt}" width="${gw - 4}" height="${H - pt - pb}" rx="6"/>`;
      const P = p => x(p.m) + ',' + y(p.v), real = pts.slice(0, n), prev = pts.slice(Math.max(0, n - 1));
      if (real.length > 1) s += `<polyline class="prj-real" fill="none" points="${real.map(P).join(' ')}"/>`;
      if (n < 12 && prev.length > 1) s += `<polyline class="prj-prev" fill="none" points="${prev.map(P).join(' ')}"/>`;
      pts.forEach(p => s += `<circle class="${p.unc || p.est ? 'oco' : p.prev ? 'pv' : ''}" cx="${x(p.m)}" cy="${y(p.v)}" r="4"/>`);
      for (let m = 0; m < 12; m++) s += `<text x="${x(m)}" y="${H - 6}" text-anchor="middle"${ui.focus === m ? ' class="on"' : ''}>${AB[m]}</text>`;
      pts.forEach(p => { const nota = [p.prev ? 'previsto' : 'realizado', p.est ? 'estimado pela média' : '', p.unc ? 'inclui valores não confirmados' : ''].filter(Boolean).join(' · ');
        s += `<rect x="${pl + p.m * gw}" y="${pt}" width="${gw}" height="${H - pt - pb}" fill="#000" fill-opacity="0" class="mcol" data-act="focus" data-f="${p.m}" data-tip="${MES[p.m]}|Acumulado: ${fmtR(p.v)}|${nota}"/>` });
      const rod = n >= 12 ? `Saldo acumulado em 31/12: <b class="${fim < 0 ? 'neg' : ''}">${fmtR(fim)}</b>` : `Previsto para 31/12: <b class="${fim < 0 ? 'neg' : ''}">${fmtR(fim)}</b>`;
      return h + `<div class="chart">${s}</svg></div><p class="prj-rod">${rod}${base ? ` · começou o ano com ${fmtR(base)}` : ''}</p></article>`
    }

;
/* ===== frontend/js/features/painel-grade ===== */

    /* ---------- painéis do Resumo: grade arrastável (sem sobreposição) ---------- */
    const GRID = { cols: 12, row: 10, gap: 16 };
    const GRID_DEF = {
      rs_k_saldo: { x: 0, y: 0, w: 4, h: 6 },
      rs_k_ent: { x: 4, y: 0, w: 2, h: 6 },
      rs_k_sai: { x: 6, y: 0, w: 2, h: 6 },
      rs_k_pag: { x: 8, y: 0, w: 2, h: 6 },
      rs_k_res: { x: 10, y: 0, w: 2, h: 6 },
      rs_bar: { x: 0, y: 6, w: 5, h: 13 },
      rs_fin: { x: 5, y: 6, w: 4, h: 13 },
      rs_cat: { x: 9, y: 6, w: 3, h: 27 },
      rs_comp: { x: 0, y: 19, w: 4, h: 14 },
      rs_res: { x: 4, y: 19, w: 5, h: 14 },
      rs_saude: { x: 0, y: 33, w: 6, h: 11 },
      rs_orc: { x: 6, y: 33, w: 6, h: 16 },
      rs_proj: { x: 0, y: 44, w: 6, h: 18 },
      rs_fluxo: { x: 6, y: 49, w: 6, h: 19 },
      rs_emp: { x: 0, y: 62, w: 6, h: 12 }
    };
    const GRID_MIN = { rs_bar: { w: 4, h: 9 }, rs_fin: { w: 3, h: 9 }, rs_cat: { w: 3, h: 6 }, rs_comp: { w: 3, h: 10 }, rs_res: { w: 4, h: 9 }, rs_orc: { w: 3, h: 8 }, rs_saude: { w: 4, h: 9 }, rs_fluxo: { w: 4, h: 12 }, rs_proj: { w: 4, h: 11 }, rs_emp: { w: 3, h: 8 } };
    /* cada indicador é um painel da grade; o toggle "Indicadores" (rs_kpi) mostra/esconde os cinco */
    const KPI_PANELS = { rs_k_saldo: 'Saldo', rs_k_ent: 'Entradas', rs_k_sai: 'Saídas', rs_k_pag: 'Ainda a pagar', rs_k_res: 'Reservas' };

    /* um quadro por aba com grade: layout de fábrica, mínimos, onde guarda e como re-renderiza.
       A aba Reservas e patrimônio registra o seu em patrimonio.html */
    const gridLoad = key => { try { const j = JSON.parse(localStorage.getItem(key)); const g = j && j.grid && typeof j.grid === 'object' && !j.grid.rs_kpi ? j.grid : {}; return { grid: g } } catch (e) { return { grid: {} } } };
    const BOARDS = {
      resumo: { def: () => GRID_DEF, min: GRID_MIN, key: 'cf-resumo-grade', root: '#dash', view: '#view-resumo', render: () => rResumo(), fit: () => catFit(), pans: () => RESPAN, title: id => KPI_PANELS[id] || (RESPAN.find(p => p[0] === id) || [])[2] }
    };
    BOARDS.resumo.prefs = gridLoad(BOARDS.resumo.key); BOARDS.resumo.cur = {};
    const brd = () => BOARDS[ui.tab] || BOARDS.resumo;
    const gridMin = id => { for (const b of Object.values(BOARDS)) if (b.min[id]) return b.min[id]; return { w: 2, h: 4 } };
    const gridClamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const gridHit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    const gridBottom = L => Object.values(L).reduce((a, r) => Math.max(a, r.y + r.h), 0);

    /* Acomoda os painéis: o movido fica onde foi solto; quem colide desce, e o resto sobe até encostar.
       Sempre parte do layout recebido, então arrastar de volta devolve tudo ao lugar. */
    function gridResolve(layout, movedId, to, cols = GRID.cols) {
      const L = {}; Object.keys(layout).forEach(k => L[k] = { ...layout[k] });
      const fix = (id, r) => { const mn = gridMin(id); r.w = gridClamp(Math.round(r.w) || 1, Math.min(mn.w, cols), cols); r.h = Math.max(Math.round(r.h) || 1, mn.h); r.x = gridClamp(Math.round(r.x) || 0, 0, cols - r.w); r.y = Math.max(0, Math.round(r.y) || 0) };
      const placed = [];
      if (movedId && L[movedId]) { Object.assign(L[movedId], to || {}); fix(movedId, L[movedId]); placed.push(L[movedId]) }
      Object.keys(L).filter(k => k !== movedId).sort((a, b) => L[a].y - L[b].y || L[a].x - L[b].x).forEach(k => {
        const it = L[k]; fix(k, it); let hit;
        while ((hit = placed.find(p => gridHit(it, p)))) it.y = hit.y + hit.h;
        while (it.y > 0) { it.y--; if (placed.some(p => gridHit(it, p))) { it.y++; break } }
        placed.push(it)
      });
      return L
    }
    const gridCompact = L => gridResolve(L, null);

    /* preferências do aparelho (posição dos painéis), uma por quadro */
    const gridSavePrefs = (b = brd()) => { try { localStorage.setItem(b.key, JSON.stringify(b.prefs)) } catch (e) { } };
    function gridForget(id, b = brd()) { (id === 'rs_kpi' ? Object.keys(KPI_PANELS) : [id]).forEach(k => delete b.prefs.grid[k]); gridSavePrefs(b) }

    /* layout dos painéis visíveis: guardado, ou de fábrica; painel que volta entra no fim */
    function gridLayout(vis, b = brd()) {
      const base = {}, st = b.prefs.grid, miss = [], def = b.def();
      vis.forEach(id => { const r = st[id]; if (r && [r.x, r.y, r.w, r.h].every(Number.isFinite)) base[id] = { x: r.x, y: r.y, w: r.w, h: r.h }; else miss.push(id) });
      const custom = Object.keys(base).length > 0;
      miss.forEach(id => { const d = { ...def[id] }; if (custom) { d.y = gridBottom(base) } base[id] = d });
      return gridCompact(base)
    }
    let gdrag = null;

    /* faixas de largura (as mesmas de base.html): ≥1200 grade de 12 colunas e edição livre;
       600–1199 a grade reflui para 6 colunas só na tela (o layout guardado continua o de 12); <600 empilha */
    const MQ = { phone: '(max-width:599px)', wide: '(min-width:1200px)' };
    const mq = q => !!(window.matchMedia && matchMedia(q).matches);
    const gridCols = () => mq(MQ.wide) ? GRID.cols : 6;
    const gridEditable = () => gridCols() === GRID.cols;
    /* 12 → 6 colunas: mantém a ordem de leitura; painel largo ocupa a linha toda, o resto fica em dupla */
    function gridReflow(L, cols = 6) {
      const R = {}, rows = []; let cx = 0, cy = 0, rowH = 0;
      Object.keys(L).sort((a, b) => L[a].y - L[b].y || L[a].x - L[b].x).forEach(id => {
        /* indicadores: o saldo ganha a linha, os outros ficam em dupla e mais baixos */
        const kpi = id in KPI_PANELS, r = L[id], w = r.w >= 5 || id === 'rs_k_saldo' ? cols : Math.min(cols, Math.max(3, gridMin(id).w)), h = kpi && id !== 'rs_k_saldo' ? Math.min(r.h, 5) : r.h;
        if (cx + w > cols) { cx = 0; cy += rowH; rowH = 0 }
        if (!cx) rows.push([]); rows[rows.length - 1].push(id);
        R[id] = { x: cx, y: cy, w, h }; cx += w; rowH = Math.max(rowH, h)
      });
      /* quem ficou sozinho na linha ocupa a linha toda, sem meia linha vazia ao lado */
      rows.forEach(r => { if (r.length === 1) Object.assign(R[r[0]], { x: 0, w: cols }) });
      return gridResolve(R, null, null, cols)
    }
    const gridView = b => gridCols() === GRID.cols ? b.cur : gridReflow(b.cur, gridCols());
    /* aviso do modo de edição fora do desktop (o CSS só mostra na meia tela) */
    const dashNote = () => ui.dashEdit ? '<p class="dash-note">Amplie a janela para arrastar e redimensionar os painéis. Painéis visíveis e Restaurar layout funcionam em qualquer tamanho.</p>' : dashExtras();
    /* painéis que a edição esconde por padrão (PAN_OFF_PADRAO) e o usuário ainda não mexeu: avisa quantos e dá o caminho para mostrar */
    function dashExtras() {
      const L = window.PAN_OFF_PADRAO || [], n = ui.tab === 'resumo' ? L.filter(k => !(S.mods[k] && S.mods[k].hidden != null)).length : 0;
      return n ? `<p class="dash-extra">${n} ${n > 1 ? 'painéis extras estão ocultos' : 'painel extra está oculto'} para deixar o Resumo mais leve. <button type="button" class="btn sm" data-act="pans">Escolher painéis</button></p>` : ''
    }

    function gridMetrics(root, cols = gridCols()) { const W = root.clientWidth, colW = (W - GRID.gap * (cols - 1)) / cols; return { W, colW, sx: colW + GRID.gap, sy: GRID.row + GRID.gap } }
    const gridRect = (r, m) => ({ left: r.x * m.sx, top: r.y * m.sy, width: r.w * m.sx - GRID.gap, height: r.h * m.sy - GRID.gap });
    function gridPlace(el, r, m) { const b = gridRect(r, m); el.style.width = b.width + 'px'; el.style.height = b.height + 'px'; el.style.transform = `translate3d(${b.left}px,${b.top}px,0)` }
    function gridPaint(L, skip, b = brd()) {
      const root = $(b.root); if (!root) return;
      const rank = Object.keys(L).sort((a, b) => L[a].y - L[b].y || L[a].x - L[b].x);
      root.querySelectorAll('.dp').forEach(el => { el.style.order = rank.indexOf(el.dataset.p) });
      const m = gridMetrics(root); if (m.W <= 0 || mq(MQ.phone)) return;
      root.style.setProperty('--sx', m.sx + 'px'); root.style.setProperty('--sy', m.sy + 'px');
      root.querySelectorAll('.dp').forEach(el => { const r = L[el.dataset.p]; if (r && el.dataset.p !== skip) gridPlace(el, r, m) });
      const ph = root.querySelector('.dp-ph'); if (ph && skip && L[skip]) gridPlace(ph, L[skip], m);
      root.style.height = Math.max(gridBottom(L) * m.sy - GRID.gap, 0) + 'px'
    }
    /* painel nunca rola: o que rolaria dentro dele (GRID_FIT) faz o painel crescer só na tela,
       empurrando quem está embaixo; o layout guardado não muda (ao recolher, volta ao tamanho escolhido) */
    const GRID_FIT = '.catbody,.comp,.fin-body,.res-list,.wrap,.orc-list,.sau-grid';
    /* painéis de lista: a altura acompanha o conteúdo nos dois sentidos (encolhe quando há poucas linhas).
       Gastos por categoria não entra: guarda a altura escolhida e mostra as categorias que cabem nela (catFit) */
    const GRID_AUTO = new Set(['rs_orc', 'rs_emp']);
    function gridGrow(L, need, cols = GRID.cols) {
      const R = {}; let up = false;
      Object.keys(L).forEach(k => { R[k] = { ...L[k] }; if (need[k] && need[k] !== R[k].h && (need[k] > R[k].h || GRID_AUTO.has(k))) { R[k].h = need[k]; up = true } });
      return up ? gridResolve(R, null, null, cols) : L
    }
    /* linhas de grade que cada painel precisa para o conteúdo caber; indicadores já se ajustam sozinhos (cqw/cqh) */
    function gridNeed(root, L, m) {
      const need = {};
      root.querySelectorAll('.dp').forEach(el => {
        const id = el.dataset.p; if (!L[id] || id in KPI_PANELS) return;
        if (GRID_AUTO.has(id)) { const h0 = el.style.height; el.style.height = 'auto'; const nat = el.offsetHeight; el.style.height = h0; if (nat > 0) need[id] = Math.ceil((nat + GRID.gap) / m.sy); return }
        let extra = 0; el.querySelectorAll(GRID_FIT).forEach(s => { extra = Math.max(extra, s.scrollHeight - s.clientHeight) });
        if (extra > 1) need[id] = Math.ceil((el.offsetHeight + extra + GRID.gap) / m.sy)
      });
      return need
    }
    /* sem buracos: depois de acomodar, cada painel (menos os indicadores) estica para baixo até encostar
       no primeiro painel abaixo dele ou no fim da grade. Só na tela: o layout guardado não muda */
    function gridFill(L) {
      const R = {}, end = gridBottom(L); Object.keys(L).forEach(k => R[k] = { ...L[k] });
      Object.keys(R).forEach(k => {
        if (k in KPI_PANELS) return; const r = L[k], low = r.y + r.h; let floor = end;
        Object.keys(L).forEach(o => { const p = L[o]; if (o !== k && p.y >= low && p.x < r.x + r.w && p.x + p.w > r.x) floor = Math.min(floor, p.y) });
        if (floor > low) R[k].h = floor - r.y
      });
      return R
    }
    /* sem animação: primeira pintura e mudança de largura da janela acompanham direto */
    function gridSnap(L, b = brd()) {
      const r = $(b.root); if (!r) return; r.classList.add('still'); gridPaint(L, null, b); b.view = L;
      /* crescer pode mudar a quebra do texto: confere de novo, no máximo três vezes */
      if (b.fit) b.fit();
      for (let i = 0; i < 3 && !mq(MQ.phone); i++) {
        const m = gridMetrics(r); if (m.W <= 0) break;
        const nx = gridGrow(b.view, gridNeed(r, b.view, m), gridCols()); if (nx === b.view) break;
        b.view = nx; gridPaint(b.view, null, b)
      }
      gridPaint(gridFill(b.view), null, b); if (b.fit) b.fit();
      void r.offsetWidth; requestAnimationFrame(() => r.classList.remove('still'))
    }
    function gridApply(vis, b = brd()) { b.cur = gridLayout(vis, b); gridSnap(gridView(b), b) }
    function gridCommit(L) { const b = brd(); b.cur = L; b.prefs.grid = {}; Object.keys(L).forEach(k => b.prefs.grid[k] = { ...L[k] }); gridSavePrefs(b) }

    /* alça de cada painel (só aparece no modo de edição) */
    const panelGrip = (id, b = brd()) => { const t = esc(b.title(id) || 'painel'); return `<button type="button" class="dp-grip" data-p="${id}" aria-label="Mover ${t}: setas movem, Shift e setas redimensionam"><svg class="i" aria-hidden="true"><use href="#i-move"/></svg>${t}</button><div class="dp-ov"></div><span class="dp-rz" aria-hidden="true"></span>` };

    /* ---------- arrastar / redimensionar painel ---------- */
    function startPanelDrag(e, h) {
      const el = h.closest('.dp'), root = el.parentNode, id = el.dataset.p, rz = h.classList.contains('dp-rz');
      const b = brd(), cur = b.view || b.cur; if (!cur[id]) return; e.preventDefault(); try { h.setPointerCapture(e.pointerId) } catch (x) { }
      const r = el.getBoundingClientRect(), ph = document.createElement('div'); ph.className = 'dp-ph'; root.insertBefore(ph, root.firstChild);
      gdrag = { id, el, root, rz, snap: cur, cur, key: '', px: e.clientX, py: e.clientY, gx: rz ? e.clientX - r.right : e.clientX - r.left, gy: rz ? e.clientY - r.bottom : e.clientY - r.top, raf: 0, ph };
      el.classList.add('lift'); root.classList.add('moving'); document.body.classList.add('dragging');
      gridPlace(ph, cur[id], gridMetrics(root)); gdragFrame()
    }
    function gdragFrame() {
      const g = gdrag; if (!g) return; g.raf = 0;
      const m = gridMetrics(g.root), cr = g.root.getBoundingClientRect(), s = g.snap[g.id], b0 = gridRect(s, m); let to;
      if (!g.rz) {
        const left = gridClamp(g.px - cr.left - g.gx, 0, Math.max(0, m.W - b0.width)), top = Math.max(0, g.py - cr.top - g.gy);
        g.el.style.transform = `translate3d(${left}px,${top}px,0)`;
        to = { x: Math.round(left / m.sx), y: Math.round(top / m.sy) }
      } else {
        const mn = gridMin(g.id), width = gridClamp(g.px - g.gx - cr.left - b0.left, mn.w * m.sx - GRID.gap, (GRID.cols - s.x) * m.sx - GRID.gap), height = Math.max(g.py - g.gy - cr.top - b0.top, mn.h * m.sy - GRID.gap);
        g.el.style.width = width + 'px'; g.el.style.height = height + 'px';
        to = { w: Math.round((width + GRID.gap) / m.sx), h: Math.round((height + GRID.gap) / m.sy) }
      }
      const key = Object.values(to).join(',');
      if (key !== g.key) { g.key = key; g.cur = gridResolve(g.snap, g.id, to); gridPaint(g.cur, g.id) }
    }
    const gdragAsk = () => { if (gdrag && !gdrag.raf) gdrag.raf = requestAnimationFrame(gdragFrame) };
    /* rola a página quando o painel chega perto da borda */
    function gdragScroll() {
      const g = gdrag; if (!g) return;
      const dy = g.py < 70 ? -Math.ceil((70 - g.py) / 5) : g.py > innerHeight - 70 ? Math.ceil((g.py - innerHeight + 70) / 5) : 0;
      if (dy) { const s = document.scrollingElement || document.documentElement; s.scrollTop += dy; gdragAsk() }
      g.scroll = requestAnimationFrame(gdragScroll)
    }
    function endPanelDrag(ok) {
      const g = gdrag; if (!g) return; if (ok) gdragFrame(); gdrag = null; cancelAnimationFrame(g.raf); cancelAnimationFrame(g.scroll);
      g.el.classList.remove('lift'); g.root.classList.remove('moving'); document.body.classList.remove('dragging'); g.ph.remove(); void g.el.offsetWidth;
      const L = ok ? gridCompact(g.cur) : g.snap; if (ok) gridCommit(L); gridSnap(L)
    }

    document.addEventListener('pointerdown', e => {
      if (!ui.dashEdit || !gridEditable() || e.button > 0 || !e.target.closest) return;
      const h = e.target.closest('.dp-grip,.dp-ov,.dp-rz'); if (h) { startPanelDrag(e, h); if (gdrag) gdrag.scroll = requestAnimationFrame(gdragScroll) }
    });
    document.addEventListener('pointermove', e => {
      if (gdrag) { gdrag.px = e.clientX; gdrag.py = e.clientY; gdragAsk() }
    });
    document.addEventListener('pointerup', e => { if (gdrag) { gdrag.px = e.clientX; gdrag.py = e.clientY } endPanelDrag(true) });
    document.addEventListener('pointercancel', () => { endPanelDrag(false) });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && gdrag) { endPanelDrag(false); return }
      const gr = e.target.closest && e.target.closest('.dp-grip'); if (!gr || !ui.dashEdit || !gridEditable() || !/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
      e.preventDefault(); const id = gr.dataset.p, b = brd(), cur = b.view || b.cur, r = cur[id]; if (!r) return;
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      gridCommit(gridCompact(gridResolve(cur, id, e.shiftKey ? { w: r.w + dx, h: r.h + dy } : { x: r.x + dx, y: r.y + dy }))); gridSnap(b.cur);
      document.querySelector(`.dp-grip[data-p="${id}"]`)?.focus()
    });

    /* modo de edição e restauração */
    function toggleDashEdit(on) { ui.dashEdit = on === undefined ? !ui.dashEdit : on; renderMonths(); brd().render() }
    function resetDash() { const b = brd(); b.prefs = { grid: {} }; gridSavePrefs(b); b.render(); toast('Layout restaurado') }
    let gridW = 0;
    const gridRO = () => { const r = $(brd().root), w = r ? r.clientWidth : 0; if (gdrag || w === gridW) return; gridW = w; gridSnap(gridView(brd())) };
    const gridWatch = sel => { if (typeof ResizeObserver !== 'undefined') new ResizeObserver(gridRO).observe($(sel)); else addEventListener('resize', gridRO) };
    gridWatch(BOARDS.resumo.view);

;
/* ===== frontend/js/features/mes ===== */

    const rMes = () => {
      const w = $('#view-mes .wrap'), st = w ? [w.scrollTop, w.scrollLeft] : null;
      $('#view-mes').innerHTML = tableHTML(['ent', 'sai']);
      const n = $('#view-mes .wrap'); if (st && n) { n.scrollTop = st[0]; n.scrollLeft = st[1] } sizePanel()
    };

;
/* ===== frontend/js/features/patrimonio ===== */

    /* ---------- aba Reservas e patrimônio: painéis na mesma grade arrastável do Resumo ---------- */
    const modOn = k => !(S.mods[k] && S.mods[k].hidden);
    /* mês mostrado no topo: o mês em foco, ou o último com reservas preenchidas */
    function patCtx() {
      let last = -1; for (let k = 0; k < 12; k++) if (val('totR', k) != null) last = k;
      if (last < 0) return null;
      const m = ui.focus !== 'all' && val('totR', ui.focus) != null ? ui.focus : last, tot = val('totR', m), prev = m > 0 ? val('totR', m - 1) : null;
      const rows = resSeries().map(r => ({ ...r, v: val(r.id, m) || 0, p: m > 0 ? val(r.id, m - 1) : null })).filter(r => r.v > 0).sort((a, b) => b.v - a.v);
      return { last, m, tot, d: prev != null ? r2(tot - prev) : null, c: resComp(m), rows }
    }
    const PAT_FIX = [
      ['pt_tot', 'vault', 'Patrimônio em reservas', 'Total do mês e variação sobre o anterior'],
      ['pt_comp', 'chart', 'Composição', 'Como o total se divide entre as reservas'],
      ['pt_evo', 'list', 'Evolução de cada reserva', 'Uma linha por reserva com a evolução do ano']
    ];
    /* painéis do topo + uma tabela por módulo (o nome acompanha o que foi dado em Editar módulos) */
    const PATPAN = () => [...PAT_FIX, ...MODK.map(k => [k, 'grid', T[k].title, `Tabela do módulo, ${T[k].rows.length} linhas`])];
    /* altura de fábrica em linhas da grade (26px): a tabela inteira cabe sem rolar */
    const patRowsH = n => Math.ceil((n * 36 + 110) / (GRID.row + GRID.gap));
    function patDef() {
      const L = { pt_tot: { x: 0, y: 0, w: 4, h: 10 }, pt_comp: { x: 4, y: 0, w: 8, h: 10 } }, ev = Math.max(patCtx()?.rows.length || 0, 1);
      let y = 10; L.pt_evo = { x: 0, y, w: 12, h: Math.ceil((ev * 60 + 80) / (GRID.row + GRID.gap)) }; y += L.pt_evo.h;
      MODK.forEach(k => { L[k] = { x: 0, y, w: 12, h: patRowsH(T[k].rows.length) }; y += L[k].h });
      return L
    }
    BOARDS.pat = {
      def: patDef, min: { pt_tot: { w: 3, h: 6 }, pt_comp: { w: 4, h: 7 }, pt_evo: { w: 6, h: 8 }, res: { w: 6, h: 8 }, btc: { w: 6, h: 8 }, pes: { w: 6, h: 8 } },
      key: 'cf-pat-grade', root: '#patDash', view: '#view-pat', render: () => rPat(), pans: PATPAN,
      title: id => (PATPAN().find(p => p[0] === id) || [])[2], onPan: () => applyCustom()
    };
    BOARDS.pat.prefs = gridLoad(BOARDS.pat.key); BOARDS.pat.cur = {};
    gridWatch(BOARDS.pat.view);

    function patPanel(k, x) {
      const sg = v => (v >= 0 ? '+' : '−') + fmtN(Math.abs(v)), spark = pts => {
        if (pts.length < 2) return '<svg viewBox="0 0 120 30" aria-hidden="true"></svg>';
        const vs = pts.map(p => p[1]), mx = Math.max(...vs), mn = Math.min(...vs), px = i => 2 + 116 * i / (pts.length - 1), py = v => 27 - 24 * ((v - mn) / ((mx - mn) || 1));
        return `<svg viewBox="0 0 120 30" aria-hidden="true"><polyline fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${vs.map((v, i) => px(i) + ',' + py(v)).join(' ')}"/></svg>`
      };
      if (k === 'pt_tot') return `<article class="card pat-tot"><p class="lbl">Patrimônio em reservas, ${MES[x.m].toLowerCase()}</p><div class="big">${moneyH(x.tot)}</div>${x.d != null ? `<p class="delta"><b class="${x.d >= 0 ? 'up' : 'dn'}">${sg(x.d)}</b> em relação a ${MES[x.m - 1].toLowerCase()}</p>` : ''}</article>`;
      if (k === 'pt_comp') return `<article class="card pat-comp"><header><h3>Composição</h3></header>${compHTML(x.m)}</article>`;
      if (k === 'pt_evo') return `<article class="card res-card"><header><h3>Evolução de cada reserva</h3><span class="sub">de ${AB[0].toLowerCase()} a ${AB[x.last].toLowerCase()}</span></header>${x.rows.length ? `<ul class="res-list">${x.rows.map(r => `<li style="--c:${esc(r.cor)}"><i></i><span class="n">${esc(r.nome)}<small>${x.c.total ? nf0.format(r.v / x.c.total * 100) : 0}% do total</small></span>${spark(r.pts)}<span class="v">${moneyH(r.v).replace('<span class="cur">R$</span>', '')}</span><span class="d ${r.p == null ? '' : r.v - r.p >= 0 ? 'pos' : 'neg'}">${r.p == null ? '' : sg(r2(r.v - r.p))}</span></li>`).join('')}</ul>` : '<div class="empty">Sem saldo nas reservas neste mês.</div>'}</article>`;
      return tableHTML(k)
    }
    /* os painéis do topo dependem do módulo de reservas e de haver algum mês preenchido */
    function patVis(x) { return [...(x && modOn('res') ? PAT_FIX.map(p => p[0]) : []), ...MODK].filter(modOn) }
    const rPat = () => {
      const b = BOARDS.pat, x = patCtx(), vis = patVis(x);
      $('#view-pat').innerHTML = (vis.length ? dashNote() + `<div class="dash pdash${ui.dashEdit ? ' edit' : ''}" id="patDash">${vis.map(k => `<div class="dp" data-p="${k}">${patPanel(k, x)}${panelGrip(k, b)}</div>`).join('')}</div>` : '<div class="empty">Todos os painéis estão ocultos. Use Editar painéis para mostrar de novo.</div>') + `<p class="hint" style="color:var(--muted);font-size:13px">“Atual” mostra o último mês preenchido. O saldo de Bitcoin entra automaticamente na linha de reservas.</p>`;
      gridApply(vis, b); rendAgendar()
    };

    /* ---------- tipo, taxa e ajuste de rendimento de cada linha de Reservas ---------- */
    const invPct = s => { const n = parseBR(String(s ?? '').replace('%', '').trim()); return n == null ? null : Math.round(n * 1e6) / 1e8 };
    const invPctTxt = t => t == null ? '' : String(r2(t * 1e6) / 1e4).replace('.', ',');
    const invPerOpts = sel => Object.entries(INV_PER).map(([k, l]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${l}</option>`).join('');
    const invTipoOpts = sel => `<option value="">Sem tipo</option>` + Object.entries(invTipos()).map(([k, t]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(t.n)}</option>`).join('');
    /* selo ao lado do nome: tipo com a cor, ou só a taxa, ou o convite para informar */
    function invSelo(d) {
      const t = invTipo(d.id), x = invCfg(d.id).t != null ? invTaxa(d.id) : null, txt = t ? t.n : x ? invPctTxt(x.t) + '% ' + INV_PER[x.p] : '+ tipo';
      return `<button type="button" class="invsel${t || x ? ' on' : ''}" data-act="invrow" data-id="${esc(d.id)}"${t ? ` style="--c:${esc(t.c)}"` : ''} title="Tipo e taxa de ${esc(d.l)}" aria-label="Tipo e taxa de ${esc(d.l)}: ${esc(txt)}">${esc(txt)}</button>`
    }
    function rendCells(d) {
      const aj = d.k === 'sum' ? null : invCfg(d.id).aj, ed = d.k !== 'sum' ? `<button type="button" class="rded" data-act="rendedit" data-id="${esc(d.id)}" aria-label="Editar rendimento de ${esc(d.l)}" title="Editar valor"><svg class="i" aria-hidden="true"><use href="#i-edit"/></svg></button>` : '';
      const tit = aj ? ` title="Ajustado em ${esc(String(aj.d).split('-').reverse().join('/'))}. Apague o valor para voltar ao automático"` : '';
      return `<td class="num calc agg rd${aj ? ' aj' : ''}" data-rid="${esc(d.id)}"${tit}>${ed}<span data-calc="${esc(d.id)}" data-k="R">${txt(d.id, 'R')}</span></td>${RENDX.map(c => `<td class="num calc agg x" data-calc="${esc(d.id)}" data-k="${c.k}">${txt(d.id, c.k)}</td>`).join('')}`
    }
    /* a edição é em cima da própria célula; vazio volta ao automático */
    function rendEditar(id) {
      const td = $(`td.rd[data-rid="${esc(id)}"]`); if (!td || td.querySelector('input')) return;
      const v = rendVal(id), ini = v == null ? '' : nf.format(v);
      td.innerHTML = `<input class="rdin" data-id="${esc(id)}" data-ini="${ini}" value="${ini}" inputmode="decimal" autocomplete="off" aria-label="Rendimento de ${esc(DEF[id].l)}">`;
      const i = td.firstChild; i.focus(); i.select()
    }
    function rendCommit(i) {
      if (i.dataset.fim) return; i.dataset.fim = '1';
      const id = i.dataset.id, t = i.value.trim(); let n = null;
      if (t !== i.dataset.ini) {
        if (t === '') { invSalvar(id, { aj: undefined }); toast('Rendimento voltou ao cálculo automático') }
        else if ((n = parseBR(t)) == null) toast('Valor inválido');
        else invSalvar(id, { aj: { v: r2(n), d: isoHoje() } })
      }
      render()
    }
    /* grava na linha; linha sem nenhum dado não ocupa lugar (Bitcoin precisa guardar “sem tipo”) */
    function invSalvar(id, x) {
      const c = Object.assign({}, invCfg(id), x); if (c.aj === undefined) delete c.aj;
      if (!c.tipo && c.t == null && !c.aj && id !== 'btc') delete S.inv[id]; else S.inv[id] = c;
      save()
    }
    function invRowHTML(id) {
      const c = invCfg(id), t = invTipo(id), x = invTaxa(id), dia = x ? rendDia(id) : null;
      return `<div class="invf"><label>Tipo<select id="inv-t">${invTipoOpts(c.tipo || '')}</select></label><label>Taxa própria (%)<input id="inv-tx" inputmode="decimal" autocomplete="off" value="${invPctTxt(c.t)}" placeholder="${t && t.t != null ? invPctTxt(t.t) : 'opcional'}"></label><label>Período<select id="inv-p">${invPerOpts(c.p || (t && t.p) || 'm')}</select></label></div>`
        + `<p class="invprev">${x ? `Taxa em uso: <b>${invPctTxt(x.t)}% ${INV_PER[x.p]}</b> · equivale a ${fmtP(taxaAno(x))} ao ano${dia != null ? ` · rende hoje cerca de <b>${fmtR(dia)}</b> por dia` : ''}.` : id === 'btc' ? 'Sem taxa: o rendimento é o saldo menos o investido, no módulo de Bitcoin.' : 'Sem taxa: o rendimento só muda com um valor digitado na coluna.'}</p>`
        + (c.aj ? `<p class="invprev">Ajustado para <b>${fmtR(c.aj.v)}</b> em ${esc(String(c.aj.d).split('-').reverse().join('/'))}. <button type="button" class="btn sm" data-act="invauto" data-id="${esc(id)}">Voltar ao automático</button></p>` : '')
    }
    function invTiposHTML() {
      return Object.entries(invTipos()).map(([k, t]) => `<div class="prow invt"><label class="pic msw" style="--c:${esc(t.c)}" title="Cor do tipo"><input type="color" data-ic2="${esc(k)}" value="${esc(t.c)}" aria-label="Cor de ${esc(t.n)}"></label><input type="text" class="mname" data-itn="${esc(k)}" value="${esc(t.n)}" maxlength="40" aria-label="Nome do tipo"><input type="text" class="invtx" data-itx="${esc(k)}" value="${invPctTxt(t.t)}" inputmode="decimal" placeholder="variável" aria-label="Taxa de ${esc(t.n)} em porcentagem"><select data-itp="${esc(k)}" aria-label="Período da taxa de ${esc(t.n)}">${invPerOpts(t.p || 'a')}</select><button type="button" class="btn sm ico danger" data-act="invtdel" data-k="${esc(k)}" title="Excluir tipo" aria-label="Excluir tipo ${esc(t.n)}"><svg class="i" aria-hidden="true"><use href="#i-trash"/></svg></button></div>`).join('')
    }
    function invPintar() { $('#invRow').innerHTML = invRowHTML(ui.invId); $('#invTipos').innerHTML = invTiposHTML(); $('#invT').textContent = DEF[ui.invId].l }
    function openInv(id) { ui.invId = id; invPintar(); $('#inv').showModal() }
    const invTipoSet = (k, x) => { S.invT[k] = { ...(invTipos()[k] || {}), ...x } };
    function invNovoTipo() {
      const k = 't' + Date.now().toString(36), n = Object.keys(invTipos()).length;
      invTipoSet(k, { n: 'Novo tipo', c: RESCOL[n % RESCOL.length], t: null, p: 'a' }); save(); invPintar(); render();
      $(`#invTipos [data-itn="${k}"]`)?.select()
    }
    /* excluir: as linhas desse tipo ficam sem tipo; a taxa própria continua valendo */
    function invTipoDel(k) {
      const t = invTipos()[k]; if (!t) return;
      confirmarSe('Excluir o tipo “' + t.n + '”? As linhas desse tipo ficam sem tipo.', () => {
        invTipoSet(k, { del: true }); Object.keys(S.inv).forEach(id => { if (S.inv[id].tipo === k) invSalvar(id, { tipo: '' }) });
        save(); invPintar(); render()
      })
    }
    document.addEventListener('change', e => {
      const i = e.target; if (!i.closest || !i.closest('#inv')) return;
      const id = ui.invId;
      if (i.id === 'inv-t') invSalvar(id, { tipo: i.value, t: null, p: '' });
      else if (i.id === 'inv-tx') {
        const t = i.value.trim() === '' ? null : invPct(i.value); if (i.value.trim() !== '' && t == null) { toast('Taxa inválida'); invPintar(); return }
        invSalvar(id, { t, p: t == null ? '' : $('#inv-p').value })
      }
      else if (i.id === 'inv-p') { if (invCfg(id).t != null) invSalvar(id, { p: i.value }) ; else if (invTipo(id)) invTipoSet(invCfg(id).tipo, { p: i.value }), save() }
      else if (i.dataset.ic2) { invTipoSet(i.dataset.ic2, { c: i.value }); save() }
      else if (i.dataset.itn) { const v = i.value.trim(); if (!v) { toast('O nome não pode ficar vazio'); invPintar(); return } invTipoSet(i.dataset.itn, { n: v }); save() }
      else if (i.dataset.itx) { const b = i.value.trim() === '', t = b ? null : invPct(i.value); if (!b && t == null) { toast('Taxa inválida'); invPintar(); return } invTipoSet(i.dataset.itx, { t }); save() }
      else if (i.dataset.itp) { invTipoSet(i.dataset.itp, { p: i.value }); save() }
      else return;
      invPintar(); render()
    });
    document.addEventListener('input', e => { const i = e.target; if (i.dataset && i.dataset.ic2) i.parentNode.style.setProperty('--c', i.value) });
    /* clique em Atual ou Rendimento abre/fecha as colunas extras daquela tabela; o lápis e o campo de edição não contam */
    document.addEventListener('click', e => {
      const c = e.target.closest && e.target.closest('.blk.inv .grid .agg'); if (!c || e.target.closest('.rded, .rdin')) return;
      const k = c.closest('table').dataset.t, w = c.closest('.wrap'), on = !ui.stockX[k];
      ui.stockX[k] = on; w.classList.toggle('xo', on); w.querySelectorAll('.rdh').forEach(b => b.setAttribute('aria-expanded', on));
      if (on) w.scrollLeft = w.scrollWidth
    });
    document.addEventListener('dblclick', e => { const td = e.target.closest && e.target.closest('.blk.res td.rd'); if (td && td.querySelector('.rded')) rendEditar(td.dataset.rid) });
    document.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('input.rdin')) rendCommit(e.target) });
    document.addEventListener('keydown', e => {
      const i = e.target; if (!(i.matches && i.matches('input.rdin'))) return;
      if (e.key === 'Enter') { e.preventDefault(); i.blur() }
      if (e.key === 'Escape') { i.dataset.fim = '1'; render() }
    });

    /* ---------- Editar módulos: mesmo desenho do modal de painéis ---------- */
    const cssInv = () => getComputedStyle(document.documentElement).getPropertyValue('--inv').trim() || '#4F5FD0';
    function modsHTML() {
      return MODK.map(k => {
        const m = S.mods[k] || {}, t = esc(T[k].title), cor = esc(m.color || cssInv());
        return `<div class="prow mrow${m.hidden ? ' off' : ''}"><label class="pic msw" style="--c:${cor}" title="Cor do cabeçalho"><input type="color" data-mc="${k}" value="${cor}" aria-label="Cor do cabeçalho de ${t}"></label><div class="pt"><input type="text" class="mname" data-mn="${k}" value="${t}" maxlength="60" aria-label="Nome do módulo"><span>${T[k].rows.length} linhas · ${m.hidden ? 'oculto' : 'visível'}</span></div><div class="mact"><button type="button" class="btn sm ico" data-act="modxlsx" data-k="${k}" title="Exportar .xlsx" aria-label="Exportar ${t} em .xlsx"><svg class="i" aria-hidden="true"><use href="#i-dl"/></svg></button><button type="button" class="btn sm ico danger" data-act="modclear" data-k="${k}" title="Limpar dados" aria-label="Limpar dados de ${t}"><svg class="i" aria-hidden="true"><use href="#i-trash"/></svg></button></div><button type="button" class="tg" role="switch" aria-checked="${!m.hidden}" aria-label="Mostrar ${t}" data-mv="${k}"></button></div>`
      }).join('')
    }
    const modsCount = () => { const n = MODK.filter(modOn).length; $('#modsSt').textContent = `${n} de ${MODK.length} módulos visíveis` };
    function openMods() { $('#modsList').innerHTML = modsHTML(); modsCount(); $('#mods').showModal() }
    const modOf = k => (S.mods[k] = S.mods[k] || {});
    function clearMod(k) {
      confirmarSe('Limpar todos os valores de “' + T[k].title + '” em ' + Y + '? Não dá para desfazer.', () => {
        [...ORIGR[k].filter(r => r.k === 'in'), ...S.custom.filter(c => c.k === k)].forEach(r => { S.vals[r.id] = Array(12).fill(null); Object.keys(S.cm).forEach(x => { if (x.startsWith(r.id + '|')) delete S.cm[x] }); Object.keys(S.unc).forEach(x => { if (x.startsWith(r.id + '|')) delete S.unc[x] }) });
        if (k === 'res') Object.values(S.inv).forEach(v => delete v.aj);
        save(); render(); toast('Dados de “' + T[k].title + '” limpos')
      })
    }
    function exportMod(k) {
      if (typeof XLSX === 'undefined') { toast('A biblioteca de exportação não carregou'); return }
      const f = (d, v) => v == null ? '' : d.pct ? r2(v * 100) : v;
      const rd = k === 'res', aoa = [['Tipo', ...MES, 'Atual', ...(rd ? ['Rendimento'] : [])], ...T[k].rows.map(d => [d.l, ...[...Array(12).keys()].map(m => f(d, val(d.id, m))), f(d, aggVal(d.id, 'L')), ...(rd ? [rendVal(d.id) ?? ''] : [])])];
      const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [{ wch: 32 }, ...Array(rd ? 14 : 13).fill({ wch: 13 })];
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, T[k].title.replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31));
      XLSX.writeFile(wb, T[k].title + ' ' + Y + '.xlsx')
    }
    document.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-mv]'); if (!b) return;
      const k = b.dataset.mv, on = b.getAttribute('aria-checked') !== 'true', row = b.closest('.prow');
      modOf(k).hidden = !on; b.setAttribute('aria-checked', on); row.classList.toggle('off', !on);
      row.querySelector('.pt span').textContent = `${T[k].rows.length} linhas · ${on ? 'visível' : 'oculto'}`;
      if (!on) gridForget(k, BOARDS.pat); modsCount(); applyCustom(); save(); render()
    });
    /* a cor do quadradinho acompanha o seletor enquanto arrasta; salva ao soltar (change) */
    document.addEventListener('input', e => { const i = e.target; if (i.dataset && i.dataset.mc) i.parentNode.style.setProperty('--c', i.value) });
    document.addEventListener('change', e => {
      const i = e.target;
      if (i.dataset.mn) { const k = i.dataset.mn, v = i.value.trim(); modOf(k).name = (!v || v === ORIGT[k]) ? '' : v; if (!v) i.value = ORIGT[k]; applyCustom(); save(); render() }
      else if (i.dataset.mc) { modOf(i.dataset.mc).color = i.value; save(); render() }
    });

;
/* ===== frontend/js/features/pendencias ===== */

    /* ---------- pendências ---------- */
    /* régua para quanto as metas em aberto usariam: a reserva de emergência do último mês preenchido;
       sem essa linha (excluída), o total das reservas */
    const pendResId = () => isDel('res') || !DEF.res ? 'totR' : 'res';
    const pendResNome = () => pendResId() === 'res' ? 'da reserva de emergência' : 'do total das reservas';
    function pendRes() { const id = pendResId(); let v = null; for (let k = 0; k < 12; k++) { const x = val(id, k); if (x != null) v = x } return v }
    function pendSums() {
      const t = S.pend.reduce((a, p) => a + (p.v || 0), 0), o = r2(S.pend.filter(p => !p.ok).reduce((a, p) => a + (p.v || 0), 0));
      $('#pTot').textContent = fmtR(r2(t)); $('#pOpen').innerHTML = moneyH(o).replace('R$</span>', 'R$</span> ');
      const cov = $('#pCov'), res = pendRes();
      if (cov && res > 0) {
        const f = Math.min(1, o / res);
        cov.querySelector('span').style.width = (f * 100) + '%'; cov.setAttribute('aria-valuenow', Math.round(f * 100));
        $('#pCovT').textContent = `As metas em aberto usariam ${nf0.format(o / res * 100)}% ${pendResNome()}`
      }
    }
    function rPend() {
      const res = pendRes();
      let h = `<div class="goal-head"><div><p class="lbl">Falta comprar</p><div class="big" id="pOpen"></div></div><button class="btn" data-act="addp"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg>Nova meta</button></div>
        <p class="hint">Compras e despesas grandes que ainda explicam o “Outros” dos meses. Marque quando já tiver pago.</p>`;
      if (res > 0) h += `<div class="cover"><div class="bar2" id="pCov" role="meter" aria-valuemin="0" aria-valuemax="100" aria-label="Quanto ${pendResNome()} as metas em aberto usariam"><span></span></div><div class="lg"><span id="pCovT"></span><span>${fmtR(res)} ${pendResId() === 'res' ? 'na reserva' : 'nas reservas'}</span></div></div>`;
      h += `<div class="list goals">` + S.pend.map(p => `<div class="li goal${p.ok ? ' done' : ''}"><input type="checkbox" data-pf="ok" data-id="${esc(p.id)}" ${p.ok ? 'checked' : ''} aria-label="Pago"><textarea class="gn" rows="1" data-pf="n" data-id="${esc(p.id)}" maxlength="80" placeholder="Nome da meta" aria-label="Item">${esc(p.n)}</textarea><input class="money" data-pf="v" data-id="${esc(p.id)}" value="${p.v == null ? '' : nf.format(p.v)}" placeholder="Valor" inputmode="decimal" aria-label="Valor"><input type="text" class="obs" data-pf="o" data-id="${esc(p.id)}" value="${esc(p.o || '')}" placeholder="Observação" maxlength="120" aria-label="Observação"><button class="x" data-act="delp" data-id="${esc(p.id)}" aria-label="Excluir" title="Excluir">×</button></div>`).join('')
        + (S.pend.length ? '' : `<button class="goal add" data-act="addp"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg>Adicionar meta de compra</button>`) + `</div>`;
      h += `<div class="lsum"><span><small>Total de todas as metas</small><b id="pTot"></b></span></div>`;
      $('#view-pend').innerHTML = h; pendSums()
    }


;
/* ===== frontend/js/features/anos ===== */

    /* ---------- render geral ---------- */
    function renderYears() {
      const ys = Object.keys(DB.years).map(Number).sort((a, b) => a - b);
      $('#yearLbl').textContent = Y;
      $('#years').innerHTML = ys.map(y => `<button data-act="year" data-y="${y}" aria-pressed="${y === Y}">${y}</button>`).join('') + `<hr><button data-act="newyear"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg>Novo ano…</button>` + (ys.length > 1 ? `<button class="danger" data-act="delyear" title="Excluir o ano ${Y} e tudo que foi lançado nele"><svg class="i" aria-hidden="true"><use href="#i-trash"/></svg>Excluir ${Y}…</button>` : '')
    }
    function setYear(y) {
      DB.years[Y] = S; Y = y; DB.cur = y; S = DB.years[y]; migrate(); curM = curMonth();
      ui.cm = lastTx(); ui.evoDe = ui.evoAte = null; ui.cardOpen = false; ui.add = false; ui.addln = null; ui.tc = null; ui.open = {}; ui.q = ''; hideComment(); save(); render()
    }
    function blankYear(src) {
      const c = o => JSON.parse(JSON.stringify(o)), u = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      /* tipo e taxa seguem para o ano novo; o ajuste manual de rendimento é do ano em que foi feito */
      const inv = c(src.inv || {}); Object.values(inv).forEach(v => delete v.aj);
      return {
        catsX: c(src.catsX || []), mods: c(src.mods || {}), catOv: c(src.catOv || {}), ...(src.fin ? { fin: c(src.fin) } : {}), inv, invT: c(src.invT || {}), orc: c(src.orc || {}), emp: c(src.emp || {}),
        vals: {}, tx: [], outx: [], outex: [], custom: c(src.custom || []), del: c(src.del || []), lbl: c(src.lbl || {}), ord: c(src.ord || {}), rowcat: c(src.rowcat || {}), paid: {}, cm: {},
        pend: (src.pend || []).filter(p => !p.ok).map(p => Object.assign(c(p), { id: 'p' + u() }))
      }
    }
    function openNewYear() { const ys = Object.keys(DB.years).map(Number); $('#yrIn').value = Math.max(...ys) + 1; $('#yrHint').textContent = ''; $('#yr').showModal(); $('#yrIn').select() }
    function newYearOk() {
      const y = parseInt($('#yrIn').value, 10);
      if (!(y >= 2000 && y <= 2100)) { $('#yrHint').textContent = 'Informe um ano entre 2000 e 2100.'; return }
      $('#yr').close();
      if (DB.years[y]) { setYear(y); toast('O ano ' + y + ' já existia – abri ele'); return }
      const from = Y, src = S; DB.years[y] = blankYear(S); setYear(y);
      const n = $('#yrFix') && $('#yrFix').checked ? copiarFixos(src) : 0;
      toast('Ano ' + y + ' criado, com as linhas de ' + from + (n ? ` · ${n} ${n > 1 ? 'gastos fixos copiados' : 'gasto fixo copiado'} como previstos` : ''))
    }
    /* gastos fixos (Saídas sem cartão e Outros) do ano de origem viram previstos no ano aberto: o último valor
       preenchido de cada linha (já calculado, nunca a fórmula, que citaria células do outro ano) nos 12 meses,
       marcados como não confirmados. Devolve quantas linhas foram copiadas */
    function copiarFixos(src) {
      let n = 0;
      fixasIds().forEach(id => {
        const cur = S; let v = null;
        try { S = src; for (let k = 11; k >= 0 && v == null; k--) v = val(id, k) } catch (e) { v = null } finally { S = cur }
        if (v == null || v === 0 || !Array.isArray(S.vals[id])) return;
        for (let m = 0; m < 12; m++) { S.vals[id][m] = r2(v); S.unc[id + '|' + m] = true }
        n++
      });
      if (n) { save(); render() }
      return n
    }
    function delYear() {
      const ys = Object.keys(DB.years).map(Number).sort((a, b) => a - b); if (ys.length < 2) return;
      confirmarSe('Excluir o ano ' + Y + ' e TUDO que foi lançado nele? Não dá para desfazer (baixe um backup antes se tiver dúvida).', () => {
        const d = Y, to = ys.filter(x => x !== d).reduce((a, b) => Math.abs(b - d) < Math.abs(a - d) ? b : a);
        setYear(to); delete DB.years[d]; save(); render(); toast('Ano ' + d + ' excluído')
      })
    }

;
/* ===== frontend/js/features/busca ===== */

    /* ---------- busca de lançamentos: todos os anos, todos os cartões e o "Outros" das saídas e das entradas ---------- */
    const BUSCA_MAX = 200;
    let buscaRes = [];
    function buscaItens() {
      DB.years[Y] = S; const out = [];
      Object.entries(DB.years).forEach(([y, s]) => {
        (s.tx || []).forEach(t => out.push({ y: +y, m: t.m, d: t.d || '', n: t.n, c: t.c || '', v: t.v, onde: 'card', id: t.card || 'itau' }));
        (s.outx || []).forEach(t => out.push({ y: +y, m: t.m, d: '', n: t.n, c: t.c || '', v: t.v, onde: 'outs' }));
        (s.outex || []).forEach(t => out.push({ y: +y, m: t.m, d: '', n: t.n, c: '', v: t.v, onde: 'oute' }))
      });
      return out
    }
    /* nome ou categoria contêm o texto (sem acento e maiúsculas); texto só com números também procura o valor */
    function buscar(q, ano) {
      const t = norm(q); if (!t) return [];
      const num = /^-?[\d.,\s]+$/.test(String(q).trim()) ? parseBR(q) : null;
      return buscaItens().filter(x => (!ano || x.y === ano) && (norm(x.n).includes(t) || norm(x.c).includes(t) || (num != null && Math.abs(Math.abs(x.v) - Math.abs(num)) < .005)))
        .sort((a, b) => b.y - a.y || b.m - a.m || (dkey(b) - dkey(a)))
    }
    const buscaOnde = x => x.onde === 'outs' ? 'Outros' : x.onde === 'oute' ? 'Outras entradas' : (DEF[x.id] ? DEF[x.id].l : 'Cartão');
    function buscaRender() {
      const q = $('#bsQ').value, ano = +$('#bsAno').value || 0, r = buscar(q, ano);
      buscaRes = r.slice(0, BUSCA_MAX);
      const tot = r2(r.reduce((a, x) => a + x.v, 0));
      $('#bsSum').textContent = !q.trim() ? 'Digite parte do nome, a categoria ou o valor.' : !r.length ? 'Nada encontrado.'
        : `${r.length} ${r.length > 1 ? 'lançamentos' : 'lançamento'} · total ${fmtR(tot)}${r.length > BUSCA_MAX ? ` · mostrando os ${BUSCA_MAX} mais recentes` : ''}`;
      $('#bsList').innerHTML = buscaRes.map((x, i) => `<button type="button" class="bs-it" data-act="bsGo" data-i="${i}"><span class="bs-q">${AB[x.m]}/${x.y}${x.d ? `<small>${esc(x.d)}</small>` : ''}</span><span class="bs-n">${esc(x.n)}<small>${esc(buscaOnde(x))}${x.c ? ' · ' + esc(x.c) : ''}</small></span><span class="bs-v${x.v < 0 ? ' neg' : ''}">${fmtN(x.v)}</span></button>`).join('')
    }
    function abrirBusca() {
      const d = $('#busca'); if (!d || d.open) return;
      const ys = Object.keys(DB.years).map(Number).sort((a, b) => b - a), sel = $('#bsAno').value;
      $('#bsAno').innerHTML = `<option value="">Todos os anos</option>` + ys.map(y => `<option value="${y}"${String(y) === sel ? ' selected' : ''}>${y}</option>`).join('');
      buscaRender(); d.showModal(); $('#bsQ').select()
    }
    /* leva ao lançamento: ano, aba Mês a mês e o painel do cartão (filtrado pelo nome) ou do Outros no mês dele */
    function buscaIr(i) {
      const x = buscaRes[i]; if (!x) return; $('#busca').close();
      if (x.y !== Y) setYear(x.y);
      ui.tab = 'mes'; if (ui.focus !== 'all') ui.focus = x.m;
      if (x.onde === 'card') { ui.cardOpen = true; ui.cardId = x.id; ui.cm = x.m; ui.q = x.n }
      else if (x.onde === 'outs') { ui.outsOpen = true; ui.om = x.m }
      else { ui.outeOpen = true; ui.oem = x.m }
      render()
    }
    document.addEventListener('input', e => { if (e.target.id === 'bsQ') buscaRender() });
    document.addEventListener('change', e => { if (e.target.id === 'bsAno') buscaRender() });
    /* Ctrl+K (ou Cmd+K) abre a busca de qualquer lugar */
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'k') { e.preventDefault(); abrirBusca() }
    });

;
/* ===== pages/web/ui/render ===== */

    function renderMonths() {
      $('#months').hidden = ui.tab === 'pend';
      const ic = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
      $('#barTitle').textContent = TABTITLE[ui.tab];
      /* em barra estreita o rótulo some e fica só o ícone (container query em base.html); title e aria-label guardam o nome */
      const act = (a, i, t, cls = '') => `<button class="btn${cls}" data-act="${a}" title="${t}" aria-label="${t}">${i ? ic(i) : ''}<span class="lb">${t}</span></button>`;
      $('#acts').innerHTML = ui.tab === 'mes' ? act('cats', 'tag', 'Categorização')
        : BOARDS[ui.tab] ? (ui.dashEdit ? act('pans', 'eye', 'Painéis visíveis') + (ui.tab === 'pat' ? act('mods', 'grid', 'Editar módulos') : '') + act('dashReset', 'undo', 'Restaurar layout') + act('dashEdit', '', 'Concluir', ' primary keep') : act('dashEdit', 'edit', 'Editar painéis'))
        : '';
      /* o indicador nasce onde estava e desliza até o mês novo */
      const at = monthInd ? `width:${monthInd.w}px;transform:translateX(${monthInd.x}px)` : 'opacity:0';
      $('#months').innerHTML = `<span class="ind" aria-hidden="true" style="${at}"></span><button data-act="focus" data-f="all" aria-pressed="${ui.focus === 'all'}">Ano todo</button><span class="sep"></span>` + AB.map((a, i) => `<button data-act="focus" data-f="${i}" aria-pressed="${ui.focus === i}" title="${MES[i]}">${a}</button>`).join('');
      /* celular (<600px): a faixa de 13 botões vira um seletor só ("Dez 2026"); a faixa fica para telas maiores */
      let sel = $('#monthSel');
      if (!sel) { sel = document.createElement('select'); sel.id = 'monthSel'; sel.className = 'monthsel'; sel.setAttribute('aria-label', 'Mês em foco'); $('#months').before(sel) }
      sel.hidden = $('#months').hidden;
      sel.innerHTML = `<option value="all">Ano todo · ${Y}</option>` + AB.map((a, i) => `<option value="${i}">${a} ${Y}</option>`).join('');
      sel.value = ui.focus === 'all' ? 'all' : String(ui.focus);
      (window.requestAnimationFrame || setTimeout)(placeMonthInd)
    }
    document.addEventListener('change', e => {
      if (e.target.id !== 'monthSel') return;
      const v = e.target.value; ui.focus = v === 'all' ? 'all' : +v;
      if (ui.focus !== 'all') ui.cm = ui.om = ui.oem = ui.focus;
      render()
    });
    let monthInd = null;
    function placeMonthInd() {
      const el = $('#months'), b = el.querySelector('[aria-pressed=true]'), ind = el.querySelector('.ind');
      if (!b || !ind || el.hidden || !b.offsetWidth) return;
      if (!monthInd) { ind.style.transition = 'none'; ind.style.opacity = ''; }
      monthInd = { x: b.offsetLeft, w: b.offsetWidth };
      ind.style.width = monthInd.w + 'px'; ind.style.transform = `translateX(${monthInd.x}px)`;
      if (ind.style.transition) { ind.offsetWidth; ind.style.transition = '' }
      if (b.offsetLeft < el.scrollLeft || b.offsetLeft + b.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = b.offsetLeft - el.clientWidth / 2
    }
    const resetMonthInd = () => { monthInd = null; placeMonthInd() };
    addEventListener('resize', resetMonthInd);
    if (document.fonts) document.fonts.ready.then(resetMonthInd);
    const TABTITLE = { resumo: 'Resumo', mes: 'Mês a mês', pat: 'Reservas e patrimônio', pend: 'Metas de compra' };
    function applyFocus() {
      const f = ui.focus, h = document.documentElement;
      delete h.dataset.foco;
      if (f !== 'all') h.dataset.mes = '1'; else delete h.dataset.mes;
      $('#focusStyle').textContent = f === 'all' ? '' : `.grid [data-m]:not([data-m="${f}"]){display:none}.grid .agg{display:none}`
    }
    addEventListener('resize', () => applyFocus());
    function sizePanel() { const w = $('#view-mes .wrap'); if (w) document.documentElement.style.setProperty('--wrapw', (w.clientWidth - 2) + 'px') }
    /* edição Pages: aba e mês em foco na URL (?aba=mes&mes=3, mes=ano para o ano todo), para recarregar e
       compartilhar o link na mesma tela; o hash (#/casa/...) fica livre para as telas de casa */
    const ABA_URL = { resumo: 'resumo', mes: 'mes', pat: 'reservas', pend: 'metas' };
    let urlLida = false;
    function lerUrl() {
      const p = new URLSearchParams(location.search), a = Object.keys(ABA_URL).find(k => ABA_URL[k] === p.get('aba')), m = p.get('mes');
      if (a) ui.tab = a;
      if (m === 'ano') ui.focus = 'all'; else if (/^(1[0-2]|[1-9])$/.test(m || '')) ui.focus = +m - 1
    }
    function gravarUrl() {
      try {
        const p = new URLSearchParams(location.search); p.set('aba', ABA_URL[ui.tab]);
        if (ui.tab === 'pend') p.delete('mes'); else p.set('mes', ui.focus === 'all' ? 'ano' : String(ui.focus + 1));
        const u = location.pathname + '?' + p + location.hash;
        if (u !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', u)
      } catch (e) { }
    }
    /* menu Mais > Copiar link desta tela: copia o endereço com a aba e o mês em foco (?aba=...&mes=...) */
    document.addEventListener('click', async e => {
      if (!e.target.closest || !e.target.closest('[data-act=copiarLink]')) return;
      gravarUrl(); const u = location.href;
      try { await navigator.clipboard.writeText(u); toast('Link copiado') }
      catch (err) { window.prompt('Copie o link desta tela:', u) }
    });
    function render() {
      if (!urlLida) { urlLida = true; lerUrl() }
      const esq = document.getElementById('esqueleto'); if (esq) esq.remove();
      $$('nav.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === ui.tab));
      ['resumo', 'mes', 'pat', 'pend'].forEach(t => $('#view-' + t).hidden = t !== ui.tab);
      renderYears(); renderMonths();
      ({ resumo: rResumo, mes: rMes, pat: rPat, pend: rPend })[ui.tab]();
      applyFocus(); sizePanel(); updateCalcs(); marcarMesAtual(); gravarUrl()
    }
    /* edição Pages: o mês de hoje marcado no cabeçalho do mês a mês (só no ano corrente) */
    function marcarMesAtual() {
      const h = new Date(), m = Y === h.getFullYear() ? h.getMonth() : -1;
      document.querySelectorAll('.blk.mes .grid thead th[data-m]').forEach(th => th.classList.toggle('mes-atual', +th.dataset.m === m))
    }
    addEventListener('resize', sizePanel);
    /* tema claro/escuro: aplicado cedo em layout.html; aqui só troca, salva e marca o botão */
    let themeT;
    function syncThemeBtns() { $$('[data-act=theme]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === document.documentElement.dataset.theme)) }
    function setTheme(t) {
      const h = document.documentElement; if (h.dataset.theme === t) return;
      h.classList.add('theming'); clearTimeout(themeT); themeT = setTimeout(() => h.classList.remove('theming'), 350);
      h.dataset.theme = t; try { localStorage.setItem('cf-tema', t) } catch (e) { }
      syncThemeBtns(); render()
    }
    syncThemeBtns();
    /* barra lateral recolhida (só ícones) ou aberta: o estado inicial vem de layout.html (sideApply) */
    function syncSideBtn() {
      const b = $('[data-act=side]'); if (!b) return; const open = document.documentElement.dataset.side !== 'mini', t = open ? 'Recolher barra lateral' : 'Expandir barra lateral';
      b.setAttribute('aria-expanded', open); b.setAttribute('aria-label', t); b.title = t
    }
    function toggleSide() {
      window.sideApply(document.documentElement.dataset.side !== 'mini' ? 'mini' : 'full'); syncSideBtn()
    }
    syncSideBtn();
    /* popover = camada superior do navegador: o aviso aparece acima de modais e do desfoque do fundo */
    let tt; function toast(m, acao) {
      const t = $('#toast'); t.textContent = m; clearTimeout(tt);
      t.classList.toggle('com-acao', !!acao);
      if (acao) { const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-acao'; b.textContent = acao.rot; b.addEventListener('click', () => { t.classList.remove('on'); try { t.hidePopover() } catch (e) { } acao.fn() }); t.append(' ', b) }
      try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover() } catch (e) { }
      t.classList.add('on');
      toastFim(acao ? 9000 : /erro|inválid|não foi|não pode|não dá|falha/i.test(m) ? 7000 : 3500)
    }
    /* o aviso espera o ponteiro sair de cima dele (dá tempo de ler) e some depois de `dur` ms */
    function toastFim(dur) {
      const t = $('#toast'); clearTimeout(tt);
      tt = setTimeout(() => {
        if (t.matches(':hover')) { toastFim(1500); return }
        t.classList.remove('on'); tt = setTimeout(() => { try { t.hidePopover() } catch (e) { } }, 250)
      }, dur)
    }
    /* edição Pages: o estado do salvamento fica visível também onde o texto some (<1200px): vai no título e no
       nome do botão de recarregar; erro de salvamento vira faixa e continua até salvar de novo */
    (() => {
      const s = $('#saved'); if (!s) return;
      const aplicar = () => {
        const txt = s.textContent.trim(), b = s.parentNode.querySelector('button[data-act=reload]');
        s.parentNode.classList.toggle('erro', /^erro/i.test(txt));
        if (b) { b.title = txt ? txt + ' · atualizar com a planilha' : 'Atualizar com a planilha'; b.setAttribute('aria-label', b.title) }
      };
      new MutationObserver(aplicar).observe(s, { childList: true, characterData: true, subtree: true }); aplicar()
    })();
    /* confirmação própria do site (no lugar do confirm() do navegador): devolve uma Promise<boolean>; Esc ou fora = cancelar */
    function abrirConfirma(msg) { return new Promise(ok => {
      let d = $('#confirma');
      if (!d) {
        d = document.createElement('dialog'); d.id = 'confirma'; d.setAttribute('aria-labelledby', 'confirmaT');
        d.innerHTML = '<div class="dlg"><header><h3 id="confirmaT">Confirmar</h3><p id="confirmaP"></p></header><footer><button class="btn" type="button" data-r="0">Cancelar</button><button class="btn primary" type="button" data-r="1">Confirmar</button></footer></div>';
        document.body.appendChild(d)
      }
      $('#confirmaP').textContent = msg;
      const fim = r => { d.removeEventListener('close', onClose); d.removeEventListener('click', onClick); if (d.open) d.close(); ok(r) };
      const onClose = () => fim(false), onClick = e => { const b = e.target.closest && e.target.closest('[data-r]'); if (b) fim(b.dataset.r === '1') };
      d.addEventListener('close', onClose); d.addEventListener('click', onClick);
      d.showModal(); d.querySelector('[data-r="0"]').focus()
    }) }
    /* os testes trocam window.confirm por um stub síncrono: neles a janela própria fica de fora */
    if (!window.__testes) window.confirmarUI = abrirConfirma;
    /* atalhos de teclado (fora de campos e de janelas abertas): 1-4 trocam de seção, ← → o mês em foco, ? abre a folha de atalhos */
    const ATALHOS = [['1 a 4', 'Resumo, Mês a mês, Reservas, Metas'], ['← →', 'mês anterior / seguinte (← em Janeiro vai ao Ano todo)'], ['Ctrl + K', 'buscar lançamentos'], ['Ctrl + Z / Y', 'desfazer / refazer na tabela'], ['Ctrl + Espaço', 'marcar valor como não confirmado'], ['Alt + ↑ ↓', 'mover a linha com o teclado'], ['Esc', 'fechar o que está aberto'], ['?', 'esta folha']];
    const TERMOS = [['Em aberto', 'gasto ainda não pago (círculo laranja)'], ['Não confirmado', 'valor estimado, ainda não conferido (lilás); continua somando'], ['Saldo do ano', 'entradas menos saídas do período em foco'], ['Saldo acumulado', 'soma dos saldos mês a mês, realizado + previsto'], ['Reservas', 'dinheiro guardado e investido, por conta'], ['Metas de compra', 'o que você quer comprar, com valor, e quanto falta']];
    function abrirAtalhos() {
      let d = $('#atalhos');
      if (!d) {
        d = document.createElement('dialog'); d.id = 'atalhos'; d.setAttribute('aria-labelledby', 'atalhosT');
        d.innerHTML = '<div class="dlg"><header><h3 id="atalhosT">Atalhos e termos</h3></header><div class="body"><dl class="atalhos">' + ATALHOS.map(([k, t]) => '<dt><kbd>' + k + '</kbd></dt><dd>' + t + '</dd>').join('') + '</dl><h4 class="atalhos-h">Termos</h4><dl class="atalhos">' + TERMOS.map(([k, t]) => '<dt><b>' + k + '</b></dt><dd>' + t + '</dd>').join('') + '</dl></div><footer><button class="btn primary" type="button" data-act="atalhosFechar">Fechar</button></footer></div>';
        document.body.appendChild(d)
      }
      d.showModal()
    }
    document.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'perigo') $('#perigo').showModal(); else if (b.dataset.act === 'perigoFechar' || b.dataset.act === 'reset') $('#perigo').close();
      if (b.dataset.act === 'atalhos') abrirAtalhos(); else if (b.dataset.act === 'atalhosFechar') $('#atalhos').close()
    });
    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const a = document.activeElement, emCampo = a && a.matches && a.matches('input,textarea,select,[contenteditable]');
      if (emCampo || document.querySelector('dialog[open]') || (typeof tour !== 'undefined' && tour)) return;
      const k = e.key, aba = { 1: 'resumo', 2: 'mes', 3: 'pat', 4: 'pend' }[k];
      if (aba) { if (ui.tab !== aba) ui.dashEdit = false; ui.tab = aba; render(); return }
      if (k === '?') { abrirAtalhos(); e.preventDefault(); return }
      if ((k === 'ArrowLeft' || k === 'ArrowRight') && ui.tab !== 'pend' && (!a || a === document.body)) {
        const cur = ui.focus === 'all' ? -1 : ui.focus, nx = k === 'ArrowRight' ? Math.min(11, cur + 1) : cur - 1;
        ui.focus = nx < 0 ? 'all' : nx; if (ui.focus !== 'all') ui.cm = ui.om = ui.oem = ui.focus;
        render(); e.preventDefault()
      }
    });


;
/* ===== frontend/js/features/fatura-pdf ===== */

    /* ---------- fatura em PDF (qualquer banco) + normalização de nomes ---------- */
    let NORM = [], NORM_BASE = [];   // regras globais vindas da aba Normalizacoes: { id, tipo: igual|prefixo|contem, padrao, nome, categoria }
    const NTIPO = { igual: 'Igual a', prefixo: 'Começa com', contem: 'Contém' };

    /* chave de comparação: sem caixa, acento, espaço, *, - e números (como a skill fazia).
       Padrão que tem números ("99", "POSTO 2") compara com os números, nos dois lados */
    const nkey = s => norm(s).replace(/[^a-z]/g, '');
    const nkeyD = s => norm(s).replace(/[^a-z0-9]/g, '');
    const comDig = p => /\d/.test(String(p));
    const rkey = p => comDig(p) ? nkeyD(p) : nkey(p);
    function findRule(raw) {
      const k = nkey(raw), kd = nkeyD(raw); if (!kd) return null;
      const ord = { igual: 0, prefixo: 1, contem: 2 };
      const list = NORM.map(r => ({ r, k: rkey(r.padrao), d: comDig(r.padrao) })).filter(x => x.k && x.r.nome)
        .sort((a, b) => ord[a.r.tipo] - ord[b.r.tipo] || b.k.length - a.k.length);
      const hit = list.find(({ r, k: p, d }) => { const t = d ? kd : k; return r.tipo === 'igual' ? t === p : r.tipo === 'prefixo' ? t.startsWith(p) : t.includes(p) });
      return hit ? hit.r : null
    }

    /* parcela no fim da descrição: "PARC 03/10", "LOJA03/10", "— Parcela 3/10" */
    function splitParc(s) {
      const m = s.match(/\s*(?:[—–-]\s*)?(?:parc(?:ela)?\.?\s*)?(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\s*$/i);
      if (m && +m[1] >= 1 && +m[2] >= 2 && +m[1] <= +m[2] && +m[2] <= 48) return { base: s.slice(0, m.index).trim(), parc: `${+m[1]}/${+m[2]}` };
      return { base: s.trim(), parc: '' }
    }
    /* nome em CAIXA ALTA vira "Caixa Alta" para ficar legível */
    const pretty = s => /[a-z]/.test(s) ? s : s.toLowerCase().replace(/(^|[\s*/.-])([a-zà-ú])/g, (_, a, b) => a + b.toUpperCase());

    /* descrição bruta -> { n: nome final, c: categoria da regra ou '' } */
    function finalName(raw) {
      const { base, parc } = splitParc(String(raw).replace(/\s{2,}/g, ' '));
      const r = findRule(base);
      /* sem regra: tira o intermediário de pagamento do começo ("MP *SHELLBOX" -> "Shellbox") */
      const n = (r ? r.nome : pretty(base.replace(/\s*(USD|US\$|EUR|R\$)\s*$/i, '').replace(/^(mp|pag|pg|dl|cappta|sumup|pagseguro|ps|ec|zp)\s*\*\s*(?=\S)/i, ''))) || base;
      return { n: parc ? `${n} — Parcela ${parc}` : n, c: r && r.categoria ? r.categoria : '' }
    }

    /* ---------- pdf.js sob demanda ---------- */
    const PDFJS = window.PDFJS_BASE || 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
    let pdfjsP = null;
    function loadPdfjs() {
      return pdfjsP || (pdfjsP = new Promise((ok, ko) => {
        const s = document.createElement('script'); s.src = PDFJS + 'pdf.min.js';
        s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(window.pdfjsLib) };
        s.onerror = () => { pdfjsP = null; ko(new Error('não foi possível carregar o leitor de PDF')) };
        document.head.appendChild(s)
      }))
    }
    /* texto do PDF em linhas: itens com a mesma altura (y) viram uma linha; espaços grandes viram "   " */
    async function pdfLines(buf) {
      const lib = await loadPdfjs(), task = lib.getDocument({ data: buf });
      task.onPassword = (cb, why) => { const p = prompt(why === 2 ? 'Senha incorreta. Digite a senha do PDF:' : 'Este PDF tem senha. Digite a senha:'); if (p == null) task.destroy(); else cb(p) };
      const doc = await task.promise, out = [];
      for (let p = 1; p <= doc.numPages; p++) {
        const tc = await (await doc.getPage(p)).getTextContent(), rows = [];
        tc.items.forEach(it => {
          if (!it.str || !it.str.trim()) return;
          const x = it.transform[4], y = it.transform[5];
          let r = rows.find(r => Math.abs(r.y - y) < 3); if (!r) rows.push(r = { y, its: [] });
          r.its.push({ x, s: it.str, e: x + it.width })
        });
        rows.sort((a, b) => b.y - a.y).forEach(r => {
          r.its.sort((a, b) => a.x - b.x); let s = '', end = null;
          r.its.forEach(i => { if (end != null) { const gap = i.x - end; s += gap > 12 ? '   ' : gap > 1 ? ' ' : '' } s += i.s; end = i.e });
          s = s.trim(); if (s) out.push(s)
        })
      }
      return out
    }

    /* ---------- leitura genérica dos lançamentos ---------- */
    const MESAB = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
    const F_DATE = /^(\d{2})[\/.-](\d{2})(?:[\/.-]\d{2,4})?\s+|^(\d{1,2})\s*(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?(?:\s*\/?\s*\d{2,4})?\s+/i;
    const F_MONEY = /([-−](?=\s?R\$|\d))?(?:R\$\s*)?([-−](?=\d))?\d{1,3}(?:\.\d{3})*,\d{2}(?!\d)([-−](?!\S))?/g;
    /* calibráveis por banco */
    const F_STOP = /pr[oó]ximas faturas|lan[cç]amentos futuros|compras parceladas\s*-\s*pr[oó]xima|demais faturas/i;
    const F_START = /^transa[cç][oõ]es\b|^lan[cç]amentos\b(?!\s*futuros)/i;   // volta a ler depois de um F_STOP (Nubank: resumo de próximas faturas vem antes das transações)
    const F_TOTCOMPRAS = /total de compras|total dos? lan[cç]amentos/i;      // preferido: não inclui saldo/crédito da fatura anterior
    const F_TOTAL = /total (desta|da) fatura|valor total (desta|da) fatura|total a pagar|valor desta fatura/i;
    const F_SKIP = /\b(total|subtotal|saldo|limite|pagamento m[ií]nimo|valor m[ií]nimo|fatura anterior)\b/i;
    const F_CRED = /pagamento|estorno|cr[eé]dito|devolu[cç][aã]o|reembolso|cashback/i;
    const F_CARD = /[•·*]{2,}\s*\d{4}\s*/g;   // final do cartão mascarado ("•••• 1327")
    const F_IOF = /repasse de iof|^iof\b.*(internac|exterior)/i;   // IOF das compras internacionais: linha sem data que entra no total da fatura
    /* data no começo do trecho ou logo depois de um espaço grande: em algumas faturas o título da outra coluna
       pode vir na mesma linha ("Lançamentos: compras e saques   11/11 LOJA   52,90") */
    function segDate(seg) {
      let dm = seg.match(F_DATE), rest = seg;
      for (let k = seg.indexOf('   '); !dm && k >= 0; k = seg.indexOf('   ', k + 3)) { rest = seg.slice(k + 3).trimStart(); dm = rest.match(F_DATE) }
      return dm ? { dm, rest } : null
    }

    function parseFatura(lines) {
      const L = learned(), rows = [], bad = [];
      let totC = null, totF = null, stop = false;
      for (const line of lines) {
        const all = [...line.matchAll(F_MONEY)], one = all.length === 1 ? parseBR(all[0][0].replace(/[-−]/g, '')) : null;
        if (one != null && totC == null && F_TOTCOMPRAS.test(line)) totC = one;
        if (one != null && totF == null && F_TOTAL.test(line)) totF = one;   // linhas com vários valores são simulações de parcelamento
        if (F_STOP.test(line)) stop = true; else if (F_START.test(line)) stop = false;
        if (stop) continue;
        if (one != null && one > 0 && F_IOF.test(line)) { rows.push({ n: 'IOF internacional', d: '', v: r2(one), c: guess('IOF', L), auto: true, raw: line.replace(F_MONEY, '').trim() }); continue }
        /* cada valor fecha um trecho; trecho que começa com data é um lançamento (cobre faturas em duas colunas) */
        let from = 0; const mm = [...line.matchAll(F_MONEY)];
        for (let i = 0; i < mm.length; i++) {
          let j = i; while (j + 1 < mm.length && !line.slice(mm[j].index + mm[j][0].length, mm[j + 1].index).trim()) j++;
          const seg = line.slice(from, mm[i].index).trim(), m = mm[j];
          from = m.index + m[0].length; i = j;
          const sd = segDate(seg); if (!sd) continue; const dm = sd.dm;
          const d = dm[1] ? `${dm[1]}/${dm[2]}` : `${String(dm[3]).padStart(2, '0')}/${String(MESAB[dm[4].toLowerCase()]).padStart(2, '0')}`;
          const raw = sd.rest.slice(dm[0].length).replace(F_CARD, ' ').replace(/\s*(USD|US\$|EUR|R\$)\s*$/i, '').replace(/\s{2,}/g, ' ').trim();
          if (!raw || F_SKIP.test(raw)) continue;
          let v = parseBR(m[0].replace(/[-−]/g, '')); if (v == null) continue;
          if (/[-−]/.test(m[0])) v = -v;
          if (v < 0 || F_CRED.test(raw)) { bad.push(`${d}  ${raw}  ${nf.format(v)}`); continue }
          const f = finalName(raw), c = f.c || guess(f.n, L);
          rows.push({ n: f.n.slice(0, 80), d, v: r2(v), c, auto: !f.c, raw })
        }
      }
      return { rows, bad, decl: totC != null ? totC : totF, badLbl: 'créditos, pagamentos e estornos (fora da soma)' }
    }

    /* ---------- sessão "Normalizações": cadastro das regras (salvas na hora na aba Normalizacoes) ---------- */
    let normTimer = null, normDraft = null, normCtx = null, normTxRows = [];   // normCtx: { m, card } quando aberta pelo painel do cartão
    const normCats = cur => ['', ...ALLCATS, ...(cur && !ALLCATS.includes(cur) ? [cur] : [])].map(c => `<option value="${esc(c)}"${c === (cur || '') ? ' selected' : ''}>${c ? esc(c) : '— automática —'}</option>`).join('');
    const normTipos = cur => Object.entries(NTIPO).map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${l}</option>`).join('');
    function normHTML() {
      const d = normDraft || { tipo: 'contem', padrao: '', nome: '', categoria: '' };
      const list = NORM.slice().sort((a, b) => norm(a.nome).localeCompare(norm(b.nome)) || norm(a.padrao).localeCompare(norm(b.padrao)));
      const rules = `<section class="pane npane"><header><h4>Regras <span>${NORM.length}</span></h4><p>Quando a descrição da fatura bate com o texto, o lançamento recebe o nome final (e a categoria, se escolhida). Maiúsculas, acentos, espaços, * , - e números são ignorados na comparação.</p></header>
<div class="newcat nrow"><select id="nwT" aria-label="Tipo da nova regra">${normTipos(d.tipo)}</select><input type="text" id="nwP" maxlength="80" placeholder="Texto na fatura (ex.: MERCADOLIVRE)" value="${esc(d.padrao)}" autocomplete="off" aria-label="Texto na fatura"><input type="text" id="nwN" maxlength="80" placeholder="Nome final (ex.: Mercado Livre)" value="${esc(d.nome)}" autocomplete="off" aria-label="Nome final"><select id="nwC" aria-label="Categoria da nova regra">${normCats(d.categoria)}</select><button class="btn primary sm" data-act="normAdd"><svg class="i" aria-hidden="true"><use href="#i-plus" /></svg>Criar</button></div>
<div class="ntest"><label for="nTest">Testar</label><input type="text" id="nTest" placeholder="Cole uma descrição da fatura, ex.: MERCADOLIVRE*LOJASCOI 03/10" autocomplete="off"><span id="nTestR" aria-live="polite"></span></div>
<div class="plist">${list.length ? list.map(r => `<div class="item nrow"><select data-rt="${esc(r.id)}" aria-label="Tipo">${normTipos(r.tipo)}</select><input type="text" data-rp="${esc(r.id)}" value="${esc(r.padrao)}" maxlength="80" aria-label="Texto na fatura"><input type="text" data-rn="${esc(r.id)}" value="${esc(r.nome)}" maxlength="80" aria-label="Nome final"><select data-rcat="${esc(r.id)}" aria-label="Categoria">${normCats(r.categoria)}</select><button class="x" data-act="normDel" data-id="${esc(r.id)}" aria-label="Excluir regra ${esc(r.padrao)}"><svg class="i" aria-hidden="true"><use href="#i-trash" /></svg></button></div>`).join('') : '<div class="empty">Nenhuma regra ainda.</div>'}</div></section>`;
      return normCtx ? `<div class="panes nsplit">${normTxHTML()}${rules}</div>` : rules
    }
    /* lançamentos do mês/cartão de onde a modal foi aberta, agrupados pelo nome sem parcela: base para novas regras */
    function normTxHTML() {
      const { m, card } = normCtx, g = {};
      txOf(m, card).forEach(t => {
        const base = splitParc(String(t.n)).base, x = g[base] || (g[base] = { base, n: 0, v: 0, cats: {} });
        x.n++; x.v = r2(x.v + t.v); x.cats[t.c] = (x.cats[t.c] || 0) + 1
      });
      normTxRows = Object.values(g).map(x => ({ ...x, c: Object.entries(x.cats).sort((a, b) => b[1] - a[1])[0][0], r: findRule(x.base) }))
        .sort((a, b) => !!a.r - !!b.r || norm(a.base).localeCompare(norm(b.base)));   // sem regra primeiro
      const nTx = normTxRows.reduce((a, x) => a + x.n, 0);
      return `<section class="pane npane" id="normTx"><header><h4>Lançamentos · ${MES[m]} · ${esc(DEF[card] ? DEF[card].l : 'cartão')} <span>${nTx}</span></h4><p>Clique em um lançamento para usá-lo como base de uma nova regra.</p></header>
<div class="plist">${normTxRows.length ? normTxRows.map((x, i) => `<button class="ntx" data-act="normtx" data-i="${i}" title="Usar “${esc(x.base)}” como base da regra"><span class="nn">${esc(x.base)}</span><span class="nq">${x.n > 1 ? x.n + '× · ' : ''}${fmtN(x.v)}</span>${x.r ? `<span class="ns">→ ${esc(x.r.nome)}</span>` : '<span class="ns sem">sem regra</span>'}</button>`).join('') : `<div class="empty">Nenhum lançamento em ${MES[m]} neste cartão.</div>`}</div></section>`
    }
    function openNorm(draft, ctx) {
      const dlg = $('#norm'); if (!dlg.open) normCtx = ctx || null;
      normDraft = draft || null; dlg.classList.toggle('ctx', !!normCtx); $('#normBody').innerHTML = normHTML();
      if (!dlg.open) dlg.showModal(); (draft ? $('#nwN') : $('#nwP')).focus()
    }
    function refreshNorm() { const t = $('#nTest') && $('#nTest').value; $('#normBody').innerHTML = normHTML(); if (t) { $('#nTest').value = t; normTest() } }
    function saveNorm() {
      $('#normSt').textContent = 'Salvando…'; clearTimeout(normTimer);
      normTimer = setTimeout(() => { const env = NORM.map(r => ({ ...r })); rpc('saveNormalizacoes', env, NORM_BASE).then(() => { NORM_BASE = env; $('#normSt').textContent = TXT.normSalvas + stamp() })
        .catch(e => { $('#normSt').textContent = 'Erro ao salvar: ' + errTxt(e); toast('Erro ao salvar as regras') }) }, 600);
      reNorm()
    }
    function addNorm() {
      const tipo = $('#nwT').value, padrao = $('#nwP').value.trim(), nome = $('#nwN').value.trim(), categoria = $('#nwC').value;
      if (!padrao || !nome) { toast('Informe o texto da fatura e o nome final'); return }
      if (!rkey(padrao)) { toast('O texto precisa ter letras ou números'); return }
      if (NORM.some(r => r.tipo === tipo && rkey(r.padrao) === rkey(padrao))) { toast('Já existe uma regra igual'); return }
      NORM.push({ id: 'r' + Date.now().toString(36), tipo, padrao, nome, categoria }); normDraft = null;
      saveNorm(); refreshNorm(); toast('Regra criada: ' + nome); $('#nwP').focus()
    }
    function delNorm(id) { NORM = NORM.filter(r => r.id !== id); saveNorm(); refreshNorm() }
    function normTest() {
      const t = $('#nTest').value.trim(), o = $('#nTestR'); if (!t) { o.textContent = ''; return }
      const r = findRule(splitParc(t).base), f = finalName(t);
      o.innerHTML = r ? `→ <b>${esc(f.n)}</b>${f.c ? ' · ' + esc(f.c) : ''} <small>(${NTIPO[r.tipo].toLowerCase()} “${esc(r.padrao)}”)</small>` : `→ ${esc(f.n)} <small>(nenhuma regra)</small>`
    }
    /* reaplica as regras nos lançamentos de cartão já gravados (todos os meses e anos); só mexe nos que batem com uma regra */
    function applyNormAll() {
      DB.years[Y] = S; const chg = [];
      Object.values(DB.years).forEach(s => (s.tx || []).forEach(t => {
        if (!findRule(splitParc(String(t.n)).base)) return;
        const f = finalName(t.n), n = f.n.slice(0, 80), c = f.c || t.c;
        if (n !== t.n || c !== t.c) chg.push({ t, n, c })
      }));
      if (!chg.length) { toast('Nenhum lançamento para normalizar'); return }
      confirmarSe(`Atualizar ${chg.length} lançamento${chg.length > 1 ? 's' : ''} de cartão (todos os meses e anos) com as regras atuais? Nome e, quando a regra define, categoria serão trocados.`, () => {
        chg.forEach(({ t, n, c }) => { t.n = n; t.c = c });
        save(); render(); if (normCtx) refreshNorm(); toast(`${chg.length} lançamento${chg.length > 1 ? 's normalizados' : ' normalizado'}`)
      })
    }
    document.addEventListener('change', e => {
      const i = e.target, id = i.dataset.rt || i.dataset.rp || i.dataset.rn || i.dataset.rcat; if (!id) return;
      const r = NORM.find(x => x.id === id); if (!r) return;
      if (i.dataset.rt) r.tipo = i.value;
      else if (i.dataset.rcat !== undefined) r.categoria = i.value;
      else { const f = i.dataset.rp ? 'padrao' : 'nome', v = i.value.trim(); if (!v || (f === 'padrao' && !rkey(v))) { i.value = r[f]; toast('O texto não pode ficar vazio'); return } r[f] = v; i.value = v }
      saveNorm(); if ($('#nTest').value) normTest()
    });
    document.addEventListener('input', e => { if (e.target.id === 'nTest') normTest() });
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && ['nwP', 'nwN'].includes(e.target.id)) { e.preventDefault(); addNorm() } });

;
/* ===== frontend/js/features/importacao ===== */

    /* ---------- importação do TXT ---------- */
    const CATN = {}; function buildCatn() { Object.keys(CATN).forEach(k => delete CATN[k]); CATS.forEach(c => CATN[norm(c)] = c); CATN['delivery'] = 'Deliverys'; CATN['delivery de comida'] = 'Deliverys' } buildCatn();
    const MONEY_FULL = /^-?\s*(R\$)?\s*-?\d{1,3}(\.\d{3})*,\d{2}$|^-?\s*(R\$)?\s*-?\d+\.\d{2}$|^-?\s*(R\$)?\s*-?\d+$/;
    const MONEY_G = /-?\s*R\$\s*-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d{1,3}(?:\.\d{3})*,\d{2}(?!\d)|-?\d+\.\d{2}(?!\d)/g;
    const RULES = [[/ifood|ifd\*/, 'Deliverys'], [/\biof\b|anuidade|juros|multa|encargo/, 'Impostos e taxas'],[/uber|\b99\b|posto|shell|estaciona|combust|pedagio|park\b/, 'Transporte'], [/farm|drog|raia/, 'Farmácia'], [/supermerc|mercado(?! livre)|padaria|panific|atacad|frutaria|hortifruti|cooper|kunz|bistek|nutry|acougue|pescados/, 'Supermercado'], [/shopee|amazon|shein|aliexpress|mercado livre|mercadolivre|magalu|americanas/, 'Ecommerce'], [/wellhub|gympass|academia|smartfit/, 'Atividade Física'], [/netflix|spotify|disney|hbo|youtube|apple|prime video/, 'Assinatura de streaming'], [/restaurante|pizzaria|lanchonete|churrasc|sushi|cafe|cacau/, 'Restaurante'], [/cinema|ingresso|show|parque/, 'Entretenimento'], [/hotel|passagem|airbnb|booking|decolar/, 'Viagem'], [/curso|escola|livraria|udemy/, 'Educação']];
    const mkey = n => norm(n).replace(/parcela.*$/, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    function learned() {
      const c = {}; S.tx.forEach(t => { const k = mkey(t.n); if (!k) return; (c[k] = c[k] || {})[t.c] = (c[k][t.c] || 0) + 1 });
      const o = {}; for (const k in c) o[k] = Object.entries(c[k]).sort((a, b) => b[1] - a[1])[0][0]; return o
    }
    function guess(name, L) {
      const k = mkey(name);
      if (/ifood|ifd\*/.test(norm(name))) return 'Deliverys';
      if (L[k]) return L[k];
      if (k.length >= 4) { const hit = Object.keys(L).find(x => x.length >= 4 && (k.startsWith(x) || x.startsWith(k))); if (hit) return L[hit] }
      const n = norm(name); for (const [re, c] of RULES) if (re.test(n)) return c; return 'Outros'
    }
    function parseLine(line) {
      let parts = null; for (const d of ['\t', '|', ';']) if (line.includes(d)) { parts = line.split(d).map(s => s.trim()).filter(Boolean); break }
      parts = parts || [line]; let v = null, cat = null, name = [];
      if (parts.length > 1) { for (const p of parts) { if (v == null && MONEY_FULL.test(p)) v = parseBR(p); else if (!cat && CATN[norm(p)]) cat = CATN[norm(p)]; else name.push(p) } }
      else {
        let s = parts[0]; const mm = [...s.matchAll(MONEY_G)];
        if (mm.length) { const l = mm[mm.length - 1]; v = parseBR(l[0]); s = s.slice(0, l.index) + ' ' + s.slice(l.index + l[0].length) }
        for (const c of [...CATS, 'Delivery']) { const re = new RegExp('(^|[\\s—–|-])' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i'); if (re.test(s)) { cat = CATN[norm(c)]; s = s.replace(re, ''); break } }
        name = [s]
      }
      if (v == null) return null;
      let n = name.join(' ').replace(/\s{2,}/g, ' ').trim().replace(/[—–|-]\s*$/, '').trim(), d = '';
      let m = n.match(/\(?\b(\d{2}\/\d{2})(?:\/\d{2,4})?\)?\s*$/);
      if (m) { d = m[1]; n = n.slice(0, m.index).trim() } else if ((m = n.match(/^(\d{2}\/\d{2})(?:\/\d{2,4})?\s+/))) { d = m[1]; n = n.slice(m[0].length).trim() }
      if (!n) return null; return { n, d, v: r2(v), c: cat }
    }
    function parseTxt(text) {
      const L = learned(), rows = [], bad = [];
      for (let line of text.split(/\r?\n/)) {
        line = line.trim(); if (!line) continue;
        if (/^[\s|:\-–—=+]+$/.test(line)) continue;
        if (/^\|?\s*(nome do gasto|descri[cç][aã]o|estabelecimento|data)\b/i.test(line)) continue;
        const r = parseLine(line); if (!r) { bad.push(line); continue }
        const f = finalName(r.n); r.raw = r.n; r.n = f.n.slice(0, 80);
        if (r.c) r.auto = false; else if (f.c) { r.c = f.c; r.auto = false } else { r.c = guess(r.n, L); r.auto = true } rows.push(r)
      }
      return { rows, bad }
    }
    /* depois de criar/alterar regras, reaplica nos nomes da prévia que não foram editados à mão */
    function reNorm() {
      if (!imp.rows.length) return; const L = learned();
      imp.rows.forEach(r => {
        if (!r.raw || r.edited) return; const f = finalName(r.raw); r.n = f.n.slice(0, 80);
        if (f.c) { r.c = f.c; r.auto = false } else if (r.auto) r.c = guess(r.n, L)
      });
      renderImp()
    }
    function openImport() {
      $('#impMonth').innerHTML = MES.map((n, i) => `<option value="${i}"${i === ui.cm ? ' selected' : ''}>${n}</option>`).join('');
      $('#impCard').innerHTML = SAI.filter(isCardRow).map(i => `<option value="${esc(i)}"${i === ui.cardId ? ' selected' : ''}>${esc(DEF[i].l)}</option>`).join('');
      $('#impMode').value = 'append'; $('#impText').value = ''; $('#impFile').value = ''; $('#impText').hidden = false; $('#impTextLbl').hidden = false; $('#impRawBox').hidden = true;
      imp = { rows: [], bad: [] }; renderImp(); $('#imp').showModal()
    }
    function analyze() { const r = parseTxt($('#impText').value); imp = r; renderImp() }
    function renderImp() {
      const n = imp.rows.length, tot = r2(imp.rows.reduce((a, r) => a + r.v, 0));
      let sum = n ? `${n} lançamentos reconhecidos · total ${fmtR(tot)}` : '';
      if (n && imp.decl != null) sum += Math.abs(imp.decl - tot) < 0.01 ? ' · confere com o total da fatura' : ` · a fatura informa ${fmtR(imp.decl)} (diferença de ${fmtR(r2(imp.decl - tot))}: confira as linhas)`;
      $('#impSum').textContent = sum;
      const p = $('#impPrev'); p.hidden = !n;
      p.innerHTML = imp.rows.map((r, i) => `<div class="tx imp"><span class="d">${esc(r.d) || '–'}</span><input class="n" data-in="${i}" value="${esc(r.n)}" title="${esc(r.raw && r.raw !== r.n ? 'Na fatura: ' + r.raw : r.n)}" maxlength="80" aria-label="Nome do lançamento">${catSel(r.c, `data-ic="${i}"${r.auto ? ' class="sug" title="Categoria sugerida pelo histórico das suas faturas"' : ''}`)}<span style="text-align:right">${fmtN(r.v)}</span><button class="x rg" data-act="normfrom" data-i="${i}" aria-label="Criar regra de normalização para ${esc(r.raw || r.n)}" title="Criar regra de normalização"><svg class="i" aria-hidden="true"><use href="#i-tag" /></svg></button><button class="x" data-act="delic" data-i="${i}" aria-label="Remover ${esc(r.n)} da importação" title="Remover">×</button></div>`).join('');
      $('#impBadBox').hidden = !imp.bad.length; $('#impBad').textContent = imp.bad.join('\n');
      $('#impBadBox').querySelector('summary').textContent = `${imp.bad.length} ${imp.badLbl || 'linhas não reconhecidas (ignoradas)'}`;
      impRotuloSubst();
      $('#impOk').disabled = !n; $('#impOk').textContent = n ? `Importar ${n} lançamentos` : 'Importar';
      $('#impHint').textContent = n ? 'Dá para corrigir nomes e categorias ou remover linhas antes de importar. Categorias sugeridas têm borda tracejada.' + impSubstitui().aviso : ''
    }
    /* a opção Substituir diz quanto apaga e quanto entra: "Substituir os 17 do mês por 21" */
    function impRotuloSubst() {
      const m = +$('#impMonth').value, card = $('#impCard').value || 'itau', o = $('#impMode').querySelector('option[value=replace]');
      const velhos = S.tx.filter(t => t.m === m && cardTx(t, card)).length, novos = imp.rows.length;
      o.textContent = !velhos ? 'Substituir os lançamentos do mês (não há nenhum)' : novos ? `Substituir os ${velhos} de ${MES[m]} pelos ${novos} da fatura` : `Substituir os ${velhos} lançamentos de ${MES[m]}`
    }
    /* o que o modo "Substituir" apagaria do mês/cartão escolhido (para avisar antes de importar) */
    function impSubstitui() {
      const m = +$('#impMonth').value, card = $('#impCard').value || 'itau';
      if ($('#impMode').value !== 'replace') return { n: 0, aviso: '' };
      const velhos = S.tx.filter(t => t.m === m && cardTx(t, card)), n = velhos.length;
      return { n, aviso: n ? ` Atenção: os ${n} lançamentos de ${MES[m]} que já existem (${fmtR(r2(velhos.reduce((a, t) => a + t.v, 0)))}) serão substituídos pelos ${imp.rows.length} da fatura. Para manter os dois, escolha “Adicionar aos existentes”.` : '' }
    }
    async function readFile(f) {
      const buf = await f.arrayBuffer(); let s;
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
        $('#impSum').textContent = 'Lendo o PDF…'; $('#impPrev').hidden = true;
        let lines; try { lines = await pdfLines(buf) } catch (e) { $('#impSum').textContent = ''; toast('Não foi possível ler o PDF: ' + errTxt(e)); return }
        $('#impText').value = ''; $('#impText').hidden = true; $('#impTextLbl').hidden = true;
        $('#impRawBox').hidden = false; $('#impRaw').textContent = lines.join('\n');
        imp = parseFatura(lines); renderImp();
        if (!imp.rows.length) toast('Nenhum lançamento encontrado no PDF. Veja o texto extraído no fim da janela.');
        return
      }
      $('#impText').hidden = false; $('#impTextLbl').hidden = false; $('#impRawBox').hidden = true;
      try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch (e) { s = new TextDecoder('windows-1252').decode(buf) }
      $('#impText').value = s; analyze()
    }
    function confirmImport() {
      const m = +$('#impMonth').value, card = $('#impCard').value || 'itau';
      const subst = impSubstitui().n, antes = S.tx.slice(), cm0 = ui.cm;
      if ($('#impMode').value === 'replace') S.tx = S.tx.filter(t => !(t.m === m && cardTx(t, card)));
      imp.rows.forEach((r, i) => S.tx.push({ id: 'i' + Date.now().toString(36) + i, m, ...(card !== 'itau' ? { card } : {}), n: r.n, d: r.d, c: r.c, v: r.v }));
      save(); ui.cm = m; ui.cardOpen = true; ui.cardId = card; if (ui.focus !== 'all') ui.focus = m; $('#imp').close();
      ui.tab = 'mes'; render(); toast(`${imp.rows.length} lançamentos importados em ${MES[m]}` + (subst ? ` (substituíram ${subst})` : ''), { rot: 'Desfazer', fn: () => { S.tx = antes; save(); render(); toast('Importação desfeita') } })
    }


;
/* ===== frontend/js/features/comentarios ===== */

    let cmKey = null;
    /* comentário só conta com texto: vazio ou só espaços (vindo da planilha) não marca a célula */
    const temCm = k => String(S.cm[k] ?? '').trim() !== '';
    function showComment(id, m, edit) { cmKey = id + '|' + m; $('#cmTitle').textContent = DEF[id].l + ' · ' + MES[m]; $('#cmText').value = S.cm[cmKey] || ''; $('#cmp').hidden = false; if (edit) $('#cmText').focus() }
    function hideComment() { cmKey = null; $('#cmp').hidden = true }

;
/* ===== pages/web/features/tour ===== */

    /* ---------- tour guiado (coachmark): abre sozinho uma vez (cf-tour) e de novo pelo item Ajuda do menu Mais
       (edição Pages: etapas com os seletores da barra do topo; sem barra lateral, tema e ajuda ficam no Mais) ----------
       Cada etapa: tab = aba que precisa estar aberta, sel = o que destacar (vários elementos = a área que envolve todos;
       one = só o primeiro; up = destacar o ancestral do alvo), pop = menu que fica aberto durante a etapa, t = título, d = texto.
       Etapa sem sel fica centralizada; etapa cujo alvo não está na tela é pulada. */
    const TOUR = [
      { t: 'Bem-vindo ao Controle financeiro', d: 'Um tour rápido pelas funções principais. Use Avançar e Voltar (ou as setas do teclado) e feche no X quando quiser.' },
      { sel: 'nav.tabs', t: 'Seções', d: 'Resumo com os números do período, Mês a mês com a tabela de entradas e saídas, Reservas e patrimônio, e Metas de compra. Atalhos: teclas 1 a 4 trocam de seção, as setas ← → trocam o mês e ? mostra todos os atalhos.' },
      { tab: 'resumo', sel: '#dash [data-p^="rs_k_"]', t: 'Indicadores', d: 'Saldo, entradas, saídas, o que ainda falta pagar e o total das reservas, sempre do período em foco.' },
      { tab: 'resumo', sel: '[data-p="rs_cat"]', t: 'Gastos por categoria', d: 'Para onde foi o dinheiro. Clique numa categoria para ver a evolução no ano e os 5 maiores gastos; “Ver mais” mostra todas.' },
      { tab: 'resumo', sel: '[data-act="dashEdit"]', t: 'Editar painéis', d: 'Arraste e redimensione os painéis, escolha quais aparecem e restaure o layout original quando quiser.' },
      { tab: 'mes', sel: '#view-mes .blk.mes .wrap', t: 'Tabela do mês a mês', d: 'Digite os valores direto nas células. Aceita fórmulas como =100+50 ou =SOMA( e clique noutras células para citá-las, como no Excel. Setas andam entre células, Ctrl+Z desfaz, Ctrl+V cola um bloco e o quadradinho no canto repete o valor nos outros meses. Ctrl+Espaço marca o valor como não confirmado (a célula fica lilás).' },
      { tab: 'mes', sel: '#view-mes [data-act="togglecard"]', up: '.lblwrap', one: true, t: 'Cartão de crédito', d: 'Abra a linha do cartão para ver os lançamentos por categoria, importar a fatura em PDF e normalizar os nomes das lojas.' },
      { tab: 'mes', sel: '#view-mes [data-act="addln"]', one: true, t: 'Nova linha', d: 'Crie entradas ou gastos. Para renomear, clique no nome da linha; para mudar a ordem, arraste pela alça.' },
      { tab: 'mes', sel: '[data-act="cats"]', t: 'Categorização', d: 'Crie categorias e defina em qual categoria cada gasto fixo entra no Resumo.' },
      { tab: 'pend', sel: '#view-pend', t: 'Metas de compra', d: 'Anote o que você quer comprar, com valor e situação, e acompanhe quanto falta.' },
      { pop: 'popData', sel: '#popData [data-act="norm"]', t: 'Normalização de nomes', d: 'Regras que trocam o nome que vem na fatura (ex.: “MERCADOLIVRE*LOJA”) por um nome limpo (“Mercado Livre”) e já definem a categoria. Também fica no botão Normalizações do cartão.' },
      { sel: '[data-act="busca"]', t: 'Buscar', d: 'Ache um lançamento em qualquer mês e ano pelo nome, categoria ou valor. Atalho: Ctrl+K.' },
      { pop: 'popData', sel: '#popData [data-act="tour"]', t: 'Ajuda', d: 'Quer rever este tour? Abra o menu Mais e clique aqui a qualquer momento.' }
    ];
    let tour = null, tourSrv = false;
    const tourVisto = () => { if (tourSrv) return true; try { return localStorage.getItem('cf-tour') === 'visto' } catch (e) { return !!tour } };
    /* quem vale é a marca no servidor (o localStorage pode se perder entre aberturas); quem só tinha a local é levado para lá */
    function tourMarcar() {
      try { localStorage.setItem('cf-tour', 'visto') } catch (e) { }
      if (tourSrv) return;
      tourSrv = true; rpc('marcarTourVisto').catch(() => { tourSrv = false })
    }
    /* sem motor de layout (testes) não dá para medir: vale estar no DOM e fora de [hidden] */
    const tourLayout = () => document.documentElement.getBoundingClientRect().width > 0;
    function tourEls(s) {
      if (!s.sel) return [];
      const lay = tourLayout();
      const els = [...document.querySelectorAll(s.sel)].map(el => s.up ? el.closest(s.up) || el : el)
        .filter(el => !el.closest('[hidden]') && (!lay || [...el.getClientRects()].some(r => r.width > 0 && r.height > 0)));
      return s.one ? els.slice(0, 1) : els
    }
    /* menu aberto só durante a etapa que pede (pop); os demais ficam fechados */
    function tourPop(id) {
      $$('.pop').forEach(p => { const open = p.id === id; p.hidden = !open; const t = document.querySelector(`[data-pop="${p.id}"]`); if (t) t.setAttribute('aria-expanded', open) })
    }
    function tourStart() {
      tourMarcar();
      if (tour) return;
      $$('.pop').forEach(p => p.hidden = true); hideComment();
      tour = { i: 0, back: { tab: ui.tab, el: document.activeElement } };
      const d = document.createElement('div'); d.className = 'tour'; d.innerHTML = `<div class="tour-layer"></div><div class="tour-spot" hidden></div>
<div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourT" aria-describedby="tourD">
<div class="tour-hd"><span class="tour-n" id="tourN"></span><button type="button" class="tour-x" data-act="tourClose" aria-label="Fechar tour" title="Fechar"><svg class="i" aria-hidden="true"><use href="#i-x"/></svg></button></div>
<h3 id="tourT"></h3><p id="tourD"></p>
<div class="tour-ft"><button type="button" class="btn" data-act="tourPrev">Voltar</button><button type="button" class="btn primary" data-act="tourNext">Avançar</button></div></div>`;
      document.body.appendChild(d); tourGo(0, 1)
    }
    /* vai para a etapa i; se o alvo não estiver na tela, segue na mesma direção */
    function tourGo(i, dir) {
      if (!tour) return;
      for (; i >= 0 && i < TOUR.length; i += dir) {
        const s = TOUR[i];
        if (s.tab && ui.tab !== s.tab) { ui.dashEdit = false; ui.tab = s.tab; render() }
        tourPop(s.pop);
        if (!s.sel || tourEls(s).length) break
      }
      if (i < 0) return tourGo(0, 1);
      if (i >= TOUR.length) return tourClose();
      tour.i = i; const s = TOUR[i], last = !TOUR.slice(i + 1).some(x => !x.sel || tourEls(x).length);
      $('#tourN').textContent = `${i + 1} de ${TOUR.length}`; $('#tourT').textContent = s.t; $('#tourD').textContent = s.d;
      $('.tour [data-act=tourPrev]').disabled = i === 0; $('.tour [data-act=tourNext]').textContent = last ? 'Concluir' : 'Avançar';
      const els = tourEls(s);
      if (els.length && tourLayout()) { const r = els[0].getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) els[0].scrollIntoView({ block: 'center' }) }
      tourPlace(); (window.requestAnimationFrame || setTimeout)(tourPlace);
      $('.tour [data-act=tourNext]').focus()
    }
    /* destaque sobre a área dos alvos e card abaixo, acima ou ao lado dela, sempre dentro da tela */
    function tourPlace() {
      if (!tour) return;
      const s = TOUR[tour.i], els = tourEls(s), spot = $('.tour-spot'), card = $('.tour-card'), root = $('.tour'), M = 16, P = 6;
      root.classList.toggle('free', !els.length);
      if (!els.length || !tourLayout()) { root.classList.remove('top'); spot.hidden = true; card.style.left = card.style.top = ''; return }
      const rs = els.map(e => e.getBoundingClientRect()), b = {
        l: Math.max(Math.min(...rs.map(r => r.left)) - P, 2), t: Math.max(Math.min(...rs.map(r => r.top)) - P, 2),
        r: Math.min(Math.max(...rs.map(r => r.right)) + P, innerWidth - 2), b: Math.min(Math.max(...rs.map(r => r.bottom)) + P, innerHeight - 2)
      };
      spot.hidden = false; Object.assign(spot.style, { left: b.l + 'px', top: b.t + 'px', width: (b.r - b.l) + 'px', height: (b.b - b.t) + 'px' });
      /* celular: card na largura toda, embaixo; se o alvo estiver na metade de baixo, vai para o topo */
      root.classList.toggle('top', innerWidth < 600 && (b.t + b.b) / 2 > innerHeight / 2);
      if (innerWidth < 600) { card.style.left = card.style.top = ''; return }
      const cw = card.offsetWidth, ch = card.offsetHeight, G = 12, clampX = x => Math.max(M, Math.min(innerWidth - cw - M, x)), clampY = y => Math.max(M, Math.min(innerHeight - ch - M, y));
      let x, y;
      if (b.b + G + ch <= innerHeight - M) { x = clampX(b.l); y = b.b + G }
      else if (b.t - G - ch >= M) { x = clampX(b.l); y = b.t - G - ch }
      else if (b.r + G + cw <= innerWidth - M) { x = b.r + G; y = clampY(b.t) }
      else if (b.l - G - cw >= M) { x = b.l - G - cw; y = clampY(b.t) }
      else { x = clampX(b.l); y = innerHeight - ch - M }
      card.style.left = x + 'px'; card.style.top = y + 'px'
    }
    function tourClose() {
      if (!tour) return;
      const back = tour.back; tour = null; $('.tour')?.remove(); tourPop(null);
      if (ui.tab !== back.tab) { ui.dashEdit = false; ui.tab = back.tab; render() }
      if (back.el && back.el.isConnected && back.el.focus) back.el.focus()
    }
    let tourRaf = 0;
    const tourAsk = () => { if (tour && !tourRaf) tourRaf = (window.requestAnimationFrame || setTimeout)(() => { tourRaf = 0; tourPlace() }) };
    addEventListener('resize', tourAsk); addEventListener('scroll', tourAsk, true);
    document.addEventListener('keydown', e => {
      if (!tour || !['Escape', 'ArrowRight', 'ArrowLeft', 'Tab'].includes(e.key)) return;
      /* durante o tour o teclado é dele: nada chega aos atalhos da página */
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') tourClose();
      else if (e.key === 'ArrowRight') tourGo(tour.i + 1, 1);
      else if (e.key === 'ArrowLeft') { if (tour.i > 0) tourGo(tour.i - 1, -1) }
      else {
        /* o foco fica dentro do card */
        const f = [...$$('.tour-card button')].filter(b => !b.disabled); if (!f.length) return;
        const k = f.indexOf(document.activeElement), n = e.shiftKey ? (k <= 0 ? f.length - 1 : k - 1) : (k === f.length - 1 ? 0 : k + 1);
        f[n].focus()
      }
    }, true);

;
/* ===== frontend/js/ui/eventos ===== */

    document.addEventListener('mousemove', e => {
      const el = e.target.closest && e.target.closest('[data-tip]'), tp = $('#tip');
      if (!el) { tp.hidden = true; return } const [h, ...r] = el.dataset.tip.split('|'), b = document.createElement('b'); b.textContent = h;
      /* os nomes vêm dos dados: entram como texto, nunca como HTML */
      tp.replaceChildren(b, ...r.flatMap(x => [document.createElement('br'), x])); tp.hidden = false;
      tp.style.left = Math.max(8, Math.min(innerWidth - tp.offsetWidth - 8, e.clientX + 14)) + 'px'; tp.style.top = (e.clientY + 16) + 'px'
    });
    /* clique na coluna Total abre/fecha as colunas extras (ui.aggX sobrevive ao re-render, ver tabelas.html) */
    document.addEventListener('click', e => {
      if (!(e.target.closest && e.target.closest('.blk.mes .grid .agg'))) return;
      ui.aggX = !ui.aggX; $$('.blk.mes .wrap').forEach(w => w.classList.toggle('xo', ui.aggX));
      if (ui.aggX) mostrarTotalCelular()
    });
    /* clique direito na célula abre o comentário. No toque, o celular dispara contextmenu ao tocar numa célula com
       valor (o texto fica selecionado e o sistema abre o menu de copiar/colar) e no toque longo: aí não é pedido de
       comentário. No celular o comentário abre pelo balão, que aparece com a célula em edição. */
    /* celular: as colunas extras abertas ficam no fim da tabela (mes.html); rola de lado até o Total encostar na coluna de nomes */
    function mostrarTotalCelular() {
      if (!matchMedia('(max-width:599px)').matches) return;
      const w = $('.blk.mes .wrap.xo'), t = w && w.querySelector('thead th.agg:not(.x)'), l = w && w.querySelector('thead th.lbl');
      if (t && l) w.scrollLeft += t.getBoundingClientRect().left - l.getBoundingClientRect().right
    }
    let ultimoPonteiro = 'mouse';
    document.addEventListener('pointerdown', e => { ultimoPonteiro = e.pointerType || 'mouse' }, true);
    document.addEventListener('contextmenu', e => {
      const td = e.target.closest && e.target.closest('td[data-cm]'); if (!td) return;
      /* o contextmenu do toque chega como pointerType "mouse"; vale o pointerdown que o originou */
      if (ultimoPonteiro === 'touch' || e.pointerType === 'touch') return;
      e.preventDefault(); showComment(td.dataset.cm, +td.dataset.m, true)
    });
    document.addEventListener('click', e => {
      const pb = e.target.closest('[data-pop]');
      $$('.pop').forEach(p => { const open = !!pb && p.id === pb.dataset.pop && p.hidden; p.hidden = !open; const t = document.querySelector(`[data-pop="${p.id}"]`); if (t) t.setAttribute('aria-expanded', open) });
      if (pb) return;
      const b = e.target.closest('[data-act]'); if (!b) return; const a = b.dataset.act, id = b.dataset.id;
      switch (a) {
                case 'cats': refreshCatModal(); $('#cat').showModal(); break;
        case 'catClose': $('#cat').close(); break;
        case 'orcEdit': orcEditar(); break;
        case 'busca': abrirBusca(); break;
        case 'bsGo': buscaIr(+b.dataset.i); break;
        case 'bsClose': $('#busca').close(); break;
        case 'catpane': ui.catPane = b.dataset.p; refreshCatModal(); break;
        case 'catdel': delCat(b.dataset.c); break;
        case 'catOk': addCat(); break;
        case 'dashEdit': toggleDashEdit(); break;
        case 'dashReset': resetDash(); break;
        case 'pans': openPans(); break;
        case 'pansClose': $('#pans').close(); break;
        case 'mods': openMods(); break;
        case 'modsClose': $('#mods').close(); break;
        case 'modclear': clearMod(b.dataset.k); break;
        case 'modxlsx': exportMod(b.dataset.k); break;
        case 'invrow': openInv(id); break;
        case 'invClose': $('#inv').close(); break;
        case 'invauto': invSalvar(id, { aj: undefined }); invPintar(); render(); break;
        case 'invtnew': invNovoTipo(); break;
        case 'invtdel': invTipoDel(b.dataset.k); break;
        case 'rendedit': rendEditar(id); break;
        case 'tab': if (ui.tab !== b.dataset.t) ui.dashEdit = false; ui.tab = b.dataset.t; render(); break;
        case 'theme': setTheme(b.dataset.v); break;
        case 'side': toggleSide(); break;
        case 'tour': tourStart(); break;
        case 'tourNext': tourGo(tour.i + 1, 1); break;
        case 'tourPrev': tourGo(tour.i - 1, -1); break;
        case 'tourClose': tourClose(); break;
        case 'compFlip': flipComp(b); break;
        case 'resTog': ui.resOff.has(id) ? ui.resOff.delete(id) : ui.resOff.add(id); { const bk = b.closest('.face.back'); if (bk) bk.innerHTML = bk.querySelector('header').outerHTML + resEvoChart() } break;
        case 'evoSer': ui.evoSer = b.dataset.k; evoRedesenhar(b); break;
        case 'finEdit': openFinEdit(); break;
        case 'finSave': saveFinEdit(); break;
        case 'finDel': delFin(); break;
        case 'finView': openFinView(); break;
        case 'finSim': openFinSim(); break;
        case 'finClose': $('#' + b.dataset.d).close(); break;
        case 'empNovo': empAbrir(null); break;
        case 'empVer': empAbrir(id); break;
        case 'empOk': empSalvarNovo(); break;
        case 'empTipo': empTipo(b.dataset.k); break;
        case 'empLanc': empLancarForm(); break;
        case 'empMovDel': empMovDel(+b.dataset.y, b.dataset.k, id); break;
        case 'empDel': empExcluir(); break;
        case 'empTrack': empAcompanhar(b.dataset.k); break;
        case 'empClose': $('#emp').close(); break;
        case 'focus': ui.focus = b.dataset.f === 'all' ? 'all' : +b.dataset.f; if (ui.focus !== 'all') ui.cm = ui.om = ui.oem = ui.focus; render(); break;
        case 'togglecard': if (ui.cardOpen && ui.cardId === id) ui.cardOpen = false; else { ui.cardOpen = true; ui.cardId = id || 'itau'; if (ui.focus !== 'all') ui.cm = ui.focus } render(); break;
        case 'toggleouts': ui.outsOpen = !ui.outsOpen; if (ui.outsOpen) ui.om = ui.focus === 'all' ? curM : ui.focus; render(); break;
        case 'outs': case 'oute': outCelula(a, +b.dataset.m); break;
        case 'om': ui.om = +b.dataset.m; if (ui.focus !== 'all') ui.focus = ui.om; render(); break;
        case 'addout': addOut(); break;
        case 'toggleoute': ui.outeOpen = !ui.outeOpen; if (ui.outeOpen) ui.oem = ui.focus === 'all' ? curM : ui.focus; render(); break;
        case 'oem': ui.oem = +b.dataset.m; if (ui.focus !== 'all') ui.focus = ui.oem; render(); break;
        case 'addoute': addOute(); break;
        case 'deloute': S.outex = S.outex.filter(t => t.id !== id); save(); render(); break;
        case 'outeconv': { const m = ui.oem, raw = S.vals.oute[m], v = ev(raw); if (v == null) break; S.outex.push({ id: newOuteId(), m, n: 'Outros (valor anterior)', v, ...(typeof raw === 'string' && !fxTemRef(raw) ? { f: raw } : {}) }); S.vals.oute[m] = null; delete S.unc['oute|' + m]; save(); render(); break }
        case 'delout': S.outx = S.outx.filter(t => t.id !== id); save(); render(); break;
        case 'outconv': { const m = ui.om, raw = S.vals.outs[m], v = ev(raw); if (v == null) break; S.outx.push({ id: newOutId(), m, n: 'Outros (valor anterior)', c: 'Outros', v, ...(typeof raw === 'string' && !fxTemRef(raw) ? { f: raw } : {}) }); S.vals.outs[m] = null; delete S.unc['outs|' + m]; save(); render(); break }
        case 'card': ui.cardOpen = true; ui.cardId = id || 'itau'; ui.cm = +b.dataset.m; render(); $('.cardpanel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); break;
        case 'cm': ui.cm = +b.dataset.m; if (ui.focus !== 'all') ui.focus = ui.cm; ui.add = false; render(); break;
        case 'seecard': ui.tab = 'mes'; ui.cardOpen = true; ui.cardId = id || 'itau'; ui.cm = ui.focus === 'all' ? lastTx() : ui.focus; render(); $('.cardpanel')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); break;
        case 'expand': txOf(ui.cm, ui.cardId).forEach(t => ui.open[ui.cardId + '|' + ui.cm + '|' + t.c] = true); $('#catlist').innerHTML = catListHTML(); break;
        case 'collapse': Object.keys(ui.open).forEach(k => delete ui.open[k]); ui.q = ''; $('#q').value = ''; $('#catlist').innerHTML = catListHTML(); break;
        case 'addtx': ui.add = !ui.add; render(); if (ui.add) $('#nd')?.focus(); break;
        case 'addok': {
          const n = $('#nn').value.trim(), v = parseBR($('#nv').value); if (!n || v == null) { toast('Informe o estabelecimento e o valor'); break }
          S.tx.push({ id: 'x' + Date.now().toString(36), m: ui.cm, ...(ui.cardId !== 'itau' ? { card: ui.cardId } : {}), n, d: $('#nd').value.trim(), c: $('#nc').value, v: r2(v) }); ui.add = false; save(); render(); toast('Lançamento incluído'); break
        }
        case 'deltx': S.tx = S.tx.filter(t => t.id !== id); save(); render(); break;
        case 'addln': ui.addln = ui.addln === b.dataset.k ? null : b.dataset.k; render(); if (ui.addln) $('#ln-n')?.focus(); break;
        case 'addlnok': addLine(b.dataset.k); break;
        case 'delln': delLine(id); break;
        case 'delrow': delRow(id); break;
        case 'restrow': restRow(id); break;
        case 'year': setYear(+b.dataset.y); break;
        case 'newyear': openNewYear(); break;
        case 'yrCancel': $('#yr').close(); break;
        case 'yrOk': newYearOk(); break;
        case 'delyear': delYear(); break;
        case 'delic': imp.rows.splice(+b.dataset.i, 1); renderImp(); break;
        case 'cmadd': showComment(id, +b.dataset.m, true); break;
        case 'unc': { const i = b.closest('td').querySelector('input.cell'); if (i) { if (document.activeElement !== i) i.focus(); toggleUnc(i) } break }
        case 'cmclose': hideComment(); break;
        case 'cmdel': if (cmKey) { const k0 = cmKey; confirmarSe('Excluir este comentário?', () => { delete S.cm[k0]; save(); updateCalcs(); hideComment() }) } break;
        case 'topcat': ui.tc = ui.tc === b.dataset.c ? null : b.dataset.c; rResumo(); break;
        case 'catMore': ui.catAll = !ui.catAll; rResumo(); break;
        case 'pay': { const m = +b.dataset.m; S.paid[id][m] = !S.paid[id][m]; save(); updateCalcs(); break }
        case 'import': openImport(); break;
        case 'norm': openNorm(null, b.dataset.ctx === 'card' ? { m: ui.cm, card: ui.cardId } : null); break;
        case 'normtx': { const x = normTxRows[+b.dataset.i]; if (x) openNorm({ tipo: 'prefixo', padrao: x.base, nome: x.r ? x.r.nome : x.base, categoria: x.c }); break }
        case 'normClose': $('#norm').close(); break;
        case 'normAll': applyNormAll(); break;
        case 'normAdd': addNorm(); break;
        case 'normDel': delNorm(id); break;
        case 'normfrom': { const r = imp.rows[+b.dataset.i]; if (r) openNorm({ tipo: 'prefixo', padrao: splitParc(r.raw || r.n).base, nome: splitParc(r.n).base, categoria: r.c }); break }
        case 'impCancel': $('#imp').close(); break;
        case 'impOk': confirmImport(); break;
        case 'reload': refresh(true); break;
        case 'backup': download('controle-financeiro-backup-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify({ app: 'controle-casa', versao: 2, db: (DB.years[Y] = S, DB) }, null, 1), 'application/json'); toast('Backup baixado'); break;
        case 'restore': $('#restoreFile').click(); break;
        case 'reset': if (apagarTudoOk()) { DB = freshDB(); Y = ANO0; S = DB.years[Y]; migrate(); curM = curMonth(); ui.cm = lastTx(); ui.cardOpen = false; ui.tc = null; save(); render(); toast('Valores originais restaurados') } break;
        case 'addp': S.pend.push({ id: 'p' + Date.now().toString(36), n: '', v: null, o: '', ok: false }); save(); rPend(); $$('[data-pf=n]').pop()?.focus(); break;
        case 'delp': S.pend = S.pend.filter(p => p.id !== id); save(); rPend(); break;
      }
    });
    /* reordenar linhas do Mês a mês arrastando a alça (fica dentro do grupo: entrada não vira saída) */
    /* "Apagar tudo": na edição Pages (login) pede para digitar APAGAR e baixa um backup antes; no desktop segue o confirm de sempre */
    function apagarTudoOk() {
      if (!window.confirmarUI) return confirm(TXT.reset);
      const t = prompt(TXT.reset + '\n\nUm backup é baixado antes. Para confirmar, digite APAGAR:');
      if (!t || t.trim().toUpperCase() !== 'APAGAR') { toast('Nada foi apagado'); return false }
      download('controle-financeiro-backup-antes-de-apagar-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify({ app: 'controle-casa', versao: 2, db: (DB.years[Y] = S, DB) }, null, 1), 'application/json');
      return true
    }
    let drag = null;
    const rowGroup = tr => { const g = [tr]; while (g[g.length - 1].nextElementSibling && g[g.length - 1].nextElementSibling.matches('.cardpanel,.outpanel')) g.push(g[g.length - 1].nextElementSibling); return g };
    document.addEventListener('pointerdown', e => {
      const gr = e.target.closest && e.target.closest('.grip'); if (!gr || e.button > 0) return;
      const tr = gr.closest('tr[data-row]'); if (!tr) return;
      e.preventDefault(); gr.setPointerCapture(e.pointerId); tr.classList.add('drag'); document.body.classList.add('dragging');
      drag = { tr, g: tr.dataset.g, gr, tb: tr.parentNode }
    });
    document.addEventListener('pointermove', e => {
      if (!drag) return;
      const { tr, g, tb } = drag, others = [...tb.querySelectorAll(`tr[data-row][data-g="${g}"]`)].filter(r => r !== tr);
      const before = others.find(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2 });
      const grp = rowGroup(tr), tail = others.length ? rowGroup(others[others.length - 1]).pop().nextElementSibling : null;
      const anchor = before || tail;
      if (!anchor || grp.includes(anchor) || grp[grp.length - 1].nextElementSibling === anchor) return;
      grp.forEach(r => tb.insertBefore(r, anchor))
    });
    const endDrag = ok => {
      if (!drag) return; const { tr, g, tb } = drag; drag = null; document.body.classList.remove('dragging'); tr.classList.remove('drag');
      if (!ok) { render(); return }
      const ids = [...tb.querySelectorAll(`tr[data-row][data-g="${g}"]`)].map(r => r.dataset.row), id = tr.dataset.row;
      setOrder(g, ids); $(`.grip[data-grip="${id}"]`)?.focus()
    };
    document.addEventListener('pointerup', () => endDrag(true));
    document.addEventListener('pointercancel', () => endDrag(false));
    /* largura da coluna Tipo: arrastar a alça do cabeçalho (mouse ou toque), setas no teclado, duplo clique restaura.
       A largura vai para --lblw na tabela (grid.html) e fica guardada por tabela neste aparelho (tabelas.html) */
    let lblRz = null;
    const lblAplicar = (tb, px) => { px = lblwLimite(px); tb.style.setProperty('--lblw', px + 'px'); return px };
    document.addEventListener('pointerdown', e => {
      const h = e.target.closest && e.target.closest('.lblrz'); if (!h || e.button > 0) return;
      e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId);
      const tb = h.closest('table.grid');
      lblRz = { h, tb, x: e.clientX, w: h.closest('th').getBoundingClientRect().width, px: null };
      document.body.classList.add('resizing')
    }, true);
    document.addEventListener('pointermove', e => { if (lblRz) lblRz.px = lblAplicar(lblRz.tb, lblRz.w + e.clientX - lblRz.x) });
    const lblRzFim = () => {
      if (!lblRz) return; const { tb, px } = lblRz; lblRz = null; document.body.classList.remove('resizing');
      if (px != null) { lblwGravar(tb.dataset.t, px); if (typeof sizePanel === 'function') sizePanel() }
    };
    document.addEventListener('pointerup', lblRzFim);
    document.addEventListener('pointercancel', lblRzFim);
    document.addEventListener('dblclick', e => {
      const h = e.target.closest && e.target.closest('.lblrz'); if (!h) return;
      const tb = h.closest('table.grid'); tb.style.removeProperty('--lblw'); lblwGravar(tb.dataset.t, null); toast('Largura da coluna Tipo restaurada')
    });
    document.addEventListener('keydown', e => {
      const h = e.target.closest && e.target.closest('.lblrz'); if (!h || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault(); const tb = h.closest('table.grid'), d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 40 : 10);
      lblwGravar(tb.dataset.t, lblAplicar(tb, h.closest('th').getBoundingClientRect().width + d))
    });
    /* card que vira (Composição da reserva): Enter e Espaço também viram */
    document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-act=compFlip]')) { e.preventDefault(); flipComp(e.target) } });
    document.addEventListener('keydown', e => {
      if (drag && e.key === 'Escape') { endDrag(false); return }
      const gr = e.target.closest && e.target.closest('.grip'); if (!gr || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault(); const id = gr.dataset.grip; if (moveRow(id, e.key === 'ArrowUp' ? -1 : 1)) $(`.grip[data-grip="${id}"]`)?.focus()
    });
    document.addEventListener('toggle', e => { const d = e.target; if (d.matches && d.matches('details.cat')) ui.open[d.dataset.k] = d.open }, true);
    /* trocar de app/aba (celular) tira o foco da janela, não do campo: ao voltar ele fica como estava —
       sem salvar no meio, sem fechar o realce da fórmula e sem selecionar tudo (o toque seguinte apagaria o texto).
       Em window/captura: roda antes de todos os listeners de foco em document. */
    const focoJan = { el: null, change: null };
    const saiuDaJanela = e => e.target === document.activeElement && !document.hasFocus();
    window.addEventListener('focusout', e => {
      const i = e.target; if (!i.matches || !i.matches('input,textarea')) return;
      if (saiuDaJanela(e)) { focoJan.el = i; e.stopImmediatePropagation(); return }
      /* change segurado na perda da janela: sai agora, antes do commit (mesma ordem de um change normal) */
      if (focoJan.change === i) { focoJan.change = null; i.dispatchEvent(new Event('change', { bubbles: true })) }
    }, true);
    window.addEventListener('focusin', e => {
      const el = focoJan.el; if (!el) return; focoJan.el = null;
      if (e.target === el) { e.stopImmediatePropagation(); return }          // voltou ao mesmo campo: nada muda
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))          // voltou noutro lugar: fecha o anterior agora
    }, true);
    window.addEventListener('change', e => { if (saiuDaJanela(e)) { focoJan.change = e.target; e.stopImmediatePropagation() } }, true);
    document.addEventListener('focusin', e => {
      const i = e.target;
      if (i.matches('input.cell')) { if (temCm(i.dataset.id + '|' + i.dataset.m)) showComment(i.dataset.id, +i.dataset.m, false); else if (cmKey && document.activeElement !== $('#cmText')) hideComment(); i.value = fxParaTexto(S.vals[i.dataset.id][+i.dataset.m]); i.select() }
      else if (i.matches('input[data-ov],input[data-ev]')) {
        /* item do Outros com fórmula: ao editar aparece a fórmula (=30+20,5); ao sair sem mudar volta o resultado */
        const t = i.dataset.ov ? S.outx.find(x => x.id === i.dataset.ov) : S.outex.find(x => x.id === i.dataset.ev);
        if (t && t.f) i.value = fxParaTexto(t.f); i.select()
      }
      else if (i.matches('input[data-tv],input.money')) { i.select() }
    });
    document.addEventListener('focusout', e => {
      const i = e.target; if (!i.matches || !i.matches('input[data-ov],input[data-ev]')) return;
      const t = i.dataset.ov ? S.outx.find(x => x.id === i.dataset.ov) : S.outex.find(x => x.id === i.dataset.ev);
      if (t && t.f && i.value.trim() === fxParaTexto(t.f)) i.value = nf.format(t.v)
    });
    function commitCell(i) {
      const id = i.dataset.id, m = +i.dataset.m, t = i.value.trim(), old = S.vals[id][m]; let raw;
      i.removeAttribute('aria-invalid');
      if (t === fxParaTexto(old).trim()) raw = old;
      else if (t === '') raw = null;
      else if (t[0] === '=') raw = celulaFormula(i, t, old);
      else { const n = parseBR(t); if (n == null) { toast('Valor inválido'); raw = old; i.setAttribute('aria-invalid', 'true'); i.title = 'Valor inválido: o valor anterior foi mantido' } else raw = r2(n) }
      if (raw !== old) desfazerRegistrar([{ id, m, antes: old, depois: raw }]);
      S.vals[id][m] = raw; abrirSeNovo(id, m, old, raw); if (raw == null) delete S.unc[id + '|' + m]; save(); i.value = rawDisplay(raw, id + '|' + m);
      i.classList.toggle('expr', typeof raw === 'string'); updateCalcs()
    }
    /* texto "=..." digitado -> fórmula guardada; inválida, circular ou com nome desconhecido avisa e fica a anterior */
    function celulaFormula(i, t, old) {
      const id = i.dataset.id, m = +i.dataset.m; let raw;
      try { raw = fxDoTexto(t, fxPref(i)) } catch (e) { toast(FX_MSG.REF); return old }
      S.vals[id][m] = raw; const v = ev(raw, id + '|' + m); S.vals[id][m] = old;
      if (v == null) { toast(FX_MSG[FX.erro] || FX_MSG.SINTAXE); return old }
      return raw
    }
    /* alterna valor não confirmado (célula avermelhada; continua somando): Ctrl+Espaço ou o botão ! da célula no celular */
    function toggleUnc(i) {
      commitCell(i);
      const k = i.dataset.id + '|' + i.dataset.m;
      if (S.vals[i.dataset.id][+i.dataset.m] == null) { toast('Informe um valor antes'); return }
      if (S.unc[k]) delete S.unc[k]; else S.unc[k] = true;
      save(); updateCalcs(); toast(S.unc[k] ? 'Valor marcado como não confirmado' : 'Valor confirmado');
      i.value = fxParaTexto(S.vals[i.dataset.id][+i.dataset.m]); i.select()
    }
    /* o ! não tira o foco da célula: o toque nele não pode esconder o próprio botão (ele só aparece com a célula em edição) */
    document.addEventListener('mousedown', e => { if (e.target.closest && e.target.closest('.ucb')) e.preventDefault() }, true);
    document.addEventListener('focusout', e => { const i = e.target; if (i.matches && i.matches('input.cell')) commitCell(i) });
    document.addEventListener('keydown', e => {
      const i = e.target;
      if (e.key === 'Enter' && i.id === 'catN') { e.preventDefault(); addCat() }
      if (e.key === 'Enter' && i.id === 'ln-n') { e.preventDefault(); addLine(ui.addln) }
      /* campo Tipo do Outros: ↑/↓ escolhem a sugestão, Enter/Tab aceitam, Esc fecha (antes do Enter = Adicionar) */
      if ((i.id === 'on' || i.id === 'en') && sugTecla(e)) { e.preventDefault(); e.stopImmediatePropagation(); return }
      if (e.key === 'Enter' && (i.id === 'on' || i.id === 'ov')) { e.preventDefault(); addOut() }
      if (e.key === 'Enter' && (i.id === 'en' || i.id === 'ev')) { e.preventDefault(); addOute() }
      if (e.key === 'Enter' && i.id === 'yrIn') { e.preventDefault(); newYearOk() }
      if (e.key === 'Enter' && i.matches && i.matches('.lblin,.tx input.n,textarea[data-pf=n]')) { e.preventDefault(); i.blur() }
      if (e.key === 'Enter' && i.matches && i.matches('input.cell')) {
        e.preventDefault();
        const list = $$(`table[data-t="${i.closest('table').dataset.t}"] input.cell[data-m="${i.dataset.m}"]`), k = list.indexOf(i), nx = list[k + (e.shiftKey ? -1 : 1)]; nx ? nx.focus() : i.blur()
      }
      /* Ctrl+Espaço: alterna valor não confirmado (célula avermelhada; continua somando) */
      if (e.ctrlKey && e.code === 'Space' && i.matches && i.matches('input.cell')) { e.preventDefault(); toggleUnc(i) }
      if (e.key === 'Escape') $$('.pop').forEach(p => p.hidden = true);
      if (e.key === 'Escape' && cmKey && !document.querySelector('dialog[open]')) { hideComment() }
      if (e.key === 'Escape' && i.matches && i.matches('input.cell')) { i.value = rawDisplay(S.vals[i.dataset.id][+i.dataset.m]); i.blur() }
    });
    document.addEventListener('input', e => {
      const i = e.target;
      if (i.id === 'cmText' && cmKey) { if (i.value.trim()) S.cm[cmKey] = i.value; else delete S.cm[cmKey]; save(); updateCalcs() }
      if (i.id === 'q') { ui.q = i.value; $('#catlist').innerHTML = catListHTML() }
      if (i.id === 'impText') { clearTimeout(analyze.t); analyze.t = setTimeout(analyze, 300) }
      if (i.id === 'on' || i.id === 'en') sugAtualizar(i)
    });
    /* sugestões do Tipo: clique/toque escolhe sem tirar o foco do campo; ao sair do campo fecham (e o histórico é relido na próxima vez) */
    document.addEventListener('mousedown', e => {
      const it = e.target.closest && e.target.closest('.sug-it'); if (!it) return;
      e.preventDefault(); sugEscolher(+it.dataset.sug)
    }, true);
    document.addEventListener('focusout', e => { if (e.target.id === 'on' || e.target.id === 'en') { sugFechar(); sug.id = null; sug.el = null } });
    document.addEventListener('change', e => {
      const i = e.target;
      if (i.dataset.evo) { evoPeriodo(i.dataset.evo, +i.value); evoRedesenhar(i) }
      else if (i.id === 'ln-card') { const c = $('#ln-c'); if (c) { c.hidden = i.checked; c.disabled = i.checked } }
      else if (i.dataset.ln !== undefined) {
        const id = i.dataset.ln, c = S.custom.find(x => x.id === id), v = i.value.replace(/\s*\n\s*/g, ' ').trim();
        if (!DEF[id]) return; if (!v) { i.value = DEF[id].l; toast('O nome não pode ficar vazio'); return }
        if (c) c.l = v; else S.lbl[id] = v; DEF[id].l = v; i.value = v; save()
      }
      else if (i.dataset.in !== undefined) {
        const r = imp.rows[+i.dataset.in], v = i.value.trim();
        if (!r) return; if (!v) { i.value = r.n; toast('O nome não pode ficar vazio'); return }
        r.n = v; r.edited = true; i.value = v; i.title = v
      }
      else if (i.dataset.tn !== undefined) {
        const t = S.tx.find(x => x.id === i.dataset.tn), v = i.value.trim();
        if (!t) return; if (!v) { i.value = t.n; toast('O nome não pode ficar vazio'); return }
        t.n = v; i.value = v; i.title = v; save()
      }
      else if (i.dataset.tc) { const t = S.tx.find(x => x.id === i.dataset.tc); t.c = i.value; save(); render() }
      else if (i.dataset.tv) { const t = S.tx.find(x => x.id === i.dataset.tv), n = parseBR(i.value); if (n == null) { i.value = nf.format(t.v); toast('Valor inválido'); return } t.v = r2(n); save(); render() }
      else if (i.dataset.on) { const t = S.outx.find(x => x.id === i.dataset.on), v = i.value.trim(); if (!t) return; if (!v) { i.value = t.n; toast('O nome não pode ficar vazio'); return } t.n = v; i.value = v; i.title = v; save() }
      else if (i.dataset.oc) { const t = S.outx.find(x => x.id === i.dataset.oc); if (t) { t.c = i.value; save(); render() } }
      else if (i.dataset.ov) { const t = S.outx.find(x => x.id === i.dataset.ov); if (!t) return; const r = outValor(i.value); if (!r) { i.value = nf.format(t.v); return } outSetVal(t, r); save(); render() }
      else if (i.dataset.omv) { const t = S.outx.find(x => x.id === i.dataset.omv); if (!t) return; t.m = +i.value; save(); render(); toast('Gasto movido para ' + MES[t.m]) }
      else if (i.dataset.oemv) { const t = S.outex.find(x => x.id === i.dataset.oemv); if (!t) return; t.m = +i.value; save(); render(); toast('Entrada movida para ' + MES[t.m]) }
      else if (i.dataset.en) { const t = S.outex.find(x => x.id === i.dataset.en), v = i.value.trim(); if (!t) return; if (!v) { i.value = t.n; toast('O nome não pode ficar vazio'); return } t.n = v; i.value = v; i.title = v; save() }
      else if (i.dataset.ev) { const t = S.outex.find(x => x.id === i.dataset.ev); if (!t) return; const r = outValor(i.value); if (!r) { i.value = nf.format(t.v); return } outSetVal(t, r); save(); render() }
      else if (i.dataset.rc) { S.rowcat[i.dataset.rc] = i.value; i.closest('.item').querySelector('.dotc').style.background = CCOL[i.value] || CCOL.Outros; save(); rResumo() }
      else if (i.dataset.ic !== undefined) { imp.rows[+i.dataset.ic].c = i.value; imp.rows[+i.dataset.ic].auto = false; renderImp() }
      else if (i.dataset.pf) {
        const p = S.pend.find(x => x.id === i.dataset.id), f = i.dataset.pf;
        if (f === 'ok') { p.ok = i.checked; i.closest('.li').classList.toggle('done', p.ok) }
        else if (f === 'v') { const n = parseBR(i.value); p.v = n == null ? null : r2(n); i.value = p.v == null ? '' : nf.format(p.v) }
        else p[f] = f === 'n' ? i.value.replace(/\s*\n\s*/g, ' ').trim() : i.value; save(); pendSums()
      }
      else if (i.id === 'impMonth' || i.id === 'impCard' || i.id === 'impMode') { if (imp.rows.length) renderImp() }
      else if (i.id === 'impFile' && i.files[0]) readFile(i.files[0]);
      else if (i.id === 'impText') analyze();
      else if (i.id === 'restoreFile' && i.files[0]) {
        i.files[0].text().then(t => {
          confirmarSe(TXT.restaurar, () => {
          let bruto = null; try { bruto = JSON.parse(t) } catch (_) { toast('Arquivo de backup inválido'); i.value = ''; return }
          /* backup diário de casa cifrada (edição Pages): só a API da própria casa abre */
          (bruto && bruto.formato === 'cifrado' ? rpc('abrirBackup', bruto) : Promise.resolve(bruto)).then(j => { try {
            let db = null; if (j.db && j.db.years) db = j.db;
            /* backup diário do Drive (backend/backup.js): as tabelas da planilha */
            else if (j.formato === 'tabelas' && j.dados && Array.isArray(j.dados.anos)) { const ys = hydrate(j.dados), k = Object.keys(ys).map(Number).sort((a, b) => a - b); if (k.length) db = { v: 2, cur: k.includes(curY) ? curY : k[k.length - 1], years: ys } } else { const o = j.estado || j; if (o && o.vals && o.tx) db = { v: 2, cur: 2026, years: { 2026: o } } }
            if (!db || !Object.keys(db.years).length || !Object.values(db.years).every(y => y && y.vals && y.tx)) throw 0;
            sanearAnos(db.years); if (!Object.keys(db.years).length) throw 0;
            DB = db; Y = +DB.cur; if (!DB.years[Y]) Y = +Object.keys(DB.years).map(Number).sort((a, b) => a - b)[0]; S = DB.years[Y]; migrate(); curM = curMonth(); ui.cm = lastTx(); ui.cardOpen = false; ui.tc = null; save(); render(); toast('Backup restaurado')
          } catch (err) { toast('Arquivo de backup inválido') } i.value = ''
          }, err => { toast(errTxt(err)); i.value = '' })
          }, () => { i.value = '' })
        })
      }
    });

;
/* ===== frontend/js/features/formula-edicao ===== */

    /* ---------- edição de fórmula: apontar células e ver as referências coloridas, como no Excel ----------
       Com a célula em edição começando por "=" e o cursor depois de =, operador, "(" ou ";": clicar (ou tocar) noutra
       célula escreve [Linha·Mês] no cursor sem sair da edição; arrastar vira intervalo [Linha·Jan:Mar] (ou a lista das
       células, se pegar várias linhas); clicar de novo logo em seguida troca a referência que acabou de entrar.
       Enquanto edita, o campo cresce para a direita e cada referência ganha uma cor, repetida na borda da célula citada. */
    const FX_CORES = ['#2f6fdb', '#d9480f', '#2b8a3e', '#ae3ec9', '#c2255c', '#b07d00'];
    const fxEd = { i: null, ins: null, drag: null, engole: false };
    const fxEhFormula = i => !!i && i.matches && i.matches('input.cell') && i.value.trimStart()[0] === '=';
    const fxPref = i => i.closest('table.grid').dataset.t.split('-');
    /* ponto da fórmula onde cabe uma referência (ou logo depois da que acabou de entrar, para trocá-la) */
    function fxPodeApontar(i) {
      if (!fxEhFormula(i) || i.selectionStart == null) return false;
      const c = i.selectionStart;
      if (fxEd.i === i && fxEd.ins && c === fxEd.ins.b && i.selectionEnd === c) return true;
      return /[=+\-*/(;]$/.test(i.value.slice(0, Math.min(c, i.selectionEnd)).trimEnd())
    }
    /* célula de mês que pode ser citada: valor digitado, linha calculada (Total, Saldo) ou cartão com lançamentos */
    function fxAlvo(td) {
      if (!td || !td.closest('table.grid')) return null;
      const i = td.querySelector('input.cell'); if (i) return { id: i.dataset.id, m: +i.dataset.m, td };
      const c = td.dataset.calc ? td : td.querySelector('[data-calc]');
      return c && /^\d+$/.test(c.dataset.k) ? { id: c.dataset.calc, m: +c.dataset.k, td } : null
    }
    /* texto das referências entre a célula a e a b */
    function fxTextoBloco(a, b) {
      if (a.id === b.id) return fxRefTexto(a.id, Math.min(a.m, b.m), Math.max(a.m, b.m));
      const linhas = new Map();
      selBloco(a.td, b.td).forEach(k => { const [, id, m] = k.split('|'); if (!/^\d+$/.test(m)) return; const r = linhas.get(id) || { a: 12, b: -1 }; r.a = Math.min(r.a, +m); r.b = Math.max(r.b, +m); linhas.set(id, r) });
      return [...linhas].map(([id, r]) => fxRefTexto(id, r.a, r.b)).join(';')
    }
    function fxEscrever(i, txt) {
      const v = i.value, a = fxEd.ins ? fxEd.ins.a : Math.min(i.selectionStart, i.selectionEnd), b = fxEd.ins ? fxEd.ins.b : Math.max(i.selectionStart, i.selectionEnd);
      i.value = v.slice(0, a) + txt + v.slice(b); fxEd.ins = { a, b: a + txt.length }; i.setSelectionRange(fxEd.ins.b, fxEd.ins.b); fxAtualizar(i)
    }

    /* ---------- campo largo + cores ---------- */
    let fxCanvas = null;   /* span escondido que mede o texto */
    function fxLargura(i) {
      const cs = getComputedStyle(i), pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + 16;
      if (!fxCanvas) { fxCanvas = document.createElement('span'); fxCanvas.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre'; document.body.appendChild(fxCanvas) }
      fxCanvas.style.font = cs.font; fxCanvas.textContent = i.value; return Math.ceil(fxCanvas.offsetWidth + pad)
    }
    function fxLimparCores() { $$('table.grid td.fxref').forEach(td => { td.classList.remove('fxref'); td.style.removeProperty('--fxc') }) }
    function fxSair(i) {
      fxLimparCores(); const td = i && i.closest('td'); if (!td) return;
      td.classList.remove('fxed'); td.style.removeProperty('min-width'); td.style.removeProperty('--fxw'); td.querySelector('.fxov')?.remove()
    }
    function fxAtualizar(i) {
      if (!fxEhFormula(i)) { fxSair(i); return }
      const td = i.closest('td');
      if (!td.classList.contains('fxed')) { td.style.minWidth = td.offsetWidth + 'px'; td.classList.add('fxed') }
      td.style.setProperty('--fxw', Math.max(td.offsetWidth, Math.min(560, fxLargura(i))) + 'px');
      let ov = td.querySelector('.fxov');
      if (!ov) { ov = document.createElement('div'); ov.className = 'fxov'; ov.setAttribute('aria-hidden', 'true'); td.appendChild(ov) }
      const cs = getComputedStyle(i); ov.style.font = cs.font; ov.style.paddingLeft = cs.paddingLeft; ov.style.paddingRight = cs.paddingRight;
      const refs = fxRefsNoTexto(i.value, fxPref(i)), v = i.value; let h = '', p = 0;
      fxLimparCores();
      refs.forEach((r, n) => {
        const cor = FX_CORES[n % FX_CORES.length];
        h += esc(v.slice(p, r.i)) + `<span style="color:${cor}">${esc(v.slice(r.i, r.f))}</span>`; p = r.f;
        if (r.id) for (let m = r.m0; m <= r.m1; m++) fxCelulasDe(r.id, m).forEach(c => { if (!c.classList.contains('fxref')) { c.classList.add('fxref'); c.style.setProperty('--fxc', cor) } })
      });
      ov.innerHTML = h + esc(v.slice(p)) + ' '; ov.scrollLeft = i.scrollLeft
    }
    const fxCelulasDe = (id, m) => [...$$(`table.grid input.cell[data-id="${id}"][data-m="${m}"]`).map(x => x.closest('td')), ...$$(`table.grid [data-calc="${id}"][data-k="${m}"]`).map(x => x.closest('td'))];

    /* ---------- ponteiro ---------- */
    document.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      const i = document.activeElement; if (!fxPodeApontar(i)) { fxEd.ins = null; return }
      const td = e.target.closest && e.target.closest('table.grid td'); if (!td || td.contains(i)) return;
      const a = fxAlvo(td); if (!a) return;
      e.preventDefault(); e.stopImmediatePropagation(); fxEd.engole = true;
      if (!(fxEd.i === i && fxEd.ins && i.selectionStart === fxEd.ins.b)) fxEd.ins = null;
      fxEd.i = i; fxEscrever(i, fxTextoBloco(a, a)); fxEd.drag = { i, a, b: a }
    }, true);
    document.addEventListener('pointermove', e => {
      const d = fxEd.drag; if (!d) return;
      const el = document.elementFromPoint(e.clientX, e.clientY), td = el && el.closest && el.closest('table.grid td');
      const b = td && td.closest('table.grid') === d.a.td.closest('table.grid') && fxAlvo(td); if (!b || b.td === d.b.td) return;
      d.b = b; fxEscrever(d.i, fxTextoBloco(d.a, b))
    });
    const fxSoltar = () => { if (fxEd.drag) { fxEd.drag = null; fxEd.i && fxEd.i.focus() } };
    document.addEventListener('pointerup', fxSoltar);
    document.addEventListener('pointercancel', fxSoltar);
    /* o clique que apontou uma célula não abre lançamentos, não marca pago, não seleciona */
    document.addEventListener('click', e => { if (fxEd.engole) { fxEd.engole = false; e.preventDefault(); e.stopImmediatePropagation() } }, true);
    document.addEventListener('mousedown', e => { if (fxEd.engole) e.preventDefault() }, true);

    /* ---------- teclado / digitação ---------- */
    document.addEventListener('input', e => { if (e.target.matches && e.target.matches('input.cell')) { if (e.target === fxEd.i) fxEd.ins = null; fxAtualizar(e.target) } });
    ['keyup', 'select', 'scroll'].forEach(t => document.addEventListener(t, e => {
      const i = e.target; if (!(i.matches && i.matches('input.cell')) || i !== document.activeElement) return;
      const ov = i.closest('td').querySelector('.fxov'); if (ov) ov.scrollLeft = i.scrollLeft
    }, true));
    document.addEventListener('focusin', e => { if (e.target.matches && e.target.matches('input.cell')) { fxEd.i = e.target; fxEd.ins = null; fxAtualizar(e.target) } });
    document.addEventListener('focusout', e => { const i = e.target; if (i.matches && i.matches('input.cell')) { fxSair(i); if (fxEd.i === i) { fxEd.i = null; fxEd.ins = null } } });

;
/* ===== frontend/js/features/planilha ===== */

    /* ---------- tabelas como planilha: teclado, desfazer, colar bloco e alça de repetir ---------- */

    /* ---------- desfazer / refazer (Ctrl+Z, Ctrl+Y ou Ctrl+Shift+Z) ----------
       cada lote é uma ação: editar uma célula, apagar a seleção, colar um bloco, arrastar a alça */
    const desf = { feito: [], refazer: [] };
    function desfazerRegistrar(itens) {
      itens = itens.filter(x => x.antes !== x.depois); if (!itens.length) return;
      desf.feito.push({ ano: Y, itens }); if (desf.feito.length > 50) desf.feito.shift(); desf.refazer.length = 0
    }
    function desfazerAplicar(de, para, lado) {
      const l = de.pop(); if (!l) { toast(lado === 'antes' ? 'Nada para desfazer' : 'Nada para refazer'); return }
      if (l.ano !== Y) { de.length = 0; toast('Desfazer vale só para o ano aberto'); return }
      l.itens.forEach(x => { if (!Array.isArray(S.vals[x.id])) return; S.vals[x.id][x.m] = x[lado]; if (x[lado] == null) delete S.unc[x.id + '|' + x.m] });
      para.push(l); save(); render();
      toast((lado === 'antes' ? 'Desfeito' : 'Refeito') + (l.itens.length > 1 ? ` (${l.itens.length} células)` : ''))
    }
    const desfazer = () => desfazerAplicar(desf.feito, desf.refazer, 'antes');
    const refazer = () => desfazerAplicar(desf.refazer, desf.feito, 'depois');

    /* célula de valor digitável (não é total, nem cartão com lançamentos) */
    const celEditavel = td => td && td.querySelector('input.cell');
    /* muda várias células de uma vez (apagar, colar, repetir): um lote só no desfazer */
    /* gasto preenchido numa célula vazia nasce em aberto (o padrão "mês passado = pago" vale só para o que já existia) */
    function abrirSeNovo(id, m, antes, depois) {
      if ((antes == null || antes === '') && depois != null && depois !== '' && Array.isArray(S.paid[id])) S.paid[id][m] = false
    }
    function celulasGravar(mud) {
      mud = mud.filter(x => x.antes !== x.depois); if (!mud.length) return 0;
      mud.forEach(x => { S.vals[x.id][x.m] = x.depois; abrirSeNovo(x.id, x.m, x.antes, x.depois); if (x.depois == null) delete S.unc[x.id + '|' + x.m] });
      desfazerRegistrar(mud); save(); render(); return mud.length
    }

    /* ---------- teclado ----------
       pronto (acabou de entrar na célula, texto todo selecionado) ou digitando por cima: setas e Tab andam entre as células.
       editando (F2, duplo clique ou clique dentro da célula já em edição): setas andam no texto. Fórmula: setas sempre no texto. */
    const kb = { modo: 'pronto', sel: null };
    document.addEventListener('focusin', e => { if (e.target.matches && e.target.matches('input.cell')) kb.modo = 'pronto' });
    document.addEventListener('input', e => { if (e.target.matches && e.target.matches('input.cell') && kb.modo === 'pronto') kb.modo = 'digitando' });
    document.addEventListener('pointerdown', e => { const i = e.target; if (i.matches && i.matches('input.cell') && i === document.activeElement) kb.modo = 'editando' });
    document.addEventListener('dblclick', e => { const i = e.target; if (i.matches && i.matches('input.cell')) { kb.modo = 'editando'; const n = i.value.length; i.setSelectionRange(n, n) } });
    /* vizinha de td na grade (linha/coluna), só células de valor; null na borda */
    function celVizinha(td, dr, dc) {
      const tb = td.closest('table.grid'), trs = [...tb.tBodies[0].rows].filter(tr => tr.querySelector('td[data-m]') && !tr.classList.contains('payrow'));
      let r = trs.indexOf(td.parentNode), c = td.cellIndex;
      for (; ;) {
        r += dr; c += dc; const tr = trs[r]; if (!tr) return null; const x = tr.cells[c]; if (!x) return null;
        if (dr ? celEditavel(x) : selKey(x)) return x; if (!dr && !x.dataset.m) return null
      }
    }
    function celIr(i, dr, dc) {
      let td = celVizinha(i.closest('td'), dr, dc);
      while (td && !celEditavel(td)) td = celVizinha(td, dr, dc);
      if (!td) return false; selLimpar(); kb.sel = null; td.querySelector('input.cell').focus(); return true
    }
    /* Shift+setas: estende a seleção (soma/média, Ctrl+C, Delete) a partir da célula em edição */
    function celEstender(i, dr, dc) {
      const td = i.closest('td'); if (!kb.sel || kb.sel.a !== td) kb.sel = { a: td, b: td };
      const nx = celVizinha(kb.sel.b, dr, dc); if (!nx) return;
      kb.sel.b = nx; sel.clear(); selBloco(kb.sel.a, nx).forEach(k => sel.add(k)); selRefresh()
    }
    const SETAS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    document.addEventListener('keydown', e => {
      const i = e.target, naCel = i.matches && i.matches('input.cell');
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) {
        /* em outro campo de texto, ou digitando na célula, vale o desfazer do próprio campo */
        const txt = i.matches && i.matches('input,textarea,[contenteditable]') && !(naCel && kb.modo === 'pronto');
        if (txt) return; e.preventDefault(); if (naCel) i.blur();
        (e.key.toLowerCase() === 'y' || e.shiftKey) ? refazer() : desfazer(); return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel.size > 1 && (!naCel || kb.modo === 'pronto') && !(i.matches && i.matches('input:not(.cell),textarea,select'))) {
        e.preventDefault(); if (naCel) i.blur();
        const mud = [];
        $$('table.grid td.csel').forEach(td => { const c = celEditavel(td); if (c) mud.push({ id: c.dataset.id, m: +c.dataset.m, antes: S.vals[c.dataset.id][+c.dataset.m], depois: null }) });
        const n = celulasGravar(mud); selLimpar(); toast(n ? `${n} células limpas` : 'Nada para limpar aqui (totais e cartões não são digitados)'); return
      }
      if (!naCel || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'F2') { e.preventDefault(); kb.modo = 'editando'; const n = i.value.length; i.setSelectionRange(n, n); return }
      if (e.key === 'Tab') { if (celIr(i, 0, e.shiftKey ? -1 : 1)) e.preventDefault(); return }
      const d = SETAS[e.key]; if (!d || kb.modo === 'editando' || fxEhFormula(i)) return;
      e.preventDefault(); if (e.shiftKey) celEstender(i, d[0], d[1]); else celIr(i, d[0], d[1])
    });

    /* ---------- Ctrl+V: um bloco copiado do Excel / Google Planilhas preenche várias células ---------- */
    document.addEventListener('paste', e => {
      const a = document.activeElement, txt = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
      const naCel = a && a.matches && a.matches('input.cell');
      if (a && a.matches && a.matches('input:not(.cell),textarea')) return;
      const ini = naCel ? a.closest('td') : $('table.grid td.csel'); if (!ini) return;
      const linhas = txt.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map(l => l.split('\t'));
      if (naCel && linhas.length === 1 && linhas[0].length === 1) return;   /* um valor só: cola no campo, como sempre */
      e.preventDefault(); if (naCel) a.blur();
      const mud = []; let ign = 0, td0 = ini;
      linhas.forEach((l, r) => {
        let tdL = td0;
        l.forEach((v, c) => {
          if (!tdL) { ign++; return }
          const i = celEditavel(tdL), s = v.trim();
          if (!i) { if (s) ign++ } else {
            const n = s === '' ? null : s[0] === '=' ? null : parseBR(s);
            if (s && (s[0] === '=' || n == null)) ign++; else mud.push({ id: i.dataset.id, m: +i.dataset.m, antes: S.vals[i.dataset.id][+i.dataset.m], depois: n == null ? null : r2(n) })
          }
          if (c < l.length - 1) tdL = celVizinha(tdL, 0, 1)
        });
        if (r < linhas.length - 1) { td0 = td0 && celVizinha2(td0); if (!td0) ign += linhas.slice(r + 1).reduce((x, y) => x + y.filter(Boolean).length, 0) }
      });
      const n = celulasGravar(mud); selLimpar();
      toast(`${n} valores colados` + (ign ? ` · ${ign} ignorados (totais, cartões, fórmulas ou texto)` : ''))
    });
    /* linha de baixo, mesma coluna, contando também linhas calculadas (o bloco colado mantém o formato) */
    function celVizinha2(td) {
      const tb = td.closest('table.grid'), trs = [...tb.tBodies[0].rows].filter(tr => tr.querySelector('td[data-m]') && !tr.classList.contains('payrow'));
      const tr = trs[trs.indexOf(td.parentNode) + 1]; return tr ? tr.cells[td.cellIndex] || null : null
    }

    /* ---------- alça de repetir: o quadradinho no canto da célula em edição; arrastar pelos meses copia o valor ----------
       fórmula copiada leva as referências junto (um mês para o lado = referências um mês para o lado) */
    const alca = { el: null, ar: null };
    function alcaMostrar(i) {
      if (!alca.el) { alca.el = document.createElement('span'); alca.el.className = 'alca'; alca.el.title = 'Arraste para repetir nos outros meses'; alca.el.setAttribute('aria-hidden', 'true') }
      i.closest('td').appendChild(alca.el)
    }
    document.addEventListener('focusin', e => { if (e.target.matches && e.target.matches('input.cell')) alcaMostrar(e.target) });
    document.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('input.cell') && !alca.ar && alca.el) alca.el.remove() });
    document.addEventListener('pointerdown', e => {
      if (e.target !== alca.el || e.button > 0) return;
      e.preventDefault(); e.stopImmediatePropagation(); fxEd.engole = true;
      const i = alca.el.closest('td').querySelector('input.cell'); commitCell(i);
      alca.ar = { i, id: i.dataset.id, m: +i.dataset.m, fim: +i.dataset.m }; document.body.classList.add('selecting')
    }, true);
    function alcaMarcar() {
      const a = alca.ar; $$('table.grid td.fillr').forEach(td => td.classList.remove('fillr'));
      const tr = a.i.closest('tr'); for (let m = Math.min(a.m, a.fim); m <= Math.max(a.m, a.fim); m++) { const c = tr.querySelector(`input.cell[data-m="${m}"]`); if (c && m !== a.m) c.closest('td').classList.add('fillr') }
    }
    document.addEventListener('pointermove', e => {
      if (!alca.ar) return; const el = document.elementFromPoint(e.clientX, e.clientY), td = el && el.closest && el.closest('td[data-m]');
      if (!td || td.parentNode !== alca.ar.i.closest('tr')) return; alca.ar.fim = +td.dataset.m; alcaMarcar()
    });
    function alcaSoltar(ok) {
      const a = alca.ar; if (!a) return; alca.ar = null; document.body.classList.remove('selecting');
      $$('table.grid td.fillr').forEach(td => td.classList.remove('fillr'));
      if (!ok || a.fim === a.m) { a.i.focus(); return }
      const raw = S.vals[a.id][a.m], tr = a.i.closest('tr'), mud = []; let fora = 0;
      for (let m = Math.min(a.m, a.fim); m <= Math.max(a.m, a.fim); m++) {
        if (m === a.m || !tr.querySelector(`input.cell[data-m="${m}"]`)) continue;
        const v = fxDeslocar(raw, m - a.m); if (raw != null && v == null) { fora++; continue }
        mud.push({ id: a.id, m, antes: S.vals[a.id][m], depois: v })
      }
      const n = celulasGravar(mud);
      toast(n ? `Repetido em ${n} ${n > 1 ? 'meses' : 'mês'}` + (fora ? ` · ${fora} fora do ano (a fórmula cita meses que não existem)` : '') : 'Nada mudou');
      $(`table.grid input.cell[data-id="${a.id}"][data-m="${a.m}"]`)?.focus()
    }
    document.addEventListener('pointerup', () => alcaSoltar(true));
    document.addEventListener('pointercancel', () => alcaSoltar(false));

;
/* ===== frontend/js/main ===== */

    migrate();
    boot();

