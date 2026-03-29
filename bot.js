'use strict';
const TelegramBot = require('node-telegram-bot-api');

const TOKEN = process.env.BOT_TOKEN || 'PUNE_TOKEN_AICI';
const BOT_USERNAME = 'MafiaLiterara_bot';
const BOT_LINK = `https://t.me/${BOT_USERNAME}`;

const bot = new TelegramBot(TOKEN, { polling: true });

// ===== CONSTANTE =====
const NIGHT_DURATION   = 150_000; // 2:30
const DEFENSE_DURATION = 150_000; // 2:30
const LAST_WORD_DUR    =  60_000; // 1 min

// ===== ROLURI =====
const R = {
  CRITIC:'critic', AVOCAT:'avocat', DOCTOR:'doctor', FISC:'fisc',
  DON:'don', SEBASTIAN:'sebastian', MAFIOT:'mafiot',
  BOSCHETAR:'boschetar', EXECUTOR:'executor', LOCUITOR:'locuitor',
};

const RI = {
  critic:    { name:'Criticul LL',        short:'Critic LL',     icon:'📝', mafia:false },
  avocat:    { name:'Avocatul LL',         short:'Avocat LL',     icon:'⚖️',  mafia:false },
  doctor:    { name:'Doctorul LL',         short:'Doctor LL',     icon:'💊',  mafia:false },
  fisc:      { name:'Fiscul LL',           short:'Fisc LL',       icon:'🏛️',  mafia:false },
  don:       { name:'Don Salieri',         short:'Don',           icon:'🎩',  mafia:true  },
  sebastian: { name:'Sebastian',           short:'Sebastian',     icon:'🃏',  mafia:true  },
  mafiot:    { name:'Mafiotul Literar',    short:'Mafiot LL',     icon:'🔫',  mafia:true  },
  boschetar: { name:'Boschetarul LL',      short:'Boschetar LL',  icon:'📚',  mafia:false },
  executor:  { name:'Executorul LL',       short:'Executor LL',   icon:'⚔️',  mafia:false },
  locuitor:  { name:'Locuitor Lit-Pașnic', short:'Locuitor LP',   icon:'🏡',  mafia:false },
};

const DESC = {
  critic:    'Noaptea trimiți o întrebare unui jucător și aștepți răspunsul lui — tu analizezi singur dacă e corect sau greșit. Doar tu știi.',
  avocat:    'Nu poți fi votat sau eliminat. La judecată primul avocat care apasă câștigă cuvântul (2:30 min). Rating-ul tău crește cu fiecare apărare reușită.',
  doctor:    'Noaptea salvezi un jucător de la moarte. Dacă Criticul vine la cel salvat, acesta are protecție.',
  fisc:      'Noaptea blochezi un jucător — nu poate acționa sau vorbi în noaptea și ziua respectivă.',
  don:       'Liderul mafiei. Boschetarul te vede pe TINE în loc de adevăratul ucigaș.',
  sebastian: 'Poți merge la un cetățean noaptea — dacă Criticul vine la el, Criticul vede că nu a primit răspuns. Sau protejezi un mafiot.',
  mafiot:    'Votezi cu mafia noaptea pentru a elimina un jucător. Chatul mafiei e privat.',
  boschetar: 'Noaptea vizitezi pe cineva. Dacă mafia ucide acea persoană, afli că Don Salieri a fost acolo.',
  executor:  'Poți trimite o cerere de eliminare oricând în cursul nopții (o singură dată). Dacă Criticul SAU Moderatorul acceptă, persoana e eliminată.',
  locuitor:  'Participi la discuții și votezi ziua. Ajută la identificarea mafiei!',
};

const isMafia = r => RI[r]?.mafia === true;

// ===== STARE =====
// games: groupId -> GameState
const games = new Map();
// userGroup: userId -> groupId
const userGroup = new Map();

function newGame(groupId) {
  return {
    groupId,
    moderatorId: null,
    phase: 'lobby',          // lobby | night | day | judecata | ended
    players: new Map(),      // userId -> player
    dayNumber: 0,
    // Night
    nightTimer: null,
    nightDone: new Set(),
    nightKillVotes: new Map(),  // mafiaUserId -> targetId
    doctorSave: null,
    fiscTarget: null,
    criticQ: null,           // { fromId, toId, question }
    executorReq: null,       // { fromId, targetId, argument }
    executorAccepted: false,
    boschetarVisit: null,    // { fromId, targetId }
    tempTarget: new Map(),   // userId -> targetId (before confirm)
    // Day
    votes: new Map(),
    mutedToday: new Set(),
    // Judecata
    defendId: null,
    advocateId: null,
    advocateRatings: new Map(),
    advocateBlocked: new Map(),
    judgeVotes: new Map(),
    judgeTimer: null,
    lastWordId: null,
    lastWordTimer: null,
    // Critic colors (private to critic)
    criticResults: new Map(), // targetId -> 'correct'|'wrong'
    // Message IDs to delete later
    phaseNotifMsgs: [],      // [{chatId, messageId}] to delete at phase end
  };
}

function newPlayer(userId, firstName, username) {
  return {
    userId,
    name: firstName || username || `${userId}`,
    role: null,
    alive: true,
  };
}

// ===== UTILS =====
const sleep = ms => new Promise(r => setTimeout(r, ms));

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function assignRoles(n) {
  const roles = [];
  const mafiaTotal = Math.floor((n - 2) / 3);
  roles.push(R.DON, R.SEBASTIAN);
  for (let i = 2; i < mafiaTotal; i++) roles.push(R.MAFIOT);
  roles.push(R.CRITIC, R.AVOCAT, R.AVOCAT, R.DOCTOR, R.FISC, R.BOSCHETAR, R.EXECUTOR);
  while (roles.length < n) roles.push(R.LOCUITOR);
  while (roles.length > n) {
    const idx = roles.lastIndexOf(R.LOCUITOR);
    if (idx !== -1) roles.splice(idx, 1); else roles.pop();
  }
  return shuffle(roles);
}

function alivePlayers(game) {
  return [...game.players.values()].filter(p => p.alive);
}

function aliveNonAvocat(game) {
  return alivePlayers(game).filter(p => p.role !== R.AVOCAT);
}

function mafiaPlayers(game) {
  return [...game.players.values()].filter(p => isMafia(p.role));
}

function checkWin(game) {
  const alive = alivePlayers(game);
  const maf = alive.filter(p => isMafia(p.role));
  const good = alive.filter(p => !isMafia(p.role) && p.role !== R.AVOCAT);
  if (maf.length === 0) return 'citizens';
  if (maf.length >= good.length) return 'mafia';
  return null;
}

