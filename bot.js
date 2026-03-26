const TelegramBot = require('node-telegram-bot-api');

const TOKEN = process.env.BOT_TOKEN || 'PUNE_TOKEN_AICI';
const bot = new TelegramBot(TOKEN, { polling: true });

// ===== CONSTANTE =====
const NIGHT_DURATION = 150000; // 2:30 minute
const VOTE_PHASE2_DURATION = 150000; // 2:30 minute aparare avocat
const LAST_WORD_DURATION = 60000; // 1 minut ultimul cuvant

const ROLES = {
  CRITIC:    'critic',
  AVOCAT:    'avocat',
  DOCTOR:    'doctor',
  FISC:      'fisc',
  DON:       'don',
  SEBASTIAN: 'sebastian',
  MAFIOT:    'mafiot',
  BOSCHETAR: 'boschetar',
  EXECUTOR:  'executor',
  LOCUITOR:  'locuitor',
};

const ROLE_INFO = {
  critic:    { name: 'Criticul LL',       short: 'Critic LL',    icon: '📝', team: null },
  avocat:    { name: 'Avocatul LL',        short: 'Avocat LL',    icon: '⚖️',  team: null },
  doctor:    { name: 'Doctorul LL',        short: 'Doctor LL',    icon: '💊',  team: null },
  fisc:      { name: 'Fiscul LL',          short: 'Fisc LL',      icon: '🏛',  team: null },
  don:       { name: 'Don Salieri',        short: 'Don',          icon: '🎩',  team: 'mafia' },
  sebastian: { name: 'Sebastian',          short: 'Sebastian',    icon: '🃏',  team: 'mafia' },
  mafiot:    { name: 'Mafiotul Literar',   short: 'Mafiot LL',    icon: '🔫',  team: 'mafia' },
  boschetar: { name: 'Boschetarul LL',     short: 'Boschetar LL', icon: '📚',  team: null },
  executor:  { name: 'Executorul LL',      short: 'Executor LL',  icon: '⚔️',  team: null },
  locuitor:  { name: 'Locuitor Lit-Pașnic',short: 'Locuitor LP',  icon: '🏡',  team: null },
};

const ROLE_DESC = {
  critic:    'Noaptea trimiți o întrebare DA/NU unui jucător. Doar tu vezi dacă a răspuns corect sau greșit.',
  avocat:    'Nu poți fi votat sau eliminat. La judecată, primul avocat care apasă "Apăr" câștigă cuvântul. Câștigă avocatul cu cel mai mare rating.',
  doctor:    'Noaptea salvezi un jucător de la moarte. Dacă Criticul vine la cel salvat, răspunsul devine automat corect.',
  fisc:      'Noaptea blochezi un jucător — nu poate acționa sau vorbi în noaptea și ziua respectivă.',
  don:       'Liderul mafiei. Boschetarul te vede pe tine în locul mafiotului care a ucis.',
  sebastian: 'Poți proteja un mafiot de Critic SAU sabota un cetățean (răspuns greșit automat dacă vine Criticul).',
  mafiot:    'Votezi cu mafia noaptea pentru a elimina un jucător. Rămâi ascuns!',
  boschetar: 'Noaptea vizitezi pe cineva. Dacă mafia ucide acea persoană, afli că Don Salieri a fost acolo.',
  executor:  'Poți trimite o cerere de eliminare oricând în cursul nopții. Dacă Criticul SAU Moderatorul acceptă, persoana e eliminată.',
  locuitor:  'Participi la discuții și votezi ziua. Ajută la identificarea mafiei!',
};

const MAFIA_ROLES = [ROLES.DON, ROLES.SEBASTIAN, ROLES.MAFIOT];
const isMafia = r => MAFIA_ROLES.includes(r);

// ===== STARE GLOBALA =====
// games: Map<groupId, GameState>
const games = new Map();
// playerGame: Map<userId, groupId> — pentru a sti in ce joc e fiecare user
const playerGame = new Map();

function createGame(groupId, moderatorId, moderatorName) {
  return {
    groupId,
    moderatorId,
    moderatorName,
    phase: 'lobby',       // lobby | night | day | judecata | ended
    players: new Map(),   // userId -> PlayerState
    dayNumber: 0,
    // Night state
    nightTimer: null,
    nightDone: new Set(),
    nightActions: new Map(),
    criticQuestion: null,
    criticAnswered: false,
    executorRequest: null,
    executorAccepted: false,
    boschetarVisit: null,
    fiscTargetId: null,
    // Day state
    votes: new Map(),          // userId -> targetId | 'skip'
    judgeVotes: new Map(),     // userId -> 'like' | 'dislike'
    advocateId: null,
    advocateRating: new Map(), // userId -> number
    advocateBlocked: new Map(),// userId -> roundsBlocked
    defendingId: null,
    judgeTimer: null,
    mutedThisDay: new Set(),
    // Critic tracking
    criticColors: new Map(),   // targetId -> 'green' | 'red'
    // Inline message ids for cleanup
    voteMessageIds: new Map(), // userId -> messageId
    nightActionMsgIds: new Map(),
  };
}

function createPlayer(userId, username, firstName) {
  return {
    userId,
    username,
    firstName,
    name: firstName || username || `User${userId}`,
    role: null,
    alive: true,
    isAvocat: false,
  };
}

// ===== HELPERS =====
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function assignRoles(n) {
  const roles = [];
  const mafiaTotal = Math.floor((n - 2) / 3);
  roles.push(ROLES.DON, ROLES.SEBASTIAN);
  for (let i = 2; i < mafiaTotal; i++) roles.push(ROLES.MAFIOT);
  roles.push(ROLES.CRITIC, ROLES.AVOCAT, ROLES.AVOCAT, ROLES.DOCTOR, ROLES.FISC, ROLES.BOSCHETAR, ROLES.EXECUTOR);
  while (roles.length < n) roles.push(ROLES.LOCUITOR);
  while (roles.length > n) {
    const idx = roles.lastIndexOf(ROLES.LOCUITOR);
    if (idx !== -1) roles.splice(idx, 1); else roles.pop();
  }
  return shuffle(roles);
}

function getAlivePlayers(game) {
  return Array.from(game.players.values()).filter(p => p.alive);
}

function getAliveNonAvocat(game) {
  return getAlivePlayers(game).filter(p => p.role !== ROLES.AVOCAT);
}

function getMafiaTeam(game) {
  return Array.from(game.players.values()).filter(p => isMafia(p.role));
}

function checkWin(game) {
  const alive = getAlivePlayers(game);
  const aliveMafia = alive.filter(p => isMafia(p.role));
  const aliveGood = alive.filter(p => !isMafia(p.role) && p.role !== ROLES.AVOCAT);
  if (aliveMafia.length === 0) return 'citizens';
  if (aliveMafia.length >= aliveGood.length) return 'mafia';
  return null;
}

function pName(player) {
  return player.name;
}

function roleStr(role) {
  const r = ROLE_INFO[role];
  return r ? `${r.icon} ${r.short}` : role;
}

