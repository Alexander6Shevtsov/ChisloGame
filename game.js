    "use strict";
    const questionBank = JSON.parse(document.getElementById("question-data").textContent);
    const activeQuestionBank = questionBank.filter((question) => question.excluded !== true);
    const storageKey = "chislo_guess_v2";
    const gameModes = [
      { value: "mixed", title: "Всё вперемешку", icon: "🎲", description: "Все темы и поколения" },
      { value: "nostalgia", title: "Нам за 30", icon: "😭", description: "СССР, 90-е, 2000-е и ностальгия" },
      { value: "modern", title: "Нам 20", icon: "😁", description: "Блогеры, соцсети, игры и современная культура" },
      { value: "kids", title: "С детьми", icon: "🤓", description: "Удивительные факты для всей семьи · 8–14 лет" }
    ];
    const validMode = (mode) => gameModes.some((option) => option.value === mode);
    const modeTitle = (mode) => gameModes.find((option) => option.value === mode)?.title ?? gameModes[0].title;
    const timerChoices = [0, 15, 30, 60];
    const validTimer = (seconds) => timerChoices.includes(seconds);
    const validFormat = (format) => ["individual", "teams"].includes(format);
    const defaultState = () => ({ playFormat: "individual", teamNames: ["", ""], setupNames: [""], roundChoice: 20, gameMode: "mixed", timerChoice: 0, soundEnabled: true, seenQuestionIds: [], session: null });
    const root = document.getElementById("root");
    const questionLookup = new Map(questionBank.map((question) => [question.id, question]));
    const numberFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 5 });
    let state = loadState();
    let storageAvailable = true;
    let fireworksController = null;
    let soundContext = null;
    let soundOutput = null;
    let timerInterval = null;

    function teamFormat(format = state.playFormat) { return format === "teams"; }
    function activeNames() { return teamFormat() ? state.teamNames : state.setupNames; }
    function participantLimit(format = state.playFormat) { return teamFormat(format) ? 6 : 12; }
    function rememberParticipants(session) {
      state.playFormat = session.playFormat;
      if (teamFormat()) state.teamNames = session.players.map((player) => player.name);
      else state.setupNames = session.players.map((player) => player.name);
    }
    function escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
    }
    function loadState() {
      try {
        const stored = JSON.parse(localStorage.getItem(storageKey) || "null");
        if (!stored || !Array.isArray(stored.seenQuestionIds)) return defaultState();
        const fresh = defaultState();
        fresh.seenQuestionIds = [...new Set(stored.seenQuestionIds.filter((id) => questionLookup.has(id)))];
        fresh.setupNames = Array.isArray(stored.setupNames) ? stored.setupNames.slice(0, 12).map((name) => String(name).slice(0, 32)) : [""];
        if (!fresh.setupNames.length) fresh.setupNames = [""];
        fresh.playFormat = validFormat(stored.playFormat) ? stored.playFormat : "individual";
        fresh.teamNames = Array.isArray(stored.teamNames) ? stored.teamNames.slice(0, 6).map((name) => String(name).slice(0, 32)) : ["", ""];
        if (fresh.teamNames.length < 2) fresh.teamNames.push(...Array(2 - fresh.teamNames.length).fill(""));
        fresh.roundChoice = [10, 20, 30, 0].includes(stored.roundChoice) ? stored.roundChoice : 20;
        fresh.gameMode = validMode(stored.gameMode) ? stored.gameMode : "mixed";
        fresh.timerChoice = validTimer(stored.timerChoice) ? stored.timerChoice : 0;
        fresh.soundEnabled = stored.soundEnabled !== false;
        const session = stored.session;
        if (session && Array.isArray(session.players) && session.players.length >= 2 && session.players.length <= participantLimit(session.playFormat ?? "individual") && Array.isArray(session.questionIds) && session.questionIds.length && Number.isInteger(session.position) && session.position >= 0 && session.position <= session.questionIds.length && session.questionIds.every((id) => questionLookup.has(id)) && Array.isArray(session.history)) {
          fresh.session = session;
          fresh.session.playFormat = validFormat(session.playFormat) ? session.playFormat : "individual";
          fresh.playFormat = fresh.session.playFormat;
          const sessionMode = validMode(session.mode) ? session.mode : "mixed";
          fresh.session.mode = session.questionIds.every((identifier) => matchesMode(questionLookup.get(identifier), sessionMode)) ? sessionMode : "mixed";
          fresh.gameMode = fresh.session.mode;
          fresh.session.finished = Boolean(session.finished) || session.position >= session.questionIds.length;
          fresh.session.flipped = Boolean(session.flipped);
          Object.assign(fresh.session, restoredTimer(session));
          fresh.timerChoice = fresh.session.timerSeconds;
          const validPlayerIds = new Set(session.players.map((player) => player.id));
          fresh.session.selectedWinnerIds = Array.isArray(session.selectedWinnerIds)
            ? [...new Set(session.selectedWinnerIds.filter((playerId) => validPlayerIds.has(playerId)))]
            : [];
          fresh.session.selectedExactIds = exactIds(session.selectedExactIds, fresh.session.selectedWinnerIds);
          fresh.session.history = session.history.map((entry) => ({...entry, exactWinnerIds: exactIds(entry.exactWinnerIds, roundWinners(entry))}));
        }
        return fresh;
      } catch (error) { return defaultState(); }
    }
    function saveState() {
      try { localStorage.setItem(storageKey, JSON.stringify(state)); storageAvailable = true; }
      catch (error) { storageAvailable = false; }
    }
    function matchesMode(question, mode) { return mode === "mixed" || question?.mode === mode; }
    function availableQuestions(mode = state.gameMode) {
      const seen = new Set(state.seenQuestionIds);
      return activeQuestionBank.filter((question) => matchesMode(question, mode) && !seen.has(question.id));
    }
    function modeTotal(mode = state.gameMode) { return activeQuestionBank.filter((question) => matchesMode(question, mode)).length; }
    function remainingCount(mode = state.gameMode) { return availableQuestions(mode).length; }
    function drawGameModes() {
      document.querySelectorAll(".game-mode-choice").forEach((button) => {
        const mode = button.dataset.gameMode;
        const selected = mode === state.gameMode;
        button.classList.toggle("is-active", selected);
        button.setAttribute("aria-pressed", String(selected));
        button.querySelector(".mode-count").textContent = `${remainingCount(mode)} из ${modeTotal(mode)} новых`;
      });
      document.getElementById("remaining-count").textContent = remainingCount();
      document.getElementById("mode-total").textContent = modeTotal();
      updateStartButton();
    }
    function shuffleQuestions(identifiers) {
      const shuffled = [...identifiers];
      for (let index = shuffled.length - 1; index > 0; index--) {
        const randomIndex = Math.floor(Math.random() * (index + 1));
        [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
      }
      return shuffled;
    }
    function roundWinners(entry) {
      return Array.isArray(entry.winnerIds) ? [...new Set(entry.winnerIds)] : (entry.winnerId ? [entry.winnerId] : []);
    }
    function exactIds(values, winners) {
      return Array.isArray(values) ? [...new Set(values.filter((identifier) => winners.includes(identifier)))] : [];
    }
    function recentStreaks(session) {
      return session.players.map((player) => {
        let count = 0;
        for (let index = session.history.length - 1; index >= 0; index--) {
          const entry = session.history[index];
          if (entry.skipped || !roundWinners(entry).includes(player.id)) break;
          count++;
        }
        return {name:player.name, count};
      }).filter((player) => player.count >= 3);
    }
    function streakBanner(session) {
      const streaks = recentStreaks(session);
      if (!streaks.length) return "";
      return `<aside class="streak-banner" role="status"><span aria-hidden="true">🔥</span><div><strong>На серии!</strong><p>${streaks.map((player) => `${escapeHtml(player.name)} — ${player.count} подряд`).join(" · ")}</p></div></aside>`;
    }
    function playSound(effect) {
      if (!state.soundEnabled || typeof window === "undefined") return;
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      const patterns = {reveal:[[520,0,.10],[690,.08,.12]],award:[[580,0,.11],[780,.09,.13]],exact:[[660,0,.10],[880,.10,.10],[1040,.20,.16]],streak:[[440,0,.10],[660,.09,.11],[880,.19,.12],[1175,.29,.19]],finish:[[523,0,.12],[659,.12,.12],[784,.24,.14],[1047,.38,.28]]};
      try {
        if (!soundContext) {
          soundContext = new AudioContext();
          soundOutput = soundContext.createGain();
          soundOutput.gain.value = .35;
          soundOutput.connect(soundContext.destination);
        }
        soundOutput.gain.value = .35;
        if (soundContext.state !== "running") soundContext.resume().catch(() => {});
        const start = soundContext.currentTime + .015;
        for (const [frequency, offset, duration] of patterns[effect] ?? patterns.award) {
          const oscillator = soundContext.createOscillator();
          const envelope = soundContext.createGain();
          oscillator.type = "sine";
          oscillator.frequency.value = frequency;
          envelope.gain.setValueAtTime(.001, start + offset);
          envelope.gain.exponentialRampToValueAtTime(.16, start + offset + .015);
          envelope.gain.exponentialRampToValueAtTime(.001, start + offset + duration);
          oscillator.connect(envelope);
          envelope.connect(soundOutput);
          oscillator.start(start + offset);
          oscillator.stop(start + offset + duration + .01);
          oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
        }
      } catch (error) { }
    }
    function restoredTimer(session) {
      const timerSeconds = validTimer(session.timerSeconds) ? session.timerSeconds : 0;
      const active = timerSeconds > 0 && !session.finished && !session.flipped;
      const timerDeadline = active && Number.isSafeInteger(session.timerDeadline) && session.timerDeadline > 0
        ? Math.min(session.timerDeadline, Date.now() + timerSeconds * 1000) : null;
      return {timerSeconds, timerDeadline, timerExpired: timerSeconds > 0 && session.flipped && session.timerExpired === true};
    }
    function resetRoundTimer(session) {
      session.timerExpired = false;
      session.timerDeadline = session.timerSeconds > 0 && !session.finished && !session.flipped ? Date.now() + session.timerSeconds * 1000 : null;
    }
    function timerRemaining(session, now = Date.now()) {
      if (!session.timerSeconds || session.flipped || session.finished) return 0;
      return Math.max(0, Math.min(session.timerSeconds * 1000, (session.timerDeadline ?? now) - now));
    }
    function stopTimer() {
      if (timerInterval !== null) window.clearInterval(timerInterval);
      timerInterval = null;
    }
    function timerMarkup(session) {
      if (!session.timerSeconds) return "";
      return `<aside class="answer-timer" id="answer-timer"><div class="timer-heading"><span id="timer-label">⏱ Время на ответ</span><strong id="timer-value" role="timer" aria-live="off"></strong></div><div class="timer-track" aria-hidden="true"><div class="timer-fill" id="timer-fill"></div></div></aside>`;
    }
    function updateTimerDisplay() {
      const session = state.session;
      const timer = document.getElementById("answer-timer");
      if (!session || session.finished || !session.timerSeconds || !timer) { stopTimer(); return; }
      const remaining = timerRemaining(session);
      const seconds = Math.ceil(remaining / 1000);
      document.getElementById("timer-label").textContent = session.timerExpired ? "⏱ Время вышло" : session.flipped ? "✓ Ответ открыт" : "⏱ Время на ответ";
      document.getElementById("timer-value").textContent = session.flipped ? "" : `${seconds} с`;
      document.getElementById("timer-fill").style.width = `${remaining / (session.timerSeconds * 1000) * 100}%`;
      timer.classList.toggle("is-urgent", !session.flipped && seconds <= 5);
      timer.classList.toggle("is-expired", session.timerExpired);
      timer.classList.toggle("is-complete", session.flipped);
      if (session.flipped) { stopTimer(); return; }
      if (remaining === 0) showAnswer(true);
    }
    function startTimer() {
      stopTimer();
      const session = state.session;
      if (!session || session.finished || !session.timerSeconds) return;
      if (!session.flipped && session.timerDeadline === null) { resetRoundTimer(session); saveState(); }
      updateTimerDisplay();
      if (!session.flipped) timerInterval = window.setInterval(updateTimerDisplay, 100);
    }
    function drawTimerChoices() {
      document.querySelectorAll(".timer-choice").forEach((button) => {
        const selected = Number(button.dataset.seconds) === state.timerChoice;
        button.classList.toggle("is-active", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
    }
    function soundLabel() { return state.soundEnabled ? "🔊 Звук" : "🔇 Звук"; }
    function toggleSound() {
      state.soundEnabled = !state.soundEnabled;
      saveState();
      const button = document.getElementById("sound-toggle");
      button.textContent = soundLabel();
      button.setAttribute("aria-pressed", String(state.soundEnabled));
      if (!state.soundEnabled && soundOutput) soundOutput.gain.value = 0;
      if (!state.soundEnabled) fireworksController?.mute();
      if (state.soundEnabled) playSound("reveal");
    }
    function commonHeader(showSetupButton = false) {
      return `<header class="topbar"><div class="branding"><span class="brand-mark" aria-hidden="true">?</span><span>ЧИСЛО<span style="color:var(--accent)">?</span></span></div><div class="top-actions">${showSetupButton ? `<button type="button" class="muted-button" id="leave-button">${teamFormat() ? "К командам" : "К игрокам"}</button>` : ''}<button type="button" class="muted-button" id="sound-toggle" aria-pressed="${state.soundEnabled}" aria-label="Звуковые эффекты">${soundLabel()}</button><button type="button" class="muted-button" id="backup-button">Сохранения</button><button type="button" class="muted-button" id="rules-button">Правила</button></div></header>`;
    }
    function showConfirmation({ title, message, confirmText, onConfirm, destructive = false }) {
      if (document.getElementById("confirmation-overlay")) return;
      const previousFocus = document.activeElement;
      const overlay = document.createElement("div");
      overlay.className = "overlay";
      overlay.id = "confirmation-overlay";
      overlay.innerHTML = `<section class="modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirmation-title" aria-describedby="confirmation-message"><h2 id="confirmation-title">${escapeHtml(title)}</h2><p class="confirm-message" id="confirmation-message">${escapeHtml(message)}</p><div class="confirm-actions"><button type="button" class="secondary-button" id="confirmation-cancel">Отмена</button><button type="button" class="primary-button ${destructive ? "danger-button" : ""}" id="confirmation-accept">${escapeHtml(confirmText)}</button></div></section>`;
      document.body.append(overlay);
      const closeDialog = () => {
        overlay.remove();
        document.removeEventListener("keydown", handleKeyboard);
        if (previousFocus?.isConnected) previousFocus.focus();
      };
      const handleKeyboard = (event) => {
        if (event.key === "Escape") { event.preventDefault(); closeDialog(); }
        if (event.key === "Tab") {
          const buttons = [...overlay.querySelectorAll("button")];
          const firstButton = buttons[0];
          const lastButton = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === firstButton) { event.preventDefault(); lastButton.focus(); }
          else if (!event.shiftKey && document.activeElement === lastButton) { event.preventDefault(); firstButton.focus(); }
        }
      };
      document.getElementById("confirmation-cancel").addEventListener("click", closeDialog);
      document.getElementById("confirmation-accept").addEventListener("click", () => { closeDialog(); onConfirm(); });
      overlay.addEventListener("click", (event) => { if (event.target === overlay) closeDialog(); });
      document.addEventListener("keydown", handleKeyboard);
      document.getElementById("confirmation-cancel").focus();
    }
    function attachHeader() {
      document.getElementById("rules-button")?.addEventListener("click", showRules);
      document.getElementById("sound-toggle")?.addEventListener("click", toggleSound);
      document.getElementById("backup-button")?.addEventListener("click", showBackupDialog);
      document.getElementById("share-game-button")?.addEventListener("click", shareGame);
      document.getElementById("install-game-button")?.addEventListener("click", showInstallGuide);
      document.getElementById("leave-button")?.addEventListener("click", () => {
        showConfirmation({
          title: teamFormat() ? "Вернуться к командам?" : "Вернуться к игрокам?",
          message: "Текущая партия завершится, её очки будут сброшены. Уже показанные вопросы останутся в истории.",
          confirmText: teamFormat() ? "К командам" : "К игрокам",
          destructive: true,
          onConfirm: () => {
            if (state.session) rememberParticipants(state.session);
            state.session = null;
            saveState();
            renderHome();
          }
        });
      });
    }
    function renderHome() {
      stopTimer();
      stopFireworks();
      root.innerHTML = `${commonHeader()}<section class="home-layout"><div class="hero"><div class="eyebrow">Викторина для компании</div><h1>УГАДАЙ <em>ЧИСЛО.</em></h1><p class="hero-description">Сколько весит синий кит? Когда изобрели транзистор? <strong>Точный ответ знать не нужно.</strong> Побеждает тот, кто оказался ближе всех!</p><div class="feature-list"><span class="feature-chip">✦ ${activeQuestionBank.length} вопросов</span><span class="feature-chip">◈ ${new Set(activeQuestionBank.map((question) => question.category)).size} тем</span><span class="feature-chip">◎ Одно устройство</span><span class="feature-chip">↗ Без интернета</span></div><div class="decorative-number" aria-hidden="true">42?</div></div><section class="panel" aria-labelledby="setup-heading"><span class="select-label" id="play-format-label">Формат игры</span><div class="play-format-choices" role="group" aria-labelledby="play-format-label"><button class="play-format-choice" type="button" data-play-format="individual" aria-pressed="${!teamFormat()}">👤 Каждый за себя</button><button class="play-format-choice" type="button" data-play-format="teams" aria-pressed="${teamFormat()}">👥 Командами</button></div><div class="panel-heading"><h2 id="setup-heading">${teamFormat() ? "Какие команды?" : "Кто играет?"}</h2><span class="subtle" id="player-count" style="font-size:13px;font-weight:800"></span></div><p class="panel-text">${teamFormat() ? "Создайте от 2 до 6 команд. Каждая команда обсуждает вопрос и называет один общий ответ." : "Добавляйте участников и записывайте имена. Ответы обсуждаются вслух — устройство одно на всех."}</p><div id="player-fields"></div><button type="button" class="add-player" id="add-player">＋ ${teamFormat() ? "Добавить команду" : "Добавить игрока"}</button><div class="setup-divider"></div><span class="select-label" id="game-mode-label">Режим игры</span><div class="game-mode-choices" role="group" aria-labelledby="game-mode-label">${gameModes.map((option) => `<button type="button" class="game-mode-choice" data-game-mode="${option.value}" aria-pressed="false"><span class="mode-icon" aria-hidden="true">${option.icon}</span><span class="mode-copy"><strong>${option.title}</strong><small>${option.description}</small><small class="mode-count"></small></span><span class="mode-check" aria-hidden="true">✓</span></button>`).join("")}</div><span class="select-label">Сколько раундов играем?</span><div class="round-choices" id="round-choices"><button type="button" class="round-choice" data-rounds="10">10</button><button type="button" class="round-choice" data-rounds="20">20</button><button type="button" class="round-choice" data-rounds="30">30</button><button type="button" class="round-choice" data-rounds="0">Все</button></div><span class="select-label" id="timer-choice-label">Время на ответ</span><div class="timer-choices" role="group" aria-labelledby="timer-choice-label">${timerChoices.map((seconds) => `<button type="button" class="timer-choice" data-seconds="${seconds}" aria-pressed="false">${seconds ? `${seconds} с` : "Без лимита"}</button>`).join("")}</div><button type="button" class="primary-button" id="start-button" hidden>Начать игру <span aria-hidden="true">→</span></button><p class="validation-note" id="validation-note" role="status"></p><div class="history-info">Осталось в режиме: <strong id="remaining-count">${remainingCount()}</strong> из <span id="mode-total">${modeTotal()}</span><div><button class="text-button" type="button" id="reset-history">Сбросить историю вопросов</button></div></div></section></section>
        <section class="site-intro" aria-labelledby="website-about-heading">
          <h2 id="website-about-heading">Правила за 30 секунд</h2>
          <div class="feature-grid">
            <div class="feature-card"><strong>01 · Обсудите число</strong><p>Каждый называет приблизительный ответ. Вводить ответы в телефон не нужно.</p></div>
            <div class="feature-card"><strong>02 · Откройте карточку</strong><p>Переверните вопрос, узнайте правильное число и интересный факт.</p></div>
            <div class="feature-card"><strong>03 · Начислите очки</strong><p>Отметьте игроков или команды. Каждый выбранный участник или команда получит 1 балл, за точный ответ — 2.</p></div>
          </div>
          <footer class="site-footer">
            <span>ЧИСЛО? · v1.9.2 · ${activeQuestionBank.length} оригинально сформулированных вопросов · Прогресс хранится в вашем браузере.</span>
            <div class="site-footer-actions"><button class="secondary-button" type="button" id="share-game-button">Поделиться</button><button class="secondary-button" type="button" id="install-game-button">На экран «Домой»</button></div>
          </footer>
        </section>`;
      attachHeader();
      renderPlayerFields();
      document.querySelectorAll(".play-format-choice").forEach((button) => button.addEventListener("click", () => {
        state.playFormat = button.dataset.playFormat;
        saveState();
        renderHome();
      }));
      document.getElementById("add-player").addEventListener("click", () => {
        if (activeNames().length >= participantLimit()) return;
        activeNames().push("");
        saveState();
        renderPlayerFields();
        const inputs = [...document.querySelectorAll(".player-field input")];
        inputs[inputs.length - 1]?.focus();
      });
      document.querySelectorAll(".game-mode-choice").forEach((button) => {
        button.addEventListener("click", () => {
          state.gameMode = button.dataset.gameMode;
          saveState();
          drawGameModes();
        });
      });
      document.querySelectorAll(".round-choice").forEach((button) => {
        button.addEventListener("click", () => {
          state.roundChoice = Number(button.dataset.rounds);
          saveState();
          drawRoundChoices();
          updateStartButton();
        });
      });
      document.querySelectorAll(".timer-choice").forEach((button) => button.addEventListener("click", () => {
        state.timerChoice = Number(button.dataset.seconds);
        saveState();
        drawTimerChoices();
      }));
      document.getElementById("start-button").addEventListener("click", beginGame);
      document.getElementById("reset-history").addEventListener("click", () => {
        showConfirmation({
          title: "Сбросить историю вопросов?",
          message: "Все просмотренные вопросы снова смогут попадаться в будущих партиях.",
          confirmText: "Сбросить историю",
          destructive: true,
          onConfirm: () => {
            state.seenQuestionIds = [];
            saveState();
            renderHome();
          }
        });
      });
      drawRoundChoices();
      drawTimerChoices();
      drawGameModes();
    }
    function drawRoundChoices() {
      document.querySelectorAll(".round-choice").forEach((button) => {
        const selected = Number(button.dataset.rounds) === state.roundChoice;
        button.classList.toggle("is-active", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
    }
    function renderPlayerFields() {
      const container = document.getElementById("player-fields");
      if (!container) return;
      container.replaceChildren();
      activeNames().forEach((playerName, index) => {
        const field = document.createElement("div");
        field.className = "player-field";
        const marker = document.createElement("span");
        marker.className = "number-marker";
        marker.textContent = String(index + 1).padStart(2,"0");
        const input = document.createElement("input");
        input.type = "text";
        input.autocomplete = "off";
        input.maxLength = 32;
        input.placeholder = `${teamFormat() ? "Название команды" : "Имя игрока"} ${index + 1}`;
        input.setAttribute("aria-label", `${teamFormat() ? "Название команды" : "Имя игрока"} ${index + 1}`);
        input.value = playerName;
        input.addEventListener("input", () => { activeNames()[index] = input.value; saveState(); updateStartButton(); });
        field.append(marker,input);
        if (activeNames().length > (teamFormat() ? 2 : 1)) {
          const removeButton = document.createElement("button");
          removeButton.className = "remove-player";
          removeButton.type = "button";
          removeButton.textContent = "×";
          removeButton.setAttribute("aria-label", `${teamFormat() ? "Удалить команду" : "Удалить игрока"} ${index + 1}`);
          removeButton.addEventListener("click", () => { activeNames().splice(index,1); saveState(); renderPlayerFields(); });
          field.append(removeButton);
        }
        container.append(field);
      });
      document.getElementById("add-player").disabled = activeNames().length >= participantLimit();
      document.getElementById("player-count").textContent = `${activeNames().length} / ${participantLimit()}`;
      updateStartButton();
    }
    function updateStartButton() {
      const startButton = document.getElementById("start-button");
      const note = document.getElementById("validation-note");
      if (!startButton || !note) return;
      const names = activeNames().map((name) => name.trim());
      const hasEnough = names.length >= 2;
      const hasEmpty = names.some((name) => !name);
      const hasDuplicates = new Set(names.map((name) => name.toLocaleLowerCase("ru"))).size !== names.length;
      startButton.hidden = !hasEnough;
      startButton.disabled = !hasEnough || hasEmpty || hasDuplicates || remainingCount() <= 0;
      note.textContent = !hasEnough ? teamFormat() ? "Добавьте ещё одну команду, чтобы начать." : "Добавьте ещё одного игрока, чтобы начать." : hasEmpty ? teamFormat() ? "Введите названия всех команд." : "Введите имена всех игроков." : hasDuplicates ? teamFormat() ? "У команд должны быть разные названия." : "У игроков должны быть разные имена." : remainingCount() === 0 ? "В этом режиме нет новых вопросов. Выберите другой режим или сбросьте общую историю." : state.roundChoice > remainingCount() ? `В режиме осталось ${remainingCount()} вопросов — партия будет короче.` : "Ближайший ответ — 1 балл, точное попадание — 2.";
    }
    function beginGame() {
      const names = activeNames().map((name) => name.trim());
      if (names.length < 2 || names.length > participantLimit() || names.some((name) => !name) || new Set(names.map((name) => name.toLocaleLowerCase("ru"))).size !== names.length) return;
      const unseen = availableQuestions().map((question) => question.id);
      if (!unseen.length) { renderHome(); return; }
      const selectedCount = state.roundChoice === 0 ? unseen.length : Math.min(state.roundChoice, unseen.length);
      state.session = {
        mode: state.gameMode, playFormat: state.playFormat,
        timerSeconds: state.timerChoice, timerDeadline: null, timerExpired: false,
        players: names.map((name,index) => ({ id:`player-${index + 1}`,name,points:0 })), 
        questionIds:shuffleQuestions(unseen).slice(0,selectedCount), position:0, flipped:false, finished:false, selectedWinnerIds:[], selectedExactIds:[], history:[]
      };
      resetRoundTimer(state.session);
      markCurrentSeen();
      saveState();
      renderGame();
    }
    function markCurrentSeen() {
      const session = state.session;
      const questionId = session?.questionIds[session.position];
      if (questionId && !state.seenQuestionIds.includes(questionId)) state.seenQuestionIds.push(questionId);
    }
    function orderedPlayers() {
      return [...state.session.players].sort((first,second) => second.points - first.points || first.name.localeCompare(second.name,"ru"));
    }
    function renderGame() {
      stopTimer();
      stopFireworks();
      if (!state.session) { renderHome(); return; }
      const session = state.session;
      if (session.finished || session.position >= session.questionIds.length) { renderEnd(); return; }
      const currentQuestion = questionLookup.get(session.questionIds[session.position]);
      if (!currentQuestion) { session.finished = true; saveState(); renderEnd(); return; }
      const progressPercent = Math.round(((session.position + 1) / session.questionIds.length) * 100);
      const scoreboardHtml = orderedPlayers().map((player,index) => `<div class="score-pill" title="${escapeHtml(player.name)}"><div class="score-avatar">${escapeHtml(player.name.slice(0,1).toUpperCase())}</div><div style="min-width:0"><div class="score-name">${escapeHtml(player.name)}</div><div class="score-value">${player.points} <span style="font-size:10px;color:#bccbb0">${player.points === 1 ? "балл" : player.points < 5 && player.points > 1 ? "балла" : "баллов"}</span></div></div></div>`).join("");
      const winnerIds = Array.isArray(session.selectedWinnerIds) ? session.selectedWinnerIds : [];
      const winnersHtml = session.players.map((player) => {
        const selected = winnerIds.includes(player.id);
        const exact = session.selectedExactIds?.includes(player.id) ?? false;
        return `<div class="winner-entry"><button type="button" class="winner-button ${selected ? "is-selected" : ""}" aria-pressed="${selected}" data-winner="${escapeHtml(player.id)}"><span class="score-avatar">${escapeHtml(player.name.slice(0,1).toUpperCase())}</span><span style="min-width:0;flex:1"><strong>${escapeHtml(player.name)}</strong><small class="choice-hint">${exact ? "Получит 2 балла" : selected ? "Получит 1 балл" : teamFormat(session.playFormat) ? "Выбрать команду" : "Выбрать игрока"}</small></span><span class="selection-indicator" aria-hidden="true">✓</span></button><button type="button" class="exact-button ${exact ? "is-exact" : ""}" data-exact="${escapeHtml(player.id)}" aria-label="Точный ответ: ${escapeHtml(player.name)}" aria-pressed="${exact}" ${selected ? "" : "disabled"}>🎯 +2</button></div>`;
      }).join("");
      root.innerHTML = `${commonHeader(true)}<section class="game-center"><div class="game-heading"><div><div class="eyebrow">${escapeHtml(modeTitle(session.mode))}${teamFormat(session.playFormat) ? " · Командная игра" : ""}</div><h1>Вопрос ${session.position + 1} <span class="subtle" style="font-size:.65em">/ ${session.questionIds.length}</span></h1></div><div class="game-counter">Новых в режиме: ${remainingCount(session.mode)}</div></div><div class="progress-track" role="progressbar" aria-valuenow="${session.position+1}" aria-valuemin="0" aria-valuemax="${session.questionIds.length}" aria-label="Прогресс партии"><div class="progress-fill" style="width:${progressPercent}%"></div></div><div class="scoreboard" aria-label="${teamFormat(session.playFormat) ? "Счёт команд" : "Счёт игроков"}">${scoreboardHtml}</div>${streakBanner(session)}${timerMarkup(session)}<div class="card-topline"><span class="category-chip">${escapeHtml(currentQuestion.category)}</span><span class="card-small-note">Карточка ${session.position + 1}</span></div><div class="flip-stage ${session.flipped ? "is-flipped" : ""}" id="flip-stage"><div class="flip-inner"><article class="flip-face flip-front" aria-hidden="${session.flipped}"><div class="face-label">ВОПРОС · УГАДАЙТЕ ПРИБЛИЗИТЕЛЬНО</div><div class="question-content">${escapeHtml(currentQuestion.question)}</div><div class="front-footnote">Обсудите ответы вслух. <strong>Кто назовёт число ближе?</strong></div></article><article class="flip-face flip-back" aria-hidden="${!session.flipped}"><div class="face-label">ПРАВИЛЬНЫЙ ОТВЕТ</div><div><span class="answer-value">${numberFormatter.format(currentQuestion.answer)}</span><span class="answer-unit">${escapeHtml(currentQuestion.unit)}</span><div class="answer-context"><strong class="fact-heading">💡 А вы знали?</strong><p>${escapeHtml(currentQuestion.fact)}</p>${currentQuestion.factSourceUrl ? `<a class="answer-source fact-source" ${session.flipped ? "" : 'tabindex="-1"'} href="${escapeHtml(currentQuestion.factSourceUrl)}" target="_blank" rel="noopener noreferrer">Источник пояснения: ${escapeHtml(currentQuestion.factSource)}</a>` : ""}</div>${currentQuestion.sourceUrl && session.flipped ? `<a class="answer-source" href="${escapeHtml(currentQuestion.sourceUrl)}" target="_blank" rel="noopener noreferrer">Источник: ${escapeHtml(currentQuestion.source)}</a>` : currentQuestion.sourceUrl ? `<a class="answer-source" tabindex="-1" href="${escapeHtml(currentQuestion.sourceUrl)}" target="_blank" rel="noopener noreferrer">Источник: ${escapeHtml(currentQuestion.source)}</a>` : ""}</div><div class="front-footnote">${teamFormat(session.playFormat) ? "Если несколько команд ответили одинаково близко, отметьте все." : "Если несколько игроков ответили одинаково близко, отметьте всех."}</div></article></div></div><div class="game-controls"><button type="button" class="primary-button" id="reveal-button" ${session.flipped ? 'hidden' : ''}>Показать ответ <span aria-hidden="true">↻</span></button><button type="button" class="secondary-button" id="skip-button">Пропустить ↗</button></div><section class="winner-panel" id="winner-panel" ${session.flipped ? '' : 'hidden'}><h2>🏆 Кто ответил ближе?</h2><p>${teamFormat(session.playFormat) ? "Отметьте одну или несколько команд." : "Отметьте <strong>одного или нескольких</strong> игроков."} Ближайший ответ — <strong>1 балл</strong>. Если число угадано точно, нажмите «🎯 +2» ${teamFormat(session.playFormat) ? "рядом с выбранной командой." : "рядом с выбранным игроком."}</p><div class="winner-grid">${winnersHtml}</div><div class="award-actions"><span class="selected-count" id="selected-winners-count" role="status">Выбрано: ${winnerIds.length} · Точных: ${session.selectedExactIds?.length ?? 0}</span><button type="button" class="primary-button" id="award-points-button" ${winnerIds.length ? '' : 'disabled'}>Начислить очки и дальше <span aria-hidden="true">→</span></button></div></section><p class="game-footnote">${session.history.length ? '<button type="button" class="text-button" id="undo-button">↶ Отменить предыдущий результат</button>' : 'Можно пропустить вопрос без начисления очков.'}<span aria-hidden="true" style="padding:0 5px"> · </span><button type="button" class="text-button" id="finish-button">Завершить партию</button></p></section>`;
      attachHeader();
      document.getElementById("reveal-button")?.addEventListener("click", showAnswer);
      document.getElementById("skip-button").addEventListener("click", () => advanceRound([],true));
      document.querySelectorAll(".winner-button").forEach((button) => button.addEventListener("click", () => toggleWinnerSelection(button.dataset.winner)));
      document.querySelectorAll(".exact-button").forEach((button) => button.addEventListener("click", () => toggleExactSelection(button.dataset.exact)));
      document.getElementById("award-points-button").addEventListener("click", awardSelectedWinners);
      document.getElementById("undo-button")?.addEventListener("click", undoRound);
      document.getElementById("finish-button")?.addEventListener("click", endGameEarly);
      window.scrollTo({ top:0,behavior:"auto" });
      startTimer();
    }
    function showAnswer(expired = false) {
      if (!state.session || state.session.finished || state.session.flipped) return;
      const session = state.session;
      session.timerExpired = session.timerSeconds > 0 && (expired === true || (session.timerDeadline !== null && timerRemaining(session) === 0));
      session.flipped = true;
      session.timerDeadline = null;
      stopTimer();
      saveState();
      playSound("reveal");
      const flipStage = document.getElementById("flip-stage");
      flipStage.classList.add("is-flipped");
      flipStage.querySelector(".flip-front").setAttribute("aria-hidden","true");
      flipStage.querySelector(".flip-back").setAttribute("aria-hidden","false");
      document.getElementById("reveal-button").hidden = true;
      document.getElementById("winner-panel").hidden = false;
      document.querySelectorAll(".answer-source").forEach((link) => link.removeAttribute("tabindex"));
      if (session.timerSeconds) updateTimerDisplay();
      if (window.matchMedia("(max-width: 760px)").matches) {
        document.getElementById("winner-panel").scrollIntoView({behavior:"smooth",block:"nearest"});
      }
    }
    function toggleWinnerSelection(playerId) {
      const session = state.session;
      if (!session || session.finished || !session.flipped) return;
      if (!session.players.some((player) => player.id === playerId)) return;
      if (!Array.isArray(session.selectedWinnerIds)) session.selectedWinnerIds = [];
      const selectedWinners = session.selectedWinnerIds;
      session.selectedWinnerIds = selectedWinners.includes(playerId)
        ? selectedWinners.filter((selectedId) => selectedId !== playerId)
        : [...selectedWinners, playerId];
      session.selectedExactIds = exactIds(session.selectedExactIds, session.selectedWinnerIds);
      updateWinnerSelection();
    }
    function toggleExactSelection(playerId) {
      const session = state.session;
      if (!session || session.finished || !session.flipped || !session.selectedWinnerIds.includes(playerId)) return;
      const exact = exactIds(session.selectedExactIds, session.selectedWinnerIds);
      session.selectedExactIds = exact.includes(playerId) ? exact.filter((identifier) => identifier !== playerId) : [...exact, playerId];
      updateWinnerSelection();
    }
    function updateWinnerSelection() {
      const session = state.session;
      const selectionCount = session.selectedWinnerIds.length;
      document.querySelectorAll(".winner-button").forEach((button) => {
        const selected = session.selectedWinnerIds.includes(button.dataset.winner);
        button.classList.toggle("is-selected", selected);
        button.setAttribute("aria-pressed", String(selected));
        const exact = session.selectedExactIds.includes(button.dataset.winner);
        button.querySelector(".choice-hint").textContent = exact ? "Получит 2 балла" : selected ? "Получит 1 балл" : teamFormat(session.playFormat) ? "Выбрать команду" : "Выбрать игрока";
      });
      document.querySelectorAll(".exact-button").forEach((button) => {
        const selected = session.selectedWinnerIds.includes(button.dataset.exact);
        const exact = session.selectedExactIds.includes(button.dataset.exact);
        button.disabled = !selected;
        button.classList.toggle("is-exact", exact);
        button.setAttribute("aria-pressed", String(exact));
      });
      document.getElementById("selected-winners-count").textContent = `Выбрано: ${selectionCount} · Точных: ${session.selectedExactIds.length}`;
      document.getElementById("award-points-button").disabled = selectionCount === 0;
      saveState();
    }
    function awardSelectedWinners() {
      const session = state.session;
      if (!session || session.finished || !session.flipped || !session.selectedWinnerIds?.length) return;
      const confirmButton = document.getElementById("award-points-button");
      if (confirmButton.disabled) return;
      confirmButton.disabled = true;
      advanceRound([...session.selectedWinnerIds], false, session.selectedExactIds);
    }
    function advanceRound(winnerIds, skipped, exactWinnerIds = []) {
      const session = state.session;
      if (!session || session.finished || (!skipped && !session.flipped)) return;
      const validPlayerIds = new Set(session.players.map((player) => player.id));
      const uniqueWinnerIds = skipped ? [] : [...new Set(winnerIds)];
      if (!skipped && (!uniqueWinnerIds.length || !uniqueWinnerIds.every((playerId) => validPlayerIds.has(playerId)))) return;
      const exact = exactIds(exactWinnerIds, uniqueWinnerIds);
      session.players.forEach((player) => {
        if (uniqueWinnerIds.includes(player.id)) player.points += exact.includes(player.id) ? 2 : 1;
      });
      session.history.push({position:session.position,winnerIds:uniqueWinnerIds,skipped,exactWinnerIds:exact});
      session.position++;
      session.flipped = false;
      session.selectedWinnerIds = [];
      session.selectedExactIds = [];
      if (session.position >= session.questionIds.length) session.finished = true;
      else markCurrentSeen();
      resetRoundTimer(session);
      saveState();
      if (session.finished) { renderEnd(); playSound("finish"); }
      else {
        renderGame();
        if (!skipped) playSound(recentStreaks(session).length ? "streak" : exact.length ? "exact" : "award");
      }
    }
    function undoRound() {
      const session = state.session;
      if (!session || !session.history.length) return;
      const previous = session.history.pop();
      const previousWinnerIds = roundWinners(previous);
      const previousExactIds = exactIds(previous.exactWinnerIds, previousWinnerIds);
      session.players.forEach((player) => {
        if (previousWinnerIds.includes(player.id)) player.points = Math.max(0, player.points - (previousExactIds.includes(player.id) ? 2 : 1));
      });
      session.position = previous.position;
      session.finished = false;
      session.flipped = true;
      session.selectedWinnerIds = previousWinnerIds;
      session.selectedExactIds = previousExactIds;
      resetRoundTimer(session);
      saveState();
      renderGame();
    }
    function endGameEarly() {
      if (!state.session || state.session.finished) return;
      showConfirmation({
        title: "Завершить партию?",
        message: "Вы увидите итоговый счёт. За текущий неоценённый вопрос баллы не начисляются.",
        confirmText: "Показать результаты",
        onConfirm: () => {
          state.session.finished = true;
          state.session.timerDeadline = null;
          saveState();
          renderEnd();
          playSound("finish");
        }
      });
    }
    function stopFireworks() {
      if (!fireworksController) return;
      fireworksController.stop();
      fireworksController = null;
    }
    function scheduleFireworkAudio(audioContext, destination, noiseBuffer, time, withConfetti) {
      const source = audioContext.createBufferSource();
      const lowpass = audioContext.createBiquadFilter();
      const boom = audioContext.createGain();
      source.buffer = noiseBuffer;
      lowpass.type = "lowpass";
      lowpass.frequency.value = 480;
      lowpass.Q.value = 0;
      boom.gain.setValueAtTime(.001, time);
      boom.gain.linearRampToValueAtTime(.46, time + .014);
      boom.gain.exponentialRampToValueAtTime(.001, time + .65);
      source.connect(lowpass); lowpass.connect(boom); boom.connect(destination);
      const nodes = [source, lowpass, boom];
      if (withConfetti) {
        const paperHighpass = audioContext.createBiquadFilter();
        const paperLowpass = audioContext.createBiquadFilter();
        const paper = audioContext.createGain();
        paperHighpass.type = "highpass";
        paperHighpass.frequency.value = 350;
        paperHighpass.Q.value = 0;
        paperLowpass.type = "lowpass";
        paperLowpass.frequency.value = 1700;
        paperLowpass.Q.value = 0;
        paper.gain.setValueAtTime(0, time);
        paper.gain.setValueAtTime(0, time + .045);
        paper.gain.linearRampToValueAtTime(.16, time + .055);
        paper.gain.exponentialRampToValueAtTime(.045, time + .105);
        paper.gain.linearRampToValueAtTime(.07, time + .16);
        paper.gain.exponentialRampToValueAtTime(.001, time + .47);
        paper.gain.linearRampToValueAtTime(0, time + .50);
        source.connect(paperHighpass); paperHighpass.connect(paperLowpass);
        paperLowpass.connect(paper); paper.connect(destination);
        nodes.push(paperHighpass, paperLowpass, paper);
      }
      source.onended = () => nodes.forEach((node) => node.disconnect());
      source.start(time); source.stop(time + .79);
    }
    function startFireworks() {
      if (fireworksController) return;
      const canvas = document.createElement("canvas");
      canvas.className = "victory-fireworks";
      canvas.setAttribute("aria-hidden", "true");
      const context = canvas.getContext("2d");
      if (!context) return;
      const palette = [["#ff477e", "#ffd166", "#fff0c2"], ["#00e5ff", "#70a4ff", "#ffffff"], ["#b56bff", "#ff78ea", "#fff1ff"], ["#d8ff6a", "#16ffc2", "#ffffff"], ["#ff8b38", "#ffce42", "#fff5b3"], ["#fd4dff", "#8c7dff", "#ffffff"]];
      let viewportWidth = 0;
      let viewportHeight = 0;
      let particles = [];
      let rockets = [];
      let frameRequest = null;
      let lastFrameTime = 0;
      let nextLaunchTime = 0;
      let launchCount = 0;
      let fireworkBus = null;
      let noiseBuffer = null;
      let lastBoomTime = -Infinity;
      let lastConfettiTime = -Infinity;
      root.classList.add("has-fireworks");
      document.body.insertBefore(canvas, root);
      function muteFireworks() {
        if (fireworkBus) {
          fireworkBus.disconnect();
          fireworkBus = null;
        }
      }
      function burstSound() {
        if (!state.soundEnabled || !soundContext || soundContext.state !== "running" || !soundOutput || document.hidden) return;
        try {
          const time = soundContext.currentTime;
          if (time - lastBoomTime < .32) return;
          lastBoomTime = time;
          if (!fireworkBus) {
            fireworkBus = soundContext.createGain();
            fireworkBus.gain.value = .55;
            fireworkBus.connect(soundOutput);
          }
          if (!noiseBuffer) {
            noiseBuffer = soundContext.createBuffer(1, Math.ceil(soundContext.sampleRate * .8), soundContext.sampleRate);
            const samples = noiseBuffer.getChannelData(0);
            for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
          }
          const withConfetti = time - lastConfettiTime >= 2;
          scheduleFireworkAudio(soundContext, fireworkBus, noiseBuffer, time, withConfetti);
          if (withConfetti) lastConfettiTime = time;
        } catch (error) { }
      }
      function resizeCanvas() {
        viewportWidth = canvas.clientWidth;
        viewportHeight = canvas.clientHeight;
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.round(viewportWidth * pixelRatio));
        canvas.height = Math.max(1, Math.round(viewportHeight * pixelRatio));
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        particles = [];
        rockets = [];
        nextLaunchTime = 0;
      }
      function launchRocket() {
        if (rockets.length >= 8) return;
        const lane = launchCount++ % 3;
        const targetX = viewportWidth * ([.18,.82,.50][lane] + (Math.random() - .5) * .22);
        const targetY = viewportHeight * (.09 + Math.random() * .56);
        const colors = palette[Math.floor(Math.random() * palette.length)];
        const originX = Math.max(0, Math.min(viewportWidth, targetX + (Math.random() - .5) * viewportWidth * .25));
        rockets.push({horizontal:originX, originX, targetX, vertical:viewportHeight + 10, originY:viewportHeight + 10, targetY,
          duration:.52 + Math.random() * .42, elapsed:0, colors, style:launchCount % 3});
      }
      function burstRocket(rocket) {
        const mobile = viewportWidth < 600;
        const amount = mobile ? 92 : 145;
        const scale = Math.max(.60, Math.min(1.45, Math.min(viewportWidth, viewportHeight) / 650));
        for (let index = 0; index < amount; index++) {
          const angle = index / amount * Math.PI * 2 + (Math.random() - .5) * .13;
          const speed = (rocket.style === 1 ? 180 + Math.random() * 35 : 85 + Math.random() * 200) * scale;
          const lifetime = 1.15 + Math.random() * 1.25;
          particles.push({horizontal:rocket.horizontal, vertical:rocket.vertical,
            velocityX:Math.cos(angle)*speed, velocityY:Math.sin(angle)*speed,
            lifetime, remaining:lifetime, color:rocket.colors[index % 7 === 0 ? 2 : index % 3 === 0 ? 1 : 0],
            size:1.2 + Math.random() * 2.0, sparkle:index % 4 === 0, willow:rocket.style === 2});
        }
        const limit = mobile ? 720 : 1350;
        if (particles.length > limit) particles.splice(0, particles.length - limit);
        burstSound();
      }
      function drawFrame(timestamp) {
        frameRequest = null;
        if (document.hidden || !canvas.isConnected) return;
        const elapsed = lastFrameTime ? Math.min((timestamp - lastFrameTime) / 1000, .05) : 0;
        lastFrameTime = timestamp;
        context.clearRect(0, 0, viewportWidth, viewportHeight);
        context.globalCompositeOperation = "lighter";
        if (timestamp >= nextLaunchTime) {
          launchRocket();
          if (launchCount % 4 === 1) launchRocket();
          nextLaunchTime = timestamp + 250 + Math.random() * 300;
        }
        context.lineCap = "round";
        rockets = rockets.filter((rocket) => {
          rocket.elapsed += elapsed;
          const progress = Math.min(1, rocket.elapsed / rocket.duration);
          rocket.horizontal = rocket.originX + (rocket.targetX - rocket.originX) * progress;
          rocket.vertical = rocket.originY + (rocket.targetY - rocket.originY) * progress;
          if (progress === 1) { burstRocket(rocket); return false; }
          context.globalAlpha = .95;
          context.strokeStyle = rocket.colors[1];
          context.lineWidth = 2.5;
          context.beginPath();
          context.moveTo(rocket.horizontal, rocket.vertical);
          context.lineTo(rocket.horizontal - (rocket.targetX - rocket.originX) * .05, rocket.vertical + 45);
          context.stroke();
          return true;
        });
        particles = particles.filter((particle) => {
          particle.remaining -= elapsed;
          if (particle.remaining <= 0) return false;
          const previousX = particle.horizontal;
          const previousY = particle.vertical;
          particle.velocityX *= Math.exp(-1.05 * elapsed);
          particle.velocityY = particle.velocityY * Math.exp(-1.05 * elapsed) + (particle.willow ? 95 : 48) * elapsed;
          particle.horizontal += particle.velocityX * elapsed;
          particle.vertical += particle.velocityY * elapsed;
          const fade = Math.min(1, particle.remaining / .65);
          const twinkle = particle.sparkle ? .55 + .45 * Math.sin(timestamp * .019 + particle.lifetime * 25) : .93;
          context.strokeStyle = particle.color;
          context.beginPath();
          const trail = particle.willow ? .115 : .060;
          context.moveTo(previousX - particle.velocityX * trail, previousY - particle.velocityY * trail);
          context.lineTo(particle.horizontal, particle.vertical);
          context.globalAlpha = fade * .19;
          context.lineWidth = particle.size * 3.2;
          context.stroke();
          context.globalAlpha = fade * twinkle;
          context.lineWidth = particle.size;
          context.stroke();
          return true;
        });
        context.globalAlpha = 1;
        context.globalCompositeOperation = "source-over";
        frameRequest = window.requestAnimationFrame(drawFrame);
      }
      function pauseAnimation() {
        if (frameRequest !== null) window.cancelAnimationFrame(frameRequest);
        frameRequest = null;
        lastFrameTime = 0;
        muteFireworks();
      }
      function resumeAnimation() {
        if (document.hidden || frameRequest !== null) return;
        nextLaunchTime = 0;
        frameRequest = window.requestAnimationFrame(drawFrame);
      }
      function handleVisibility() {
        if (document.hidden) pauseAnimation(); else resumeAnimation();
      }
      resizeCanvas();
      window.addEventListener("resize", resizeCanvas);
      document.addEventListener("visibilitychange", handleVisibility);
      fireworksController = { stop() {
        pauseAnimation();
        window.removeEventListener("resize", resizeCanvas);
        document.removeEventListener("visibilitychange", handleVisibility);
        canvas.remove();
        root.classList.remove("has-fireworks");
      }, mute: muteFireworks };
      resumeAnimation();
    }
    function renderEnd() {
      stopTimer();
      stopFireworks();
      if (!state.session) { renderHome(); return; }
      const session = state.session;
      const players = orderedPlayers();
      const winningScore = players[0]?.points ?? 0;
      const champions = players.filter((player) => player.points === winningScore);
      const winnerTitle = champions.length > 1 ? "Ничья!" : `${teamFormat(session.playFormat) ? "Победила команда «" : "Победил "}${escapeHtml(champions[0].name)}${teamFormat(session.playFormat) ? "»" : ""}!`;
      const winnerInfo = champions.length > 1 ? `Первое место разделили: ${champions.map((player) => escapeHtml(player.name)).join(", ")}.` : `Лучший результат — ${winningScore} ${winningScore === 1 ? "балл" : "баллов"}.`;
      root.innerHTML = `${commonHeader()}<section class="end-layout"><div class="trophy-icon">🏆</div><div class="eyebrow">Игра завершена</div><h1>${winnerTitle}</h1><p class="end-subtitle">${winnerInfo} Отличная партия — теперь вы знаете ещё больше удивительных чисел.</p><div class="end-stats"><span>✦ Раундов сыграно: ${session.history.length}</span><span>↗ Пропущено: ${session.history.filter((entry) => entry.skipped).length}</span><span>◈ Новых в режиме осталось: ${remainingCount(session.mode)}</span></div>${streakBanner(session)}<div class="results-board">${players.map((player,index) => `<div class="result-line"><span class="result-rank">${index+1}.</span><span class="score-avatar">${escapeHtml(player.name.slice(0,1).toUpperCase())}</span><span class="result-name">${escapeHtml(player.name)}</span><span class="result-points">${player.points}</span></div>`).join("")}</div><div class="end-actions"><button class="primary-button" id="play-again" type="button">${remainingCount(session.mode) ? "Ещё партия" : "Выбрать другой режим"} <span aria-hidden="true">→</span></button><button class="secondary-button" id="change-players" type="button">${teamFormat(session.playFormat) ? "Изменить команды" : "Изменить игроков"}</button>${session.history.length ? '<button class="muted-button" id="undo-last" type="button">↶ Исправить последний результат</button>' : ''}${remainingCount("mixed") === 0 ? '<button class="muted-button" id="reset-exhausted" type="button">Сбросить историю всех вопросов</button>' : ''}<button class="muted-button fireworks-toggle" id="fireworks-toggle" type="button" aria-pressed="false">Включить салют</button></div></section>`;
      attachHeader();
      const fireworksToggle = document.getElementById("fireworks-toggle");
      const updateFireworksToggle = () => {
        const running = Boolean(fireworksController);
        fireworksToggle.textContent = running ? "Выключить салют" : "Включить салют";
        fireworksToggle.setAttribute("aria-pressed", String(running));
      };
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) startFireworks();
      updateFireworksToggle();
      fireworksToggle.addEventListener("click", () => {
        if (fireworksController) stopFireworks(); else { startFireworks(); playSound("finish"); }
        updateFireworksToggle();
      });
      document.getElementById("change-players").addEventListener("click", () => {
        rememberParticipants(session);
        state.session = null;
        saveState();
        renderHome();
      });
      document.getElementById("play-again").addEventListener("click", () => {
        state.gameMode = session.mode;
        rememberParticipants(session);
        state.session = null;
        saveState();
        if (remainingCount() === 0) { renderHome(); return; }
        beginGame();
      });
      document.getElementById("undo-last")?.addEventListener("click",undoRound);
      document.getElementById("reset-exhausted")?.addEventListener("click", () => {
        showConfirmation({
          title: "Начать с чистой колоды?",
          message: "Все вопросы просмотрены. После сброса они смогут повторяться в новых партиях.",
          confirmText: "Обновить колоду",
          onConfirm: () => {
            state.seenQuestionIds = [];
            state.session = null;
            saveState();
            renderHome();
          }
        });
      });
    }
    function showRules() {
      if (document.getElementById("rules-overlay")) return;
      const overlay = document.createElement("div");
      overlay.className = "overlay";
      overlay.id = "rules-overlay";
      overlay.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="rules-heading"><h2 id="rules-heading">Как играть?</h2><p><strong>Главное правило:</strong> побеждает игрок или команда, чьё число ближе к правильному. Можно назвать число как больше, так и меньше ответа.</p><ul><li>Выберите формат: каждый за себя (2–12 игроков) или командами (2–6 команд). Введите имена или названия команд, выберите тему и длину партии. В командной игре каждая команда обсуждает вопрос и даёт один общий ответ.</li><li>Один участник читает вопрос вслух. Все называют свои числовые ответы.</li><li>Нажмите «Показать ответ»: карточка перевернётся.</li><li>Самостоятельно определите, кто был ближе. Отметьте одного или нескольких игроков или команд, затем нажмите «Начислить». Каждый выбранный игрок или команда получит <strong>1 балл</strong>, за точное попадание выберите «🎯 +2» — это 2 балла вместо одного.</li><li>Три и более победы подряд отмечаются анимацией серии, без дополнительных очков. Пропуск или проигрыш прерывает серию.</li><li>При желании выберите 15, 30 или 60 секунд на вопрос. По истечении времени ответ откроется автоматически, победителей по-прежнему выбираете вы. Таймер не останавливается при перезагрузке или сворачивании игры.</li><li>Звук включается и выключается кнопкой «Звук». Она также управляет звуками финального салюта.</li><li>Если вопрос не нравится, нажмите «Пропустить» — баллы не начисляются.</li><li>Режим «Всё вперемешку» включает все активные вопросы, остальные режимы — только подходящие карточки. История общая: вопросы не повторяются между режимами и партиями до сброса. Если в выбранном режиме недостаточно карточек, партия будет короче.</li></ul><p>В игре ${activeQuestionBank.length} оригинально сформулированных вопросов на основе общедоступных фактов. Для величин с округлением указан приблизительный ответ. Часть научных величин можно уточнить в <a href="https://science.nasa.gov/" target="_blank" rel="noopener noreferrer">NASA</a> и <a href="https://oceanservice.noaa.gov/" target="_blank" rel="noopener noreferrer">NOAA</a>.</p><p class="subtle">Прогресс сохраняется на этом устройстве в браузере, если разрешено локальное хранение данных. Для игры интернет не нужен.</p><div class="modal-footer"><button type="button" class="primary-button" id="close-rules" style="width:auto;min-width:150px">Понятно</button></div></section>`;
      document.body.append(overlay);
      const closeModal = () => { overlay.remove(); document.removeEventListener("keydown", handleEscape); };
      const handleEscape = (event) => { if (event.key === "Escape") closeModal(); };
      overlay.addEventListener("click", (event) => { if (event.target === overlay) closeModal(); });
      document.getElementById("close-rules").addEventListener("click",closeModal);
      document.addEventListener("keydown",handleEscape);
      document.getElementById("close-rules").focus();
    }

    function notifyUser(message) {
      document.querySelector(".info-toast")?.remove();
      const toast = document.createElement("div");
      toast.className = "info-toast";
      toast.setAttribute("role", "status");
      toast.textContent = message;
      document.body.append(toast);
      window.setTimeout(() => toast.remove(), 3300);
    }
    function showShareLink() {
      const overlay = document.createElement("div");
      overlay.className = "overlay";
      overlay.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="share-heading"><h2 id="share-heading">Ссылка на игру</h2><p>Скопируйте адрес и отправьте друзьям.</p><input class="copy-field" id="site-link-input" readonly value="${escapeHtml(window.location.origin + window.location.pathname)}"><div class="modal-footer"><button type="button" id="close-share-dialog" class="primary-button">Готово</button></div></section>`;
      document.body.append(overlay);
      const closeDialog = () => overlay.remove();
      document.getElementById("close-share-dialog").addEventListener("click", closeDialog);
      overlay.addEventListener("click", (event) => { if (event.target === overlay) closeDialog(); });
      const linkInput = document.getElementById("site-link-input");
      linkInput.focus();
      linkInput.select();
    }
    async function shareGame() {
      const sharedUrl = window.location.origin + window.location.pathname;
      if (navigator.share) {
        try {
          await navigator.share({ title:"ЧИСЛО? — угадай ближе всех", text:"Сыграем в числовую викторину?", url:sharedUrl });
          return;
        } catch (error) {
          if (error.name === "AbortError") return;
        }
      }
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(sharedUrl); notifyUser("Ссылка скопирована!"); return; }
        catch (error) { /* Editable fallback is shown below. */ }
      }
      showShareLink();
    }
    function showInstallGuide() {
      const overlay = document.createElement("div");
      overlay.className = "overlay";
      overlay.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="install-heading"><h2 id="install-heading">Добавить игру на экран «Домой»</h2><p><strong>iPad и iPhone:</strong> откройте игру в Safari, нажмите «Поделиться» и выберите «На экран Домой».</p><p><strong>Android:</strong> откройте игру в Chrome, нажмите меню и выберите «Установить приложение» или «Добавить на главный экран».</p><p>После первой успешной загрузки игра сможет работать и без интернета на этом устройстве. Счёт и история вопросов сохраняются только в браузере, в котором вы играете.</p><div class="modal-footer"><button type="button" id="install-close" class="primary-button">Понятно</button></div></section>`;
      document.body.append(overlay);
      const closeDialog = () => overlay.remove();
      document.getElementById("install-close").addEventListener("click", closeDialog);
      overlay.addEventListener("click", (event) => { if (event.target === overlay) closeDialog(); });
      document.getElementById("install-close").focus();
    }

    function validateBackup(payload) {
      if (payload?.format !== "chislo-save" || payload.schema !== 1) throw new Error("Неподдерживаемый формат сохранения.");
      const saved = payload.state;
      const uniqueArray = (values) => Array.isArray(values) && new Set(values).size === values.length;
      const validName = (name) => typeof name === "string" && name.length <= 32;
      const validQuestionIds = (values) => uniqueArray(values) && values.every((identifier) => questionLookup.has(identifier));
      if (!saved || !Array.isArray(saved.setupNames) || saved.setupNames.length < 1 || saved.setupNames.length > 12 || !saved.setupNames.every(validName) || ![0,10,20,30].includes(saved.roundChoice) || !validQuestionIds(saved.seenQuestionIds)) throw new Error("Сохранение повреждено или содержит вопросы из более новой версии.");
      const savedMode = saved.gameMode === undefined ? "mixed" : saved.gameMode;
      if (!validMode(savedMode)) throw new Error("Неизвестный режим игры.");
      if (saved.timerChoice !== undefined && !validTimer(saved.timerChoice)) throw new Error("Некорректная настройка таймера.");
      const savedFormat = saved.playFormat ?? "individual";
      if (!validFormat(savedFormat)) throw new Error("Некорректный формат игры.");
      const savedTeams = saved.teamNames ?? ["", ""];
      if (!Array.isArray(savedTeams) || savedTeams.length < 2 || savedTeams.length > 6 || !savedTeams.every(validName)) throw new Error("Некорректный список команд.");
      const restored = { playFormat: savedFormat, teamNames: [...savedTeams], setupNames: [...saved.setupNames], roundChoice: saved.roundChoice, gameMode: savedMode, timerChoice: saved.timerChoice ?? 0, soundEnabled: saved.soundEnabled !== false, seenQuestionIds: [...saved.seenQuestionIds], session: null };
      if (saved.session === null) return restored;
      const session = saved.session;
      const sessionFormat = session?.playFormat ?? "individual";
      if (!validFormat(sessionFormat) || sessionFormat !== savedFormat) throw new Error("Некорректный формат партии.");
      if (!session || !Array.isArray(session.players) || session.players.length < 2 || session.players.length > participantLimit(sessionFormat) || !session.players.every((player) => player && typeof player.id === "string" && /^player-\d+$/.test(player.id) && validName(player.name) && player.name.trim() && Number.isSafeInteger(player.points) && player.points >= 0) || !uniqueArray(session.players.map((player) => player.id)) || !uniqueArray(session.players.map((player) => player.name.trim().toLocaleLowerCase("ru")))) throw new Error("Некорректный список игроков.");
      if (!validQuestionIds(session.questionIds) || !session.questionIds.length || !Number.isInteger(session.position) || session.position < 0 || session.position > session.questionIds.length || typeof session.finished !== "boolean" || typeof session.flipped !== "boolean" || (!session.finished && session.position >= session.questionIds.length) || !Array.isArray(session.history) || session.history.length !== session.position) throw new Error("Некорректное состояние партии.");
      const sessionMode = session.mode === undefined ? "mixed" : session.mode;
      if (!validMode(sessionMode) || sessionMode !== savedMode || !session.questionIds.every((identifier) => matchesMode(questionLookup.get(identifier), sessionMode))) throw new Error("Вопросы не соответствуют режиму игры.");
      const playerIds = new Set(session.players.map((player) => player.id));
      const validWinners = (values) => uniqueArray(values) && values.every((identifier) => playerIds.has(identifier));
      const selectedWinnerIds = session.selectedWinnerIds ?? [];
      if (!validWinners(selectedWinnerIds) || (!session.flipped && selectedWinnerIds.length)) throw new Error("Некорректный выбор победителей.");
      const selectedExactIds = session.selectedExactIds ?? [];
      if (!validWinners(selectedExactIds) || !selectedExactIds.every((identifier) => selectedWinnerIds.includes(identifier))) throw new Error("Некорректный выбор точных ответов.");
      const totals = new Map(session.players.map((player) => [player.id, 0]));
      const history = session.history.map((entry, index) => {
        const winners = entry?.winnerIds ?? (entry?.winnerId ? [entry.winnerId] : []);
        if (!entry || entry.position !== index || typeof entry.skipped !== "boolean" || !validWinners(winners) || (entry.skipped ? winners.length !== 0 : winners.length === 0)) throw new Error("Некорректная история раундов.");
        const exact = entry.exactWinnerIds ?? [];
        if (!validWinners(exact) || !exact.every((identifier) => winners.includes(identifier))) throw new Error("Некорректная история точных ответов.");
        winners.forEach((identifier) => totals.set(identifier, totals.get(identifier) + (exact.includes(identifier) ? 2 : 1)));
        return { position: index, winnerIds: [...winners], skipped: entry.skipped, exactWinnerIds: [...exact] };
      });
      if (!session.players.every((player) => player.points === totals.get(player.id))) throw new Error("Очки не совпадают с историей раундов.");
      if (session.timerSeconds !== undefined && (!validTimer(session.timerSeconds) || session.timerSeconds !== restored.timerChoice)) throw new Error("Некорректное время партии.");
      if (session.timerDeadline != null && (!Number.isSafeInteger(session.timerDeadline) || session.timerDeadline <= 0)) throw new Error("Некорректный таймер.");
      if (session.timerExpired !== undefined && typeof session.timerExpired !== "boolean") throw new Error("Некорректное состояние таймера.");
      restored.session = { mode: sessionMode, playFormat: sessionFormat, ...restoredTimer(session), players: session.players.map(({id,name,points}) => ({id,name,points})), questionIds: [...session.questionIds], position: session.position, finished: session.finished, flipped: session.flipped, selectedWinnerIds: [...selectedWinnerIds], selectedExactIds: [...selectedExactIds], history };
      return restored;
    }
    function exportBackup() {
      const payload = { format: "chislo-save", schema: 1, exportedAt: new Date().toISOString(), state };
      const file = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const fileUrl = URL.createObjectURL(file);
      const download = document.createElement("a");
      download.href = fileUrl;
      download.download = `chislo-save-${new Date().toISOString().slice(0,10)}.json`;
      document.body.append(download);
      download.click();
      download.remove();
      window.setTimeout(() => URL.revokeObjectURL(fileUrl), 30000);
    }
    function showBackupDialog() {
      if (document.getElementById("backup-overlay")) return;
      const previousFocus = document.activeElement;
      const overlay = document.createElement("div");
      overlay.id = "backup-overlay";
      overlay.className = "overlay";
      overlay.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-labelledby="backup-heading"><h2 id="backup-heading">Сохранения игры</h2><p>Экспортируйте имена, очки, текущую партию и историю вопросов в JSON-файл. На другом устройстве или адресе сайта импортируйте этот файл.</p><p class="subtle">Файл содержит имена игроков и названия команд. Он не отправляется на сервер. Импорт заменяет текущий прогресс.</p><div class="backup-actions"><button class="primary-button" type="button" id="backup-export">Скачать сохранение</button><label class="secondary-button backup-label" for="backup-file">Выбрать файл сохранения</label><input id="backup-file" type="file" accept=".json,application/json" class="backup-file"><p id="backup-status" role="status" class="subtle"></p><button class="secondary-button" type="button" id="backup-close">Закрыть</button></div></section>`;
      document.body.append(overlay);
      const closeDialog = () => { overlay.remove(); document.removeEventListener("keydown", handleEscape); if (previousFocus?.isConnected) previousFocus.focus(); };
      const handleEscape = (event) => { if (event.key === "Escape" && !document.getElementById("confirmation-overlay")) closeDialog(); };
      document.addEventListener("keydown", handleEscape);
      overlay.addEventListener("click", (event) => { if (event.target === overlay) closeDialog(); });
      document.getElementById("backup-close").addEventListener("click", closeDialog);
      document.getElementById("backup-export").addEventListener("click", exportBackup);
      const fileInput = document.getElementById("backup-file");
      const status = document.getElementById("backup-status");
      fileInput.addEventListener("change", async () => {
        const selectedFile = fileInput.files?.[0];
        if (!selectedFile) return;
        fileInput.value = "";
        try {
          if (selectedFile.size > 5 * 1024 * 1024) throw new Error("Файл слишком большой.");
          const restored = validateBackup(JSON.parse(await selectedFile.text()));
          if (!overlay.isConnected) return;
          showConfirmation({title: "Заменить текущий прогресс?", message: "Текущие сохранения будут заменены данными из выбранного файла. Сначала скачайте резервную копию, если хотите их сохранить.", confirmText: "Импортировать", destructive: true, onConfirm: () => {
            try {
              localStorage.setItem(storageKey, JSON.stringify(restored));
              state = restored;
              if (!state.soundEnabled && soundOutput) soundOutput.gain.value = 0;
              storageAvailable = true;
              closeDialog();
              initializeGame();
              notifyUser("Сохранение восстановлено!");
            } catch (error) { status.textContent = "Не удалось записать сохранение в браузер."; }
          }});
        } catch (error) { status.textContent = `Не удалось импортировать: ${error.message}`; }
      });
      document.getElementById("backup-close").focus();
    }

    function enableOfflineMode() {
      if (!("serviceWorker" in navigator)) return;
      if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
      const registerWorker = () => navigator.serviceWorker.register("./sw.js", { scope: "./", updateViaCache: "none" }).catch(() => {});
      if (document.readyState === "complete") registerWorker();
      else window.addEventListener("load", registerWorker, { once: true });
    }

    function initializeGame() {
      if (state.session) {
        if (state.session.finished) renderEnd(); else renderGame();
      } else renderHome();
      saveState();
    }
    try { initializeGame(); enableOfflineMode(); }
    catch (error) {
      console.error("Ошибка запуска ЧИСЛО?", error);
      root.innerHTML = `<section class="fallback-panel panel"><h1>Не удалось открыть игру</h1><p>Обновите страницу или откройте сайт в Safari. Прогресс сохранён на устройстве.</p><button class="primary-button" type="button" id="retry-page">Повторить попытку</button></section>`;
      document.getElementById("retry-page").addEventListener("click", () => window.location.reload());
    }