function playerListMsg(game, header) {
  const alive = alivePlayers(game);
  const dead = [...game.players.values()].filter(p => !p.alive);

  const roleCounts = {};
  alive.forEach(p => {
    const rs = RI[p.role]?.short || p.role;
    roleCounts[rs] = (roleCounts[rs] || 0) + 1;
  });

  let msg = `${header}\n`;
  msg += `─────────────────────\n`;
  msg += `👥 <b>Jucători rămași (${alive.length}):</b>\n`;
  alive.forEach((p, i) => {
    const avTag = p.role === R.AVOCAT ? ' ⚖️' : '';
    msg += `  ${i + 1}. ${p.name}${avTag}\n`;
  });
  if (dead.length > 0) {
    msg += `\n💀 <b>Eliminați:</b>\n`;
    dead.forEach(p => { msg += `  • ${p.name} — ${RI[p.role]?.short}\n`; });
  }
  msg += `\n🎭 <b>Roluri rămase:</b>\n`;
  Object.entries(roleCounts).forEach(([r, c]) => {
    msg += `  • ${r}${c > 1 ? ` ×${c}` : ''}\n`;
  });
  msg += `─────────────────────`;
  return msg;
}

// ===== SEND HELPERS =====
async function pm(userId, text, extra = {}) {
  try {
    return await bot.sendMessage(userId, text, { parse_mode: 'HTML', ...extra });
  } catch(e) {
    console.error(`PM to ${userId} failed:`, e.message);
    return null;
  }
}

async function gm(groupId, text, extra = {}) {
  try {
    return await bot.sendMessage(groupId, text, { parse_mode: 'HTML', ...extra });
  } catch(e) {
    console.error(`Group msg failed:`, e.message);
    return null;
  }
}

async function deleteMsg(chatId, messageId) {
  try { await bot.deleteMessage(chatId, messageId); } catch(e) {}
}

async function editInline(chatId, msgId, text, keyboard) {
  try {
    await bot.editMessageText(text, {
      chat_id: chatId, message_id: msgId,
      parse_mode: 'HTML',
      reply_markup: keyboard ? { inline_keyboard: keyboard } : undefined,
    });
  } catch(e) {}
}

// Trimite mesaj cu link la bot si salveaza ID-ul pentru stergere
async function sendPhaseNotif(game, userId, text, keyboard) {
  const linkBtn = [{ text: `💬 Deschide chat cu botul`, url: BOT_LINK }];
  const kb = keyboard ? [...keyboard, [linkBtn[0]]] : [[linkBtn[0]]];
  const m = await pm(userId, text, { reply_markup: { inline_keyboard: kb } });
  if (m) game.phaseNotifMsgs.push({ chatId: userId, messageId: m.message_id });
  return m;
}

async function deletePhaseNotifs(game) {
  for (const { chatId, messageId } of game.phaseNotifMsgs) {
    await deleteMsg(chatId, messageId);
  }
  game.phaseNotifMsgs = [];
}

// ===== MUTE/UNMUTE =====
async function muteUser(groupId, userId) {
  try {
    await bot.restrictChatMember(groupId, userId, {
      permissions: { can_send_messages: false, can_send_media_messages: false,
        can_send_polls: false, can_send_other_messages: false }
    });
  } catch(e) { console.error('Mute failed:', e.message); }
}

async function unmuteUser(groupId, userId) {
  try {
    await bot.restrictChatMember(groupId, userId, {
      permissions: { can_send_messages: true, can_send_media_messages: true,
        can_send_polls: true, can_send_other_messages: true }
    });
  } catch(e) { console.error('Unmute failed:', e.message); }
}

async function muteAll(game) {
  for (const p of game.players.values()) {
    if (p.userId !== game.moderatorId) await muteUser(game.groupId, p.userId);
  }
}

async function unmuteAll(game) {
  for (const p of game.players.values()) {
    await unmuteUser(game.groupId, p.userId);
  }
}

// ===== COMENZI GRUP =====

// /startgame — prima data creeaza lobby, a doua oara porneste jocul
bot.onText(/^\/startgame(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') return;
  const groupId = msg.chat.id;
  const userId = msg.from.id;
  const firstName = msg.from.first_name || msg.from.username || `${userId}`;

  let game = games.get(groupId);

  // Prima oara — creeaza lobby
  if (!game) {
    game = newGame(groupId);
    game.moderatorId = userId;
    games.set(groupId, game);

    // Moderatorul e automat in joc
    const modPlayer = newPlayer(userId, firstName, msg.from.username);
    game.players.set(userId, modPlayer);
    userGroup.set(userId, groupId);

    await gm(groupId,
      `╔══════════════════════╗\n` +
      `║   🎭 MAFIA LITERARĂ   ║\n` +
      `╚══════════════════════╝\n\n` +
      `👑 Moderator: <b>${firstName}</b>\n` +
      `─────────────────────\n` +
      `📌 Scrieți <b>/join</b> pentru a vă alătura.\n` +
      `📬 Porniți conversația cu botul: <a href="${BOT_LINK}">@${BOT_USERNAME}</a>\n\n` +
      `👥 Jucători: <b>1</b> / minim <b>13</b>\n\n` +
      `✅ Moderatorul scrie <b>/startgame</b> din nou când toți sunt gata.`
    );
    return;
  }

  // A doua oara — porneste jocul
  if (userId !== game.moderatorId) {
    await gm(groupId, '⚠️ Doar moderatorul poate porni jocul!');
    return;
  }
  if (game.phase !== 'lobby') {
    await gm(groupId, '⚠️ Jocul a început deja!');
    return;
  }
  if (game.players.size < 13) {
    await gm(groupId, `⚠️ Minim 13 jucători! Acum: ${game.players.size}`);
    return;
  }

  await startGame(game);
});

// /join — intrare in lobby
bot.onText(/^\/join(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') {
    await pm(msg.from.id, `⚠️ Scrie /join în grupul clasei, nu în privat!\n\nLink bot: ${BOT_LINK}`);
    return;
  }
  const groupId = msg.chat.id;
  const userId = msg.from.id;
  const firstName = msg.from.first_name || msg.from.username || `${userId}`;

  const game = games.get(groupId);
  if (!game) {
    await gm(groupId, '⚠️ Nu există lobby. Moderatorul scrie /startgame pentru a crea unul.');
    return;
  }
  if (game.phase !== 'lobby') {
    await gm(groupId, `⚠️ Jocul a început deja, ${firstName}!`);
    return;
  }
  if (game.players.has(userId)) {
    await gm(groupId, `ℹ️ ${firstName}, ești deja în joc!`);
    return;
  }

  // Verifica ca userul a pornit conversatia cu botul
  const testMsg = await pm(userId,
    `✅ <b>Te-ai alăturat jocului Mafia Literară!</b>\n\n` +
    `Vei primi rolul tău privat când jocul va începe.\n` +
    `ID-ul tău a fost salvat — nu vei fi adăugat de două ori.`
  );

  if (!testMsg) {
    await gm(groupId,
      `❌ <b>${firstName}</b>, nu am putut să îți trimit mesaj privat!\n` +
      `Pornește conversația cu botul: ${BOT_LINK}\n` +
      `Apoi scrie /join din nou.`
    );
    return;
  }

  const player = newPlayer(userId, firstName, msg.from.username);
  game.players.set(userId, player);
  userGroup.set(userId, groupId);

  await gm(groupId, `✅ <b>${firstName}</b> s-a alăturat! (${game.players.size}/13+)`);
});