async function sendPrivate(userId, text, extra = {}) {
  try {
    return await bot.sendMessage(userId, text, { parse_mode: 'HTML', ...extra });
  } catch (e) {
    console.error(`Failed to send private to ${userId}:`, e.message);
  }
}

async function sendGroup(groupId, text, extra = {}) {
  try {
    return await bot.sendMessage(groupId, text, { parse_mode: 'HTML', ...extra });
  } catch (e) {
    console.error(`Failed to send to group ${groupId}:`, e.message);
  }
}

async function editMsg(chatId, messageId, text, extra = {}) {
  try {
    await bot.editMessageText(text, { chat_id: chatId, message_id: messageId, parse_mode: 'HTML', ...extra });
  } catch (e) { /* ignore */ }
}

async function mutePlayer(groupId, userId) {
  try {
    await bot.restrictChatMember(groupId, userId, {
      permissions: {
        can_send_messages: false,
        can_send_media_messages: false,
        can_send_other_messages: false,
        can_add_web_page_previews: false,
      }
    });
  } catch (e) { console.error(`Mute failed for ${userId}:`, e.message); }
}

async function unmutePlayer(groupId, userId) {
  try {
    await bot.restrictChatMember(groupId, userId, {
      permissions: {
        can_send_messages: true,
        can_send_media_messages: true,
        can_send_other_messages: true,
        can_add_web_page_previews: true,
      }
    });
  } catch (e) { console.error(`Unmute failed for ${userId}:`, e.message); }
}

async function muteAll(game) {
  for (const player of game.players.values()) {
    if (player.userId !== game.moderatorId) {
      await mutePlayer(game.groupId, player.userId);
    }
  }
}

async function unmuteAll(game) {
  for (const player of game.players.values()) {
    await unmutePlayer(game.groupId, player.userId);
  }
}

// ===== PLAYER LIST MESSAGE =====
function buildPlayerListMsg(game, title) {
  const alive = getAlivePlayers(game);
  const aliveRoles = {};
  alive.forEach(p => {
    if (p.role) aliveRoles[p.role] = (aliveRoles[p.role] || 0) + 1;
  });

  let msg = `${title}\n\n`;
  msg += `👥 <b>Jucători rămași (${alive.length}):</b>\n`;
  alive.forEach((p, i) => {
    const avocat = p.role === ROLES.AVOCAT ? ' ⚖️' : '';
    msg += `${i + 1}. ${pName(p)}${avocat}\n`;
  });

  msg += `\n🎭 <b>Roluri rămase:</b>\n`;
  const roleCounts = {};
  alive.forEach(p => {
    if (p.role) {
      const key = ROLE_INFO[p.role]?.short || p.role;
      roleCounts[key] = (roleCounts[key] || 0) + 1;
    }
  });
  Object.entries(roleCounts).forEach(([role, count]) => {
    msg += `• ${role}${count > 1 ? ` x${count}` : ''}\n`;
  });

  return msg;
}

// ===== COMENZI =====

// /start in privat — inregistrare
bot.onText(/\/start/, async (msg) => {
  const userId = msg.from.id;
  const chatType = msg.chat.type;

  if (chatType === 'private') {
    await sendPrivate(userId,
      `🎭 <b>Bun venit la Mafia Literară!</b>\n\n` +
      `Pentru a participa la joc:\n` +
      `1. Adaugă-mă în grupul clasei\n` +
      `2. Scrie <b>/join</b> în grup pentru a te înregistra\n` +
      `3. Moderatorul scrie <b>/startgame</b> când toți sunt gata\n\n` +
      `⚠️ Asigură-te că ai pornit conversația cu mine (ai apăsat /start) altfel nu îți pot trimite mesaje private!`
    );
  }
});

// /join in grup — inscrierea la joc
bot.onText(/\/join/, async (msg) => {
  const userId = msg.from.id;
  const groupId = msg.chat.id;
  const chatType = msg.chat.type;

  if (chatType === 'private') {
    await sendPrivate(userId, '⚠️ Scrie /join în grupul clasei, nu în privat!');
    return;
  }

  let game = games.get(groupId);

  // Daca nu exista joc, primul care joina devine moderator
  if (!game) {
    game = createGame(groupId, userId, msg.from.first_name);
    games.set(groupId, game);
    await sendGroup(groupId,
      `🎭 <b>Mafia Literară</b> a fost creată!\n\n` +
      `👑 Moderator: <b>${msg.from.first_name}</b>\n\n` +
      `Scrieți <b>/join</b> pentru a vă înregistra.\n` +
      `Minim 13 jucători. Moderatorul scrie <b>/startgame</b> când toți sunt gata.`
    );
  }

  if (game.phase !== 'lobby') {
    await sendGroup(groupId, `⚠️ ${msg.from.first_name}, jocul a început deja!`);
    return;
  }

  if (game.players.has(userId)) {
    await sendGroup(groupId, `ℹ️ ${msg.from.first_name}, ești deja înregistrat!`);
    return;
  }

  const player = createPlayer(userId, msg.from.username, msg.from.first_name);
  game.players.set(userId, player);
  playerGame.set(userId, groupId);

  // Verifica daca userul a pornit conversatia cu botul
  try {
    await bot.sendMessage(userId,
      `✅ Te-ai înregistrat la <b>Mafia Literară</b>!\n\n` +
      `Vei primi rolul tău privat când jocul va începe.\n` +
      `ID tău a fost salvat — nu vei fi adăugat de două ori.`,
      { parse_mode: 'HTML' }
    );
    await sendGroup(groupId,
      `✅ <b>${player.name}</b> s-a alăturat jocului! (${game.players.size} jucători)`
    );
  } catch (e) {
    game.players.delete(userId);
    playerGame.delete(userId);
    await sendGroup(groupId,
      `❌ <b>${msg.from.first_name}</b>, nu am putut să îți trimit mesaj privat!\n` +
      `Apasă pe @${(await bot.getMe()).username} și pornește conversația cu /start, apoi încearcă din nou /join.`
    );
  }
});

// /players — lista jucatorilor
bot.onText(/\/players/, async (msg) => {
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game) return;

  const list = Array.from(game.players.values())
    .map((p, i) => `${i + 1}. ${p.name}`)
    .join('\n');
  await sendGroup(groupId,
    `👥 <b>Jucători înregistrați (${game.players.size}):</b>\n\n${list}\n\n` +
    `${game.players.size < 13 ? `⚠️ Mai sunt necesari ${13 - game.players.size} jucători.` : '✅ Gata de start!'}`
  );
});

// /startgame — pornire joc (doar moderator)
bot.onText(/\/startgame/, async (msg) => {
  const userId = msg.from.id;
  const groupId = msg.chat.id;
  const game = games.get(groupId);

  if (!game) {
    await sendGroup(groupId, '⚠️ Nu există joc creat. Scrie /join pentru a crea unul.');
    return;
  }
  if (userId !== game.moderatorId) {
    await sendGroup(groupId, '⚠️ Doar moderatorul poate porni jocul!');
    return;
  }
  if (game.phase !== 'lobby') {
    await sendGroup(groupId, '⚠️ Jocul a început deja!');
    return;
  }
  if (game.players.size < 13) {
    await sendGroup(groupId, `⚠️ Minim 13 jucători! Acum: ${game.players.size}`);
    return;
  }

  await startGame(game);
});

