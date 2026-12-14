/* Edição Pages: carrega o app depois do login (o index.html público só tem a casca, as telas e este arquivo).
   1. espera o login (CF, de pages/web/telas.html);
   2. pede à API a edição e o ano inicial da casa (não ficam no site: a casa principal tem nomes da família);
   3. injeta os dois, mostra a casca e carrega app.js. */
(function () {
  'use strict';
  function injetar(codigo, nome) {
    var s = document.createElement('script');
    s.text = codigo + '\n//# sourceURL=' + nome;
    document.body.appendChild(s);
  }
  function carregar(src) {
    return new Promise(function (ok, erro) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = function () { erro(new Error('Não foi possível carregar o app (' + src + '). Confira a internet e recarregue a página.')); };
      document.body.appendChild(s);
    });
  }
  /* o host do site guarda os arquivos em cache por alguns minutos; versao.json é pedido sem cache e dá o código
     de versão do app.js, assim uma publicação nova vale na próxima abertura. Se falhar, carrega app.js sem versão. */
  function versaoApp() {
    if (!window.fetch) return Promise.resolve('');
    return fetch('versao.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { return /^[0-9a-f]{6,64}$/.test(j && j.v) ? j.v : ''; }).catch(function () { return ''; });
  }
  function falhou(e) {
    var raiz = document.getElementById('auth-root');
    if (!raiz) return;
    raiz.className = 'cf-falha';
    raiz.setAttribute('role', 'alert');
    raiz.textContent = (e && e.message) || String(e);
  }
  if (!window.CF) { falhou(new Error('As telas de login não carregaram. Recarregue a página.')); return; }
  window.CF.pronto()
    .then(function () { return window.CF.chamar('edicao'); })
    .then(function (r) {
      window.CF.ajustes = r.ajustes || null;
      injetar(r.seed, 'edicao-pages/seed.js');
      injetar(r.edicao, 'edicao-pages/edicao.js');
      var app = document.querySelector('.app');
      if (app) app.hidden = false;
      return versaoApp().then(function (v) { return carregar('app.js' + (v ? '?v=' + v : '')); });
    })
    .catch(falhou);
})();
