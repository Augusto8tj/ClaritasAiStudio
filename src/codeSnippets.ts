// /src/codeSnippets.ts
// Código completo do backend Claritas para Google Apps Script (code.gs)

export const GAS_CODE_GS = `/**
 * ============================================================================
 * CLARITAS — BACKEND GOOGLE SHEETS + GOOGLE APPS SCRIPT + GOOGLE DRIVE
 * ============================================================================
 * Arquitetura: Planilha Google + Apps Script (Web App)
 * Fuso Horário: America/Sao_Paulo
 * Recursos:
 *  - Autenticação própria com SHA-256 + salt aleatório (auto-migração de senha provisória)
 *  - Sessão via CacheService (12h) + Proteção contra força bruta (5 falhas -> 15 min)
 *  - LockService exclusivamente em rotas de escrita (leituras, PING e LOGIN sem trava)
 *  - Particionamento automático de textos/JSON > 49.900 chars em Documento_Partes
 *  - Gravação segura de texto (.setNumberFormat('@')) contra corrupção de datas/zeros
 *  - Merge seguro por id + atualizadoEm + deletedIds e idempotência por clientRequestId
 *  - Histórico de versões (Historico_Versoes) + Trava leve de edição simultânea (180s)
 *  - Arquivamento e listagem de arquivos/PDFs no Google Drive (com opção ZIP)
 *  - Trilha de auditoria imutável na aba Logs
 * ============================================================================
 */

var TIMEZONE = 'America/Sao_Paulo';
var CHUNK_LIMIT = 49900;
var CHUNK_PREFIX = '[[APP_CHUNK_V1::';
var CHUNK_SUFFIX = ']]';
var SESSION_TTL_SECONDS = 43200; // 12 horas
var LOCK_TIMEOUT_MS = 25000;
var EDIT_LOCK_TTL_SECONDS = 180;
var IDEMPOTENCY_TTL_SECONDS = 300;
var BRUTE_FORCE_MAX_ATTEMPTS = 5;
var BRUTE_FORCE_LOCK_MINUTES = 15;

var TAB_SCHEMAS = {
  Usuarios: [
    'ID', 'Nome', 'Login', 'Nivel', 'GrupoOuSetor', 'CargoOuFuncao',
    'Ativo', 'SenhaHash', 'FalhasLogin', 'BloqueadoAte', 'PreferenciasJSON'
  ],
  Transacoes: ['id', 'userId', 'description', 'amount', 'type', 'category', 'date', 'atualizadoEm'],
  Metas: ['id', 'userId', 'name', 'targetAmount', 'currentAmount', 'deadline', 'imageUrl', 'imageHint', 'atualizadoEm'],
  Orcamento: ['id', 'userId', 'limitsJSON', 'atualizadoEm'],
  Performance_Robos: ['id', 'userId', 'version', 'robotsJSON', 'atualizadoEm'],
  Logs_Decisoes: ['id', 'userId', 'version', 'asset', 'decision', 'result', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Historico_Evolucao: ['id', 'userId', 'version', 'assetSymbol', 'historyJSON', 'atualizadoEm'],
  Perfis_Ativos: ['id', 'userId', 'assetSymbol', 'payloadJSON', 'atualizadoEm'],
  Logs_Preditivos: ['id', 'userId', 'archived', 'asset', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Decisoes_Conselho: ['id', 'userId', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Modelos_Preditivos: ['id', 'userId', 'modelsJSON', 'atualizadoEm'],
  Backtests: ['id', 'userId', 'asset', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Benchmarks_Ollama: ['id', 'userId', 'model', 'testType', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Ticks_Digitos: ['id', 'userId', 'symbol', 'timestamp', 'price', 'atualizadoEm'],
  Trades_HF: ['id', 'userId', 'symbol', 'status', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Memoria_Quant: ['id', 'userId', 'version', 'symbol', 'winsJSON', 'lossesJSON', 'atualizadoEm'],
  Calibracao_Crypto: ['id', 'userId', 'kind', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Estatisticas_Edge: ['id', 'userId', 'key', 'rule', 'gravityState', 'symbol', 'n', 'wins', 'pnl', 'posteriorMean', 'lowerBound', 'payloadJSON', 'atualizadoEm'],
  Estudo_Eventos: ['id', 'userId', 'symbol', 'btcDirection', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Trades_Live_Crypto: ['id', 'userId', 'symbol', 'direction', 'status', 'profit', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Trades_Shadow_Crypto: ['id', 'userId', 'symbol', 'direction', 'status', 'result', 'pnl', 'timestamp', 'payloadJSON', 'atualizadoEm'],
  Documento_Partes: ['Chave', 'ParteIndex', 'TotalPartes', 'Conteudo', 'AtualizadoEm'],
  Historico_Versoes: ['ID', 'Entidade', 'RegistroID', 'Usuario', 'DataHora', 'Resumo', 'SnapshotJSON'],
  ConfigSistema: ['Chave', 'Valor', 'AtualizadoEm', 'AtualizadoPor'],
  Logs: ['DataHora', 'Usuario', 'Acao', 'Referencia', 'Detalhes']
};

var ENTITY_TABS = [
  'Transacoes', 'Metas', 'Orcamento', 'Performance_Robos', 'Logs_Decisoes',
  'Historico_Evolucao', 'Perfis_Ativos', 'Logs_Preditivos', 'Decisoes_Conselho',
  'Modelos_Preditivos', 'Backtests', 'Benchmarks_Ollama', 'Ticks_Digitos',
  'Trades_HF', 'Memoria_Quant', 'Calibracao_Crypto', 'Estatisticas_Edge',
  'Estudo_Eventos', 'Trades_Live_Crypto', 'Trades_Shadow_Crypto'
];

// ============================================================================
// 1. INICIALIZAÇÃO DA PLANILHA (EXECUTE UMA VEZ NO EDITOR DO APPS SCRIPT)
// ============================================================================

function inicializarEstruturaPlanilha() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TIMEZONE);

  var tabNames = Object.keys(TAB_SCHEMAS);
  for (var i = 0; i < tabNames.length; i++) {
    var name = tabNames[i];
    var headers = TAB_SCHEMAS[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
    }
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setNumberFormat('@').setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#e2e8f0');
      sheet.setFrozenRows(1);
    } else {
      // Garante colunas adicionais sem apagar dados existentes
      var existingHeaders = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
      for (var c = 0; c < headers.length; c++) {
        if (existingHeaders.indexOf(headers[c]) === -1) {
          var nextCol = sheet.getLastColumn() + 1;
          gravarCelulaTextoSeguro(sheet, 1, nextCol, headers[c]);
          sheet.getRange(1, nextCol).setFontWeight('bold').setBackground('#e2e8f0');
        }
      }
    }
  }

  // Cria usuário Admin inicial com senha provisória "123456" (auto-migra para SHA-256 no 1º login)
  var userSheet = ss.getSheetByName('Usuarios');
  if (userSheet.getLastRow() < 2) {
    var adminRow = [
      'usr_admin_001',
      'Administrador Claritas',
      'admin',
      'ADMIN',
      'Administração',
      'Administrador do Sistema',
      'SIM',
      '123456',
      '0',
      '',
      JSON.stringify({ email: 'admin@claritas.local', inactivityMinutes: 15, resetRequested: false })
    ];
    gravarLinhaTextoSeguro(userSheet, 2, adminRow);
  }

  // Configurações padrão
  var configSheet = ss.getSheetByName('ConfigSistema');
  if (configSheet.getLastRow() < 2) {
    var agora = formatarDataHoraAgora();
    gravarLinhaTextoSeguro(configSheet, 2, ['APP_NAME', 'Claritas', agora, 'SISTEMA']);
    gravarLinhaTextoSeguro(configSheet, 3, ['SCHEMA_VERSION', '1.0.0', agora, 'SISTEMA']);
  }

  registrarLog(ss, 'SISTEMA', 'INICIALIZAR_PLANILHA', 'ESTRUTURA', 'Estrutura Claritas verificada/criada com ' + tabNames.length + ' abas.');
  return { success: true, message: 'Estrutura Claritas inicializada com sucesso.', tabs: tabNames.length };
}

// ============================================================================
// 2. PONTOS DE ENTRADA HTTP (doGet / doPost — ANTI-CORS)
// ============================================================================

function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var action = String(params.action || 'PING').toUpperCase();
    var req = {
      action: action,
      token: params.token || '',
      entity: params.entity || '',
      recordId: params.recordId || '',
      folder: params.folder || '',
      limit: params.limit ? Number(params.limit) : 500
    };
    return responderJson(despacharAcaoLeitura(req));
  } catch (err) {
    return responderJson({ success: false, error: err && err.message ? err.message : String(err) });
  }
}

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var req = JSON.parse(raw);
    var action = String(req.action || '').toUpperCase();
    req.action = action;

    // Ações sem LockService (resposta instantânea)
    var acoesSemLock = {
      PING: true,
      LOGIN: true,
      LOGOUT: true,
      VERIFICAR_SESSAO: true,
      GET_ALL: true,
      LISTAR_ENTIDADE: true,
      LISTAR_USUARIOS: true,
      LISTAR_LOGS: true,
      LISTAR_VERSOES: true,
      LISTAR_ARQUIVOS_DRIVE: true,
      OBTER_CONFIG_DRIVE: true,
      LOCK_EDICAO: true,
      LIBERAR_LOCK_EDICAO: true
    };

    if (acoesSemLock[action]) {
      return responderJson(despacharAcaoSemLock(req));
    }

    // Idempotência para rotas de escrita
    var cache = CacheService.getScriptCache();
    var reqId = req.clientRequestId ? String(req.clientRequestId).trim() : '';
    if (reqId) {
      var cachedResp = cache.get('idemp_' + reqId);
      if (cachedResp) {
        return responderJson(JSON.parse(cachedResp));
      }
    }

    // LockService exclusivo para rotas de escrita
    var lock = LockService.getScriptLock();
    lock.waitLock(LOCK_TIMEOUT_MS);
    try {
      // Re-verifica idempotência dentro do lock
      if (reqId) {
        var cachedInside = cache.get('idemp_' + reqId);
        if (cachedInside) {
          return responderJson(JSON.parse(cachedInside));
        }
      }
      var result = despacharAcaoEscrita(req);
      if (reqId && result && result.success) {
        var serialized = JSON.stringify(result);
        if (serialized.length < 95000) {
          cache.put('idemp_' + reqId, serialized, IDEMPOTENCY_TTL_SECONDS);
        }
      }
      return responderJson(result);
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return responderJson({ success: false, error: err && err.message ? err.message : String(err) });
  }
}

function responderJson(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================================
// 3. ROTEADORES (LEITURA / SEM LOCK vs. ESCRITA COM LOCK)
// ============================================================================

function despacharAcaoLeitura(req) {
  switch (req.action) {
    case 'PING':
      return {
        success: true,
        app: 'Claritas',
        timezone: TIMEZONE,
        serverTime: formatarDataHoraAgora(),
        version: '1.0.0'
      };
    case 'VERIFICAR_SESSAO':
      var sessao = exigirSessao(req);
      return { success: true, user: sessao };
    case 'GET_ALL':
      return handleGetAll(req);
    case 'LISTAR_ENTIDADE':
      return handleListarEntidade(req);
    case 'LISTAR_USUARIOS':
      return handleListarUsuarios(req);
    case 'LISTAR_LOGS':
      return handleListarLogs(req);
    case 'LISTAR_VERSOES':
      return handleListarVersoes(req);
    case 'LISTAR_ARQUIVOS_DRIVE':
      return handleListarArquivosDrive(req);
    case 'OBTER_CONFIG_DRIVE':
      return handleObterConfigDrive(req);
    default:
      return { success: false, error: 'Ação de leitura não reconhecida: ' + req.action };
  }
}

function despacharAcaoSemLock(req) {
  switch (req.action) {
    case 'LOGIN':
      return handleLogin(req);
    case 'LOGOUT':
      return handleLogout(req);
    case 'LOCK_EDICAO':
      return handleLockEdicao(req);
    case 'LIBERAR_LOCK_EDICAO':
      return handleLiberarLockEdicao(req);
    default:
      return despacharAcaoLeitura(req);
  }
}

function despacharAcaoEscrita(req) {
  switch (req.action) {
    case 'INICIALIZAR_PLANILHA':
      exigirAdmin(req);
      return inicializarEstruturaPlanilha();
    case 'AUTOCADASTRO':
      return handleAutocadastro(req);
    case 'SOLICITAR_RESET_SENHA':
      return handleSolicitarResetSenha(req);
    case 'ALTERAR_SENHA':
      return handleAlterarSenha(req);
    case 'ATUALIZAR_PERFIL':
      return handleAtualizarPerfil(req);
    case 'SALVAR_USUARIO':
      return handleSalvarUsuarioAdmin(req);
    case 'APROVAR_USUARIO':
      return handleAprovarUsuario(req);
    case 'REJEITAR_USUARIO':
      return handleRejeitarUsuario(req);
    case 'RESETAR_SENHA_ADMIN':
      return handleResetarSenhaAdmin(req);
    case 'SALVAR_REGISTRO':
      return handleSalvarRegistro(req);
    case 'EXCLUIR_REGISTRO':
      return handleExcluirRegistro(req);
    case 'SINCRONIZAR_LOTE':
      return handleSincronizarLote(req);
    case 'SALVAR_VERSAO':
      return handleSalvarVersao(req);
    case 'RESTAURAR_VERSAO':
      return handleRestaurarVersao(req);
    case 'SALVAR_CONFIG_DRIVE':
      return handleSalvarConfigDrive(req);
    case 'ARQUIVAR_ARQUIVO_DRIVE':
      return handleArquivarArquivoDrive(req);
    default:
      return { success: false, error: 'Ação de escrita não reconhecida: ' + req.action };
  }
}

// ============================================================================
// 4. ENGENHARIA ANTI-FALHAS DO SHEETS (TEXTO SEGURO + PARTICIONAMENTO 49.900)
// ============================================================================

function gravarCelulaTextoSeguro(sheet, row, col, valor) {
  var texto = (valor === null || valor === undefined) ? '' : String(valor);
  var cell = sheet.getRange(row, col);
  cell.setNumberFormat('@');
  cell.setValue(texto);
}

function gravarLinhaTextoSeguro(sheet, row, valores) {
  var safeRow = [];
  for (var i = 0; i < valores.length; i++) {
    safeRow.push(valores[i] === null || valores[i] === undefined ? '' : String(valores[i]));
  }
  var range = sheet.getRange(row, 1, 1, safeRow.length);
  range.setNumberFormat('@');
  range.setValues([safeRow]);
}

function obterMapaPartes(ss) {
  var sheet = ss.getSheetByName('Documento_Partes');
  var mapa = {};
  if (!sheet || sheet.getLastRow() < 2) return mapa;
  var dados = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  for (var i = 0; i < dados.length; i++) {
    var chave = String(dados[i][0] || '');
    var idx = Number(dados[i][1] || 0);
    var conteudo = String(dados[i][3] || '');
    if (!chave) continue;
    if (!mapa[chave]) mapa[chave] = [];
    mapa[chave][idx] = conteudo;
  }
  return mapa;
}

function lerComParticionamento(valor, mapaPartes) {
  var str = String(valor === null || valor === undefined ? '' : valor);
  if (str.indexOf(CHUNK_PREFIX) !== 0) return str;
  var inner = str.slice(CHUNK_PREFIX.length, str.length - CHUNK_SUFFIX.length);
  var sep = inner.lastIndexOf('::');
  if (sep === -1) return str;
  var chave = inner.slice(0, sep);
  var partes = mapaPartes[chave];
  if (!partes || !partes.length) return '';
  return partes.join('');
}

function prepararValorComParticionamento(ss, valor, chaveBase) {
  var str = String(valor === null || valor === undefined ? '' : valor);
  if (str.length <= CHUNK_LIMIT) {
    return str;
  }
  var sheet = ss.getSheetByName('Documento_Partes');
  if (!sheet) {
    inicializarEstruturaPlanilha();
    sheet = ss.getSheetByName('Documento_Partes');
  }
  // Remove partes antigas da mesma chave
  removerPartesPorChave(sheet, chaveBase);

  var total = Math.ceil(str.length / CHUNK_LIMIT);
  var agora = formatarDataHoraAgora();
  var novasLinhas = [];
  for (var i = 0; i < total; i++) {
    var trecho = str.slice(i * CHUNK_LIMIT, (i + 1) * CHUNK_LIMIT);
    novasLinhas.push([chaveBase, String(i), String(total), trecho, agora]);
  }
  var startRow = sheet.getLastRow() + 1;
  var range = sheet.getRange(startRow, 1, novasLinhas.length, 5);
  range.setNumberFormat('@');
  range.setValues(novasLinhas);

  return CHUNK_PREFIX + chaveBase + '::' + total + CHUNK_SUFFIX;
}

function removerPartesPorChave(partesSheet, chave) {
  if (!partesSheet || partesSheet.getLastRow() < 2) return;
  var dados = partesSheet.getRange(2, 1, partesSheet.getLastRow() - 1, 1).getValues();
  for (var r = dados.length - 1; r >= 0; r--) {
    if (String(dados[r][0]) === chave) {
      partesSheet.deleteRow(r + 2);
    }
  }
}

// ============================================================================
// 5. AUTENTICAÇÃO, HASH SHA-256 + SALT, FORÇA BRUTA E SESSÕES
// ============================================================================

function bytesParaHex(bytes) {
  var hex = [];
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    var h = b.toString(16);
    hex.push(h.length === 1 ? '0' + h : h);
  }
  return hex.join('');
}

function gerarSaltAleatorio() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 16);
}

function computarSha256(salt, senha) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    salt + ':' + senha,
    Utilities.Charset.UTF_8
  );
  return 'sha256$' + salt + '$' + bytesParaHex(digest);
}

function gerarHashSenha(senha) {
  var salt = gerarSaltAleatorio();
  return computarSha256(salt, senha);
}

function comparacaoConstante(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function verificarSenha(senhaFornecida, senhaArmazenada) {
  var stored = String(senhaArmazenada || '');
  var provided = String(senhaFornecida || '');
  if (!stored || !provided) return { ok: false, migrado: false };

  if (stored.indexOf('sha256$') === 0) {
    var partes = stored.split('$');
    if (partes.length !== 3) return { ok: false, migrado: false };
    var calculado = computarSha256(partes[1], provided);
    return { ok: comparacaoConstante(calculado, stored), migrado: false };
  }

  // Senha provisória em texto puro -> valida e sinaliza migração automática
  if (comparacaoConstante(provided, stored)) {
    return { ok: true, migrado: true };
  }
  return { ok: false, migrado: false };
}

function extrairUsuarioSeguro(rowObj) {
  var prefs = {};
  try {
    prefs = rowObj.PreferenciasJSON ? JSON.parse(rowObj.PreferenciasJSON) : {};
  } catch (e) {
    prefs = {};
  }
  return {
    id: rowObj.ID,
    uid: rowObj.ID,
    nome: rowObj.Nome,
    displayName: rowObj.Nome,
    login: rowObj.Login,
    email: prefs.email || (rowObj.Login.indexOf('@') > -1 ? rowObj.Login : rowObj.Login + '@claritas.local'),
    nivel: String(rowObj.Nivel || 'PADRAO').toUpperCase(),
    grupoOuSetor: rowObj.GrupoOuSetor || '',
    cargoOuFuncao: rowObj.CargoOuFuncao || '',
    ativo: String(rowObj.Ativo || 'NAO').toUpperCase(),
    preferencias: prefs
  };
}

function exigirSessao(req) {
  var token = String(req.token || '').trim();
  if (!token) {
    throw new Error('Sessão ausente ou expirada. Faça login novamente.');
  }
  var cache = CacheService.getScriptCache();
  var raw = cache.get('sess_' + token);
  if (!raw) {
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  return JSON.parse(raw);
}

function exigirAdmin(req) {
  var sessao = exigirSessao(req);
  if (String(sessao.nivel || '').toUpperCase() !== 'ADMIN') {
    throw new Error('Acesso restrito a administradores.');
  }
  return sessao;
}

function buscarUsuarioPorLoginOuId(sheet, identificador) {
  if (!sheet || sheet.getLastRow() < 2) return null;
  var headers = TAB_SCHEMAS.Usuarios;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  var alvo = String(identificador || '').trim().toLowerCase();
  for (var i = 0; i < rows.length; i++) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = String(rows[i][c] === null || rows[i][c] === undefined ? '' : rows[i][c]);
    }
    var prefsEmail = '';
    try {
      var p = obj.PreferenciasJSON ? JSON.parse(obj.PreferenciasJSON) : {};
      prefsEmail = String(p.email || '').trim().toLowerCase();
    } catch (e) {}
    if (
      obj.Login.trim().toLowerCase() === alvo ||
      obj.ID.trim().toLowerCase() === alvo ||
      (prefsEmail && prefsEmail === alvo)
    ) {
      return { rowNumber: i + 2, data: obj };
    }
  }
  return null;
}

function handleLogin(req) {
  var login = String(req.login || '').trim();
  var senha = String(req.senha || '');
  if (!login || !senha) {
    return { success: false, error: 'Informe login e senha.' };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  if (!sheet) {
    inicializarEstruturaPlanilha();
    sheet = ss.getSheetByName('Usuarios');
  }

  var encontrado = buscarUsuarioPorLoginOuId(sheet, login);
  if (!encontrado) {
    registrarLog(ss, login, 'LOGIN_FALHA', 'AUTENTICACAO', 'Usuário não encontrado.');
    return { success: false, error: 'Usuário ou senha inválidos.' };
  }

  var u = encontrado.data;
  var rowNum = encontrado.rowNumber;

  // Verifica status ativo
  if (String(u.Ativo).toUpperCase() !== 'SIM') {
    return {
      success: false,
      error: 'Conta aguardando aprovação ou desativada pelo Administrador.'
    };
  }

  // Verifica bloqueio por força bruta
  var agoraMs = Date.now();
  if (u.BloqueadoAte) {
    var bloqueadoAteMs = Date.parse(u.BloqueadoAte);
    if (!isNaN(bloqueadoAteMs) && bloqueadoAteMs > agoraMs) {
      var minRestantes = Math.ceil((bloqueadoAteMs - agoraMs) / 60000);
      return {
        success: false,
        error: 'Conta temporariamente bloqueada por tentativas inválidas. Tente novamente em ' + minRestantes + ' min.'
      };
    }
  }

  var verif = verificarSenha(senha, u.SenhaHash);
  if (!verif.ok) {
    var falhas = Number(u.FalhasLogin || 0) + 1;
    var bloqueadoAte = '';
    if (falhas >= BRUTE_FORCE_MAX_ATTEMPTS) {
      bloqueadoAte = new Date(agoraMs + BRUTE_FORCE_LOCK_MINUTES * 60 * 1000).toISOString();
    }
    gravarCelulaTextoSeguro(sheet, rowNum, 9, String(falhas));
    gravarCelulaTextoSeguro(sheet, rowNum, 10, bloqueadoAte);
    registrarLog(ss, u.Login, 'LOGIN_FALHA', u.ID, 'Tentativa incorreta (' + falhas + '/' + BRUTE_FORCE_MAX_ATTEMPTS + ').');
    if (bloqueadoAte) {
      return {
        success: false,
        error: 'Conta bloqueada por ' + BRUTE_FORCE_LOCK_MINUTES + ' minutos após ' + BRUTE_FORCE_MAX_ATTEMPTS + ' tentativas incorretas.'
      };
    }
    return { success: false, error: 'Usuário ou senha inválidos.' };
  }

  // Sucesso: zera falhas e migra senha provisória se necessário
  gravarCelulaTextoSeguro(sheet, rowNum, 9, '0');
  gravarCelulaTextoSeguro(sheet, rowNum, 10, '');

  var precisaTrocarSenha = false;
  if (verif.migrado) {
    var novoHash = gerarHashSenha(senha);
    gravarCelulaTextoSeguro(sheet, rowNum, 8, novoHash);
    precisaTrocarSenha = true;
    registrarLog(ss, u.Login, 'MIGRACAO_SENHA_HASH', u.ID, 'Senha provisória migrada automaticamente para SHA-256 + salt.');
  }

  var usuarioSeguro = extrairUsuarioSeguro(u);
  usuarioSeguro.precisaTrocarSenha = precisaTrocarSenha;

  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  CacheService.getScriptCache().put('sess_' + token, JSON.stringify(usuarioSeguro), SESSION_TTL_SECONDS);

  registrarLog(ss, u.Login, 'LOGIN_SUCESSO', u.ID, 'Sessão iniciada (12h).');
  return {
    success: true,
    token: token,
    user: usuarioSeguro,
    precisaTrocarSenha: precisaTrocarSenha
  };
}

function handleLogout(req) {
  var token = String(req.token || '').trim();
  if (token) {
    var cache = CacheService.getScriptCache();
    var raw = cache.get('sess_' + token);
    cache.remove('sess_' + token);
    if (raw) {
      try {
        var u = JSON.parse(raw);
        registrarLog(SpreadsheetApp.getActiveSpreadsheet(), u.login, 'LOGOUT', u.id, 'Sessão encerrada pelo usuário.');
      } catch (e) {}
    }
  }
  return { success: true };
}

function handleAutocadastro(req) {
  var nome = String(req.nome || '').trim();
  var login = String(req.login || '').trim().toLowerCase();
  var senha = String(req.senha || '');
  var grupo = String(req.grupoOuSetor || 'Geral').trim();
  var cargo = String(req.cargoOuFuncao || 'Analista').trim();

  if (!nome || !login || senha.length < 6) {
    return { success: false, error: 'Preencha nome, login/e-mail e senha com pelo menos 6 caracteres.' };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  if (!sheet) {
    inicializarEstruturaPlanilha();
    sheet = ss.getSheetByName('Usuarios');
  }

  if (buscarUsuarioPorLoginOuId(sheet, login)) {
    return { success: false, error: 'Já existe uma conta cadastrada com este login/e-mail.' };
  }

  var id = 'usr_' + Date.now() + '_' + gerarSaltAleatorio().slice(0, 6);
  var hash = gerarHashSenha(senha);
  var prefs = {
    email: login.indexOf('@') > -1 ? login : login + '@claritas.local',
    inactivityMinutes: 15,
    resetRequested: false,
    solicitadoEm: formatarDataHoraAgora()
  };

  var novaLinha = [
    id, nome, login, 'PADRAO', grupo, cargo, 'NAO', hash, '0', '', JSON.stringify(prefs)
  ];
  gravarLinhaTextoSeguro(sheet, sheet.getLastRow() + 1, novaLinha);
  registrarLog(ss, login, 'AUTOCADASTRO', id, 'Solicitação de primeiro acesso criada (Ativo = NAO).');

  return {
    success: true,
    message: 'Solicitação enviada! Aguarde a aprovação do Administrador para acessar.'
  };
}

function handleSolicitarResetSenha(req) {
  var login = String(req.login || '').trim();
  if (!login) {
    return { success: false, error: 'Informe seu e-mail ou usuário.' };
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  var encontrado = buscarUsuarioPorLoginOuId(sheet, login);
  if (!encontrado) {
    // Resposta neutra para não vazar existência de contas
    return { success: true, message: 'Se a conta existir, o pedido foi encaminhado à fila do Administrador.' };
  }
  var prefs = {};
  try { prefs = JSON.parse(encontrado.data.PreferenciasJSON || '{}'); } catch (e) {}
  prefs.resetRequested = true;
  prefs.resetRequestedAt = formatarDataHoraAgora();
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 11, JSON.stringify(prefs));
  registrarLog(ss, encontrado.data.Login, 'SOLICITAR_RESET_SENHA', encontrado.data.ID, 'Pedido de redefinição enviado à fila do Admin.');
  return { success: true, message: 'Pedido de redefinição enviado para a fila do Administrador.' };
}

function handleAlterarSenha(req) {
  var sessao = exigirSessao(req);
  var senhaAtual = String(req.senhaAtual || '');
  var novaSenha = String(req.novaSenha || '');
  if (novaSenha.length < 6) {
    return { success: false, error: 'A nova senha deve ter no mínimo 6 caracteres.' };
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  var encontrado = buscarUsuarioPorLoginOuId(sheet, sessao.id);
  if (!encontrado) {
    return { success: false, error: 'Usuário não encontrado.' };
  }
  var verif = verificarSenha(senhaAtual, encontrado.data.SenhaHash);
  if (!verif.ok) {
    return { success: false, error: 'Senha atual incorreta.' };
  }
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 8, gerarHashSenha(novaSenha));
  registrarLog(ss, sessao.login, 'ALTERAR_SENHA', sessao.id, 'Senha alterada pelo próprio usuário.');
  return { success: true, message: 'Senha atualizada com sucesso.' };
}

function handleAtualizarPerfil(req) {
  var sessao = exigirSessao(req);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  var encontrado = buscarUsuarioPorLoginOuId(sheet, sessao.id);
  if (!encontrado) {
    return { success: false, error: 'Usuário não encontrado.' };
  }
  var novoNome = String(req.nome || encontrado.data.Nome).trim();
  var prefs = {};
  try { prefs = JSON.parse(encontrado.data.PreferenciasJSON || '{}'); } catch (e) {}
  if (req.preferencias && typeof req.preferencias === 'object') {
    var keys = Object.keys(req.preferencias);
    for (var i = 0; i < keys.length; i++) {
      prefs[keys[i]] = req.preferencias[keys[i]];
    }
  }
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 2, novoNome);
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 11, JSON.stringify(prefs));

  encontrado.data.Nome = novoNome;
  encontrado.data.PreferenciasJSON = JSON.stringify(prefs);
  var atualizado = extrairUsuarioSeguro(encontrado.data);
  CacheService.getScriptCache().put('sess_' + req.token, JSON.stringify(atualizado), SESSION_TTL_SECONDS);
  registrarLog(ss, sessao.login, 'ATUALIZAR_PERFIL', sessao.id, 'Perfil atualizado.');
  return { success: true, user: atualizado };
}

// ============================================================================
// 6. GESTÃO DE USUÁRIOS & AUDITORIA (EXCLUSIVO ADMIN)
// ============================================================================

function handleListarUsuarios(req) {
  exigirAdmin(req);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  if (!sheet || sheet.getLastRow() < 2) return { success: true, users: [] };
  var headers = TAB_SCHEMAS.Usuarios;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  var users = [];
  for (var i = 0; i < rows.length; i++) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = String(rows[i][c] === null || rows[i][c] === undefined ? '' : rows[i][c]);
    }
    var safe = extrairUsuarioSeguro(obj);
    safe.falhasLogin = Number(obj.FalhasLogin || 0);
    safe.bloqueadoAte = obj.BloqueadoAte || '';
    users.push(safe);
  }
  return { success: true, users: users };
}

function handleSalvarUsuarioAdmin(req) {
  var admin = exigirAdmin(req);
  var u = req.usuario || {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');

  var login = String(u.login || '').trim().toLowerCase();
  var nome = String(u.nome || '').trim();
  if (!login || !nome) {
    return { success: false, error: 'Nome e Login são obrigatórios.' };
  }

  var nivel = String(u.nivel || 'PADRAO').toUpperCase() === 'ADMIN' ? 'ADMIN' : 'PADRAO';
  var ativo = String(u.ativo || 'SIM').toUpperCase() === 'SIM' ? 'SIM' : 'NAO';
  var grupo = String(u.grupoOuSetor || '').trim();
  var cargo = String(u.cargoOuFuncao || '').trim();

  if (u.id) {
    var existente = buscarUsuarioPorLoginOuId(sheet, u.id);
    if (!existente) return { success: false, error: 'Usuário não encontrado.' };
    var prefs = {};
    try { prefs = JSON.parse(existente.data.PreferenciasJSON || '{}'); } catch (e) {}
    if (u.email) prefs.email = String(u.email).trim();
    gravarCelulaTextoSeguro(sheet, existente.rowNumber, 2, nome);
    gravarCelulaTextoSeguro(sheet, existente.rowNumber, 3, login);
    gravarCelulaTextoSeguro(sheet, existente.rowNumber, 4, nivel);
    gravarCelulaTextoSeguro(sheet, existente.rowNumber, 5, grupo);
    gravarCelulaTextoSeguro(sheet, existente.rowNumber, 6, cargo);
    gravarCelulaTextoSeguro(sheet, existente.rowNumber, 7, ativo);
    if (u.senhaProvisoria && String(u.senhaProvisoria).trim().length >= 6) {
      // Grava senha provisória para forçar migração + aviso de troca no próximo login
      gravarCelulaTextoSeguro(sheet, existente.rowNumber, 8, String(u.senhaProvisoria).trim());
      gravarCelulaTextoSeguro(sheet, existente.rowNumber, 9, '0');
      gravarCelulaTextoSeguro(sheet, existente.rowNumber, 10, '');
      prefs.resetRequested = false;
    }
    gravarCelulaTextoSeguro(sheet, existente.rowNumber, 11, JSON.stringify(prefs));
    registrarLog(ss, admin.login, 'EDITAR_USUARIO', u.id, 'Editado: ' + login + ' (' + nivel + ', Ativo=' + ativo + ')');
    return { success: true, id: u.id };
  }

  // Novo usuário
  if (buscarUsuarioPorLoginOuId(sheet, login)) {
    return { success: false, error: 'Já existe um usuário com este login.' };
  }
  var id = 'usr_' + Date.now() + '_' + gerarSaltAleatorio().slice(0, 6);
  var senhaInicial = String(u.senhaProvisoria || '123456').trim();
  var prefsNovo = { email: u.email || (login.indexOf('@') > -1 ? login : login + '@claritas.local'), inactivityMinutes: 15, resetRequested: false };
  gravarLinhaTextoSeguro(sheet, sheet.getLastRow() + 1, [
    id, nome, login, nivel, grupo, cargo, ativo, senhaInicial, '0', '', JSON.stringify(prefsNovo)
  ]);
  registrarLog(ss, admin.login, 'CRIAR_USUARIO', id, 'Criado: ' + login + ' (' + nivel + ')');
  return { success: true, id: id };
}

function handleAprovarUsuario(req) {
  var admin = exigirAdmin(req);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  var encontrado = buscarUsuarioPorLoginOuId(sheet, req.userId);
  if (!encontrado) return { success: false, error: 'Usuário não encontrado.' };
  var nivel = String(req.nivel || 'PADRAO').toUpperCase() === 'ADMIN' ? 'ADMIN' : 'PADRAO';
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 4, nivel);
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 7, 'SIM');
  registrarLog(ss, admin.login, 'APROVAR_USUARIO', encontrado.data.ID, 'Aprovado: ' + encontrado.data.Login + ' como ' + nivel);
  return { success: true };
}

function handleRejeitarUsuario(req) {
  var admin = exigirAdmin(req);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  var encontrado = buscarUsuarioPorLoginOuId(sheet, req.userId);
  if (!encontrado) return { success: false, error: 'Usuário não encontrado.' };
  if (encontrado.data.ID === admin.id) {
    return { success: false, error: 'Não é possível remover a própria conta de administrador.' };
  }
  var loginRemovido = encontrado.data.Login;
  sheet.deleteRow(encontrado.rowNumber);
  registrarLog(ss, admin.login, 'REJEITAR_USUARIO', req.userId, 'Cadastro rejeitado/removido: ' + loginRemovido);
  return { success: true };
}

function handleResetarSenhaAdmin(req) {
  var admin = exigirAdmin(req);
  var senhaProv = String(req.senhaProvisoria || '').trim();
  if (senhaProv.length < 6) {
    return { success: false, error: 'A senha provisória deve ter ao menos 6 caracteres.' };
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Usuarios');
  var encontrado = buscarUsuarioPorLoginOuId(sheet, req.userId);
  if (!encontrado) return { success: false, error: 'Usuário não encontrado.' };
  var prefs = {};
  try { prefs = JSON.parse(encontrado.data.PreferenciasJSON || '{}'); } catch (e) {}
  prefs.resetRequested = false;
  // Grava senha provisória -> auto-migra no próximo login e alerta o usuário
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 8, senhaProv);
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 9, '0');
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 10, '');
  gravarCelulaTextoSeguro(sheet, encontrado.rowNumber, 11, JSON.stringify(prefs));
  registrarLog(ss, admin.login, 'RESET_SENHA_ADMIN', encontrado.data.ID, 'Senha provisória redefinida para ' + encontrado.data.Login);
  return { success: true };
}

function handleListarLogs(req) {
  exigirAdmin(req);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Logs');
  if (!sheet || sheet.getLastRow() < 2) return { success: true, logs: [] };
  var total = sheet.getLastRow() - 1;
  var limit = Math.min(Number(req.limit || 200), 1000);
  var startRow = Math.max(2, sheet.getLastRow() - limit + 1);
  var numRows = sheet.getLastRow() - startRow + 1;
  var rows = sheet.getRange(startRow, 1, numRows, 5).getValues();
  var logs = [];
  for (var i = rows.length - 1; i >= 0; i--) {
    logs.push({
      dataHora: String(rows[i][0] || ''),
      usuario: String(rows[i][1] || ''),
      acao: String(rows[i][2] || ''),
      referencia: String(rows[i][3] || ''),
      detalhes: String(rows[i][4] || '')
    });
  }
  return { success: true, logs: logs, total: total };
}

function registrarLog(ss, usuario, acao, referencia, detalhes) {
  try {
    var sheet = ss.getSheetByName('Logs');
    if (!sheet) return;
    gravarLinhaTextoSeguro(sheet, sheet.getLastRow() + 1, [
      formatarDataHoraAgora(),
      String(usuario || 'SISTEMA'),
      String(acao || ''),
      String(referencia || ''),
      String(detalhes || '').slice(0, 2000)
    ]);
  } catch (e) {}
}

// ============================================================================
// 7. CRUD GENÉRICO DE ENTIDADES + MERGE SEGURO + GET_ALL
// ============================================================================

function validarEntidade(entity) {
  if (ENTITY_TABS.indexOf(entity) === -1) {
    throw new Error('Entidade não permitida: ' + entity);
  }
}

function lerEntidadeParaUsuario(ss, entity, userId, isAdmin, mapaPartes) {
  var sheet = ss.getSheetByName(entity);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var headers = TAB_SCHEMAS[entity];
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  var list = [];
  for (var i = 0; i < rows.length; i++) {
    var rowUserId = String(rows[i][1] || '');
    if (!isAdmin && rowUserId !== userId) continue;
    if (isAdmin && userId && rowUserId !== userId) continue;

    var rec = {};
    for (var c = 0; c < headers.length; c++) {
      var colName = headers[c];
      var val = lerComParticionamento(rows[i][c], mapaPartes);
      if (colName.slice(-4) === 'JSON') {
        try {
          rec[colName] = val ? JSON.parse(val) : null;
        } catch (e) {
          rec[colName] = val;
        }
      } else {
        rec[colName] = val;
      }
    }
    // Se houver payloadJSON objeto, mescla propriedades transparentemente
    if (rec.payloadJSON && typeof rec.payloadJSON === 'object' && !Array.isArray(rec.payloadJSON)) {
      var merged = {};
      var pKeys = Object.keys(rec.payloadJSON);
      for (var p = 0; p < pKeys.length; p++) {
        merged[pKeys[p]] = rec.payloadJSON[pKeys[p]];
      }
      var rKeys = Object.keys(rec);
      for (var r = 0; r < rKeys.length; r++) {
        if (rKeys[r] !== 'payloadJSON' && rec[rKeys[r]] !== '') {
          merged[rKeys[r]] = rec[rKeys[r]];
        }
      }
      list.push(merged);
    } else {
      list.push(rec);
    }
  }
  return list;
}

function handleGetAll(req) {
  var sessao = exigirSessao(req);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var mapaPartes = obterMapaPartes(ss);
  var data = {};
  for (var i = 0; i < ENTITY_TABS.length; i++) {
    var ent = ENTITY_TABS[i];
    data[ent] = lerEntidadeParaUsuario(ss, ent, sessao.id, false, mapaPartes);
  }
  return { success: true, data: data, serverTime: formatarDataHoraAgora() };
}

function handleListarEntidade(req) {
  var sessao = exigirSessao(req);
  validarEntidade(req.entity);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var mapaPartes = obterMapaPartes(ss);
  var items = lerEntidadeParaUsuario(ss, req.entity, sessao.id, false, mapaPartes);
  return { success: true, entity: req.entity, items: items };
}

function montarLinhaEntidade(ss, entity, userId, record) {
  var headers = TAB_SCHEMAS[entity];
  var id = String(record.id || ('rec_' + Date.now() + '_' + gerarSaltAleatorio().slice(0, 6)));
  var agoraIso = record.atualizadoEm || new Date().toISOString();
  var row = [];

  for (var c = 0; c < headers.length; c++) {
    var col = headers[c];
    var rawVal = '';
    if (col === 'id') {
      rawVal = id;
    } else if (col === 'userId') {
      rawVal = userId;
    } else if (col === 'atualizadoEm') {
      rawVal = agoraIso;
    } else if (col === 'payloadJSON') {
      rawVal = JSON.stringify(record);
    } else if (col.slice(-4) === 'JSON') {
      var valObj = record[col];
      rawVal = typeof valObj === 'string' ? valObj : JSON.stringify(valObj === undefined ? null : valObj);
    } else {
      var v = record[col];
      rawVal = (v === undefined || v === null) ? '' : String(v);
    }

    var chaveParte = entity + '_' + id + '_' + col;
    row.push(prepararValorComParticionamento(ss, rawVal, chaveParte));
  }
  return { id: id, atualizadoEm: agoraIso, values: row };
}

function handleSalvarRegistro(req) {
  var sessao = exigirSessao(req);
  validarEntidade(req.entity);
  var record = req.record || {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(req.entity);
  if (!sheet) {
    inicializarEstruturaPlanilha();
    sheet = ss.getSheetByName(req.entity);
  }

  var id = String(record.id || ('rec_' + Date.now() + '_' + gerarSaltAleatorio().slice(0, 6)));
  record.id = id;
  record.userId = sessao.id;
  record.atualizadoEm = record.atualizadoEm || new Date().toISOString();

  var existingRow = encontrarLinhaPorIdEUsuario(sheet, id, sessao.id);
  if (existingRow > 0) {
    var headers = TAB_SCHEMAS[req.entity];
    var tsCol = headers.indexOf('atualizadoEm') + 1;
    var existingTs = tsCol > 0 ? String(sheet.getRange(existingRow, tsCol).getValue() || '') : '';
    if (existingTs && record.atualizadoEm && Date.parse(existingTs) > Date.parse(record.atualizadoEm)) {
      return { success: true, id: id, skippedOlder: true, serverAtualizadoEm: existingTs };
    }
    var builtUpdate = montarLinhaEntidade(ss, req.entity, sessao.id, record);
    gravarLinhaTextoSeguro(sheet, existingRow, builtUpdate.values);
  } else {
    var builtInsert = montarLinhaEntidade(ss, req.entity, sessao.id, record);
    gravarLinhaTextoSeguro(sheet, sheet.getLastRow() + 1, builtInsert.values);
  }

  return { success: true, id: id, atualizadoEm: record.atualizadoEm };
}

function handleExcluirRegistro(req) {
  var sessao = exigirSessao(req);
  validarEntidade(req.entity);
  var id = String(req.id || '').trim();
  if (!id) return { success: false, error: 'ID obrigatório para exclusão.' };

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(req.entity);
  if (!sheet) return { success: true, deleted: false };

  var rowNum = encontrarLinhaPorIdEUsuario(sheet, id, sessao.id);
  if (rowNum > 0) {
    sheet.deleteRow(rowNum);
    registrarLog(ss, sessao.login, 'EXCLUIR_REGISTRO', req.entity + '/' + id, 'Registro removido.');
    return { success: true, deleted: true, id: id };
  }
  return { success: true, deleted: false, id: id };
}

function handleSincronizarLote(req) {
  var sessao = exigirSessao(req);
  validarEntidade(req.entity);
  var upserts = Array.isArray(req.upserts) ? req.upserts : [];
  var deletedIds = Array.isArray(req.deletedIds) ? req.deletedIds : [];

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(req.entity);
  if (!sheet) {
    inicializarEstruturaPlanilha();
    sheet = ss.getSheetByName(req.entity);
  }

  // 1. Aplica exclusões explícitas
  for (var d = 0; d < deletedIds.length; d++) {
    var rowDel = encontrarLinhaPorIdEUsuario(sheet, String(deletedIds[d]), sessao.id);
    if (rowDel > 0) {
      sheet.deleteRow(rowDel);
    }
  }

  // 2. Merge seguro por id + atualizadoEm
  var aplicados = 0;
  for (var i = 0; i < upserts.length; i++) {
    var rec = upserts[i];
    if (!rec || !rec.id) continue;
    rec.userId = sessao.id;
    rec.atualizadoEm = rec.atualizadoEm || new Date().toISOString();
    var rowNum = encontrarLinhaPorIdEUsuario(sheet, String(rec.id), sessao.id);
    if (rowNum > 0) {
      var headers = TAB_SCHEMAS[req.entity];
      var tsCol = headers.indexOf('atualizadoEm') + 1;
      var serverTs = tsCol > 0 ? String(sheet.getRange(rowNum, tsCol).getValue() || '') : '';
      if (serverTs && Date.parse(serverTs) > Date.parse(rec.atualizadoEm)) {
        continue; // Mantém versão mais recente do servidor
      }
      var builtU = montarLinhaEntidade(ss, req.entity, sessao.id, rec);
      gravarLinhaTextoSeguro(sheet, rowNum, builtU.values);
    } else {
      var builtI = montarLinhaEntidade(ss, req.entity, sessao.id, rec);
      gravarLinhaTextoSeguro(sheet, sheet.getLastRow() + 1, builtI.values);
    }
    aplicados++;
  }

  var mapaPartes = obterMapaPartes(ss);
  var mergedItems = lerEntidadeParaUsuario(ss, req.entity, sessao.id, false, mapaPartes);
  return { success: true, entity: req.entity, applied: aplicados, deleted: deletedIds.length, items: mergedItems };
}

function encontrarLinhaPorIdEUsuario(sheet, id, userId) {
  if (!sheet || sheet.getLastRow() < 2) return -1;
  var dados = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  for (var i = 0; i < dados.length; i++) {
    if (String(dados[i][0]) === String(id) && String(dados[i][1]) === String(userId)) {
      return i + 2;
    }
  }
  return -1;
}

// ============================================================================
// 8. HISTÓRICO DE VERSÕES & PRESENÇA DE EDIÇÃO SIMULTÂNEA
// ============================================================================

function handleSalvarVersao(req) {
  var sessao = exigirSessao(req);
  var entidade = String(req.entidade || 'Geral');
  var registroId = String(req.registroId || 'default');
  var resumo = String(req.resumo || 'Snapshot automático');
  var snapshot = typeof req.snapshot === 'string' ? req.snapshot : JSON.stringify(req.snapshot || {});

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Historico_Versoes');
  if (!sheet) {
    inicializarEstruturaPlanilha();
    sheet = ss.getSheetByName('Historico_Versoes');
  }

  var verId = 'ver_' + Date.now() + '_' + gerarSaltAleatorio().slice(0, 6);
  var agora = formatarDataHoraAgora();
  var snapshotArmazenado = prepararValorComParticionamento(ss, snapshot, 'VERSAO_' + verId);
  gravarLinhaTextoSeguro(sheet, sheet.getLastRow() + 1, [
    verId, entidade, registroId, sessao.nome + ' (' + sessao.login + ')', agora, resumo, snapshotArmazenado
  ]);
  registrarLog(ss, sessao.login, 'SALVAR_VERSAO', entidade + '/' + registroId, resumo);
  return { success: true, id: verId, dataHora: agora };
}

function handleListarVersoes(req) {
  exigirSessao(req);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Historico_Versoes');
  if (!sheet || sheet.getLastRow() < 2) return { success: true, versions: [] };

  var mapaPartes = obterMapaPartes(ss);
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
  var versions = [];
  for (var i = rows.length - 1; i >= 0; i--) {
    var ent = String(rows[i][1] || '');
    var regId = String(rows[i][2] || '');
    if (req.entity && ent !== req.entity) continue;
    if (req.recordId && regId !== req.recordId) continue;
    var snapStr = lerComParticionamento(rows[i][6], mapaPartes);
    versions.push({
      id: String(rows[i][0] || ''),
      entidade: ent,
      registroId: regId,
      usuario: String(rows[i][3] || ''),
      dataHora: String(rows[i][4] || ''),
      resumo: String(rows[i][5] || ''),
      snapshot: snapStr
    });
    if (versions.length >= 50) break;
  }
  return { success: true, versions: versions };
}

function handleRestaurarVersao(req) {
  var sessao = exigirSessao(req);
  var versionId = String(req.versionId || '');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Historico_Versoes');
  if (!sheet || sheet.getLastRow() < 2) return { success: false, error: 'Versão não encontrada.' };

  var mapaPartes = obterMapaPartes(ss);
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 7).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === versionId) {
      var snapStr = lerComParticionamento(rows[i][6], mapaPartes);
      registrarLog(ss, sessao.login, 'RESTAURAR_VERSAO', String(rows[i][1]) + '/' + String(rows[i][2]), 'Restaurada versão ' + versionId);
      return {
        success: true,
        entidade: String(rows[i][1]),
        registroId: String(rows[i][2]),
        snapshot: snapStr
      };
    }
  }
  return { success: false, error: 'Versão não encontrada.' };
}

function handleLockEdicao(req) {
  var sessao = exigirSessao(req);
  var chave = 'edit_lock_' + String(req.entidade || 'default') + '_' + String(req.registroId || 'default');
  var cache = CacheService.getScriptCache();
  var atualRaw = cache.get(chave);
  var agora = Date.now();

  if (atualRaw) {
    var atual = JSON.parse(atualRaw);
    if (atual.userId !== sessao.id) {
      return {
        success: true,
        acquired: false,
        lockedBy: atual.userName,
        lockedById: atual.userId,
        expiresAt: atual.expiresAt
      };
    }
  }

  var novoLock = {
    userId: sessao.id,
    userName: sessao.nome,
    expiresAt: new Date(agora + EDIT_LOCK_TTL_SECONDS * 1000).toISOString()
  };
  cache.put(chave, JSON.stringify(novoLock), EDIT_LOCK_TTL_SECONDS);
  return {
    success: true,
    acquired: true,
    lockedBy: sessao.nome,
    lockedById: sessao.id,
    expiresAt: novoLock.expiresAt
  };
}

function handleLiberarLockEdicao(req) {
  var sessao = exigirSessao(req);
  var chave = 'edit_lock_' + String(req.entidade || 'default') + '_' + String(req.registroId || 'default');
  var cache = CacheService.getScriptCache();
  var atualRaw = cache.get(chave);
  if (atualRaw) {
    var atual = JSON.parse(atualRaw);
    if (atual.userId === sessao.id || sessao.nivel === 'ADMIN') {
      cache.remove(chave);
    }
  }
  return { success: true };
}

// ============================================================================
// 9. ARMAZENAMENTO DE ARQUIVOS/PDFs NO GOOGLE DRIVE
// ============================================================================

function handleSalvarConfigDrive(req) {
  var admin = exigirAdmin(req);
  var folderId = String(req.folderId || '').trim();
  if (!folderId) {
    return { success: false, error: 'Informe o ID da pasta raiz do Google Drive.' };
  }
  // Valida acesso à pasta
  var folder = DriveApp.getFolderById(folderId);
  PropertiesService.getScriptProperties().setProperty('APP_DRIVE_ROOT_FOLDER_ID', folderId);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  registrarLog(ss, admin.login, 'SALVAR_CONFIG_DRIVE', folderId, 'Pasta raiz configurada: ' + folder.getName());
  return { success: true, folderId: folderId, folderName: folder.getName() };
}

function handleObterConfigDrive(req) {
  exigirSessao(req);
  var folderId = PropertiesService.getScriptProperties().getProperty('APP_DRIVE_ROOT_FOLDER_ID') || '';
  var folderName = '';
  if (folderId) {
    try {
      folderName = DriveApp.getFolderById(folderId).getName();
    } catch (e) {
      folderName = 'Pasta inacessível';
    }
  }
  return { success: true, configured: Boolean(folderId), folderId: folderId, folderName: folderName };
}

function obterOuCriarSubpasta(parentFolder, nome) {
  var safeName = String(nome || 'Geral').replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 80);
  var it = parentFolder.getFoldersByName(safeName);
  if (it.hasNext()) return it.next();
  return parentFolder.createFolder(safeName);
}

function handleArquivarArquivoDrive(req) {
  var sessao = exigirSessao(req);
  var rootId = PropertiesService.getScriptProperties().getProperty('APP_DRIVE_ROOT_FOLDER_ID');
  if (!rootId) {
    return { success: false, error: 'Pasta raiz do Google Drive não configurada pelo Administrador.' };
  }

  var base64Data = String(req.base64Data || '');
  var fileName = String(req.fileName || 'documento.pdf').replace(/[^a-zA-Z0-9._ -]/g, '_');
  var mimeType = String(req.mimeType || 'application/octet-stream');
  var entityFolderName = String(req.entityFolder || 'Documentos');
  var compressZip = Boolean(req.compressZip);

  if (!base64Data) {
    return { success: false, error: 'Conteúdo do arquivo vazio.' };
  }

  var rootFolder = DriveApp.getFolderById(rootId);
  var entityFolder = obterOuCriarSubpasta(rootFolder, entityFolderName);
  var userFolder = obterOuCriarSubpasta(entityFolder, sessao.login);

  var bytes = Utilities.base64Decode(base64Data);
  var blob = Utilities.newBlob(bytes, mimeType, fileName);
  var finalBlob = blob;
  if (compressZip && mimeType !== 'application/zip') {
    finalBlob = Utilities.zip([blob], fileName + '.zip');
  }

  var file = userFolder.createFile(finalBlob);
  var fileUrl = file.getUrl();
  if (String(fileUrl).indexOf('https://drive.google.com/') !== 0) {
    throw new Error('URL retornada pelo Google Drive inválida.');
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  registrarLog(ss, sessao.login, 'ARQUIVAR_ARQUIVO_DRIVE', file.getId(), file.getName() + ' (' + entityFolderName + ')');

  return {
    success: true,
    file: {
      id: file.getId(),
      name: file.getName(),
      url: fileUrl,
      mimeType: file.getMimeType(),
      size: file.getSize(),
      folder: entityFolderName,
      createdAt: formatarDataHoraAgora(),
      compressed: compressZip
    }
  };
}

function handleListarArquivosDrive(req) {
  var sessao = exigirSessao(req);
  var rootId = PropertiesService.getScriptProperties().getProperty('APP_DRIVE_ROOT_FOLDER_ID');
  if (!rootId) {
    return { success: true, configured: false, files: [] };
  }

  var rootFolder = DriveApp.getFolderById(rootId);
  var entityFolderName = String(req.folder || 'Documentos');
  var files = [];

  var entIt = rootFolder.getFoldersByName(entityFolderName);
  if (!entIt.hasNext()) {
    return { success: true, configured: true, files: [] };
  }
  var entityFolder = entIt.next();
  var userIt = entityFolder.getFoldersByName(sessao.login);
  if (!userIt.hasNext()) {
    return { success: true, configured: true, files: [] };
  }
  var userFolder = userIt.next();
  var fileIt = userFolder.getFiles();

  while (fileIt.hasNext()) {
    var f = fileIt.next();
    var u = f.getUrl();
    if (String(u).indexOf('https://drive.google.com/') !== 0) continue;
    files.push({
      id: f.getId(),
      name: f.getName(),
      url: u,
      mimeType: f.getMimeType(),
      size: f.getSize(),
      folder: entityFolderName,
      createdAt: Utilities.formatDate(f.getDateCreated(), TIMEZONE, 'dd/MM/yyyy HH:mm:ss')
    });
  }

  return { success: true, configured: true, files: files };
}

// ============================================================================
// 10. UTILITÁRIOS DE DATA/HORA (America/Sao_Paulo)
// ============================================================================

function formatarDataHoraAgora() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
}
`;