// /endnight — moderator termina noaptea fortat
bot.onText(/\/endnight/, async (msg) => {
  const userId = msg.from.id;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || userId !== game.moderatorId || game.phase !== 'night') return;
  clearTimeout(game.nightTimer);
  await resolveNight(game);
});

// /resetgame — moderator reseteaza jocul
bot.onText(/\/resetgame/, async (msg) => {
  const userId = msg.from.id;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || userId !== game.moderatorId) return;

  clearTimeout(game.nightTimer);
  clearTimeout(game.judgeTimer);

  // Unmute all
  await unmuteAll(game);

  // Clear player -> game mapping
  game.players.forEach((p) => playerGame.delete(p.userId));
  games.delete(groupId);

  await sendGroup(groupId, '🔄 Jocul a fost resetat. Scrieți /join pentru a începe un joc nou.');
});

// ===== START GAME =====
async function startGame(game) {
  game.phase = 'night';
  game.dayNumber = 1;

  const players = Array.from(game.players.values());
  const roles = assignRoles(players.length);
  players.forEach((player, i) => {
    player.role = roles[i];
    player.alive = true;
    player.isAvocat = roles[i] === ROLES.AVOCAT;
  });

  await sendGroup(game.groupId,
    `🎭 <b>Mafia Literară a început!</b>\n\n` +
    `Fiecare jucător va primi rolul său în mesaj privat.\n` +
    `Verificați mesajele private!`
  );

  // Trimite rol fiecarui jucator
  for (const player of players) {
    await sendRoleMessage(game, player);
  }

  // Porneste prima noapte dupa 5s
  setTimeout(() => startNight(game), 5000);
}

async function sendRoleMessage(game, player) {
  const role = player.role;
  const ri = ROLE_INFO[role];
  const desc = ROLE_DESC[role];

  let msg = `🎭 <b>Rolul tău: ${ri.icon} ${ri.name}</b>\n\n`;
  msg += `${desc}\n`;

  if (isMafia(role)) {
    const team = getMafiaTeam(game);
    msg += `\n🔫 <b>Echipa ta Mafia:</b>\n`;
    team.forEach(p => {
      msg += `• ${p.name} — ${ROLE_INFO[p.role].icon} ${ROLE_INFO[p.role].short}\n`;
    });
  }

  msg += `\n📋 <b>Toate rolurile din joc:</b>\n`;
  Object.entries(ROLE_INFO).forEach(([key, ri]) => {
    msg += `${ri.icon} <b>${ri.short}</b>: ${ROLE_DESC[key]}\n\n`;
  });

  await sendPrivate(player.userId, msg);
}

// ===== NIGHT PHASE =====
async function startNight(game) {
  game.phase = 'night';
  game.nightDone = new Set();
  game.nightActions = new Map();
  game.criticQuestion = null;
  game.criticAnswered = false;
  game.executorRequest = null;
  game.executorAccepted = false;
  game.boschetarVisit = null;
  game.fiscTargetId = null;
  game.nightActionMsgIds = new Map();
  game.mutedThisDay = new Set();

  // Mute all except moderator
  await muteAll(game);

  const msg = buildPlayerListMsg(game,
    `🌙 <b>Noaptea ${game.dayNumber}</b>`
  );
  await sendGroup(game.groupId, msg);

  // Send night action to each active player
  const alive = getAlivePlayers(game);
  for (const player of alive) {
    await sendNightAction(game, player);
  }

  // Timer 2:30
  game.nightTimer = setTimeout(async () => {
    await resolveNight(game);
  }, NIGHT_DURATION);
}

