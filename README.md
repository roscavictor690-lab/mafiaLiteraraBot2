# 🎭 Mafia Literară — Telegram Bot

## Setup rapid

### 1. Creează botul pe Telegram
1. Deschide @BotFather pe Telegram
2. Scrie `/newbot`
3. Nume: `Mafia Literară`, username: `mafia_literara_bot`
4. Copiază **token-ul** primit

### 2. Deploy pe Railway
1. Pune codul pe GitHub (ca înainte)
2. Pe Railway → New Project → Deploy from GitHub
3. Mergi la **Variables** → Add variable:
   - `BOT_TOKEN` = token-ul de la BotFather
4. Railway pornește botul automat

### 3. Configurare grup Telegram
1. Adaugă botul în grupul clasei
2. Fă-l **administrator** cu dreptul de a restricționa membri
3. Dezactivează **"All Members Are Admins"** în setările grupului

---

## Comenzi

| Comandă | Cine | Unde | Funcție |
|---------|------|------|---------|
| `/start` | Oricine | Privat | Înregistrare |
| `/join` | Oricine | Grup | Intră în joc |
| `/players` | Oricine | Grup | Lista jucători |
| `/startgame` | Moderator | Grup | Pornește jocul |
| `/endnight` | Moderator | Grup | Termină noaptea forțat |
| `/endvote` | Moderator | Grup | Termină votul forțat |
| `/endjudge` | Moderator | Grup | Termină judecata forțat |
| `/resetgame` | Moderator | Grup | Resetează tot |

---

## Cum se joacă

1. Primul care scrie `/join` devine **moderator**
2. Toți ceilalți scriu `/join` (după ce au pornit conversația privată cu botul via /start)
3. La minim 13 jucători, moderatorul scrie `/startgame`
4. Fiecare primește rolul în privat
5. **Noaptea**: acțiunile se fac în privat via butoane
6. **Ziua**: discuții în grup, vot în privat
7. **Judecată**: avocații apar cu buton în privat

---

## Important
- Toți jucătorii trebuie să pornească conversația cu botul (/start în privat) ÎNAINTE de /join
- Botul trebuie să fie admin în grup cu drept de restricționare