// /players — lista
bot.onText(/^\/players(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') return;
  const game = games.get(msg.chat.id);
  if (!game) return;
  const list = [...game.players.values()].map((p, i) => `${i + 1}. ${p.name}`).join('\n');
  await gm(msg.chat.id,
    `👥 <b>Jucători (${game.players.size}):</b>\n\n${list}\n\n` +
    (game.players.size < 13 ? `⚠️ Mai trebuie ${13 - game.players.size} jucători.` : '✅ Gata de start!')
  );
});

// /stop — anuleaza jocul
bot.onText(/^\/stop(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') return;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game) { await gm(groupId, '⚠️ Nu există joc activ.'); return; }
  if (msg.from.id !== game.moderatorId) { await gm(groupId, '⚠️ Doar moderatorul poate opri jocul!'); return; }

  clearTimeout(game.nightTimer);
  clearTimeout(game.judgeTimer);
  clearTimeout(game.lastWordTimer);
  await unmuteAll(game);
  await deletePhaseNotifs(game);
  game.players.forEach(p => userGroup.delete(p.userId));
  games.delete(groupId);
  await gm(groupId, '🛑 Jocul a fost anulat.');
});

// /skip — skip actiunea nocturnă proprie
bot.onText(/^\/skip(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') return;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || game.phase !== 'night') return;
  const player = game.players.get(msg.from.id);
  if (!player || !player.alive) return;
  if (game.nightDone.has(msg.from.id)) return;

  game.nightDone.add(msg.from.id);
  game.tempTarget.delete(msg.from.id);
  await pm(msg.from.id, '⏭ Ai dat skip la acțiunea nocturnă.');
  await checkNightDone(game);
});

// /endnight — forteaza sfarsitul noptii
bot.onText(/^\/endnight(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') return;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || msg.from.id !== game.moderatorId || game.phase !== 'night') return;
  clearTimeout(game.nightTimer);
  await resolveNight(game);
});

// /endvote — forteaza sfarsitul votului
bot.onText(/^\/endvote(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') return;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || msg.from.id !== game.moderatorId) return;
  if (game.phase === 'day') await resolveVote1(game);
  else if (game.phase === 'judecata') await resolveJudge(game);
});

// /endjudge — termina apararea
bot.onText(/^\/endjudge(@\S+)?$/, async (msg) => {
  if (msg.chat.type === 'private') return;
  const groupId = msg.chat.id;
  const game = games.get(groupId);
  if (!game || msg.from.id !== game.moderatorId || game.phase !== 'judecata') return;
  clearTimeout(game.judgeTimer);
  await startJudgeVote(game);
});

// /start in privat
bot.onText(/^\/start$/, async (msg) => {
  if (msg.chat.type !== 'private') return;
  await pm(msg.from.id,
    `🎭 <b>Bun venit la Mafia Literară!</b>\n\n` +
    `Pentru a juca:\n` +
    `1. Adaugă botul în grupul clasei\n` +
    `2. Moderatorul scrie <b>/startgame</b> în grup (creează lobby)\n` +
    `3. Toți scriu <b>/join</b> în grup\n` +
    `4. Moderatorul scrie <b>/startgame</b> din nou pentru a porni\n\n` +
    `⚠️ Trebuie să pornești conversația cu botul (ai făcut-o deja ✅) ca să primești mesaje!`
  );
});

// ===== START GAME =====
async function startGame(game) {
  game.phase = 'night';
  game.dayNumber = 1;

  const players = [...game.players.values()];
  const roles = assignRoles(players.length);
  players.forEach((p, i) => { p.role = roles[i]; p.alive = true; });

  await gm(game.groupId,
    `╔══════════════════════╗\n` +
    `║   🎭 MAFIA LITERARĂ   ║\n` +
    `╚══════════════════════╝\n\n` +
    `Jocul a început! Fiecare jucător primește rolul în privat.\n\n` +
    `📬 <a href="${BOT_LINK}">Deschide chat privat cu botul</a>`
  );

  // Trimite rol fiecarui jucator
  for (const p of players) {
    await sendRoleInfo(game, p);
    await sleep(200);
  }

  await sleep(3000);
  await startNight(game);
}

async function sendRoleInfo(game, player) {
  const r = player.role;
  const ri = RI[r];

  let msg = `━━━━━━━━━━━━━━━━━━━━\n`;
  msg += `${ri.icon}  <b>${ri.name.toUpperCase()}</b>\n`;
  msg += `━━━━━━━━━━━━━━━━━━━━\n\n`;
  msg += `${DESC[r]}\n`;

  if (isMafia(r)) {
    const team = mafiaPlayers(game);
    msg += `\n🔫 <b>Echipa ta Mafia:</b>\n`;
    team.forEach(tp => {
      msg += `• ${tp.name} — ${RI[tp.role].icon} ${RI[tp.role].short}\n`;
    });
    msg += `\nPoți comunica cu echipa trimițând mesaje private botului noaptea.`;
  }

  msg += `\n\n📋 <b>Toate rolurile:</b>\n`;
  Object.entries(RI).forEach(([key, ri2]) => {
    msg += `${ri2.icon} <b>${ri2.short}</b>: ${DESC[key]}\n\n`;
  });

  await pm(player.userId, msg);
}

// ===== NIGHT =====
async function startNight(game) {
  game.phase = 'night';
  game.nightDone = new Set();
  game.nightKillVotes = new Map();
  game.doctorSave = null;
  game.fiscTarget = null;
  game.criticQ = null;
  game.executorReq = null;
  game.executorAccepted = false;
  game.boschetarVisit = null;
  game.tempTarget = new Map();
  game.mutedToday = new Set();
  game.phaseNotifMsgs = [];

  await muteAll(game);

  const listMsg = playerListMsg(game, `🌙 <b>NOAPTEA ${game.dayNumber}</b>\n⏱ Durată: 2 minute 30 secunde`);
  await gm(game.groupId, listMsg);

  // Trimite actiuni nocturne
  for (const p of alivePlayers(game)) {
    await sendNightUI(game, p);
    await sleep(150);
  }

  // Timer 2:30
  game.nightTimer = setTimeout(() => resolveNight(game), NIGHT_DURATION);
}

function buildTargetKb(players, prefix, selectedId = null) {
  const rows = players.map(p => [{
    text: (p.userId === selectedId ? '✓ ' : '') + p.name,
    callback_data: `${prefix}:${p.userId}`
  }]);
  rows.push([{ text: '✅ Bifează alegerea', callback_data: `confirm:${prefix}` }]);
  return rows;
}