async function sendNightAction(game, player) {
  const role = player.role;
  const alive = getAlivePlayers(game).filter(p => p.userId !== player.userId && p.role !== ROLES.AVOCAT);
  const allAlive = getAlivePlayers(game).filter(p => p.role !== ROLES.AVOCAT);

  if (role === ROLES.LOCUITOR || role === ROLES.AVOCAT) {
    await sendPrivate(player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n\nDormi liniștit... Nu ai acțiuni nocturne.`
    );
    return;
  }

  if (role === ROLES.DOCTOR) {
    const buttons = allAlive.map(p => [{ text: p.name, callback_data: `night_doctor_${p.userId}` }]);
    buttons.push([{ text: '✓ Bifează alegerea', callback_data: 'night_confirm_doctor' }]);
    const m = await sendPrivate(player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n💊 <b>Doctorul LL</b> — Salvează un jucător:`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.nightActionMsgIds.set(player.userId, m.message_id);
  }

  else if (role === ROLES.FISC) {
    const buttons = alive.map(p => [{ text: p.name, callback_data: `night_fisc_${p.userId}` }]);
    buttons.push([{ text: '✓ Bifează alegerea', callback_data: 'night_confirm_fisc' }]);
    const m = await sendPrivate(player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n🏛 <b>Fiscul LL</b> — Blochează un jucător:`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.nightActionMsgIds.set(player.userId, m.message_id);
  }

  else if (role === ROLES.CRITIC) {
    const buttons = alive.map(p => [{ text: p.name, callback_data: `night_critic_target_${p.userId}` }]);
    const m = await sendPrivate(player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n📝 <b>Criticul LL</b> — Alege cui să trimiți întrebarea:\n\n` +
      `Selectează jucătorul, apoi trimite întrebarea și răspunsul corect ca mesaj privat în formatul:\n` +
      `<code>ÎNTREBARE | DA</code> sau <code>ÎNTREBARE | NU</code>`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.nightActionMsgIds.set(player.userId, m.message_id);
  }

  else if (isMafia(role)) {
    const buttons = alive.map(p => [{ text: p.name, callback_data: `night_mafia_kill_${p.userId}` }]);
    buttons.push([{ text: '✓ Bifează alegerea', callback_data: 'night_confirm_mafia' }]);

    let mafiaMsg = `🌙 <b>Noaptea ${game.dayNumber}</b>\n🔫 <b>${ROLE_INFO[role].name}</b> — Votul mafiei:\n\n`;

    if (role === ROLES.SEBASTIAN) {
      mafiaMsg += `<i>Sebastian: poți și sabota — trimite mesaj privat: <code>SABOTA | numejucator</code></i>\n\n`;
    }

    const m = await sendPrivate(player.userId, mafiaMsg,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.nightActionMsgIds.set(player.userId, m.message_id);
  }

  else if (role === ROLES.BOSCHETAR) {
    const buttons = alive.map(p => [{ text: p.name, callback_data: `night_boschetar_${p.userId}` }]);
    buttons.push([{ text: '✓ Bifează alegerea', callback_data: 'night_confirm_boschetar' }]);
    const m = await sendPrivate(player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n📚 <b>Boschetarul LL</b> — Mergi la cineva după o carte:`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.nightActionMsgIds.set(player.userId, m.message_id);
  }

  else if (role === ROLES.EXECUTOR) {
    const buttons = alive.map(p => [{ text: p.name, callback_data: `night_executor_target_${p.userId}` }]);
    const m = await sendPrivate(player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n⚔️ <b>Executorul LL</b> — Poți trimite o cerere de eliminare oricând în cursul nopții.\n\n` +
      `1. Selectează persoana:\n` +
      `2. Trimite argumentul ca mesaj privat: <code>EXECUT | argumentul tău</code>`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.nightActionMsgIds.set(player.userId, m.message_id);
  }
}

// ===== NIGHT CALLBACKS =====
// Stocam selectiile temporare inainte de confirmare
const tempSelections = new Map(); // userId -> { action, targetId }

bot.on('callback_query', async (query) => {
  const userId = query.from.id;
  const data = query.data;
  const groupId = playerGame.get(userId);
  const game = groupId ? games.get(groupId) : null;

  await bot.answerCallbackQuery(query.id);

  // ===== NIGHT ACTIONS =====
  if (data.startsWith('night_') && game && game.phase === 'night') {
    const player = game.players.get(userId);
    if (!player || !player.alive) return;

    // Selectie tinta (fara confirmare inca)
    if (data.startsWith('night_doctor_')) {
      const targetId = parseInt(data.split('_')[2]);
      tempSelections.set(userId, { action: 'doctor', targetId });
      const target = game.players.get(targetId);
      await bot.editMessageReplyMarkup(
        buildNightKeyboard(game, 'doctor', userId, targetId),
        { chat_id: userId, message_id: query.message.message_id }
      );
      await bot.answerCallbackQuery(query.id, { text: `Selectat: ${target?.name}. Apasă Bifează pentru a confirma.` });
      return;
    }

    if (data.startsWith('night_fisc_')) {
      const targetId = parseInt(data.split('_')[2]);
      tempSelections.set(userId, { action: 'fisc', targetId });
      const target = game.players.get(targetId);
      await bot.editMessageReplyMarkup(
        buildNightKeyboard(game, 'fisc', userId, targetId),
        { chat_id: userId, message_id: query.message.message_id }
      );
      return;
    }

    if (data.startsWith('night_mafia_kill_')) {
      const targetId = parseInt(data.split('_')[3]);
      tempSelections.set(userId, { action: 'mafia', targetId });
      await bot.editMessageReplyMarkup(
        buildNightKeyboard(game, 'mafia', userId, targetId),
        { chat_id: userId, message_id: query.message.message_id }
      );
      return;
    }

    if (data.startsWith('night_boschetar_')) {
      const targetId = parseInt(data.split('_')[2]);
      tempSelections.set(userId, { action: 'boschetar', targetId });
      await bot.editMessageReplyMarkup(
        buildNightKeyboard(game, 'boschetar', userId, targetId),
        { chat_id: userId, message_id: query.message.message_id }
      );
      return;
    }

    if (data.startsWith('night_critic_target_')) {
      const targetId = parseInt(data.split('_')[3]);
      tempSelections.set(userId, { action: 'critic', targetId });
      const target = game.players.get(targetId);
      game.nightActions.set(`critic_target_${userId}`, targetId);
      await editMsg(userId, query.message.message_id,
        `📝 <b>Criticul LL</b> — Ai selectat: <b>${target?.name}</b>\n\n` +
        `Acum trimite întrebarea și răspunsul corect:\n` +
        `<code>ÎNTREBARE | DA</code> sau <code>ÎNTREBARE | NU</code>`
      );
      return;
    }

    if (data.startsWith('night_executor_target_')) {
      const targetId = parseInt(data.split('_')[3]);
      tempSelections.set(userId, { action: 'executor', targetId });
      const target = game.players.get(targetId);
      game.nightActions.set(`executor_target_${userId}`, targetId);
      await editMsg(userId, query.message.message_id,
        `⚔️ <b>Executorul LL</b> — Ai selectat: <b>${target?.name}</b>\n\n` +
        `Acum trimite argumentul:\n<code>EXECUT | argumentul tău</code>`
      );
      return;
    }

    // ===== CONFIRMARE BIFEAZĂ =====
    if (data === 'night_confirm_doctor') {
      const sel = tempSelections.get(userId);
      if (!sel || sel.action !== 'doctor') { await bot.answerCallbackQuery(query.id, { text: 'Selectează mai întâi un jucător!' }); return; }
      if (game.nightDone.has(userId)) return;
      game.nightActions.set('doctor_saved', sel.targetId);
      game.nightDone.add(userId);
      tempSelections.delete(userId);
      const target = game.players.get(sel.targetId);
      await editMsg(userId, query.message.message_id,
        `✅ <b>Doctor LL</b> — Ai salvat: <b>${target?.name}</b>. Acțiunea e finală!`
      );
      await sendGroup(game.groupId, `💊 Doctorul LL a salvat pe cineva în această noapte.`);
      await checkNightDone(game);
      return;
    }

    if (data === 'night_confirm_fisc') {
      const sel = tempSelections.get(userId);
      if (!sel || sel.action !== 'fisc') { await bot.answerCallbackQuery(query.id, { text: 'Selectează mai întâi!' }); return; }
      if (game.nightDone.has(userId)) return;
      game.fiscTargetId = sel.targetId;
      game.nightDone.add(userId);
      tempSelections.delete(userId);
      const target = game.players.get(sel.targetId);
      await editMsg(userId, query.message.message_id,
        `✅ <b>Fisc LL</b> — Ai blocat: <b>${target?.name}</b>. Acțiunea e finală!`
      );
      await sendGroup(game.groupId, `🏛 Fiscul LL și-a făcut datoria în această noapte.`);
      await checkNightDone(game);
      return;
    }

    if (data === 'night_confirm_mafia') {
      const sel = tempSelections.get(userId);
      if (!sel || sel.action !== 'mafia') { await bot.answerCallbackQuery(query.id, { text: 'Selectează mai întâi!' }); return; }
      if (game.nightDone.has(userId)) return;
      game.nightActions.set(`mafia_kill_${userId}`, sel.targetId);
      game.nightDone.add(userId);
      tempSelections.delete(userId);
      const target = game.players.get(sel.targetId);
      await editMsg(userId, query.message.message_id,
        `✅ <b>Vot mafie</b> — Ai votat: <b>${target?.name}</b>. Poți continua să folosești chatul mafiei.`
      );
      // Anunt in grup o singura data cand prima persoana din mafia voteaza
      const mafiaVoted = getMafiaTeam(game).filter(p => game.nightDone.has(p.userId)).length;
      if (mafiaVoted === 1) {
        await sendGroup(game.groupId, `🔫 Mafia Literară a acționat în umbră.`);
      }
      await checkNightDone(game);
      return;
    }

    if (data === 'night_confirm_boschetar') {
      const sel = tempSelections.get(userId);
      if (!sel || sel.action !== 'boschetar') { await bot.answerCallbackQuery(query.id, { text: 'Selectează mai întâi!' }); return; }
      if (game.nightDone.has(userId)) return;
      game.boschetarVisit = { vagrantId: userId, visitedId: sel.targetId };
      game.nightDone.add(userId);
      tempSelections.delete(userId);
      const target = game.players.get(sel.targetId);
      await editMsg(userId, query.message.message_id,
        `✅ <b>Boschetar LL</b> — Ai mers la: <b>${target?.name}</b>. Acțiunea e finală!`
      );
      await sendGroup(game.groupId, `📚 Boschetarul LL a venit cu o carte acasă.`);
      await checkNightDone(game);
      return;
    }
  }

  // ===== VOT ETAPA 1 =====
  if (data.startsWith('vote1_') && game && game.phase === 'day') {
    const player = game.players.get(userId);
    if (!player || !player.alive || player.role === ROLES.AVOCAT) return;
    if (game.mutedThisDay.has(userId)) return;

    const targetId = data === 'vote1_skip' ? 'skip' : parseInt(data.split('_')[1]);
    game.votes.set(userId, targetId);

    let voteMsg;
    if (targetId === 'skip') {
      voteMsg = `⏭ <b>${player.name}</b> a votat <b>skip</b>.`;
    } else {
      const target = game.players.get(targetId);
      voteMsg = `🗳 <b>${player.name}</b> a votat pentru <b>${target?.name}</b>.`;
    }
    await sendGroup(game.groupId, voteMsg);

    // Update private message
    const msgId = game.voteMessageIds.get(userId);
    if (msgId) {
      const tName = targetId === 'skip' ? 'Skip' : game.players.get(targetId)?.name;
      await editMsg(userId, msgId, `✅ Ai votat: <b>${tName}</b>`);
    }

    // Check if all voted
    const eligible = getAliveNonAvocat(game).filter(p => !game.mutedThisDay.has(p.userId));
    if (game.votes.size >= eligible.length) {
      await resolveFirstVote(game);
    }
    return;
  }

  // ===== EXECUTOR ACCEPT/REJECT =====
  if (data === 'executor_accept' && game && game.phase === 'night') {
    const player = game.players.get(userId);
    const isCritic = player?.role === ROLES.CRITIC;
    const isMod = userId === game.moderatorId;
    if (!isCritic && !isMod) return;
    if (!game.executorRequest) return;
    game.executorAccepted = true;
    await sendPrivate(userId, `✅ Ai acceptat cererea Executorului!`);
    await sendGroup(game.groupId, `⚔️ Executorul LL și-a trimis cererea în această noapte.`);
    return;
  }

  if (data === 'executor_reject' && game && game.phase === 'night') {
    await sendPrivate(userId, `❌ Ai refuzat cererea Executorului.`);
    return;
  }

  // ===== AVOCAT APARA =====
  if (data === 'avocat_apara' && game && game.phase === 'judecata') {
    const player = game.players.get(userId);
    if (!player || player.role !== ROLES.AVOCAT || !player.alive) return;
    if (game.advocateId) {
      await bot.answerCallbackQuery(query.id, { text: 'Un alt avocat a preluat deja apărarea!' });
      return;
    }
    const blocked = game.advocateBlocked.get(userId) || 0;
    if (blocked > 0) {
      await bot.answerCallbackQuery(query.id, { text: `Ești blocat ${blocked} rundă(e)!` });
      return;
    }
    game.advocateId = userId;
    await sendGroup(game.groupId,
      `⚖️ <b>${player.name}</b> a preluat apărarea!\n` +
      `Scrie mesajele de apărare în grup în următoarele 2:30 minute.`
    );
    await sendPrivate(userId,
      `⚖️ Ai preluat apărarea! Poți scrie mesaje de apărare în grup timp de 2:30 minute.\n` +
      `Moderatorul va finaliza judecata.`
    );

    // Timer 2:30 pentru aparare
    game.judgeTimer = setTimeout(async () => {
      await sendGroup(game.groupId, `⏰ Timpul de apărare s-a terminat. Votul final!`);
      await startJudgeVote(game);
    }, VOTE_PHASE2_DURATION);
    return;
  }

  // ===== VOT JUDECATA =====
  if (data.startsWith('judge_') && game && game.phase === 'judecata') {
    const player = game.players.get(userId);
    const isMod = userId === game.moderatorId;
    if (!player && !isMod) return;
    if (player && (!player.alive || player.role === ROLES.AVOCAT)) return;

    const vote = data === 'judge_like' ? 'like' : 'dislike';
    game.judgeVotes.set(userId, vote);

    const msgId = game.voteMessageIds.get(userId);
    if (msgId) {
      await editMsg(userId, msgId, vote === 'like' ? '✅ Ai votat: 👎 Elimină' : '✅ Ai votat: 👍 Iartă');
    }

    // Check all voted
    const eligibleJudge = [
      ...getAliveNonAvocat(game),
      { userId: game.moderatorId }
    ];
    if (game.judgeVotes.size >= eligibleJudge.length) {
      clearTimeout(game.judgeTimer);
      await resolveJudgeVote(game);
    }
    return;
  }
});

function buildNightKeyboard(game, action, userId, selectedId) {
  const alive = getAlivePlayers(game).filter(p => p.userId !== userId && p.role !== ROLES.AVOCAT);
  const buttons = alive.map(p => [{
    text: (p.userId === selectedId ? '✓ ' : '') + p.name,
    callback_data: `night_${action}_${action === 'mafia' ? 'kill_' : ''}${p.userId}`
  }]);
  buttons.push([{ text: '✓ Bifează alegerea', callback_data: `night_confirm_${action}` }]);
  return { inline_keyboard: buttons };
}

async function checkNightDone(game) {
  const activePlayers = getAlivePlayers(game).filter(p =>
    p.role !== ROLES.LOCUITOR && p.role !== ROLES.AVOCAT
  );
  const allDone = activePlayers.every(p => game.nightDone.has(p.userId));
  if (allDone) {
    clearTimeout(game.nightTimer);
    await resolveNight(game);
  }
}

// ===== MESAJE PRIVATE IN TIMPUL NOPTII =====
bot.on('message', async (msg) => {
  if (!msg.text || msg.chat.type !== 'private') return;
  const userId = msg.from.id;
  const groupId = playerGame.get(userId);
  if (!groupId) return;
  const game = games.get(groupId);
  if (!game) return;

  const player = game.players.get(userId);
  const text = msg.text.trim();

  // Comenzile sunt tratate separat
  if (text.startsWith('/')) return;

  // ===== CRITIC: trimite intrebarea =====
  if (game.phase === 'night' && player?.role === ROLES.CRITIC && !game.nightDone.has(userId)) {
    const targetId = game.nightActions.get(`critic_target_${userId}`);
    if (!targetId) {
      await sendPrivate(userId, '⚠️ Selectează mai întâi un jucător din mesajul de mai sus!');
      return;
    }
    // Format: INTREBARE | DA sau INTREBARE | NU
    const parts = text.split('|').map(s => s.trim());
    if (parts.length !== 2 || !['DA', 'NU'].includes(parts[1].toUpperCase())) {
      await sendPrivate(userId, '⚠️ Format greșit! Folosește: <code>Întrebarea ta | DA</code> sau <code>Întrebarea ta | NU</code>');
      return;
    }
    const question = parts[0];
    const correctAnswer = parts[1].toUpperCase();
    game.criticQuestion = { question, correctAnswer, targetId, askedBy: userId };
    game.nightDone.add(userId);

    // Trimite intrebarea catre target
    const target = game.players.get(targetId);
    await sendPrivate(targetId,
      `📝 <b>Ai primit o întrebare de la Criticul LL!</b>\n\n` +
      `<b>"${question}"</b>\n\n` +
      `Răspunde cu <b>DA</b> sau <b>NU</b> (trimite exact cuvântul).`
    );
    await sendPrivate(userId, `✅ Întrebarea a fost trimisă lui <b>${target?.name}</b>!`);
    await sendGroup(game.groupId, `📝 Criticul LL a depus întrebarea.`);
    await checkNightDone(game);
    return;
  }

  // ===== RASPUNS LA INTREBAREA CRITICULUI =====
  if (game.phase === 'night' && game.criticQuestion && game.criticQuestion.targetId === userId && !game.criticAnswered) {
    const answer = text.trim().toUpperCase();
    if (!['DA', 'NU'].includes(answer)) {
      await sendPrivate(userId, '⚠️ Răspunde doar cu <b>DA</b> sau <b>NU</b>!');
      return;
    }
    game.criticAnswered = true;
    processCriticAnswer(game, userId, answer);
    await sendPrivate(userId, `✅ Ai răspuns: <b>${answer}</b>. Răspunsul tău a fost trimis.`);
    return;
  }

  // ===== EXECUTOR: trimite cererea =====
  if (game.phase === 'night' && player?.role === ROLES.EXECUTOR && !game.executorRequest) {
    if (text.toUpperCase().startsWith('EXECUT |') || text.toUpperCase().startsWith('EXECUT|')) {
      const targetId = game.nightActions.get(`executor_target_${userId}`);
      if (!targetId) {
        await sendPrivate(userId, '⚠️ Selectează mai întâi persoana din mesajul de mai sus!');
        return;
      }
      const argument = text.split('|').slice(1).join('|').trim();
      const target = game.players.get(targetId);
      if (!target || !target.alive) { await sendPrivate(userId, '⚠️ Jucătorul nu mai e activ!'); return; }
      if (target.role === ROLES.AVOCAT) { await sendPrivate(userId, '⚠️ Nu poți elimina un Avocat!'); return; }

      game.executorRequest = { targetId, argument, requesterId: userId };

      // Trimite cererea la Critic si Moderator
      const critic = Array.from(game.players.values()).find(p => p.role === ROLES.CRITIC && p.alive);
      const notifText = `⚔️ <b>Cerere Executor LL</b>\n\nCerere de eliminare pentru: <b>${target.name}</b>\n\n<i>"${argument}"</i>`;
      const keyboard = { inline_keyboard: [[
        { text: '✅ Accept', callback_data: 'executor_accept' },
        { text: '❌ Refuz', callback_data: 'executor_reject' }
      ]]};

      if (critic) await sendPrivate(critic.userId, notifText, { reply_markup: keyboard });
      await sendPrivate(game.moderatorId, notifText, { reply_markup: keyboard });
      await sendPrivate(userId, '✅ Cererea a fost trimisă Criticului și Moderatorului!');
      await sendGroup(game.groupId, `⚔️ Executorul LL și-a trimis cererea în această noapte.`);
      return;
    }
  }

  // ===== CHAT MAFIA (privat -> retransmis echipei) =====
  if (game.phase === 'night' && player && isMafia(player.role)) {
    const team = getMafiaTeam(game);
    for (const teammate of team) {
      if (teammate.userId !== userId && teammate.alive) {
        await sendPrivate(teammate.userId,
          `🔫 <b>${player.name}:</b> ${text}`
        );
      }
    }
    return;
  }
});

// ===== CRITIC ANSWER PROCESSING =====
function processCriticAnswer(game, targetId, answer) {
  if (!game.criticQuestion) return;
  const correct = answer === game.criticQuestion.correctAnswer;
  let finalResult = correct;

  // Fisc override
  if (game.fiscTargetId === targetId) finalResult = false;
  // Doctor protection
  if (game.nightActions.get('doctor_saved') === targetId) finalResult = true;

  const criticId = game.criticQuestion.askedBy;
  game.criticColors.set(targetId, finalResult ? 'green' : 'red');

  // Notifica criticul
  const target = game.players.get(targetId);
  const color = finalResult ? '🟢 CORECT' : '🔴 GREȘIT';
  sendPrivate(criticId,
    `📝 <b>${target?.name}</b> a răspuns: ${color}`
  );
}

// ===== RESOLVE NIGHT =====
async function resolveNight(game) {
  clearTimeout(game.nightTimer);
  if (game.phase !== 'night') return;

  const killedThisNight = new Set();

  // Doctor save
  const doctorSavedId = game.nightActions.get('doctor_saved');

  // Fisc mute
  if (game.fiscTargetId) game.mutedThisDay.add(game.fiscTargetId);

  // Mafia kill (majority vote)
  const killVotes = new Map();
  game.nightActions.forEach((val, key) => {
    if (key.startsWith('mafia_kill_')) killVotes.set(val, (killVotes.get(val) || 0) + 1);
  });
  let mafiaKillTarget = null, maxKV = 0;
  killVotes.forEach((v, tid) => { if (v > maxKV) { maxKV = v; mafiaKillTarget = tid; } });

  // Don takes blame for boschetar
  const don = getMafiaTeam(game).find(p => p.role === ROLES.DON && p.alive);

  // Boschetar result
  if (game.boschetarVisit) {
    const { vagrantId, visitedId } = game.boschetarVisit;
    const vagrant = game.players.get(vagrantId);
    if (vagrant && vagrant.alive) {
      if (mafiaKillTarget === visitedId) {
        const visitorName = don ? don.name : 'Mafia';
        const visitorRole = don ? ROLE_INFO[don.role].short : 'Mafiot';
        await sendPrivate(vagrantId,
          `📚 <b>Boschetar LL</b>\n\n<b>${don?.name || 'Cineva'}</b> (${visitorRole}) a venit la persoana pe care ai vizitat-o!`
        );
        // Update group message
        const msgId = game.nightActionMsgIds.get(vagrantId);
      } else {
        await sendPrivate(vagrantId,
          `📚 <b>Boschetar LL</b>\n\nNimeni nu a venit la persoana vizitată. Ai venit cu o carte acasă.`
        );
      }
    }
  }

  // Executor kill
  let executorKilled = null;
  if (game.executorRequest && game.executorAccepted) {
    const { targetId } = game.executorRequest;
    const target = game.players.get(targetId);
    if (target && target.alive && targetId !== doctorSavedId && target.role !== ROLES.AVOCAT) {
      target.alive = false;
      killedThisNight.add(targetId);
      executorKilled = target;
    }
  }

  // Mafia kill
  let mafiaKilled = null;
  if (mafiaKillTarget && mafiaKillTarget !== doctorSavedId && !killedThisNight.has(mafiaKillTarget)) {
    const target = game.players.get(mafiaKillTarget);
    if (target && target.alive && target.role !== ROLES.AVOCAT) {
      target.alive = false;
      killedThisNight.add(mafiaKillTarget);
      mafiaKilled = target;
    }
  }

  // Notificare privata pentru fiecare jucator
  for (const player of game.players.values()) {
    let personalMsg = `🌅 <b>Dimineața Zilei ${game.dayNumber + 1}</b>\n\n`;

    if (mafiaKilled && mafiaKilled.userId === player.userId) {
      personalMsg += `💀 Ai fost eliminat de Mafia Literară în cursul nopții.`;
    } else if (executorKilled && executorKilled.userId === player.userId) {
      personalMsg += `💀 Ai fost executat de Executorul LL în cursul nopții.`;
    } else if (doctorSavedId === player.userId && mafiaKillTarget === player.userId) {
      personalMsg += `💊 Cineva a încercat să te elimine, dar Doctorul LL te-a salvat!`;
    } else if (player.role === ROLES.CRITIC && game.criticQuestion) {
      const target = game.players.get(game.criticQuestion.targetId);
      const color = game.criticColors.get(game.criticQuestion.targetId);
      personalMsg += `📝 Ai primit răspuns de la <b>${target?.name}</b>: ${color === 'green' ? '🟢 CORECT' : '🔴 GREȘIT'}`;
    } else {
      personalMsg += mafiaKilled
        ? `<b>${mafiaKilled.name}</b> a fost eliminat în cursul nopții.`
        : executorKilled
        ? `<b>${executorKilled.name}</b> a fost executat în cursul nopții.`
        : `Noaptea a trecut liniștit. Nimeni nu a fost eliminat.`;
    }

    await sendPrivate(player.userId, personalMsg);
  }

  game.dayNumber++;
  game.phase = 'day';

  // Unmute all
  await unmuteAll(game);

  // Build group message
  let groupMsg = '';

  if (mafiaKilled) {
    groupMsg += `💀 <b>${mafiaKilled.name}</b> (${ROLE_INFO[mafiaKilled.role]?.short}) a fost împușcat de Mafia Literară.\n`;
  }
  if (executorKilled) {
    groupMsg += `⚔️ <b>${executorKilled.name}</b> (${ROLE_INFO[executorKilled.role]?.short}) a fost executat de Executorul LL.\n`;
  }
  if (!mafiaKilled && !executorKilled) {
    groupMsg += `🌙 Noaptea a trecut liniștit. Nimeni nu a fost eliminat.\n`;
  }
  if (doctorSavedId && mafiaKillTarget === doctorSavedId) {
    groupMsg += `💊 Doctorul LL a salvat pe cineva!\n`;
  }

  groupMsg += '\n' + buildPlayerListMsg(game, `☀️ <b>Ziua ${game.dayNumber}</b>`);

  await sendGroup(game.groupId, groupMsg);

  // Check win
  const winner = checkWin(game);
  if (winner) { await endGame(game, winner); return; }

  // Start day voting after 30s
  setTimeout(() => startDayVote(game), 30000);
}

// ===== DAY VOTE PHASE 1 =====
async function startDayVote(game) {
  if (game.phase !== 'day') return;

  game.votes = new Map();
  game.voteMessageIds = new Map();

  await sendGroup(game.groupId,
    `🗳 <b>Votul a început! (Etapa I)</b>\n\nVerificați mesajele private pentru a vota.\nToți trebuie să voteze sau să dea skip.`
  );

  // Trimite keyboard de vot fiecarui jucator eligibil
  const eligible = getAliveNonAvocat(game).filter(p => !game.mutedThisDay.has(p.userId));
  const targets = getAliveNonAvocat(game);

  for (const voter of eligible) {
    const buttons = targets
      .filter(p => p.userId !== voter.userId)
      .map(p => {
        const color = voter.role === ROLES.CRITIC && game.criticColors.get(p.userId)
          ? (game.criticColors.get(p.userId) === 'green' ? '🟢 ' : '🔴 ') : '';
        return [{ text: `${color}${p.name}`, callback_data: `vote1_${p.userId}` }];
      });
    buttons.push([{ text: '⏭ Skip', callback_data: 'vote1_skip' }]);

    const m = await sendPrivate(voter.userId,
      `🗳 <b>Votează pentru eliminare — Ziua ${game.dayNumber}</b>\n\nAlege o persoană sau Skip:`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.voteMessageIds.set(voter.userId, m.message_id);
  }

  // Moderatorul poate forta votul
  await sendPrivate(game.moderatorId,
    `👑 <b>Moderator</b> — Scrie /endvote în grup pentru a forța finalul votului.`
  );
}

// /endvote — moderator forteaza finalul votului
bot.onText(/\/endvote/, async (msg) => {
  const userId = msg.from.id;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || userId !== game.moderatorId || game.phase !== 'day') return;
  await resolveFirstVote(game);
});

// ===== RESOLVE VOTE 1 =====
async function resolveFirstVote(game) {
  if (game.phase !== 'day') return;

  const voteCounts = new Map();
  game.votes.forEach((targetId, voterId) => {
    if (targetId === 'skip') return;
    if (game.mutedThisDay.has(voterId)) return;
    voteCounts.set(targetId, (voteCounts.get(targetId) || 0) + 1);
  });

  let topId = null, maxV = 0, tied = false;
  voteCounts.forEach((count, targetId) => {
    if (count > maxV) { maxV = count; topId = targetId; tied = false; }
    else if (count === maxV) tied = true;
  });
  if (tied) topId = null;

  if (!topId) {
    await sendGroup(game.groupId, `⚖️ <b>Vot egal sau toți au dat skip!</b> Nimeni nu e acuzat. Trecând la noapte...`);
    setTimeout(() => startNight(game), 5000);
    return;
  }

  const accused = game.players.get(topId);
  game.defendingId = topId;
  game.phase = 'judecata';
  game.judgeVotes = new Map();
  game.advocateId = null;

  await sendGroup(game.groupId,
    `⚖️ <b>Judecată — Etapa II</b>\n\n` +
    `<b>${accused?.name}</b> este acuzat cu ${maxV} vot(uri)!\n\n` +
    `Avocații pot prelua apărarea. Primul care apasă câștigă cuvântul.`
  );

  // Notifica avocatii
  const avocati = Array.from(game.players.values()).filter(p => p.role === ROLES.AVOCAT && p.alive);
  for (const av of avocati) {
    const blocked = game.advocateBlocked.get(av.userId) || 0;
    if (blocked > 0) {
      await sendPrivate(av.userId, `⚖️ Ești blocat ${blocked} rundă(e) de la apărare.`);
    } else {
      const m = await sendPrivate(av.userId,
        `⚖️ <b>${accused?.name}</b> este acuzat! Vrei să preiei apărarea?`,
        { reply_markup: { inline_keyboard: [[{ text: '⚖️ Apăr eu!', callback_data: 'avocat_apara' }]] } }
      );
    }
  }
}

// ===== JUDGE VOTE =====
async function startJudgeVote(game) {
  if (game.phase !== 'judecata') return;

  game.judgeVotes = new Map();
  game.voteMessageIds = new Map();

  const accused = game.players.get(game.defendingId);
  await sendGroup(game.groupId,
    `🗳 <b>Votul Final</b>\n\nVerificați mesajele private!\n` +
    `👎 <b>Like</b> = Elimină, 👍 <b>Dislike</b> = Iartă\n\n` +
    `⚠️ Criticul LL valorează 4 voturi, Moderatorul 3.`
  );

  const eligible = [
    ...getAliveNonAvocat(game),
    { userId: game.moderatorId, name: 'Moderator', role: null }
  ];

  for (const voter of eligible) {
    const m = await sendPrivate(voter.userId,
      `⚖️ <b>Judecată finală: ${accused?.name}</b>\n\nVotul tău:`,
      { reply_markup: { inline_keyboard: [[
        { text: '👎 Elimină', callback_data: 'judge_like' },
        { text: '👍 Iartă', callback_data: 'judge_dislike' }
      ]]} }
    );
    if (m) game.voteMessageIds.set(voter.userId, m.message_id);
  }

  // Timer
  game.judgeTimer = setTimeout(async () => {
    await resolveJudgeVote(game);
  }, 60000);
}

async function resolveJudgeVote(game) {
  clearTimeout(game.judgeTimer);
  if (game.phase !== 'judecata') return;

  let likes = 0, dislikes = 0;
  game.judgeVotes.forEach((vote, voterId) => {
    const voter = game.players.get(voterId);
    let weight = 1;
    if (voter?.role === ROLES.CRITIC) weight = 4;
    if (voterId === game.moderatorId) weight = 3;
    if (vote === 'like') likes += weight;
    else dislikes += weight;
  });

  const total = likes + dislikes;
  const eliminated = likes > dislikes;

  // Update advocate rating
  if (game.advocateId) {
    const ratio = total > 0 ? dislikes / total : 0;
    const points = +(ratio * 10).toFixed(2);
    const current = game.advocateRating.get(game.advocateId) || 0;
    game.advocateRating.set(game.advocateId, current + points);
    if (ratio < 0.1) game.advocateBlocked.set(game.advocateId, 2);
    else if (ratio < 0.4) game.advocateBlocked.set(game.advocateId, 1);
  }

  const accused = game.players.get(game.defendingId);

  if (eliminated && accused) {
    accused.alive = false;
    // Ultimul cuvant
    await sendGroup(game.groupId,
      `📜 <b>${accused.name}</b> a fost eliminat! (${likes} elimină vs ${dislikes} iartă)\n\n` +
      `<b>${accused.name}</b> are 1 minut pentru ultimul cuvânt...`
    );
    await sendPrivate(accused.userId,
      `📜 <b>Ultimul cuvânt</b>\n\nAi fost eliminat. Ai 1 minut să trimiți un mesaj final care va fi publicat în grup.\n` +
      `Scrie mesajul acum în privat.`
    );
    // Asculta ultimul cuvant
    game.lastWordUserId = accused.userId;
    game.lastWordTimer = setTimeout(async () => {
      game.lastWordUserId = null;
      await sendGroup(game.groupId, `⏰ Timpul pentru ultimul cuvânt s-a terminat.`);
      await afterElimination(game, accused);
    }, LAST_WORD_DURATION);
  } else {
    await sendGroup(game.groupId,
      `✅ <b>${accused?.name}</b> a fost iertat! (${likes} elimină vs ${dislikes} iartă)\n\nTrecând la noapte...`
    );
    game.phase = 'day';
    game.defendingId = null;
    game.mutedThisDay.clear();
    setTimeout(() => startNight(game), 5000);
  }
}

// Ascultam ultimul cuvant
bot.on('message', async (msg) => {
  if (!msg.text || msg.chat.type !== 'private') return;
  const userId = msg.from.id;
  const groupId = playerGame.get(userId);
  if (!groupId) return;
  const game = games.get(groupId);
  if (!game || game.lastWordUserId !== userId) return;
  if (msg.text.startsWith('/')) return;

  clearTimeout(game.lastWordTimer);
  game.lastWordUserId = null;

  const player = game.players.get(userId);
  await sendGroup(game.groupId,
    `📜 <b>Ultimul cuvânt al lui ${player?.name}:</b>\n\n"${msg.text}"`
  );

  const accused = game.players.get(game.defendingId);
  await afterElimination(game, accused || player);
});

async function afterElimination(game, eliminated) {
  game.phase = 'day';
  game.defendingId = null;
  game.mutedThisDay.clear();

  const winner = checkWin(game);
  if (winner) { await endGame(game, winner); return; }

  await sendGroup(game.groupId,
    `🌙 Trecând la noapte...\n\n` + buildPlayerListMsg(game, `📊 <b>Situația actuală</b>`)
  );
  setTimeout(() => startNight(game), 5000);
}

// ===== END GAME =====
async function endGame(game, winner) {
  game.phase = 'ended';
  clearTimeout(game.nightTimer);
  clearTimeout(game.judgeTimer);

  await unmuteAll(game);

  const allPlayers = Array.from(game.players.values());

  let msg = winner === 'mafia'
    ? `🔫 <b>MAFIA LITERARĂ A CÂȘTIGAT!</b>\n\n`
    : `📚 <b>CETĂȚENII AU CÂȘTIGAT!</b>\n\n`;

  msg += `🎭 <b>Rolurile tuturor:</b>\n`;
  allPlayers.forEach(p => {
    const ri = ROLE_INFO[p.role];
    const status = p.alive ? '✅' : '💀';
    msg += `${status} ${p.name} — ${ri?.icon} ${ri?.short}\n`;
  });

  // Cel mai bun avocat
  let bestAvocat = null, bestRating = -1;
  game.advocateRating.forEach((rating, userId) => {
    if (rating > bestRating) { bestRating = rating; bestAvocat = userId; }
  });
  if (bestAvocat) {
    const av = game.players.get(bestAvocat);
    msg += `\n⭐ <b>Cel mai bun Avocat LL: ${av?.name}</b> (${bestRating.toFixed(2)} puncte)`;
  }

  await sendGroup(game.groupId, msg);

  // Cleanup
  allPlayers.forEach(p => playerGame.delete(p.userId));
  games.delete(game.groupId);
}

// ===== COMENZI MODERATOR =====
bot.onText(/\/endvote/, async (msg) => {
  const userId = msg.from.id;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || userId !== game.moderatorId) return;
  if (game.phase === 'day') await resolveFirstVote(game);
  else if (game.phase === 'judecata') await resolveJudgeVote(game);
});

bot.onText(/\/endjudge/, async (msg) => {
  const userId = msg.from.id;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || userId !== game.moderatorId || game.phase !== 'judecata') return;
  await startJudgeVote(game);
});

// Error handler
bot.on('polling_error', (err) => {
  console.error('Polling error:', err.message);
});

console.log('🎭 Mafia Literară Bot pornit!');
console.log('Comenzi disponibile:');
console.log('  /join - Înregistrare în grup');
console.log('  /startgame - Pornire joc (moderator)');
console.log('  /players - Lista jucători');
console.log('  /endnight - Termina noaptea forțat (moderator)');
console.log('  /endvote - Termina votul forțat (moderator)');
console.log('  /endjudge - Termina judecata forțat (moderator)');
console.log('  /resetgame - Reset joc (moderator)');