async function sendNightUI(game, player) {
  const r = player.role;
  const alive = alivePlayers(game).filter(p => p.userId !== player.userId && p.role !== R.AVOCAT);
  const allAlive = alivePlayers(game).filter(p => p.role !== R.AVOCAT);

  if (r === R.LOCUITOR || r === R.AVOCAT) {
    await sendPhaseNotif(game, player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n\n${RI[r].icon} ${RI[r].name}\n\nDormi liniștit... Nu ai acțiuni nocturne.\n\nFolosește /skip dacă dorești.`
    );
    return;
  }

  if (r === R.DOCTOR) {
    await sendPhaseNotif(game, player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n💊 <b>Doctorul LL</b>\n\nAlege pe cine salvezi, apoi apasă <b>Bifează alegerea</b>:`,
      buildTargetKb(allAlive, 'doc')
    );
  }
  else if (r === R.FISC) {
    await sendPhaseNotif(game, player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n🏛️ <b>Fiscul LL</b>\n\nAlege pe cine blochezi, apoi apasă <b>Bifează alegerea</b>:`,
      buildTargetKb(alive, 'fisc')
    );
  }
  else if (r === R.CRITIC) {
    await sendPhaseNotif(game, player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n📝 <b>Criticul LL</b>\n\nAlege cui trimiți întrebarea, apoi apasă <b>Bifează alegerea</b>.\nDupă aceea scrie întrebarea ca mesaj privat botului.\nAștepți răspunsul lui — tu analizezi singur!`,
      buildTargetKb(alive, 'critic')
    );
  }
  else if (isMafia(r)) {
    let text = `🌙 <b>Noaptea ${game.dayNumber}</b>\n${RI[r].icon} <b>${RI[r].name}</b>\n\n`;
    text += `Alege victima, apasă <b>Bifează alegerea</b>.\n`;
    text += `Poți trimite mesaje echipei oricând (scrie în privat botului).\n\n`;
    if (r === R.SEBASTIAN) {
      text += `<i>Sebastian: poți și sabota un cetățean — scrie bot: <code>SABOTA NumeJucator</code></i>\n\n`;
    }
    text += `🔫 <b>Echipa ta:</b>\n`;
    mafiaPlayers(game).filter(p => p.alive && p.userId !== player.userId).forEach(tp => {
      text += `• ${tp.name} (${RI[tp.role].short})\n`;
    });
    await sendPhaseNotif(game, player.userId, text, buildTargetKb(alive, 'mafia'));
  }
  else if (r === R.BOSCHETAR) {
    await sendPhaseNotif(game, player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n📚 <b>Boschetarul LL</b>\n\nAlege pe cine vizitezi, apoi apasă <b>Bifează alegerea</b>:`,
      buildTargetKb(alive, 'bosc')
    );
  }
  else if (r === R.EXECUTOR) {
    await sendPhaseNotif(game, player.userId,
      `🌙 <b>Noaptea ${game.dayNumber}</b>\n⚔️ <b>Executorul LL</b>\n\nAlege persoana de eliminat, apasă <b>Bifează alegerea</b>.\nApoi scrie argumentul: <code>EXECUT argumentul tău</code>`,
      buildTargetKb(alive, 'exec')
    );
  }
}

// ===== CALLBACK QUERY =====
bot.on('callback_query', async (query) => {
  const userId = query.from.id;
  const data = query.data;
  const groupId = userGroup.get(userId);
  const game = groupId ? games.get(groupId) : null;

  // Raspunde rapid ca sa nu apara loading
  try { await bot.answerCallbackQuery(query.id); } catch(e) {}

  if (!game) return;
  const player = game.players.get(userId);

  // ===== NIGHT CALLBACKS =====
  if (game.phase === 'night') {

    // Selectie tinta
    const selectMatch = data.match(/^(doc|fisc|critic|mafia|bosc|exec):(\d+)$/);
    if (selectMatch) {
      if (!player || !player.alive) return;
      const prefix = selectMatch[1];
      const targetId = parseInt(selectMatch[2]);
      const target = game.players.get(targetId);
      if (!target) return;

      // Verifica ca rolul e corect
      const roleOk = {
        doc: player.role === R.DOCTOR,
        fisc: player.role === R.FISC,
        critic: player.role === R.CRITIC,
        mafia: isMafia(player.role),
        bosc: player.role === R.BOSCHETAR,
        exec: player.role === R.EXECUTOR,
      }[prefix];
      if (!roleOk) return;

      game.tempTarget.set(userId, targetId);

      // Update keyboard cu selectia evidentiata
      const alive = alivePlayers(game).filter(p => p.userId !== userId && p.role !== R.AVOCAT);
      const allAlive = alivePlayers(game).filter(p => p.role !== R.AVOCAT);
      const targets = prefix === 'doc' ? allAlive : alive;
      const newKb = buildTargetKb(targets, prefix, targetId);

      try {
        await bot.editMessageReplyMarkup(
          { inline_keyboard: newKb },
          { chat_id: userId, message_id: query.message.message_id }
        );
      } catch(e) {}

      await bot.answerCallbackQuery(query.id, { text: `Selectat: ${target.name}. Apasă Bifează!` });
      return;
    }

    // Confirmare bifeaza
    const confirmMatch = data.match(/^confirm:(doc|fisc|critic|mafia|bosc|exec)$/);
    if (confirmMatch) {
      if (!player || !player.alive) return;
      if (game.nightDone.has(userId)) {
        await bot.answerCallbackQuery(query.id, { text: 'Ai bifat deja!' });
        return;
      }
      const prefix = confirmMatch[1];
      const targetId = game.tempTarget.get(userId);
      if (!targetId) {
        await bot.answerCallbackQuery(query.id, { text: 'Selectează mai întâi un jucător!' });
        return;
      }
      const target = game.players.get(targetId);
      if (!target || !target.alive) {
        await bot.answerCallbackQuery(query.id, { text: 'Jucătorul nu mai e activ!' });
        return;
      }
      if (target.role === R.AVOCAT && prefix !== 'doc') {
        await bot.answerCallbackQuery(query.id, { text: 'Nu poți alege un Avocat!' });
        return;
      }

      // Aplica actiunea
      let groupAnnounce = null;
      let privateConfirm = null;

      if (prefix === 'doc') {
        game.doctorSave = targetId;
        groupAnnounce = `💊 Doctorul LL a salvat pe cineva în această noapte.`;
        privateConfirm = `✅ Ai salvat: <b>${target.name}</b>. Acțiunea e finală!`;
      }
      else if (prefix === 'fisc') {
        game.fiscTarget = targetId;
        groupAnnounce = `🏛️ Fiscul LL și-a făcut datoria în această noapte.`;
        privateConfirm = `✅ Ai blocat: <b>${target.name}</b>. Acțiunea e finală!`;
      }
      else if (prefix === 'critic') {
        game.criticQ = { fromId: userId, toId: targetId, question: null };
        // Nu anuntam in grup pana nu trimite intrebarea
        privateConfirm = `✅ Ai selectat: <b>${target.name}</b>.\nAcum scrie întrebarea ca mesaj privat botului.\nAștepți răspunsul lui — tu analizezi!`;
        // Nu marcam nightDone inca - il marcam cand trimite intrebarea
        game.tempTarget.delete(userId);
        await editInline(userId, query.message.message_id, privateConfirm, null);
        await bot.answerCallbackQuery(query.id, { text: 'Selectat! Trimite acum întrebarea.' });
        return;
      }
      else if (prefix === 'mafia') {
        game.nightKillVotes.set(userId, targetId);
        groupAnnounce = null; // anuntam o singura data cand prima persoana voteaza
        const alreadyAnnounced = [...mafiaPlayers(game)].some(p =>
          p.userId !== userId && game.nightKillVotes.has(p.userId)
        );
        if (!alreadyAnnounced) {
          groupAnnounce = `🔫 Mafia Literară a acționat în umbră.`;
        }
        privateConfirm = `✅ Ai votat: <b>${target.name}</b>. Poți continua să trimiți mesaje echipei.`;
        // Mafia poate trimite in continuare mesaje - nu stergem UI-ul complet
        game.nightDone.add(userId);
        game.tempTarget.delete(userId);
        if (groupAnnounce) await gm(game.groupId, groupAnnounce);
        await editInline(userId, query.message.message_id,
          `✅ <b>Vot mafie</b>: ${target.name}\nContinuă să trimiți mesaje echipei în privat.`, null);
        await bot.answerCallbackQuery(query.id, { text: `Votat: ${target.name}` });
        await checkNightDone(game);
        return;
      }
      else if (prefix === 'bosc') {
        game.boschetarVisit = { fromId: userId, targetId };
        groupAnnounce = `📚 Boschetarul LL a venit cu o carte acasă.`;
        privateConfirm = `✅ Ai vizitat: <b>${target.name}</b>. Acțiunea e finală!`;
      }
      else if (prefix === 'exec') {
        game.executorReq = { fromId: userId, targetId, argument: null };
        privateConfirm = `✅ Ai selectat: <b>${target.name}</b>.\nAcum scrie argumentul: <code>EXECUT argumentul tău</code>`;
        game.tempTarget.delete(userId);
        await editInline(userId, query.message.message_id, privateConfirm, null);
        await bot.answerCallbackQuery(query.id, { text: 'Selectat! Trimite argumentul.' });
        return;
      }

      game.nightDone.add(userId);
      game.tempTarget.delete(userId);
      if (groupAnnounce) await gm(game.groupId, groupAnnounce);
      await editInline(userId, query.message.message_id, privateConfirm, null);
      await bot.answerCallbackQuery(query.id, { text: 'Bifat!' });
      await checkNightDone(game);
      return;
    }

    // Executor accept/reject
    if (data === 'exec_accept') {
      const p = game.players.get(userId);
      if (!p && userId !== game.moderatorId) return;
      if (p && p.role !== R.CRITIC) return;
      if (!game.executorReq) return;
      game.executorAccepted = true;
      await pm(userId, `✅ Ai acceptat cererea Executorului!`);
      try { await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: userId, message_id: query.message.message_id }); } catch(e) {}
      return;
    }
    if (data === 'exec_reject') {
      await pm(userId, `❌ Ai refuzat cererea Executorului.`);
      try { await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: userId, message_id: query.message.message_id }); } catch(e) {}
      return;
    }
  }

  // ===== VOT ETAPA 1 =====
  if (data.startsWith('v1:') && game.phase === 'day') {
    if (!player || !player.alive || player.role === R.AVOCAT) return;
    if (game.mutedToday.has(userId)) return;
    if (game.votes.has(userId)) return; // a votat deja

    const targetStr = data.slice(3);
    const targetId = targetStr === 'skip' ? 'skip' : parseInt(targetStr);
    game.votes.set(userId, targetId);

    let voteAnnounce;
    if (targetId === 'skip') {
      voteAnnounce = `⏭ <b>${player.name}</b> a votat skip.`;
    } else {
      const t = game.players.get(targetId);
      voteAnnounce = `🗳 <b>${player.name}</b> a votat pentru <b>${t?.name}</b>.`;
    }
    await gm(game.groupId, voteAnnounce);

    // Sterge butonul de vot din privat
    try {
      await bot.editMessageText(`✅ Ai votat: <b>${targetId === 'skip' ? 'Skip' : game.players.get(targetId)?.name}</b>`,
        { chat_id: userId, message_id: query.message.message_id, parse_mode: 'HTML' });
    } catch(e) {}

    // Verifica daca toti au votat
    const eligible = aliveNonAvocat(game).filter(p => !game.mutedToday.has(p.userId));
    if (game.votes.size >= eligible.length) await resolveVote1(game);
    return;
  }

  // ===== AVOCAT APARA =====
  if (data === 'avocat_apara' && game.phase === 'judecata') {
    if (!player || player.role !== R.AVOCAT || !player.alive) return;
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
    clearTimeout(game.judgeTimer);

    await gm(game.groupId,
      `⚖️ <b>${player.name}</b> a preluat apărarea!\n` +
      `Are 2:30 minute să apere acuzatul. Urmărește mesajele în grup.`
    );
    try {
      await bot.editMessageText(`✅ Ai preluat apărarea! Scrie mesajele de apărare direct în grup.`,
        { chat_id: userId, message_id: query.message.message_id, parse_mode: 'HTML' });
    } catch(e) {}

    game.judgeTimer = setTimeout(async () => {
      await startJudgeVote(game);
    }, DEFENSE_DURATION);
    return;
  }

  // ===== VOT JUDECATA =====
  if ((data === 'jv_like' || data === 'jv_dislike') && game.phase === 'judecata') {
    const isMod = userId === game.moderatorId;
    if (!player && !isMod) return;
    if (player && (!player.alive || player.role === R.AVOCAT)) return;
    if (game.judgeVotes.has(userId)) return;

    game.judgeVotes.set(userId, data === 'jv_like' ? 'like' : 'dislike');

    try {
      await bot.editMessageText(
        `✅ Ai votat: ${data === 'jv_like' ? '👎 Elimină' : '👍 Iartă'}`,
        { chat_id: userId, message_id: query.message.message_id, parse_mode: 'HTML' }
      );
    } catch(e) {}

    const eligible = [...aliveNonAvocat(game), { userId: game.moderatorId }];
    if (game.judgeVotes.size >= eligible.length) {
      clearTimeout(game.judgeTimer);
      await resolveJudge(game);
    }
    return;
  }
});

// ===== MESAJE PRIVATE =====
bot.on('message', async (msg) => {
  if (msg.chat.type !== 'private' || !msg.text) return;
  if (msg.text.startsWith('/')) return;

  const userId = msg.from.id;
  const groupId = userGroup.get(userId);
  if (!groupId) return;
  const game = games.get(groupId);
  if (!game) return;
  const player = game.players.get(userId);

  const text = msg.text.trim();

  // ===== ULTIMUL CUVANT =====
  if (game.lastWordId === userId) {
    clearTimeout(game.lastWordTimer);
    game.lastWordId = null;
    const accused = game.players.get(game.defendId);
    await gm(game.groupId, `📜 <b>Ultimul cuvânt al lui ${accused?.name || player?.name}:</b>\n\n"${text}"`);
    await afterElimination(game);
    return;
  }

  if (!player || !player.alive) return;

  // ===== CHAT MAFIA =====
  if (isMafia(player.role)) {
    // Retransmite la toti membrii mafiei
    const team = mafiaPlayers(game).filter(p => p.alive && p.userId !== userId);
    if (team.length > 0) {
      for (const tp of team) {
        await pm(tp.userId, `🔫 <b>${player.name}:</b> ${text}`);
      }
      return; // nu procesam ca alta comanda
    }
  }

  if (game.phase !== 'night') return;

  // ===== CRITIC: trimite intrebarea =====
  if (player.role === R.CRITIC && game.criticQ && game.criticQ.fromId === userId && !game.criticQ.question) {
    if (game.nightDone.has(userId)) return;
    game.criticQ.question = text;
    game.nightDone.add(userId);

    const target = game.players.get(game.criticQ.toId);
    await pm(game.criticQ.toId,
      `📝 <b>Ai primit o întrebare de la Criticul LL!</b>\n\n<b>"${text}"</b>\n\nRăspunde cu orice mesaj în privat botului — Criticul va vedea răspunsul tău.`
    );
    await pm(userId, `✅ Întrebarea a fost trimisă lui <b>${target?.name}</b>! Aștepți răspunsul.`);
    await gm(game.groupId, `📝 Criticul LL a depus întrebarea.`);
    await checkNightDone(game);
    return;
  }

  // ===== TARGET CRITIC: raspunde la intrebare =====
  if (game.criticQ && game.criticQ.toId === userId && !game.criticQ.answered) {
    game.criticQ.answered = true;
    game.criticQ.answer = text;

    // Trimite raspunsul la critic
    const critic = game.players.get(game.criticQ.fromId);
    await pm(game.criticQ.fromId,
      `📝 <b>Răspunsul lui ${player.name}:</b>\n\n"${text}"\n\n<i>Tu analizezi dacă e corect sau greșit.</i>`
    );
    await pm(userId, `✅ Răspunsul tău a fost trimis Criticului.`);
    return;
  }

  // ===== EXECUTOR: trimite cererea =====
  if (player.role === R.EXECUTOR && game.executorReq && game.executorReq.fromId === userId && !game.executorReq.argument) {
    const upper = text.toUpperCase();
    if (!upper.startsWith('EXECUT')) {
      await pm(userId, `⚠️ Scrie: <code>EXECUT argumentul tău</code>`);
      return;
    }
    const argument = text.slice(6).trim() || text;
    const target = game.players.get(game.executorReq.targetId);
    if (!target || !target.alive || target.role === R.AVOCAT) {
      await pm(userId, '⚠️ Ținta nu mai e disponibilă!');
      return;
    }

    game.executorReq.argument = argument;
    game.nightDone.add(userId);

    const notifText = `⚔️ <b>Cerere Executor LL</b>\n\nCerere pentru eliminarea lui: <b>${target.name}</b>\n\n<i>"${argument}"</i>`;
    const kb = [[
      { text: '✅ Accept', callback_data: 'exec_accept' },
      { text: '❌ Refuz', callback_data: 'exec_reject' }
    ]];

    const critic = [...game.players.values()].find(p => p.role === R.CRITIC && p.alive);
    if (critic) await pm(critic.userId, notifText, { reply_markup: { inline_keyboard: kb } });
    await pm(game.moderatorId, notifText, { reply_markup: { inline_keyboard: kb } });
    await pm(userId, `✅ Cererea a fost trimisă!`);
    await gm(game.groupId, `⚔️ Executorul LL și-a trimis cererea în această noapte.`);
    await checkNightDone(game);
    return;
  }

  // ===== SEBASTIAN: sabota =====
  if (player.role === R.SEBASTIAN) {
    const upper = text.toUpperCase();
    if (upper.startsWith('SABOTA')) {
      const targetName = text.slice(6).trim();
      const target = [...game.players.values()].find(p =>
        p.alive && p.name.toLowerCase() === targetName.toLowerCase() && !isMafia(p.role)
      );
      if (!target) { await pm(userId, '⚠️ Jucătorul nu a fost găsit!'); return; }
      game.nightKillVotes.set(`seb_sabota_${userId}`, target.userId);
      await pm(userId, `✅ Vei sabota: <b>${target.name}</b>. Dacă Criticul vine la el, nu va primi răspuns.`);
      return;
    }
  }
});

// ===== CHECK NIGHT DONE =====
async function checkNightDone(game) {
  if (game.phase !== 'night') return;
  const active = alivePlayers(game).filter(p =>
    p.role !== R.LOCUITOR && p.role !== R.AVOCAT
  );
  const allDone = active.every(p => game.nightDone.has(p.userId));
  if (allDone) {
    clearTimeout(game.nightTimer);
    await resolveNight(game);
  }
}

// ===== RESOLVE NIGHT =====
async function resolveNight(game) {
  if (game.phase !== 'night') return;
  game.phase = 'resolving';
  clearTimeout(game.nightTimer);

  await deletePhaseNotifs(game);
  await unmuteAll(game);

  const killedSet = new Set();

  // Fisc
  if (game.fiscTarget) game.mutedToday.add(game.fiscTarget);

  // Mafia kill (majority)
  const killCount = new Map();
  game.nightKillVotes.forEach(targetId => {
    killCount.set(targetId, (killCount.get(targetId) || 0) + 1);
  });
  let mafiaKillId = null, maxKV = 0;
  killCount.forEach((v, id) => { if (v > maxKV) { maxKV = v; mafiaKillId = id; } });

  // Don boschetar
  const don = mafiaPlayers(game).find(p => p.role === R.DON && p.alive);

  // Boschetar
  if (game.boschetarVisit) {
    const { fromId, targetId } = game.boschetarVisit;
    const vagrant = game.players.get(fromId);
    if (vagrant && vagrant.alive) {
      if (mafiaKillId === targetId) {
        const donName = don ? don.name : 'un mafiot';
        await pm(fromId, `📚 <b>Boschetar LL</b>\n\n${donName} (${don ? RI[don.role].short : 'Mafiot'}) a venit la persoana pe care ai vizitat-o!`);
      } else {
        await pm(fromId, `📚 <b>Boschetar LL</b>\n\nNimeni nu a venit. Ai venit cu o carte acasă.`);
      }
    }
  }

  // Executor
  let executorKilled = null;
  if (game.executorReq && game.executorAccepted) {
    const { targetId } = game.executorReq;
    const t = game.players.get(targetId);
    if (t && t.alive && targetId !== game.doctorSave && t.role !== R.AVOCAT) {
      t.alive = false;
      killedSet.add(targetId);
      executorKilled = t;
    }
  }

  // Mafia kill
  let mafiaKilled = null;
  if (mafiaKillId && mafiaKillId !== game.doctorSave && !killedSet.has(mafiaKillId)) {
    const t = game.players.get(mafiaKillId);
    if (t && t.alive && t.role !== R.AVOCAT) {
      t.alive = false;
      killedSet.add(mafiaKillId);
      mafiaKilled = t;
    }
  }

  // Mesaje private personale
  for (const p of game.players.values()) {
    let msg = `🌅 <b>Dimineața Zilei ${game.dayNumber + 1}</b>\n\n`;
    if (mafiaKilled?.userId === p.userId) {
      msg += `💀 Ai fost împușcat de Mafia Literară în cursul nopții.`;
    } else if (executorKilled?.userId === p.userId) {
      msg += `💀 Ai fost executat de Executorul LL în cursul nopții.`;
    } else if (game.doctorSave === p.userId && mafiaKillId === p.userId) {
      msg += `💊 Ai fost atacat, dar Doctorul LL te-a salvat!`;
    } else if (mafiaKilled) {
      msg += `🔫 <b>${mafiaKilled.name}</b> a fost împușcat de Mafia Literară.`;
    } else if (executorKilled) {
      msg += `⚔️ <b>${executorKilled.name}</b> a fost executat de Executorul LL.`;
    } else {
      msg += `🌙 Noaptea a trecut liniștit. Nimeni nu a fost eliminat.`;
    }
    await pm(p.userId, msg);
    await sleep(100);
  }

  game.dayNumber++;
  game.phase = 'day';

  // Mesaj grup
  let groupMsg = '';
  if (mafiaKilled) groupMsg += `💀 <b>${mafiaKilled.name}</b> (${RI[mafiaKilled.role]?.short}) a fost împușcat de Mafia Literară.\n`;
  if (executorKilled) groupMsg += `⚔️ <b>${executorKilled.name}</b> (${RI[executorKilled.role]?.short}) a fost executat de Executorul LL.\n`;
  if (!mafiaKilled && !executorKilled) groupMsg += `🌙 Noaptea a trecut liniștit. Nimeni nu a fost eliminat.\n`;
  if (game.doctorSave === mafiaKillId) groupMsg += `💊 Doctorul LL a salvat pe cineva!\n`;
  groupMsg += '\n' + playerListMsg(game, `☀️ <b>ZIUA ${game.dayNumber}</b>\n💬 Discutați și votați!`);
  await gm(game.groupId, groupMsg);

  const winner = checkWin(game);
  if (winner) { await endGame(game, winner); return; }

  // Incepe votul dupa 30s
  setTimeout(() => startVote1(game), 30_000);
}

// ===== VOT ETAPA 1 =====
async function startVote1(game) {
  if (game.phase !== 'day') return;
  game.votes = new Map();

  await gm(game.groupId,
    `⚖️ <b>VOTUL ZILEI ${game.dayNumber} — ETAPA I</b>\n` +
    `─────────────────────\n` +
    `Verificați mesajele private pentru a vota!\n\n` +
    `📬 <a href="${BOT_LINK}">Deschide chat cu botul</a>`
  );

  const eligible = aliveNonAvocat(game).filter(p => !game.mutedToday.has(p.userId));
  const targets = aliveNonAvocat(game);

  for (const voter of eligible) {
    const buttons = targets
      .filter(p => p.userId !== voter.userId)
      .map(p => {
        const colorTag = voter.role === R.CRITIC && game.criticQ?.toId === p.userId
          ? (game.criticQ.answered ? '💬 ' : '') : '';
        return [{ text: `${colorTag}${p.name}`, callback_data: `v1:${p.userId}` }];
      });
    buttons.push([{ text: '⏭ Skip', callback_data: 'v1:skip' }]);
    buttons.push([{ text: '💬 Deschide bot', url: BOT_LINK }]);

    const m = await pm(voter.userId,
      `🗳️ <b>Votează — Ziua ${game.dayNumber}</b>\n\nAlege sau dă Skip:`,
      { reply_markup: { inline_keyboard: buttons } }
    );
    if (m) game.phaseNotifMsgs.push({ chatId: voter.userId, messageId: m.message_id });
    await sleep(100);
  }

  // Moderator poate forta
  await pm(game.moderatorId, `👑 Scrie /endvote în grup pentru a forța finalul votului.`);
}

async function resolveVote1(game) {
  if (game.phase !== 'day') return;
  await deletePhaseNotifs(game);

  const counts = new Map();
  game.votes.forEach((targetId, voterId) => {
    if (targetId === 'skip' || game.mutedToday.has(voterId)) return;
    counts.set(targetId, (counts.get(targetId) || 0) + 1);
  });

  let topId = null, maxV = 0, tied = false;
  counts.forEach((c, id) => {
    if (c > maxV) { maxV = c; topId = id; tied = false; }
    else if (c === maxV) tied = true;
  });
  if (tied) topId = null;

  if (!topId) {
    await gm(game.groupId, `⚖️ Vot egal sau toți au dat skip. Trecând la noapte...`);
    setTimeout(() => startNight(game), 5000);
    return;
  }

  const accused = game.players.get(topId);
  game.defendId = topId;
  game.phase = 'judecata';
  game.judgeVotes = new Map();
  game.advocateId = null;

  await gm(game.groupId,
    `⚖️ <b>JUDECATĂ — ETAPA II</b>\n` +
    `─────────────────────\n` +
    `🪑 <b>${accused?.name}</b> este acuzat cu <b>${maxV}</b> vot(uri)!\n\n` +
    `Avocații verifică mesajele private.\n` +
    `📬 <a href="${BOT_LINK}">Deschide chat cu botul</a>`
  );

  // Notifica avocatii
  const avocati = [...game.players.values()].filter(p => p.role === R.AVOCAT && p.alive);
  for (const av of avocati) {
    const blocked = game.advocateBlocked.get(av.userId) || 0;
    if (blocked > 0) {
      await pm(av.userId, `⚖️ Ești blocat ${blocked} rundă(e) de la apărare.`);
      if (blocked > 0) game.advocateBlocked.set(av.userId, blocked - 1);
    } else {
      const m = await pm(av.userId,
        `⚖️ <b>${accused?.name}</b> este acuzat!\nVrei să preiei apărarea? (2:30 min)`,
        { reply_markup: { inline_keyboard: [
          [{ text: '⚖️ Apăr eu!', callback_data: 'avocat_apara' }],
          [{ text: '💬 Deschide bot', url: BOT_LINK }]
        ]}}
      );
      if (m) game.phaseNotifMsgs.push({ chatId: av.userId, messageId: m.message_id });
    }
  }

  // Daca nu sunt avocati disponibili, trecem direct la vot
  if (avocati.filter(p => !(game.advocateBlocked.get(p.userId) > 0)).length === 0) {
    await startJudgeVote(game);
  }
}

// ===== VOT JUDECATA =====
async function startJudgeVote(game) {
  if (game.phase !== 'judecata') return;
  await deletePhaseNotifs(game);

  const accused = game.players.get(game.defendId);
  game.judgeVotes = new Map();

  await gm(game.groupId,
    `⚖️ <b>VOT FINAL: ${accused?.name}</b>\n` +
    `─────────────────────\n` +
    `👎 <b>Like</b> = Elimină din joc\n` +
    `👍 <b>Dislike</b> = Iartă și continuă\n\n` +
    `⚠️ Critic LL = 4 voturi | Moderator = 3 voturi\n` +
    `📬 <a href="${BOT_LINK}">Deschide chat cu botul</a>`
  );

  const eligible = [
    ...aliveNonAvocat(game),
    { userId: game.moderatorId, name: 'Moderator' }
  ];

  for (const voter of eligible) {
    const m = await pm(voter.userId,
      `⚖️ <b>Judecată: ${accused?.name}</b>\n\nVotul tău:`,
      { reply_markup: { inline_keyboard: [
        [{ text: '👎 Elimină', callback_data: 'jv_like' }, { text: '👍 Iartă', callback_data: 'jv_dislike' }],
        [{ text: '💬 Deschide bot', url: BOT_LINK }]
      ]}}
    );
    if (m) game.phaseNotifMsgs.push({ chatId: voter.userId, messageId: m.message_id });
    await sleep(100);
  }

  game.judgeTimer = setTimeout(() => resolveJudge(game), 90_000);
}

async function resolveJudge(game) {
  clearTimeout(game.judgeTimer);
  if (game.phase !== 'judecata') return;
  await deletePhaseNotifs(game);

  let likes = 0, dislikes = 0;
  game.judgeVotes.forEach((v, uid) => {
    const p = game.players.get(uid);
    let w = 1;
    if (p?.role === R.CRITIC) w = 4;
    if (uid === game.moderatorId) w = 3;
    if (v === 'like') likes += w; else dislikes += w;
  });

  const eliminated = likes > dislikes;
  const total = likes + dislikes;

  // Rating avocat
  if (game.advocateId) {
    const ratio = total > 0 ? dislikes / total : 0;
    const pts = +(ratio * 10).toFixed(2);
    game.advocateRatings.set(game.advocateId, (game.advocateRatings.get(game.advocateId) || 0) + pts);
    if (ratio < 0.1) game.advocateBlocked.set(game.advocateId, 2);
    else if (ratio < 0.4) game.advocateBlocked.set(game.advocateId, 1);
  }

  const accused = game.players.get(game.defendId);

  if (eliminated && accused) {
    accused.alive = false;
    await gm(game.groupId,
      `💀 <b>${accused.name}</b> a fost eliminat!\n` +
      `─────────────────────\n` +
      `📊 ${likes} elimină vs ${dislikes} iartă\n\n` +
      `📜 <b>${accused.name}</b> are <b>1 minut</b> pentru ultimul cuvânt...\n` +
      `📬 <a href="${BOT_LINK}">Deschide chat cu botul</a>`
    );
    await pm(accused.userId,
      `📜 <b>Ultimul cuvânt</b>\n\nAi 1 minut să trimiți un mesaj final care va fi publicat în grup.\nScrie acum:`
    );
    game.lastWordId = accused.userId;
    game.lastWordTimer = setTimeout(async () => {
      game.lastWordId = null;
      await gm(game.groupId, `⏰ Timpul pentru ultimul cuvânt s-a terminat.`);
      await afterElimination(game);
    }, LAST_WORD_DUR);
  } else {
    await gm(game.groupId,
      `✅ <b>${accused?.name}</b> a fost iertat!\n` +
      `─────────────────────\n` +
      `📊 ${likes} elimină vs ${dislikes} iartă\n\n` +
      `🌙 Trecând la noapte...`
    );
    game.phase = 'day';
    game.mutedToday.clear();
    setTimeout(() => startNight(game), 5000);
  }
}

async function afterElimination(game) {
  game.phase = 'day';
  game.mutedToday.clear();

  const winner = checkWin(game);
  if (winner) { await endGame(game, winner); return; }

  await gm(game.groupId, playerListMsg(game, `📊 <b>Situația după eliminare</b>`) + '\n\nTrecând la noapte...');
  setTimeout(() => startNight(game), 5000);
}

// ===== END GAME =====
async function endGame(game, winner) {
  game.phase = 'ended';
  clearTimeout(game.nightTimer);
  clearTimeout(game.judgeTimer);
  clearTimeout(game.lastWordTimer);
  await unmuteAll(game);
  await deletePhaseNotifs(game);

  let msg = winner === 'mafia'
    ? `🔫 <b>MAFIA LITERARĂ A CÂȘTIGAT!</b>\n`
    : `📚 <b>CETĂȚENII AU CÂȘTIGAT!</b>\n`;
  msg += `═══════════════════════\n\n`;
  msg += `🎭 <b>Rolurile tuturor:</b>\n`;
  [...game.players.values()].forEach(p => {
    const ri = RI[p.role];
    msg += `${p.alive ? '✅' : '💀'} ${p.name} — ${ri?.icon} ${ri?.short}\n`;
  });

  let bestAv = null, bestRating = -1;
  game.advocateRatings.forEach((r, uid) => {
    if (r > bestRating) { bestRating = r; bestAv = uid; }
  });
  if (bestAv) {
    const av = game.players.get(bestAv);
    msg += `\n⭐ <b>Cel mai bun Avocat LL: ${av?.name}</b> (${bestRating.toFixed(2)} puncte)`;
  }

  await gm(game.groupId, msg);
  game.players.forEach(p => userGroup.delete(p.userId));
  games.delete(game.groupId);
}

// ===== ERROR HANDLER =====
bot.on('polling_error', err => console.error('Polling error:', err.message));
bot.on('error', err => console.error('Bot error:', err.message));

// ===== SYNTAX CHECK =====
;(async () => {
  const me = await bot.getMe();
  console.log(`🎭 Mafia Literară Bot pornit: @${me.username}`);
  console.log(`Comenzi: /startgame /join /players /skip /endnight /endvote /endjudge /stop`);
})();
